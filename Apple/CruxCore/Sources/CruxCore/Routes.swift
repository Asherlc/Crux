import Foundation

public struct RouteChoice: Decodable, Identifiable {
    public let id, name, json: String
    public let grades: [String]
}

extension CruxCore {
    public struct GuideRange: Decodable {
        public let first, last, total: Int
    }
    public func guideRange(_ json: String) throws -> GuideRange? { try decode(call("guideRange", json)) }
    public func linkGuide(_ json: String, through: Int) throws -> String { try call("linkGuide", json, String(through)) }

    public struct TraceResult: Decodable {
        public let json: String
        public let accepted: Bool
    }
    public struct FilterResult: Decodable {
        public let state: String
        public let accepted: Bool
    }

    public func validateArea(_ json: String) throws -> String { try call("area", json) }
    public func regionRequest(latitude: Double, longitude: Double, radius: Int) throws -> String {
        try call("regionRequestJson", String(latitude), String(longitude), String(radius))
    }
    public func areaSearchRequest(_ name: String) throws -> String { try call("areaSearchRequestJson", name) }
    public func parseRegionResponse(_ body: String, latitude: Double, longitude: Double, radius: Int) throws -> [String] {
        try decode(call("regionResponse", body, String(latitude), String(longitude), String(radius)))
    }
    public func parseAreaSearchResponse(_ body: String) throws -> [String] { try decode(call("areaSearchResponse", body)) }
    public func routes(areas: [String], latitude: Double? = nil, longitude: Double? = nil) throws -> [RouteChoice] {
        try decode(call("routeRows", "[" + areas.joined(separator: ",") + "]",
                        latitude.map { String($0) } ?? "", longitude.map { String($0) } ?? ""))
    }
    public func recordTrace(_ json: String, point: String, pin: Bool = false) throws -> TraceResult {
        try JSONDecoder().decode(TraceResult.self, from: Data(call("trace", json, point, String(pin)).utf8))
    }
    public func filteredLocation(state: String, session: String, latitude: Double, longitude: Double, now: Int64) throws -> FilterResult {
        try JSONDecoder().decode(FilterResult.self, from: Data(call("filteredFix", state, session, "{\"lat\":\(latitude),\"lon\":\(longitude)}", String(now)).utf8))
    }
    public func selectRoute(_ session: String, route: String) throws -> String { try call("selectRoute", session, route) }
}
