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
    var isConnected: Bool { book != nil }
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
    private(set) var status: String?
    private var incomingEnded: Int64 = 0
    private var incomingUpdated: Date = .distantPast
    private var lastPublishedID: Int64?

    // Each device persists the same ID before it sends its part of the handshake.
    // On iPhone this reserves the recorder. On Watch it identifies the recording
    // to release, even if the app quit before the approval arrived.
    private(set) var watchID: Int64?
    private(set) var stateLoadError = false
    private var watchFile: URL? { book?.companionDirectory.appending(path: "watchStart.state") }

    func bind(for book: Logbook) {
        self.book = book
        guard let watchFile else { return }
        do {
            watchID = try JSONDecoder().decode(Int64.self, from: Data(contentsOf: watchFile))
            #if os(iOS)
            if let watchID, book.history.contains(where: { $0.id == watchID }) { releaseWatchGrant(watchID) }
            #endif
        } catch CocoaError.fileReadNoSuchFile {
            watchID = nil
        } catch {
            stateLoadError = true
            status = "Couldn’t restore the watch session. \(error.localizedDescription)"
        }
    }

    func activate(book: Logbook) {
        bind(for: book)
        guard WCSession.isSupported() else { return }
        let names = UserDefaults.standard.stringArray(forKey: pendingKey) ?? []
        pending = Self.restorePending(names, directory: book.companionDirectory)
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func rememberWatchStart(_ id: Int64) throws {
        guard let watchFile else { throw CocoaError(.fileNoSuchFile) }
        try JSONEncoder().encode(id).write(to: watchFile, options: .atomic)
        watchID = id
    }

    #if os(iOS)
    private func releaseWatchGrant(_ id: Int64) {
        guard watchID == id, let watchFile else { return }
        do {
            try FileManager.default.removeItem(at: watchFile)
            watchID = nil
            incomingEnded = max(incomingEnded, id)
            if remote?.id == id { remote = nil }
        } catch {
            status = "Couldn’t clear the watch session. \(error.localizedDescription)"
        }
    }

    // Runs on the same main actor as Logbook.start, with no suspension before
    // the grant is durable. A phone start holds book.starting across Health UI.
    func watchStartReply(id: Int64, previous: Int64? = nil) -> [String: Any] {
        if let previous, previous < id { releaseWatchGrant(previous) }
        guard let book, !stateLoadError, !book.starting, book.active == nil,
              remote == nil, watchID == nil, id > incomingEnded,
              !book.history.contains(where: { $0.id == id }) else {
            var reply: [String: Any] = ["approved": false]
            if let active = book?.active {
                reply["live"] = try? JSONEncoder().encode(liveUpdate(for: active, pulse: book?.pulse))
            }
            return reply
        }
        do {
            try rememberWatchStart(id)
            return ["approved": true, "id": id]
        } catch {
            status = "Couldn’t reserve the watch session. \(error.localizedDescription)"
            return ["approved": false]
        }
    }
    #else
    func requestApproval() async throws -> Int64? {
        guard let connection, connection.isReachable else { return nil }
        let id = max(milliseconds(), (watchID ?? 0) + 1)
        var request = ["id": id]
        request["previous"] = watchID
        try rememberWatchStart(id)

        // WCSession can remain reachable after the phone drops out. Finishing
        // the stream makes late callbacks harmless and lets the user retry.
        let (stream, continuation) = AsyncStream<[String: Any]>.makeStream()
        connection.sendMessage(["startRequest": request],
                               replyHandler: { continuation.yield($0) },
                               errorHandler: { _ in continuation.finish() })
        let timeout = Task {
            try await Task.sleep(for: .seconds(20))
            continuation.finish()
        }
        defer { timeout.cancel(); continuation.finish() }
        for await reply in stream {
            if reply["approved"] as? Bool == true, reply["id"] as? Int64 == id { return id }
            applyLive(reply["live"] as? Data)
            break
        }
        return nil
    }
    #endif

    func receivedFinished(_ id: Int64) {
        if remote?.id == id {
            remote = nil
            incomingEnded = max(incomingEnded, id)
        }
        #if os(iOS)
        releaseWatchGrant(id)
        #endif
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

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        Task { @MainActor in
            rebuildInventory()
            publish(book?.active, pulse: book?.pulse)
        }
    }
    #endif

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
            return LiveUpdate(live: live, updated: now, lastEnded: nil)
        }
        #if os(watchOS)
        // An in-flight proposal must never look like a discarded recording.
        guard book?.starting != true else { return nil }
        let ended = watchID ?? lastPublishedID
        #else
        let ended = lastPublishedID
        #endif
        return LiveUpdate(live: nil, updated: now, lastEnded: ended)
    }

    func publish(_ entry: Entry?, pulse: Double?) {
        guard let connection, let update = liveUpdate(for: entry, pulse: pulse) else { return }
        do {
            let live = try JSONEncoder().encode(update)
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
        if let live = update.live {
            guard live.id > incomingEnded,
                  live.id >= (remote?.id ?? Int64.min),
                  book?.active == nil,
                  book?.history.contains(where: { $0.id == live.id }) != true else { return }
            remote = live
            incomingUpdated = update.updated
        } else {
            if let ended = update.lastEnded, ended < (remote?.id ?? Int64.min) { return }
            #if os(iOS)
            if let ended = update.lastEnded { releaseWatchGrant(ended) }
            #endif
            incomingEnded = max(incomingEnded, update.lastEnded ?? remote?.id ?? 0)
            remote = nil
            incomingUpdated = update.updated
        }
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
    private func connected() {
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
            applyLive(message["live"] as? Data)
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
            if let request = message["startRequest"] as? [String: Any], let id = request["id"] as? Int64 {
                replyHandler(watchStartReply(id: id, previous: request["previous"] as? Int64))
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
    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        Task { @MainActor in publish(book?.active, pulse: book?.pulse) }
    }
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
