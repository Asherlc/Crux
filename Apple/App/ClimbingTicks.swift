#if os(iOS)
import Auth0
import JWTDecode
import JavaScriptCore
import SwiftUI

@MainActor
struct ClimbTick {
    let name, date, discipline, outcome, grade, key: String
    let openBetaID: String?
    let openBeta, mountainProject: URL?
    let automatic: Bool
    var summary: String { [date, name, grade, discipline, outcome].filter { !$0.isEmpty }.joined(separator: " · ") }

    private static let catalogue: JSValue? = {
        guard let context = JSContext(), let url = Bundle.main.url(forResource: "catalogue", withExtension: "js"),
              let script = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        context.evaluateScript(script)
        return context.objectForKeyedSubscript("Catalogue")
    }()

    init?(_ entry: Entry, index: Int) {
        let session = entry.session
        let attempt = session.attempts[index]
        guard session.phase == "finished", attempt.unreviewed != true,
              let ids = attempt.catalogue, let name = attempt.routeName, !name.isEmpty,
              let start = attempt.startedAt else { return nil }
        func link(_ provider: String, _ id: String?) -> URL? {
            guard let id, let value = Self.catalogue?.invokeMethod("routeUrl", withArguments: [provider, id]),
                  value.isString, let url = value.toString() else { return nil }
            return URL(string: url)
        }
        openBeta = link("openbeta", ids.openbeta)
        mountainProject = link("mountain-project", ids.mountainProject)
        guard openBeta != nil || mountainProject != nil else { return nil }
        openBetaID = openBeta == nil ? nil : ids.openbeta
        self.name = name
        date = Date(timeIntervalSince1970: Double(start) / 1000)
            .formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
        discipline = attempt.discipline ?? session.discipline
        outcome = attempt.style
        grade = attempt.grade ?? ""
        let group = session.attempts.filter { $0.routeIndex == attempt.routeIndex }
        key = "\(entry.id).\(group.first?.startedAt ?? start).\(ids.openbeta ?? "")"
        automatic = group.count == 1 && (attempt.pitchCount ?? 1) == 1 && ["lead", "top-rope", "boulder"].contains(discipline)
    }

    func post(userID: String, token: String, notes: String, session: URLSession) async throws -> String {
        guard let openBetaID, let catalogue = Self.catalogue else { throw URLError(.badURL) }
        var tick = ["climbId": openBetaID, "name": name, "date": date, "discipline": discipline, "outcome": outcome]
        if !grade.isEmpty { tick["grade"] = grade }
        if !notes.isEmpty { tick["notes"] = notes }
        let send: @convention(block) (String, String, JSValue) -> Void = { endpoint, body, reply in
            Task { @MainActor in
                guard endpoint == "https://api.openbeta.io", let url = URL(string: endpoint) else {
                    reply.call(withArguments: [""]); return
                }
                var request = URLRequest(url: url, timeoutInterval: 30)
                request.httpMethod = "POST"
                request.httpBody = Data(body.utf8)
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
                guard let (data, response) = try? await session.data(for: request),
                      (response as? HTTPURLResponse)?.statusCode == 200 else {
                    reply.call(withArguments: [""]); return
                }
                reply.call(withArguments: [String(decoding: data, as: UTF8.self)])
            }
        }
        return try await withCheckedThrowingContinuation { continuation in
            let finish: @convention(block) (String) -> Void = { id in
                if id.isEmpty { continuation.resume(throwing: URLError(.badServerResponse)) }
                else { continuation.resume(returning: id) }
            }
            catalogue.invokeMethod("postTick", withArguments: [userID, tick, send, finish])
            if catalogue.context.exception != nil {
                catalogue.context.exception = nil
                continuation.resume(throwing: URLError(.cannotDecodeContentData))
            }
        }
    }
}

@MainActor @Observable
final class TickSync {
    private let client = Bundle.main.object(forInfoDictionaryKey: "OpenBetaClientID") as? String ?? ""
    private let domain = Bundle.main.object(forInfoDictionaryKey: "OpenBetaDomain") as? String ?? ""
    private let credentials: CredentialsManager?
    private let session = URLSession(configuration: .ephemeral, delegate: NoRedirectDelegate(), delegateQueue: nil)
    private let defaults: UserDefaults
    private(set) var connected = false
    private(set) var sending = Set<String>()
    private(set) var status = ""
    var automatic = false {
        didSet {
            if automatic != oldValue {
                defaults.set(automatic ? Date().timeIntervalSince1970 * 1000 : 0, forKey: "openBetaSince")
            }
        }
    }
    var configured: Bool { credentials != nil }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        if !client.isEmpty && !domain.isEmpty {
            credentials = CredentialsManager(authentication: Auth0.authentication(clientId: client, domain: domain))
        } else { credentials = nil }
        connected = credentials?.hasValid() == true || credentials?.canRenew() == true
        automatic = connected && defaults.double(forKey: "openBetaSince") > 0
    }

    func connect() async {
        guard let credentials else { return }
        do {
            let result = try await Auth0.webAuth(clientId: client, domain: domain)
                .scope("openid profile offline_access").audience("https://api.openbeta.io")
                .useEphemeralSession().start()
            _ = try userID(result.accessToken)
            try credentials.store(credentials: result)
            automatic = false
            connected = true
            status = ""
        } catch { status = "Could not connect to OpenBeta. Check your account and try again." }
    }

    private func userID(_ token: String) throws -> String {
        guard let id = try decode(jwt: token)["https://tacos.openbeta.io/uuid"].string,
              UUID(uuidString: id) != nil else { throw URLError(.userAuthenticationRequired) }
        return id
    }

    func disconnect() {
        automatic = false
        do {
            try credentials?.clear()
            connected = false
            status = ""
        } catch { status = "Could not remove the OpenBeta account from this phone." }
    }

    func receipt(_ tick: ClimbTick) -> String? { defaults.string(forKey: "openBetaTick." + tick.key) }

    func finished(_ entry: Entry) {
        guard automatic, connected, Double(entry.id) >= defaults.double(forKey: "openBetaSince") else { return }
        Task {
            for index in entry.session.attempts.indices {
                guard automatic, connected else { return }
                if let tick = ClimbTick(entry, index: index), tick.automatic, tick.openBetaID != nil {
                    await post(tick, notes: "")
                }
            }
        }
    }

    func post(_ tick: ClimbTick, notes: String, retry: Bool = false) async {
        guard let credentials, connected, tick.openBetaID != nil,
              receipt(tick) == nil || (retry && receipt(tick) == "pending"),
              sending.insert(tick.key).inserted else { return }
        defer { sending.remove(tick.key) }
        do {
            let token = try await credentials.credentials().accessToken
            let id = try userID(token)
            let key = "openBetaTick." + tick.key
            defaults.set("pending", forKey: key)
            let receipt = try await tick.post(userID: id, token: token, notes: notes, session: session)
            defaults.set(receipt, forKey: key)
            status = "Posted \(tick.name) to OpenBeta."
        } catch {
            status = receipt(tick) == "pending"
                ? "No confirmation for \(tick.name). Check your OpenBeta logbook before retrying."
                : "Could not access OpenBeta. Reconnect in Settings and retry."
        }
    }
}

struct TickSettings: View {
    @Bindable var sync: TickSync
    var body: some View {
        Form {
            Section("OpenBeta") {
                if sync.connected {
                    Toggle("Post confirmed climbs automatically", isOn: $sync.automatic)
                    Text("Applies to new sessions with confirmed single climbs with an OpenBeta ID. Shares name, date, grade, discipline and result. Review grouped pitches manually.")
                    Button("Disconnect", role: .destructive) { sync.disconnect() }.disabled(!sync.sending.isEmpty)
                } else if sync.configured {
                    Button("Connect OpenBeta") { Task { await sync.connect() } }
                } else {
                    Text("This build supports manual entry. Open a saved climb and choose Log tick to visit its route page.")
                }
                if !sync.status.isEmpty { Text(sync.status) }
            }
            Section("Mountain Project") { Text("Use Log tick to copy a summary and open the route. Finish logging on Mountain Project.") }
        }.navigationTitle("Climbing ticks")
    }
}

struct TickReview: View {
    let tick: ClimbTick
    let sync: TickSync
    @State private var notes = ""
    @State private var confirmRetry = false

    var body: some View {
        Form {
            Section("Tick summary") {
                Text(tick.summary)
                Button("Copy summary") { UIPasteboard.general.string = tick.summary }
            }
            if let url = tick.mountainProject {
                Link("Open Mountain Project", destination: url)
            }
            if let url = tick.openBeta {
                Section("OpenBeta") {
                    Link("Open climb on OpenBeta", destination: url)
                    if sync.sending.contains(tick.key) { ProgressView("Posting…") }
                    else if let receipt = sync.receipt(tick), receipt != "pending" {
                        Label("Posted to OpenBeta", systemImage: "checkmark.circle")
                    } else if sync.connected {
                        TextField("Optional public notes", text: $notes, axis: .vertical)
                        if sync.receipt(tick) == "pending" {
                            Button("Retry unconfirmed tick") { confirmRetry = true }
                                .confirmationDialog("Check OpenBeta first to avoid a duplicate.", isPresented: $confirmRetry) {
                                    Button("Tick is missing. Retry") { Task { await sync.post(tick, notes: notes, retry: true) } }
                                }
                        } else {
                            Button("Post tick to OpenBeta") { Task { await sync.post(tick, notes: notes) } }
                        }
                        if !sync.status.isEmpty { Text(sync.status) }
                    } else if sync.configured {
                        Button("Connect OpenBeta") { Task { await sync.connect() } }
                        if !sync.status.isEmpty { Text(sync.status) }
                    }
                }
            }
        }.navigationTitle("Log tick")
    }
}
#endif
