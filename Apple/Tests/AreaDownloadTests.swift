#if os(iOS)
import CruxCore
import XCTest
@testable import Crux

final class AreaDownloadTests: XCTestCase {
    private func pack(_ name: String, provider: String, path: [String], routes routeNames: [String],
                      note: String? = nil) -> String {
        let routes: [[String: Any]] = routeNames.map { route in
            ["name": route, "point": ["lat": 37.7, "lon": -119.6],
             "pitches": [["discipline": "rock", "system": "YDS", "grade": "5.8"]]]
        }
        var object: [String: Any] = [
            "name": "\(name) [\(provider)]",
            "source": note ?? "\(provider) partial, approximate. Area total 0 unsupported climbs omitted.",
            "path": path,
            "routes": routes,
            "approach": [],
            "lines": []
        ]
        if path.isEmpty { object.removeValue(forKey: "path") }
        return String(decoding: try! JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    func testGroupingPathUsesQueryPrefixForRootNavigation() {
        let path = ["California", "San Francisco Bay Area", "Boy Scout Rocks", "Lower Tier"]
        XCTAssertEqual(AreaCatalogue.groupingPath(for: path, query: "  boy scout  "),
                       ["California", "San Francisco Bay Area", "Boy Scout Rocks"])
        XCTAssertEqual(AreaCatalogue.groupingPath(for: path, query: "BOY SCOUT ROCKS"),
                       ["California", "San Francisco Bay Area", "Boy Scout Rocks"])
        XCTAssertEqual(AreaCatalogue.groupingPath(for: path, query: "rocks"),
                       ["California", "San Francisco Bay Area", "Boy Scout Rocks"])
        XCTAssertEqual(AreaCatalogue.groupingPath(for: path, query: "no such area"), path)
    }

    func testResultsKeepUnrelatedCanonicalPathsDistinct() {
        let counts = ["Lower Tier": 19, "Middle Tier": 9, "Upper Tier": 5]
        let diablo = counts.map { tier, routes in
            pack(tier, provider: "mountain-project",
                 path: ["California", "East Bay", "Mount Diablo", "Boy Scout Rocks", tier],
                 routes: (0..<routes).map { "\(tier)-\($0)" })
        }
        let alaska = pack("Upper Boy Scout Rock", provider: "openbeta",
                          path: ["USA", "Alaska", "Seward", "Boy Scout Rocks", "Upper Boy Scout Rock"],
                          routes: ["Tallest", "Shortest", "Middle"])
        let groups = AreaCatalogue.groups(from: diablo + [alaska], query: "boy scout rocks")

        XCTAssertEqual(groups.count, 2)
        let project = try! XCTUnwrap(groups.first { $0.provider == .mountainProject })
        XCTAssertEqual(project.path, ["California", "East Bay", "Mount Diablo", "Boy Scout Rocks"])
        XCTAssertEqual(project.name, "Boy Scout Rocks")
        XCTAssertEqual(project.ancestors, "California › East Bay › Mount Diablo")
        XCTAssertEqual(project.childNames, ["Lower Tier", "Middle Tier", "Upper Tier"])
        XCTAssertEqual(project.childCount, 3)
        XCTAssertEqual(project.routeCount, 33)

        let openBeta = try! XCTUnwrap(groups.first { $0.provider == .openBeta })
        XCTAssertEqual(openBeta.path, ["USA", "Alaska", "Seward", "Boy Scout Rocks"])
        XCTAssertEqual(openBeta.routeCount, 3)
    }

    func testUnifiedHierarchyCombinesBothSourcesAndRecursiveRouteCounts() {
        let root = pack("Garden", provider: "Mountain Project + OpenBeta", path: ["Park", "Garden"], routes: ["Root", "Root 2"], note: "Mountain Project + OpenBeta")
        let child = pack("West", provider: "Mountain Project + OpenBeta", path: ["Park", "Garden", "West"], routes: ["West 1", "West 2"], note: "openbeta partial, approximate · child")
        let groups = AreaCatalogue.groups(from: [root, child], query: "Garden")
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].provider, .combined)
        XCTAssertEqual(groups[0].path, ["Park", "Garden"])
        XCTAssertEqual(groups[0].routeCount, 4)
        let west = groups[0].child("West")
        XCTAssertEqual(west.routeCount, 2)
        XCTAssertEqual(west.provider, .openBeta)
        XCTAssertEqual(west.groupingProvider, .combined)
    }

    func testSplitPacksWithSamePathCombineRoutesInOneGroup() {
        let first = pack("Mega Wall [1/2]", provider: "openbeta", path: ["USA", "Mega Wall"], routes: ["A", "B"])
        let second = pack("Mega Wall [2/2]", provider: "openbeta", path: ["USA", "Mega Wall"], routes: ["C"])
        let groups = AreaCatalogue.groups(from: [first, second], query: "mega")

        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].packs.count, 2)
        XCTAssertEqual(groups[0].childCount, 0)
        XCTAssertEqual(groups[0].routeCount, 3)
        XCTAssertEqual(groups[0].directRoutes.map(\.name), ["A", "B", "C"])
    }

    func testDrillDownHandlesArbitraryDepthAndMixedRoutesWithChildren() {
        let zone = pack("Zone", provider: "mountain-project", path: ["Park", "Zone"], routes: ["Front"])
        let north = pack("North", provider: "mountain-project", path: ["Park", "Zone", "North"], routes: ["Mid"])
        let pinnacle = pack("Pinnacle", provider: "mountain-project",
                            path: ["Park", "Zone", "North", "Pinnacle"], routes: ["Deep1", "Deep2"])
        let group = try! XCTUnwrap(AreaCatalogue.groups(from: [zone, north, pinnacle], query: "zone").first)

        XCTAssertEqual(group.routeCount, 4)
        XCTAssertEqual(group.childNames, ["North"])
        XCTAssertEqual(group.directRoutes.map(\.name), ["Front"])

        let northGroup = group.child("North")
        XCTAssertEqual(northGroup.path, group.path + ["North"])
        XCTAssertEqual(northGroup.childNames, ["Pinnacle"])
        XCTAssertEqual(northGroup.directRoutes.map(\.name), ["Mid"])
        XCTAssertEqual(northGroup.routeCount, 3)
        XCTAssertEqual(northGroup.child("Pinnacle").directRoutes.map(\.name), ["Deep1", "Deep2"])
    }

    @MainActor
    func testWrappedPackKeepsOriginalRawAndParsesAlignedRouteLinks() throws {
        let original = pack("Granite Wall", provider: "openbeta", path: ["Yosemite", "Granite Wall"], routes: ["North Arete", "South Face"])
        let links: [[[String: String]]] = [
            [["providerId": "mountain-project", "externalId": "123", "url": "https://www.mountainproject.com/route/123/north-arete"]],
            [["providerId": "kaya", "externalId": "south-face", "url": "https://kaya-app.kayaclimb.com/climb/south-face"]]
        ]
        let details = ["8a.nu · Biographie · Description: Sunny face", "8a.nu · Biographie · Average rating: 4"]
        let wrapper = String(decoding: try JSONSerialization.data(withJSONObject: ["raw": original, "links": links, "areaDetails": details]), as: UTF8.self)

        let parsed = try XCTUnwrap(AreaCatalogue.Pack(raw: wrapper))
        XCTAssertEqual(parsed.raw, original)
        XCTAssertEqual(parsed.routes.map(\.name), ["North Arete", "South Face"])
        XCTAssertEqual(parsed.routes.map(\.area), ["Granite Wall", "Granite Wall"])
        XCTAssertEqual(parsed.routes[0].sources.first?.link?.title, "Mountain Project")
        XCTAssertEqual(parsed.routes[1].sources.first?.link?.title, "KAYA")
        XCTAssertEqual(parsed.areaDetails, details)
        let group = try XCTUnwrap(AreaCatalogue.groups(from: [wrapper], query: "Granite Wall").first)
        XCTAssertEqual(group.areaDetails, details)
        XCTAssertEqual(group.child("Unrelated").areaDetails, [])

        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let canonical = try book.core.validateArea(original)
        XCTAssertEqual(try book.saveDownloads([original]), 1)
        XCTAssertEqual(try book.saveDownloads([parsed.download]), 0)
        XCTAssertEqual(try book.saveDownloads([wrapper]), 0)
        let file = try XCTUnwrap(book.downloadedAreas.first?.file)
        let reopened = try Logbook(directory: root)
        XCTAssertEqual(reopened.areaPack(file: file), canonical)
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), canonical)
        XCTAssertEqual(reopened.downloadedGroup(file: file)?.directRoutes.map(\.sources), parsed.routes.map(\.sources))
        XCTAssertEqual(reopened.downloadedGroup(file: file)?.areaDetails, details)
        XCTAssertTrue(reopened.hasDownload(parsed))
        try reopened.deleteArea(file: file)
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: file.deletingLastPathComponent().path).isEmpty)
    }

    @MainActor
    func testLegacyLinksSidecarLoadsAndMissingDetailsAreRefreshed() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let original = pack("Granite Wall", provider: "openbeta", path: ["Yosemite", "Granite Wall"], routes: ["North Arete"])
        let links: [[[String: String]]] = [[
            ["providerId": "openbeta", "externalId": "route-1", "url": "https://openbeta.io/climb/route-1"]
        ]]
        let details = ["8a.nu · Biographie · Sunny face"]
        let wrapper = String(decoding: try JSONSerialization.data(withJSONObject: ["raw": original, "links": links, "areaDetails": details]), as: UTF8.self)
        let cataloguePack = try XCTUnwrap(AreaCatalogue.Pack(raw: wrapper))
        XCTAssertEqual(try book.saveDownloads([original]), 1)
        let file = try XCTUnwrap(book.downloadedAreas.first?.file)
        try JSONEncoder().encode(cataloguePack.routes.map(\.sources))
            .write(to: file.appendingPathExtension("links"), options: .atomic)

        let reloaded = try Logbook(directory: root)
        let legacy = try XCTUnwrap(reloaded.downloadedGroup(file: file))
        XCTAssertEqual(legacy.directRoutes.map(\.sources), cataloguePack.routes.map(\.sources))
        XCTAssertEqual(legacy.areaDetails, [])
        XCTAssertFalse(reloaded.hasDownload(cataloguePack))

        XCTAssertEqual(try reloaded.saveDownloads([wrapper]), 0)
        let detailsOnly = String(decoding: try JSONSerialization.data(withJSONObject: ["raw": original, "areaDetails": details]), as: UTF8.self)
        XCTAssertEqual(try reloaded.saveDownloads([detailsOnly]), 0)
        let refreshed = try XCTUnwrap(reloaded.downloadedGroup(file: file))
        XCTAssertEqual(refreshed.areaDetails, details)
        XCTAssertEqual(refreshed.directRoutes.map(\.sources), cataloguePack.routes.map(\.sources))
        XCTAssertTrue(reloaded.hasDownload(cataloguePack))
    }

    func testRouteSourceAcceptsOnlyProviderHTTPSHostsAndPaths() {
        func source(_ provider: String, _ url: String) -> AreaCatalogue.RouteSource {
            AreaCatalogue.RouteSource(providerId: provider, externalId: "native-id", url: url)
        }
        XCTAssertEqual(source("mountain-project", "https://www.mountainproject.com/route/123/name").link?.title, "Mountain Project")
        XCTAssertEqual(source("openbeta", "https://openbeta.io/climb/uuid").link?.title, "OpenBeta")
        XCTAssertEqual(source("kaya", "https://kaya-app.kayaclimb.com/climb/slug").link?.title, "KAYA")
        XCTAssertEqual(source("thecrag", "https://www.thecrag.com/route/123/name").link?.title, "theCrag")
        XCTAssertEqual(source("eight-a", "https://www.8a.nu/crags/bouldering/usa/garden/sectors/wall/routes/pebble").link?.title, "8a.nu")
        XCTAssertNil(source("openbeta", "http://openbeta.io/climb/uuid").link)
        XCTAssertNil(source("kaya", "https://kaya.app/climb/slug").link)
        XCTAssertNil(source("mountain-project", "https://example.com/route/123").link)
        XCTAssertNil(source("thecrag", "https://www.thecrag.com/climb/123").link)
        XCTAssertNil(source("eight-a", "https://www.8a.nu/crags/bouldering/usa/garden").link)
        XCTAssertNil(source("eight-a", "https://evil.example/crags/bouldering/usa/garden/sectors/wall/routes/pebble").link)
    }

    func testCatalogueAccessValidatesSecretsAndKeepsModeOutOfSecretStorage() {
        XCTAssertTrue(CatalogueAccess.validKayaToken("kaya.token_1"))
        XCTAssertTrue(CatalogueAccess.validKayaToken("a"))
        XCTAssertFalse(CatalogueAccess.validKayaToken("bad token"))
        XCTAssertTrue(CatalogueAccess.validTheCragKey("app-key-1"))
        XCTAssertTrue(CatalogueAccess.validTheCragKey("k"))
        XCTAssertFalse(CatalogueAccess.validTheCragKey("logbook key"))
        XCTAssertTrue(CatalogueAccess.validTheCragCookie("session=abc"))
        XCTAssertFalse(CatalogueAccess.validTheCragCookie("session=abc\nCookie: x"))
        XCTAssertTrue(CatalogueAccess.validMode("web"))
        XCTAssertTrue(CatalogueAccess.validMode("api"))
        XCTAssertTrue(CatalogueAccess.validMode("both"))
        XCTAssertFalse(CatalogueAccess.validMode("logbook"))
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "web").dictionary, ["theCragMode": "web"])
        XCTAssertEqual(CatalogueAccess.Credentials(kayaToken: "kaya", theCragMode: "api", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "web", "kayaToken": "kaya"])
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "api", theCragKey: "app-key", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "api", "theCragKey": "app-key"])
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "api", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "web"])
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "both", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "web"])
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "both", theCragKey: "app-key", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "both", "theCragKey": "app-key", "theCragCookie": "session=abc"])
        XCTAssertEqual(CatalogueAccess.Credentials(theCragMode: "web", theCragKey: "app-key", theCragCookie: "session=abc").dictionary,
                       ["theCragMode": "web", "theCragCookie": "session=abc"])
    }

    @MainActor
    func testDownloadScopeCountsSavedStateAndDeletion() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)

        // Catalogue packs arrive validated; validate fixtures so raw equality holds.
        let lower = try book.core.validateArea(pack("Lower Tier", provider: "mountain-project",
            path: ["California", "Mount Diablo", "Boy Scout Rocks", "Lower Tier"], routes: ["A", "B"]))
        let middle = try book.core.validateArea(pack("Middle Tier", provider: "mountain-project",
            path: ["California", "Mount Diablo", "Boy Scout Rocks", "Middle Tier"], routes: ["C"]))
        let group = try XCTUnwrap(AreaCatalogue.groups(from: [lower, middle], query: "boy scout rocks").first)
        XCTAssertEqual(group.routeCount, 3)

        let child = group.child("Lower Tier")
        XCTAssertEqual(child.rawPacks.count, 1)
        XCTAssertEqual(child.routeCount, 2)

        XCTAssertEqual(try book.saveDownloads(group.rawPacks), 2)
        XCTAssertEqual(book.downloadedAreas.count, 2)
        XCTAssertEqual(try book.saveDownloads(group.rawPacks), 0)

        var saved = Set(book.areaPacks)
        XCTAssertEqual(Set(group.rawPacks).subtracting(saved).count, 0)

        let file = try XCTUnwrap(book.downloadedAreas.first(where: { $0.path.contains("Lower Tier") })?.file)
        try book.deleteArea(file: file)
        XCTAssertEqual(book.downloadedAreas.count, 1)
        saved = Set(book.areaPacks)
        XCTAssertFalse(saved.contains(child.rawPacks[0]))
        XCTAssertTrue(saved.contains(group.rawPacks[1]))
    }

    @MainActor
    func testSavedPacksOpenByFileIdentityAndSupportPathlessPacks() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let north = try book.core.validateArea(pack("Wall", provider: "openbeta", path: ["North", "Wall"], routes: ["North Arete"])
            .replacingOccurrences(of: "5.8", with: "5.10a"))
        let south = try book.core.validateArea(pack("Wall", provider: "openbeta", path: ["South", "Wall"], routes: ["South Face"])
            .replacingOccurrences(of: "5.8", with: "5.9"))
        let legacy = try book.core.validateArea(pack("Old Crag", provider: "mountain-project", path: [], routes: ["Legacy Route"]))
        XCTAssertEqual(try book.saveDownloads([north, south, legacy]), 3)

        let northFile = try XCTUnwrap(book.downloadedAreas.first(where: { $0.path == "North › Wall" })?.file)
        let southFile = try XCTUnwrap(book.downloadedAreas.first(where: { $0.path == "South › Wall" })?.file)
        let legacyFile = try XCTUnwrap(book.downloadedAreas.first(where: { $0.name == "Old Crag [mountain-project]" })?.file)

        let northGroup = try XCTUnwrap(AreaGroup(raw: try XCTUnwrap(book.areaPack(file: northFile))))
        XCTAssertEqual(northGroup.path, ["North", "Wall"])
        XCTAssertEqual(northGroup.directRoutes.map(\.name), ["North Arete"])
        XCTAssertEqual(northGroup.directRoutes.map(\.grade), ["5.10a"])
        XCTAssertEqual(northGroup.rawPacks, [north])

        let southGroup = try XCTUnwrap(AreaGroup(raw: try XCTUnwrap(book.areaPack(file: southFile))))
        XCTAssertEqual(southGroup.path, ["South", "Wall"])
        XCTAssertEqual(southGroup.directRoutes.map(\.name), ["South Face"])
        XCTAssertEqual(southGroup.directRoutes.map(\.grade), ["5.9"])
        XCTAssertEqual(southGroup.rawPacks, [south])

        let legacyGroup = try XCTUnwrap(AreaGroup(raw: try XCTUnwrap(book.areaPack(file: legacyFile))))
        XCTAssertEqual(legacyGroup.path, ["Old Crag [mountain-project]"])
        XCTAssertEqual(legacyGroup.directRoutes.map(\.name), ["Legacy Route"])
        XCTAssertEqual(legacyGroup.directRoutes.map(\.grade), ["5.8"])
        XCTAssertEqual(legacyGroup.rawPacks, [legacy])
        XCTAssertNil(book.areaPack(file: root.appending(path: "missing.json")))
    }
}
#endif
