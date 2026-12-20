import Foundation

public struct ZoneSummary: Decodable {
    public let times: [Double]?
    public let load: Double?
}

public struct MetricField: Identifiable, Decodable {
    public let id, label: String
}

public extension CruxCore {
    func metricFields() throws -> [MetricField] { try decode(call("metricFields")) }
    func metrics(_ json: String, now: Int64, grade: String, fix: String = "") throws -> [String] {
        try decode(call("metrics", json, String(now), grade, fix))
    }
    func configureMetrics(_ json: String, profile: String) throws -> String { try call("configureMetrics", json, profile) }
    func zoneSummary(_ json: String) throws -> ZoneSummary { try decode(call("zoneSummary", json)) }
}
