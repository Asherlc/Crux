import SwiftUI
import CruxCore
import MapKit
import CoreBluetooth

import UniformTypeIdentifiers

let lime = Color(red: 0.77, green: 0.98, blue: 0.27)
private let slate = Color(red: 0.14, green: 0.20, blue: 0.25)

@main
struct CruxApp: App {
    private let logbook: Result<Logbook, Error>
    @Environment(\.scenePhase) private var scenePhase

    init() {
        logbook = Result { try Logbook() }
        if case .success(let book) = logbook { book.connect() }
    }

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                switch logbook {
                case .success(let book):
                    Recorder(book: book)
                        .disabled(book.starting || book.workout.busy)
                        .onAppear { book.setForeground(scenePhase == .active) }
                        .onChange(of: scenePhase) {
                            book.setForeground(scenePhase == .active)
                            if scenePhase != .active { book.checkpoint() }
                        }
                case .failure(let error):
                    Text(error.localizedDescription).padding()
                }
            }
            .tint(lime)
            .preferredColorScheme(.dark)
        }
        #if os(watchOS)
        .backgroundTask(.watchConnectivity) {
            await Companion.finishDelivery()
        }
        #endif
    }
}

struct Recorder: View {
    @Bindable var book: Logbook
    @State private var confirming = false
    @AppStorage("lockClimbing") private var autoLock = false
    @State private var locked = false
    @AppStorage("automaticClimbs") private var automatic = true
    @AppStorage("healthWorkouts") private var health = false
    @AppStorage("lowMoves") private var lowMoves = false
    @AppStorage("leadFalls") private var leadFalls = false
    @AppStorage("pitchAutoFinish") private var pitchAutoFinish = false
    @AppStorage("autoPitchStart") private var autoPitchStart = true

    private var sessionSettings: String {
        "{\"lowMoves\":\(lowMoves),\"leadFalls\":\(leadFalls),\"pitchAutoFinish\":\(pitchAutoFinish),\"autoPitchStart\":\(autoPitchStart)}"
    }
    @State private var importingArea = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                if book.starting || book.workout.busy { ProgressView() }
                if let entry = book.active {
                    session(entry)
                } else {
                    home
                }
            }
            .buttonStyle(.plain)
            #if os(iOS)
            .padding(20)
            #endif
        }
        .id(book.active?.session.phase)
        .background(Color(red: 0.035, green: 0.05, blue: 0.063).ignoresSafeArea())
        .navigationTitle(book.active?.title ?? "Crux")
        .onChange(of: book.active?.session.phase, initial: true) {
            locked = autoLock && book.active?.session.phase == "climb"
        }
        .sensoryFeedback(.warning, trigger: book.metricAlert) { _, new in new != nil }
        .onChange(of: lowMoves) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: leadFalls) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: pitchAutoFinish) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: autoPitchStart) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: autoPitchStart, lowMoves: lowMoves) }
        #if os(watchOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .alert("Crux", isPresented: Binding(get: { book.error != nil }, set: { if !$0 { book.error = nil } })) {
            Button("OK") { book.error = nil }
        } message: {
            Text(book.error ?? "")
        }
    }

    @ViewBuilder private var home: some View {
        if let live = book.companion.remote {
            TimelineView(.periodic(from: .now, by: 5)) { context in
                RemoteLivePanel(live: live, now: context.date)
            }
        }
        #if os(iOS)
        Image(systemName: "mountain.2.fill")
            .resizable().scaledToFit().frame(height: 72)
            .foregroundStyle(lime)
            .padding(.vertical, 20)
        Text("Start a session").font(.title2.bold())
        #endif
        action("Bouldering", "figure.climbing", primary: true) {
            Task { await book.start("Boulder", automatic: automatic, health: health, settings: sessionSettings) }
        }
        action("Climbing", "mountain.2.fill") {
            Task { await book.start("Outdoor", automatic: false, health: health, settings: sessionSettings) }
        }
        NavigationLink { settings } label: { Label("Settings", systemImage: "gearshape") }
        Text("Logbook").font(.headline).padding(.top, 12)
        NavigationLink { Insights(book: book) } label: { Label("Trends and grades", systemImage: "chart.bar") }
        #if os(iOS)
        NavigationLink { DataExchange(book: book) } label: { Label("Import, export and FIT sync", systemImage: "arrow.up.arrow.down") }
        #endif
        if let status = book.companion.status { Text(status).font(.caption).foregroundStyle(.secondary) }
        if book.history.isEmpty {
            Text("Finished sessions will appear here.").font(.footnote).foregroundStyle(.secondary)
        }
        ForEach(book.history) { entry in
            NavigationLink {
                SessionDetail(entry: entry, book: book)
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(entry.title).bold()
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption)
                    }
                    Text(entry.date, format: .dateTime.month().day().hour().minute())
                        .font(.caption).foregroundStyle(.secondary)
                    if entry.session.mode == "Hangboard" {
                        Text(Duration.milliseconds(entry.totals.totalDuration).formatted())
                    } else {
                        Text("\(entry.totals.sends) of \(entry.session.attempts.count) sent")
                            .font(.subheadline).foregroundStyle(lime)
                    }
                }
                .padding(12)
                .background(slate, in: RoundedRectangle(cornerRadius: 16))
            }
        }
    }

    private var settings: some View {
        Form {
            Toggle("Auto detect bouldering", isOn: $automatic)
            Toggle("Lock while climbing", isOn: $autoLock)
            Toggle("Apple Health", isOn: $health)
            NavigationLink("Heart rate strap") { StrapSettings(book: book) }
            Toggle("Strap only", isOn: $book.strapOnly)
            if let pulse = book.pulse { Label("\(Int(pulse)) bpm · \(book.pulseSource)", systemImage: "heart.fill").foregroundStyle(.pink) }
            NavigationLink("Metrics") { MetricsSettings(fields: (try? book.core.metricFields()) ?? []) }
            #if os(iOS)
            NavigationLink("Climbing ticks") { TickSettings(sync: book.ticks) }
            NavigationLink("Download regional routes") { AreaDownloadView(book: book) }
            Button("Import area pack") { importingArea = true }
                .fileImporter(isPresented: $importingArea, allowedContentTypes: [.json]) { result in
                    do { try book.importArea(from: result.get()) }
                    catch { book.error = error.localizedDescription }
                }
            if !book.areaNames.isEmpty { Text("Saved areas: " + book.areaNames.joined(separator: ", ")).font(.footnote).foregroundStyle(.secondary) }
            #endif
            Text("Roped climbing detects pitch starts by default. Turn pitch auto-start off to start manually.")
                .font(.footnote).foregroundStyle(.secondary)
            Toggle("Lead fall estimates", isOn: $leadFalls)
            Toggle("Pitch auto-finish", isOn: $pitchAutoFinish)
            Toggle("Pitch auto-start", isOn: $autoPitchStart)
            Toggle("Boulder low moves", isOn: $lowMoves)
            if automatic {
                Text("Climb first. Choose a problem, grade and result when you rest. Review all climbs before saving.")
                    .font(.footnote).foregroundStyle(.secondary)
                #if os(watchOS)
                if !health {
                    Text("Enable Apple Health to record while your wrist is down.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                #endif
            }
        }
        .navigationTitle("Settings")
    }

    @ViewBuilder private func session(_ entry: Entry) -> some View {
        if entry.session.phase == "paused", let recovery = book.recoveries[entry.id] { RecoveryReadout(recovery: recovery) }
        if entry.session.mode == "Hangboard" { hangboard(entry) }
        else if locked {
            Label("Climbing · locked", systemImage: "lock.fill")
            Text(entry.session.current?.grade ?? "").font(.title.bold()).foregroundStyle(lime)
            Button("Unlock controls") { locked = false }.buttonStyle(.bordered)
        } else { standardSession(entry) }
    }

    @ViewBuilder private func hangboard(_ entry: Entry) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let progress = try? book.trainingProgress(entry)
            VStack(alignment: .leading, spacing: 10) {
                Text(entry.session.phase == "paused" ? "Paused" : progress?.stage ?? entry.session.phase.capitalized).font(.title2.bold()).foregroundStyle(lime)
                Text(progress?.target?.name ?? "Hangboard")
                    .sensoryFeedback(.impact, trigger: progress?.stage)
                Text("Round \(progress?.round ?? 1) · Step \(progress?.step ?? 1) · Rep \(progress?.rep ?? 1)")
                Text(Duration.milliseconds(progress?.remainingMs ?? 0).formatted(.time(pattern: .minuteSecond)))
                    .font(.largeTitle.bold()).monospacedDigit()
                Text("\(progress?.done ?? 0) / \(progress?.goal ?? 0) holds · \(Duration.milliseconds(progress?.hangMs ?? 0).formatted(.time(pattern: .minuteSecond))) hanging")
                    .font(.footnote).foregroundStyle(.secondary)
                if entry.session.phase == "paused" {
                    action("Resume", "play.fill", primary: true) { book.save { try $0.resume(entry.json, now: $1) } }
                } else {
                    action("Pause", "pause.fill", primary: true) { book.save { try $0.pause(entry.json, now: $1) } }
                }
                action("Finish", "flag.checkered") { book.save { try $0.finish(entry.json, now: $1) } }
            }
        }
    }

    @ViewBuilder private func standardSession(_ entry: Entry) -> some View {
        let record = entry.session
        let paused = record.phase == "paused"
        let autoStart = record.mode == "Outdoor" ? record.autoPitchStart == true : record.auto == true
        let pending = record.attempts.indices.filter { record.attempts[$0].unreviewed == true }
        HStack {
            Text(paused ? "Paused" : record.current == nil ? (record.mode == "Outdoor" ? "Rest / belay" : "Rest") : "Climbing")
                .foregroundStyle(lime)
            Spacer()
            Text("\(entry.totals.sends)/\(record.attempts.count) sent")
        }
        .font(.subheadline.bold())
        Group {
            if paused {
                Text(Duration.milliseconds(entry.totals.totalDuration).formatted(.time(pattern: .minuteSecond)))
            } else {
                Text(timerInterval: entry.date.addingTimeInterval(Double(record.pausedMs) / 1000)...Date.distantFuture,
                     countsDown: false)
            }
        }
        #if os(watchOS)
        .font(.title2.bold())
        #else
        .font(.largeTitle.bold())
        #endif
        .monospacedDigit()
        .accessibilityLabel("Session time")

        if paused {
            action("Resume", "play.fill", primary: true) {
                book.save { try $0.resume(entry.json, now: $1) }
            }
        } else {
            if record.current == nil {
                if let last = record.attempts.last, last.unreviewed != true {
                    Text("\(last.routeName ?? "Last climb") · \(last.grade ?? "Ungraded") · \(last.style)")
                        .font(.footnote.bold()).foregroundStyle(lime)
                }
                if autoStart {
                    Label(book.altitudeUnavailable ? "Auto on · No altitude" : "Auto-detect on", systemImage: "waveform")
                        .font(.footnote.bold()).foregroundStyle(book.altitudeUnavailable ? Color.orange : lime)
                }
                ForEach(pending, id: \.self) { index in
                    NavigationLink {
                        DetectedReview(book: book, entry: entry, index: index)
                    } label: {
                        Label("Review climb \(index + 1)", systemImage: "checklist")
                            .font(.headline).frame(maxWidth: .infinity, minHeight: 44)
                            .foregroundStyle(Color.black).background(lime, in: Capsule())
                    }
                }
            }
            if let problem = record.selectedProblem {
                Text(problem.name + " · " + problem.grade).bold()
                if record.current == nil {
                    Button("Clear problem") { book.selectRoute(nil) }.buttonStyle(.bordered)
                }
            } else if let selected = record.selectedRoute {
                Text(selected.route.name).bold()
                Text(selected.route.pitches.enumerated().map { "P\($0.offset + 1) \($0.element.grade)" }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(lime)
                if let guide = try? book.core.guideRange(entry.json) {
                    Picker("Link from P\(guide.first) through", selection: Binding(get: { guide.last }, set: { through in
                        book.save { core, _ in try core.linkGuide(entry.json, through: through) }
                    })) {
                        ForEach(guide.first...guide.total, id: \.self) { pitch in
                            Text("P\(pitch)").tag(pitch)
                        }
                    }
                }
                if record.current == nil {
                    Button("Clear route") { book.selectRoute(nil) }.buttonStyle(.bordered)
                }
            } else if ["Boulder", "Outdoor"].contains(record.mode), record.current == nil {
                NavigationLink { RouteList(book: book) } label: {
                    Label(record.mode == "Boulder" ? "Choose problem" : "Choose route", systemImage: "map").foregroundStyle(lime)
                }
            }
            if let current = record.current {
                let start = Date(timeIntervalSince1970: Double(current.startedAt + current.pausedMs) / 1000)
                HStack {
                    Text(current.auto == true && record.mode == "Boulder" && record.selectedProblem == nil ? "Detected" : current.grade).bold()
                    Spacer()
                    Text(timerInterval: start...Date.distantFuture, countsDown: false)
                        .monospacedDigit().multilineTextAlignment(.trailing)
                }
                .font(.title2).foregroundStyle(lime)
                if record.mode == "Outdoor" {
                    action("Record pitch and continue", "forward.end") {
                        book.nextPitch(entry, grade: book.grade)
                    }
                }
                ForEach(book.styles, id: \.self) { style in
                    action(style, style == "Attempt" ? "arrow.uturn.backward" : "checkmark", primary: style == "Flash") {
                        book.save { try $0.finishAttempt(entry.json, style: style, now: $1) }
                    }
                }
            } else {
                if record.selectedRoute == nil && record.selectedProblem == nil && !(record.mode == "Boulder" && autoStart && !pending.isEmpty) {
                    if book.disciplines.count > 1 {
                        Picker("Discipline", selection: Binding(get: { record.discipline }, set: book.setDiscipline)) {
                            ForEach(book.disciplines, id: \.self) { discipline in
                                Text(discipline == "top-rope" ? "Top rope" : discipline.capitalized).tag(discipline)
                            }
                        }
                    }
                    Picker("Grade system", selection: Binding(get: { record.system ?? "" }, set: book.setSystem)) {
                        ForEach(book.systems, id: \.self) { Text($0).tag($0) }
                    }
                    #if os(watchOS)
                    .pickerStyle(.navigationLink)
                    #endif
                    Picker("Grade", selection: $book.grade) {
                        ForEach(book.grades, id: \.self) { Text($0).tag($0) }
                    }
                    #if os(iOS)
                    .pickerStyle(.menu)
                    #else
                    .pickerStyle(.navigationLink)
                    #endif
                }
                let label = record.selectedRoute?.routeIndex == nil ? (autoStart ? "Start manually" : "Climb") : "Next pitch"
                action("\(label) \(book.grade)", "figure.climbing", primary: pending.isEmpty && (!autoStart || book.altitudeUnavailable)) {
                    book.startAttempt(entry, grade: book.grade)
                }
                if record.mode == "Outdoor", record.selectedRoute == nil, !record.attempts.isEmpty,
                   !record.attempts.contains(where: { $0.unreviewed == true }) {
                    if let estimate = record.appleBelay, estimate.ready == true, record.autoPitchFinish == true {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            if (0...5000).contains(Int64(context.date.timeIntervalSince1970 * 1000) - estimate.at) {
                                Text("Belay estimate").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                    action("Next pitch · \(book.grade)", "arrow.turn.down.right", primary: true) {
                        book.nextPitch(entry, grade: book.grade)
                    }
                }
            }
            action("Pause", "pause.fill") {
                book.save { try $0.pause(entry.json, now: $1) }
            }
            if pending.isEmpty && record.current == nil {
                action("Finish", "flag.checkered") { confirming = true }
                    .confirmationDialog("Finish session?", isPresented: $confirming) {
                        Button("Save session") {
                            guard let latest = book.active, latest.session.phase == "rest",
                                  !latest.session.attempts.contains(where: { $0.unreviewed == true }) else { return }
                            book.save { try $0.finish(latest.json, now: $1) }
                        }
                    }
            }
        }
        if ["Outdoor", "Boulder"].contains(record.mode) {
            if record.mode == "Outdoor" {
                Picker("Course", selection: Binding(get: { book.guidanceAreaIndex ?? -1 }, set: { book.selectGuidanceArea($0 < 0 ? nil : $0) })) {
                    Text("No course").tag(-1)
                    ForEach(book.guidanceCourseIndices, id: \.self) { index in
                        Text(book.guidanceCourseName(at: index) ?? "Course \(index + 1)").tag(index)
                    }
                }
                if book.gpsEnabled {
                    TimelineView(.periodic(from: .now, by: 5)) { _ in
                        CourseGuidancePanel(guidance: book.courseGuidance,
                                            waiting: book.gpsEnabled && book.guidanceAreaIndex != nil)
                    }
                }
            }
            Toggle("Record GPS trail", isOn: $book.gpsEnabled)
            if book.gpsEnabled {
                if let status = book.locationStatus { Text(status).font(.caption) }
                if !paused {
                    Button { book.pinCurrentLocation() } label: { Label("Drop location pin", systemImage: "mappin.and.ellipse") }
                        .buttonStyle(.bordered)
                }
                Toggle("Share live location with companion", isOn: Binding(
                    get: { book.companion.locationSharing }, set: book.companion.setSharing))
            }
        }
        if book.workout.recording {
            Label(book.pulse.map { "\(Int($0)) bpm" } ?? "Apple Health", systemImage: "heart.fill")
                .foregroundStyle(.pink)
        }
        if let alert = book.metricAlert {
            Button { book.metricAlert = nil } label: { Label(alert, systemImage: "bell.badge.fill").foregroundStyle(.orange) }
        }
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            ForEach(Array(book.metrics(entry).enumerated()), id: \.offset) { _, row in
                Text(row).monospacedDigit()
            }
        }
        if let status = book.sensorStatus, !paused { Text(status).font(.footnote).foregroundStyle(.secondary) }
        if let progress = try? book.trainingProgress(entry) {
            Text("Workout · \(progress.done ?? 0)/\(progress.goal ?? 0)")
                .font(.footnote.bold()).foregroundStyle(lime)
            Text(progress.target?.grade ?? progress.target?.discipline ?? "Next exercise")
                .font(.footnote).foregroundStyle(.secondary)
            if record.phase == "rest" {
                HStack {
                    if (progress.done ?? 0) > 0 {
                        action("Back", "backward.fill") { book.save { try $0.trainingMove(entry.json, now: $1, action: "back").session } }
                    }
                    if progress.complete != true {
                        action("Next", "forward.fill") { book.save { try $0.trainingMove(entry.json, now: $1, action: "next").session } }
                    }
                    if progress.canUndo == true {
                        action("Undo", "arrow.uturn.backward") { book.save { try $0.trainingMove(entry.json, now: $1, action: "undo").session } }
                    }
                }
            }
        }
    }

    private func action(_ title: String, _ icon: String, primary: Bool = false,
                        perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            Label(title, systemImage: icon)
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 46)
                .foregroundStyle(primary ? Color.black : Color.white)
                .background(primary ? lime : slate, in: Capsule())
        }
    }
}

private struct RemoteLivePanel: View {
    let live: LiveStatus
    let now: Date

    private var locationIsFresh: Bool {
        live.trace != nil && now.timeIntervalSince(live.updated) < 120
    }
    private var trail: [CLLocationCoordinate2D] {
        guard locationIsFresh else { return [] }
        return (live.trace ?? []).compactMap { row in
            guard row.count == 2, (-180...180).contains(row[0]), (-90...90).contains(row[1]) else { return nil }
            return CLLocationCoordinate2D(latitude: row[1], longitude: row[0])
        }
    }
    private var pins: [CLLocationCoordinate2D] {
        guard locationIsFresh else { return [] }
        return (live.pins ?? []).compactMap { row in
            guard row.count == 2, (-180...180).contains(row[0]), (-90...90).contains(row[1]) else { return nil }
            return CLLocationCoordinate2D(latitude: row[1], longitude: row[0])
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                #if os(iOS)
                Label(live.title, systemImage: "applewatch")
                #else
                Label(live.title, systemImage: "iphone")
                #endif
                Spacer()
                Text(live.phase.capitalized).foregroundStyle(lime).bold()
            }
            HStack(spacing: 14) {
                Label("\(live.sends)/\(live.routes)", systemImage: "checkmark.circle")
                if let grade = live.grade { Text(grade).bold() }
                if let pulse = live.pulse { Label("\(Int(pulse)) bpm", systemImage: "heart.fill") }
            }.font(.subheadline)
            if live.phase == "paused" {
                Text(Duration.milliseconds(live.elapsed).formatted(.time(pattern: .minuteSecond))).monospacedDigit()
            } else {
                Text(live.updated.addingTimeInterval(-Double(live.elapsed) / 1000), style: .timer).monospacedDigit()
            }
            if live.trace != nil {
                if locationIsFresh && (!trail.isEmpty || !pins.isEmpty) {
                    Map {
                        if trail.count > 1 { MapPolyline(coordinates: trail).stroke(lime, lineWidth: 4) }
                        ForEach(Array(pins.enumerated()), id: \.offset) { index, point in
                            Annotation("Pin \(index + 1)", coordinate: point) {
                                Image(systemName: "mappin.circle.fill").foregroundStyle(.orange).font(.title3)
                            }
                        }
                    }
                    .frame(height: 190)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                } else {
                    Text("Live map location expired").font(.caption).foregroundStyle(.secondary)
                }
            }
            Text("Updated \(live.updated, style: .relative) ago").font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(12)
        .background(slate, in: RoundedRectangle(cornerRadius: 16))
    }
}

private struct StrapSettings: View {
    @Bindable var book: Logbook
    var body: some View {
        List {
            if let name = book.strap.name {
                Label(name, systemImage: "heart.fill")
                Button("Disconnect strap") { book.strap.disconnect() }
                Button("Forget strap", role: .destructive) { book.strap.forget() }
            } else {
                if book.strap.savedID != nil { Button("Connect saved strap") { book.strap.connectSaved() } }
                Button("Scan for straps") { book.strap.scan() }
                ForEach(book.strap.devices, id: \.identifier) { device in
                    Button(device.name ?? "Heart rate strap") { book.strap.connect(device) }
                }
            }
        }
        .navigationTitle("Heart rate strap")
        .onDisappear { book.strap.stopScan() }
    }
}

private struct DetectedReview: View {
    let book: Logbook
    let entry: Entry
    let index: Int
    @Environment(\.dismiss) private var dismiss
    @State private var grade = ""
    @State private var problem: RouteChoice?

    var body: some View {
        let attempt = entry.session.attempts[index]
        let mode = entry.session.mode
        let system = problem?.system ?? attempt.system ?? entry.session.system ?? ""
        let choices = try? book.core.choices(mode: mode, discipline: attempt.discipline ?? entry.session.discipline)
        let grades = choices?.grades[system] ?? []
        let selected = grade.isEmpty ? attempt.grade ?? "" : grade
        List {
            Section("Detected climb \(index + 1)") {
                if mode == "Boulder" {
                    NavigationLink {
                        RouteList(book: book, onSelect: choose)
                    } label: {
                        Label(problem?.name ?? attempt.routeName ?? "Find problem", systemImage: "magnifyingglass")
                    }
                    if problem != nil {
                        Button(attempt.routeName == nil ? "Grade only" : "Undo selection") {
                            problem = nil
                            grade = ""
                        }
                    }
                } else if let name = attempt.routeName { Text(name) }
                Picker("Grade", selection: Binding(get: { selected }, set: { grade = $0 })) {
                    ForEach(grades, id: \.self) { Text($0).tag($0) }
                }
                if let suggested = problem?.grades.first {
                    Text("Problem grade · \(suggested)").font(.caption).foregroundStyle(.secondary)
                }
                if let events = try? book.falls(index: index) {
                    ForEach(Array(events.enumerated()), id: \.offset) { _, event in
                        Text("Recorded fall · \(event.metres.formatted(.number.precision(.fractionLength(1)))) m")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            if mode == "Boulder", problem == nil, let point = attempt.point {
                NearbyProblems(book: book, point: point, choose: choose)
            }
            Section("Save result") {
                ForEach(book.styles, id: \.self) { style in
                    Button(style) { save(style, grade: selected) }
                }
            }
            Button("Review later") { dismiss() }
            Button("Discard", role: .destructive) { save("discard", grade: selected) }
        }
        .navigationTitle("Review")
    }

    private func choose(_ row: RouteChoice) {
        problem = row
        grade = row.grades[0]
    }

    private func save(_ style: String, grade: String) {
        guard let latest = book.active, latest.id == entry.id, latest.session.phase == "rest",
              latest.session.attempts.indices.contains(index),
              latest.session.attempts[index].startedAt == entry.session.attempts[index].startedAt,
              latest.session.attempts[index].unreviewed == true else { dismiss(); return }
        book.save { core, _ in
            try core.review(latest.json, index: index, style: style, grade: grade, problem: problem?.json)
        }
        if book.active?.json != latest.json { dismiss() }
    }
}

private struct ProblemLabel: View {
    let row: RouteChoice

    var body: some View {
        VStack(alignment: .leading) {
            Text(row.name).foregroundStyle(.primary)
            Text(row.grades.joined(separator: " · ")).font(.subheadline.bold()).foregroundStyle(lime)
            if let area = row.area, !area.isEmpty { Text(area).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

private struct NearbyProblems: View {
    @Bindable var book: Logbook
    let point: Session.Point
    let choose: (RouteChoice) -> Void
    @State private var expanded = false
    @State private var saved: [RouteChoice] = []
    @State private var online: [RouteChoice] = []
    @State private var status = ""

    var body: some View {
        Section("Near this climb") {
            Toggle("Suggest online", isOn: $book.suggestOnline)
            Text("Uses each climb’s approximate start location for catalogue searches this session.")
                .font(.caption).foregroundStyle(.secondary)
            let rows = saved + online.filter { hit in !saved.contains { $0.id == hit.id } }
            ForEach(rows.prefix(expanded ? rows.count : 3)) { row in
                Button { choose(row) } label: { ProblemLabel(row: row) }
            }
            if rows.count > 3 {
                Button(expanded ? "Show fewer" : "More problems") { expanded.toggle() }
            }
            if !status.isEmpty { Text(status).font(.caption).foregroundStyle(.secondary) }
        }
        .task(id: book.suggestOnline) {
            saved = (try? book.core.routes(areas: book.areaPacks, latitude: point.lat, longitude: point.lon, mode: "Boulder")) ?? []
            online = []
            status = ""
            guard book.suggestOnline else { return }
            status = "Checking catalogue…"
            do {
                online = try await book.findProblems(near: point)
                status = online.isEmpty && saved.isEmpty ? "No nearby problems. Search by name or save a grade." : ""
            } catch {
                if !Task.isCancelled { status = "Catalogue unavailable. You can still save a grade." }
            }
        }
    }
}

private struct RouteList: View {
    let book: Logbook
    var onSelect: ((RouteChoice) -> Void)? = nil
    private var bouldering: Bool { book.active?.session.mode == "Boulder" }
    @Environment(\.dismiss) private var dismiss
    @State private var path: [String] = []
    @State private var query = ""
    @State private var routes: [RouteChoice] = []
    @State private var search = ""
    @State private var matches: [RouteChoice] = []
    @State private var status = ""
    private var name: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var searchAll: Bool { path.isEmpty && !name.isEmpty }

    var body: some View {
        List {
            if bouldering {
                Section("Catalogue") {
                    TextField("Problem name", text: $query)
                        .onSubmit { if (3...60).contains(name.count) { search = name } }
                    Button("Search catalogue") { search = name }
                        .disabled(!(3...60).contains(name.count) || !search.isEmpty)
                    if !status.isEmpty { Text(status).font(.caption).foregroundStyle(.secondary) }
                    choices(matches, filter: false)
                }
            }
            if !book.nearbyRoutes.isEmpty && onSelect == nil {
                Section("Nearby") { choices(book.nearbyRoutes) }
            }
            if !book.areaPacks.isEmpty {
                Section("Areas") {
                    if !path.isEmpty {
                        Button { path.removeLast() } label: {
                            Label("Up to \(path.dropLast().last ?? "Areas")", systemImage: "arrow.up")
                        }
                        Text(path.joined(separator: " › ")).font(.footnote).foregroundStyle(.secondary)
                    }
                    ForEach(book.areaChildren(of: path), id: \.self) { child in
                        Button { path = child } label: {
                            HStack {
                                Label(child.last ?? "Area", systemImage: "folder")
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                if !path.isEmpty || searchAll {
                    Section(bouldering ? "Saved problems" : "Saved routes") {
                        if routes.isEmpty {
                            Text(bouldering ? "No problems in this area" : "No routes in this area")
                        }
                        choices(routes)
                    }
                }
            }
            #if os(iOS)
            Section("Offline") {
                NavigationLink { AreaDownloadView(book: book) } label: {
                    Label("Download an area", systemImage: "map")
                }
            }
            #else
            if !bouldering && book.areaPacks.isEmpty {
                Text("Download an area on iPhone to look up routes offline.")
            }
            #endif
        }
        .modifier(RouteSearch(bouldering: bouldering, query: $query))
        .onChange(of: query) { _, _ in
            search = ""
            matches = []
            status = ""
        }
        .task(id: search) {
            let request = search
            guard !request.isEmpty else { return }
            status = "Searching…"
            do {
                let rows = try await book.findProblems(name: request)
                guard request == search else { return }
                matches = rows
                status = rows.isEmpty ? "No matching problems" : ""
            } catch {
                guard !Task.isCancelled, request == search else { return }
                status = "Catalogue unavailable. Try again with a connected phone."
                search = ""
            }
        }
        .navigationTitle(path.last ?? (bouldering ? "Problems" : "Routes"))
        .task(id: path) { loadRoutes() }
        .onChange(of: searchAll) { loadRoutes() }
        .onChange(of: book.areaPacks) { loadRoutes() }
    }

    private func loadRoutes() {
        guard !path.isEmpty || searchAll else { routes = []; return }
        do { routes = try book.routes(inSubtree: path, mode: bouldering ? "Boulder" : "Outdoor") }
        catch { routes = []; book.error = error.localizedDescription }
    }

    private func choices(_ rows: [RouteChoice], filter: Bool = true) -> some View {
        ForEach(rows.filter { !filter || query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.grades.contains { $0.localizedCaseInsensitiveContains(query) } }) { row in
            Button {
                if let onSelect {
                    onSelect(row)
                } else {
                    book.selectRoute(row)
                }
                dismiss()
            } label: {
                ProblemLabel(row: row)
            }
        }
    }
}

private struct RouteSearch: ViewModifier {
    let bouldering: Bool
    @Binding var query: String

    func body(content: Content) -> some View {
        if bouldering { content }
        else { content.searchable(text: $query, prompt: "Route or grade") }
    }
}
