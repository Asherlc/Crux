import CruxCore
import Foundation
import Observation
import Security
import SwiftUI

#if os(iOS)
@MainActor @Observable
final class FITTransfer {
    var endpoint: String { didSet { defaults.set(endpoint, forKey: "fitEndpoint") } }
    var includeGPS: Bool {
        didSet {
            defaults.set(includeGPS, forKey: "fitIncludeGPS")
            if oldValue != includeGPS { invalidateQueue(status: "GPS preference changed. Pending uploads cleared.") }
        }
    }
    var enabled: Bool { didSet { defaults.set(enabled, forKey: "fitEnabled") } }
    private(set) var status = "Direct FIT uploads are off."
    private(set) var pendingCount = 0
    @ObservationIgnored
    private let defaults = UserDefaults.standard
    @ObservationIgnored
    private let core: CruxCore
    @ObservationIgnored
    private let directory: URL
    @ObservationIgnored
    private let delegate = NoRedirectDelegate()
    @ObservationIgnored
    private let session: URLSession
    private let queueKey = "fitPendingSessions"
    private var enabledAt: Int64 { Int64(defaults.double(forKey: "fitEnabledAt")) }
    private var running = false
    @ObservationIgnored
    private var uploadTask: Task<Void, Never>?
    @ObservationIgnored
    private var generation = 0

    init(core: CruxCore, directory: URL) {
        self.core = core
        self.directory = directory
        session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        endpoint = defaults.string(forKey: "fitEndpoint") ?? ""
        includeGPS = defaults.bool(forKey: "fitIncludeGPS")
        enabled = defaults.bool(forKey: "fitEnabled")
        pendingCount = pending().count
    }

    func configure(url: String, token: String) throws {
        guard FITUploadRequest.validEndpoint(url), FITUploadRequest.validToken(token) else { throw TransferError.invalidURL }
        let changed = endpoint != url || (try? KeychainToken.load()) != token
        if changed {
            invalidateQueue(status: "Receiver credentials changed. Pending uploads cleared.")
            includeGPS = false
        }
        try KeychainToken.save(token)
        endpoint = url
        defaults.set(Double(Date().timeIntervalSince1970 * 1000), forKey: "fitEnabledAt")
        enabled = true
        status = "FIT uploads enabled."
        retryPending()
    }

    func disconnect() {
        invalidateQueue(status: "Disconnected. Pending uploads cleared.")
        enabled = false
        endpoint = ""
        includeGPS = false
        try? KeychainToken.delete()
        defaults.removeObject(forKey: "fitEnabledAt")
    }

    func enqueue(id: Int64) {
        guard enabled, id >= enabledAt else { return }
        guard let queue = FITPendingQueue.append(PendingFIT(id: id, gpsAllowed: includeGPS), to: pending()) else { return }
        save(queue)
        retryPending()
    }

    func retryPending() {
        guard enabled, !running, FITUploadRequest.validEndpoint(endpoint),
              let token = try? KeychainToken.load(), !token.isEmpty else { return }
        guard let item = pending().first else { pendingCount = 0; return }
        guard let json = try? String(contentsOf: directory.appending(path: "\(item.id).json"), encoding: .utf8) else {
            status = "A pending session file is unavailable."
            return
        }
        running = true
        status = "Uploading FIT…"
        let currentGeneration = generation
        uploadTask = Task {
            defer { if generation == currentGeneration { running = false; uploadTask = nil } }
            do {
                let bytes = try core.fitBytes(json, includeGPS: includeGPS && item.gpsAllowed)
                let request = try FITUploadRequest.make(url: endpoint, token: token, body: bytes)
                var lastError: Error?
                for attempt in 0..<4 {
                    guard !Task.isCancelled, generation == currentGeneration, enabled else { return }
                    do {
                        let (_, response) = try await session.data(for: request)
                        guard !Task.isCancelled, generation == currentGeneration, enabled else { return }
                        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                            throw TransferError.rejected
                        }
                        let remaining = pending().filter { $0.id != item.id }
                        save(remaining)
                        status = "FIT upload accepted."
                        if !remaining.isEmpty {
                            Task { @MainActor in
                                self.retryPending()
                            }
                        }
                        return
                    } catch {
                        guard !Task.isCancelled, generation == currentGeneration, enabled else { return }
                        lastError = error
                        if attempt < 3 { try await Task.sleep(for: .seconds(1 << attempt)) }
                    }
                }
                if generation == currentGeneration { status = "Upload pending. Retry from Logbook. \(lastError?.localizedDescription ?? "")" }
            } catch {
                if generation == currentGeneration, !Task.isCancelled { status = "FIT upload failed. \(error.localizedDescription)" }
            }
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
    private func invalidateQueue(status newStatus: String) {
        generation += 1
        uploadTask?.cancel()
        uploadTask = nil
        running = false
        save([])
        status = newStatus
    }
}

struct PendingFIT: Codable, Equatable { let id: Int64; let gpsAllowed: Bool }
enum FITPendingQueue {
    static func decode(_ data: Data) -> [PendingFIT] {
        (try? JSONDecoder().decode([PendingFIT].self, from: data)) ?? []
    }
    static func append(_ item: PendingFIT, to items: [PendingFIT]) -> [PendingFIT]? {
        guard !items.contains(where: { $0.id == item.id }) else { return nil }
        return items + [item]
    }
}
private enum TransferError: Error { case invalidURL, rejected }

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

private enum KeychainToken {
    private static let account = "Crux.DirectFIT.token"
    static func save(_ token: String) throws {
        try delete()
        let status = SecItemAdd([kSecClass: kSecClassGenericPassword, kSecAttrAccount: account,
                                 kSecValueData: Data(token.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly] as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
    static func load() throws -> String {
        var result: CFTypeRef?
        let status = SecItemCopyMatching([kSecClass: kSecClassGenericPassword, kSecAttrAccount: account,
                                          kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne] as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data, let token = String(data: data, encoding: .utf8) else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
        return token
    }
    static func delete() throws {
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
                SecureField("Bearer token", text: $token).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Enable FIT uploads") {
                    do { try transfer.configure(url: url, token: token); token = ""; message = transfer.status }
                    catch { message = "Enter a valid HTTPS URL and token." }
                }
            }
            Section("Privacy and delivery") {
                Toggle("Share GPS coordinates", isOn: $transfer.includeGPS)
                Text("Coordinates are omitted unless enabled. Uploads apply to future finished or received sessions.")
                    .font(.footnote).foregroundStyle(.secondary)
                LabeledContent("Pending", value: "\(transfer.pendingCount)")
                Text(transfer.status).font(.footnote)
                Button("Retry pending uploads") { transfer.retryPending() }
                Button("Disconnect and clear pending", role: .destructive) { transfer.disconnect() }
            }
            if !message.isEmpty { Text(message).font(.footnote) }
        }
        .navigationTitle("FIT sync")
    }
}
#endif
