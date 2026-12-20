import HealthKit
import Observation

/// Only the device recording the climb writes a workout. Receiving a Crux log
/// from the companion never creates another Health sample.
@MainActor @Observable
final class Workout: NSObject, HKWorkoutSessionDelegate {
    private let store = HKHealthStore()
    private let heart = HKQuantityType(.heartRate)
    private var session: HKWorkoutSession?
    private var builder: HKWorkoutBuilder?
    private var lastPulse: Date?
    var onPulse: ((Double) -> Void)?
    var onPause: ((Bool) -> Void)?
    var onError: ((String) -> Void)?
    private(set) var busy = false
    private(set) var recording = false

    private func configuration(outdoor: Bool) -> HKWorkoutConfiguration {
        let config = HKWorkoutConfiguration()
        config.activityType = .climbing
        config.locationType = outdoor ? .outdoor : .indoor
        return config
    }

    func authorize() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw HKError(.errorHealthDataUnavailable) }
        let workout = HKObjectType.workoutType()
        try await store.requestAuthorization(toShare: [workout], read: [heart])
        guard store.authorizationStatus(for: workout) == .sharingAuthorized else {
            throw HKError(.errorAuthorizationDenied)
        }
    }

    func start(_ date: Date, recovering: Bool, paused: Bool, outdoor: Bool) async {
        busy = true
        defer { busy = false }
        do {
            // HKLiveWorkoutBuilder is available on watchOS and from iOS 26.
            if #available(iOS 26, *) {
                let live: HKWorkoutSession
                if recovering {
                    guard let recovered = try await store.recoverActiveWorkoutSession() else {
                        onError?("Apple Health could not recover the workout. Crux kept the local session.")
                        return
                    }
                    live = recovered
                } else {
                    live = try HKWorkoutSession(healthStore: store, configuration: configuration(outdoor: outdoor))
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
                } else if paused && live.state == .running {
                    live.pause()
                } else if !paused && live.state == .paused {
                    live.resume()
                }
                guard session === live else { return }
            } else {
                // Earlier iOS versions can save a workout but cannot start a live session.
                let collector = HKWorkoutBuilder(healthStore: store, configuration: configuration(outdoor: outdoor), device: .local())
                builder = collector
                try await collector.beginCollection(at: date)
            }
            recording = true
        } catch {
            fail(error)
        }
    }

    func setPaused(_ paused: Bool) {
        guard let session else { return }
        if paused && session.state != .paused { session.pause() }
        if !paused && session.state != .running { session.resume() }
    }

    func stop(at date: Date, pauses: [[Int64]]) {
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

    private func finish(at date: Date, pauses: [[Int64]] = []) async {
        guard let builder else { return }
        busy = true
        do {
            for pair in pauses where pair.count == 2 {
                let events = zip([HKWorkoutEventType.pause, .resume], pair).map { type, stamp in
                    HKWorkoutEvent(type: type, dateInterval: DateInterval(
                        start: Date(timeIntervalSince1970: Double(stamp) / 1000), duration: 0), metadata: nil)
                }
                try await builder.addWorkoutEvents(events)
            }
            try await builder.endCollection(at: date)
            _ = try await builder.finishWorkout()
            reset()
        } catch {
            fail(error)
        }
    }

    private func reset() {
        session?.delegate = nil
        session?.end()
        session = nil
        builder = nil
        recording = false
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
            guard session === workoutSession else { return }
            fail(error)
        }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo state: HKWorkoutSessionState,
                                    from previous: HKWorkoutSessionState, date: Date) {
        Task { @MainActor in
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
