import CruxCore
import XCTest
#if os(watchOS)
@testable import CruxWatch
#else
@testable import Crux
#endif

final class MetricsSettingsTests: XCTestCase {
    private func defaults() throws -> UserDefaults {
        let name = "MetricsSettingsTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defaults.removePersistentDomain(forName: name)
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        return defaults
    }

    @MainActor
    private func generatedProfile(_ defaults: UserDefaults) throws -> [String: Any] {
        let json = try MetricsSettings.profile(defaults: defaults)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    }

    @MainActor
    func testValidBoundaryZonesAndZeroOffAlertsPassCruxCoreValidation() async throws {
        let settings = try defaults()
        settings.set(true, forKey: "customZones")
        [30, 31, 32, 33, 240].enumerated().forEach { settings.set($0.element, forKey: "metric_zone\($0.offset + 1)") }
        settings.set(0, forKey: "metric_low_hr")
        settings.set(0, forKey: "metric_high_hr")
        let core = try CruxCore()
        let profile = try generatedProfile(settings)
        XCTAssertEqual(profile["zoneStarts"] as? [Int], [30, 31, 32, 33, 240])
        let alerts = try XCTUnwrap(profile["alerts"] as? [String: Int])
        XCTAssertEqual(alerts["lowHr"], 0)
        XCTAssertEqual(alerts["highHr"], 0)
        let session = try core.start(mode: "Boulder", now: 1_700_000_000_000)
        XCTAssertNoThrow(try core.configureMetrics(session, profile: String(decoding: JSONSerialization.data(withJSONObject: profile), as: UTF8.self)))
    }

    @MainActor
    func testInvalidSavedZonesAreOmittedAndConflictingAlertsDisabled() async throws {
        for zones in [[90, 110, 110, 150, 170], [29, 110, 130, 150, 170], [90, 110, 130, 150, 241]] {
            let settings = try defaults()
            settings.set(true, forKey: "customZones")
            zones.enumerated().forEach { settings.set($0.element, forKey: "metric_zone\($0.offset + 1)") }
            settings.set(160, forKey: "metric_low_hr")
            settings.set(160, forKey: "metric_high_hr")
            settings.set(25, forKey: "metric_time")
            let core = try CruxCore()
            let profile = try generatedProfile(settings)
            XCTAssertNil(profile["zoneStarts"])
            let alerts = try XCTUnwrap(profile["alerts"] as? [String: Int])
            XCTAssertEqual(alerts["lowHr"], 0)
            XCTAssertEqual(alerts["highHr"], 0)
            XCTAssertEqual(alerts["timeMinutes"], 25)
            let session = try core.start(mode: "Boulder", now: 1_700_000_000_000)
            XCTAssertNoThrow(try core.configureMetrics(session, profile: String(decoding: JSONSerialization.data(withJSONObject: profile), as: UTF8.self)))
        }
    }

    @MainActor
    func testZeroZoneSettingsUseValidDefaultsAndSingleHRAlertRemainsEnabled() async throws {
        let settings = try defaults()
        settings.set(true, forKey: "customZones")
        settings.set(120, forKey: "metric_low_hr")
        settings.set(0, forKey: "metric_high_hr")
        let core = try CruxCore()
        settings.set(false, forKey: "metric_hr")
        let profile = try generatedProfile(settings)
        XCTAssertEqual(profile["zoneStarts"] as? [Int], [90, 110, 130, 150, 170])
        #if os(iOS)
        XCTAssertEqual(profile["pages"] as? [[String]], [["ascent"]])
        #else
        XCTAssertEqual(profile["pages"] as? [[String]], [["ascent", "hr", "phaseTime"]])
        #endif
        let alerts = try XCTUnwrap(profile["alerts"] as? [String: Int])
        XCTAssertEqual(alerts["lowHr"], 120)
        XCTAssertEqual(alerts["highHr"], 0)
        let session = try core.start(mode: "Boulder", now: 1_700_000_000_000)
        XCTAssertNoThrow(try core.configureMetrics(session, profile: String(decoding: JSONSerialization.data(withJSONObject: profile), as: UTF8.self)))
    }

    @MainActor
    func testOutOfRangeHRLimitsAreDisabledWithoutAConflictWarningCondition() async throws {
        let settings = try defaults()
        settings.set(29, forKey: "metric_low_hr")
        settings.set(241, forKey: "metric_high_hr")
        let profile = try generatedProfile(settings)
        let alerts = try XCTUnwrap(profile["alerts"] as? [String: Int])
        XCTAssertEqual(alerts["lowHr"], 0)
        XCTAssertEqual(alerts["highHr"], 0)
    }
}
