import CruxCore
import XCTest

final class CruxCoreTests: XCTestCase {
    @MainActor
    func testGradesAndRecovery() async throws {
        let core = try CruxCore()
        XCTAssertEqual(try core.grades(system: "V").last, "V17")
        XCTAssertThrowsError(try core.totals("not JSON", now: 0))
        XCTAssertTrue(try core.grades(system: "YDS").contains("5.10a"))
    }

    @MainActor
    func testSessionRoundTrip() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 0)
        XCTAssertThrowsError(try core.startAttempt(json, grade: "5.10a", now: 1))
        json = try core.startAttempt(json, grade: "V4", now: 1000)
        json = try core.pause(json, now: 2000)
        let restored = try CruxCore()
        XCTAssertEqual(try restored.totals(json, now: 4000).climb, 1000)
        json = try restored.resume(json, now: 5000)
        json = try core.finishAttempt(json, style: "Flash", now: 6000)
        json = try core.finish(json, now: 7000)
        let totals = try CruxCore().totals(json, now: 9000)
        XCTAssertEqual(totals.totalDuration, 4000)
        XCTAssertEqual(totals.climb, 2000)
        XCTAssertEqual(totals.rest, 2000)
        XCTAssertEqual(totals.sends, 1)
        XCTAssertEqual(totals.hardest, ["V": "V4"])
    }

    @MainActor
    func testZoneLoad() async throws {
        let core = try CruxCore()
        XCTAssertNil(try core.zoneLoad("{}"))
        let json = #"{"hrZones":{"range":[90,110,130,150,170,190],"ms":[60000,0,0,0,0]}}"#
        XCTAssertEqual(try core.zoneLoad(json), 1)
    }

    @MainActor
    func testLeadFall() async throws {
        let core = try CruxCore()
        var state = "{}"
        var falls = [Double]()
        for (i, altitude) in [0, 1, 3.2, 3.5, 6, 3, 4.6].enumerated() {
            let event = try core.detect(state: state, now: Int64(i) * 1000, altitude: altitude, kind: "lead")
            state = event.state
            if let distance = event.fallM { falls.append(distance) }
        }
        XCTAssertEqual(falls, [3])
    }
}
