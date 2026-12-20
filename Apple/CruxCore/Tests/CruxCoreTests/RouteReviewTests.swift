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

    @MainActor
    func testBoulderReviewKeepsOtherDetectionsAndNextSelection() async throws {
        let core = try CruxCore()
        let pack = try core.validateArea(#"{"name":"Wall","source":"test","routes":[{"name":"Slab","point":{"lat":38,"lon":-120},"pitches":[{"discipline":"boulder","system":"V","grade":"V4"}]},{"name":"Edge","point":{"lat":38,"lon":-120},"pitches":[{"discipline":"boulder","system":"Font","grade":"7A"}]},{"name":"Rope","point":{"lat":38,"lon":-120},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.9"}]}]}"#)
        let problems = try core.routes(areas: [pack], mode: "Boulder")
        XCTAssertEqual(problems.map(\.name), ["Slab", "Edge"])
        XCTAssertEqual(try core.routes(areas: [pack], latitude: 38, longitude: -120, mode: "Boulder").count, 2)
        let routes = try core.routes(areas: [pack])
        XCTAssertEqual(routes.map(\.name), ["Rope"])
        let nearbyRoutes = try core.routes(areas: [pack], latitude: 38, longitude: -120, mode: "Outdoor")
        XCTAssertEqual(nearbyRoutes.map(\.name), ["Rope"])
        var json = try core.start(mode: "Boulder", now: 0, automatic: true)
        XCTAssertThrowsError(try core.selectRoute(json, route: routes[0].json))
        json = try core.selectRoute(json, route: problems[0].json)
        for base in [0, 11000] {
            for (index, height) in [100, 100, 102, 103, 104, 100, 100].enumerated() {
                json = try core.sample(json, now: Int64(base + index * 1000), grade: "V4", altitude: Double(height))
            }
        }
        XCTAssertThrowsError(try core.review(json, index: 0, style: "Flash", problem: routes[0].json))
        json = try core.review(json, index: 0, style: "Flash", grade: "7A+", problem: problems[1].json)
        XCTAssertThrowsError(try core.review(json, index: 0, style: "Attempt"))
        let data = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let attempts = try XCTUnwrap(data["attempts"] as? [[String: Any]])
        XCTAssertEqual(attempts.compactMap { $0["routeName"] as? String }, ["Edge", "Slab"])
        XCTAssertEqual(attempts.compactMap { $0["grade"] as? String }, ["7A+", "V4"])
        XCTAssertEqual(attempts.compactMap { $0["unreviewed"] as? Bool }, [false, true])
        XCTAssertEqual((data["selectedProblem"] as? [String: String])?["name"], "Slab")
        XCTAssertEqual(try core.totals(json, now: 18000).hardest["Font"], "7A+")
    }
}
