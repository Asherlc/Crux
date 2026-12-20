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
}

@MainActor @Observable
final class Companion: NSObject, WCSessionDelegate {
    nonisolated private static let imports = DispatchGroup()
    private weak var book: Logbook?
    private var pending = Set<URL>()
    private(set) var remote: LiveStatus?
    private(set) var status: String?

    func activate(book: Logbook) {
        guard WCSession.isSupported() else { return }
        self.book = book
        WCSession.default.delegate = self
        WCSession.default.activate()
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
                                          routes: entry.totals.routes, elapsed: entry.totals.totalDuration,
                                          pulse: pulse, updated: Date())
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

    nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // The incoming URL expires when this callback returns.
        let data = try? Data(contentsOf: file.fileURL)
        Self.imports.enter()
        Task { @MainActor in
            _ = importSession(data)
            Self.imports.leave()
        }
    }

    nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
        Task { @MainActor in
            status = error == nil ? "Session transferred" : "Transfer failed. Retry from the logbook."
        }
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
