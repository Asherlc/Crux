import HealthKit
import Observation

/// A mirrored session never owns a builder or writes a second Health workout.
@MainActor @Observable
final class Workout: NSObject, HKWorkoutSessionDelegate {
    let store = HKHealthStore()
    private(set) var recordingID: Int64?
    private weak var book: Logbook?
    #if os(iOS)
    private var mirror: HKWorkoutSession?
    #endif
    private let heart = HKQuantityType(.heartRate)
    private var session: HKWorkoutSession?
    private var builder: HKWorkoutBuilder?
    private var pendingStop: (date: Date, pauses: [[Int64]])?
    private var requestedPause = false
    private var lastPulse: Date?
    var onPulse: ((Double) -> Void)?
    var onPause: ((Bool) -> Void)?
    var onError: ((String) -> Void)?
    private(set) var busy = false

    func connect(_ book: Logbook) {
        self.book = book
        #if os(iOS)
        store.workoutSessionMirroringStartHandler = { [weak self] mirrored in
            Task { @MainActor in
                guard let self, mirrored.workoutConfiguration.activityType == .climbing else { return }
                self.mirror = mirrored
                mirrored.delegate = self
            }
        }
        #endif
    }

    var canRecord: Bool {
        HKHealthStore.isHealthDataAvailable() &&
            store.authorizationStatus(for: HKObjectType.workoutType()) == .sharingAuthorized
    }

    #if os(iOS)
    func wakeWatch() async throws {
        try await store.startWatchApp(toHandle: configuration())
    }
    #endif

    func sendToMirror(_ data: Data) {
        #if os(iOS)
        let endpoint = mirror
        #else
        let endpoint = session
        #endif
        endpoint?.sendToRemoteWorkoutSession(data: data) { _, _ in }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession,
                                    didReceiveDataFromRemoteWorkoutSession data: [Data]) {
        Task { @MainActor in
            #if os(iOS)
            guard mirror === workoutSession else { return }
            #else
            guard session === workoutSession else { return }
            #endif
            for packet in data { book?.companion.applyLive(packet) }
        }
    }

    private func configuration() -> HKWorkoutConfiguration {
        let config = HKWorkoutConfiguration()
        config.activityType = .climbing
        config.locationType = .unknown
        return config
    }

    func authorize() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw HKError(.errorHealthDataUnavailable) }
        let workout = HKObjectType.workoutType()
        try await store.requestAuthorization(toShare: [workout], read: [heart, workout])
        guard store.authorizationStatus(for: workout) == .sharingAuthorized else {
            throw HKError(.errorAuthorizationDenied)
        }
    }

    @discardableResult
    func start(_ id: Int64, recovering: Bool, paused: Bool) async -> Bool {
        guard recordingID == nil, !busy else { return false }
        let date = Date(timeIntervalSince1970: Double(id) / 1000)
        recordingID = id
        requestedPause = paused
        busy = true
        defer {
            if recordingID == id {
                busy = false
                if let pendingStop {
                    self.pendingStop = nil
                    stop(at: pendingStop.date, pauses: pendingStop.pauses)
                }
            }
        }
        do {
            // HKLiveWorkoutBuilder is available on watchOS and from iOS 26.
            if #available(iOS 26, *) {
                let live: HKWorkoutSession
                if recovering {
                    guard let recovered = try await store.recoverActiveWorkoutSession() else {
                        if recordingID == id {
                            reset()
                            onError?("Apple Health could not recover the workout. Crux kept the local session.")
                        }
                        return false
                    }
                    guard recordingID == id else {
                        recovered.end()
                        return false
                    }
                    live = recovered
                } else {
                    live = try HKWorkoutSession(healthStore: store, configuration: configuration())
                }
                let collector = live.associatedWorkoutBuilder()
                session = live
                live.delegate = self
                builder = collector
                collector.delegate = self
                collector.shouldCollectWorkoutEvents = true
                collector.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: live.workoutConfiguration)
                if !recovering {
                    live.startActivity(with: date)
                    try await collector.beginCollection(at: date)
                }
                guard session === live else { return false }
                if pendingStop != nil { return true }
                if requestedPause && live.state == .running { live.pause() }
                if !requestedPause && live.state == .paused { live.resume() }
                #if os(watchOS)
                live.startMirroringToCompanionDevice { [weak self] success, _ in
                    guard success else { return }
                    Task { @MainActor in
                        guard let book = self?.book, self?.session === live else { return }
                        book.companion.publish(book.active, pulse: book.pulse)
                    }
                }
                #endif
            } else {
                // Earlier iOS versions can save a workout but cannot start a live session.
                let collector = HKWorkoutBuilder(healthStore: store, configuration: configuration(), device: .local())
                builder = collector
                try await collector.beginCollection(at: date)
            }
            return recordingID == id
        } catch {
            if recordingID == id { fail(error) }
            return false
        }
    }

    func setPaused(_ paused: Bool) {
        requestedPause = paused
        guard let session else { return }
        if paused && session.state != .paused { session.pause() }
        if !paused && session.state != .running { session.resume() }
    }

    func stop(at date: Date, pauses: [[Int64]]) {
        if busy, recordingID != nil {
            pendingStop = (date, pauses)
            return
        }
        guard builder != nil else { return }
        busy = true
        if let session {
            // The live builder collects pause/resume events from the session.
            // Only the offline builder needs the saved intervals replayed.
            session.stopActivity(with: date)
        } else {
            Task { await finish(at: date, pauses: pauses) }
        }
    }

    func discard() {
        builder?.discardWorkout()
        reset()
    }

    private func finish(at date: Date, pauses: [[Int64]] = []) async {
        guard let builder, let id = recordingID else { return }
        busy = true
        do {
            // An untagged workout is ineligible for cleanup, but still worth saving.
            try? await builder.addMetadata(HealthRecording.metadata(id: id, owner: Logbook.device))
            guard self.builder === builder else { return }
            for pair in pauses where pair.count == 2 {
                let events = zip([HKWorkoutEventType.pause, .resume], pair).map { type, stamp in
                    HKWorkoutEvent(type: type, dateInterval: DateInterval(
                        start: Date(timeIntervalSince1970: Double(stamp) / 1000), duration: 0), metadata: nil)
                }
                try await builder.addWorkoutEvents(events)
            }
            try await builder.endCollection(at: date)
            guard self.builder === builder else { return }
            let saved = try await builder.finishWorkout()
            if let saved { book?.healthSaved(id: id, uuid: saved.uuid) }
            guard self.builder === builder else { return }
            reset()
        } catch {
            if self.builder === builder { fail(error) }
        }
    }

    private func reset() {
        session?.delegate = nil
        session?.end()
        session = nil
        recordingID = nil
        pendingStop = nil
        builder = nil
        busy = false
        lastPulse = nil
    }

    private func fail(_ error: Error) {
        builder?.discardWorkout()
        reset()
        onError?("Apple Health: \(error.localizedDescription) Crux keeps its local log.")
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        Task { @MainActor in
            #if os(iOS)
            if mirror === workoutSession { mirror = nil }
            #endif
            guard session === workoutSession else { return }
            fail(error)
        }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo state: HKWorkoutSessionState,
                                    from previous: HKWorkoutSessionState, date: Date) {
        Task { @MainActor in
            #if os(iOS)
            if mirror === workoutSession, state == .ended { mirror = nil }
            #endif
            guard session === workoutSession else { return }
            switch state {
            case .paused: onPause?(true)
            case .running where previous == .paused: onPause?(false)
            case .stopped:
                if !busy { onError?("The Health workout stopped. Crux is still recording locally.") }
                await finish(at: date)
            case .ended where !busy:
                reset()
                onError?("The Health workout ended. Crux is still recording locally.")
            default: break
            }
        }
    }
}

@available(iOS 26, *)
extension Workout: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        Task { @MainActor in
            guard builder === workoutBuilder, types.contains(heart),
                  let stats = workoutBuilder.statistics(for: heart),
                  let pulse = stats.mostRecentQuantity(),
                  let date = stats.mostRecentQuantityDateInterval()?.end,
                  date > (lastPulse ?? .distantPast) else { return }
            lastPulse = date
            onPulse?(pulse.doubleValue(for: .count().unitDivided(by: .minute())))
        }
    }
}
