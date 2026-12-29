import CruxCore
import Foundation
import Observation
import Security
import SwiftUI

#if os(iOS)
@MainActor @Observable
final class FITTransfer {
    private(set) var endpoint: String { didSet { defaults.set(endpoint, forKey: "fitEndpoint") } }
    private(set) var enabled: Bool { didSet { defaults.set(enabled, forKey: "fitEnabled") } }
    private(set) var status = "Direct FIT uploads are off."
    private(set) var pendingCount = 0
    @ObservationIgnored
    private let defaults: UserDefaults
    @ObservationIgnored
    private let core: CruxCore
    @ObservationIgnored
    private let directory: URL
    private let queueKey = "fitPendingSessions"
    private let keychainAccount: String
    private let upload: @MainActor (URLRequest) async throws -> Int
    private var enabledAt: Int64 { Int64(defaults.double(forKey: "fitEnabledAt")) }
    @ObservationIgnored
    private var uploadTask: Task<Void, Never>?
    @ObservationIgnored
    private var generation = 0

    init(core: CruxCore, directory: URL, defaults: UserDefaults = .standard,
         keychainAccount: String = KeychainToken.fitAccount,
         upload: (@MainActor (URLRequest) async throws -> Int)? = nil) {
        self.core = core
        self.directory = directory
        self.defaults = defaults
        self.keychainAccount = keychainAccount
        if let upload {
            self.upload = upload
        } else {
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirectDelegate(), delegateQueue: nil)
            self.upload = { request in
                let (_, response) = try await session.data(for: request)
                return (response as? HTTPURLResponse)?.statusCode ?? 0
            }
        }
        endpoint = defaults.string(forKey: "fitEndpoint") ?? ""
        enabled = defaults.bool(forKey: "fitEnabled")
        pendingCount = pending().count
    }

    func configure(url: String, token: String, replacingSameAccount: Bool = false) throws {
        guard FITUploadRequest.validEndpoint(url), FITUploadRequest.validToken(token) else { throw TransferError.invalidURL }
        if enabled && endpoint != url {
            throw TransferError.destinationChangeRequiresDisconnect
        }
        let replacingToken = enabled && (try? KeychainToken.load(account: keychainAccount)) != token
        if replacingToken && !replacingSameAccount {
            throw TransferError.accountChangeRequiresConfirmation
        }
        // Persist credentials first. A Keychain failure must leave delivery intact.
        try KeychainToken.save(token, account: keychainAccount)
        if replacingToken { invalidateUpload() }
        endpoint = url
        if !enabled { defaults.set(Double(Date().timeIntervalSince1970 * 1000), forKey: "fitEnabledAt") }
        enabled = true
        status = "FIT uploads enabled."
        retryPending()
    }

    func disconnect() {
        invalidateUpload()
        save([])
        status = "Disconnected. Pending uploads cleared."
        enabled = false
        endpoint = ""
        try? KeychainToken.delete(account: keychainAccount)
        defaults.removeObject(forKey: "fitEnabledAt")
    }

    func enqueue(id: Int64) {
        guard enabled, id >= enabledAt else { return }
        guard let queue = FITPendingQueue.append(PendingFIT(id: id), to: pending()) else { return }
        save(queue)
        retryPending()
    }

    func retryPending() {
        guard enabled, uploadTask == nil, FITUploadRequest.validEndpoint(endpoint),
              let token = try? KeychainToken.load(account: keychainAccount), !token.isEmpty else { return }
        guard !pending().isEmpty else { pendingCount = 0; return }
        status = "Uploading FIT…"
        let currentGeneration = generation
        uploadTask = Task {
            defer { if generation == currentGeneration { uploadTask = nil } }
            // Include arrivals during an upload without revisiting a rejected item.
            var attempted = Set<Int64>()
            while let item = pending().first(where: { !attempted.contains($0.id) }) {
                guard !Task.isCancelled, generation == currentGeneration else { return }
                attempted.insert(item.id)
                guard let json = try? String(contentsOf: directory.appending(path: "\(item.id).json"), encoding: .utf8),
                      let bytes = try? core.fitBytes(json),
                      let request = try? FITUploadRequest.make(url: endpoint, token: token, body: bytes) else {
                    status = "A pending session could not be encoded. It remains queued."
                    continue
                }
                for attempt in 0..<4 {
                    guard !Task.isCancelled, generation == currentGeneration else { return }
                    let code = (try? await upload(request)) ?? 0
                    guard !Task.isCancelled, generation == currentGeneration else { return }
                    if (200..<300).contains(code) {
                        save(pending().filter { $0.id != item.id })
                        break
                    }
                    if [401, 403, 429].contains(code) {
                        status = "Upload paused (HTTP \(code)). Pending sessions remain queued."
                        return
                    }
                    if (400..<500).contains(code) {
                        status = "Upload rejected (HTTP \(code)). The session remains queued."
                        break
                    }
                    if attempt < 3 { try? await Task.sleep(for: .seconds(1 << attempt)) }
                    else { status = "Upload pending. Retry from Logbook." }
                }
            }
            if generation == currentGeneration && pendingCount == 0 { status = "FIT upload accepted." }
        }
    }

    private func pending() -> [PendingFIT] {
        guard let data = defaults.data(forKey: queueKey) else { return [] }
        return FITPendingQueue.decode(data)
    }
    private func save(_ items: [PendingFIT]) {
        if let data = try? JSONEncoder().encode(items) { defaults.set(data, forKey: queueKey) }
        pendingCount = items.count
    }
    private func invalidateUpload() {
        generation += 1
        uploadTask?.cancel()
        uploadTask = nil
    }
}

struct PendingFIT: Codable, Equatable { let id: Int64 }
enum FITPendingQueue {
    static func decode(_ data: Data) -> [PendingFIT] {
        (try? JSONDecoder().decode([PendingFIT].self, from: data)) ?? []
    }
    static func append(_ item: PendingFIT, to items: [PendingFIT]) -> [PendingFIT]? {
        guard !items.contains(where: { $0.id == item.id }) else { return nil }
        return items + [item]
    }
}
private enum TransferError: Error { case invalidURL, accountChangeRequiresConfirmation, destinationChangeRequiresDisconnect }

enum FITUploadRequest {
    static func validEndpoint(_ value: String) -> Bool {
        guard !value.isEmpty,
              !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              !value.contains(where: \.isWhitespace), !value.contains("\\"), !value.contains("#"),
              value.range(of: #"%(?![a-fA-F0-9]{2})"#, options: .regularExpression) == nil,
              let match = value.range(of: #"^https://([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])*)*)(?::([0-9]{1,5}))?(?:[/?][^#]*)?$"#, options: [.regularExpression, .caseInsensitive]),
              match == value.startIndex..<value.endIndex,
              let components = URLComponents(string: value), components.user == nil, components.password == nil,
              components.percentEncodedFragment == nil, components.scheme?.lowercased() == "https",
              components.host != nil, components.url != nil else { return false }
        if let port = components.port, !(1...65535).contains(port) { return false }
        return true
    }

    static func validToken(_ token: String) -> Bool {
        token == token.trimmingCharacters(in: .whitespacesAndNewlines) &&
        token.range(of: #"^[a-zA-Z0-9._~+/-]+=*$"#, options: .regularExpression) != nil
    }

    static func make(url: String, token: String, body: Data) throws -> URLRequest {
        guard validEndpoint(url), validToken(token), let destination = URL(string: url) else { throw TransferError.invalidURL }
        var request = URLRequest(url: destination, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }
}

private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

enum KeychainToken {
    static let fitAccount = "Crux.DirectFIT.token"
    static func save(_ token: String, account: String = fitAccount) throws {
        let data = Data(token.utf8)
        let query = [kSecClass: kSecClassGenericPassword, kSecAttrAccount: account] as CFDictionary
        let updated = SecItemUpdate(query, [kSecValueData: data] as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(updated)) }
        let added = SecItemAdd([kSecClass: kSecClassGenericPassword, kSecAttrAccount: account,
                                kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly] as CFDictionary, nil)
        guard added == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(added)) }
    }
    static func load(account: String = fitAccount) throws -> String {
        var result: CFTypeRef?
        let status = SecItemCopyMatching([kSecClass: kSecClassGenericPassword, kSecAttrAccount: account,
                                          kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne] as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data, let token = String(data: data, encoding: .utf8) else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
        return token
    }
    static func delete(account: String = fitAccount) throws {
        let status = SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrAccount: account] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
}

struct FITSettings: View {
    @Bindable var transfer: FITTransfer
    @State private var url: String
    @State private var token = ""
    @State private var message = ""
    init(transfer: FITTransfer) { self.transfer = transfer; _url = State(initialValue: transfer.endpoint) }
    var body: some View {
        Form {
            Section("Receiver") {
                TextField("HTTPS upload URL", text: $url).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .keyboardType(.URL)
                    .disabled(transfer.enabled)
                if transfer.enabled { Text("Disconnect before changing the receiver URL.").font(.footnote).foregroundStyle(.secondary) }
                SecureField("Bearer token", text: $token).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(transfer.enabled ? "Update token for same account" : "Enable FIT uploads") {
                    do {
                        try transfer.configure(url: url, token: token, replacingSameAccount: transfer.enabled)
                        token = ""
                        message = ""
                    } catch TransferError.invalidURL {
                        message = "Enter a valid HTTPS URL and token."
                    } catch {
                        message = "Couldn’t update credentials. Pending uploads are unchanged."
                    }
                }
            }
            Section("Privacy and delivery") {
                Text("For automatic Strava posting, enter your Crux relay URL ending in /api/strava and its upload token. Keep your Strava credentials on the relay.")
                    .font(.footnote).foregroundStyle(.secondary)
                Text("Coordinates are always omitted. Uploads apply to future finished or received sessions.")
                    .font(.footnote).foregroundStyle(.secondary)
                LabeledContent("Pending", value: "\(transfer.pendingCount)")
                Text(transfer.status).font(.footnote)
                Button("Retry pending uploads") { transfer.retryPending() }
                Button("Disconnect and clear pending", role: .destructive) {
                    transfer.disconnect()
                    url = ""
                    token = ""
                    message = ""
                }
            }
            if !message.isEmpty { Text(message).font(.footnote) }
        }
        .navigationTitle("Strava & FIT sync")
    }
}
#endif
