import Foundation

public struct LiveProjection: Decodable {
    public let paused: Bool
    public let trace: [[Double]]
    public let pins: [[Double]]
    public let updated: Int64
}

@MainActor extension CruxCore {
    public func live(_ json: String, now: Int64) throws -> LiveProjection {
        try decode(call("live", json, String(now)))
    }
}
