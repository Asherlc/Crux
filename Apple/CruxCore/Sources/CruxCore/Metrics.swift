import Foundation

public struct ZoneSummary: Decodable {
    public let times: [Double]?
    public let load: Double?
}

public struct MetricField: Identifiable, Decodable {
    public let id, label: String
}

public struct HeartRecovery: Decodable, Identifiable {
    public let startedAt: Int64
    public let elapsedMs: Int
    public let complete: Bool
    public let baseline, latest, oneMinute, twoMinute, drop60, drop120: Int?
    public var id: Int64 { startedAt }
}

public struct RecoveryAppend: Decodable {
    public let record: String
    public let accepted: Bool
}

public extension CruxCore {
    func metricFields() throws -> [MetricField] { try decode(call("metricFields")) }
    func metrics(_ json: String, now: Int64, grade: String, fix: String = "") throws -> [String] {
        try decode(call("metrics", json, String(now), grade, fix))
    }
    func configureMetrics(_ json: String, profile: String) throws -> String { try call("configureMetrics", json, profile) }
    func zoneSummary(_ json: String) throws -> ZoneSummary { try decode(call("zoneSummary", json)) }
    func startRecovery(now: Int64, bpm: Double?, hrAt: Int64?) throws -> String {
        try call("recoveryStart", String(now), bpm.map { String(Int($0)) } ?? "", hrAt.map(String.init) ?? "")
    }
    func appendRecovery(_ json: String, now: Int64, bpm: Double) throws -> RecoveryAppend {
        try decode(call("recoveryAppend", json, String(now), String(Int(bpm))))
    }
    func recovery(_ json: String, now: Int64? = nil) throws -> HeartRecovery? {
        try decode(call("recoveryRead", json, now.map(String.init) ?? ""))
    }
    func finishRecovery(_ json: String, now: Int64) throws -> String { try call("recoveryFinish", json, String(now)) }
}
