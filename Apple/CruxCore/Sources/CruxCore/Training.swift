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
    func trainingPlan(_ json: String) throws -> String { try call("trainingPlan", json) }
    func trainingStart(_ json: String, now: Int64) throws -> String { try call("trainingStart", json, String(now)) }
    func trainingProgress(_ json: String, now: Int64) throws -> TrainingProgress? { try decode(call("trainingProgress", json, String(now))) }
    func trainingMove(_ json: String, now: Int64, action: String) throws -> TrainingMove { try decode(call("trainingMove", json, String(now), action)) }
    func editLibrary(_ library: String, name: String, plan: String?, replace: Bool = false) throws -> String {
        try call("editLibrary", library, name, plan ?? "", String(replace))
    }
    func trainingLibrary(_ json: String) throws -> String { try call("trainingLibrary", json) }
    func trainingCalendar(_ json: String) throws -> String { try call("trainingCalendar", json) }
    func scheduleTraining(_ calendar: String, date: String, plan: String) throws -> String {
        try call("scheduleTraining", calendar, date, plan)
    }
    func clearTrainingSchedule(_ calendar: String, date: String) throws -> String {
        try call("clearTrainingSchedule", calendar, date)
    }
    func validateTrainingProgram(_ json: String) throws -> String { try call("validateTrainingProgram", json) }
    func trainingPrograms(_ json: String) throws -> String { try call("trainingPrograms", json) }
    func saveTrainingProgram(_ programs: String, program: String, replace: Bool = false) throws -> String {
        try call("saveTrainingProgram", programs, program, String(replace))
    }
    func removeTrainingProgram(_ programs: String, name: String) throws -> String {
        try call("removeTrainingProgram", programs, name)
    }
    func activeTrainingProgram(_ json: String) throws -> String { try call("activeTrainingProgram", json) }
    func startTrainingProgram(_ active: String, program: String, date: String, replace: Bool = false) throws -> String {
        try call("startTrainingProgram", active, program, date, String(replace))
    }
    func stopTrainingProgram(_ active: String) throws -> String { try call("stopTrainingProgram", active) }
    func scheduledProgramDay(_ active: String, calendar: String, date: String) throws -> String {
        try call("scheduledProgramDay", active, calendar, date)
    }
    func trainingProgramDate(_ start: String, offset: Int) throws -> String {
        try call("trainingProgramDate", start, String(offset))
    }
}
