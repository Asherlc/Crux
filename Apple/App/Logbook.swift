import CruxCore
import Foundation
import Observation

// Decode just the fields needed for display. Always write the complete core record.
struct Session: Decodable {
    struct Attempt: Decodable {
        let grade, style: String
        let duration: Int64
        let unreviewed: Bool?
        let falls: Int?
    }

    struct Current: Decodable {
        let grade: String
        let startedAt, pausedMs: Int64
    }

    let mode, phase, system: String
    let startedAt, pausedMs: Int64
    let current: Current?
    let attempts: [Attempt]
    let auto, appleHealth: Bool?
    let appleAltitude: Double?
    let grade: String?
    let pauses: [[Int64]]?
    let finishedAt: Int64?
}

struct Entry: Identifiable {
    let json: String
    let session: Session
    let totals: Totals

    var id: Int64 { session.startedAt }
    var date: Date { Date(timeIntervalSince1970: Double(id) / 1000) }
    var title: String { session.mode == "Boulder" ? "Bouldering" : "Indoor lead" }

    @MainActor
    init(_ json: String, core: CruxCore) throws {
        self.json = json
        session = try JSONDecoder().decode(Session.self, from: Data(json.utf8))
        totals = try core.totals(json, now: milliseconds())
    }
}

func milliseconds() -> Int64 {
    Int64(Date().timeIntervalSince1970 * 1000)
}

@MainActor @Observable
final class Logbook {
    private let core: CruxCore
    private let directory: URL
    let workout = Workout()
    private let sensors = Sensors()
    let companion = Companion()
    private var lastWrite: Int64 = 0
    private(set) var starting = false
    private(set) var pulse: Double?
    private(set) var sensorStatus: String?
    private(set) var active: Entry?
    private(set) var history: [Entry] = []
    private(set) var grades: [String] = []
    var grade = ""
    var error: String?

    init(directory: URL = URL.applicationSupportDirectory.appending(path: "Sessions")) throws {
        self.directory = directory
        core = try CruxCore()
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        let urls = try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        for url in urls where url.pathExtension == "json" {
            do {
                let entry = try Entry(String(contentsOf: url, encoding: .utf8), core: core)
                if entry.session.phase == "finished" {
                    history.append(entry)
                } else {
                    try selectGrades(for: entry)
                    active = entry
                }
            } catch {
                self.error = "Couldn’t open \(url.lastPathComponent). The file was left intact."
            }
        }
        history.sort { $0.id > $1.id }
    }

    private func selectGrades(for entry: Entry) throws {
        grades = try core.grades(system: entry.session.system)
        grade = entry.session.current?.grade ?? entry.session.grade ?? entry.session.attempts.last?.grade ?? grades.first ?? ""
    }

    func connect() {
        workout.onError = { [weak self] message in self?.error = message }
        workout.onPulse = { [weak self] rate in self?.sample(heartRate: rate) }
        workout.onPause = { [weak self] paused in
            guard let self, let active, (active.session.phase == "paused") != paused else { return }
            save { try paused ? $0.pause(active.json, now: $1) : $0.resume(active.json, now: $1) }
        }
        sensors.onSample = { [weak self] height, motion in self?.sample(altitude: height, motion: motion) }
        sensors.onError = { [weak self] message in self?.sensorStatus = message }
        companion.activate(book: self)
        guard let active else { return }
        if active.session.phase != "paused" { startSensors(active) }
        if active.session.appleHealth == true {
            starting = true
            Task {
                await workout.start(active.date, recovering: true, paused: active.session.phase == "paused")
                starting = false
            }
        }
    }

    func start(_ mode: String, automatic: Bool, health: Bool) async {
        guard !starting, !workout.busy, active == nil else { return }
        starting = true
        defer { starting = false }
        var allowed = health
        if health {
            do { try await workout.authorize() }
            catch {
                allowed = false
                self.error = "Apple Health unavailable. Recording locally. \(error.localizedDescription)"
            }
        }
        save { try $0.start(mode: mode, now: $1, automatic: automatic, health: allowed) }
        if let active, allowed { await workout.start(active.date, recovering: false, paused: false) }
    }

    private func startSensors(_ entry: Entry) {
        guard entry.session.auto == true else { return }
        sensorStatus = "Waiting for altitude…"
        sensors.start(previousAltitude: entry.session.appleAltitude)
    }

    func sample(altitude: Double? = nil, motion: [[Double]] = [], heartRate: Double? = nil) {
        guard let active, active.session.phase != "paused" else { return }
        if let heartRate { pulse = heartRate }
        if altitude != nil { sensorStatus = "Auto detection on" }
        save(sample: true) { try $0.sample(active.json, now: $1, grade: grade, altitude: altitude,
                                           heartRate: heartRate, motion: motion) }
    }

    private func url(_ id: Int64) -> URL { directory.appending(path: "\(id).json") }

    private func write(_ entry: Entry) throws {
        try entry.json.write(to: url(entry.id), atomically: true, encoding: .utf8)
        lastWrite = milliseconds()
    }

    func checkpoint() {
        guard let active else { return }
        do { try write(active) } catch { self.error = error.localizedDescription }
    }

    // Every transition is durable. Coalesce sensor-only writes to save battery.
    func save(sample: Bool = false, _ action: (CruxCore, Int64) throws -> String) {
        do {
            let now = milliseconds()
            let entry = try Entry(action(core, now), core: core)
            let oldPhase = active?.session.phase
            let phase = entry.session.phase
            if active == nil { try selectGrades(for: entry) }
            let persist = !sample || oldPhase != phase || now - lastWrite >= 15000
            if persist { try write(entry) }
            if phase == "finished" {
                history.insert(entry, at: 0)
                active = nil
                sensors.stop()
                sensorStatus = nil
                pulse = nil
                workout.stop(at: Date(timeIntervalSince1970: Double(now) / 1000), pauses: entry.session.pauses ?? [])
                companion.send(url(entry.id))
            } else {
                active = entry
                if phase == "paused" {
                    sensors.stop()
                    pulse = nil
                    workout.setPaused(true)
                } else if oldPhase == nil || oldPhase == "paused" {
                    startSensors(entry)
                    if oldPhase != nil { workout.setPaused(false) }
                }
            }
            if persist { companion.publish(active, pulse: pulse) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func resend(_ entry: Entry) { companion.send(url(entry.id), manual: true) }

    func receive(_ json: String) throws {
        let entry = try Entry(json, core: core)
        guard entry.session.phase == "finished", let end = entry.session.finishedAt,
              end >= entry.id, entry.session.current == nil else { throw CocoaError(.fileReadCorruptFile) }
        if let previous = history.first(where: { $0.id == entry.id }), previous.json == json { return }
        // A received session must never overwrite a local recording, even on an ID collision.
        try Data(json.utf8).write(to: url(entry.id), options: .withoutOverwriting)
        history.insert(entry, at: 0)
        history.sort { $0.id > $1.id }
    }
}
