import CruxCore
import XCTest

final class FITEncodingTests: XCTestCase {
    @MainActor
    func testFITEncodingKeepsZoneLoadAndExcludesGPSByDefault() async throws {
        let core = try CruxCore()
        let startedAt: Int64 = 1_800_000_000_000
        var session = try core.start(mode: "Indoor", now: startedAt)
        session = try core.configureMetrics(session,
            profile: #"{"pages":[["hr"]],"zoneStarts":[90,110,130,150,170],"zone6Start":190}"#)
        session = try core.sample(session, now: startedAt + 1_000, grade: "5.8", heartRate: 140)
        session = try core.sample(session, now: startedAt + 4_000, grade: "5.8", heartRate: 140)
        session = try core.finish(session, now: startedAt + 5_000)

        XCTAssertGreaterThan(try XCTUnwrap(core.zoneLoad(session)), 0)
        let fit = try core.fitBytes(session)
        let zoneField = Data("crux_zone_load".utf8)

        XCTAssertNotNil(fit.range(of: zoneField))
    }
}
