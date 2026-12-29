import CruxCore
import XCTest

final class RecordingTests: XCTestCase {
    @MainActor
    func testStartStoresUTCOffsetMinutes() async throws {
        let core = try CruxCore()
        let now: Int64 = 1_700_000_000_000
        let startDate = Date(timeIntervalSince1970: Double(now) / 1000)
        let expected = TimeZone.current.secondsFromGMT(for: startDate) / 60
        let json = try core.start(mode: "Indoor", now: now)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(record["utcOffsetMinutes"] as? Int, expected)
    }

    @MainActor
    func testBoulderTraceAndReview() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 0, automatic: true)
        for (i, height) in [2, 2.1, 2.8, 3.7, 4, 2.2, 2.1, 2].enumerated() {
            if i == 3 {
                json = try core.pause(json, now: 3100)
                json = try core.resume(json, now: 3500)
            }
            json = try core.sample(json, now: Int64(i + 1) * 1000, grade: "V3", altitude: height, heartRate: 125)
        }
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(raw["phase"] as? String, "rest")
        XCTAssertEqual(raw["hrCount"] as? Int, 8)
        let attempts = try XCTUnwrap(raw["attempts"] as? [[String: Any]])
        XCTAssertEqual(attempts.count, 1)
        XCTAssertEqual(attempts.first?["unreviewed"] as? Bool, true)
        XCTAssertEqual(attempts.first?["grade"] as? String, "V3")
        XCTAssertEqual(try core.totals(json, now: 9000).sends, 0)
        XCTAssertThrowsError(try core.review(json, index: 0, style: "Flash", grade: "5.10a"))
        let discarded = try core.review(json, index: 0, style: "discard")
        XCTAssertEqual(try core.totals(discarded, now: 9000).routes, 0)
        json = try core.review(json, index: 0, style: "Flash", grade: "V4")
        let reviewed = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let reviewedAttempts = try XCTUnwrap(reviewed["attempts"] as? [[String: Any]])
        XCTAssertEqual(reviewedAttempts.first?["grade"] as? String, "V4")
        XCTAssertEqual(reviewedAttempts.first?["style"] as? String, "Flash")
        XCTAssertEqual(reviewedAttempts.first?["unreviewed"] as? Bool, false)
        let totals = try core.totals(json, now: 9000)
        XCTAssertEqual(totals.sends, 1)
        XCTAssertEqual(totals.hardest["V"], "V4")
    }

    @MainActor
    func testMotionAssistedStartAndLeadFall() async throws {
        let core = try CruxCore()
        var boulder = try core.start(mode: "Boulder", now: 0, automatic: true)
        for (i, height) in [0.0, 0.4, 1.0].enumerated() {
            let time = Int64(i + 1) * 1000
            boulder = try core.sample(boulder, now: time, grade: "V2", altitude: height,
                                      point: ["lat": 37.7, "lon": -122.4],
                                      motion: [[Double(time), 0, 0, 980.665, 0, 20, 0]])
        }
        XCTAssertGreaterThan(try core.totals(boulder, now: 4000).climb, 0)
        let autoRecord = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(boulder.utf8)) as? [String: Any])
        let autoAttempt = try XCTUnwrap(autoRecord["current"] as? [String: Any])
        XCTAssertEqual(autoAttempt["point"] as? [String: Double], ["lat": 37.7, "lon": -122.4])

        var lead = try core.start(mode: "Indoor", now: 0, automatic: true)
        for (i, height) in [0, 1, 3.2, 3.5, 6, 3, 4.6, 0, 0].enumerated() {
            lead = try core.sample(lead, now: Int64(i + 1) * 1000, grade: "5.9", altitude: height)
        }
        let totals = try core.totals(lead, now: 10000)
        XCTAssertEqual(totals.falls, 1)
        XCTAssertGreaterThan(totals.ascentM, 5)
    }

    @MainActor
    func testManualAndPausedSamples() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Indoor", now: 0)
        for i in 1...6 {
            json = try core.sample(json, now: Int64(i) * 1000, grade: "5.8", altitude: Double(i * 2))
        }
        json = try core.startAttempt(json, grade: "5.8", now: 7000)
        json = try core.pause(json, now: 8000)
        XCTAssertEqual(try core.sample(json, now: 9000, grade: "5.8", altitude: 20, heartRate: 180), json)
    }

    @MainActor
    func testOutdoorManualStartAndLinkedNextPitch() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 0, automatic: true, settings: #"{"autoPitchStart":false,"pitchAutoFinish":true}"#)
        json = try core.configure(json, discipline: "lead", system: "YDS", grade: "5.9", now: 1)
        let initial = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(initial["phase"] as? String, "rest")
        XCTAssertNil(initial["current"] as? [String: Any])
        for i in 1...8 {
            json = try core.sample(json, now: Int64(i) * 1000, grade: "5.8", altitude: Double(i * 2))
        }
        let stillResting = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertNil(stillResting["current"] as? [String: Any])
        XCTAssertEqual(stillResting["auto"] as? Bool, false)
        XCTAssertEqual(stillResting["grade"] as? String, "5.9")
        json = try core.startAttempt(json, grade: "5.8", now: 9000)
        json = try core.finishAttempt(json, style: "Redpoint", now: 12000)
        json = try core.nextPitch(json, grade: "5.9", now: 13000)
        let linked = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let current = try XCTUnwrap(linked["current"] as? [String: Any])
        XCTAssertEqual(current["routeIndex"] as? Int, 1)
        XCTAssertEqual(current["linkedPitch"] as? Bool, true)
        XCTAssertEqual(try core.totals(json, now: 14000).routes, 1)
        json = try core.finishAttempt(json, style: "Flash", now: 16000)
        XCTAssertEqual(try core.totals(json, now: 17000).sends, 2)
        XCTAssertEqual(try core.totals(json, now: 17000).routes, 1)
    }

    @MainActor
    func testSharedChoicesAndManualLeadFalls() async throws {
        let core = try CruxCore()
        let choices = try core.choices(mode: "Indoor", discipline: "boulder")
        XCTAssertTrue(choices.systems.contains("Font"))
        XCTAssertTrue(choices.grades["Font"]?.contains("7A") == true)
        XCTAssertTrue(choices.styles.contains("Onsight"))
        var json = try core.start(mode: "Indoor", now: 0)
        json = try core.configure(json, discipline: "lead", system: "French", grade: "6a", now: 1)
        json = try core.settings(json, leadFalls: true, pitchAutoFinish: false, autoPitchStart: nil, lowMoves: false, now: 2)
        json = try core.startAttempt(json, grade: "6a", now: 1000)
        for (i, height) in [0.0, 1.0, 3.2, 3.5, 6.0, 3.0, 4.6, 0.0, 0.0].enumerated() {
            json = try core.sample(json, now: Int64(i + 2) * 1000, grade: "6a", altitude: height)
        }
        let current = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertNotNil(current["current"] as? [String: Any], "manual fall detection must not finish the climb")
        json = try core.finishAttempt(json, style: "Onsight", now: 12000)
        let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let attempts = try XCTUnwrap(saved["attempts"] as? [[String: Any]])
        XCTAssertEqual(attempts.first?["style"] as? String, "Onsight")
        XCTAssertGreaterThan(attempts.first?["falls"] as? Int ?? 0, 0)
        XCTAssertFalse(try core.falls(json, index: 0).isEmpty)
    }

    @MainActor
    func testBoulderAutoSettingUpdatesTheActiveSession() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Boulder", now: 0, automatic: false)
        json = try core.settings(json, leadFalls: false, pitchAutoFinish: false,
                                 automatic: true, lowMoves: false, now: 1)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(record["auto"] as? Bool, true)
    }

    @MainActor
    func testSavedGradeOverlayCanClearGradeWithNull() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 0)
        json = try core.startAttempt(json, grade: "5.9", now: 1000)
        json = try core.finishAttempt(json, style: "Attempt", now: 2000)
        json = try core.finish(json, now: 3000)
        let raw = try core.overlaySave("[]", session: json)
        let key = try core.keyFor(raw, startedAt: 0, index: 0)
        let edited = try core.overlayEdit(raw, startedAt: 0, key: key, changes: #"{"grade":null}"#)
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(core.overlayRead(edited).utf8)) as? [[String: Any]])
        let session = try XCTUnwrap(rows.first?["session"] as? String)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(session.utf8)) as? [String: Any])
        let attempts = try XCTUnwrap(record["attempts"] as? [[String: Any]])
        XCTAssertTrue(attempts[0]["grade"] is NSNull)
    }

    @MainActor
    func testOutdoorLoweringReplayFinishesSinglePitch() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 0, settings: "{\"pitchAutoFinish\":true}")
        json = try core.sample(json, now: 1000, grade: "5.10a", altitude: 100)
        json = try core.startAttempt(json, grade: "5.10a", now: 1100)
        for (index, height) in [102.0, 104, 106, 108, 108, 108, 108, 106, 104, 102, 100, 100].enumerated() {
            json = try core.sample(json, now: Int64(index + 2) * 1000, grade: "5.10a", altitude: height)
        }
        let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(saved["phase"] as? String, "rest")
        let attempts = try XCTUnwrap(saved["attempts"] as? [[String: Any]])
        XCTAssertEqual(attempts.count, 1)
        XCTAssertEqual(attempts.first?["singlePitch"] as? Bool, true)
        XCTAssertEqual(attempts.first?["unreviewed"] as? Bool, true)
    }

    @MainActor
    func testOutdoorRockValidationUsesExpandedYDSGrades() async throws {
        let core = try CruxCore()
        XCTAssertThrowsError(try core.choices(mode: "Indoor", discipline: "rock"))
        XCTAssertEqual(try core.choices(mode: "Outdoor", discipline: "rock").disciplines, ["lead", "top-rope", "rock"])
        XCTAssertEqual(try core.choices(mode: "Outdoor", discipline: "lead").disciplines, ["lead", "top-rope"])
        XCTAssertFalse(try core.choices(mode: "Indoor", discipline: "lead").grades["YDS"]?.contains("5.10+") ?? false)
        for historical in ["ice", "mixed", "alpine", "aid"] {
            XCTAssertThrowsError(try core.choices(mode: "Outdoor", discipline: historical))
        }
        var json = try core.start(mode: "Outdoor", now: 0)
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        legacy["discipline"] = "rock"
        json = String(decoding: try JSONSerialization.data(withJSONObject: legacy), as: UTF8.self)
        XCTAssertThrowsError(try core.configure(json, discipline: "rock", system: "YDS", grade: "5.99", now: 1))
        json = try core.configure(json, discipline: "rock", system: "YDS", grade: "5.10+", now: 1)
        XCTAssertThrowsError(try core.nextPitch(json, grade: "5.10+", now: 2))
        json = try core.startAttempt(json, grade: "5.10+", now: 3)
        XCTAssertThrowsError(try core.startAttempt(try core.finishAttempt(json, style: "Attempt", now: 4), grade: "5.99", now: 5))
    }

    @MainActor
    func testOutdoorTopRopeUsesExpandedGradesAndPreservesStyleAcrossGuidePitches() async throws {
        let core = try CruxCore()
        let choices = try core.choices(mode: "Outdoor", discipline: "top-rope")
        XCTAssertTrue(choices.grades["YDS"]?.contains("5.10+") == true)
        var json = try core.start(mode: "Outdoor", now: 0)
        json = try core.configure(json, discipline: "top-rope", system: "YDS", grade: "5.10+", now: 1)
        let route = #"{"name":"Guide","point":{"lat":37,"lon":-122},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"},{"discipline":"rock","system":"YDS","grade":"5.9"}]}"#
        json = try core.selectRoute(json, route: route)
        let first = try core.startAttempt(json, grade: "5.10+", now: 2)
        let second = try core.nextPitch(first, grade: "5.10+", now: 3)
        for (raw, grade) in [(first, "5.8"), (second, "5.9")] {
            let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
            let pitch = try XCTUnwrap(record["current"] as? [String: Any])
            XCTAssertEqual(pitch["discipline"] as? String, "top-rope")
            XCTAssertEqual(pitch["grade"] as? String, grade)
        }
    }

    @MainActor
    func testContinuousPitchTransitionRequiresReview() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 0)
        json = try core.startAttempt(json, grade: "5.8", now: 1000)
        json = try core.nextPitch(json, grade: "5.9", now: 5000)
        json = try core.finishAttempt(json, style: "Flash", now: 8000)
        json = try core.review(json, index: 0, style: "Onsight")
        let totals = try core.totals(json, now: 9000)
        XCTAssertEqual(totals.pitches, 2)
        XCTAssertEqual(totals.routes, 1)
        XCTAssertEqual(totals.climb, 7000)
        XCTAssertEqual(totals.rest, 2000)
        XCTAssertEqual(totals.sends, 2)
    }

    @MainActor
    func testSharedDisplayAndHeartRateContinuity() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 1000)
        let profile = #"{"pages":[["hr","phaseTime"]],"zoneStarts":[90,110,130,150,170],"alerts":{"highHr":160}}"#
        json = try core.configureMetrics(json, profile: profile)
        json = try core.sample(json, now: 2000, grade: "5.9", heartRate: 175, hrSource: "strap")
        json = try core.sample(json, now: 4000, grade: "5.9", altitude: 3)
        json = try core.sample(json, now: 7000, grade: "5.9", heartRate: 175, hrSource: "strap")
        XCTAssertTrue(json.contains("High HR"))
        XCTAssertTrue(json.contains("traceHrSources"))
        XCTAssertEqual(try core.metrics(json, now: 7000, grade: "5.9").first, "HR now: 175 bpm")
        json = try core.pause(json, now: 7100)
        json = try core.resume(json, now: 9000)
        json = try core.sample(json, now: 9500, grade: "5.9", heartRate: 175)
        XCTAssertEqual(try core.zoneSummary(json).times?.reduce(0, +), 5000)
    }

    @MainActor
    func testManualStartUsesFreshPointAndRecentAltitudeBaseline() async throws {
        let core = try CruxCore()
        var json = try core.start(mode: "Outdoor", now: 0)
        json = try core.sample(json, now: 1000, grade: "5.8", altitude: 123.5)
        json = try core.startAttempt(json, grade: "5.8", now: 6000,
                                     point: ["lat": 37.7, "lon": -122.4])
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let current = try XCTUnwrap(record["current"] as? [String: Any])
        XCTAssertEqual(current["point"] as? [String: Double], ["lat": 37.7, "lon": -122.4])
        XCTAssertEqual(current["startAltitude"] as? Double, 123.5)

        var stale = try core.start(mode: "Outdoor", now: 0)
        stale = try core.sample(stale, now: 1000, grade: "5.8", altitude: 123.5)
        stale = try core.startAttempt(stale, grade: "5.8", now: 6001)
        let staleRecord = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(stale.utf8)) as? [String: Any])
        let staleCurrent = try XCTUnwrap(staleRecord["current"] as? [String: Any])
        XCTAssertNil(staleCurrent["startAltitude"])
    }
}
