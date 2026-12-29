#if os(iOS)
import XCTest
import CryptoKit
@testable import Crux

@MainActor
final class DofekTests: XCTestCase {
    private let client = DofekClient(id: "test-client", callback: "https://example.org/oauth/dofek")
    private let pair = #"{"access_token":"first","refresh_token":"private+one","expires_in":3600}"#
    private let rotated = #"{"access_token":"second","refresh_token":"private-two","expires_in":3600}"#

    private func recording(_ mode: String = "Outdoor", at: Int64 = milliseconds() + 1000,
                           imported: Bool = false) throws -> Session {
        let json = """
        {"phase":"finished","mode":"\(mode)","discipline":"lead","attempts":[],"pausedMs":2000,
         "startedAt":\(at),"finishedAt":\(at + 62000),"utcOffsetMinutes":345,"imported":\(imported)}
        """
        return try JSONDecoder().decode(Session.self, from: Data(json.utf8))
    }

    func testSummary() throws {
        for mode in ["Indoor", "Outdoor", "Boulder"] {
            let item = try XCTUnwrap(DofekActivity(recording(mode, at: 1_800_000_000_000)))
            XCTAssertEqual(item.external_id, "crux-1800000000000")
            XCTAssertEqual(item.duration_seconds, 62)
            XCTAssertEqual(item.name, mode == "Boulder" ? "Bouldering" : "Climbing")
            XCTAssertEqual(item.sport, "climbing")
            XCTAssertTrue(item.started_at.hasSuffix("+05:45"))
        }
        XCTAssertNil(try DofekActivity(recording("Hangboard")))
        XCTAssertNil(try DofekActivity(recording(imported: true)))
    }

    private func start(_ transfer: DofekTransfer) throws -> String {
        let url = try XCTUnwrap(transfer.begin())
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
        let fields = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value!) })
        XCTAssertEqual(fields["code_challenge_method"], "S256")
        XCTAssertEqual(fields["resource"], DofekClient.resource)
        XCTAssertEqual(fields["scope"], "activity:write offline_access")
        XCTAssertEqual(fields["redirect_uri"], client.callback)
        XCTAssertEqual(fields["prompt"], "consent")
        return try XCTUnwrap(fields["state"])
    }

    private func callback(_ state: String, response: String = "code=a%2Bb", issuer: String = DofekClient.issuer) -> URL {
        URL(string: "\(client.callback)?state=\(state)&iss=\(issuer)&\(response)")!
    }

    private func waitUntil(_ done: () -> Bool) async throws {
        for _ in 0..<200 {
            if done() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Timed out waiting for Dofek")
    }

    private func reply(_ request: URLRequest, _ code: Int, _ json: String = "") -> (Data, HTTPURLResponse) {
        (Data(json.utf8), HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil,
                                         headerFields: ["Retry-After": "120"])!)
    }

    func testCallbackBindingAndDenial() throws {
        let transfer = DofekTransfer(client: client, defaults: UserDefaults(suiteName: UUID().uuidString)!) { _ in
            XCTFail("Must not exchange a code"); throw URLError(.badURL)
        }
        let state = try start(transfer)
        transfer.receive(callback("wrong"))
        transfer.receive(URL(string: callback(state).absoluteString.replacingOccurrences(of: "example.org", with: "example.net"))!)
        XCTAssertTrue(transfer.connecting)
        transfer.receive(callback(state, issuer: "https://wrong.test/"))
        // Invalid issuer is consumed synchronously (no exchange task), so a replay cannot start a task.
        XCTAssertFalse(transfer.connecting)
        transfer.receive(callback(state))
        XCTAssertFalse(transfer.connecting)
        transfer.receive(callback(try start(transfer), response: "error=access_denied"))
        XCTAssertFalse(transfer.connected)
        XCTAssertFalse(transfer.connecting)
    }

    func testRetryAndRotateOnce() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            switch requests.count {
            case 1: return self.reply(request, 200, self.pair)
            case 2: return self.reply(request, 401)
            case 3: return self.reply(request, 200, self.rotated)
            case 4: return self.reply(request, 200)
            case 5: return self.reply(request, 429)
            default: return self.reply(request, 200)
            }
        }
        let state = try start(transfer)
        transfer.receive(callback(state))
        transfer.receive(callback(state))
        try await waitUntil { transfer.connected }
        let body = String(decoding: requests[0].httpBody!, as: UTF8.self)
        XCTAssertTrue(body.contains("code=a%2Bb"))
        XCTAssertTrue(body.contains("code_verifier="))
        XCTAssertTrue(body.contains("resource=https%3A%2F%2Fdofek.fit%2Fapi%2Fv1"))
        transfer.enqueue(try recording(at: 1000))
        XCTAssertEqual(transfer.pendingCount, 0)
        let item = try recording()
        transfer.enqueue(item)
        transfer.enqueue(item)
        transfer.retry()
        try await waitUntil { transfer.pendingCount == 0 }
        guard requests.count == 4 else { return XCTFail("Unexpected requests") }
        XCTAssertEqual(requests[1].httpBody, requests[3].httpBody)
        XCTAssertEqual(requests[3].value(forHTTPHeaderField: "Authorization"), "Bearer second")
        XCTAssertTrue(String(decoding: requests[2].httpBody!, as: UTF8.self).contains("private%2Bone"))
        transfer.enqueue(try recording(at: milliseconds() + 4000))
        try await waitUntil { transfer.status.contains("Retrying") }
        let restored = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            return self.reply(request, 200)
        }
        restored.retry()
        try await Task.sleep(for: .milliseconds(20))
        XCTAssertEqual(restored.pendingCount, 1)
        XCTAssertEqual(requests.count, 5)
        transfer.disconnect()
        try await waitUntil { requests.count == 6 }
        XCTAssertEqual(requests.last?.url?.path, "/revoke")
        XCTAssertTrue(String(decoding: requests.last!.httpBody!, as: UTF8.self).contains("private-two"))
        XCTAssertFalse(transfer.connected)
        XCTAssertEqual(transfer.pendingCount, 0)
        restored.disconnect(revoke: false)
    }

    func testExpiredGrantAndReconnect() async throws {
        var count = 0
        let transfer = DofekTransfer(client: client, defaults: UserDefaults(suiteName: UUID().uuidString)!) { request in
            count += 1
            if count == 2 { return self.reply(request, 400, #"{"error":"invalid_grant"}"#) }
            return self.reply(request, 200, self.pair.replacingOccurrences(of: "3600", with: "1"))
        }
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.enqueue(try recording())
        try await waitUntil { !transfer.connected }
        XCTAssertTrue(transfer.status.contains("Reconnect"))
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        XCTAssertEqual(transfer.pendingCount, 0)
        transfer.disconnect(revoke: false)
    }

    func testOfflineDisconnectRestartRetryWithMissingClient() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            if requests.count == 1 { return self.reply(request, 200, self.pair) }
            throw URLError(.notConnectedToInternet)
        }
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.disconnect()
        try await waitUntil { transfer.status.contains("Connected apps") }
        XCTAssertTrue(transfer.revoking)

        let restored = DofekTransfer(client: nil, defaults: defaults) { request in
            requests.append(request)
            return self.reply(request, 200)
        }
        XCTAssertTrue(restored.revoking)
        restored.retry()
        try await waitUntil { !restored.revoking && restored.status.contains("Disconnected") }
        XCTAssertEqual(requests.count, 3)
        let revoke = try XCTUnwrap(requests.last)
        XCTAssertEqual(revoke.url?.path, "/revoke")
        XCTAssertTrue(String(decoding: revoke.httpBody!, as: UTF8.self).contains("client_id=test-client"))
    }

    func testCancelDuringExchangeRevokesNewestToken() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        weak var weakTransfer: DofekTransfer?
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            if requests.count == 1 {
                weakTransfer?.disconnect()
                return self.reply(request, 200, self.pair)
            }
            return self.reply(request, 200)
        }
        weakTransfer = transfer
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { requests.contains(where: { $0.url?.path == "/revoke" }) && !transfer.revoking }
        XCTAssertEqual(requests.map { $0.url?.path }, ["/token", "/revoke"])
        let revoke = try XCTUnwrap(requests.last(where: { $0.url?.path == "/revoke" }))
        XCTAssertTrue(String(decoding: revoke.httpBody!, as: UTF8.self).contains("private%2Bone"))
        XCTAssertFalse(transfer.connected)
    }

    func testDisconnectDuringRefreshRevokesNewestToken() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        weak var weakTransfer: DofekTransfer?
        let short = #"{"access_token":"first","refresh_token":"private+one","expires_in":1}"#
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            if requests.count == 1 { return self.reply(request, 200, short) }
            if request.url?.path == "/token" {
                weakTransfer?.disconnect()
                return self.reply(request, 200, self.rotated)
            }
            return self.reply(request, 200)
        }
        weakTransfer = transfer
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.enqueue(try recording())
        try await waitUntil { requests.contains(where: { $0.url?.path == "/revoke" }) && !transfer.revoking }
        XCTAssertEqual(requests.map { $0.url?.path }, ["/token", "/token", "/revoke"])
        let revoke = try XCTUnwrap(requests.last(where: { $0.url?.path == "/revoke" }))
        XCTAssertTrue(String(decoding: revoke.httpBody!, as: UTF8.self).contains("private-two"))
        XCTAssertFalse(transfer.connected)
    }

    func testHttp408OnRefreshRetainsConnectionAndPending() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let short = #"{"access_token":"first","refresh_token":"private+one","expires_in":1}"#
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            if requests.count == 1 { return self.reply(request, 200, short) }
            if request.url?.path == "/token" { return self.reply(request, 408) }
            return self.reply(request, 200)
        }
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.enqueue(try recording())
        try await waitUntil { transfer.status.contains("Retrying") }
        XCTAssertTrue(transfer.connected)
        XCTAssertEqual(transfer.pendingCount, 1)
        transfer.disconnect(revoke: false)
    }

    func testInvalidClientOnRefreshRevokesAndRetainsPendingWhenOffline() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let short = #"{"access_token":"first","refresh_token":"private+one","expires_in":1}"#
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            if requests.count == 1 { return self.reply(request, 200, short) }
            if request.url?.path == "/token" { return self.reply(request, 400, #"{"error":"invalid_client"}"#) }
            if request.url?.path == "/revoke" { throw URLError(.notConnectedToInternet) }
            return self.reply(request, 200)
        }
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.enqueue(try recording())
        try await waitUntil { transfer.revoking && requests.contains(where: { $0.url?.path == "/revoke" }) }
        let revoke = try XCTUnwrap(requests.last(where: { $0.url?.path == "/revoke" }))
        XCTAssertTrue(String(decoding: revoke.httpBody!, as: UTF8.self).contains("private%2Bone"))
        try await waitUntil { transfer.status.contains("Connected apps") }
        XCTAssertTrue(transfer.revoking)
        XCTAssertFalse(transfer.connected)
        transfer.disconnect(revoke: false)
    }

    func testTwoHundredRangeClearsStaleRejection() async throws {
        var requests = [URLRequest]()
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let transfer = DofekTransfer(client: client, defaults: defaults) { request in
            requests.append(request)
            switch requests.count {
            case 1: return self.reply(request, 200, self.pair)
            case 2: return self.reply(request, 409)
            case 3: return self.reply(request, 204)
            default: return self.reply(request, 200)
            }
        }
        transfer.receive(callback(try start(transfer)))
        try await waitUntil { transfer.connected }
        transfer.enqueue(try recording())
        try await waitUntil { transfer.rejection != nil }
        XCTAssertEqual(transfer.pendingCount, 0)
        transfer.enqueue(try recording(at: milliseconds() + 4000))
        try await waitUntil { transfer.pendingCount == 0 && transfer.rejection == nil }
        XCTAssertTrue(transfer.status.contains("No pending uploads"))
        XCTAssertEqual(requests.count, 3)
        transfer.disconnect(revoke: false)
    }
}
#endif
