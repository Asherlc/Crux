import CruxCore
import CoreLocation
import Foundation
import Observation

// Decode just the fields needed for display. Always write the complete core record.
private struct AreaPack: Decodable { let name: String; let approach: [[Double?]]; let path: [String]? }
struct Session: Decodable {
    struct Attempt: Decodable {
        let grade, system, discipline: String?
        let point: Point?
        let startedAt: Int64?
        let style: String
        let routeName, beta: String?
        struct Catalogue: Decodable { let mountainProject, openbeta: String? }
        let catalogue: Catalogue?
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
        let auto: Bool?
        let startedAt, pausedMs: Int64
    }

    let mode, phase, discipline: String
    let system: String?
    let startedAt, pausedMs: Int64
    let current: Current?
    let attempts: [Attempt]
    // Older sessions can retain planStartedAt after a plan was cleared.
    struct LegacyPlan: Decodable {}
    let plan: LegacyPlan?
    let auto, autoPitchStart, appleHealth: Bool?
    let appleAltitude: Double?
    let grade: String?
    let pauses: [[Int64]]?
    struct GPS: Decodable { let start: Point?; let pins: [Point]?; let trail: [Point]? }
    struct Point: Decodable, Identifiable { let lat, lon: Double; var id: String { "\(lat),\(lon)" } }
    let gps: GPS?
    let finishedAt: Int64?
    let lowTraverse, leadFalls, autoPitchFinish: Bool?
    let appleAlert: String?
    struct BelaySuggestion: Decodable { let at: Int64; let ready: Bool? }
    let appleBelay: BelaySuggestion?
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
    struct Problem: Decodable { let name, system, grade: String }
    let selectedProblem: Problem?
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
    var title: String {
        switch session.mode {
        case "Indoor": session.plan == nil ? "Climbing" : "Training"
        case "Outdoor": "Climbing"
        case "Boulder": "Bouldering"
        default: session.mode
        }
    }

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
    private let recoveryStore: RecoveryStore
    private var recoverySession: Int64?
    private var recoveryRecord: String?
    private var recoveryTimeout: Task<Void, Never>?
    private var lastHeartRate: Double?
    private var lastHeartRateAt: Int64?
    private(set) var recoveries: [Int64: HeartRecovery] = [:]
    let workout = Workout()
    let strap: HeartStrap
    private let sensors = Sensors()
    private let location = LocationRecorder()
    let companion = Companion()
    #if os(iOS)
    let fitTransfer: FITTransfer
    let ticks = TickSync()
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
    private(set) var altitudeUnavailable = false
    private(set) var locationStatus: String?
    var suggestOnline = false
    var gpsEnabled = false {
        didSet {
            if !gpsEnabled { suggestOnline = false }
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
    private(set) var guidanceAreaIndex: Int?
    private var locationFilter = "{}"
    private var acceptedFix: CLLocation?
    private var freshFix: CLLocation? {
        guard foreground, gpsEnabled, let fix = acceptedFix, (0...15).contains(-fix.timestamp.timeIntervalSinceNow) else { return nil }
        return fix
    }
    var areaNames: [String] { areaPacks.compactMap { (try? JSONDecoder().decode(AreaPack.self, from: Data($0.utf8)))?.name } }
    private var areaPaths: [[String]] {
        areaPacks.map { raw in
            let pack = try? JSONDecoder().decode(AreaPack.self, from: Data(raw.utf8))
            let path = pack?.path?.filter { !$0.isEmpty } ?? []
            return path.isEmpty ? [pack?.name ?? ""] : path
        }
    }

    // Direct children of a path prefix, as full child paths. Leaf packs without
    // a path stay flat: their name is the single component.
    func areaChildren(of path: [String]) -> [[String]] {
        let names = Set(areaPaths.compactMap { candidate -> String? in
            guard candidate.count > path.count, candidate.starts(with: path) else { return nil }
            return candidate[path.count]
        })
        return names.sorted().map { path + [$0] }
    }

    private func areaPacks(inSubtree path: [String]) -> [String] {
        guard !path.isEmpty else { return areaPacks }
        return zip(areaPacks, areaPaths).filter { $0.1.starts(with: path) }.map { $0.0 }
    }

    func routes(inSubtree path: [String], mode: String) throws -> [RouteChoice] {
        try core.routes(areas: areaPacks(inSubtree: path), mode: mode)
    }

    var guidanceCourseIndices: [Int] {
        areaPacks.indices.filter { index in
            guard let pack = try? JSONDecoder().decode(AreaPack.self, from: Data(areaPacks[index].utf8)) else { return false }
            return pack.approach.count >= 2
        }
    }
    func guidanceCourseName(at index: Int) -> String? {
        guard areaPacks.indices.contains(index) else { return nil }
        return try? JSONDecoder().decode(AreaPack.self, from: Data(areaPacks[index].utf8)).name
    }
    var courseGuidance: CourseGuidance? {
        guard let active, active.session.mode == "Outdoor", active.session.phase != "paused",
              let fix = freshFix, let index = guidanceAreaIndex,
              guidanceCourseIndices.contains(index), areaPacks.indices.contains(index)
        else { return nil }
        return try? core.guidance(active.json, area: areaPacks[index],
                                  latitude: fix.coordinate.latitude, longitude: fix.coordinate.longitude)
    }
    func selectGuidanceArea(_ index: Int?) {
        guidanceAreaIndex = index.flatMap { guidanceCourseIndices.contains($0) ? $0 : nil }
    }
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
        recoveryStore = try RecoveryStore(sessions: directory)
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
        for entry in history { loadRecovery(entry.id) }
        if let active { loadRecovery(active.id) }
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

    @discardableResult
    func edit(_ entry: Entry, index: Int, grade: String, style: String, route: String, beta: String,
              falls: Int, pitches: Int, effort: Double?, climbExcluded: Bool, ascent: Double?, longestFall: Double?) -> Bool {
        do {
            var raw = try overlay(entry)
            let key = try core.keyFor(raw, startedAt: entry.id, index: index)
            var changes: [String: Any] = ["style": style, "beta": beta, "excluded": climbExcluded]
            changes["ascentM"] = ascent.map { $0 as Any } ?? NSNull()
            changes["maxFallM"] = longestFall.map { $0 as Any } ?? NSNull()
            if !grade.isEmpty { changes["grade"] = grade }
            if falls > 0 || entry.session.attempts[index].falls != nil { changes["falls"] = falls }
            if entry.session.mode == "Outdoor" { changes["pitchCount"] = pitches }
            raw = try core.overlayEdit(raw, startedAt: entry.id, key: key,
                changes: String(data: JSONSerialization.data(withJSONObject: changes), encoding: .utf8)!)
            raw = try core.overlayRoute(raw, startedAt: entry.id, index: entry.session.attempts[index].routeIndex ?? index, name: route)
            raw = try core.overlayEffort(raw, startedAt: entry.id, effort: effort.map { String($0) } ?? "")
            try persistOverlay(raw, for: entry)
            error = nil
            return true
        } catch { self.error = error.localizedDescription; return false }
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
        sensors.onError = { [weak self] message in
            self?.sensorStatus = message
            self?.altitudeUnavailable = true
        }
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
                await workout.start(active.date, recovering: true, paused: active.session.phase == "paused")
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

    func start(_ mode: String, automatic: Bool, health: Bool, settings: String = "{}") async {
        guard !starting, !workout.busy, active == nil else { return }
        starting = true
        if recoverySession != nil { endRecovery(now: milliseconds()) }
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
            let json = try core.start(mode: mode, now: now, automatic: automatic, health: allowed, settings: settings)
            return try core.configureMetrics(json, profile: MetricsSettings.profile(core))
        }
        if let active, allowed { await workout.start(active.date, recovering: false, paused: false) }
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

    func startAttempt(_ entry: Entry, grade: String) {
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save { try $0.startAttempt(entry.json, grade: grade, now: $1, point: point) }
    }

    func nextPitch(_ entry: Entry, grade: String) {
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save { try $0.nextPitch(entry.json, grade: grade, now: $1, point: point) }
    }

    func settings(leadFalls: Bool, pitchAutoFinish: Bool, autoPitchStart: Bool?, lowMoves: Bool) {
        guard let active else { return }
        save { try $0.settings(active.json, leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: autoPitchStart, lowMoves: lowMoves, now: $1) }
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
        altitudeUnavailable = false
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

    #if os(iOS)
    func downloadRegion(latitude: Double, longitude: Double, radius: Int) async throws -> Int {
        try await saveDownloads(CatalogueDownload.search(name: "", center: ["lat": latitude, "lon": longitude], radius: radius))
    }

    func downloadAreaName(_ name: String) async throws -> Int {
        try await saveDownloads(CatalogueDownload.search(name: name))
    }

    private func saveDownloads(_ packs: [String]) throws -> Int {
        let savedBefore = areaPacks.count
        for pack in packs { try importAreaData(pack, transfer: true) }
        return areaPacks.count - savedBefore
    }
    #endif

    private func refreshNearby(latitude: Double, longitude: Double) {
        guard let mode = active?.session.mode, ["Outdoor", "Boulder"].contains(mode) else { return }
        nearbyRoutes = (try? core.routes(areas: areaPacks, latitude: latitude, longitude: longitude, mode: mode)) ?? []
    }

    func findProblems(name: String = "", near point: Session.Point? = nil) async throws -> [RouteChoice] {
        let center = point.map { ["lat": $0.lat, "lon": $0.lon] }
        let results = try await companion.findProblems(name: name, center: center)
        try Task.checkCancellation()
        return try core.routes(areas: ["{\"routes\":[" + results.joined(separator: ",") + "]}"], mode: "Boulder")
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
        let now = milliseconds()
        if let heartRate {
            guard (1...254).contains(heartRate) else { return }
            lastHeartRate = heartRate; lastHeartRateAt = now
        }
        guard let active, active.session.phase != "paused" else {
            if let heartRate { appendRecovery(heartRate, now: now) }
            return
        }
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
                if oldPhase != "paused" { beginRecovery(session: entry.id, now: now) }
                guidanceAreaIndex = nil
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
                ticks.finished(entry)
                #endif
            } else {
                active = entry
                if phase == "paused" {
                    if oldPhase != "paused" { beginRecovery(session: entry.id, now: now) }
                    sensors.stop()
                    stopLocation()
                    pulse = nil
                    workout.setPaused(true)
                } else if oldPhase == nil || oldPhase == "paused" {
                    if oldPhase == "paused" { endRecovery(now: now) }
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

    private func beginRecovery(session: Int64, now: Int64) {
        recoveryTimeout?.cancel()
        recoverySession = session
        do {
            let raw = try core.startRecovery(now: now, bpm: lastHeartRate, hrAt: lastHeartRateAt)
            recoveryRecord = raw
            try recoveryStore.write(raw, session: session)
            loadRecovery(session)
            scheduleRecoveryTimeout(session: session, startedAt: now)
        } catch { self.error = error.localizedDescription }
    }

    private func appendRecovery(_ bpm: Double, now: Int64) {
        guard let id = recoverySession, let raw = recoveryRecord else { return }
        do {
            let result = try core.appendRecovery(raw, now: now, bpm: bpm)
            if result.accepted {
                recoveryRecord = result.record
                try recoveryStore.write(result.record, session: id)
                loadRecovery(id)
                if (try core.recovery(result.record, now: now))?.complete == true { endRecovery(now: now) }
            }
        } catch { self.error = error.localizedDescription }
    }

    private func endRecovery(now: Int64) {
        recoveryTimeout?.cancel()
        guard let id = recoverySession, let raw = recoveryRecord else { recoverySession = nil; return }
        do {
            let closed = try core.finishRecovery(raw, now: now)
            try recoveryStore.write(closed, session: id)
            loadRecovery(id)
        } catch { self.error = error.localizedDescription }
        recoveryRecord = nil
        recoverySession = nil
    }

    private func scheduleRecoveryTimeout(session: Int64, startedAt: Int64) {
        recoveryTimeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000_000)
            guard !Task.isCancelled, let self, recoverySession == session,
                  (try? core.recovery(recoveryRecord ?? "", now: milliseconds()))?.startedAt == startedAt else { return }
            endRecovery(now: min(milliseconds(), startedAt + 120_000))
        }
    }

    private func loadRecovery(_ id: Int64) {
        guard var raw = recoveryStore.read(id) else { recoveries[id] = nil; return }
        if recoverySession != id {
            if let closed = try? core.finishRecovery(raw, now: milliseconds()) {
                raw = closed
                try? recoveryStore.write(closed, session: id)
            }
        }
        guard let result = try? core.recovery(raw, now: recoverySession == id ? milliseconds() : nil) else {
            recoveries[id] = nil; return
        }
        recoveries[id] = result.baseline == nil && result.latest == nil ? nil : result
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
        ticks.finished(entry)
        #endif
    }
}
