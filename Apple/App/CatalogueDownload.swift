#if os(iOS)
import Foundation
import JavaScriptCore

// Only the phone loads the discovery adapters. The watch receives validated packs.
@MainActor
enum CatalogueDownload {
    static func search(name: String, center: [String: Double]? = nil, radius: Int = 250) async throws -> [String] {
        try await lookup(name: name, center: center, radius: radius, problems: false)
    }

    static func findProblems(name: String, center: [String: Double]?) async throws -> [String] {
        try await lookup(name: name, center: center, radius: 250, problems: true)
    }

    private static func lookup(name: String, center: [String: Double]?, radius: Int, problems: Bool) async throws -> [String] {
        guard !name.contains("://"), let context = JSContext(),
              let url = Bundle.main.url(forResource: "catalogue", withExtension: "js") else {
            throw URLError(.badURL)
        }
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        let search = context.evaluateScript("""
            (name, center, radius, problems, send, finish) => {
                const request = options => new Promise((resolve, reject) => {
                    send(options, (body, error) => error ? reject(new Error(error)) : resolve({body}));
                });
                const lookup = problems
                    ? Catalogue.findProblems(center ? {center} : {name}, request)
                    : Catalogue.downloadAreas(name, request, center || undefined, radius);
                lookup.then(packs => finish(packs.map(p => JSON.stringify(p)), ""),
                          error => finish([], error.message));
            }
            """)
        guard context.exception == nil, context.objectForKeyedSubscript("Catalogue")?.isUndefined == false else {
            throw URLError(.cannotDecodeContentData)
        }
        let send: @convention(block) (JSValue, JSValue) -> Void = { options, reply in
            Task { @MainActor in
                do {
                    let body = try await fetch(options)
                    reply.call(withArguments: [body, NSNull()])
                } catch {
                    reply.call(withArguments: [NSNull(), error.localizedDescription])
                }
            }
        }
        return try await withCheckedThrowingContinuation { continuation in
            let finish: @convention(block) ([String], String) -> Void = { packs, error in
                if !error.isEmpty {
                    continuation.resume(throwing: NSError(domain: "CruxAreaDownload", code: 1,
                        userInfo: [NSLocalizedDescriptionKey: error]))
                } else { continuation.resume(returning: packs) }
            }
            search?.call(withArguments: [name, center as Any? ?? NSNull(), radius, problems, send, finish])
        }
    }

    private static func fetch(_ options: JSValue) async throws -> String {
        guard let raw = options.forProperty("url")?.toString(), let url = URL(string: raw), url.scheme == "https" else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = options.forProperty("method")?.toString()
        if let body = options.forProperty("body"), body.isString { request.httpBody = body.toString().data(using: .utf8) }
        request.allHTTPHeaderFields = options.forProperty("headers")?.toDictionary() as? [String: String]
        request.httpShouldHandleCookies = false
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              http.url == url || (url.path.isEmpty && http.url == url.appendingPathComponent("")) else {
            throw URLError(.badServerResponse)
        }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 1_048_576 else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        guard let body = String(data: data, encoding: .utf8) else { throw URLError(.cannotDecodeContentData) }
        return body
    }
}
#endif
