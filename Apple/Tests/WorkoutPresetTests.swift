import CruxCore
import XCTest
#if os(watchOS)
@testable import CruxWatch
#else
@testable import Crux
#endif

final class WorkoutPresetTests: XCTestCase {
    @MainActor
    func testHangboardPresetRoundTripsEditedFields() async throws {
        let core = try CruxCore()
        let raw = #"{"exercises":[{"discipline":"hangboard","name":"20 mm edge","climbSeconds":7,"restSeconds":53,"reps":6,"category":"Training"}],"rounds":3,"description":"Keep this note"}"#
        var preset = try XCTUnwrap(WorkoutPreset(validatedPlan: core.trainingPlan(raw), core: core))

        XCTAssertEqual(preset.holdName, "20 mm edge")
        XCTAssertEqual(preset.hangSeconds, 7)
        XCTAssertEqual(preset.repetitions, 6)
        XCTAssertEqual(preset.restSeconds, 53)
        XCTAssertEqual(preset.rounds, 3)
        preset.holdName = "18 mm edge"
        preset.hangSeconds = 8

        let result = try JSONSerialization.jsonObject(with: Data(preset.plan(core: core).utf8)) as? [String: Any]
        let exercise = try XCTUnwrap((result?["exercises"] as? [[String: Any]])?.first)
        XCTAssertEqual(exercise["name"] as? String, "18 mm edge")
        XCTAssertEqual(exercise["climbSeconds"] as? Int, 8)
        XCTAssertEqual(exercise["category"] as? String, "Training")
        XCTAssertEqual(result?["description"] as? String, "Keep this note")
    }

    @MainActor
    func testClimbingPresetUsesCanonicalFieldsAndRejectsAdvancedPlans() async throws {
        let core = try CruxCore()
        let choices = try core.choices(mode: "Indoor", discipline: "lead")
        let system = try XCTUnwrap(choices.systems.first)
        let grade = try XCTUnwrap(choices.grades[system]?.first)
        let raw = #"{"exercises":[{"discipline":"lead","system":"\#(system)","grade":"\#(grade)","reps":5,"restSeconds":90,"climbSeconds":0,"offset":0,"category":"Training"}],"rounds":2,"description":"Preserve this"}"#
        var preset = try XCTUnwrap(WorkoutPreset(validatedPlan: core.trainingPlan(raw), core: core))

        XCTAssertEqual(preset.discipline, "lead")
        XCTAssertEqual(preset.grade, grade)
        XCTAssertEqual(preset.repetitions, 5)
        XCTAssertEqual(preset.restSeconds, 90)
        XCTAssertEqual(preset.rounds, 2)
        preset.repetitions = 4

        let result = try JSONSerialization.jsonObject(with: Data(preset.plan(core: core).utf8)) as? [String: Any]
        let exercise = try XCTUnwrap((result?["exercises"] as? [[String: Any]])?.first)
        XCTAssertEqual(exercise["system"] as? String, system)
        XCTAssertEqual(exercise["grade"] as? String, grade)
        XCTAssertEqual(exercise["climbSeconds"] as? Int, 0)
        XCTAssertEqual(exercise["offset"] as? Int, 0)
        XCTAssertEqual(exercise["category"] as? String, "Training")
        XCTAssertEqual(exercise["reps"] as? Int, 4)
        XCTAssertEqual(result?["description"] as? String, "Preserve this")

        let multi = #"{"exercises":[{"discipline":"lead","system":"YDS","grade":"5.8","reps":1,"restSeconds":0,"climbSeconds":0,"offset":0},{"discipline":"lead","system":"YDS","grade":"5.9","reps":1,"restSeconds":0,"climbSeconds":0,"offset":0}],"rounds":1}"#
        let timed = #"{"exercises":[{"discipline":"lead","system":"YDS","grade":"5.8","reps":1,"restSeconds":0,"climbSeconds":30,"offset":0}],"rounds":1}"#
        XCTAssertNil(WorkoutPreset(validatedPlan: try core.trainingPlan(multi), core: core))
        XCTAssertNil(WorkoutPreset(validatedPlan: try core.trainingPlan(timed), core: core))
    }
}
