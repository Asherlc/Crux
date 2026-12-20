import Foundation

public struct CourseGuidance: Decodable {
    public struct Hill: Decodable {
        public let direction: String
        public let grade, remaining, change, percent: Double
    }
    public let area: String
    public let path: [[Double?]]
    public let offTrackMetres: Double
    public let remaining, progress: Double?
    public let arrived: Bool
    public let waypoint: String?
    public let waypointMetres: Double?
    public let ascent, descent, minElevation, maxElevation: Double?
    public let hill: Hill?
}

extension CruxCore {
    public func guidance(_ json: String, area: String, latitude: Double, longitude: Double) throws -> CourseGuidance? {
        try decode(call("guidance", json, area, String(latitude), String(longitude)))
    }
}
