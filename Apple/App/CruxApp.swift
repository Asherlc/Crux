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
    @AppStorage("automaticClimbs") private var automatic = false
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
        action("Indoor", "mountain.2.fill") {
            Task { await book.start("Indoor", automatic: automatic, health: health, settings: sessionSettings) }
        }
        action("Outdoor", "mountain.2.fill") {
            Task { await book.start("Outdoor", automatic: automatic, health: health, settings: sessionSettings) }
        }
        NavigationLink { TrainingView(book: book) } label: { Label("Training plans", systemImage: "timer") }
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
            Toggle("Auto detect indoor climbs", isOn: $automatic)
            Toggle("Lock while climbing", isOn: $autoLock)
            Toggle("Apple Health", isOn: $health)
            NavigationLink("Heart rate strap") { StrapSettings(book: book) }
            Toggle("Strap only", isOn: $book.strapOnly)
            if let pulse = book.pulse { Label("\(Int(pulse)) bpm · \(book.pulseSource)", systemImage: "heart.fill").foregroundStyle(.pink) }
            NavigationLink("Metrics") { MetricsSettings(fields: (try? book.core.metricFields()) ?? []) }
            #if os(iOS)
            NavigationLink("Download regional routes") { AreaDownloadView(book: book) }
            Button("Import area pack") { importingArea = true }
                .fileImporter(isPresented: $importingArea, allowedContentTypes: [.json]) { result in
                    do { try book.importArea(from: result.get()) }
                    catch { book.error = error.localizedDescription }
                }
            if !book.areaNames.isEmpty { Text("Saved areas: " + book.areaNames.joined(separator: ", ")).font(.footnote).foregroundStyle(.secondary) }
            #endif
            Text("New Outdoor sessions detect pitch starts by default. Turn Outdoor pitch auto-start off to start manually.")
                .font(.footnote).foregroundStyle(.secondary)
            if automatic {
                Text("Indoor and bouldering follow Auto detection.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Toggle("Lead fall estimates", isOn: $leadFalls)
            Toggle("Outdoor pitch auto-finish", isOn: $pitchAutoFinish)
            Toggle("Outdoor pitch auto-start", isOn: $autoPitchStart)
            Toggle("Boulder low moves", isOn: $lowMoves)
            if automatic {
                Text("Set the grade before climbing. Review detected climbs before saving.")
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
            if let selected = record.selectedRoute {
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
            } else if record.mode == "Outdoor", record.current == nil, !book.areaPacks.isEmpty {
                NavigationLink { RouteList(book: book) } label: {
                    Label("Choose route", systemImage: "map")
                }
            }
            if let current = record.current {
                let start = Date(timeIntervalSince1970: Double(current.startedAt + current.pausedMs) / 1000)
                HStack {
                    Text(current.grade).bold()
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
                if record.selectedRoute == nil {
                    if book.disciplines.count > 1 {
                        Picker("Discipline", selection: Binding(get: { record.discipline }, set: book.setDiscipline)) {
                            ForEach(book.disciplines, id: \.self) { Text($0.capitalized).tag($0) }
                        }
                    }
                    Picker("Grade system", selection: Binding(get: { record.system ?? "" }, set: book.setSystem)) {
                        ForEach(book.systems, id: \.self) { Text($0).tag($0) }
                    }
                    Picker("Grade", selection: $book.grade) {
                        ForEach(book.grades, id: \.self) { Text($0).tag($0) }
                    }
                    #if os(iOS)
                    .pickerStyle(.wheel)
                    .frame(height: 150)
                    #else
                    .pickerStyle(.navigationLink)
                    #endif
                }
                let label = record.selectedRoute?.routeIndex == nil ? "Climb" : "Next pitch"
                action("\(label) \(book.grade)", "figure.climbing", primary: true) {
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
            if let index = record.attempts.firstIndex(where: { $0.unreviewed == true }) {
                Text("Detected · \(record.attempts[index].grade ?? "Ungraded")").font(.headline)
                ForEach(book.styles + ["Discard"], id: \.self) { style in
                    Button(style) {
                        guard let latest = book.active else { return }
                        book.save { core, _ in
                            try core.review(latest.json, index: index, style: style == "Discard" ? "discard" : style)
                        }
                    }
                    .buttonStyle(.bordered)
                }
                if let events = try? book.falls(index: index), !events.isEmpty {
                    ForEach(Array(events.enumerated()), id: \.offset) { _, event in
                        Text("Recorded fall · \(event.metres.formatted(.number.precision(.fractionLength(1)))) m")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            } else if record.current == nil {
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
        if let last = record.attempts.last {
            Text("Last climb  ·  \(last.grade ?? "Ungraded")  \(last.style)").font(.footnote).foregroundStyle(.secondary)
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

private struct RouteList: View {
    let book: Logbook
    @Environment(\.dismiss) private var dismiss
    @State private var area = 0
    @State private var query = ""
    @State private var routes: [RouteChoice] = []

    var body: some View {
        List {
            #if os(iOS)
            Section {
                NavigationLink { AreaDownloadView(book: book) } label: {
                    Label("Download regional routes", systemImage: "map")
                }
            }
            #endif
            if !book.nearbyRoutes.isEmpty {
                Section("Nearby") { choices(book.nearbyRoutes) }
            }
            Picker("Area", selection: $area) {
                ForEach(Array(book.areaNames.enumerated()), id: \.offset) { index, name in
                    Text(name).tag(index)
                }
            }
            Section("Saved routes") { choices(routes) }
        }
        .searchable(text: $query, prompt: "Route or grade")
        .navigationTitle("Routes")
        .task(id: area) {
            guard book.areaPacks.indices.contains(area) else { return }
            do { routes = try book.core.routes(areas: [book.areaPacks[area]]) }
            catch { book.error = error.localizedDescription }
        }
    }

    private func choices(_ rows: [RouteChoice]) -> some View {
        ForEach(rows.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.grades.contains(query) }) { row in
            Button {
                book.selectRoute(row)
                dismiss()
            } label: {
                VStack(alignment: .leading) {
                    Text(row.name)
                    Text(row.grades.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }
}
