#if os(iOS)
import CryptoKit
import Foundation
import Security
import SwiftUI

struct DofekClient: Equatable {
    let id: String
    let callback: String
    static let issuer = "https://dofek.fit/"
    static let resource = issuer + "api/v1"

    static var configured: Self? {
        let info = Bundle.main.infoDictionary
        guard let id = info?["DofekClientID"] as? String, !id.isEmpty,
              let host = info?["DofekHost"] as? String,
              host.range(of: #"^[A-Za-z0-9.-]+\.[A-Za-z]+$"#, options: .regularExpression) != nil
        else { return nil }
        return Self(id: id, callback: "https://\(host)/oauth/dofek")
    }

    struct Attempt {
        let state = random()
        let verifier = random()
        let started = Date()

        private static func random() -> String {
            encode(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
        }

        static func encode(_ bytes: Data) -> String {
            bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
    }

    func authorize(_ attempt: Attempt) -> URL {
        var url = URLComponents(string: Self.issuer + "authorize")!
        url.queryItems = [
            "client_id": id, "redirect_uri": callback, "response_type": "code",
            "scope": "activity:write offline_access", "prompt": "consent", "resource": Self.resource,
            "state": attempt.state, "code_challenge_method": "S256",
            "code_challenge": Attempt.encode(Data(SHA256.hash(data: Data(attempt.verifier.utf8))))
        ].map { URLQueryItem(name: $0.key, value: $0.value) }
        return url.url!
    }

    func post(_ path: String, _ fields: [String: String]) -> URLRequest {
        var request = URLRequest(url: URL(string: Self.issuer + path)!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        request.httpBody = Data((fields.merging(["client_id": id]) { _, id in id }).map { key, value in
            key + "=" + value.addingPercentEncoding(withAllowedCharacters: allowed)!
        }.joined(separator: "&").utf8)
        return request
    }
}

struct DofekActivity: Codable, Equatable {
    let external_id, name, started_at: String
    let duration_seconds: Int
    let sport: String

    init?(_ session: Session) {
        guard session.phase == "finished", session.imported != true,
              ["Indoor", "Outdoor", "Boulder"].contains(session.mode),
              let offset = session.utcOffsetMinutes, (-720...840).contains(offset),
              let zone = TimeZone(secondsFromGMT: offset * 60),
              let end = session.finishedAt, session.startedAt > 0, end > session.startedAt,
              end - session.startedAt <= 2_147_483_647_000 else { return nil }
        external_id = "crux-\(session.startedAt)"
        name = session.mode == "Boulder" ? "Bouldering" : "Climbing"
        sport = "climbing"
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = zone
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        started_at = formatter.string(from: Date(timeIntervalSince1970: Double(session.startedAt) / 1000))
        duration_seconds = max(1, Int((end - session.startedAt) / 1000))
    }
}

@MainActor @Observable
final class DofekTransfer {
    typealias Send = (URLRequest) async throws -> (Data, HTTPURLResponse)
    private struct Tokens: Codable {
        let access, refresh: String
        let expiry: Date
    }
    private struct Queue: Codable {
        let account: String
        let client: String
        let since: Int64
        var pending = [DofekActivity]()
        var retryAt: Date?
        var failures = 0
        var rejection: String?
        var revoking: Bool? = nil
    }
    private let defaults: UserDefaults
    private let send: Send
    private let key = "DofekQueue"
    private var queue: Queue? {
        didSet {
            if let queue { defaults.set(try? JSONEncoder().encode(queue), forKey: key) }
            else { defaults.removeObject(forKey: key) }
        }
    }
    private var attempt: DofekClient.Attempt?
    private var task: Task<Void, Never>?
    private var wake: Task<Void, Never>?
    private var generation = 0
    private var pendingRevokeRefresh: String?
    let client: DofekClient?
    private(set) var status = "Disconnected."
    private(set) var connecting = false
    var connected: Bool { queue != nil && queue?.revoking != true }
    var revoking: Bool { queue?.revoking == true }
    var pendingCount: Int { queue?.pending.count ?? 0 }
    var rejection: String? { queue?.rejection }

    init(client: DofekClient? = .configured, defaults: UserDefaults = .standard, send: Send? = nil) {
        self.client = client
        self.defaults = defaults
        if let send { self.send = send }
        else {
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirectDelegate(), delegateQueue: nil)
            self.send = { request in
                let (data, response) = try await session.data(for: request)
                guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                return (data, http)
            }
        }
        if let data = defaults.data(forKey: key), let saved = try? JSONDecoder().decode(Queue.self, from: data) {
            queue = saved
            if saved.revoking == true {
                status = "Disconnect pending. Open Dofek settings to retry."
            } else {
                status = saved.client == client?.id ? "Connected." : "Registration changed. Disconnect and reconnect."
            }
        }
    }

    func begin() -> URL? {
        guard let client, !connected, !connecting, !revoking, task == nil else { return nil }
        let login = DofekClient.Attempt()
        attempt = login
        connecting = true
        status = "Waiting for Dofek consent…"
        return client.authorize(login)
    }

    func enqueue(_ session: Session) {
        guard connected, let since = queue?.since, session.startedAt >= since, queue?.client == client?.id,
              let item = DofekActivity(session),
              queue?.pending.contains(where: { $0.external_id == item.external_id }) == false else { return }
        queue?.pending.append(item)
        retry()
    }

    func receive(_ url: URL) {
        guard let client, let attempt, url.absoluteString.hasPrefix(client.callback + "?"),
              url.fragment == nil, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        else { return }
        func single(_ name: String) -> String? {
            let values = items.filter { $0.name == name }
            return values.count == 1 ? values[0].value : nil
        }
        guard single("state") == attempt.state else { return }
        self.attempt = nil
        guard Date().timeIntervalSince(attempt.started) < 600, single("iss") == DofekClient.issuer,
              !items.contains(where: { $0.name == "error" }), let code = single("code"), !code.isEmpty else {
            connecting = false
            status = single("error") == "access_denied" ? "Consent declined. Disconnected." : "Invalid response. Reconnect to Dofek."
            return
        }
        let version = generation
        status = "Connecting…"
        task = Task {
            defer {
                connecting = false
                task = nil
                if revoking { retry() }
            }
            guard version == generation, !revoking else { return }
            do {
                let result = try await send(client.post("token", [
                    "grant_type": "authorization_code", "code": code, "code_verifier": attempt.verifier,
                    "redirect_uri": client.callback, "resource": DofekClient.resource
                ]))
                let tokens = try decode(result)
                let account = queue?.account ?? "Crux.Dofek." + UUID().uuidString
                let clientID = queue?.client ?? client.id
                let since = queue?.since ?? milliseconds()
                if saveOrRevoke(tokens, account: account, clientID: clientID, version: version) {
                    queue = Queue(account: account, client: clientID, since: since)
                    status = "Connected."
                }
            } catch {
                if version == generation, !revoking {
                    status = "Couldn’t connect. Check registration and try again."
                }
            }
        }
    }

    private func decode(_ result: (Data, HTTPURLResponse)) throws -> Tokens {
        struct Reply: Decodable {
            let access_token, refresh_token: String
            let expires_in: Int
        }
        guard result.1.statusCode == 200,
              let reply = try? JSONDecoder().decode(Reply.self, from: result.0),
              !reply.access_token.isEmpty, !reply.refresh_token.isEmpty, reply.expires_in > 0
        else { throw URLError(.cannotParseResponse) }
        return Tokens(access: reply.access_token, refresh: reply.refresh_token,
                      expiry: Date().addingTimeInterval(Double(reply.expires_in)))
    }

    private func load(_ account: String) throws -> Tokens {
        let raw = try KeychainToken.load(account: account)
        return try JSONDecoder().decode(Tokens.self, from: Data(raw.utf8))
    }

    private func persistRevocation(refresh: String, account: String, clientID: String) {
        queue = Queue(account: account, client: clientID, since: 0, revoking: true)
        do {
            let record = Tokens(access: "", refresh: refresh, expiry: Date(timeIntervalSince1970: 0))
            try KeychainToken.save(String(decoding: JSONEncoder().encode(record), as: UTF8.self), account: account)
            pendingRevokeRefresh = nil
        } catch {
            pendingRevokeRefresh = refresh
        }
    }

    private func saveOrRevoke(_ tokens: Tokens, account: String, clientID: String, version: Int) -> Bool {
        if version == generation && !revoking {
            do {
                try KeychainToken.save(String(decoding: JSONEncoder().encode(tokens), as: UTF8.self), account: account)
                return true
            } catch {
                status = "Couldn’t save credentials. Disconnect pending. Open Dofek settings to retry."
            }
        }
        let revokeAccount = "Crux.Dofek." + UUID().uuidString
        persistRevocation(refresh: tokens.refresh, account: revokeAccount, clientID: clientID)
        try? KeychainToken.delete(account: account)
        if pendingRevokeRefresh != nil {
            status = "Couldn’t save credentials. Revoke access in Dofek’s Connected apps."
        }
        return false
    }

    func disconnect(revoke: Bool = true) {
        generation += 1
        wake?.cancel()
        wake = nil
        attempt = nil
        connecting = false
        guard let old = queue else {
            status = "Disconnected. Pending uploads cleared."
            return
        }
        if !revoke {
            queue = nil
            do { try KeychainToken.delete(account: old.account) } catch {}
            status = "Disconnected. Pending uploads cleared."
            return
        }
        if let refresh = pendingRevokeRefresh ?? (try? load(old.account))?.refresh {
            persistRevocation(refresh: refresh, account: old.account, clientID: old.client)
        } else {
            queue = Queue(account: old.account, client: old.client, since: old.since, revoking: true)
        }
        status = "Disconnect pending. Retrying revoke…"
        retry()
    }


    private func reconnect(_ reason: String) {
        disconnect(revoke: false)
        status = reason + " Reconnect to Dofek for future workouts."
    }

    private func pause(_ response: HTTPURLResponse? = nil) {
        let failures = min(9, (queue?.failures ?? 0) + 1)
        queue?.failures = failures
        var delay = Double(1 << failures)
        if let value = response?.value(forHTTPHeaderField: "Retry-After") {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "EEE',' dd MMM yyyy HH':'mm':'ss z"
            if let seconds = Int(value) { delay = max(delay, Double(seconds)) }
            else if let date = formatter.date(from: value) { delay = max(delay, date.timeIntervalSinceNow) }
        }
        queue?.retryAt = Date().addingTimeInterval(delay)
        schedule()
    }

    private func schedule() {
        guard let date = queue?.retryAt else { return }
        status = "Upload pending. Retrying \(date.formatted())."
        wake?.cancel()
        wake = Task {
            do { try await Task.sleep(for: .seconds(min(86400, max(0, date.timeIntervalSinceNow)))) }
            catch { return }
            retry()
        }
    }

    func retry() {
        guard task == nil, let q = queue else { return }
        if q.revoking == true {
            let version = generation
            let client = DofekClient(id: q.client, callback: "")
            task = Task {
                defer { task = nil }
                let account = q.account
                let refresh: String
                if let pending = pendingRevokeRefresh {
                    refresh = pending
                } else {
                    do { refresh = try load(account).refresh }
                    catch let error as NSError where error.code == Int(errSecItemNotFound) {
                        queue = nil
                        status = "Disconnected. Check Connected apps in Dofek to finish revoking access."
                        return
                    } catch {
                        status = "Disconnect pending. Unlock your iPhone or check Connected apps in Dofek, then retry."
                        return
                    }
                }
                do {
                    let (_, response) = try await send(client.post("revoke", [
                        "token": refresh, "token_type_hint": "refresh_token"
                    ]))
                    guard (200...299).contains(response.statusCode) else { throw URLError(.badServerResponse) }
                    try KeychainToken.delete(account: account)
                    queue = nil
                    pendingRevokeRefresh = nil
                    if version == generation { status = "Disconnected. Pending uploads cleared." }
                } catch {
                    if pendingRevokeRefresh != nil {
                        persistRevocation(refresh: refresh, account: account, clientID: q.client)
                    }
                    if version == generation {
                        status = "Disconnect pending. Check Connected apps in Dofek, then retry."
                    }
                }
            }
            return
        }
        guard let client, client.id == q.client, pendingCount > 0 else { return }
        if let until = queue?.retryAt, until > Date() { schedule(); return }
        wake?.cancel()
        let version = generation
        let account = q.account
        let clientID = q.client
        task = Task {
            defer {
                task = nil
                if revoking { retry() }
            }
            var tokens: Tokens
            do { tokens = try load(account) }
            catch let error as NSError where error.code == Int(errSecItemNotFound) {
                if version == generation { reconnect("Credentials unavailable.") }
                return
            } catch {
                if version == generation { status = "Unlock your iPhone and retry." }
                return
            }
            if version == generation { status = "Uploading…" }
            do {
                while let item = queue?.pending.first, version == generation, queue?.revoking != true {
                    var refreshed = false
                    var renew = tokens.expiry.timeIntervalSinceNow < 30
                    while true {
                        if renew {
                            let result = try await send(client.post("token", [
                                "grant_type": "refresh_token", "refresh_token": tokens.refresh,
                                "resource": DofekClient.resource
                            ]))
                            let code = result.1.statusCode
                            if code == 200 {
                                let newTokens = try decode(result)
                                guard saveOrRevoke(newTokens, account: account, clientID: clientID, version: version) else { return }
                                tokens = newTokens
                                refreshed = true
                            } else {
                                guard version == generation else { return }
                                if code == 408 || code == 429 || code >= 500 { pause(result.1); return }
                                let error = (try? JSONDecoder().decode([String: String].self, from: result.0))?["error"]
                                if error == "invalid_grant" {
                                    reconnect("Authorization expired.")
                                } else {
                                    disconnect()
                                    status = (error == "invalid_client" ? "Check the app registration." : "Authorization expired.")
                                        + " Disconnect pending. Open Dofek settings to retry."
                                }
                                return
                            }
                        }
                        var request = URLRequest(url: URL(string: DofekClient.resource + "/activities")!)
                        request.httpMethod = "POST"
                        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                        request.setValue("Bearer " + tokens.access, forHTTPHeaderField: "Authorization")
                        let encoder = JSONEncoder()
                        encoder.outputFormatting = .sortedKeys
                        request.httpBody = try encoder.encode(item)
                        let (_, response) = try await send(request)
                        guard version == generation, queue?.revoking != true else { return }
                        let code = response.statusCode
                        switch code {
                        case 200...299: queue?.rejection = nil
                        case 401 where !refreshed: renew = true; continue
                        case 401, 403:
                            disconnect()
                            return
                        case 408, 429, 500...599: pause(response); return
                        default: queue?.rejection = "Dofek rejected \(item.name) at \(item.started_at) (HTTP \(code))."
                        }
                        queue?.pending.removeFirst()
                        queue?.failures = 0
                        queue?.retryAt = nil
                        break
                    }
                }
                if version == generation, queue?.revoking != true { status = "Connected. No pending uploads." }
            } catch {
                if version == generation, queue?.revoking != true { pause() }
            }
        }
    }
}

struct DofekSettings: View {
    let transfer: DofekTransfer
    @Environment(\.openURL) private var openURL

    var body: some View {
        Form {
            Section("Dofek") {
                Text("Automatically send climbing and bouldering workouts started after you connect, including Apple Watch workouts synced to this iPhone. Only the activity name, ID, start time and elapsed duration are shared.")
                Text(transfer.status)
                if let rejection = transfer.rejection { Text(rejection) }
                if transfer.connected {
                    Button("Retry pending uploads (\(transfer.pendingCount))") { transfer.retry() }
                        .disabled(transfer.pendingCount == 0)
                    Button("Disconnect and clear pending uploads", role: .destructive) { transfer.disconnect() }
                } else if transfer.connecting {
                    Button("Cancel", role: .cancel) { transfer.disconnect() }
                } else if transfer.revoking {
                    Button("Retry disconnect") { transfer.retry() }
                } else if transfer.client != nil {
                    Button("Connect to Dofek") {
                        if let url = transfer.begin() {
                            openURL(url) { accepted in
                                if !accepted { transfer.disconnect() }
                            }
                        }
                    }
                } else {
                    Text("Dofek isn’t configured in this build.")
                }
            }
        }.navigationTitle("Dofek")
    }
}
#endif
