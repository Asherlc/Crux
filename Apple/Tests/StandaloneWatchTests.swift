#if os(watchOS)
import CruxCore
import XCTest

final class StandaloneWatchTests: XCTestCase {
    @MainActor
    func testCatalogueOffline() async throws {
        do {
            _ = try await CruxCore.lookupClimbs(bouldering: false, query: #"{"center":{"lat":38,"lon":-120}}"#) { _ in
                throw URLError(.notConnectedToInternet)
            }
            XCTFail("An offline lookup should report an unavailable catalogue")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("Catalogue unavailable"))
        }
    }

    @MainActor
    func testNearbyCatalogueWithoutPhone() async throws {
        for bouldering in [false, true] {
            let rows = try await CruxCore.lookupClimbs(bouldering: bouldering, query: #"{"center":{"lat":38,"lon":-120}}"#) { request in
                guard request.url == "https://api.openbeta.io", let body = request.body else {
                    throw URLError(.notConnectedToInternet)
                }
                let area = #""uuid":"06a4e59a-2992-45a8-9eab-2edaf723ca47","area_name":"Garden","pathTokens":["Garden"],"metadata":{"leaf":true,"lat":38,"lng":-120},"totalClimbs":2"#
                if body.contains("cragsWithin") {
                    return #"{"data":{"cragsWithin":[{\#(area)}]}}"#
                }
                return #"""
                {"data":{"area":{\#(area),"children":[],"climbs":[
                  {"uuid":"16a4e59a-2992-45a8-9eab-2edaf723ca41","name":"Pebble","type":{"bouldering":true},"grades":{"vscale":"V3"},"metadata":{"lat":38,"lng":-120}},
                  {"uuid":"16a4e59a-2992-45a8-9eab-2edaf723ca42","name":"Ramp","type":{"trad":true},"grades":{"yds":"5.9"},"metadata":{"lat":38,"lng":-120}}
                ]}}}
                """#
            }
            let pack = #"{"routes":[\#(rows.joined(separator: ","))]}"#
            let choices = try CruxCore().routes(areas: [pack, pack], latitude: 38, longitude: -120, mode: bouldering ? "Boulder" : "Outdoor")
            XCTAssertEqual(choices.map(\.name), [bouldering ? "Pebble" : "Ramp"])
        }
    }
}
#endif
