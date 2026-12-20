import SwiftUI
import Charts

struct Insights: View {
    let book: Logbook
    @State private var unit = "week"
    @State private var mode = "all"
    @State private var periods: [Period] = []
    @State private var problem: String?
    private var hasHangboardHistory: Bool { book.history.contains { $0.session.mode == "Hangboard" } }

    var body: some View {
        List {
            Picker("Period", selection: $unit) {
                ForEach(["week", "month", "year"], id: \.self) { Text($0.capitalized) }
            }
            Picker("Activity", selection: $mode) {
                ForEach(["all", "Indoor", "Boulder", "Outdoor"] + (hasHangboardHistory ? ["Hangboard"] : []), id: \.self) { Text($0.capitalized) }
            }
            if let problem { Text(problem) }
            Section(mode == "Hangboard" ? "Holds" : "Sends") {
                Chart(periods) { period in
                    BarMark(x: .value("From", period.from),
                            y: .value("Count", mode == "Hangboard" ? period.holds : period.sends))
                        .foregroundStyle(lime)
                }
                .chartXAxis(.hidden)
                .frame(height: 120)
                Text("Oldest to newest · excludes activities marked out of training").font(.caption)
            }
            ForEach(periods.reversed()) { period in
                NavigationLink {
                    List {
                        LabeledContent("Sessions", value: "\(period.sessions)")
                        LabeledContent("Sends", value: "\(period.sends) / \(period.attempts)")
                        LabeledContent("Climbing", value: Duration.milliseconds(period.climbMs).formatted())
                        if hasHangboardHistory {
                            LabeledContent("Holds", value: "\(period.holds)")
                            LabeledContent("Hanging", value: Duration.milliseconds(period.hangMs).formatted())
                        }
                        if let load = period.zoneLoad { LabeledContent("Zone load", value: load.formatted()) }
                        ForEach(period.grades.indices, id: \.self) { index in
                            let row = period.grades[index]
                            Section("\(row.system) · \(row.grade)") {
                                LabeledContent("Sends", value: "\(row.sends) / \(row.attempts)")
                                ForEach(row.styles.keys.sorted(), id: \.self) { style in
                                    LabeledContent(style, value: "\(row.styles[style] ?? 0)")
                                }
                            }
                        }
                    }.navigationTitle(period.from)
                } label: {
                    VStack(alignment: .leading) {
                        Text("\(period.from) – \(period.to)").font(.caption)
                        Text(mode == "Hangboard" ? "\(period.holds) holds" : "\(period.sends) of \(period.attempts) sent")
                    }
                }
            }
        }
        .navigationTitle("Trends")
        .onAppear { if mode == "Hangboard" && !hasHangboardHistory { mode = "all" } }
        .task(id: unit + mode) {
            do { periods = try book.trends(unit: unit, mode: mode); problem = nil }
            catch { problem = error.localizedDescription; periods = [] }
        }
    }
}

#if os(iOS)
import UniformTypeIdentifiers

struct DataExchange: View {
    let book: Logbook
    @State private var importing = false
    @State private var selected = Set<Int64>()
    @State private var export: URL?
    @State private var message: String?

    var body: some View {
        Form {
            NavigationLink("FIT sync") { FITSettings(transfer: book.fitTransfer) }
            Section("Import") {
                Button("Import activities JSON") { importing = true }
                Text("Use the FIT or TCX import JSON from Crux. Existing activities in the same second are skipped. Imports stay local.")
                    .font(.footnote)
            }
            if let message { Text(message) }
            Section("Bulk export") {
                Text("Choose up to 100 sessions. Export includes saved locations and climb corrections.").font(.footnote)
                Button("Prepare Crux JSON") {
                    do { export = try book.exportURL(selected); message = nil }
                    catch { message = error.localizedDescription }
                }.disabled(selected.isEmpty)
                if let export { ShareLink("Share selected sessions", item: export) }
                ForEach(book.history) { entry in
                    Toggle("\(entry.title) · \(entry.date.formatted())", isOn: Binding(
                        get: { selected.contains(entry.id) },
                        set: { add in
                            export = nil
                            if add { selected.insert(entry.id) } else { selected.remove(entry.id) }
                        }))
                }
            }
        }
        .navigationTitle("Data and sharing")
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            do {
                let url = try result.get()
                let secured = url.startAccessingSecurityScopedResource()
                defer { if secured { url.stopAccessingSecurityScopedResource() } }
                let count = try book.importActivities(String(contentsOf: url, encoding: .utf8))
                message = "Imported \(count) activities."
            } catch { message = error.localizedDescription }
        }
    }
}
#endif
