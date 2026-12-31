import Foundation
import CruxCore
#if os(iOS)
import JavaScriptCore
#endif

@MainActor
enum CatalogueDownload {
    #if os(iOS)
    struct NearbyArea: Identifiable {
        let name: String
        let metres: Double
        let latitude: Double
        let longitude: Double
        fileprivate let json: String
        var id: String { json }
    }

    static func nearby(center: [String: Double], radius: Int) async throws -> [NearbyArea] {
        struct Summary: Decodable { let name: String; let metres: Double; let coordinates: Coordinates }
        struct Coordinates: Decodable { let latitude: Double; let longitude: Double }
        let areas = try await lookup(.nearby, center: center, radius: radius)
        return try areas.map { json in
            let area = try JSONDecoder().decode(Summary.self, from: Data(json.utf8))
            return NearbyArea(
                name: area.name,
                metres: area.metres,
                latitude: area.coordinates.latitude,
                longitude: area.coordinates.longitude,
                json: json
            )
        }
    }

    static func download(_ area: NearbyArea) async throws -> [String] {
        try await lookup(.selected, input: area.json)
    }

    static func search(name: String, center: [String: Double]? = nil, radius: Int = 250) async throws -> [String] {
        try await lookup(.areas, input: name, center: center, radius: radius)
    }

    static func findClimbs(name: String, center: [String: Double]?, bouldering: Bool) async throws -> [String] {
        try await lookup(bouldering ? .problems : .routes, input: name, center: center)
    }

    static func routeLinks(name: String, sources: [AreaCatalogue.RouteSource]) async throws -> [AreaCatalogue.RouteSource] {
        let ids = sources.map { ["providerId": $0.providerId, "externalId": $0.externalId] }
        let input = try JSONSerialization.data(withJSONObject: ["name": name, "sources": ids])
        let links = try await lookup(.links, input: String(decoding: input, as: UTF8.self))
        return try links.map { try JSONDecoder().decode(AreaCatalogue.RouteSource.self, from: Data($0.utf8)) }
    }

    private enum Lookup: String { case areas, routes, problems, nearby, selected, links }

    private static func lookup(_ mode: Lookup, input: String = "", center: [String: Double]? = nil, radius: Int = 250) async throws -> [String] {
        guard mode == .selected || !input.contains("://"), let context = JSContext(),
              let url = Bundle.main.url(forResource: "catalogue", withExtension: "js") else {
            throw URLError(.badURL)
        }
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        let search = context.evaluateScript("""
            (name, center, radius, mode, send, finish, credentials) => {
                const request = options => new Promise((resolve, reject) => {
                    send(options, (body, error) => error ? reject(new Error(error)) : resolve({body}));
                });
                if (credentials && typeof credentials === 'object') request.catalogueCredentials = credentials;
                const lookup = async () => {
                    switch (mode) {
                    case 'links': return Catalogue.routeLinks(JSON.parse(name), request);
                    case 'nearby': return Catalogue.discoverNearbyAreas({center, radiusM: radius}, request);
                    case 'selected': return Catalogue.downloadSelectedArea(JSON.parse(name), request, true);
                    case 'routes': return Catalogue.findRoutes(center ? {center} : {name}, request);
                    case 'problems': return Catalogue.findProblems(center ? {center} : {name}, request);
                    default: return Catalogue.downloadAreas(name, request, center || undefined, radius, true);
                    }
                };
                lookup().then(packs => finish(packs.map(p => JSON.stringify(p)), ""),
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
            search?.call(withArguments: [input, center as Any? ?? NSNull(), radius, mode.rawValue, send, finish, CatalogueAccess.load().dictionary])
        }
    }
    #else
    static func findClimbs(name: String, center: [String: Double]?, bouldering: Bool) async throws -> [String] {
        let query = try JSONSerialization.data(withJSONObject: center.map { ["center": $0] as [String: Any] } ?? ["name": name])
        return try await CruxCore.lookupClimbs(bouldering: bouldering, query: String(decoding: query, as: UTF8.self)) { options in
            try await fetch(url: options.url, method: options.method, body: options.body, headers: options.headers)
        }
    }
    #endif

    nonisolated private static let redirects = CatalogueRedirectDelegate()
    nonisolated private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        return URLSession(configuration: configuration, delegate: redirects, delegateQueue: nil)
    }()

    #if os(iOS)
    private static func fetch(_ options: JSValue) async throws -> String {
        let body = options.forProperty("body")
        return try await fetch(url: options.forProperty("url")?.toString() ?? "",
                               method: options.forProperty("method")?.toString(),
                               body: body?.isString == true ? body?.toString() : nil,
                               headers: options.forProperty("headers")?.toDictionary() as? [String: String])
    }
    #endif

    nonisolated private static func fetch(url raw: String, method: String?, body: String?, headers: [String: String]?) async throws -> String {
        guard let url = URL(string: raw), url.scheme == "https", url.user == nil, url.password == nil else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = method ?? "GET"
        request.httpBody = body?.data(using: .utf8)
        request.allHTTPHeaderFields = headers
        request.httpShouldHandleCookies = false
        let (bytes, response) = try await session.bytes(for: request)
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

private final class CatalogueRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
