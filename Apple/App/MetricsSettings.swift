import SwiftUI

struct MetricsSettings: View {
    @AppStorage("customZones") private var customZones = false
    @AppStorage("metric_zone1") private var zone1 = 90
    @AppStorage("metric_zone2") private var zone2 = 110
    @AppStorage("metric_zone3") private var zone3 = 130
    @AppStorage("metric_zone4") private var zone4 = 150
    @AppStorage("metric_zone5") private var zone5 = 170
    @AppStorage("metric_low_hr") private var lowHR = 0
    @AppStorage("metric_high_hr") private var highHR = 0

    static func profile(defaults: UserDefaults = .standard) throws -> String {
        #if os(iOS)
        let pages = [["ascent"]]
        #else
        let pages = [["ascent", "hr", "phaseTime"]]
        #endif
        let lowHR = defaults.integer(forKey: "metric_low_hr")
        let highHR = defaults.integer(forKey: "metric_high_hr")
        let conflictingHR = conflictingHRLimits(lowHR, highHR)
        let alerts: [String: Int] = ["timeMinutes": defaults.integer(forKey: "metric_time"),
            "distanceM": defaults.integer(forKey: "metric_distance"), "ascentM": defaults.integer(forKey: "metric_ascent_alert"),
            "lowHr": conflictingHR || !validHRLimit(lowHR) ? 0 : lowHR,
            "highHr": conflictingHR || !validHRLimit(highHR) ? 0 : highHR]
        let starts = zoneStarts(defaults)
        var value: [String: Any] = ["pages": pages, "alerts": alerts]
        if defaults.bool(forKey: "customZones") && validZoneStarts(starts) { value["zoneStarts"] = starts }
        let data = try JSONSerialization.data(withJSONObject: value)
        return String(decoding: data, as: UTF8.self)
    }

    private static func normalizedZoneStarts(_ values: [Int]) -> [Int] {
        values.enumerated().map { index, saved in saved == 0 ? 90 + index * 20 : saved }
    }

    private static func zoneStarts(_ defaults: UserDefaults) -> [Int] {
        normalizedZoneStarts((1...5).map { defaults.integer(forKey: "metric_zone\($0)") })
    }

    private static func validZoneStarts(_ starts: [Int]) -> Bool {
        starts.count == 5 && starts.allSatisfy { (30...240).contains($0) } && zip(starts, starts.dropFirst()).allSatisfy(<)
    }

    private static func validHRLimit(_ value: Int) -> Bool { (30...240).contains(value) }

    private static func conflictingHRLimits(_ low: Int, _ high: Int) -> Bool {
        validHRLimit(low) && validHRLimit(high) && low >= high
    }

    var body: some View {
        Form {
            Section("Alerts · 0 disables") {
                Threshold("Minutes", "metric_time", 0...1440, step: 5)
                Threshold("Distance (m)", "metric_distance", 0...100000, step: 100)
                Threshold("Ascent (m)", "metric_ascent_alert", 0...100000, step: 50)
                Threshold("Low HR", "metric_low_hr", 0...240, minimum: 30)
                Threshold("High HR", "metric_high_hr", 0...240, minimum: 30)
            }
            Section("Heart rate zones") {
                Toggle("Custom zones", isOn: $customZones)
                if customZones {
                    if !Self.validZoneStarts(Self.normalizedZoneStarts([zone1, zone2, zone3, zone4, zone5])) {
                        Text("Zone starts must be between 30 and 240 bpm and increase at every zone. Recording will use default zones until corrected.")
                            .font(.footnote).foregroundStyle(.orange)
                    } else {
                        Text("Set each lower limit above the previous one.")
                    }
                    ForEach(1...5, id: \.self) { index in
                        Threshold("Zone \(index) bpm", "metric_zone\(index)", 30...240, initial: 90 + (index - 1) * 20)
                    }
                }
            }
            if Self.conflictingHRLimits(lowHR, highHR) {
                Section {
                    Text("Low HR must be below High HR. Both alerts are off for recording until corrected.")
                        .font(.footnote).foregroundStyle(.orange)
                }
            }
        }
        .navigationTitle("Alerts and zones")
    }
}

private struct Threshold: View {
    let title: String
    let range: ClosedRange<Int>
    let step, minimum: Int
    @AppStorage private var value: Int

    init(_ title: String, _ key: String, _ range: ClosedRange<Int>, step: Int = 1, minimum: Int = 0, initial: Int = 0) {
        self.title = title
        self.range = range
        self.step = step
        self.minimum = minimum
        _value = AppStorage(wrappedValue: initial, key)
    }
    var body: some View {
        let binding = Binding(get: { value }, set: { next in
            value = next < minimum ? (next > value ? minimum : 0) : next
        })
        #if os(watchOS)
        WatchStepper(title: title, value: binding, range: range, step: step)
        #else
        Stepper("\(title) · \(value)", value: binding, in: range, step: step)
        #endif
    }
}

#if os(watchOS)
struct WatchStepper: View {
    let title: String
    @Binding var value: Int
    let range: ClosedRange<Int>
    var step: Int = 1

    var body: some View {
        VStack(alignment: .center, spacing: 4) {
            Text(title)
                .font(.caption)
                .multilineTextAlignment(.center)
                .accessibilityHidden(true)
            Stepper(value: $value, in: range, step: step) {
                Text(String(value))
                    .font(.body.monospacedDigit())
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            .accessibilityLabel(title)
            .accessibilityValue(String(value))
        }
    }
}
#endif
