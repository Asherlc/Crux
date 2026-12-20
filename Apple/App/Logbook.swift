import CruxCore
import CoreLocation
import Foundation
import Observation

// Decode just the fields needed for display. Always write the complete core record.
private struct AreaPack: Decodable { let name: String }
struct Session: Decodable {
    struct Attempt: Decodable {
        let grade: String?
        let style: String
        let routeName, beta: String?
        let duration: Int64
        let unreviewed: Bool?
        let falls: Int?
        let maxFallM: Double?
        let guidePitches: [Selection.Route.Pitch]?
        let pitchCount, routeIndex: Int?
        let ascentM: Double?
    }

    struct Current: Decodable {
        let grade: String
        let startedAt, pausedMs: Int64
    }

    let mode, phase, discipline: String
    let system: String?
    let startedAt, pausedMs: Int64
    let current: Current?
    let attempts: [Attempt]
    let auto, appleHealth: Bool?
    let appleAltitude: Double?
    let grade: String?
    let pauses: [[Int64]]?
    struct GPS: Decodable { let start: Point?; let pins: [Point]?; let trail: [Point]? }
    struct Point: Decodable, Identifiable { let lat, lon: Double; var id: String { "\(lat),\(lon)" } }
    let gps: GPS?
    let finishedAt: Int64?
    let lowTraverse, leadFalls, autoPitchFinish: Bool?
    let appleAlert: String?
    struct Selection: Decodable {
        struct Route: Decodable {
            struct Pitch: Decodable { let grade: String }
            let name: String
            let pitches: [Pitch]
        }
        let route: Route
        let routeIndex: Int?
    }
    let selectedRoute: Selection?
}

struct Period: Decodable, Identifiable {
    struct Grade: Decodable {
        let system, grade: String
        let sends, attempts: Int
        let styles: [String: Int]
    }
    let from, to: String
    let sessions, sends, attempts, holds: Int
    let climbMs, hangMs: Int64
    let grades: [Grade]
    let zoneLoad: Double?
    var id: String { from }
}

struct Entry: Identifiable {
    struct Excluded: Decodable, Identifiable { let key, style: String; let grade: String?; var id: String { key } }
    let json: String
    let session: Session
    let totals: Totals
    var notes = ""
    var effort: Double?
    var trainingExcluded = false
    var excluded: [Excluded] = []

    var id: Int64 { session.startedAt }
    var date: Date { Date(timeIntervalSince1970: Double(id) / 1000) }
    var title: String { session.mode == "Boulder" ? "Bouldering" : session.mode }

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
    let core: CruxCore
    private let directory: URL
    private let areaDirectory: URL
    let workout = Workout()
    let strap: HeartStrap
    private let sensors = Sensors()
    private let location = LocationRecorder()
    let companion = Companion()
    #if os(iOS)
    let fitTransfer: FITTransfer
    #endif
    private var lastWrite: Int64 = 0
    private(set) var starting = false
    private var foreground = false
    private(set) var pulse: Double?
    private(set) var pulseSource = "wrist"
    var strapOnly = UserDefaults.standard.bool(forKey: "strapOnly") {
        didSet {
            UserDefaults.standard.set(strapOnly, forKey: "strapOnly")
            if strapOnly && pulseSource != "strap" { pulse = nil }
        }
    }
    private(set) var sensorStatus: String?
    private(set) var locationStatus: String?
    var gpsEnabled = false {
        didSet {
            guard let active, ["Outdoor", "Boulder"].contains(active.session.mode) else { return }
            if !gpsEnabled { companion.setSharing(false) }
            if gpsEnabled && foreground && active.session.phase != "paused" { startLocation(active) }
            else { stopLocation() }
        }
    }
    private(set) var active: Entry?
    private(set) var history: [Entry] = []
    private(set) var areaPacks: [String] = []
    private(set) var nearbyRoutes: [RouteChoice] = []
    private var locationFilter = "{}"
    private var acceptedFix: CLLocation?
    private var freshFix: CLLocation? {
        guard foreground, gpsEnabled, let fix = acceptedFix, (0...15).contains(-fix.timestamp.timeIntervalSinceNow) else { return nil }
        return fix
    }
    var areaNames: [String] { areaPacks.compactMap { (try? JSONDecoder().decode(AreaPack.self, from: Data($0.utf8)))?.name } }
    private(set) var grades: [String] = []
    private(set) var disciplines: [String] = []
    private(set) var systems: [String] = []
    private(set) var styles: [String] = []
    var grade = ""
    var error: String?
    var metricAlert: String?

    init(directory: URL = URL.applicationSupportDirectory.appending(path: "Sessions")) throws {
        self.directory = directory
        areaDirectory = directory.appending(path: "Areas", directoryHint: .isDirectory)
        core = try CruxCore()
        strap = HeartStrap { [core] in try? core.strapRate($0) }
        #if os(iOS)
        fitTransfer = FITTransfer(core: core, directory: directory)
        #endif
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        try files.createDirectory(at: areaDirectory, withIntermediateDirectories: true)
        for file in try files.contentsOfDirectory(at: areaDirectory, includingPropertiesForKeys: nil) where file.pathExtension == "json" {
            if let raw = try? String(contentsOf: file, encoding: .utf8), let checked = try? core.validateArea(raw) { areaPacks.append(checked) }
        }
        let urls = try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        for url in urls where url.pathExtension == "json" {
            do {
                let entry = try Entry(String(contentsOf: url, encoding: .utf8), core: core)
                if entry.session.phase == "finished" {
                    history.append(entry)
                    let edits = overlayURL(entry.id)
                    if files.fileExists(atPath: edits.path) {
                        let raw = try String(contentsOf: edits, encoding: .utf8)
                        history[history.count - 1] = try editedEntry(raw, id: entry.id)
                    }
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

    // Keep each set of corrections beside its immutable recording. The phone
    // history limit must not prevent new recordings or hide older Apple files.
    private func overlayURL(_ id: Int64) -> URL { directory.appending(path: "\(id).edits") }

    private func overlay(_ entry: Entry) throws -> String {
        let edits = overlayURL(entry.id)
        if FileManager.default.fileExists(atPath: edits.path) { return try String(contentsOf: edits, encoding: .utf8) }
        return try core.overlaySave("[]", session: String(contentsOf: url(entry.id), encoding: .utf8))
    }

    private func editedEntry(_ raw: String, id: Int64) throws -> Entry {
        struct Row: Decodable { let session, notes: String; let effort: Double?; let trainingExcluded: Bool; let excluded: [Entry.Excluded] }
        let rows = try JSONDecoder().decode([Row].self, from: Data(core.overlayRead(raw).utf8))
        guard rows.count == 1, let row = rows.first else { throw CocoaError(.fileReadCorruptFile) }
        var entry = try Entry(row.session, core: core)
        guard entry.id == id, entry.session.phase == "finished" else { throw CocoaError(.fileReadCorruptFile) }
        entry.notes = row.notes
        entry.effort = row.effort
        entry.trainingExcluded = row.trainingExcluded
        entry.excluded = row.excluded
        return entry
    }

    private func persistOverlay(_ raw: String, for entry: Entry) throws {
        guard let index = history.firstIndex(where: { $0.id == entry.id }) else { throw CocoaError(.fileNoSuchFile) }
        let updated = try editedEntry(raw, id: entry.id)
        try raw.write(to: overlayURL(entry.id), atomically: true, encoding: .utf8)
        history[index] = updated
    }

    func trends(unit: String, mode: String) throws -> [Period] {
        let sessions = history.filter { !$0.trainingExcluded }.map(\.json).joined(separator: ",")
        let json = try core.trends("[" + sessions + "]", unit: unit, mode: mode, now: milliseconds())
        return try JSONDecoder().decode([Period].self, from: Data(json.utf8))
    }

    func edit(_ entry: Entry, index: Int, grade: String, style: String, route: String, beta: String,
              falls: Int, pitches: Int, effort: Double?, climbExcluded: Bool, ascent: Double? = nil, longestFall: Double? = nil) {
        do {
            var raw = try overlay(entry)
            let key = try core.keyFor(raw, startedAt: entry.id, index: index)
            var changes: [String: Any] = ["style": style, "beta": beta, "excluded": climbExcluded]
            if let ascent { changes["ascentM"] = ascent }
            if let longestFall { changes["maxFallM"] = longestFall }
            if !grade.isEmpty { changes["grade"] = grade }
            if falls > 0 || entry.session.attempts[index].falls != nil { changes["falls"] = falls }
            if entry.session.mode == "Outdoor" { changes["pitchCount"] = pitches }
            raw = try core.overlayEdit(raw, startedAt: entry.id, key: key,
                changes: String(data: JSONSerialization.data(withJSONObject: changes), encoding: .utf8)!)
            raw = try core.overlayRoute(raw, startedAt: entry.id, index: entry.session.attempts[index].routeIndex ?? index, name: route)
            raw = try core.overlayEffort(raw, startedAt: entry.id, effort: effort.map { String($0) } ?? "")
            try persistOverlay(raw, for: entry)
        } catch { self.error = error.localizedDescription }
    }

    func exportURL(_ selected: Set<Int64>) throws -> URL {
        let sessions = history.filter { selected.contains($0.id) }.map(\.json).joined(separator: ",")
        let data = try core.exportSessions("[" + sessions + "]")
        let url = URL.temporaryDirectory.appending(path: "Crux-sessions.json")
        try data.write(to: url, atomically: true, encoding: .utf8)
        return url
    }

    func importActivities(_ raw: String) throws -> Int {
        let entries = try core.importSessions(raw).map { try Entry($0, core: core) }
        var seconds = Set(history.map { $0.id / 1000 })
        if let active { seconds.insert(active.id / 1000) }
        var added = 0
        defer { history.sort { $0.id > $1.id } }
        for entry in entries where seconds.insert(entry.id / 1000).inserted {
            try Data(entry.json.utf8).write(to: url(entry.id), options: .withoutOverwriting)
            history.append(entry)
            added += 1
        }
        return added
    }

    func setExcluded(_ entry: Entry, _ value: Bool) {
        do { try persistOverlay(core.overlayActivity(overlay(entry), startedAt: entry.id, excluded: value), for: entry) }
        catch { self.error = error.localizedDescription }
    }

    func editNotes(_ entry: Entry, _ notes: String) {
        do { try persistOverlay(core.overlayNotes(overlay(entry), startedAt: entry.id, notes: notes), for: entry) }
        catch { self.error = error.localizedDescription }
    }

    func restore(_ entry: Entry, key: String) {
        do {
            let raw = try core.overlayEdit(overlay(entry), startedAt: entry.id, key: key, changes: "{\"excluded\":false}")
            try persistOverlay(raw, for: entry)
        } catch { self.error = error.localizedDescription }
    }

    private func selectGrades(for entry: Entry) throws {
        if entry.session.mode == "Hangboard" { return }
        let choices = try core.choices(mode: entry.session.mode, discipline: entry.session.discipline)
        disciplines = choices.disciplines
        systems = choices.systems
        styles = choices.styles
        grades = choices.grades[entry.session.system ?? ""] ?? []
        grade = entry.session.current?.grade ?? entry.session.grade ?? entry.session.attempts.last?.grade ?? grades.first ?? ""
    }

    func connect() {
        workout.onError = { [weak self] message in self?.error = message }
        workout.onPulse = { [weak self] rate in
            guard let self else { return }
            if strapOnly { return }
            if let updatedAt = strap.updatedAt, Date().timeIntervalSince(updatedAt) < 5 { return }
            pulseSource = "wrist"; sample(heartRate: rate)
        }
        strap.onPulse = { [weak self] rate in
            guard let self else { return }
            if let rate { pulseSource = "strap"; sample(heartRate: rate) }
            else { pulse = nil; pulseSource = "wrist" }
        }
        workout.onPause = { [weak self] paused in
            guard let self, let active, (active.session.phase == "paused") != paused else { return }
            save { try paused ? $0.pause(active.json, now: $1) : $0.resume(active.json, now: $1) }
        }
        sensors.onSample = { [weak self] height, motion in self?.sample(altitude: height, motion: motion) }
        sensors.onError = { [weak self] message in self?.sensorStatus = message }
        location.onFix = { [weak self] fix in self?.recordLocation(fix) }
        location.onStatus = { [weak self] message in self?.locationStatus = message }
        companion.activate(book: self)
        #if os(iOS)
        fitTransfer.retryPending()
        #endif
        guard let active else { return }
        if active.session.phase != "paused" { startSensors(active); startLocation(active) }
        if active.session.appleHealth == true {
            starting = true
            Task {
                await workout.start(active.date, recovering: true, paused: active.session.phase == "paused", outdoor: active.session.mode == "Outdoor")
                starting = false
            }
        }
    }

    func setForeground(_ isForeground: Bool) {
        foreground = isForeground
        guard let active else { return }
        if isForeground {
            startLocation(active)
        } else {
            stopLocation()
        }
    }

    func startTraining(_ raw: String) async {
        let defaults = UserDefaults.standard
        let options = ["lowMoves": defaults.bool(forKey: "lowMoves"), "leadFalls": defaults.bool(forKey: "leadFalls")]
        do {
            let settings = String(decoding: try JSONEncoder().encode(options), as: UTF8.self)
            await start("Indoor", automatic: defaults.bool(forKey: "automaticClimbs"),
                        health: defaults.bool(forKey: "healthWorkouts"), settings: settings, plan: raw)
        } catch { self.error = error.localizedDescription }
    }

    func start(_ mode: String, automatic: Bool, health: Bool, settings: String = "{}", plan: String = "") async {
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
        metricAlert = nil
        save { core, now in
            let json = try core.start(mode: mode, now: now, automatic: automatic, health: allowed, settings: settings, plan: plan)
            return try core.configureMetrics(json, profile: MetricsSettings.profile(core))
        }
        if let active, allowed { await workout.start(active.date, recovering: false, paused: false, outdoor: active.session.mode == "Outdoor") }
    }

    func configure(discipline: String, system: String, grade: String) {
        guard let active else { return }
        save { try $0.configure(active.json, discipline: discipline, system: system, grade: grade, now: $1) }
        if let active = self.active { try? selectGrades(for: active) }
    }

    func setDiscipline(_ discipline: String) {
        guard let active, let choices = try? core.choices(mode: active.session.mode, discipline: discipline) else { return }
        let system = active.session.system.flatMap { choices.systems.contains($0) ? $0 : nil } ?? choices.systems.first ?? ""
        let nextGrade = choices.grades[system]?.first ?? ""
        configure(discipline: discipline, system: system, grade: nextGrade)
    }

    func setSystem(_ system: String) {
        guard let active, let choices = try? core.choices(mode: active.session.mode, discipline: active.session.discipline) else { return }
        configure(discipline: active.session.discipline, system: system, grade: choices.grades[system]?.first ?? "")
    }

    func settings(leadFalls: Bool, pitchAutoFinish: Bool, lowMoves: Bool) {
        guard let active else { return }
        save { try $0.settings(active.json, leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, lowMoves: lowMoves, now: $1) }
        if let active = self.active { startSensors(active) }
    }

    func falls(index: Int) throws -> [FallEvent] {
        guard let active else { return [] }
        return try core.falls(active.json, index: index)

    }

    func metrics(_ entry: Entry) -> [String] {
        let fix = freshFix.map { "{\"lat\":\($0.coordinate.latitude),\"lon\":\($0.coordinate.longitude),\"at\":\(Int64($0.timestamp.timeIntervalSince1970 * 1000))}" }
        return (try? core.metrics(entry.json, now: milliseconds(), grade: grade, fix: fix ?? "")) ?? []
    }

    func trainingProgress(_ entry: Entry) throws -> TrainingProgress? {
        try core.trainingProgress(entry.json, now: milliseconds())
    }

    private func startSensors(_ entry: Entry) {
        guard entry.session.mode != "Hangboard" else { return }
        sensorStatus = "Recording altitude…"
        sensors.start(previousAltitude: entry.session.appleAltitude)
    }

    private func startLocation(_ entry: Entry) {
        guard foreground, gpsEnabled, ["Outdoor", "Boulder"].contains(entry.session.mode), entry.session.phase != "paused" else { return }
        location.start()
    }

    private func recordLocation(_ fix: CLLocation) {
        guard let active, gpsEnabled, foreground, ["Outdoor", "Boulder"].contains(active.session.mode), active.session.phase != "paused",
              fix.timestamp >= active.date, fix.timestamp > (acceptedFix?.timestamp ?? .distantPast) else { return }
        do {
            let result = try core.filteredLocation(state: locationFilter, session: active.json,
                latitude: fix.coordinate.latitude, longitude: fix.coordinate.longitude, now: Int64(fix.timestamp.timeIntervalSince1970 * 1000))
            locationFilter = result.state
            guard result.accepted else { return }
        } catch { self.error = error.localizedDescription; return }
        acceptedFix = fix
        locationStatus = "GPS recording"
        let point = "{\"lat\":\(fix.coordinate.latitude),\"lon\":\(fix.coordinate.longitude),\"at\":\(Int64(fix.timestamp.timeIntervalSince1970 * 1000))}"
        save(sample: true) { core, _ in try core.recordTrace(active.json, point: point).json }
        refreshNearby(latitude: fix.coordinate.latitude, longitude: fix.coordinate.longitude)
    }

    func importArea(from url: URL) throws {
        let secured = url.startAccessingSecurityScopedResource(); defer { if secured { url.stopAccessingSecurityScopedResource() } }
        try importAreaData(String(contentsOf: url, encoding: .utf8), transfer: true)
    }

    func importAreaData(_ raw: String, transfer: Bool = false) throws {
        let checked = try core.validateArea(raw)
        guard !areaPacks.contains(checked) else { return }
        let target = areaDirectory.appending(path: UUID().uuidString + ".json")
        try checked.write(to: target, atomically: true, encoding: .utf8)
        areaPacks.append(checked)
        if transfer { companion.sendArea(target) }
        if let latest = freshFix { refreshNearby(latitude: latest.coordinate.latitude, longitude: latest.coordinate.longitude) }
    }

    private func refreshNearby(latitude: Double, longitude: Double) {
        guard active?.session.mode == "Outdoor" else { return }
        nearbyRoutes = (try? core.routes(areas: areaPacks, latitude: latitude, longitude: longitude)) ?? []
    }

    func selectRoute(_ route: RouteChoice?) {
        guard let active, active.session.phase == "rest" else { return }
        save { core, _ in try core.selectRoute(active.json, route: route?.json ?? "") }
    }

    private func stopLocation() {
        location.stop()
        acceptedFix = nil
        locationFilter = "{}"
        locationStatus = nil
        nearbyRoutes = []
    }

    func pinCurrentLocation() {
        guard let fix = freshFix, let active, active.session.phase != "paused" else {
            locationStatus = "Waiting for a recent GPS fix"
            return
        }
        let point = "{\"lat\":\(fix.coordinate.latitude),\"lon\":\(fix.coordinate.longitude),\"at\":\(Int64(fix.timestamp.timeIntervalSince1970 * 1000))}"
        save { core, _ in
            let result = try core.recordTrace(active.json, point: point, pin: true)
            locationStatus = result.accepted ? "Pin saved" : "Pin limit reached"
            return result.json
        }
    }

    func sample(altitude: Double? = nil, motion: [[Double]] = [], heartRate: Double? = nil) {
        guard let active, active.session.phase != "paused" else { return }
        if let heartRate { pulse = heartRate }
        if altitude != nil { sensorStatus = "Recording altitude and motion" }
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save(sample: true) { try $0.sample(active.json, now: $1, grade: grade, altitude: altitude,
                                           heartRate: heartRate, hrSource: pulseSource == "strap" ? "strap" : "watch", point: point, motion: motion) }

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
            if let alert = entry.session.appleAlert, active?.session.appleAlert != alert { metricAlert = alert }
            let oldPhase = active?.session.phase
            let phase = entry.session.phase
            if active == nil || active?.session.system != entry.session.system || active?.session.discipline != entry.session.discipline || active?.session.grade != entry.session.grade { try selectGrades(for: entry) }
            let persist = !sample || oldPhase != phase || now - lastWrite >= 15000
            if persist { try write(entry) }
            if phase == "finished" {
                history.insert(entry, at: 0)
                active = nil
                gpsEnabled = false
                sensors.stop()
                stopLocation()
                sensorStatus = nil
                pulse = nil
                workout.stop(at: Date(timeIntervalSince1970: Double(now) / 1000), pauses: entry.session.pauses ?? [])
                companion.send(url(entry.id))
                #if os(iOS)
                fitTransfer.enqueue(id: entry.id)
                #endif
            } else {
                active = entry
                if phase == "paused" {
                    sensors.stop()
                    stopLocation()
                    pulse = nil
                    workout.setPaused(true)
                } else if oldPhase == nil || oldPhase == "paused" {
                    startSensors(entry)
                    startLocation(entry)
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
        if (try? Data(contentsOf: url(entry.id))) == Data(json.utf8) { return }
        // A received session must never overwrite a local recording, even on an ID collision.
        try Data(json.utf8).write(to: url(entry.id), options: .withoutOverwriting)
        history.insert(entry, at: 0)
        history.sort { $0.id > $1.id }
        #if os(iOS)
        fitTransfer.enqueue(id: entry.id)
        #endif
    }
}
