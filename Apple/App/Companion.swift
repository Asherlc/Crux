import Foundation
import Observation
import WatchConnectivity
import CryptoKit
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
    private var pending = Set<URL>()
    private var pendingAreas = Set<URL>()
    private var inventory: AreaInventory?
    #if os(iOS)
    private var transfers: [Data: AreaStatus] = [:]
    #endif
    private(set) var remote: LiveStatus?
    private(set) var status: String?

    func activate(book: Logbook) {
        guard WCSession.isSupported() else { return }
        self.book = book
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    nonisolated static func digest(for raw: String) -> Data {
        Data(SHA256.hash(data: Data(raw.utf8)))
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
        guard center == nil ? (3...60).contains(name.count) : bouldering && name.isEmpty else {
            throw ClimbLookupError.invalidRequest
        }
        #if os(iOS)
        return try await CatalogueDownload.findClimbs(name: name, center: center, bouldering: bouldering)
        #else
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
        guard let connection else { return }
        do {
            var context: [String: Any] = ["recording": entry != nil]
            if let entry {
                let snapshot = LiveStatus(id: entry.id, title: entry.title, phase: entry.session.phase,
                                          grade: entry.session.current?.grade, sends: entry.totals.sends,
                                          routes: entry.session.attempts.count, elapsed: entry.totals.totalDuration,
                                          pulse: pulse, updated: Date())
                context["live"] = try JSONEncoder().encode(snapshot)
            }
            #if os(watchOS)
            if inventory == nil { rebuildInventory() }
            if let inventory {
                context["inventory"] = try JSONEncoder().encode(inventory)
            }
            #endif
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

    @MainActor
    private func connected() {
        guard let connection else { return }
        update(connection.receivedApplicationContext["live"] as? Data)
        #if os(iOS)
        receiveInventory(connection.receivedApplicationContext["inventory"] as? Data)
        for transfer in connection.outstandingFileTransfers {
            if let id = transfer.file.metadata?["digest"] as? Data { transferStarted(id) }
        }
        #else
        rebuildInventory()
        #endif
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
        let snapshot = context["inventory"] as? Data
        Task { @MainActor in
            update(data)
            #if os(iOS)
            receiveInventory(snapshot)
            #endif
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessageData data: Data,
                             replyHandler: @escaping (Data) -> Void) {
        Task { @MainActor in replyHandler(Data([importSession(data) ? 1 : 0])) }
    }

    #if os(iOS)
    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                             replyHandler: @escaping ([String: Any]) -> Void) {
        guard Set(message.keys) == Set(["query", "name"]) || Set(message.keys) == Set(["query", "name", "center"]),
              let query = message["query"] as? String, ["findProblems", "findRoutes"].contains(query),
              let name = message["name"] as? String,
              message["center"] == nil ? (3...60).contains(name.count) : query == "findProblems" && name.isEmpty else {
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
        Task { @MainActor in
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
        Task { @MainActor in
            #if os(iOS)
            if let id { transferFinished(id, succeeded: error == nil) }
            #endif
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
