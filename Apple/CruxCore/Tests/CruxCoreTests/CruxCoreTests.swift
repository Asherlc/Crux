import CruxCore
import XCTest

final class CruxCoreTests: XCTestCase {
    @MainActor
    func testFITEncodingAndGPSOptInFiltering() async throws {
        let core = try CruxCore()
        let start: Int64 = 1_800_000_000_000
        var json = try core.start(mode: "Indoor", now: start)
        json = try core.sample(json, now: start + 1_000, grade: "5.10a", altitude: 100,
                               heartRate: 120)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        var withGPS = object
        withGPS["trace"] = [[1.0, 120.0, 100.0, 37.0, -122.0]]
        withGPS["phase"] = "finished"
        withGPS["finishedAt"] = start + 10_000
        let gpsJSON = String(decoding: try JSONSerialization.data(withJSONObject: withGPS), as: UTF8.self)
        let without = try core.fitBytes(gpsJSON)
        let with = try core.fitBytes(gpsJSON, includeGPS: true)
        XCTAssertGreaterThan(without.count, 14)
        XCTAssertGreaterThan(with.count, 14)
        XCTAssertNotEqual(with, without)
    }

    @MainActor
    func testGradesAndRecovery() async throws {
        let core = try CruxCore()
        XCTAssertEqual(try core.grades(system: "V").last, "V17")
        XCTAssertThrowsError(try core.totals("not JSON", now: 0))
        XCTAssertTrue(try core.grades(system: "YDS").contains("5.10a"))
    }

    @MainActor
    func testSessionRoundTrip() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 0)
        XCTAssertThrowsError(try core.startAttempt(json, grade: "5.10a", now: 1))
        json = try core.startAttempt(json, grade: "V4", now: 1000)
        json = try core.pause(json, now: 2000)
        let restored = try CruxCore()
        XCTAssertEqual(try restored.totals(json, now: 4000).climb, 1000)
        json = try restored.resume(json, now: 5000)
        json = try core.finishAttempt(json, style: "Flash", now: 6000)
        json = try core.finish(json, now: 7000)
        let totals = try CruxCore().totals(json, now: 9000)
        XCTAssertEqual(totals.totalDuration, 4000)
        XCTAssertEqual(totals.climb, 2000)
        XCTAssertEqual(totals.rest, 2000)
        XCTAssertEqual(totals.sends, 1)
        XCTAssertEqual(totals.hardest, ["V": "V4"])
    }

    @MainActor
    func testOutdoorDefaultsToIndependentAutomaticPitchStart() async throws {
        let core = try CruxCore()
        var raw = try core.start(mode: "Outdoor", now: 0)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        XCTAssertEqual(object["autoPitchStart"] as? Bool, true)
        XCTAssertNil(object["autoPitchFinish"])
        XCTAssertEqual(object["auto"] as? Bool, false)
        for (index, altitude) in [0.0, 0.1, 1.0, 3.2, 3.5].enumerated() {
            raw = try core.sample(raw, now: Int64(index) * 1000, grade: "5.9", altitude: altitude,
                                  point: ["lat": 37.0, "lon": -122.0])
        }
        let detected = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        let current = try XCTUnwrap(detected["current"] as? [String: Any])
        XCTAssertEqual(current["startedAt"] as? Int, 2000)
        XCTAssertEqual(current["grade"] as? String, "5.9")
        XCTAssertEqual(current["auto"] as? Bool, true)
        XCTAssertNotNil(current["point"] as? [String: Double])

        var off = try core.start(mode: "Outdoor", now: 0, settings: #"{"autoPitchStart":false,"pitchAutoFinish":true,"leadFalls":true}"#)
        for (index, altitude) in [0.0, 0.1, 1.0, 3.2, 3.5].enumerated() {
            off = try core.sample(off, now: Int64(index) * 1000, grade: "5.9", altitude: altitude)
        }
        let manual = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(off.utf8)) as? [String: Any])
        XCTAssertNil(manual["current"] as? [String: Any])

        var guided = try core.start(mode: "Outdoor", now: 0)
        guided = try core.selectRoute(guided, route: #"{"name":"Guide","point":{"lat":37,"lon":-122},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"},{"discipline":"rock","system":"YDS","grade":"5.9"}]}"#)
        for (index, altitude) in [0.0, 0.1, 1.0, 3.2, 3.5].enumerated() {
            guided = try core.sample(guided, now: Int64(index) * 1000, grade: "5.10a", altitude: altitude)
        }
        let guidedSession = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(guided.utf8)) as? [String: Any])
        let guidedCurrent = try XCTUnwrap(guidedSession["current"] as? [String: Any])
        XCTAssertEqual(guidedCurrent["grade"] as? String, "5.8")
        XCTAssertEqual(guidedCurrent["routeName"] as? String, "Guide")
        XCTAssertNotEqual(guidedCurrent["linkedPitch"] as? Bool, true)
    }

    @MainActor
    func testZoneLoad() async throws {
        let core = try CruxCore()
        XCTAssertNil(try core.zoneLoad("{}"))
        let json = #"{"hrZones":{"range":[90,110,130,150,170,190],"ms":[60000,0,0,0,0]}}"#
        XCTAssertEqual(try core.zoneLoad(json), 1)
    }

    @MainActor
    func testOutdoorCourseGuidanceUsesCourseTerrainAndCurrentFix() async throws {
        let core = try CruxCore()
        let session = try core.start(mode: "Outdoor", now: 1000)
        let raw = #"{"name":"Test Crag","source":"test","routes":[],"approach":[[-119.6,37.7,1000],[-119.6,37.702,1030]],"lines":[]}"#
        let area = try core.validateArea(raw)
        let guidance = try XCTUnwrap(core.guidance(session, area: area, latitude: 37.701, longitude: -119.6))
        XCTAssertEqual(guidance.area, "Test Crag")
        XCTAssertLessThan(guidance.offTrackMetres, 20)
        XCTAssertGreaterThan(guidance.remaining ?? 0, 0)
        XCTAssertEqual(try XCTUnwrap(guidance.ascent), 30, accuracy: 0.1)
        XCTAssertEqual(guidance.hill?.direction, "Uphill")
    }

    @MainActor
    func testLiveProjectionExpiresOldLocationsAndKeepsPins() async throws {
        let core = try CruxCore()
        let json = #"{"phase":"paused","startedAt":100000,"trace":[[0,0,0,37.7,-122.4],[200,0,0,37.8,-122.5]],"gps":{"pins":[{"lat":37.6,"lon":-122.3},{"lat":99,"lon":0}]}}"#
        let live = try core.live(json, now: 400000)
        XCTAssertTrue(live.paused)
        XCTAssertEqual(live.trace, [[-122.5, 37.8]])
        XCTAssertEqual(live.pins, [[-122.3, 37.6]])
    }

    @MainActor
    func testCustomMetricsAndZoneValidation() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 1000)
        let profile = #"{"pages":[["hr","ascent"]],"zoneStarts":[90,110,130,150,170],"zone6Start":190,"alerts":{"timeMinutes":30}}"#
        json = try core.configureMetrics(json, profile: profile)
        let configured = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let savedProfile = try XCTUnwrap(configured["appleMetrics"] as? [String: Any])
        XCTAssertEqual(savedProfile["pages"] as? [[String]], [["hr", "ascent"]])
        XCTAssertEqual((configured["hrZones"] as? [String: Any])?["range"] as? [Int], [90, 110, 130, 150, 170, 190])
        XCTAssertThrowsError(try core.configureMetrics(json, profile: #"{"pages":[["hr"]],"zoneStarts":[90,110,105,150,170]}"#))
        json = try core.sample(json, now: 2000, grade: "V3", heartRate: 180)
        json = try core.sample(json, now: 5000, grade: "V3", heartRate: 180)
        let summary = try core.zoneSummary(json)
        XCTAssertEqual(summary.times?.reduce(0, +), 3000)
        XCTAssertEqual(summary.times?[4], 3000)
        XCTAssertEqual(try core.zoneSummary(#"{"hrZones":{"range":[1],"ms":[1]}}"#).times, nil)
    }

    @MainActor
    func testMeasuredHeartRecoveryUsesFreshSamplesAndCanStopEarly() async throws {
        let core = try CruxCore()
        let start: Int64 = 1_800_000_000_000
        var record = try core.startRecovery(now: start, bpm: 160, hrAt: start)
        let appended = try core.appendRecovery(record, now: start + 60_000, bpm: 132)
        XCTAssertTrue(appended.accepted)
        XCTAssertNotEqual(appended.record, record)
        record = appended.record
        let invalid = try core.appendRecovery(record, now: start + 60_001, bpm: 0)
        XCTAssertFalse(invalid.accepted)
        XCTAssertEqual(invalid.record, record)
        record = try core.finishRecovery(record, now: start + 70_000)
        let summary = try XCTUnwrap(core.recovery(record))
        XCTAssertEqual(summary.baseline, 160)
        XCTAssertEqual(summary.drop60, 28)
        XCTAssertEqual(summary.drop120, nil)
        XCTAssertFalse(summary.complete)
        XCTAssertEqual(summary.startedAt, start)
        XCTAssertEqual(summary.oneMinute, 132)
    }

    @MainActor
    func testLeadFall() async throws {
        let core = try CruxCore()
        var state = "{}"
        var falls = [Double]()
        for (i, altitude) in [0, 1, 3.2, 3.5, 6, 3, 4.6].enumerated() {
            let event = try core.detect(state: state, now: Int64(i) * 1000, altitude: altitude, kind: "lead")
            state = event.state
            if let distance = event.fallM { falls.append(distance) }
        }
        XCTAssertEqual(falls, [3])
    }

    @MainActor
    func testLegacyHangboardPlanRemainsReadableButCannotStart() async throws {
        let core = try CruxCore()
        let plan = #"{"exercises":[{"discipline":"hangboard","name":"20 mm edge","climbSeconds":7,"restSeconds":53,"reps":2}],"rounds":1}"#
        let valid = try core.trainingPlan(plan)
        XCTAssertThrowsError(try core.trainingStart(valid, now: 1000))
        let mixed = #"{"exercises":[{"discipline":"lead","system":"YDS","grade":"5.8","reps":1,"restSeconds":5},{"discipline":"hangboard","name":"20 mm edge","climbSeconds":7,"restSeconds":53,"reps":2}],"rounds":1}"#
        XCTAssertThrowsError(try core.trainingStart(mixed, now: 1000))
        XCTAssertThrowsError(try core.trainingPlan(#"{"exercises":[{"discipline":"hangboard","name":"","climbSeconds":7,"restSeconds":10,"reps":2}]}"#))
    }

    @MainActor
    func testSavedPlansDoNotReplaceExistingWorkoutsOrDates() async throws {
        let core = try CruxCore()
        let raw = #"{"exercises":[{"discipline":"lead","system":"YDS","grade":"5.8","reps":1,"restSeconds":5},{"discipline":"top-rope","system":"YDS","grade":"5.9","reps":1,"restSeconds":5}],"rounds":1}"#
        let library = try core.editLibrary("[]", name: "Wall", plan: raw)
        XCTAssertThrowsError(try core.editLibrary(library, name: "Wall", plan: raw))
        let edited = #"{"exercises":[{"discipline":"boulder","system":"V","grade":"V3","reps":2,"restSeconds":10}],"rounds":2}"#
        let replaced = try core.editLibrary(library, name: "Wall", plan: edited, replace: true)
        XCTAssertEqual(replaced, try core.editLibrary("[]", name: "Wall", plan: edited))
        XCTAssertEqual(try core.editLibrary(library, name: "Wall", plan: nil), "[]")
        let date = "2027-03-15"
        let calendar = try core.scheduleTraining("{}", date: date, plan: raw)
        XCTAssertThrowsError(try core.scheduleTraining(calendar, date: date, plan: raw))
        XCTAssertEqual(try core.clearTrainingSchedule(calendar, date: date), "{}")
        var json = try core.start(mode: "Indoor", now: 0, plan: raw)
        json = try core.startAttempt(json, grade: "5.8", now: 1000)
        json = try core.finishAttempt(json, style: "Flash", now: 5000)
        let progress = try core.trainingProgress(json, now: 5100)
        XCTAssertEqual(progress?.done, 1)
        XCTAssertEqual(progress?.target?.discipline, "top-rope")
        XCTAssertEqual(progress?.target?.grade, "5.9")
    }
}
