import SwiftUI
import CruxCore

struct TrainingView: View {
    @Bindable var book: Logbook
    @Environment(\.dismiss) private var dismiss
    @AppStorage("crux.calendar") private var calendarJSON = "{}"
    @AppStorage("crux.programs") private var programsJSON = "[]"
    @AppStorage("crux.activeProgram") private var activeProgramJSON = "null"
    @State private var preset = WorkoutPreset()
    @State private var name = "My workout"
    @State private var importText = ""
    @State private var scheduleDate = Date()
    @State private var scheduleStatus: String?
    @State private var scheduledChoice: String?
    @State private var libraryChoice: String?
    @State private var loadedWorkout: WorkoutItem?
    @State private var readOnlyPlan: String?
    @State private var replaceWorkout: String?
    @State private var library: [WorkoutItem] = []
    @AppStorage("training.library") private var libraryJSON = "[]"
    @State private var programName = "Four week base"
    @State private var programGoal = "Build consistent volume"
    @State private var programWeeks = 4
    @State private var programStart = Date()
    @State private var trainingWeekdays: Set<Int> = [2, 4, 6]
    @State private var programImport = ""
    @State private var programChoice: ProgramItem?
    @State private var replaceProgramJSON: String?

    var body: some View {
        Form {
            Section("Create or edit plan") {
                TextField("Workout name", text: $name)
                if readOnlyPlan != nil {
                    Text("Advanced plan · read-only. You can run it, save a copy under a new name, or reset to create a preset workout.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("Reset to create a preset workout") { readOnlyPlan = nil; loadedWorkout = nil; preset = WorkoutPreset(); name = "My workout" }
                } else {
                    Picker("Discipline", selection: $preset.discipline) {
                        ForEach(["lead", "top-rope", "boulder"], id: \.self) { Text($0.capitalized).tag($0) }
                    }
                    Picker("Grade", selection: $preset.grade) {
                        ForEach(climbingGrades, id: \.self) { Text($0).tag($0) }
                    }
                    Stepper("Climbs · \(preset.repetitions)", value: $preset.repetitions, in: 1...99)
                    Stepper("Rest · \(preset.restSeconds) sec", value: $preset.restSeconds, in: 0...900)
                    Stepper("Rounds · \(preset.rounds)", value: $preset.rounds, in: 1...10)
                }
                Button("Validate and start") { if let plan = currentPlan() { start(plan) } }
                Button(loadedWorkout != nil && workoutName == loadedWorkout?.name ? "Save changes" : "Save as new workout") {
                    guard let plan = currentPlan() else { return }
                    if workoutName == loadedWorkout?.name { replaceWorkout = plan }
                    else { editLibrary(workoutName, plan) }
                }
            }
            Section("Schedule") {
                DatePicker("Training date", selection: $scheduleDate, in: Date.now..., displayedComponents: .date)
                Button("Schedule this plan") { schedule() }
                if let scheduleStatus { Text(scheduleStatus).font(.footnote).foregroundStyle(.secondary) }
                ForEach(scheduled, id: \.id) { item in
                    HStack {
                        Text(item.date)
                        Spacer()
                        if !item.isHangboard {
                            Button("Run") { start(item.plan) }
                        }
                        Button { scheduledChoice = item.date } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityLabel("Workout actions")
                        .confirmationDialog(item.date, isPresented: Binding(
                            get: { scheduledChoice == item.date },
                            set: { if !$0 { scheduledChoice = nil } })) {
                            if !item.isHangboard { Button("Send to companion") { book.companion.sendPlan(item.plan, date: item.date) } }
                            Button("Remove", role: .destructive) { removeScheduled(item.date) }
                        }
                    }.buttonStyle(.borderless)
                }
            }
            Section("Multi-week program") {
                if let active = activeProgram {
                    Text("Active: \(active.name) · starts \(active.start)")
                    Button("Stop program", role: .destructive) { stopProgram() }
                } else {
                    Text("No active program").foregroundStyle(.secondary)
                }
                TextField("Program name", text: $programName)
                TextField("Week goal", text: $programGoal)
                Stepper("Weeks · \(programWeeks)", value: $programWeeks, in: 1...16)
                DatePicker("Program starts", selection: $programStart, in: Date.now..., displayedComponents: .date)
                ForEach(0..<7, id: \.self) { index in
                    let day = index + 1
                    let label = weekdayLabels[index]
                    Toggle(label, isOn: Binding(get: { trainingWeekdays.contains(day) }, set: { enabled in
                        if enabled { trainingWeekdays.insert(day) } else { trainingWeekdays.remove(day) }
                    }))
                }
                Button("Save authored program") { authorProgram() }
                Button("Start authored program") { authorAndStart(replace: false) }
                if activeProgram != nil { Button("Replace active program", role: .destructive) { authorAndStart(replace: true) } }
                if !programs.isEmpty {
                    ForEach(programs, id: \.name) { item in
                        HStack {
                            VStack(alignment: .leading) { Text(item.name); Text("\(item.weeks) weeks").font(.caption).foregroundStyle(.secondary) }
                            Spacer()
                            if !item.hasHangboard { Button("Start") { startProgram(item.json, replace: false) } }
                            if activeProgram != nil && !item.hasHangboard { Button("Replace") { requestReplacement(item.json) } }
                            Button { programChoice = item } label: { Image(systemName: "ellipsis.circle") }
                                .confirmationDialog(item.name, isPresented: Binding(
                                    get: { programChoice?.name == item.name },
                                    set: { if !$0 { programChoice = nil } })) {
                                    Button("Remove", role: .destructive) { removeProgram(item.name) }
                                }
                        }.buttonStyle(.borderless)
                    }
                }
                #if os(iOS)
                TextField("Paste program JSON to import", text: $programImport, axis: .vertical)
                Button("Import programs") { importPrograms() }
                ShareLink(item: programsJSON) { Label("Export programs", systemImage: "square.and.arrow.up") }
                #endif
                if let error = book.error { Text(error).font(.caption).foregroundStyle(.red) }
            }
            Section("Next 14 days") {
                ForEach(programDays, id: \.date) { item in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(item.date).bold()
                            Text(item.summary).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let plan = item.plan {
                            if !item.isHangboard {
                                Button("Run") { start(plan) }
                                Button("Send") { book.companion.sendPlan(plan, name: item.name, date: item.date) }
                            }
                        }
                    }.buttonStyle(.borderless)
                }
            }
            if let status = book.companion.status { Text(status).font(.caption) }
            Section("Library") {
                if library.isEmpty { Text("No saved workouts.").foregroundStyle(.secondary) }
                ForEach(library, id: \.name) { item in
                    HStack {
                        Button(item.name) { selectWorkout(item) }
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
        .onChange(of: preset.discipline) { updateGradeChoices() }
        .alert("Crux", isPresented: Binding(get: { book.error != nil }, set: { if !$0 { book.error = nil } })) {
            Button("OK") { book.error = nil }
        } message: { Text(book.error ?? "") }
        .confirmationDialog("Replace the active program?", isPresented: Binding(
            get: { replaceProgramJSON != nil }, set: { if !$0 { replaceProgramJSON = nil } })) {
            Button("Replace program", role: .destructive) {
                if let raw = replaceProgramJSON { startProgram(raw, replace: true) }
                replaceProgramJSON = nil
            }
            Button("Cancel", role: .cancel) { replaceProgramJSON = nil }
        }
        .confirmationDialog("Replace this saved workout?", isPresented: Binding(get: { replaceWorkout != nil }, set: { if !$0 { replaceWorkout = nil } })) {
            Button("Replace workout", role: .destructive) {
                if let plan = replaceWorkout, let original = loadedWorkout {
                    editLibrary(original.name, plan, replace: true)
                }
                replaceWorkout = nil
            }
            Button("Cancel", role: .cancel) { replaceWorkout = nil }
        } message: { Text("Replace \(loadedWorkout?.name ?? "this workout") with your edited plan?") }
    }

    private func start(_ raw: String) {
        guard let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8)), !isHangboardPlan(value) else { book.error = "Hangboard workouts are no longer supported."; return }
        guard book.active == nil else { book.error = "Finish the active session before starting another."; return }
        Task {
            await book.startTraining(raw)
            if book.active != nil { dismiss() }
        }
    }

    private var workoutName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func isHangboardPlan(_ value: Any) -> Bool {
        guard let object = value as? [String: Any],
              let exercises = object["exercises"] as? [[String: Any]] else { return false }
        return exercises.contains { ($0["discipline"] as? String)?.lowercased() == "hangboard" }
    }

    private func isHangboardProgram(_ object: [String: Any]) -> Bool {
        guard let weeks = object["weeks"] as? [[String: Any]] else { return false }
        return weeks.contains { week in
            guard let days = week["days"] as? [Any] else { return false }
            return days.contains { day in
                guard let row = day as? [String: Any], let plan = row["plan"] else { return false }
                return isHangboardPlan(plan)
            }
        }
    }

    private func editLibrary(_ name: String, _ plan: String?, replace: Bool = false) {
        do {
            if replace {
                let current = try libraryItems().first { $0.name == name }
                guard let current, current.plan == loadedWorkout?.plan else {
                    book.error = "This workout changed since you opened it. Reload it before replacing it."
                    return
                }
            }
            libraryJSON = try book.core.editLibrary(libraryJSON, name: name, plan: plan, replace: replace)
            if plan != nil, let saved = try libraryItems().first(where: { $0.name == name }) {
                selectWorkout(saved)
            } else if plan == nil, loadedWorkout?.name == name {
                loadedWorkout = nil
                readOnlyPlan = nil
            }
        } catch { book.error = error.localizedDescription }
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

    private func authorProgram() {
        guard let raw = authoredProgram() else { return }
        do { programsJSON = try book.core.saveTrainingProgram(programsJSON, program: raw) }
        catch { book.error = error.localizedDescription }
    }

    private func authorAndStart(replace: Bool) {
        guard let raw = authoredProgram() else { return }
        if replace { requestReplacement(raw) }
        else { startProgram(raw, replace: false) }
    }

    private func authoredProgram() -> String? {
        guard let plan = currentPlan(),
              let planValue = try? JSONSerialization.jsonObject(with: Data(plan.utf8)) else { return nil }
        let weeks = (0..<programWeeks).map { _ in
            let days: [Any] = (1...7).map { index in
                trainingWeekdays.contains(index)
                    ? ["name": weekdayLabels[index - 1], "plan": planValue] as Any
                    : NSNull()
            }
            return ["goal": programGoal, "days": days] as [String: Any]
        }
        do {
            let raw = String(decoding: try JSONSerialization.data(withJSONObject: ["name": programName, "description": "", "weeks": weeks]), as: UTF8.self)
            return try book.core.validateTrainingProgram(raw)
        } catch { book.error = error.localizedDescription; return nil }
    }

    private func startProgram(_ raw: String, replace: Bool) {
        guard let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any], !isHangboardProgram(value) else { book.error = "Programs with hangboard workouts can’t be started."; return }
        do {
            activeProgramJSON = try book.core.startTrainingProgram(activeProgramJSON, program: raw,
                date: localDay(programStart), replace: replace)
        } catch { book.error = error.localizedDescription }
    }

    private func requestReplacement(_ raw: String) { replaceProgramJSON = raw }

    private func stopProgram() {
        do { activeProgramJSON = try book.core.stopTrainingProgram(activeProgramJSON) }
        catch { book.error = error.localizedDescription }
    }

    private func removeProgram(_ name: String) {
        do { programsJSON = try book.core.removeTrainingProgram(programsJSON, name: name) }
        catch { book.error = error.localizedDescription }
    }

    private func importPrograms() {
        do {
            let object = try JSONSerialization.jsonObject(with: Data(programImport.utf8))
            if let value = object as? [String: Any], value["weeks"] != nil {
                let program = try book.core.validateTrainingProgram(programImport)
                programsJSON = try book.core.saveTrainingProgram(programsJSON, program: program)
            } else {
                let incoming = try book.core.trainingPrograms(programImport)
                let oldRows = try JSONSerialization.jsonObject(with: Data(programsJSON.utf8)) as? [[String: Any]] ?? []
                let newRows = try JSONSerialization.jsonObject(with: Data(incoming.utf8)) as? [[String: Any]] ?? []
                let combined = String(decoding: try JSONSerialization.data(withJSONObject: oldRows + newRows), as: UTF8.self)
                programsJSON = try book.core.trainingPrograms(combined)
            }
            programImport = ""
        } catch { book.error = error.localizedDescription }
    }

    private var programs: [ProgramItem] {
        guard let validated = try? book.core.trainingPrograms(programsJSON),
              let rows = try? JSONSerialization.jsonObject(with: Data(validated.utf8)) as? [[String: Any]] else { return [] }
        return rows.compactMap { row in
            guard let name = row["name"] as? String, let weeks = row["weeks"] as? [[String: Any]],
                  let data = try? JSONSerialization.data(withJSONObject: row),
                  let json = String(data: data, encoding: .utf8) else { return nil }
            return ProgramItem(name: name, weeks: weeks.count, json: json, hasHangboard: isHangboardProgram(row))
        }
    }

    private var activeProgram: ActiveProgram? {
        guard let raw = try? book.core.activeTrainingProgram(activeProgramJSON),
              let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let start = value["start"] as? String, let program = value["program"] as? [String: Any],
              let name = program["name"] as? String else { return nil }
        return ActiveProgram(name: name, start: start)
    }

    private var programDays: [ProgramDayItem] {
        let today = localDay(Date())
        return (0..<14).compactMap { offset in
            guard let date = try? book.core.trainingProgramDate(today, offset: offset),
                  let raw = try? book.core.scheduledProgramDay(activeProgramJSON, calendar: calendarJSON, date: date),
                  let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
                  let name = value["name"] as? String else { return nil }
            let plan: String?
            if let planValue = value["plan"], let data = try? JSONSerialization.data(withJSONObject: planValue) {
                plan = String(data: data, encoding: .utf8)
            } else { plan = nil }
            let oneOff = name == "Scheduled workout"
            let week = value["week"] as? Int
            let goal = value["goal"] as? String
            let summary = oneOff ? "One-off workout" : [week.map { "Week \($0)" }, goal, plan == nil ? "Rest" : name].compactMap { $0 }.joined(separator: " · ")
            return ProgramDayItem(date: date, name: name, summary: summary, plan: plan, isHangboard: value["plan"].map(isHangboardPlan) ?? false)
        }
    }

    private var weekdayLabels: [String] { (1...7).map { "Day \($0)" } }

    private func loadLibrary() {
        do { library = try libraryItems() }
        catch { book.error = error.localizedDescription }
    }

    private func libraryItems() throws -> [WorkoutItem] {
        let validated = try book.core.trainingLibrary(libraryJSON)
        let rows = try JSONSerialization.jsonObject(with: Data(validated.utf8)) as? [[String: Any]] ?? []
        return try rows.compactMap { row in
            guard let name = row["name"] as? String, let value = row["plan"], !isHangboardPlan(value) else { return nil }
            let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
            return WorkoutItem(name: name, plan: String(decoding: data, as: UTF8.self))
        }
    }

    private var climbingGrades: [String] {
        guard let choices = try? book.core.choices(mode: "Indoor", discipline: preset.discipline),
              let system = choices.systems.first else { return [preset.grade] }
        return choices.grades[system] ?? [preset.grade]
    }

    private func updateGradeChoices() {
        if !climbingGrades.contains(preset.grade) { preset.grade = climbingGrades.first ?? preset.grade }
    }

    private func currentPlan() -> String? {
        if let readOnlyPlan { return readOnlyPlan }
        do { return try preset.plan(core: book.core) }
        catch { book.error = error.localizedDescription; return nil }
    }

    private func selectWorkout(_ item: WorkoutItem) {
        loadedWorkout = item
        name = item.name
        if let editable = WorkoutPreset(validatedPlan: item.plan, core: book.core) {
            preset = editable
            readOnlyPlan = nil
        } else {
            readOnlyPlan = item.plan
        }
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
            return ScheduledItem(date: date, plan: plan, isHangboard: isHangboardPlan(value))
        }
    }
}

private struct WorkoutItem { let name, plan: String }
private struct ScheduledItem { let date, plan: String; let isHangboard: Bool; var id: String { date } }
private struct ProgramItem { let name: String; let weeks: Int; let json: String; let hasHangboard: Bool }
private struct ActiveProgram { let name, start: String }
private struct ProgramDayItem { let date, name, summary: String; let plan: String?; let isHangboard: Bool }

@MainActor
struct WorkoutPreset {
    var restSeconds = 90
    var repetitions = 6
    var rounds = 3
    var discipline = "lead"
    var grade = "5.8"
    private var category: String?
    private var description: String?

    init() {}

    init?(validatedPlan raw: String, core: CruxCore) {
        guard let object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let exercises = object["exercises"] as? [[String: Any]], exercises.count == 1,
              let exercise = exercises.first, let mode = exercise["discipline"] as? String,
              let count = object["rounds"] as? Int, let reps = exercise["reps"] as? Int,
              let rest = exercise["restSeconds"] as? Int else { return nil }
        rounds = count
        repetitions = reps
        restSeconds = rest
        category = exercise["category"] as? String
        description = object["description"] as? String
        guard mode != "hangboard", let value = exercise["grade"] as? String else { return nil }
        discipline = mode
        grade = value
        // Only expose controls if they can reproduce every setting in the validated plan.
        guard let rebuilt = try? plan(core: core),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
              Data(rebuilt.utf8) == data else { return nil }
    }

    func plan(core: CruxCore) throws -> String {
        var exercise: [String: Any] = ["restSeconds": restSeconds, "reps": repetitions]
        exercise["category"] = category
        let choices = try core.choices(mode: "Indoor", discipline: discipline)
        guard let system = choices.systems.first, choices.grades[system]?.contains(grade) == true else {
            throw CocoaError(.coderInvalidValue)
        }
        exercise["discipline"] = discipline
        exercise["system"] = system
        exercise["grade"] = grade
        exercise["climbSeconds"] = 0
        exercise["offset"] = 0
        var object: [String: Any] = ["exercises": [exercise], "rounds": rounds]
        object["description"] = description
        return String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]), as: UTF8.self)
    }
}
