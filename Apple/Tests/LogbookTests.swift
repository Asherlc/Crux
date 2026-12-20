import XCTest
#if os(watchOS)
@testable import CruxWatch
#else
@testable import Crux
#endif

final class LogbookTests: XCTestCase {
    @MainActor
    func testRecordingAndCompanionImport() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let sender = root.appending(path: "sender")
        let receiver = root.appending(path: "receiver")
        let book = try Logbook(directory: sender)
        let peer = try Logbook(directory: receiver)
        let now = milliseconds() - 10000
        book.save { core, _ in try core.start(mode: "Boulder", now: now) }
        let start = try XCTUnwrap(book.active)
        book.save { core, _ in try core.startAttempt(start.json, grade: "V4", now: now + 1000) }
        book.sample(heartRate: 134)
        let climb = try XCTUnwrap(book.active)
        book.save { try $0.pause(climb.json, now: $1) }
        let recovered = try Logbook(directory: sender)
        let paused = try XCTUnwrap(recovered.active)
        XCTAssertEqual(paused.session.phase, "paused")
        XCTAssertEqual(paused.totals.heartRateAvg, 134)
        XCTAssertThrowsError(try peer.receive(paused.json))
        XCTAssertThrowsError(try peer.receive("invalid JSON"))
        recovered.save { try $0.resume(paused.json, now: $1) }
        let resumed = try XCTUnwrap(recovered.active)
        recovered.save { try $0.finishAttempt(resumed.json, style: "Flash", now: $1) }
        let rest = try XCTUnwrap(recovered.active)
        recovered.save { try $0.finish(rest.json, now: $1) }
        let finished = try XCTUnwrap(recovered.history.first)
        try peer.receive(finished.json)
        try peer.receive(finished.json)
        XCTAssertNil(peer.active)
        XCTAssertEqual(peer.history.count, 1)
        XCTAssertEqual(peer.history.first?.totals.sends, 1)
        let conflict = finished.json.replacingOccurrences(of: "V4", with: "V5")
        XCTAssertThrowsError(try peer.receive(conflict))
        let reopened = try Logbook(directory: receiver)
        XCTAssertEqual(reopened.history.map(\.json), [finished.json])
    }
}
