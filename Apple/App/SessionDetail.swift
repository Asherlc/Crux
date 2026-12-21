import SwiftUI
import MapKit

struct SessionDetail: View {
    let entry: Entry
    let book: Logbook
    @State private var editingIndex: Int?
    @State private var notes = ""
    @State private var memo = AudioMemo()
    @State private var memoPin = 0
    @State private var confirmMemoDelete = false

    var body: some View {
        let shown = book.history.first(where: { $0.id == entry.id }) ?? entry
        List {
            if let trail = entry.session.gps?.trail, !trail.isEmpty {
                Section("Recorded trail") {
                    Map {
                        if trail.count > 1 {
                            MapPolyline(coordinates: trail.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }).stroke(.green, lineWidth: 4)
                        }
                        ForEach(Array((entry.session.gps?.pins ?? []).enumerated()), id: \.offset) { item in
                            Marker("Pin", coordinate: CLLocationCoordinate2D(latitude: item.element.lat, longitude: item.element.lon)).tint(.orange)
                        }
                    }
                    .frame(height: 240)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            Section(shown.date.formatted(date: .abbreviated, time: .shortened)) {
                if shown.session.mode == "Outdoor" {
                    LabeledContent("Routes", value: "\(shown.totals.routes)")
                    LabeledContent("Pitches", value: "\(shown.totals.pitches)")
                }
                if shown.session.mode != "Hangboard" {
                    LabeledContent("Sends", value: "\(shown.totals.sends) / \(shown.session.attempts.count)")
                    LabeledContent("Climbing", value: duration(shown.totals.climb))
                    LabeledContent("Rest", value: duration(shown.totals.rest))
                }
                if let average = shown.totals.heartRateAvg {
                    LabeledContent("Avg HR", value: "\(Int(average.rounded())) bpm")
                }
                if shown.totals.ascentM > 0 {
                    LabeledContent("Ascent", value: shown.totals.ascentM.formatted(.number.precision(.fractionLength(1))) + " m")
                }
                if shown.totals.falls > 0 {
                    LabeledContent("Est. falls", value: String(shown.totals.falls))
                }
                if let best = shown.totals.hardest[shown.session.system ?? ""] {
                    LabeledContent("Best", value: best)
                }
                if let zones = try? book.core.zoneSummary(shown.json), let times = zones.times {
                    ForEach(times.indices, id: \.self) { index in
                        LabeledContent("HR zone \(index + 1)", value: duration(Int64(times[index])))
                    }
                    if let load = zones.load { LabeledContent("Zone load", value: load.formatted(.number.precision(.fractionLength(1)))) }
                }
                if let recovery = book.recoveries[shown.id] {
                    RecoveryReadout(recovery: recovery)
                }
                LabeledContent("Effort", value: shown.effort.map { "RPE \(Int($0))" } ?? "Not set")
                Toggle("Exclude from load", isOn: Binding(get: { shown.trainingExcluded }, set: { value in
                    book.setExcluded(shown, value)
                }))
                TextField("Session notes", text: $notes)
                    .lineLimit(2...5)
                Button("Save notes") { book.editNotes(shown, notes) }
            }
            Section("Audio memo") {
                if (shown.session.gps?.pins?.count ?? 0) > 0 {
                    Picker("Memo location", selection: $memoPin) {
                        Text("Session").tag(0)
                        ForEach(1...(shown.session.gps?.pins?.count ?? 0), id: \.self) { Text("Pin \($0)").tag($0) }
                    }
                    .disabled(memo.recording || memo.playing)
                    .onChange(of: memoPin) { memo.stop(); memo.refresh(session: shown.id, pin: memoPin) }
                }
                if memo.recording || memo.playing {
                    Button("Stop", systemImage: "stop.fill") { memo.stop() }
                } else if memo.hasMemo {
                    Button("Play memo", systemImage: "play.fill") { memo.play(session: shown.id, pin: memoPin) }
                    Button("Delete memo", systemImage: "trash", role: .destructive) { confirmMemoDelete = true }
                    #if os(iOS)
                    if let url = try? memo.shareURL(session: shown.id, pin: memoPin) {
                        ShareLink(item: url) { Label("Export memo", systemImage: "square.and.arrow.up") }
                    }
                    #else
                    if let url = try? memo.shareURL(session: shown.id, pin: memoPin) {
                        Button("Send memo to iPhone", systemImage: "iphone.and.arrow.right") {
                            book.companion.sendMemo(url, session: shown.id, pin: memoPin)
                        }
                    }
                    #endif
                } else {
                    Button("Record memo (max 20 seconds)", systemImage: "mic.fill") {
                        memo.record(session: shown.id, pin: memoPin)
                    }
                }
                if let error = memo.error { Text(error).font(.caption).foregroundStyle(.secondary) }
            }
            if shown.session.mode == "Hangboard", let progress = try? book.trainingProgress(shown) {
                LabeledContent("Holds", value: "\(progress.done ?? 0) / \(progress.goal ?? 0)")
                LabeledContent("Hanging", value: duration(progress.hangMs ?? 0))
            } else {
                Section("Climbs") {
                    ForEach(shown.session.attempts.indices, id: \.self) { index in
                        let climb = shown.session.attempts[index]
                        if let route = climb.routeName, !route.isEmpty { Text(route).bold() }
                        if let beta = climb.beta { Text(beta).font(.caption) }
                        HStack {
                            Text(climb.grade ?? "Ungraded").bold().foregroundStyle(lime)
                            Text(climb.style)
                            Spacer()
                            Text(duration(climb.duration)).monospacedDigit().foregroundStyle(.secondary)
                        }
                        .font(.callout)
                        if let guide = climb.guidePitches {
                            Text(guide.map(\.grade).joined(separator: " · ")).font(.caption)
                        }
                        if let events = try? book.core.falls(shown.json, index: index) {
                            ForEach(events, id: \.at) { event in
                                Text("Recorded fall · \(event.metres.formatted(.number.precision(.fractionLength(1)))) m")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        #if os(iOS)
                        if let tick = ClimbTick(shown, index: index) {
                            NavigationLink("Log tick") { TickReview(tick: tick, sync: book.ticks) }
                        }
                        #endif
                        Button("Edit climb \(index + 1)") { editingIndex = index }
                            .font(.caption)
                    }
                }
            }
            if !shown.excluded.isEmpty {
                Section("Excluded climbs") {
                    ForEach(shown.excluded) { climb in
                        HStack {
                            Text("\(climb.grade ?? "Ungraded") · \(climb.style)")
                            Spacer()
                            Button("Restore") { book.restore(shown, key: climb.key) }
                        }
                    }
                }
            }
            Section {
                Button("Sync session") { book.resend(entry) }
                if let status = book.companion.status { Text(status).font(.caption) }
            }
        }
        .navigationTitle(shown.title)
        .sheet(item: Binding(get: { editingIndex.map(EditIndex.init) }, set: { editingIndex = $0?.value })) { selected in
            ClimbEditor(entry: shown, index: selected.value, book: book)
        }
        .onAppear { notes = shown.notes; memo.refresh(session: shown.id, pin: memoPin) }
        .onDisappear { memo.stop() }
        .confirmationDialog("Delete this audio memo?", isPresented: $confirmMemoDelete, titleVisibility: .visible) {
            Button("Delete memo", role: .destructive) { memo.delete(session: shown.id, pin: memoPin) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func duration(_ ms: Int64) -> String {
        Duration.milliseconds(ms).formatted(.time(pattern: .minuteSecond))
    }
}

private struct EditIndex: Identifiable { let value: Int; var id: Int { value }; init(_ value: Int) { self.value = value } }

private struct ClimbEditor: View {
    let entry: Entry
    let index: Int
    let book: Logbook
    @Environment(\.dismiss) private var dismiss
    @State private var grade = ""
    @State private var style = "Attempt"
    @State private var route = ""
    @State private var beta = ""
    @State private var falls = 0
    @State private var pitches = 1
    @State private var effort: Double?
    @State private var height: Double?
    @State private var longest: Double?
    @State private var excluded = false
    @State private var saveError: String?

    var body: some View {
        NavigationStack {
            Form {
                TextField("Grade", text: $grade)
                Picker("Style", selection: $style) { ForEach(["Onsight", "Flash", "Redpoint", "Repeat", "Attempt"], id: \.self) { Text($0) } }
                TextField("Route name", text: $route)
                Stepper("Falls: \(falls)", value: $falls, in: 0...99)
                if entry.session.mode == "Outdoor" { Stepper("Pitches: \(pitches)", value: $pitches, in: 1...64) }
                Toggle("Exclude climb from totals", isOn: $excluded)
                TextField("Ascent (m)", value: $height, format: .number)
                TextField("Longest fall (m)", value: $longest, format: .number)
                TextField("Effort (0–10)", value: $effort, format: .number)
                TextField("Climb notes", text: $beta).lineLimit(2...5)
                if let saveError { Text(saveError).font(.footnote).foregroundStyle(.red) }
            }
            .navigationTitle("Edit climb")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if book.edit(entry, index: index, grade: grade, style: style, route: route, beta: beta,
                                     falls: falls, pitches: pitches, effort: effort, climbExcluded: excluded,
                                     ascent: height, longestFall: longest) {
                            dismiss()
                        } else {
                            saveError = book.error ?? "Couldn’t save this climb."
                        }
                    }
                }
            }
            .onAppear {
                let climb = entry.session.attempts[index]
                grade = climb.grade ?? ""; style = climb.style; route = climb.routeName ?? ""
                beta = climb.beta ?? ""; falls = climb.falls ?? 0; pitches = climb.pitchCount ?? 1
                excluded = false
                effort = entry.effort
                height = climb.ascentM
                longest = climb.maxFallM
            }
        }
    }
}
