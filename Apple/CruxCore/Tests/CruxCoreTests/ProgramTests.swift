import CruxCore
import XCTest

final class ProgramTests: XCTestCase {
    @MainActor
    func testProgramLibraryLifecycleAndSchedulePrecedence() async throws {
        let core = try CruxCore()
        let raw = #"{"name":"Base block","description":"Build volume","weeks":[{"goal":"Base","days":[{"name":"Climb","plan":{"discipline":"boulder","system":"V","grade":"V2","reps":2,"restSeconds":30}},null,null,null,null,null,null]}]}"#
        let program = try core.validateTrainingProgram(raw)
        var library = try core.saveTrainingProgram("[]", program: program)
        XCTAssertEqual(try core.trainingPrograms(library).contains("Base block"), true)
        XCTAssertThrowsError(try core.saveTrainingProgram(library, program: program))
        let changed = program.replacingOccurrences(of: "Build volume", with: "Build power")
        library = try core.saveTrainingProgram(library, program: changed, replace: true)
        XCTAssertTrue(try core.trainingPrograms(library).contains("Build power"))
        library = try core.removeTrainingProgram(library, name: "Base block")
        XCTAssertEqual(try core.trainingPrograms(library), "[]")

        let active = try core.startTrainingProgram("null", program: program, date: "2026-12-20")
        XCTAssertThrowsError(try core.startTrainingProgram(active, program: program, date: "2026-12-21"))
        let replaced = try core.startTrainingProgram(active, program: program, date: "2026-12-21", replace: true)
        let run = try JSONSerialization.jsonObject(with: Data(replaced.utf8)) as? [String: Any]
        XCTAssertEqual(run?["start"] as? String, "2026-12-21")

        let oneOff = #"{"2026-12-21":{"discipline":"boulder","system":"V","grade":"V3","reps":1,"restSeconds":0}}"#
        let scheduled = try core.scheduledProgramDay(replaced, calendar: oneOff, date: "2026-12-21")
        let day = try JSONSerialization.jsonObject(with: Data(scheduled.utf8)) as? [String: Any]
        XCTAssertEqual(day?["name"] as? String, "Scheduled workout")
        XCTAssertEqual((day?["plan"] as? [String: Any])?["grade"] as? String, "V3")

        XCTAssertEqual(try core.trainingProgramDate("2026-12-31", offset: 1), "2027-01-01")
        XCTAssertEqual(try core.stopTrainingProgram(replaced), "null")
        XCTAssertThrowsError(try core.validateTrainingProgram(#"{"name":"Too long","weeks":[]}"#))
    }
}
