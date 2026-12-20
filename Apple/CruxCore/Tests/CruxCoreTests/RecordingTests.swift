import CruxCore
import XCTest

final class RecordingTests: XCTestCase {
    @MainActor
    func testBoulderTraceAndReview() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 0, automatic: true)
        for (i, height) in [2, 2.1, 2.8, 3.7, 4, 2.2, 2.1, 2].enumerated() {
            if i == 3 {
                json = try core.pause(json, now: 3100)
                json = try core.resume(json, now: 3500)
            }
            json = try core.sample(json, now: Int64(i + 1) * 1000, grade: "V3", altitude: height, heartRate: 125)
        }
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(raw["phase"] as? String, "rest")
        XCTAssertEqual(raw["hrCount"] as? Int, 8)
        let attempts = try XCTUnwrap(raw["attempts"] as? [[String: Any]])
        XCTAssertEqual(attempts.count, 1)
        XCTAssertEqual(attempts.first?["unreviewed"] as? Bool, true)
        XCTAssertEqual(attempts.first?["grade"] as? String, "V3")
        XCTAssertEqual(try core.totals(json, now: 9000).sends, 0)
        let discarded = try core.review(json, index: 0, style: "discard")
        XCTAssertEqual(try core.totals(discarded, now: 9000).routes, 0)
        json = try core.review(json, index: 0, style: "Flash")
        let totals = try core.totals(json, now: 9000)
        XCTAssertEqual(totals.sends, 1)
        XCTAssertEqual(totals.hardest["V"], "V3")
    }

    @MainActor
    func testMotionAssistedStartAndLeadFall() async throws {
        let core = try CruxCore()
        var boulder = try core.start(mode: "Boulder", now: 0, automatic: true)
        for (i, height) in [0.0, 0.4, 1.0].enumerated() {
            let time = Int64(i + 1) * 1000
            boulder = try core.sample(boulder, now: time, grade: "V2", altitude: height,
                                      motion: [[Double(time), 0, 0, 980.665, 0, 20, 0]])
        }
        XCTAssertGreaterThan(try core.totals(boulder, now: 4000).climb, 0)

        var lead = try core.start(mode: "Indoor", now: 0, automatic: true)
        for (i, height) in [0, 1, 3.2, 3.5, 6, 3, 4.6, 0, 0].enumerated() {
            lead = try core.sample(lead, now: Int64(i + 1) * 1000, grade: "5.9", altitude: height)
        }
        let totals = try core.totals(lead, now: 10000)
        XCTAssertEqual(totals.falls, 1)
        XCTAssertGreaterThan(totals.ascentM, 5)
    }

    @MainActor
    func testManualAndPausedSamples() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Indoor", now: 0)
        for i in 1...6 {
            json = try core.sample(json, now: Int64(i) * 1000, grade: "5.8", altitude: Double(i * 2))
        }
        json = try core.startAttempt(json, grade: "5.8", now: 7000)
        json = try core.pause(json, now: 8000)
        XCTAssertEqual(try core.sample(json, now: 9000, grade: "5.8", altitude: 20, heartRate: 180), json)
    }
}
