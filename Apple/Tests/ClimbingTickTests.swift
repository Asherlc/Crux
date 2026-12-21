#if os(iOS)
import CruxCore
import XCTest
@testable import Crux

final class ClimbingTickTests: XCTestCase {
    @MainActor
    func testTickUsesRecordedRouteAndStableReceiptKey() async throws {
        let core = try CruxCore()
        let route = #"{"name":"Corner","point":{"lat":38,"lon":-122},"pitches":[{"system":"YDS","grade":"5.9","discipline":"rock"}],"catalogue":{"openbeta":"6cc9b5d5-02d5-555a-948b-e2fffc9bd82c","mountainProject":"105736399"}}"#
        var record = try core.start(mode: "Outdoor", now: 1000)
        record = try core.selectRoute(record, route: route)
        record = try core.startAttempt(record, grade: "5.9", now: 2000)
        record = try core.finishAttempt(record, style: "Flash", now: 3000)
        XCTAssertNil(ClimbTick(try Entry(record, core: core), index: 0))
        let saved = try core.finish(record, now: 4000)
        let tick = try XCTUnwrap(ClimbTick(try Entry(saved, core: core), index: 0))
        XCTAssertEqual(tick.openBeta?.absoluteString, "https://openbeta.io/climb/6cc9b5d5-02d5-555a-948b-e2fffc9bd82c")
        XCTAssertEqual(tick.mountainProject?.absoluteString, "https://www.mountainproject.com/route/105736399")
        XCTAssertEqual(tick.discipline, "lead")
        XCTAssertEqual(tick.outcome, "Flash")
        XCTAssertTrue(tick.automatic)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [TickResponse.self]
        let receipt = try await tick.post(userID: "f93f615d-286d-4763-abe0-bde3ec6f9aaf", token: "test-token",
                                          notes: "", session: URLSession(configuration: configuration))
        XCTAssertEqual(receipt, "abc123")
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        let sync = TickSync(defaults: defaults)
        XCTAssertFalse(sync.automatic)
        XCTAssertNil(sync.receipt(tick))
        defaults.set(receipt, forKey: "openBetaTick." + tick.key)
        let reloaded = try XCTUnwrap(ClimbTick(try Entry(saved, core: core), index: 0))
        XCTAssertEqual(TickSync(defaults: defaults).receipt(reloaded), "abc123")
        XCTAssertNil(ClimbTick(try Entry(saved.replacingOccurrences(of: "105736399", with: "1/bad")
            .replacingOccurrences(of: "6cc9b5d5-02d5-555a-948b-e2fffc9bd82c", with: "wrong"), core: core), index: 0))
    }
}

private final class TickResponse: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        XCTAssertEqual(request.url?.absoluteString, "https://api.openbeta.io")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-token")
        guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"data":{"addTick":{"_id":"abc123"}}}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
#endif
