import SwiftUI

struct SessionDetail: View {
    let entry: Entry

    var body: some View {
        List {
            Section(entry.date.formatted(date: .abbreviated, time: .shortened)) {
                LabeledContent("Sends", value: "\(entry.totals.sends) / \(entry.totals.routes)")
                LabeledContent("Climbing", value: duration(entry.totals.climb))
                LabeledContent("Rest", value: duration(entry.totals.rest))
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
        }
        .navigationTitle(entry.title)
    }

    private func duration(_ ms: Int64) -> String {
        Duration.milliseconds(ms).formatted(.time(pattern: .minuteSecond))
    }
}
