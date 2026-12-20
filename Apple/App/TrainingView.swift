import SwiftUI
import CruxCore

struct TrainingView: View {
    @Bindable var book: Logbook
    @Environment(\.dismiss) private var dismiss
    @AppStorage("crux.calendar") private var calendarJSON = "{}"
    @State private var preset = "Hangboard"
    @State private var holdName = "20 mm edge"
    @State private var hangSeconds = 7
    @State private var restSeconds = 53
    @State private var repetitions = 6
    @State private var rounds = 3
    @State private var discipline = "lead"
    @State private var grade = "5.8"
    @State private var name = "My workout"
    @State private var importText = ""
    @State private var scheduleDate = Date()
    @State private var scheduleStatus: String?
    @State private var scheduledChoice: String?
    @State private var libraryChoice: String?
    @State private var loadedPlan: String?
    @State private var library: [WorkoutItem] = []
    @AppStorage("training.library") private var libraryJSON = "[]"

    var body: some View {
        Form {
            Section("Create or edit plan") {
                TextField("Workout name", text: $name)
                Picker("Workout type", selection: $preset) {
                    Text("Hangboard").tag("Hangboard")
                    Text("Climbing").tag("Climbing")
                }
                if preset == "Hangboard" {
                    TextField("Hold name", text: $holdName)
                    Stepper("Hang · \(hangSeconds) sec", value: $hangSeconds, in: 1...3600)
                    Stepper("Rest · \(restSeconds) sec", value: $restSeconds, in: 0...900)
                    Stepper("Repetitions · \(repetitions)", value: $repetitions, in: 1...99)
                    Stepper("Rounds · \(rounds)", value: $rounds, in: 1...10)
                } else {
                    Picker("Discipline", selection: $discipline) {
                        ForEach(["lead", "top-rope", "boulder"], id: \.self) { Text($0.capitalized).tag($0) }
                    }
                    Picker("Grade", selection: $grade) {
                        ForEach(climbingGrades, id: \.self) { Text($0).tag($0) }
                    }
                    Stepper("Climbs · \(repetitions)", value: $repetitions, in: 1...99)
                    Stepper("Rest · \(restSeconds) sec", value: $restSeconds, in: 0...900)
                    Stepper("Rounds · \(rounds)", value: $rounds, in: 1...10)
                }
                if loadedPlan != nil { Text("Loaded validated library plan").font(.caption).foregroundStyle(.secondary) }
                Button("Validate and start") { if let plan = currentPlan() { start(plan) } }
                Button("Save to library") { if let plan = currentPlan() { editLibrary(name, plan) } }
            }
            Section("Schedule") {
                DatePicker("Training date", selection: $scheduleDate, in: Date.now..., displayedComponents: .date)
                Button("Schedule this plan") { schedule() }
                if let scheduleStatus { Text(scheduleStatus).font(.footnote).foregroundStyle(.secondary) }
                ForEach(scheduled, id: \.id) { item in
                    HStack {
                        Text(item.date)
                        Spacer()
                        Button("Run") { start(item.plan) }
                        Button { scheduledChoice = item.date } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityLabel("Workout actions")
                        .confirmationDialog(item.date, isPresented: Binding(
                            get: { scheduledChoice == item.date },
                            set: { if !$0 { scheduledChoice = nil } })) {
                            Button("Send to companion") { book.companion.sendPlan(item.plan, date: item.date) }
                            Button("Remove", role: .destructive) { removeScheduled(item.date) }
                        }
                    }.buttonStyle(.borderless)
                }
            }
            if let status = book.companion.status { Text(status).font(.caption) }
            Section("Library") {
                if library.isEmpty { Text("No saved workouts.").foregroundStyle(.secondary) }
                ForEach(library, id: \.name) { item in
                    HStack {
                        Button(item.name) { name = item.name; loadedPlan = item.plan }
                        Spacer()
                        Button("Run") { start(item.plan) }
                        Button { libraryChoice = item.name } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityLabel("Workout actions")
                        .confirmationDialog(item.name, isPresented: Binding(
                            get: { libraryChoice == item.name },
                            set: { if !$0 { libraryChoice = nil } })) {
                            Button("Send to companion") { book.companion.sendPlan(item.plan, name: item.name) }
                            Button("Remove", role: .destructive) { editLibrary(item.name, nil) }
                        }
                    }.buttonStyle(.borderless)
                }
                #if os(iOS)
                TextField("Paste Crux workout library JSON", text: $importText, axis: .vertical)
                Button("Import library") { importLibrary() }
                #endif
            }
        }
        .navigationTitle("Training")
        .task { loadLibrary(); updateGradeChoices() }
        .onChange(of: libraryJSON) { loadLibrary() }
        .onChange(of: discipline) { loadedPlan = nil; updateGradeChoices() }
        .onChange(of: preset) { loadedPlan = nil }
        .onChange(of: holdName) { loadedPlan = nil }
        .onChange(of: hangSeconds) { loadedPlan = nil }
        .onChange(of: restSeconds) { loadedPlan = nil }
        .onChange(of: repetitions) { loadedPlan = nil }
        .onChange(of: rounds) { loadedPlan = nil }
        .onChange(of: grade) { loadedPlan = nil }
        .alert("Crux", isPresented: Binding(get: { book.error != nil }, set: { if !$0 { book.error = nil } })) {
            Button("OK") { book.error = nil }
        } message: { Text(book.error ?? "") }
    }

    private func start(_ raw: String) {
        guard book.active == nil else { book.error = "Finish the active session before starting another."; return }
        Task {
            await book.startTraining(raw)
            if book.active != nil { dismiss() }
        }
    }

    private func editLibrary(_ name: String, _ plan: String?) {
        do { libraryJSON = try book.core.editLibrary(libraryJSON, name: name, plan: plan) }
        catch { book.error = error.localizedDescription }
    }

    private func schedule() {
        guard let plan = currentPlan() else { return }
        do {
            calendarJSON = try book.core.scheduleTraining(calendarJSON, date: localDay(scheduleDate), plan: plan)
            scheduleStatus = "Scheduled for \(localDay(scheduleDate))."
        } catch { book.error = error.localizedDescription }
    }

    private func removeScheduled(_ date: String) {
        do { calendarJSON = try book.core.clearTrainingSchedule(calendarJSON, date: date) }
        catch { book.error = error.localizedDescription }
    }

    private func importLibrary() {
        do {
            let incoming = try book.core.trainingLibrary(importText)
            let existing = try JSONSerialization.jsonObject(with: Data(libraryJSON.utf8)) as? [[String: Any]] ?? []
            let rows = try JSONSerialization.jsonObject(with: Data(incoming.utf8)) as? [[String: Any]] ?? []
            let combined = try JSONSerialization.data(withJSONObject: existing + rows)
            let validated = try book.core.trainingLibrary(String(decoding: combined, as: UTF8.self))
            libraryJSON = validated
            importText = ""
        } catch { book.error = error.localizedDescription }
    }

    private func loadLibrary() {
        do {
            let validated = try book.core.trainingLibrary(libraryJSON)
            let rows = try JSONSerialization.jsonObject(with: Data(validated.utf8)) as? [[String: Any]] ?? []
            library = rows.compactMap { row in
                guard let name = row["name"] as? String, let value = row["plan"],
                      let data = try? JSONSerialization.data(withJSONObject: value),
                      let plan = String(data: data, encoding: .utf8) else { return nil }
                return WorkoutItem(name: name, plan: plan)
            }
        } catch { book.error = error.localizedDescription }
    }

    private var climbingGrades: [String] {
        guard let choices = try? book.core.choices(mode: "Indoor", discipline: discipline),
              let system = choices.systems.first else { return [grade] }
        return choices.grades[system] ?? [grade]
    }

    private func updateGradeChoices() {
        if !climbingGrades.contains(grade) { grade = climbingGrades.first ?? grade }
    }

    private func currentPlan() -> String? {
        if let loadedPlan { return loadedPlan }
        do {
            let exercise: [String: Any]
            if preset == "Hangboard" {
                exercise = ["discipline": "hangboard", "name": holdName, "climbSeconds": hangSeconds,
                    "restSeconds": restSeconds, "reps": repetitions]
            } else {
                let choices = try book.core.choices(mode: "Indoor", discipline: discipline)
                guard let system = choices.systems.first else { return nil }
                exercise = ["discipline": discipline, "system": system, "grade": grade,
                    "reps": repetitions, "restSeconds": restSeconds, "climbSeconds": 0, "offset": 0]
            }
            return String(data: try JSONSerialization.data(withJSONObject: ["exercises": [exercise], "rounds": rounds]), encoding: .utf8)
        } catch { book.error = error.localizedDescription; return nil }
    }


    private func localDay(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 1, parts.month ?? 1, parts.day ?? 1)
    }

    private var scheduled: [ScheduledItem] {
        guard let validated = try? book.core.trainingCalendar(calendarJSON),
              let rows = try? JSONSerialization.jsonObject(with: Data(validated.utf8)) as? [String: Any] else { return [] }
        return rows.keys.sorted().compactMap { date in
            guard let value = rows[date], let data = try? JSONSerialization.data(withJSONObject: value),
                  let plan = String(data: data, encoding: .utf8) else { return nil }
            return ScheduledItem(date: date, plan: plan)
        }
    }
}

private struct WorkoutItem { let name, plan: String }
private struct ScheduledItem { let date, plan: String; var id: String { date } }
