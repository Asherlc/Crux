import SwiftUI
import CruxCore

struct MetricsSettings: View {
    @AppStorage("customZones") private var customZones = false
    let fields: [MetricField]

    static func enabled(_ key: String) -> Bool {
        UserDefaults.standard.object(forKey: "metric_\(key)") as? Bool ?? ["hr", "ascent", "phaseTime"].contains(key)
    }

    static func profile(_ core: CruxCore) throws -> String {
        let selected = try core.metricFields().map(\.id).filter(enabled)
        let pages = stride(from: 0, to: selected.count, by: 6).map { Array(selected.dropFirst($0).prefix(6)) }
        let alerts: [String: Int] = ["timeMinutes": UserDefaults.standard.integer(forKey: "metric_time"),
            "distanceM": UserDefaults.standard.integer(forKey: "metric_distance"), "ascentM": UserDefaults.standard.integer(forKey: "metric_ascent_alert"),
            "lowHr": UserDefaults.standard.integer(forKey: "metric_low_hr"), "highHr": UserDefaults.standard.integer(forKey: "metric_high_hr")]
        let starts = (1...5).map { UserDefaults.standard.integer(forKey: "metric_zone\($0)") == 0 ? 90 + ($0 - 1) * 20 : UserDefaults.standard.integer(forKey: "metric_zone\($0)") }
        var value: [String: Any] = ["pages": pages, "alerts": alerts]
        if UserDefaults.standard.bool(forKey: "customZones") { value["zoneStarts"] = starts }
        let data = try JSONSerialization.data(withJSONObject: value)
        return String(decoding: data, as: UTF8.self)
    }
    var body: some View {
        Form {
            Section("Live fields") {
                ForEach(fields) { field in
                    MetricToggle(field: field, fields: fields)
                }
            }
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
                    Text("Set each lower limit above the previous one.")
                    ForEach(1...5, id: \.self) { index in
                        Threshold("Zone \(index) bpm", "metric_zone\(index)", 30...240, initial: 90 + (index - 1) * 20)
                    }
                }
            }
        }
        .navigationTitle("Metrics")
    }
}

private struct MetricToggle: View {
    let field: MetricField
    let fields: [MetricField]
    @State private var showLimit = false
    @AppStorage private var enabled: Bool
    init(field: MetricField, fields: [MetricField]) {
        self.fields = fields
        self.field = field
        _enabled = AppStorage(wrappedValue: MetricsSettings.enabled(field.id), "metric_\(field.id)")
    }
    var body: some View {
        Toggle(field.label, isOn: Binding(get: { enabled }, set: { value in
            if value && fields.filter({ MetricsSettings.enabled($0.id) }).count >= 36 { showLimit = true }
            else { enabled = value }
        }))
        .alert("Select up to 36 fields", isPresented: $showLimit) { Button("OK") {} }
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
        Stepper("\(title) · \(value)", value: Binding(get: { value }, set: { next in
            value = next < minimum ? (next > value ? minimum : 0) : next
        }), in: range, step: step)
    }
}
