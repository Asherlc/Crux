import CruxCore
import XCTest

final class RouteReviewTests: XCTestCase {
    @MainActor
    func testGuidanceTerrainIsUnknownAcrossMissingElevationAndGapsButKeepsMeasuredFlatZero() async throws {
        let core = try CruxCore()
        let session = try core.start(mode: "Outdoor", now: 1000)
        let cases: [(String, Double?)] = [
            (#"{"name":"Missing","source":"test","routes":[],"approach":[[-119.6,37.7,null],[-119.6,37.702,1030]],"lines":[]}"#, nil),
            (#"{"name":"Gap","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.701,null],[-119.6,37.702,1000]],"lines":[]}"#, nil),
            (#"{"name":"Flat","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.702,1000]],"lines":[]}"#, 0)
        ]
        for (raw, expected) in cases {
            let area = try core.validateArea(raw)
            let guidance = try XCTUnwrap(core.guidance(session, area: area, latitude: 37.701, longitude: -119.6))
            XCTAssertEqual(guidance.ascent, expected)
            XCTAssertEqual(guidance.descent, expected)
        }
    }

    @MainActor
    func testRouteLookupRequiresCoordinatePairAndSupportsOfflineAndFreshLookup() async throws {
        let core = try CruxCore()
        let area = #"{"name":"Test Crag","source":"test","routes":[{"name":"Line","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"},{"discipline":"rock","system":"YDS","grade":"5.9"}]}],"approach":[],"lines":[]}"#
        let offline = try core.routes(areas: [area])
        XCTAssertEqual(offline.count, 1)
        XCTAssertEqual(try core.routes(areas: [area], latitude: 37.7, longitude: -119.6).count, 1)
        XCTAssertThrowsError(try core.routes(areas: [area], latitude: 37.7))
        XCTAssertThrowsError(try core.routes(areas: [area], longitude: -119.6))
    }
}
