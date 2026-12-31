import SwiftUI
import CruxCore
#if os(watchOS)
import HealthKit
import WatchConnectivity
import WatchKit

final class WatchDelegate: NSObject, WKApplicationDelegate {
    func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
        // A wake request has no Crux ID. Only the matching live message
        // can hand off a workout, including after a delayed launch.
        guard workoutConfiguration.activityType == .climbing else { return }
        Task { @MainActor in (WCSession.default.delegate as? Companion)?.connected() }
    }
}
#endif


let lime = Color(red: 0.77, green: 0.98, blue: 0.27)
private let slate = Color(red: 0.14, green: 0.20, blue: 0.25)

@MainActor
private func action(_ title: String, _ icon: String, primary: Bool = false,
                    destructive: Bool = false, perform: @escaping () -> Void) -> some View {
    Button(action: perform) {
        Label(title, systemImage: icon)
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: 46)
            .foregroundStyle(primary ? Color.black : Color.white)
            .background(destructive ? Color.red : primary ? lime : slate, in: Capsule())
    }
}

@main
struct CruxApp: App {
    #if os(watchOS)
    @WKApplicationDelegateAdaptor(WatchDelegate.self) private var watchDelegate
    #endif
    private let logbook: Result<Logbook, Error>
    @Environment(\.scenePhase) private var scenePhase

    init() {
#if DEBUG && os(watchOS) && targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("-watchParity") {
            logbook = Result { try Logbook(directory: URL.temporaryDirectory.appending(path: UUID().uuidString)) }
            return
        }
#endif
        logbook = Result { try Logbook() }
        if case .success(let book) = logbook { book.connect() }
    }

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                switch logbook {
                case .success(let book):
                    Recorder(book: book)
                        #if os(iOS)
                        .onOpenURL { book.dofek.receive($0) }
                        #endif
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
            .id((try? logbook.get())?.companion.remote?.id ?? 0)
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
    @State private var requestingHealth = false
    @State private var healthError: String?
    @State private var showingLowMovesHelp = false
    #if os(iOS)
    @State private var phoneTab = "Record"
    @State private var logbookFilter = "All"
    @State private var logbookQuery = ""
    private let phoneTabs = ["Record", "Logbook", "Areas", "Settings"]
    #endif
    @AppStorage("automaticClimbs") private var automatic = true
    @AppStorage("healthWorkouts") private var health = false
    @AppStorage("lowMoves") private var lowMoves = false
    @AppStorage("leadFalls") private var leadFalls = false
    @AppStorage("pitchAutoFinish") private var pitchAutoFinish = false
    @AppStorage("autoPitchStart") private var autoPitchStart = true
    #if os(iOS)
    @AppStorage("boulderGradeSystem") private var boulderGradeSystem = "V"
    @AppStorage("climbingGradeSystem") private var climbingGradeSystem = "YDS"
    #endif

    private var sessionSettings: String {
        "{\"lowMoves\":\(lowMoves),\"leadFalls\":\(leadFalls),\"pitchAutoFinish\":\(pitchAutoFinish),\"autoPitchStart\":\(autoPitchStart)}"
    }

    var body: some View {
        Group {
            #if os(iOS)
            if book.recorderEntry == nil { phoneHome } else { recorderScroll }
            #else
            if let live = book.companion.remote, book.recorderEntry == nil {
                remoteSession(live)
            } else {
                recorderScroll
            }
            #endif
        }
        .sensoryFeedback(.warning, trigger: book.metricAlert) { _, new in new != nil }
        .sensoryFeedback(.selection, trigger: book.recorderEntry?.session.applePossibleBelayAt) { _, new in new != nil }
        .onChange(of: lowMoves) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: automatic) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, automatic: automatic, lowMoves: lowMoves) }
        .onChange(of: leadFalls) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: pitchAutoFinish) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: nil, lowMoves: lowMoves) }
        .onChange(of: autoPitchStart) { book.settings(leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: autoPitchStart, lowMoves: lowMoves) }
        .alert("Crux", isPresented: Binding(get: { book.error != nil }, set: { if !$0 { book.error = nil } })) {
            Button("OK") { book.error = nil }
        } message: { Text(book.error ?? "") }
    }

    private var recorderScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                if book.starting || book.workout.busy { ProgressView() }
                if let entry = book.recorderEntry {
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
        .id(book.recorderEntry?.session.phase)
        .background(Color(red: 0.035, green: 0.05, blue: 0.063).ignoresSafeArea())
        .navigationTitle(book.recorderEntry?.title ?? "Crux")
        #if os(watchOS)
        .navigationBarTitleDisplayMode(.inline)
        #else
        .toolbar {
            if book.recorderEntry != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { settings } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Settings")
                }
            }
        }
        #endif
    }

    private func remoteSession(_ live: LiveStatus) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                TimelineView(.periodic(from: .now, by: 5)) { context in
                    RemoteLivePanel(live: live, now: context.date)
                }
                #if os(iOS)
                Text("Pause or finish this session on your Apple Watch.")
                    .font(.footnote).foregroundStyle(.secondary)
                #else
                Text("Pause or finish this session on your iPhone.")
                    .font(.footnote).foregroundStyle(.secondary)
                #endif
            }
            .buttonStyle(.plain)
            #if os(iOS)
            .padding(20)
            #endif
        }
        .background(Color(red: 0.035, green: 0.05, blue: 0.063).ignoresSafeArea())
        .navigationTitle(live.title)
        #if os(watchOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
    }

    #if os(iOS)
    private var phoneHome: some View {
        VStack(spacing: 0) {
            Text("CRUX").font(.system(size: 15, weight: .bold, design: .rounded)).tracking(3).foregroundStyle(lime).padding(.top, 10)
            HStack(spacing: 4) {
                ForEach(phoneTabs, id: \.self) { tab in
                    Button { phoneTab = tab } label: {
                        Text(tab).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 10)
                            .foregroundStyle(phoneTab == tab ? Color.black : Color.secondary)
                            .background(phoneTab == tab ? lime : Color.clear, in: Capsule())
                    }.buttonStyle(.plain)
                }
            }.padding(.horizontal, 12).padding(.vertical, 8)
            Text(phoneTab).font(.title2.bold()).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal)
            switch phoneTab {
            case "Areas": AreaDownloadView(book: book)
            case "Settings": settings
            case "Record":
                if let live = book.companion.remote { remoteSession(live) } else { liveTab }
            default: logbookTab
            }
        }
        .background(Color(red: 0.035, green: 0.05, blue: 0.063).ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
    }

    private var liveTab: some View {
        ScrollView {
            VStack(spacing: 12) {
                action("Bouldering", "figure.climbing", primary: true) { startPhone("Boulder") }
                action("Climbing", "mountain.2.fill") { startPhone("Outdoor") }
                if let status = book.companion.status { Text(status).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }
            }.padding(20)
        }
    }

    private func startPhone(_ mode: String) {
        let preferred = mode == "Boulder" ? boulderGradeSystem : climbingGradeSystem
        Task { await book.start(mode, automatic: mode == "Boulder" ? automatic : false, health: health,
                                settings: sessionSettings, preferredSystem: preferred) }
    }

    private var logbookTab: some View {
        List {
            Section { Text("\(book.history.count) activities").font(.headline) }
            Section {
                DisclosureGroup("Filters") {
                    Picker("Type", selection: $logbookFilter) { ForEach(["All", "Climbing", "Bouldering", "Hangboard"], id: \.self) { Text($0).tag($0) } }
                    TextField("Filter activities", text: $logbookQuery)
                }
            }
            Section {
                let entries = book.history.filter { entry in
                    (logbookFilter == "All" || entry.title == logbookFilter) && (logbookQuery.isEmpty || entry.title.localizedCaseInsensitiveContains(logbookQuery) || entry.date.formatted().localizedCaseInsensitiveContains(logbookQuery))
                }
                if entries.isEmpty { Text(book.history.isEmpty ? "No sessions yet" : "No activities match these filters.").foregroundStyle(.secondary) }
                ForEach(entries) { entry in
                    NavigationLink { SessionDetail(entry: entry, book: book) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(entry.title).bold()
                            if book.needsReview(entry) { Label("Review overlap", systemImage: "clock").font(.caption).foregroundStyle(.orange) }
                            Text(entry.date, format: .dateTime.month().day().hour().minute()).font(.caption).foregroundStyle(.secondary)
                            Text(entry.session.mode == "Hangboard" ? Duration.milliseconds(entry.totals.totalDuration).formatted() : "\(entry.totals.sends) of \(entry.session.attempts.count) sent")
                                .font(.subheadline).foregroundStyle(lime)
                        }
                    }
                }
            }
        }.scrollContentBackground(.hidden)
    }
    #endif

    @ViewBuilder private var home: some View {
        action("Bouldering", "figure.climbing", primary: true) {
            Task { await book.start("Boulder", automatic: automatic, health: health, settings: sessionSettings) }
        }
        action("Climbing", "mountain.2.fill") {
            Task { await book.start("Outdoor", automatic: false, health: health, settings: sessionSettings) }
        }
        #if os(watchOS)
        NavigationLink { settings } label: { Label("Settings", systemImage: "gearshape") }
        #endif
        Text("Logbook").font(.headline).padding(.top, 12)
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
                    if book.needsReview(entry) { Text("Review overlap").font(.caption).foregroundStyle(.orange) }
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

    private func setHealth(_ enabled: Bool) {
        healthError = nil
        guard enabled else { health = false; return }
        requestingHealth = true
        Task {
            defer { requestingHealth = false }
            do {
                try await book.workout.authorize()
                health = true
            } catch {
                healthError = "Crux couldn’t get workout access. Check permissions for Crux in the Health app on your iPhone."
            }
        }
    }

    private var settings: some View {
        Form {
            Toggle("Auto detect bouldering", isOn: $automatic)
            Toggle("Apple Health", isOn: Binding(get: { health || requestingHealth }, set: setHealth))
                .disabled(requestingHealth)
            if let healthError {
                Text(healthError).font(.footnote).foregroundStyle(.secondary)
            }
            NavigationLink("Alerts and zones") { MetricsSettings() }
            #if os(iOS)
            Section("Recording grades") {
                Picker("Bouldering", selection: $boulderGradeSystem) {
                    ForEach((try? book.core.choices(mode: "Boulder", discipline: "boulder").systems) ?? [], id: \.self) { Text($0).tag($0) }
                }
                Picker("Climbing", selection: $climbingGradeSystem) {
                    ForEach((try? book.core.choices(mode: "Outdoor", discipline: "lead").systems) ?? [], id: \.self) { Text($0).tag($0) }
                }
            }
            NavigationLink("Dofek") { DofekSettings(transfer: book.dofek) }
            NavigationLink("Strava & FIT sync") { FITSettings(transfer: book.fitTransfer) }
            #endif
            Text("Roped climbing detects pitch starts by default. Turn pitch auto-start off to start manually.")
                .font(.footnote).foregroundStyle(.secondary)
            Toggle("Automatic lead fall detection", isOn: $leadFalls)
            Toggle("Pitch auto-finish", isOn: $pitchAutoFinish)
            Toggle("Pitch auto-start", isOn: $autoPitchStart)
            HStack {
                Toggle("Boulder low moves", isOn: $lowMoves)
                Button { showingLowMovesHelp = true } label: {
                    Image(systemName: "info.circle").frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About Boulder low moves")
                .alert("Boulder low moves", isPresented: $showingLowMovesHelp) {
                    Button("OK") {}
                } message: {
                    Text("With automatic detection on, moving for at least 2 seconds and rising 45 cm can start an attempt. The usual rise is 80 cm. Walking can trigger a false start.")
                }
            }
            if automatic {
                Text("Climb first. Choose a problem, grade and result when you rest. You can review climbs later.")
                    .font(.footnote).foregroundStyle(.secondary)
                #if os(watchOS)
                if !health {
                    Text("Enable Apple Health to record while your wrist is down.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                #endif
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle("Settings")
    }

    @ViewBuilder private func session(_ entry: Entry) -> some View {
        if entry.session.mode == "Hangboard" { hangboard(entry) }
        else { standardSession(entry) }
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
                    action("Resume", "play.fill", primary: true) { book.save(entry) { try book.core.resume($0, now: $1) } }
                } else {
                    action("Pause", "pause.fill", primary: true) { book.save(entry) { try book.core.pause($0, now: $1) } }
                }
                action("Finish", "flag.checkered") { book.save(entry) { try book.core.finish($0, now: $1) } }
            }
        }
    }

    @ViewBuilder private func sessionHeader(_ entry: Entry) -> some View {
        let record = entry.session
        let paused = record.phase == "paused"
        #if os(iOS)
        let sessionStart = record.startedAt + record.pausedMs
        let activityStart = record.phaseStartedAt ?? sessionStart
        let activity = record.current != nil ? "Climbing" : "Resting"
        let pauseTime = record.pausedAt.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Session time")
                Spacer()
                Text("\(entry.totals.sends)/\(record.attempts.count) sent")
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(.secondary)
            Text(timerInterval: Date(timeIntervalSince1970: Double(sessionStart) / 1000)...Date.distantFuture,
                 pauseTime: pauseTime, countsDown: false)
                .font(.system(size: 54, weight: .bold, design: .rounded).monospacedDigit())
                .minimumScaleFactor(0.6)
            Divider()
            HStack {
                Label(paused ? "Paused · \(activity)" : activity, systemImage: paused ? "pause.fill" : "circle.fill")
                    .font(.subheadline.bold())
                    .foregroundStyle(paused ? Color.orange : lime)
                Spacer()
                Text(timerInterval: Date(timeIntervalSince1970: Double(activityStart) / 1000)...Date.distantFuture,
                     pauseTime: pauseTime, countsDown: false)
                    .font(.title2.bold().monospacedDigit())
                    .multilineTextAlignment(.trailing)
            }
        }
        .padding(.bottom, 10)
        #else
        HStack {
            Text(paused ? "Paused" : record.current == nil ? (record.mode == "Outdoor" ? (record.nextPitch == true ? "Belaying" : "Rest / belay") : "Rest") : "Climbing")
                .foregroundStyle(lime)
            Spacer()
            Text("\(entry.totals.sends)/\(record.attempts.count) sent")
        }
        .font(.subheadline.bold())
        Group {
            if paused {
                Text(Duration.milliseconds(entry.totals.totalDuration).formatted(.time(pattern: .minuteSecond)))
            } else if record.mode == "Outdoor", record.current == nil, record.nextPitch == true,
                      let phaseStartedAt = record.phaseStartedAt {
                let phaseStart = Date(timeIntervalSince1970: Double(phaseStartedAt) / 1000)
                Text(timerInterval: phaseStart...Date.distantFuture, countsDown: false)
            } else {
                Text(timerInterval: entry.date.addingTimeInterval(Double(record.pausedMs) / 1000)...Date.distantFuture,
                     countsDown: false)
            }
        }
        .font(.title2.bold())
        .monospacedDigit()
        .accessibilityLabel(record.mode == "Outdoor" && record.current == nil && record.nextPitch == true ? "Belaying" : "Session time")
        #endif
    }

    @ViewBuilder private func standardSession(_ entry: Entry) -> some View {
        let record = entry.session
        let paused = record.phase == "paused"
        let autoStart = record.mode == "Outdoor" ? record.autoPitchStart == true : record.auto == true
        let pending = record.attempts.indices.filter { record.attempts[$0].unreviewed == true }
        #if os(watchOS)
        if !paused { sessionHeader(entry) }
        #else
        sessionHeader(entry)
        #endif

        if paused {
            PausedSessionControls(book: book, entry: entry)
            #if DEBUG && os(watchOS) && targetEnvironment(simulator)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("pausedSessionControls")
            #endif
        } else {
            if record.mode == "Outdoor", record.current != nil {
                PossibleBelayPrompt(record: record)
            }
            action("Pause", "pause.fill", primary: true) {
                book.save(entry) { try book.core.pause($0, now: $1) }
            }
            if record.current == nil {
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
                #if os(watchOS)
                if record.current == nil {
                    Button("Clear problem") { book.selectRoute(nil) }.buttonStyle(.bordered)
                }
                #endif
            } else if let selected = record.selectedRoute {
                Text(selected.route.name).bold()
                Text(selected.route.pitches.enumerated().map { "P\($0.offset + 1) \($0.element.grade)" }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(lime)
                if let guide = try? book.core.guideRange(entry.json) {
                    Picker("Link from P\(guide.first) through", selection: Binding(get: { guide.last }, set: { through in
                        book.save(entry) { json, _ in try book.core.linkGuide(json, through: through) }
                    })) {
                        ForEach(guide.first...guide.total, id: \.self) { pitch in
                            Text("P\(pitch)").tag(pitch)
                        }
                    }
                    #if os(watchOS)
                    .pickerStyle(.navigationLink)
                    #endif
                }
                #if os(watchOS)
                if record.current == nil {
                    Button("Clear route") { book.selectRoute(nil) }.buttonStyle(.bordered)
                }
                #endif
            }
            let canEnterGrade = record.nextPitch != true && !(record.mode == "Boulder" && autoStart && !pending.isEmpty)
            #if os(iOS)
            if ["Boulder", "Outdoor"].contains(record.mode), record.current == nil {
                SessionChoice(book: book, entry: entry, canEnterGrade: canEnterGrade)
            }
            let inlineGrade = record.mode == "Indoor"
            #else
            let inlineGrade = record.selectedRoute == nil && record.selectedProblem == nil
            if inlineGrade, ["Boulder", "Outdoor"].contains(record.mode), record.current == nil {
                RoutePickerLink(book: book) {
                    Label(record.mode == "Boulder" ? "Choose problem" : "Choose route", systemImage: "map").foregroundStyle(lime)
                }
            }
            #endif
            if let current = record.current {
                HStack {
                    if current.auto == true && record.mode == "Boulder" && record.selectedProblem == nil {
                        Text("Detected").bold()
                    } else if let grade = current.grade {
                        Text(grade).bold()
                    }
                    #if os(watchOS)
                    Spacer()
                    let start = Date(timeIntervalSince1970: Double(current.startedAt + current.pausedMs) / 1000)
                    Text(timerInterval: start...Date.distantFuture, countsDown: false)
                        .monospacedDigit().multilineTextAlignment(.trailing)
                    #endif
                }
                .font(.title2).foregroundStyle(lime)
                if record.mode == "Outdoor" {
                    #if os(iOS)
                    let pitchLabel = "Start next pitch"
                    #else
                    let pitchLabel = "Record pitch and continue"
                    #endif
                    action(pitchLabel, "forward.end") {
                        book.nextPitch(entry, grade: book.grade)
                    }
                }
                ForEach(book.styles, id: \.self) { style in
                    action(style, style == "Attempt" ? "arrow.uturn.backward" : "checkmark", primary: style == "Flash") {
                        book.save(entry) { try book.core.finishAttempt($0, style: style, now: $1) }
                    }
                }
                #if os(iOS)
                .labelStyle(.titleOnly)
                #endif
            } else {
                if inlineGrade && canEnterGrade {
                    if book.disciplines.count > 1 {
                        Picker("Discipline", selection: Binding(get: { record.discipline }, set: book.setDiscipline)) {
                            ForEach(book.disciplines, id: \.self) { discipline in
                                Text(discipline == "top-rope" ? "Top rope" : discipline.capitalized).tag(discipline)
                            }
                        }
                        #if os(watchOS)
                        .pickerStyle(.navigationLink)
                        #endif
                    }
                    #if os(watchOS)
                    Picker("Grade system", selection: Binding(get: { record.system ?? "" }, set: book.setSystem)) {
                        ForEach(book.systems, id: \.self) { Text($0).tag($0) }
                    }.pickerStyle(.navigationLink)
                    #endif
                    Picker("Grade", selection: $book.grade) {
                        if ["Outdoor", "Boulder"].contains(record.mode) { Text("Ungraded").tag("") }
                        ForEach(book.grades, id: \.self) { Text($0).tag($0) }
                    }
                    #if os(iOS)
                    .pickerStyle(.menu)
                    #else
                    .pickerStyle(.navigationLink)
                    #endif
                }
                let linked = record.nextPitch == true || record.selectedRoute?.routeIndex != nil
                #if os(iOS)
                let label = linked ? "Next pitch" : "Start climb"
                #else
                let label = linked ? "Next pitch" : (autoStart ? "Start manually" : "Climb")
                #endif
                action(book.grade.isEmpty ? label : "\(label) \(book.grade)", "figure.climbing", primary: pending.isEmpty && (!autoStart || book.altitudeUnavailable)) {
                    book.startAttempt(entry, grade: book.grade)
                }
                if record.mode == "Outdoor", record.selectedRoute == nil, record.nextPitch != true, !record.attempts.isEmpty,
                   !record.attempts.contains(where: { $0.unreviewed == true }) {
                    if let estimate = record.appleBelay, estimate.ready == true, record.autoPitchFinish == true {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            if (0...5000).contains(Int64(context.date.timeIntervalSince1970 * 1000) - estimate.at) {
                                Text("Belay estimate").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                    action(book.grade.isEmpty ? "Next pitch" : "Next pitch · \(book.grade)", "arrow.turn.down.right", primary: true) {
                        book.nextPitch(entry, grade: book.grade)
                    }
                }
            }
        }
        #if os(watchOS)
        if !paused && (record.mode == "Outdoor" || record.mode == "Boulder") {
            let roped = record.mode == "Outdoor"
            let label = roped ? "Pitch start" : "Auto"
            action("\(label): \(autoStart ? "On" : "Off")", "waveform") {
                book.settings(leadFalls: record.leadFalls ?? leadFalls,
                              pitchAutoFinish: record.autoPitchFinish ?? pitchAutoFinish,
                              autoPitchStart: roped ? !autoStart : nil,
                              automatic: roped ? nil : !autoStart,
                              lowMoves: record.lowTraverse ?? lowMoves)
            }
        }
        #endif
        if let alert = book.metricAlert {
            Button { book.metricAlert = nil } label: { Label(alert, systemImage: "bell.badge.fill").foregroundStyle(.orange) }
        }
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            #if os(iOS)
            // Older recordings also store heart rate and phase time after ascent.
            if let ascent = book.metrics(book.active ?? entry).first {
                Text(ascent).monospacedDigit()
            }
            #else
            ForEach(Array(book.metrics(book.active ?? entry).enumerated()), id: \.offset) { _, row in
                Text(row).monospacedDigit()
            }
            #endif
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
                        action("Back", "backward.fill") { book.save(entry) { try book.core.trainingMove($0, now: $1, action: "back").session } }
                    }
                    if progress.complete != true {
                        action("Next", "forward.fill") { book.save(entry) { try book.core.trainingMove($0, now: $1, action: "next").session } }
                    }
                    if progress.canUndo == true {
                        action("Undo", "arrow.uturn.backward") { book.save(entry) { try book.core.trainingMove($0, now: $1, action: "undo").session } }
                    }
                }
            }
        }
    }

}

private struct RemoteLivePanel: View {
    let live: LiveStatus
    let now: Date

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
            Text("Updated \(live.updated, style: .relative) ago").font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(12)
        .background(slate, in: RoundedRectangle(cornerRadius: 16))
    }

}

private struct PossibleBelayPrompt: View {
    let record: Session

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let now = Int64(context.date.timeIntervalSince1970 * 1000)
            let displayNow = record.phase == "paused" ? record.pausedAt ?? now : now
            if let at = record.applePossibleBelayAt,
               let sampleAt = record.applePossibleBelaySampleAt,
               (record.phase == "paused" || (now >= sampleAt && now - sampleAt <= 5000)), displayNow >= at {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Possible belay · \(Duration.milliseconds(displayNow - at).formatted(.time(pattern: .minuteSecond)))")
                        .font(.footnote.bold()).foregroundStyle(lime)
                    if record.phase != "paused" {
                        Text("Pause to end this pitch").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }
}

private struct PausedSessionControls: View {
    let book: Logbook
    let entry: Entry
    @State private var showingChoices = false
    @State private var confirmingDiscard = false

    var body: some View {
        VStack(alignment: .leading, spacing: showingChoices ? 4 : 8) {
            if showingChoices {
                #if os(iOS)
                if let current = entry.session.current {
                    Text("Active climb will be saved as Attempt" + (current.grade.map { " · \($0)" } ?? ""))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                #endif
                Group {
                action("Save & finish", "flag.checkered", primary: true) { save() }
                action("Keep tracking", "arrow.uturn.backward") { showingChoices = false }
                action("Discard session", "trash", destructive: true) { confirmingDiscard = true }
                }
                #if os(watchOS)
                .labelStyle(.titleOnly)
                #endif
                .alert("Discard this paused session?", isPresented: $confirmingDiscard) {
                    Button("Discard session", role: .destructive) { book.discard(entry) }
                    Button("Keep tracking", role: .cancel) {}
                }
                #if os(watchOS)
                if entry.session.current != nil {
                    Text("Active climb saves as Attempt.").font(.caption).foregroundStyle(.secondary)
                }
                #endif
            } else {
                #if os(watchOS)
                HStack {
                    Text("Paused").font(.headline).foregroundStyle(lime)
                    Spacer()
                    Text(Duration.milliseconds(entry.totals.totalDuration).formatted(.time(pattern: .minuteSecond)))
                        .font(.headline.monospacedDigit())
                }
                .accessibilityElement(children: .combine)
                #endif
                if entry.session.mode == "Outdoor", entry.session.current != nil {
                    PossibleBelayPrompt(record: entry.session)
                }
                action("Resume", "play.fill", primary: true) { resume() }
                if entry.session.mode == "Outdoor", entry.session.current != nil {
                    action("End pitch", "flag") { book.endPitch(entry) }
                }
                action("Finish", "flag.checkered") { showingChoices = true }
            }
        }
    }

    private func resume() {
        book.save(entry) { try book.core.resume($0, now: $1) }
    }

    private func save() {
        guard let latest = book.active, latest.id == entry.id, latest.session.phase == "paused",
              latest.session.current?.startedAt == entry.session.current?.startedAt else { return }
        book.save(entry) { try book.core.finish($0, now: $1) }
    }
}

private struct DetectedReview: View {
    let book: Logbook
    let entry: Entry
    let index: Int
    @Environment(\.dismiss) private var dismiss
    @State private var grade = ""
    @State private var problem: RouteChoice?
    @State private var gradeOnly = false

    var body: some View {
        let attempt = entry.session.attempts[index]
        let mode = entry.session.mode
        let system = problem?.system ?? attempt.system ?? entry.session.system ?? ""
        let choices = try? book.core.choices(mode: mode, discipline: attempt.discipline ?? entry.session.discipline)
        let grades = choices?.grades[system] ?? []
        let fallback = attempt.grade.flatMap { grades.contains($0) ? $0 : nil } ?? ""
        let selected = grade.isEmpty ? fallback : grade
        List {
            Section("Detected climb \(index + 1)") {
                if mode == "Boulder" {
                    RoutePickerLink(book: book, onSelect: choose) {
                        Label(problem?.name ?? attempt.routeName ?? "Find problem", systemImage: "magnifyingglass")
                    }
                    if problem != nil {
                        #if os(iOS)
                        let title = "Undo selection"
                        #else
                        let title = attempt.routeName == nil ? "Grade only" : "Undo selection"
                        #endif
                        Button(title) {
                            problem = nil
                            grade = ""
                            gradeOnly = false
                        }
                    }
                    #if os(iOS)
                    if problem == nil, attempt.routeName == nil, attempt.point != nil {
                        Button(gradeOnly ? "Show nearby problems" : "Grade only") { gradeOnly.toggle() }
                    }
                    #endif
                } else if let name = attempt.routeName { Text(name) }
                if !grades.isEmpty || (fallback.isEmpty && problem == nil) {
                    Picker("Grade", selection: Binding(get: { selected }, set: { grade = $0 })) {
                        if fallback.isEmpty && problem == nil { Text("Ungraded").tag("") }
                        ForEach(grades, id: \.self) { Text($0).tag($0) }
                    }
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
            if mode == "Boulder", problem == nil, !gradeOnly, let point = attempt.point {
                NearbyProblems(book: book, point: point, choose: choose)
            }
            Section("Save result") {
                #if os(iOS)
                ForEach(book.styles, id: \.self) { style in
                    action(style, style == "Attempt" ? "arrow.uturn.backward" : "checkmark", primary: style == "Flash") {
                        save(style, grade: selected)
                    }
                }
                .labelStyle(.titleOnly)
                .buttonStyle(.plain)
                #else
                ForEach(book.styles, id: \.self) { style in
                    Button(style) { save(style, grade: selected) }
                }
                #endif
            }
            Button("Review later") { dismiss() }
            Button("Discard", role: .destructive) { save("discard", grade: selected) }
        }
        .navigationTitle("Review")
    }

    private func choose(_ row: RouteChoice) {
        problem = row
        grade = row.grades[0]
        gradeOnly = false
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
        #if os(watchOS)
        HStack {
            Text(row.name).lineLimit(1)
            Spacer(minLength: 4)
            Text(row.grades.first ?? "").font(.subheadline.bold()).foregroundStyle(lime)
                .lineLimit(1).layoutPriority(1)
        }
        #else
        VStack(alignment: .leading) {
            Text(row.name).foregroundStyle(.primary)
            Text(row.grades.joined(separator: " · ")).font(.subheadline.bold()).foregroundStyle(lime)
            if let area = row.area, !area.isEmpty { Text(area).font(.caption).foregroundStyle(.secondary) }
        }
        #endif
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
                online = try await book.findClimbs(bouldering: true, near: point)
                status = online.isEmpty && saved.isEmpty ? "No nearby problems. Search by name or save a grade." : ""
            } catch {
                if !Task.isCancelled { status = "Catalogue unavailable. You can still save a grade." }
            }
        }
    }
}

#if os(iOS)
private struct SessionChoice: View {
    let book: Logbook
    let entry: Entry
    let canEnterGrade: Bool
    private enum Destination { case routes, grade }
    @State private var destination: Destination?

    var body: some View {
        let record = entry.session
        let problem = record.mode == "Boulder"
        let selected = record.selectedRoute != nil || record.selectedProblem != nil
        let noun = problem ? "problem" : "route"
        Menu {
            Button(problem ? "Find problem" : "Find route", systemImage: "magnifyingglass") {
                destination = .routes
            }
            if canEnterGrade {
                Button("Enter grade", systemImage: "pencil") { destination = .grade }
            }
            if selected {
                Button("Clear \(noun)", systemImage: "xmark") { book.selectRoute(nil) }
            }
        } label: {
            Label("\(selected ? "Change" : "Choose") \(noun)", systemImage: "map")
                .frame(minHeight: 44).foregroundStyle(lime)
        }
        .navigationDestination(item: $destination) { choice in
            switch choice {
            case .routes:
                RouteList(book: book)
            case .grade:
                GradeEntry(book: book, entry: entry, discipline: record.discipline, grade: book.grade)
            }
        }
    }
}

private struct GradeEntry: View {
    let book: Logbook
    let entry: Entry
    @State var discipline: String
    @State var grade: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            if book.disciplines.count > 1 {
                Picker("Discipline", selection: $discipline) {
                    ForEach(book.disciplines, id: \.self) { value in
                        Text(value == "top-rope" ? "Top rope" : value.capitalized).tag(value)
                    }
                }
                .pickerStyle(.segmented)
            }
            Section(entry.session.system ?? "Grade") {
                Picker("Grade", selection: $grade) {
                    Text("Ungraded").tag("")
                    ForEach(book.grades, id: \.self) { Text($0).tag($0) }
                }
                .pickerStyle(.wheel)
            }
            Button("Use grade") {
                guard let active = book.active, active.id == entry.id, active.session.phase == "rest",
                      let system = active.session.system else { return }
                book.configure(discipline: discipline, system: system, grade: grade)
                dismiss()
            }
        }
        .navigationTitle("Enter grade")
    }
}
#endif

private struct RoutePickerLink<Label: View>: View {
    let book: Logbook
    var onSelect: ((RouteChoice) -> Void)?
    @ViewBuilder let label: () -> Label
    #if os(watchOS)
    @State private var presented = false
    #endif

    var body: some View {
        #if os(watchOS)
        Button { presented = true } label: { label() }
            .sheet(isPresented: $presented) {
                NavigationStack {
                    RouteList(book: book, onSelect: onSelect, finish: { row in
                        presented = false
                        if let onSelect { onSelect(row) } else { book.selectRoute(row) }
                    })
                }.background(Color.black.ignoresSafeArea())
            }
        #else
        NavigationLink { RouteList(book: book, onSelect: onSelect) } label: { label() }
        #endif
    }
}

private struct RouteList: View {
    let book: Logbook
    var onSelect: ((RouteChoice) -> Void)? = nil
    private var bouldering: Bool { book.recorderEntry?.session.mode == "Boulder" }
    @Environment(\.dismiss) private var dismiss
    #if os(watchOS)
    var path: [String] = []
    let finish: (RouteChoice) -> Void
    #else
    @State private var path: [String] = []
    #endif
    @State private var query = ""
    @State private var routes: [RouteChoice] = []
    @State private var nearby: [RouteChoice] = []
    @State private var nearbyOnline: [RouteChoice] = []
    @State private var nearbyStatus = ""

    // A stationary watch may stop receiving fixes. Keep the last point for
    // ranking, but only start a catalogue request from a fresh fix.
    @State private var nearbyPoint: Session.Point?
    @State private var nearbySearch: Logbook.NearbySearch?
    @State private var search = ""
    @State private var matches: [RouteChoice] = []
    @State private var status = ""
    private var name: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var searchAll: Bool { path.isEmpty && !name.isEmpty }

    private var showRootControls: Bool {
        #if os(watchOS)
        path.isEmpty
        #else
        true
        #endif
    }

    var body: some View {
        List {
            if showRootControls && (bouldering || searchAll) {
                Section("Catalogue") {
                    if bouldering {
                        TextField("Problem name", text: $query)
                            .onSubmit { if (3...60).contains(name.count) { search = name } }
                    }
                    Button("Search catalogue") { search = name }
                        .disabled(!(3...60).contains(name.count) || !search.isEmpty)
                    if !status.isEmpty { Text(status).font(.caption).foregroundStyle(.secondary) }
                    choices(matches.filter { match in
                        bouldering || !rowNameMatches(match, name) ||
                            (!routes.contains { $0.id == match.id } && !nearby.contains { $0.id == match.id })
                    }, filter: false)
                }
            }
            if showRootControls, onSelect == nil, ["Outdoor", "Boulder"].contains(book.recorderEntry?.session.mode ?? "") {
                Section("Nearby") {
                    if !book.nearbyLocationReady {
                        Button("Find nearby climbs") { book.requestNearbyLocation() }
                    }
                    if let status = book.locationStatus { Text(status).font(.caption).foregroundStyle(.secondary) }
                    if !nearbyStatus.isEmpty { Text(nearbyStatus).font(.caption).foregroundStyle(.secondary) }
                    if !nearby.isEmpty { choices(nearby) }
                    else if book.nearbyLocationReady && nearbyStatus.isEmpty { Text("No \(bouldering ? "problems" : "routes") found nearby.").font(.caption).foregroundStyle(.secondary) }
                }
            }
            if !book.areaPacks.isEmpty {
                #if os(watchOS)
                if let title = path.last {
                    NavigationLink {
                        List(path.indices, id: \.self) { Text(path[$0]) }
                            .navigationTitle("Location")
                    } label: {
                        HStack {
                            Text(title).lineLimit(1).minimumScaleFactor(0.75)
                            Spacer()
                            Image(systemName: "info.circle")
                        }.foregroundStyle(lime)
                    }.listRowInsets(EdgeInsets(top: 0, leading: 10, bottom: 0, trailing: 10))
                }
                ForEach(book.areaChildren(of: path), id: \.self) { child in
                    NavigationLink {
                        RouteList(book: book, path: child, finish: finish)
                    } label: {
                        Label(child.last ?? "Area", systemImage: "folder")
                    }
                }
                if !path.isEmpty || searchAll {
                    if routes.isEmpty && book.areaChildren(of: path).isEmpty {
                        Text(bouldering ? "No problems in this area" : "No routes in this area")
                    }
                    choices(routes)
                }
                #else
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
                #endif
            }
            #if os(watchOS)
            if book.areaPacks.isEmpty {
                Text(bouldering ? "No saved problems. Download an area on iPhone to browse offline." : "No saved routes. Download an area on iPhone to browse offline.")
            }
            #endif
        }
        .modifier(RouteSearch(bouldering: bouldering, query: $query))
        .onSubmit(of: .search) {
            if searchAll && (3...60).contains(name.count) { search = name }
        }
        .onChange(of: query) { _, _ in
            guard search.isEmpty || name != search else { return }
            search = ""
            matches = []
            status = ""
        }
        .task(id: search) {
            let request = search
            guard !request.isEmpty else { return }
            status = "Searching…"
            do {
                let rows = try await book.findClimbs(bouldering: bouldering, name: request)
                guard request == search, request == name else { return }
                matches = rows
                status = rows.isEmpty ? (bouldering ? "No matching problems" : "No matching routes online") : ""
            } catch {
                guard !Task.isCancelled, request == search else { return }
                status = "Catalogue unavailable. Try again when online."
                search = ""
            }
        }
        #if os(watchOS)
        .environment(\.defaultMinListRowHeight, 40)
        .navigationTitle(path.isEmpty ? (bouldering ? "Problems" : "Routes") : "")
        #else
        .navigationTitle(path.last ?? (bouldering ? "Problems" : "Routes"))
        #endif
        .task(id: path) { loadRoutes() }
        .onChange(of: searchAll) { loadRoutes() }
        .onChange(of: book.active?.id, initial: true) { _, id in
            guard id != nearbySearch?.session else { return }
            nearbySearch = nil
            nearbyPoint = nil
            nearby = []
            nearbyOnline = []
            nearbyStatus = ""
            acceptNearbyFix()
        }
        .onChange(of: book.acceptedFix) { acceptNearbyFix() }
        .task(id: nearbySearch) { [nearbySearch] in
            guard let search = nearbySearch, search.session == book.active?.id,
                  let point = book.nearbyPoint, search == .init(session: search.session, point: point) else { return }
            nearbyStatus = "Checking catalogue…"
            do {
                let rows = try await book.findClimbs(bouldering: bouldering, near: point)
                guard !Task.isCancelled, self.nearbySearch == search else { return }
                nearbyOnline = rows
                nearbyStatus = ""
                loadNearby()
            } catch {
                guard !Task.isCancelled, self.nearbySearch == search else { return }
                nearbyStatus = nearby.isEmpty ? "Catalogue offline. No saved climbs nearby." : "Catalogue offline. Showing saved climbs."
            }
        }
        .onChange(of: book.areaPacks) { loadRoutes(); loadNearby() }
    }

    private func acceptNearbyFix() {
        guard showRootControls, onSelect == nil, let session = book.active?.id, let point = book.nearbyPoint else { return }
        nearbyPoint = point
        let search = Logbook.NearbySearch(session: session, point: point)
        if nearbySearch != search {
            nearbyOnline = []
            nearbySearch = search
        }
        loadNearby()
    }

    private func loadNearby() {
        guard let nearbyPoint, nearbySearch?.session == book.active?.id else { return }
        nearby = book.nearbyRoutes(at: nearbyPoint, online: nearbyOnline)
    }

    private func loadRoutes() {
        guard !path.isEmpty || searchAll else { routes = []; return }
        do { routes = try book.routes(inSubtree: path, mode: bouldering ? "Boulder" : "Outdoor") }
        catch { routes = []; book.error = error.localizedDescription }
    }

    private func choices(_ rows: [RouteChoice], filter: Bool = true) -> some View {
        ForEach(rows.filter {
            #if os(watchOS)
            !filter || name.isEmpty || rowNameMatches($0, name)
            #else
            !filter || name.isEmpty || rowNameMatches($0, name) || $0.grades.contains { $0.localizedCaseInsensitiveContains(name) }
            #endif
        }) { row in
            #if os(watchOS)
            NavigationLink {
                List {
                    VStack(alignment: .leading) {
                        Text(row.name).font(.headline)
                        Text(row.grades.joined(separator: " · ")).foregroundStyle(lime)
                    }
                    Button(bouldering ? "Select problem" : "Select route") {
                        finish(row)
                    }.tint(lime)
                    if let area = row.area, !area.isEmpty {
                        Text(area).font(.caption).foregroundStyle(.secondary)
                    }
                }
            } label: {
                ProblemLabel(row: row)
            }
            #else
            Button {
                if let onSelect { onSelect(row) } else { book.selectRoute(row) }
                dismiss()
            } label: { ProblemLabel(row: row) }
            #endif
        }
    }
}

private func rowNameMatches(_ row: RouteChoice, _ query: String) -> Bool {
    row.name.localizedCaseInsensitiveContains(query)
}

private struct RouteSearch: ViewModifier {
    let bouldering: Bool
    @Binding var query: String

    func body(content: Content) -> some View {
        if bouldering { content }
        else {
            #if os(watchOS)
            content.searchable(text: $query, prompt: "Route name")
            #else
            content.searchable(text: $query, prompt: "Route or grade")
            #endif
        }
    }
}
