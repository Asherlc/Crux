import CruxCore
import XCTest

final class RouteReviewTests: XCTestCase {
    @MainActor
    func testGuidanceTerrainIsUnknownAcrossMissingElevationAndGapsButKeepsMeasuredFlatZero() async throws {
        let core = try CruxCore()
        let session = try core.start(mode: "Outdoor", now: 1000)
        let cases: [(String, Double?, Double?)] = [
            (#"{"name":"Missing","source":"test","routes":[],"approach":[[-119.6,37.7,null],[-119.6,37.702,1030]],"lines":[]}"#, nil, nil),
            (#"{"name":"Gap","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.701,null],[-119.6,37.702,1000]],"lines":[]}"#, nil, nil),
            (#"{"name":"Missing all","source":"test","routes":[],"approach":[[-119.6,37.7,null],[-119.6,37.702,null]],"lines":[]}"#, nil, nil),
            (#"{"name":"Duplicate equal","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.7,1000],[-119.6,37.702,1030]],"lines":[]}"#, 30, 0),
            (#"{"name":"Duplicate different","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.7,1030],[-119.6,37.702,1030]],"lines":[]}"#, nil, nil),
            (#"{"name":"Flat","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.702,1000]],"lines":[]}"#, 0, 0)
        ]
        for (raw, expectedAscent, expectedDescent) in cases {
            let area = try core.validateArea(raw)
            let guidance = try XCTUnwrap(core.guidance(session, area: area, latitude: 37.701, longitude: -119.6))
            XCTAssertEqual(guidance.ascent, expectedAscent)
            XCTAssertEqual(guidance.descent, expectedDescent)
        }
    }

    @MainActor
    func testRouteLookupRequiresCoordinatePairAndSupportsOfflineAndFreshLookup() async throws {
        let core = try CruxCore()
        let area = #"{"name":"Test Crag","source":"test","routes":[{"name":"Line","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"},{"discipline":"rock","system":"YDS","grade":"5.9"}]},{"name":"Far Line","point":{"lat":40.0,"lon":-120.0},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.10a"}]}],"approach":[],"lines":[]}"#
        let offline = try core.routes(areas: [area])
        XCTAssertEqual(offline.map(\.name), ["Line", "Far Line"])
        let nearby = try core.routes(areas: [area], latitude: 37.7, longitude: -119.6)
        XCTAssertEqual(nearby.map(\.name), ["Line"])
        XCTAssertThrowsError(try core.routes(areas: [area], latitude: 37.7))
        XCTAssertThrowsError(try core.routes(areas: [area], longitude: -119.6))
    }
}
