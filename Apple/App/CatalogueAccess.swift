import Foundation
import SwiftUI

#if os(iOS)
enum CatalogueAccess {
    static let modeKey = "catalogueTheCragMode"
    private static let kayaAccount = "Crux.Catalogue.kayaToken"
    private static let theCragKeyAccount = "Crux.Catalogue.theCragKey"
    private static let theCragCookieAccount = "Crux.Catalogue.theCragCookie"

    struct Credentials: Equatable {
        var kayaToken: String?
        var theCragMode: String
        var theCragKey: String?
        var theCragCookie: String?

        var dictionary: [String: String] {
            let apiKeyIsValid = theCragKey.map(CatalogueAccess.validTheCragKey) == true
            let needsKey = ["api", "both"].contains(theCragMode)
            let activeMode = needsKey && !apiKeyIsValid ? "web" : theCragMode
            var value = ["theCragMode": activeMode]
            if let kayaToken { value["kayaToken"] = kayaToken }
            if ["api", "both"].contains(activeMode), let theCragKey {
                value["theCragKey"] = theCragKey
            }
            if (!needsKey || apiKeyIsValid), ["web", "both"].contains(theCragMode),
               let theCragCookie, CatalogueAccess.validTheCragCookie(theCragCookie) {
                value["theCragCookie"] = theCragCookie
            }
            return value
        }
    }

    static func validMode(_ value: String) -> Bool { ["web", "api", "both"].contains(value) }

    static func validKayaToken(_ value: String) -> Bool {
        value == value.trimmingCharacters(in: .whitespacesAndNewlines) &&
        (1...4096).contains(value.count) &&
        value.range(of: #"^[A-Za-z0-9._~+/-]+=*$"#, options: .regularExpression) != nil
    }

    static func validTheCragKey(_ value: String) -> Bool {
        value.range(of: #"^[A-Za-z0-9._-]{1,128}$"#, options: .regularExpression) != nil
    }

    static func validTheCragCookie(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return value == trimmed && (1...4096).contains(value.count) &&
            value.unicodeScalars.allSatisfy { $0.value >= 32 && $0.value != 127 }
    }

    static func load() -> Credentials {
        let mode = UserDefaults.standard.string(forKey: modeKey) ?? "web"
        return Credentials(
            kayaToken: try? KeychainToken.load(account: kayaAccount),
            theCragMode: validMode(mode) ? mode : "web",
            theCragKey: try? KeychainToken.load(account: theCragKeyAccount),
            theCragCookie: try? KeychainToken.load(account: theCragCookieAccount)
        )
    }

    static func saveMode(_ mode: String) throws {
        guard validMode(mode) else { throw CatalogueAccessError.invalid }
        if ["api", "both"].contains(mode), (try? KeychainToken.load(account: theCragKeyAccount)) == nil {
            throw CatalogueAccessError.missingKey
        }
        UserDefaults.standard.set(mode, forKey: modeKey)
    }

    static func saveKayaToken(_ token: String) throws {
        guard validKayaToken(token) else { throw CatalogueAccessError.invalid }
        try KeychainToken.save(token, account: kayaAccount)
    }

    static func saveTheCragKey(_ key: String) throws {
        guard validTheCragKey(key) else { throw CatalogueAccessError.invalid }
        try KeychainToken.save(key, account: theCragKeyAccount)
    }

    static func saveTheCragCookie(_ cookie: String) throws {
        guard validTheCragCookie(cookie) else { throw CatalogueAccessError.invalid }
        try KeychainToken.save(cookie, account: theCragCookieAccount)
    }

    static func clearKayaToken() throws { try KeychainToken.delete(account: kayaAccount) }
    static func clearTheCragKey() throws {
        try KeychainToken.delete(account: theCragKeyAccount)
        if ["api", "both"].contains(UserDefaults.standard.string(forKey: modeKey) ?? "web") {
            UserDefaults.standard.set("web", forKey: modeKey)
        }
    }
    static func clearTheCragCookie() throws { try KeychainToken.delete(account: theCragCookieAccount) }

    static func clearAll() throws {
        try clearKayaToken()
        try clearTheCragCookie()
        try clearTheCragKey()
        UserDefaults.standard.set("web", forKey: modeKey)
    }
}

enum CatalogueAccessError: LocalizedError {
    case invalid, missingKey
    var errorDescription: String? {
        switch self {
        case .invalid: "Enter a valid catalogue secret."
        case .missingKey: "Application API needs an approved theCrag application key. Website mode stays available without a key."
        }
    }
}

struct CatalogueAccessSettings: View {
    @State private var credentials = CatalogueAccess.load()
    @State private var kayaToken = ""
    @State private var theCragKey = ""
    @State private var theCragCookie = ""
    @State private var mode = CatalogueAccess.load().theCragMode
    @State private var message = ""

    var body: some View {
        Form {
            Section("Privacy") {
                Text("Optional catalogue secrets stay in this device’s Keychain. They are not written to UserDefaults or shown in search status.")
                    .font(.footnote).foregroundStyle(.secondary)
                Text("KAYA works anonymously. A raw token is optional.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Section("KAYA") {
                LabeledContent("Token", value: credentials.kayaToken == nil ? "Not saved" : "Saved")
                SecureField(credentials.kayaToken == nil ? "KAYA token" : "Replacement KAYA token", text: $kayaToken)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(credentials.kayaToken == nil ? "Save KAYA token" : "Replace KAYA token") {
                    save({ try CatalogueAccess.saveKayaToken(kayaToken) }, cleared: { kayaToken = "" }, ok: "KAYA token saved.")
                }
                if credentials.kayaToken != nil {
                    Button("Clear KAYA token", role: .destructive) {
                        save({ try CatalogueAccess.clearKayaToken() }, cleared: {}, ok: "KAYA token cleared.")
                    }
                }
            }
            Section("theCrag") {
                Text("Website mode can use an optional authorized session cookie. Application API needs an approved application key, not a personal logbook key.")
                    .font(.footnote).foregroundStyle(.secondary)
                Picker("Access", selection: $mode) {
                    Text("Website").tag("web")
                    Text("Application API").tag("api")
                    Text("Both").tag("both")
                }
                Button("Save theCrag mode") {
                    save({ try CatalogueAccess.saveMode(mode) }, cleared: {}, ok: "theCrag mode saved.")
                }
                LabeledContent("Session cookie", value: credentials.theCragCookie == nil ? "Not saved" : "Saved")
                SecureField(credentials.theCragCookie == nil ? "theCrag session cookie" : "Replacement theCrag session cookie", text: $theCragCookie)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(credentials.theCragCookie == nil ? "Save theCrag cookie" : "Replace theCrag cookie") {
                    save({ try CatalogueAccess.saveTheCragCookie(theCragCookie) }, cleared: { theCragCookie = "" }, ok: "theCrag session cookie saved.")
                }
                if credentials.theCragCookie != nil {
                    Button("Clear theCrag cookie", role: .destructive) {
                        save({ try CatalogueAccess.clearTheCragCookie() }, cleared: {}, ok: "theCrag session cookie cleared.")
                    }
                }
                LabeledContent("Application key", value: credentials.theCragKey == nil ? "Not saved" : "Saved")
                SecureField(credentials.theCragKey == nil ? "theCrag application key" : "Replacement theCrag application key", text: $theCragKey)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(credentials.theCragKey == nil ? "Save theCrag application key" : "Replace theCrag application key") {
                    save({ try CatalogueAccess.saveTheCragKey(theCragKey) }, cleared: { theCragKey = "" }, ok: "theCrag application key saved.")
                }
                if credentials.theCragKey != nil {
                    Button("Clear theCrag application key", role: .destructive) {
                        save({ try CatalogueAccess.clearTheCragKey() }, cleared: {}, ok: "theCrag application key cleared. Website mode is selected.")
                    }
                }
            }
            if credentials.kayaToken != nil || credentials.theCragKey != nil || credentials.theCragCookie != nil {
                Button("Clear catalogue access", role: .destructive) {
                    save({ try CatalogueAccess.clearAll() }, cleared: {}, ok: "Catalogue access cleared.")
                }
            }
            if !message.isEmpty { Text(message).font(.footnote) }
        }
        .navigationTitle("Catalogue access")
        .onAppear { refresh("") }
    }

    private func save(_ action: () throws -> Void, cleared: () -> Void, ok: String) {
        do { try action(); cleared(); refresh(ok) }
        catch { message = error.localizedDescription }
    }

    private func refresh(_ status: String) {
        credentials = CatalogueAccess.load()
        mode = credentials.theCragMode
        if !status.isEmpty { message = status }
    }
}
#endif
