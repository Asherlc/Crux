import Foundation

public struct TrainingProgress: Decodable {
    public struct Target: Decodable {
        public let discipline, name, system, grade: String?
        public let climbSeconds, restSeconds, reps: Int?
    }
    public let stage: String?
    public let target: Target?
    public let round, step, rep, done, goal, rounds, steps: Int?
    public let remainingMs, hangMs, elapsedMs, totalMs, remaining, climbRemaining: Int64?
    public let complete, awaiting, canUndo: Bool?
}

public struct TrainingMove: Decodable {
    public let moved: Bool
    public let session: String
}

@MainActor
public extension CruxCore {
    func trainingProgress(_ json: String, now: Int64) throws -> TrainingProgress? { try decode(call("trainingProgress", json, String(now))) }
    func trainingMove(_ json: String, now: Int64, action: String) throws -> TrainingMove { try decode(call("trainingMove", json, String(now), action)) }
}
