import Foundation
import Observation
import WatchConnectivity
import CryptoKit
#if os(watchOS)
import Combine
#endif

struct LiveStatus: Codable, Equatable {
    let id: Int64
    let title, phase: String
    let grade: String?
    let sends, routes: Int
    let elapsed: Int64
    let pulse: Double?
    let updated: Date
}

/// One ordered live state publication. `live == nil` means idle; `lastEnded`
/// identifies the session that ended so a delayed snapshot cannot revive it.
struct LiveUpdate: Codable, Equatable {
    let live: LiveStatus?
    let updated: Date
    let lastEnded: Int64?
    var snapshot: Data?
    var discard: Discard?

    struct Discard: Codable, Equatable {
        let ids: [Int64]
        let through: Int64
        let attempts: [Int64]
        let current: Int64?

        func covers(_ entry: Entry) -> Bool {
            ids.contains(entry.id) && (entry.session.appleActionAt ?? entry.id) <= through &&
                entry.session.attempts.compactMap(\.startedAt).allSatisfy(attempts.contains) &&
                (entry.session.current == nil || entry.session.current?.startedAt == current)
        }
    }
}

#if os(iOS)
enum AreaStatus: Equatable {
    case onWatch(Date)
    case sending
    case failed
    case waiting
    case missing(Date)
}
#endif

struct AreaInventory: Codable {
    let ids: Set<Data>
    let checked: Date
    let rejected: Set<Data>
}

@MainActor @Observable
final class Companion: NSObject, WCSessionDelegate {
    private enum ClimbLookupError: LocalizedError {
        case unavailable, invalidRequest, failed
        var errorDescription: String? {
            switch self {
            case .unavailable: return "Climb search is unavailable."
            case .invalidRequest: return "Climb search request is invalid."
            case .failed: return "Climb search failed."
            }
        }
    }

    nonisolated private static let imports = DispatchGroup()
    private weak var book: Logbook?
    private let pendingKey = "companionPendingSessions"
    private var sending = Set<URL>()
    private var pending = Set<URL>() {
        didSet {
            if pending != oldValue {
                UserDefaults.standard.set(pending.map(\.lastPathComponent).sorted(), forKey: pendingKey)
            }
        }
    }
    private var pendingAreas = Set<URL>()
    private var inventory: AreaInventory?
    #if os(iOS)
    private var transfers: [Data: AreaStatus] = [:]
    #endif
    private(set) var remote: LiveStatus?
    private var summaryExpiry: Task<Void, Never>?
    private(set) var status: String?
    private var incomingEnded: Int64 = 0
    private var incomingUpdated: Date = .distantPast
    private var lastPublishedID: Int64?

    private var discarded: LiveUpdate.Discard?

    func bind(for book: Logbook) {
        self.book = book
        if let data = try? Data(contentsOf: book.companionDirectory.appending(path: "discard.state")) {
            discarded = try? JSONDecoder().decode(LiveUpdate.Discard.self, from: data)
        }
    }

    func rememberDiscard(_ entry: Entry) throws {
        guard let book else { return }
        let marker = LiveUpdate.Discard(ids: entry.recordingIDs, through: entry.session.appleActionAt ?? entry.id,
                                        attempts: entry.session.attempts.compactMap(\.startedAt),
                                        current: entry.session.current?.startedAt)
        try JSONEncoder().encode(marker).write(to: book.companionDirectory.appending(path: "discard.state"), options: .atomic)
        discarded = marker
        lastPublishedID = entry.id
    }

    func activate(book: Logbook) {
        bind(for: book)
        guard WCSession.isSupported() else { return }
        let names = UserDefaults.standard.stringArray(forKey: pendingKey) ?? []
        pending = Self.restorePending(names, directory: book.companionDirectory)
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func receivedFinished(_ id: Int64) {
        if remote?.id == id {
            remote = nil
            incomingEnded = max(incomingEnded, id)
        }
    }

    nonisolated static func digest(for raw: String) -> Data {
        Data(SHA256.hash(data: Data(raw.utf8)))
    }

    static func restorePending(_ names: [String], directory: URL) -> Set<URL> {
        Set(names.compactMap { name in
            guard name.range(of: #"^[0-9]+\.json$"#, options: .regularExpression) != nil else { return nil }
            return directory.appending(path: name).standardizedFileURL
        })
    }

    static func acceptedSessionReply(_ data: Data) -> Bool { data == Data([1]) }
    static func successfulSessionTransfer(kind: String?, error: Error?) -> Bool {
        kind != "area" && error == nil
    }

    #if os(iOS)
    func areaStatus(file: URL, raw: String) -> AreaStatus {
        let id = Self.digest(for: raw)
        if let inventory, inventory.ids.contains(id) { return .onWatch(inventory.checked) }
        if pendingAreas.contains(file) { return .sending }
        if let state = transfers[id] { return state }
        guard let inventory else { return .waiting }
        return inventory.rejected.contains(id) ? .failed : .missing(inventory.checked)
    }

    func receiveInventory(_ data: Data?) {
        guard let data, let snapshot = try? JSONDecoder().decode(AreaInventory.self, from: data),
              snapshot.checked > (inventory?.checked ?? .distantPast) else { return }
        inventory = snapshot
        for id in snapshot.ids.union(snapshot.rejected) { transfers[id] = nil }
    }

    func transferStarted(_ id: Data) {
        transfers[id] = .sending
    }

    func transferFinished(_ id: Data, succeeded: Bool) {
        // Delivery can finish before or after the watch reports the import.
        guard inventory?.ids.contains(id) != true else { return }
        if !succeeded { transfers[id] = .failed }
        else if transfers[id] == .sending { transfers[id] = .waiting }
    }
    #else
    private func rebuildInventory(rejecting id: Data? = nil) {
        guard let book else { return }
        let ids = Set(book.areaPacks.map(Self.digest))
        var rejected = inventory?.rejected ?? []
        if let id { rejected.insert(id) }
        inventory = AreaInventory(ids: ids, checked: Date(), rejected: rejected.subtracting(ids))
    }

    nonisolated func sessionCompanionAppInstalledDidChange(_ session: WCSession) {
        Task { @MainActor in connected() }
    }
    #endif

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        Task { @MainActor in
            #if os(watchOS)
            rebuildInventory()
            #endif
            publish(book?.active, pulse: book?.pulse)
        }
    }

    @MainActor
    func findClimbs(name: String, center: [String: Double]?, bouldering: Bool) async throws -> [String] {
        guard center == nil ? (3...60).contains(name.count) : name.isEmpty else {
            throw ClimbLookupError.invalidRequest
        }
        #if os(watchOS)
        if let rows = try? await phoneClimbs(name: name, center: center, bouldering: bouldering) {
            return rows
        }
        try Task.checkCancellation()
        #endif
        return try await CatalogueDownload.findClimbs(name: name, center: center, bouldering: bouldering)
    }

    #if os(watchOS)
    private func phoneClimbs(name: String, center: [String: Double]?, bouldering: Bool) async throws -> [String] {
        guard let connection, connection.isReachable else { throw ClimbLookupError.unavailable }
        return try await withCheckedThrowingContinuation { continuation in
            var message: [String: Any] = ["query": bouldering ? "findProblems" : "findRoutes", "name": name]
            if let center { message["center"] = center }
            connection.sendMessage(message, replyHandler: { reply in
                guard let results = reply["results"] as? [String], results.count <= 100,
                      results.reduce(0, { $0 + $1.utf8.count }) <= 48_000 else {
                    continuation.resume(throwing: ClimbLookupError.failed)
                    return
                }
                continuation.resume(returning: results)
            }, errorHandler: { _ in
                continuation.resume(throwing: ClimbLookupError.unavailable)
            })
        }
    }

    // SwiftUI completes the background task when this returns. Give the
    // session time to activate and drain any queued files first.
    static func finishDelivery() async {
        let session = WCSession.default
        let delivery = session.publisher(for: \.activationState)
            .combineLatest(session.publisher(for: \.hasContentPending))
        for await (state, pending) in delivery.values {
            if state == .activated && !pending { break }
        }
        await withCheckedContinuation { continuation in
            imports.notify(queue: .main) { continuation.resume() }
        }
    }
    #endif

    private var connection: WCSession? {
        guard book != nil, WCSession.isSupported(), WCSession.default.delegate === self,
              WCSession.default.activationState == .activated else { return nil }
        #if os(iOS)
        guard WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { return nil }
        #else
        guard WCSession.default.isCompanionAppInstalled else { return nil }
        #endif
        return WCSession.default
    }

    /// Outgoing state is independent of incoming peer state. For a running
    /// session, elapsed is derived from the current wall clock so a reachability
    /// re-publish does not reset the displayed timer.
    func liveUpdate(for entry: Entry?, pulse: Double?) -> LiveUpdate? {
        guard book != nil else { return nil }
        let now = Date()
        if let entry {
            let elapsed = entry.session.phase == "paused" ? entry.totals.totalDuration
                : max(0, milliseconds() - entry.id - entry.session.pausedMs)
            let live = LiveStatus(id: entry.id, title: entry.title, phase: entry.session.phase,
                                  grade: entry.session.current?.grade, sends: entry.totals.sends,
                                  routes: entry.session.attempts.count, elapsed: elapsed,
                                  pulse: pulse, updated: now)
            lastPublishedID = entry.id
            let snapshot = try? (Data(entry.json.utf8) as NSData).compressed(using: .zlib) as Data
            return LiveUpdate(live: live, updated: now, lastEnded: nil, snapshot: snapshot, discard: discarded)
        }
        return LiveUpdate(live: nil, updated: now, lastEnded: lastPublishedID, discard: discarded)
    }

    #if os(iOS)
    /// Crux has already saved the local start. Only the Health builder waits
    /// briefly for the watch, and a late request must not start a new workout.
    func watchIsReady(_ entry: Entry) async -> Bool {
        guard let connection, let book, let update = liveUpdate(for: entry, pulse: nil),
              let live = try? JSONEncoder().encode(update), live.count < 48_000 else { return false }
        let deadline = Date().addingTimeInterval(5)
        let (replies, reply) = AsyncStream<Int64>.makeStream()
        let request = Task {
            if !connection.isReachable {
                do { try await book.workout.wakeWatch() }
                catch { reply.finish(); return }
                while !connection.isReachable && !Task.isCancelled && Date() < deadline {
                    try? await Task.sleep(for: .milliseconds(150))
                }
            }
            guard !Task.isCancelled, Date() < deadline, book.active?.id == entry.id else { reply.finish(); return }
            connection.sendMessage(["prepareWorkout": entry.id, "expires": deadline, "live": live],
                                   replyHandler: { message in
                if let id = message["ready"] as? Int64 { reply.yield(id) }
                reply.finish()
            }, errorHandler: { _ in reply.finish() })
        }
        let timeout = Task {
            try await Task.sleep(for: .seconds(5))
            reply.finish()
        }
        defer { request.cancel(); timeout.cancel() }
        for await id in replies { return id == entry.id && Date() < deadline && !Task.isCancelled }
        return false
    }
    #endif

    // Bulk measurements travel with the finished file. Keep live controls,
    // including attempts and pauses, when a full snapshot grows too large.
    func encodeLive(_ update: LiveUpdate) throws -> Data {
        var update = update
        let encoder = JSONEncoder()
        let full = try encoder.encode(update)
        guard full.count >= 48_000 else { return full }
        if let snapshot = update.snapshot, update.live != nil,
           let raw = try? (snapshot as NSData).decompressed(using: .zlib) as Data,
           var fields = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] {
            for key in ["sensorLog", "trace", "tracePhases", "traceHrSources", "descentCuts"] {
                fields.removeValue(forKey: key)
            }
            let compact = try JSONSerialization.data(withJSONObject: fields, options: .sortedKeys)
            update.snapshot = try (compact as NSData).compressed(using: .zlib) as Data
            let controls = try encoder.encode(update)
            if controls.count < 48_000 { return controls }
        }
        update.snapshot = nil
        return try encoder.encode(update)
    }

    func publish(_ entry: Entry?, pulse: Double?, finished: Entry? = nil) {
        guard var update = liveUpdate(for: entry, pulse: pulse) else { return }
        do {
            if let finished {
                let data = try (Data(finished.json.utf8) as NSData).compressed(using: .zlib) as Data
                update = LiveUpdate(live: nil, updated: update.updated, lastEnded: finished.id,
                                    snapshot: data, discard: discarded)
            }
            let live = try encodeLive(update)
            book?.workout.sendToMirror(live)
            guard let connection else { return }
            var context: [String: Any] = ["recording": entry != nil, "live": live]
            #if os(watchOS)
            if inventory == nil { rebuildInventory() }
            if let inventory {
                context["inventory"] = try JSONEncoder().encode(inventory)
            }
            #endif
            try connection.updateApplicationContext(context)
            if connection.isReachable {
                connection.sendMessage(["live": live], replyHandler: { _ in }, errorHandler: { _ in })
            }
        } catch {
            status = "Live update unavailable."
        }
    }

    func applyLive(_ data: Data?) {
        guard let data else { return }
        if let legacy = try? JSONDecoder().decode(LiveStatus.self, from: data) {
            apply(LiveUpdate(live: legacy, updated: legacy.updated, lastEnded: nil))
        } else if let update = try? JSONDecoder().decode(LiveUpdate.self, from: data) {
            apply(update)
        }
    }

    func apply(_ update: LiveUpdate) {
        if update.updated <= incomingUpdated { return }
        if let discard = update.discard, let active = book?.active, discard.covers(active) {
            book?.discardRecording(active)
        }
        if let live = update.live {
            if let snapshot = update.snapshot, let book {
                do {
                    let data = try (snapshot as NSData).decompressed(using: .zlib) as Data
                    let entry = try Entry(String(decoding: data, as: UTF8.self), core: book.core)
                    guard live.id == entry.id, entry.session.phase == live.phase,
                          entry.session.finishedAt == nil, discarded?.covers(entry) != true else { return }
                    if entry.session.appleSource != nil {
                        try book.receiveLive(entry, at: Int64(update.updated.timeIntervalSince1970 * 1000))
                        remote = nil
                        incomingUpdated = update.updated
                        return
                    }
                } catch {
                    status = "Couldn’t sync the live recording. \(error.localizedDescription)"
                }
            }
            let remaining = min(90, 90 + live.updated.timeIntervalSinceNow)
            guard remaining > 0, live.id > incomingEnded,
                  live.id >= (remote?.id ?? Int64.min),
                  book?.active == nil,
                  book?.history.contains(where: { $0.recordingIDs.contains(live.id) }) != true else { return }
            remote = live
            summaryExpiry?.cancel()
            summaryExpiry = Task { [weak self] in
                try? await Task.sleep(for: .seconds(remaining))
                guard !Task.isCancelled, self?.remote == live else { return }
                self?.remote = nil
            }
            incomingUpdated = update.updated
        } else {
            if let snapshot = update.snapshot,
               let data = try? (snapshot as NSData).decompressed(using: .zlib) as Data {
                _ = importSession(data)
            }
            if let ended = update.lastEnded, ended < (remote?.id ?? Int64.min) { return }
            incomingEnded = max(incomingEnded, update.lastEnded ?? remote?.id ?? 0)
            remote = nil
            incomingUpdated = update.updated
        }
    }

    func retire(_ file: URL) {
        pending.remove(file.standardizedFileURL)
    }

    func send(_ file: URL, manual: Bool = false) {
        guard let book, WCSession.isSupported(), WCSession.default.delegate === self,
              book.companionFilename(for: file) != nil else { return }
        let file = file.standardizedFileURL
        pending.insert(file)
        guard !sending.contains(file) else { return }
        guard let connection else {
            if manual { status = "Waiting for the companion app." }
            return
        }
        if connection.outstandingFileTransfers.contains(where: { $0.file.fileURL.standardizedFileURL == file.standardizedFileURL }) {
            status = "Queued for sync"
            return
        }
        // Foreground acknowledgement also works in simulator pairs. When the
        // peer is asleep, let WatchConnectivity deliver the durable file.
        if connection.isReachable, let data = try? Data(contentsOf: file), data.count < 48_000 {
            status = "Sending session…"
            sending.insert(file)
            connection.sendMessageData(data, replyHandler: { reply in
                Task { @MainActor in
                    self.sending.remove(file)
                    if Self.acceptedSessionReply(reply) {
                        self.pending.remove(file)
                        self.status = "Session synced"
                    } else {
                        self.status = "Session rejected by companion."
                    }
                }
            }, errorHandler: { _ in
                Task { @MainActor in
                    self.sending.remove(file)
                    self.enqueue(file)
                }
            })
        } else {
            enqueue(file)
        }
    }

    func sendArea(_ file: URL) {
        guard let connection else { if book != nil { pendingAreas.insert(file) }; return }
        guard !connection.outstandingFileTransfers.contains(where: { $0.file.fileURL == file }) else { return }
        #if os(iOS)
        guard let raw = book?.areaPack(file: file) else { return }
        let id = Self.digest(for: raw)
        transferStarted(id)
        connection.transferFile(file, metadata: ["kind": "area", "digest": id])
        #else
        connection.transferFile(file, metadata: ["kind": "area"])
        #endif
    }

    func cancelArea(_ file: URL) {
        pendingAreas.remove(file)
        #if os(iOS)
        if let raw = book?.areaPack(file: file) { transfers[Self.digest(for: raw)] = nil }
        #endif
        connection?.outstandingFileTransfers
            .filter { $0.file.fileURL.standardizedFileURL == file.standardizedFileURL }
            .forEach { $0.cancel() }
    }

    private func enqueue(_ file: URL) {
        guard pending.contains(file), let connection else { return }
        if !connection.outstandingFileTransfers.contains(where: { $0.file.fileURL.standardizedFileURL == file }) {
            connection.transferFile(file, metadata: nil)
        }
        status = "Queued for sync"
    }

    private func importSession(_ data: Data?) -> Bool {
        do {
            guard let book, let data, let json = String(data: data, encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            try book.receive(json)
            status = "Session synced"
            return true
        } catch {
            status = "Couldn’t import session. \(error.localizedDescription)"
            return false
        }
    }

    @MainActor
    func connected() {
        guard let connection else { return }
        applyLive(connection.receivedApplicationContext["live"] as? Data)
        #if os(iOS)
        receiveInventory(connection.receivedApplicationContext["inventory"] as? Data)
        for transfer in connection.outstandingFileTransfers {
            if let id = transfer.file.metadata?["digest"] as? Data { transferStarted(id) }
        }
        #else
        rebuildInventory()
        #endif
        publish(book?.active, pulse: book?.pulse)
        for file in pending { send(file) }
        let areas = pendingAreas
        pendingAreas.removeAll()
        for file in areas { sendArea(file) }
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState,
                             error: Error?) {
        Task { @MainActor in
            if let error { status = error.localizedDescription }
            else { connected() }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let data = context["live"] as? Data
        let snapshot = context["inventory"] as? Data
        Task { @MainActor in
            applyLive(data)
            #if os(iOS)
            receiveInventory(snapshot)
            #endif
        }
    }

    #if os(watchOS)
    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                             replyHandler: @escaping ([String: Any]) -> Void) {
        Task { @MainActor in
            if message["prepareWorkout"] != nil, (message["expires"] as? Date ?? .distantPast) <= Date() {
                replyHandler([:])
                return
            }
            applyLive(message["live"] as? Data)
            if let id = message["prepareWorkout"] as? Int64, let deadline = message["expires"] as? Date,
               let book, book.canAcceptWorkout(id, until: deadline) {
                replyHandler(["ready": id])
                return
            }
            replyHandler([:])
        }
    }
    #endif

    nonisolated func session(_ session: WCSession, didReceiveMessageData data: Data,
                             replyHandler: @escaping (Data) -> Void) {
        Task { @MainActor in replyHandler(Data([importSession(data) ? 1 : 0])) }
    }

    #if os(iOS)
    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                             replyHandler: @escaping ([String: Any]) -> Void) {
        Task { @MainActor in
            if let data = message["live"] as? Data {
                applyLive(data)
                replyHandler([:])
                return
            }
            guard Set(message.keys) == Set(["query", "name"]) || Set(message.keys) == Set(["query", "name", "center"]),
                  let query = message["query"] as? String, ["findProblems", "findRoutes"].contains(query),
                  let name = message["name"] as? String,
                  message["center"] == nil ? (3...60).contains(name.count) : name.isEmpty else {
                replyHandler(["error": "Invalid climb search request."])
                return
            }
            let bouldering = query == "findProblems"
            let center: [String: Double]?
            if let raw = message["center"] {
                guard let point = raw as? [String: Double], Set(point.keys) == Set(["lat", "lon"]),
                      point.values.allSatisfy({ $0.isFinite }),
                      let latitude = point["lat"], let longitude = point["lon"],
                      (-90...90).contains(latitude), (-180...180).contains(longitude) else {
                    replyHandler(["error": "Invalid climb search request."])
                    return
                }
                center = point
            } else { center = nil }
            do {
                let results = try await CatalogueDownload.findClimbs(name: name, center: center, bouldering: bouldering)
                guard results.count <= 100, results.reduce(0, { $0 + $1.utf8.count }) <= 48_000 else {
                    replyHandler(["error": "Climb search reply is too large."])
                    return
                }
                replyHandler(["results": results])
            } catch {
                replyHandler(["error": String(error.localizedDescription.prefix(120))])
            }
        }
    }
    #endif

    nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // The incoming URL expires when this callback returns.
        let metadata = file.metadata ?? [:]
        guard metadata["kind"] as? String != "memo" else { return }
        let isArea = metadata["kind"] as? String == "area"
        let id = metadata["digest"] as? Data
        let data = try? Data(contentsOf: file.fileURL)
        Self.imports.enter()
        Task { @MainActor in
            if isArea {
                var rejected: Data?
                do {
                    guard let book, let data, let raw = String(data: data, encoding: .utf8) else {
                        throw CocoaError(.fileReadCorruptFile)
                    }
                    try book.importAreaData(raw)
                    status = "Area imported"
                } catch {
                    rejected = id
                    status = "Area rejected. \(error.localizedDescription)"
                }
                #if os(watchOS)
                rebuildInventory(rejecting: rejected)
                publish(book?.active, pulse: book?.pulse)
                #endif
            } else { _ = importSession(data) }
            Self.imports.leave()
        }
    }

    nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
        let kind = fileTransfer.file.metadata?["kind"] as? String
        let id = fileTransfer.file.metadata?["digest"] as? Data
        let file = fileTransfer.file.fileURL.standardizedFileURL
        Task { @MainActor in
            #if os(iOS)
            if let id { transferFinished(id, succeeded: error == nil) }
            #endif
            if Self.successfulSessionTransfer(kind: kind, error: error) { pending.remove(file) }
            status = Self.fileTransferStatus(kind: kind, succeeded: error == nil)
        }
    }

    nonisolated static func fileTransferStatus(kind: String?, succeeded: Bool) -> String {
        let label = kind == "area" ? "Area" : "Session"
        return succeeded ? "\(label) transferred" : "\(label) transfer failed."
    }

    #if os(iOS)
    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in connected() }
    }
    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        Task { @MainActor in
            inventory = nil
            transfers.removeAll()
            session.activate()
        }
    }
    #endif
}
