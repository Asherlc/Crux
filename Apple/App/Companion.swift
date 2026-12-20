import Foundation
import Observation
import WatchConnectivity
#if os(watchOS)
import Combine
#endif

struct LiveStatus: Codable {
    let id: Int64
    let title, phase: String
    let grade: String?
    let sends, routes: Int
    let elapsed: Int64
    let pulse: Double?
    let updated: Date
    var paused: Bool? = nil
    var trace: [[Double]]? = nil
    var pins: [[Double]]? = nil
}

@MainActor @Observable
final class Companion: NSObject, WCSessionDelegate {
    private enum ProblemLookupError: LocalizedError {
        case unavailable, invalidRequest, failed
        var errorDescription: String? {
            switch self {
            case .unavailable: return "Problem search is unavailable."
            case .invalidRequest: return "Problem search request is invalid."
            case .failed: return "Problem search failed."
            }
        }
    }

    nonisolated private static let imports = DispatchGroup()
    private weak var book: Logbook?
    private var pending = Set<URL>()
    private var pendingAreas = Set<URL>()
    private(set) var remote: LiveStatus?
    private(set) var status: String?
    private(set) var locationSharing = false

    func setSharing(_ enabled: Bool) {
        locationSharing = enabled
        publish(book?.active, pulse: book?.pulse)
    }

    func activate(book: Logbook) {
        guard WCSession.isSupported() else { return }
        self.book = book
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    @MainActor
    func findProblems(name: String, center: [String: Double]?) async throws -> [String] {
        guard center == nil ? (3...60).contains(name.count) : name.isEmpty else {
            throw ProblemLookupError.invalidRequest
        }
        #if os(iOS)
        return try await CatalogueDownload.findProblems(name: name, center: center)
        #else
        guard let connection, connection.isReachable else { throw ProblemLookupError.unavailable }
        return try await withCheckedThrowingContinuation { continuation in
            var message: [String: Any] = ["query": "findProblems", "name": name]
            if let center { message["center"] = center }
            connection.sendMessage(message, replyHandler: { reply in
                guard let results = reply["results"] as? [String], results.count <= 100,
                      results.reduce(0, { $0 + $1.utf8.count }) <= 48_000 else {
                    continuation.resume(throwing: ProblemLookupError.failed)
                    return
                }
                continuation.resume(returning: results)
            }, errorHandler: { _ in
                continuation.resume(throwing: ProblemLookupError.unavailable)
            })
        }
        #endif
    }

    #if os(watchOS)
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
        guard book != nil, WCSession.default.activationState == .activated else { return nil }
        #if os(iOS)
        guard WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { return nil }
        #endif
        return WCSession.default
    }

    func publish(_ entry: Entry?, pulse: Double?) {
        if entry == nil { locationSharing = false }
        guard let connection else { return }
        do {
            var context: [String: Any] = ["recording": entry != nil]
            if let entry {
                let projection = locationSharing && entry.session.phase != "paused"
                    ? try book?.core.live(entry.json, now: Int64(Date().timeIntervalSince1970 * 1000)) : nil
                let snapshot = LiveStatus(id: entry.id, title: entry.title, phase: entry.session.phase,
                                          grade: entry.session.current?.grade, sends: entry.totals.sends,
                                          routes: entry.session.attempts.count, elapsed: entry.totals.totalDuration,
                                          pulse: pulse, updated: Date(), paused: projection?.paused,
                                          trace: projection?.trace, pins: projection?.pins)
                context["live"] = try JSONEncoder().encode(snapshot)
            }
            try connection.updateApplicationContext(context)
        } catch {
            status = "Live update unavailable."
        }
    }

    func send(_ file: URL, manual: Bool = false) {
        guard let connection else {
            if book != nil { pending.insert(file) }
            if manual { status = "Waiting for the companion app." }
            return
        }
        // Foreground acknowledgement also works in simulator pairs. When the
        // peer is asleep, let WatchConnectivity deliver the durable file.
        if connection.isReachable, let data = try? Data(contentsOf: file), data.count < 48_000 {
            status = "Sending session…"
            connection.sendMessageData(data, replyHandler: { reply in
                Task { @MainActor in
                    self.status = reply == Data([1]) ? "Session synced" : "Session rejected by companion."
                }
            }, errorHandler: { _ in
                Task { @MainActor in self.enqueue(file) }
            })
        } else {
            enqueue(file)
        }
    }

    func sendMemo(_ file: URL, session id: Int64, pin: Int) {
        guard let connection else { status = "Connect the companion app to send this memo."; return }
        do {
            let validated = try MemoStore.validate(file)
            connection.transferFile(validated, metadata: ["kind": "memo", "session": id, "pin": pin])
            status = "Memo queued for iPhone"
        } catch { status = "Memo could not be sent. \(error.localizedDescription)" }
    }

    func sendArea(_ file: URL) {
        guard let connection else { if book != nil { pendingAreas.insert(file) }; return }
        guard !connection.outstandingFileTransfers.contains(where: { $0.file.fileURL == file }) else { return }
        connection.transferFile(file, metadata: ["kind": "area"])
    }

    private func enqueue(_ file: URL) {
        guard let connection else { pending.insert(file); return }
        if !connection.outstandingFileTransfers.contains(where: { $0.file.fileURL == file }) {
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
            if let remote, book.history.contains(where: { $0.id == remote.id }) { self.remote = nil }
            status = "Session synced"
            return true
        } catch {
            status = "Couldn’t import session. \(error.localizedDescription)"
            return false
        }
    }

    private func update(_ data: Data?) {
        let snapshot = data.flatMap { try? JSONDecoder().decode(LiveStatus.self, from: $0) }
        remote = book?.history.contains(where: { $0.id == snapshot?.id }) == true ? nil : snapshot
    }

    private func connected() {
        guard let connection else { return }
        update(connection.receivedApplicationContext["live"] as? Data)
        publish(book?.active, pulse: book?.pulse)
        let files = pending
        pending.removeAll()
        for file in files { send(file) }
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
        Task { @MainActor in update(data) }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessageData data: Data,
                             replyHandler: @escaping (Data) -> Void) {
        Task { @MainActor in replyHandler(Data([importSession(data) ? 1 : 0])) }
    }

    #if os(iOS)
    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                             replyHandler: @escaping ([String: Any]) -> Void) {
        guard Set(message.keys) == Set(["query", "name"]) || Set(message.keys) == Set(["query", "name", "center"]),
              message["query"] as? String == "findProblems",
              let name = message["name"] as? String,
              message["center"] == nil ? (3...60).contains(name.count) : name.isEmpty else {
            replyHandler(["error": "Invalid problem search request."])
            return
        }
        let center: [String: Double]?
        if let raw = message["center"] {
            guard let point = raw as? [String: Double], Set(point.keys) == Set(["lat", "lon"]),
                  point.values.allSatisfy({ $0.isFinite }),
                  let latitude = point["lat"], let longitude = point["lon"],
                  (-90...90).contains(latitude), (-180...180).contains(longitude) else {
                replyHandler(["error": "Invalid problem search request."])
                return
            }
            center = point
        } else { center = nil }
        Task { @MainActor in
            do {
                let results = try await CatalogueDownload.findProblems(name: name, center: center)
                guard results.count <= 100, results.reduce(0, { $0 + $1.utf8.count }) <= 48_000 else {
                    replyHandler(["error": "Problem search reply is too large."])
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
        let isMemo = metadata["kind"] as? String == "memo"
        let memoID = metadata["session"] as? Int64
        let memoPin = metadata["pin"] as? Int ?? 0
        let isArea = metadata["kind"] as? String == "area"
        let data: Data?
        if isMemo {
            let bytes = try? file.fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize
            if let bytes, bytes > 0, bytes <= MemoStore.sharingLimit {
                data = try? Data(contentsOf: file.fileURL)
            } else { data = nil }
        } else { data = try? Data(contentsOf: file.fileURL) }
        Self.imports.enter()
        Task { @MainActor in
            if isMemo, let data, let memoID, (0...12).contains(memoPin) {
                do { try MemoStore.importData(data, session: memoID, pin: memoPin); status = "Memo received" }
                catch { status = "Memo rejected. \(error.localizedDescription)" }
            } else if isArea, let data, let raw = String(data: data, encoding: .utf8) {
                do { try book?.importAreaData(raw); status = "Area imported" }
                catch { status = "Area rejected. \(error.localizedDescription)" }
            } else { _ = importSession(data) }
            Self.imports.leave()
        }
    }

    nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
        let kind = fileTransfer.file.metadata?["kind"] as? String
        Task { @MainActor in
            status = Self.fileTransferStatus(kind: kind, succeeded: error == nil)
        }
    }

    nonisolated static func fileTransferStatus(kind: String?, succeeded: Bool) -> String {
        let label = kind == "memo" ? "Memo" : kind == "area" ? "Area" : "Session"
        return succeeded ? "\(label) transferred" : "\(label) transfer failed."
    }

    #if os(iOS)
    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in connected() }
    }
    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }
    #endif
}
