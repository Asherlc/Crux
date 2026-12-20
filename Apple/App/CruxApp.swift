import SwiftUI
import CruxCore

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
                        .onChange(of: scenePhase) {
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
    @AppStorage("automaticClimbs") private var automatic = false
    @AppStorage("healthWorkouts") private var health = false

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
            VStack(alignment: .leading, spacing: 4) {
                #if os(iOS)
                Label("Apple Watch", systemImage: "applewatch")
                #else
                Label("iPhone", systemImage: "iphone")
                #endif
                Text("\(live.title) · \(live.phase.capitalized)").bold().foregroundStyle(lime)
                Text("\(live.sends)/\(live.routes) sent  \(live.grade ?? "")")
                if live.phase == "paused" {
                    Text(Duration.milliseconds(live.elapsed).formatted(.time(pattern: .minuteSecond)))
                } else {
                    Text(live.updated.addingTimeInterval(-Double(live.elapsed) / 1000), style: .timer)
                        .monospacedDigit()
                }
                if let pulse = live.pulse { Text("\(Int(pulse)) bpm") }
                Text("Updated \(live.updated, style: .relative) ago").font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(slate, in: RoundedRectangle(cornerRadius: 16))
        }
        #if os(iOS)
        Image(systemName: "mountain.2.fill")
            .resizable().scaledToFit().frame(height: 72)
            .foregroundStyle(lime)
            .padding(.vertical, 20)
        Text("Start a session").font(.title2.bold())
        #endif
        action("Bouldering", "figure.climbing", primary: true) {
            Task { await book.start("Boulder", automatic: automatic, health: health) }
        }
        action("Indoor lead", "mountain.2.fill") {
            Task { await book.start("Indoor", automatic: automatic, health: health) }
        }
        Toggle("Auto detect", isOn: $automatic)
        Toggle("Apple Health", isOn: $health)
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
                    Text("\(entry.totals.sends) of \(entry.totals.routes) sent")
                        .font(.subheadline).foregroundStyle(lime)
                }
                .padding(12)
                .background(slate, in: RoundedRectangle(cornerRadius: 16))
            }
        }
    }

    @ViewBuilder private func session(_ entry: Entry) -> some View {
        let record = entry.session
        let paused = record.phase == "paused"
        HStack {
            Text(paused ? "Paused" : record.current == nil ? "Rest" : "Climbing")
                .foregroundStyle(lime)
            Spacer()
            Text("\(entry.totals.sends)/\(entry.totals.routes) sent")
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
            if let current = record.current {
                let start = Date(timeIntervalSince1970: Double(current.startedAt + current.pausedMs) / 1000)
                HStack {
                    Text(current.grade).bold()
                    Spacer()
                    Text(timerInterval: start...Date.distantFuture, countsDown: false)
                        .monospacedDigit().multilineTextAlignment(.trailing)
                }
                .font(.title2).foregroundStyle(lime)
                ForEach(["Flash", "Redpoint", "Attempt"], id: \.self) { style in
                    action(style, style == "Attempt" ? "arrow.uturn.backward" : "checkmark", primary: style == "Flash") {
                        book.save { try $0.finishAttempt(entry.json, style: style, now: $1) }
                    }
                }
            } else {
                Picker("Grade", selection: $book.grade) {
                    ForEach(book.grades, id: \.self) { Text($0).tag($0) }
                }
                #if os(iOS)
                .pickerStyle(.wheel)
                .frame(height: 150)
                #else
                .pickerStyle(.navigationLink)
                #endif
                action("Climb \(book.grade)", "figure.climbing", primary: true) {
                    book.save { try $0.startAttempt(entry.json, grade: book.grade, now: $1) }
                }
            }
            action("Pause", "pause.fill") {
                book.save { try $0.pause(entry.json, now: $1) }
            }
            if let index = record.attempts.firstIndex(where: { $0.unreviewed == true }) {
                Text("Detected · \(record.attempts[index].grade)").font(.headline)
                ForEach(["Flash", "Redpoint", "Attempt", "Discard"], id: \.self) { style in
                    Button(style) {
                        guard let latest = book.active else { return }
                        book.save { core, _ in
                            try core.review(latest.json, index: index, style: style == "Discard" ? "discard" : style)
                        }
                    }
                    .buttonStyle(.bordered)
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
        if book.workout.recording {
            Label(book.pulse.map { "\(Int($0)) bpm" } ?? "Apple Health", systemImage: "heart.fill")
                .foregroundStyle(.pink)
        }
        if let status = book.sensorStatus, !paused { Text(status).font(.footnote).foregroundStyle(.secondary) }
        if let last = record.attempts.last {
            Text("Last climb  ·  \(last.grade)  \(last.style)").font(.footnote).foregroundStyle(.secondary)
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
