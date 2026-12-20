import SwiftUI

struct SessionDetail: View {
    let entry: Entry
    let book: Logbook

    var body: some View {
        List {
            Section(entry.date.formatted(date: .abbreviated, time: .shortened)) {
                LabeledContent("Sends", value: "\(entry.totals.sends) / \(entry.totals.routes)")
                LabeledContent("Climbing", value: duration(entry.totals.climb))
                LabeledContent("Rest", value: duration(entry.totals.rest))
                if let average = entry.totals.heartRateAvg {
                    LabeledContent("Avg HR", value: "\(Int(average.rounded())) bpm")
                }
                if entry.totals.ascentM > 0 {
                    LabeledContent("Ascent", value: entry.totals.ascentM.formatted(.number.precision(.fractionLength(1))) + " m")
                }
                if entry.totals.falls > 0 {
                    LabeledContent("Est. falls", value: String(entry.totals.falls))
                }
                if let best = entry.totals.hardest[entry.session.system] {
                    LabeledContent("Best", value: best)
                }
            }
            Section("Climbs") {
                ForEach(entry.session.attempts.indices, id: \.self) { index in
                    let climb = entry.session.attempts[index]
                    HStack {
                        Text(climb.grade).bold().foregroundStyle(lime)
                        Text(climb.style)
                        Spacer()
                        Text(duration(climb.duration)).monospacedDigit().foregroundStyle(.secondary)
                    }
                    .font(.callout)
                }
            }
            Section {
                Button("Sync session") { book.resend(entry) }
                if let status = book.companion.status { Text(status).font(.caption) }
            }
        }
        .navigationTitle(entry.title)
    }

    private func duration(_ ms: Int64) -> String {
        Duration.milliseconds(ms).formatted(.time(pattern: .minuteSecond))
    }
}
