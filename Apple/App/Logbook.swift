import CruxCore
import CoreLocation
import Foundation
import Observation

// Decode just the fields needed for display. Always write the complete core record.
private struct AreaPack {
    let json, name: String
    let path: [String]
    let file: URL
    let routes: Int
    #if os(iOS)
    var links: [[AreaCatalogue.RouteSource]] = []
    var areaDetails: [String] = []
    var linksFile: URL { file.appendingPathExtension("links") }

    struct DownloadMetadata: Codable, Equatable {
        let links: [[AreaCatalogue.RouteSource]]
        let areaDetails: [String]
    }
    #endif

    init(_ json: String, file: URL) throws {
        struct Route: Decodable {}
        struct Metadata: Decodable { let name: String; let path: [String]?; let routes: [Route]? }
        let metadata = try JSONDecoder().decode(Metadata.self, from: Data(json.utf8))
        let parts = metadata.path?.filter { !$0.isEmpty } ?? []
        self.json = json
        self.file = file
        routes = metadata.routes?.count ?? 0
        name = metadata.name
        path = parts.isEmpty ? [metadata.name] : parts
        #if os(iOS)
        if let data = try? Data(contentsOf: linksFile) {
            if let metadata = try? JSONDecoder().decode(DownloadMetadata.self, from: data) {
                links = metadata.links
                areaDetails = metadata.areaDetails
            } else {
                links = (try? JSONDecoder().decode([[AreaCatalogue.RouteSource]].self, from: data)) ?? []
            }
        }
        #endif
    }
}

struct Session: Decodable {
    struct Attempt: Decodable {
        let grade, system, discipline: String?
        let point: Point?
        let startedAt: Int64?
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
        let grade: String?
        let auto: Bool?
        let startedAt, pausedMs: Int64
        let routeIndex: Int?
        let linkedPitch: Bool?
    }

    let mode, phase, discipline: String
    let system: String?
    let startedAt, pausedMs: Int64
    let phaseStartedAt: Int64?
    let pausedAt: Int64?
    let current: Current?
    let attempts: [Attempt]
    // Older sessions can retain planStartedAt after a plan was cleared.
    struct LegacyPlan: Decodable {}
    let plan: LegacyPlan?
    let auto, autoPitchStart, appleHealth: Bool?
    let nextPitch: Bool?
    let appleAltitude: Double?
    let applePossibleBelayAt: Int64?
    let applePossibleBelaySampleAt: Int64?
    let grade: String?
    let pauses: [[Int64]]?
    struct Point: Decodable, Identifiable { let lat, lon: Double; var id: String { "\(lat),\(lon)" } }
    let finishedAt: Int64?
    let utcOffsetMinutes: Int?
    let imported: Bool?
    let lowTraverse, leadFalls, autoPitchFinish: Bool?
    let appleAlert: String?
    struct BelaySuggestion: Decodable, Equatable { let at: Int64; let ready: Bool? }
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

struct Entry: Identifiable {
    struct Excluded: Decodable, Identifiable { let key, style: String; let grade: String?; var id: String { key } }
    let json: String
    let session: Session
    let totals: Totals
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
    var companionDirectory: URL { directory }
    private let areaDirectory: URL
    let workout = Workout()
    private let sensors = Sensors()
    private let location = LocationRecorder()
    let companion = Companion()
    #if os(iOS)
    let dofek = DofekTransfer()
    let fitTransfer: FITTransfer
    #endif
    private var lastWrite: Int64 = 0
    private(set) var starting = false
    private var foreground = false
    private(set) var pulse: Double?
    private(set) var sensorStatus: String?
    private(set) var altitudeUnavailable = false
    private(set) var locationStatus: String?
    var suggestOnline = false
    var nearbyLocationReady: Bool { freshFix != nil }
    private(set) var active: Entry?
    // Controls only need a new snapshot when the available actions or labels change.
    // Sensors, checkpoints and live readouts always use active.
    private(set) var recorderEntry: Entry?
    private(set) var history: [Entry] = []
    private var areas: [AreaPack] = []
    var areaPacks: [String] { areas.map(\.json) }
    private var locationFilter = "{}"
    private(set) var acceptedFix: CLLocation?
    private var freshFix: CLLocation? {
        guard foreground, let active, ["Outdoor", "Boulder"].contains(active.session.mode), active.session.phase != "paused",
              let fix = acceptedFix, (0...15).contains(-fix.timestamp.timeIntervalSinceNow) else { return nil }
        return fix
    }
    var areaNames: [String] { areas.map(\.name) }

    // Direct children of a path prefix, as full child paths. Leaf packs without
    // a path stay flat: their name is the single component.
    func areaChildren(of path: [String]) -> [[String]] {
        let names = Set(areas.compactMap { area -> String? in
            let candidate = area.path
            guard candidate.count > path.count, candidate.starts(with: path) else { return nil }
            return candidate[path.count]
        })
        return names.sorted().map { path + [$0] }
    }

    private func areaPacks(inSubtree path: [String]) -> [String] {
        guard !path.isEmpty else { return areaPacks }
        return areas.filter { $0.path.starts(with: path) }.map(\.json)
    }

    func routes(inSubtree path: [String], mode: String) throws -> [RouteChoice] {
        try core.routes(areas: areaPacks(inSubtree: path), mode: mode)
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
        core = try CruxCore()
        #if os(iOS)
        fitTransfer = FITTransfer(core: core, directory: directory)
        #endif
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        try files.createDirectory(at: areaDirectory, withIntermediateDirectories: true)
        for file in try files.contentsOfDirectory(at: areaDirectory, includingPropertiesForKeys: nil) where file.pathExtension == "json" {
            if let raw = try? String(contentsOf: file, encoding: .utf8),
               let pack = try? AreaPack(core.validateArea(raw), file: file) { areas.append(pack) }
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
                    recorderEntry = entry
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
        struct Row: Decodable { let session: String; let effort: Double?; let trainingExcluded: Bool; let excluded: [Entry.Excluded] }
        let rows = try JSONDecoder().decode([Row].self, from: Data(core.overlayRead(raw).utf8))
        guard rows.count == 1, let row = rows.first else { throw CocoaError(.fileReadCorruptFile) }
        var entry = try Entry(row.session, core: core)
        guard entry.id == id, entry.session.phase == "finished" else { throw CocoaError(.fileReadCorruptFile) }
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

    @discardableResult
    func edit(_ entry: Entry, index: Int, grade: String, style: String, route: String, beta: String,
              falls: Int, pitches: Int, effort: Double?, climbExcluded: Bool, ascent: Double?, longestFall: Double?) -> Bool {
        do {
            var raw = try overlay(entry)
            let key = try core.keyFor(raw, startedAt: entry.id, index: index)
            var changes: [String: Any] = ["style": style, "beta": beta, "excluded": climbExcluded]
            changes["ascentM"] = ascent.map { $0 as Any } ?? NSNull()
            changes["maxFallM"] = longestFall.map { $0 as Any } ?? NSNull()
            if grade.isEmpty { changes["grade"] = NSNull() }
            else { changes["grade"] = grade }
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

    func setExcluded(_ entry: Entry, _ value: Bool) {
        do { try persistOverlay(core.overlayActivity(overlay(entry), startedAt: entry.id, excluded: value), for: entry) }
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
        if ["Outdoor", "Boulder"].contains(entry.session.mode) {
            grade = entry.session.current?.grade ?? entry.session.grade ?? ""
            return
        }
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
        sensors.onError = { [weak self] message in
            self?.sensorStatus = message
            self?.altitudeUnavailable = true
        }
        location.onFix = { [weak self] fix in self?.recordLocation(fix) }
        location.onStatus = { [weak self] message in self?.locationStatus = message }
        companion.activate(book: self)
        #if os(iOS)
        fitTransfer.retryPending()
        dofek.retry()
        #endif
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

    func setForeground(_ isForeground: Bool) {
        foreground = isForeground
        #if os(iOS)
        if isForeground { dofek.retry() }
        #endif
        if !isForeground { stopLocation() }
    }

    func start(_ mode: String, automatic: Bool, health: Bool, settings: String = "{}", preferredSystem: String? = nil) async {
        guard !starting, !workout.busy, active == nil, companion.remote == nil else { return }
        guard !companion.stateLoadError else { error = companion.status; return }
        #if os(iOS)
        guard companion.watchID == nil else {
            error = "Reconnect your Apple Watch to sync its session before starting another."
            return
        }
        #endif
        starting = true
        var proposed: Int64?
        defer {
            starting = false
            #if os(watchOS)
            if active == nil { companion.publish(nil, pulse: nil) }
            #endif
        }
        var allowed = health
        if health {
            do { try await workout.authorize() }
            catch {
                allowed = false
                self.error = "Apple Health unavailable. Recording locally. \(error.localizedDescription)"
            }
        }
        guard active == nil, companion.remote == nil else { return }
        #if os(watchOS)
        if companion.isConnected {
            do {
                proposed = try await companion.requestApproval()
            } catch {
                self.error = "Couldn’t prepare the watch session. \(error.localizedDescription)"
                return
            }
            guard active == nil, companion.remote == nil else { return }
            guard proposed != nil else {
                error = "Couldn’t confirm a new session. Check your iPhone connection and try again."
                return
            }
        }
        #endif
        metricAlert = nil
        save { core, now in
            var json = try core.start(mode: mode, now: proposed ?? now, automatic: automatic, health: allowed, settings: settings)
            if let preferredSystem {
                let choices = try core.choices(mode: mode, discipline: mode == "Boulder" ? "boulder" : "lead")
                if choices.systems.contains(preferredSystem), preferredSystem != choices.systems.first {
                    json = try core.configure(json, discipline: mode == "Boulder" ? "boulder" : "lead",
                                              system: preferredSystem, grade: "", now: now)
                }
            }
            return try core.configureMetrics(json, profile: MetricsSettings.profile())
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
        let nextGrade = active.session.mode == "Indoor" ? (choices.grades[system]?.first ?? "") : ""
        configure(discipline: discipline, system: system, grade: nextGrade)
    }

    func setSystem(_ system: String) {
        guard let active, let choices = try? core.choices(mode: active.session.mode, discipline: active.session.discipline) else { return }
        let nextGrade = active.session.mode == "Indoor" ? (choices.grades[system]?.first ?? "") : ""
        configure(discipline: active.session.discipline, system: system, grade: nextGrade)
    }

    // A tap may arrive after more samples, or after automatic detection changed phase.
    func save(_ displayed: Entry, _ action: (String, Int64) throws -> String) {
        guard let active, active.id == displayed.id, active.session.phase == displayed.session.phase,
              active.session.current?.startedAt == displayed.session.current?.startedAt else { return }
        save { _, now in try action(active.json, now) }
    }

    func discard(_ displayed: Entry) {
        guard let active, active.id == displayed.id, active.session.phase == "paused",
              active.session.phase == displayed.session.phase else { return }
        do {
            try FileManager.default.removeItem(at: url(active.id))
            clearActiveRecording()
            workout.discard()
            companion.publish(nil, pulse: nil)
        } catch {
            self.error = "Couldn’t discard the paused session: \(error.localizedDescription)"
        }
    }

    private func clearActiveRecording() {
        active = nil
        recorderEntry = nil
        suggestOnline = false
        sensors.stop()
        stopLocation()
        sensorStatus = nil
        pulse = nil
    }

    func startAttempt(_ entry: Entry, grade: String) {
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save(entry) { try core.startAttempt($0, grade: grade, now: $1, point: point) }
    }

    func nextPitch(_ entry: Entry, grade: String) {
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save(entry) { try core.nextPitch($0, grade: grade, now: $1, point: point) }
    }

    func endPitch(_ entry: Entry) {
        save(entry) { json, now in try core.endPitch(json, now: now) }
    }

    func settings(leadFalls: Bool, pitchAutoFinish: Bool, autoPitchStart: Bool?, automatic: Bool? = nil, lowMoves: Bool) {
        guard let active else { return }
        save { try $0.settings(active.json, leadFalls: leadFalls, pitchAutoFinish: pitchAutoFinish, autoPitchStart: autoPitchStart, automatic: automatic, lowMoves: lowMoves, now: $1) }
        if let active = self.active, active.session.phase != "paused" { startSensors(active) }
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
        guard entry.session.plan != nil || entry.session.mode == "Hangboard" else { return nil }
        return try core.trainingProgress(entry.json, now: milliseconds())
    }

    private func startSensors(_ entry: Entry) {
        guard entry.session.mode != "Hangboard" else { return }
        altitudeUnavailable = false
        sensorStatus = "Recording altitude…"
        sensors.start(previousAltitude: entry.session.appleAltitude)
    }

    func requestNearbyLocation() {
        guard foreground, let active, ["Outdoor", "Boulder"].contains(active.session.mode), active.session.phase != "paused" else { return }
        guard !nearbyLocationReady else { return }
        locationStatus = "Waiting for location…"
        location.requestAccess()
    }

    private func recordLocation(_ fix: CLLocation) {
        guard let active, foreground, ["Outdoor", "Boulder"].contains(active.session.mode), active.session.phase != "paused",
              fix.timestamp >= active.date, fix.timestamp > (acceptedFix?.timestamp ?? .distantPast) else { return }
        do {
            let result = try core.filteredLocation(state: locationFilter, session: active.json,
                latitude: fix.coordinate.latitude, longitude: fix.coordinate.longitude, now: Int64(fix.timestamp.timeIntervalSince1970 * 1000))
            locationFilter = result.state
            guard result.accepted else { return }
        } catch { self.error = error.localizedDescription; return }
        acceptedFix = fix
        if locationStatus != "Nearby GPS ready" { locationStatus = "Nearby GPS ready" }
    }

    @discardableResult
    func importAreaData(_ raw: String, transfer: Bool = false) throws -> Int {
        let checked = try core.validateArea(raw)
        if let index = areas.firstIndex(where: { $0.json == checked }) { return index }
        let target = areaDirectory.appending(path: UUID().uuidString + ".json")
        let pack = try AreaPack(checked, file: target)
        try checked.write(to: target, atomically: true, encoding: .utf8)
        areas.append(pack)
        if transfer { companion.sendArea(target) }
        return areas.count - 1
    }

    #if os(iOS)
    func saveDownloads(_ packs: [String]) throws -> Int {
        let savedBefore = areas.count
        for raw in packs {
            let pack = AreaCatalogue.Pack(raw: raw)
            let index = try importAreaData(pack?.raw ?? raw, transfer: true)
            // Download metadata is phone-only. Keep the validated JSON identical on both devices.
            guard let pack else { continue }
            let incomingLinks = pack.routes.map(\.sources)
            let links = incomingLinks.contains(where: { !$0.isEmpty }) ? incomingLinks : areas[index].links
            let areaDetails = pack.areaDetails.isEmpty ? areas[index].areaDetails : pack.areaDetails
            let metadata = AreaPack.DownloadMetadata(links: links, areaDetails: areaDetails)
            guard metadata != AreaPack.DownloadMetadata(links: areas[index].links, areaDetails: areas[index].areaDetails),
                  metadata.links.contains(where: { !$0.isEmpty }) || !metadata.areaDetails.isEmpty else { continue }
            try JSONEncoder().encode(metadata).write(to: areas[index].linksFile, options: .atomic)
            areas[index].links = metadata.links
            areas[index].areaDetails = metadata.areaDetails
        }
        return areas.count - savedBefore
    }

    var downloadedAreas: [(file: URL, name: String, path: String, routes: Int)] {
        areas.map { ($0.file, $0.name, $0.path.joined(separator: " › "), $0.routes) }
    }

    func areaPack(file: URL) -> String? {
        areas.first { $0.file.standardizedFileURL == file.standardizedFileURL }?.json
    }

    func downloadedGroup(file: URL) -> AreaGroup? {
        guard let area = areas.first(where: { $0.file == file }) else { return nil }
        return AreaGroup(raw: area.json, links: area.links, areaDetails: area.areaDetails)
    }

    func hasDownload(_ pack: AreaCatalogue.Pack) -> Bool {
        let canonical = (try? core.validateArea(pack.raw)) ?? pack.raw
        guard let area = areas.first(where: { $0.json == pack.raw }) ?? areas.first(where: { $0.json == canonical }) else { return false }
        let incomingLinks = pack.routes.map(\.sources)
        let hasExpectedLinks = !incomingLinks.contains(where: { !$0.isEmpty }) || area.links.contains(where: { !$0.isEmpty })
        let hasExpectedDetails = pack.areaDetails.isEmpty || area.areaDetails == pack.areaDetails
        return hasExpectedLinks && hasExpectedDetails
    }

    func deleteArea(file: URL) throws {
        guard let index = areas.firstIndex(where: { $0.file.standardizedFileURL == file.standardizedFileURL }) else {
            throw CocoaError(.fileNoSuchFile)
        }
        try FileManager.default.removeItem(at: areas[index].file)
        try? FileManager.default.removeItem(at: areas[index].linksFile)
        companion.cancelArea(areas[index].file)
        areas.remove(at: index)
    }
    #endif

    // Match the catalogue's three-decimal discovery precision. Small changes
    // within the same cell only affect local distance filtering.
    struct NearbySearch: Equatable {
        let session: Int64
        private let latitude, longitude: Double

        init(session: Int64, point: Session.Point) {
            self.session = session
            latitude = (point.lat * 1000).rounded()
            longitude = (point.lon * 1000).rounded()
        }
    }

    var nearbyPoint: Session.Point? {
        freshFix.map { Session.Point(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude) }
    }

    func nearbyRoutes(at point: Session.Point, online: [RouteChoice] = []) -> [RouteChoice] {
        guard let mode = active?.session.mode else { return [] }
        var packs = areaPacks
        if !online.isEmpty { packs.append(#"{"routes":[\#(online.map(\.json).joined(separator: ","))]}"#) }
        return (try? core.routes(areas: packs, latitude: point.lat, longitude: point.lon, mode: mode)) ?? []
    }

    func findClimbs(bouldering: Bool, name: String = "", near point: Session.Point? = nil) async throws -> [RouteChoice] {
        let center = point.map { ["lat": $0.lat, "lon": $0.lon] }
        let results = try await companion.findClimbs(name: name, center: center, bouldering: bouldering)
        try Task.checkCancellation()
        return try core.routes(areas: ["{\"routes\":[" + results.joined(separator: ",") + "]}"], mode: bouldering ? "Boulder" : "Outdoor")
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
    }

    func sample(altitude: Double? = nil, motion: [[Double]] = [], heartRate: Double? = nil) {
        if let heartRate, !(1...254).contains(heartRate) { return }
        guard let active, active.session.phase != "paused" else {
            return
        }
        if let heartRate { pulse = heartRate }
        if altitude != nil, sensorStatus != "Recording altitude and motion" { sensorStatus = "Recording altitude and motion" }
        let point = freshFix.map { ["lat": $0.coordinate.latitude, "lon": $0.coordinate.longitude] }
        save(sample: true) { try $0.sample(active.json, now: $1, grade: grade, altitude: altitude,
                                           heartRate: heartRate, hrSource: "watch", point: point, motion: motion) }

    }

    private func url(_ id: Int64) -> URL { directory.appending(path: "\(id).json") }

    func companionFilename(for file: URL) -> String? {
        guard file.deletingLastPathComponent().standardizedFileURL.path == directory.standardizedFileURL.path,
              file.lastPathComponent.range(of: #"^[0-9]+\.json$"#, options: .regularExpression) != nil else { return nil }
        return file.lastPathComponent
    }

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
            let choicesChanged = active?.session.system != entry.session.system ||
                active?.session.discipline != entry.session.discipline || active?.session.grade != entry.session.grade
            if choicesChanged { try selectGrades(for: entry) }
            let persist = !sample || oldPhase != phase || now - lastWrite >= 15000
            if persist { try write(entry) }
            if phase == "finished" {
                history.insert(entry, at: 0)
                clearActiveRecording()
                workout.stop(at: Date(timeIntervalSince1970: Double(now) / 1000), pauses: entry.session.pauses ?? [])
                companion.send(url(entry.id))
                #if os(iOS)
                fitTransfer.enqueue(id: entry.id)
                dofek.enqueue(entry.session)
                #endif
            } else {
                if !sample || oldPhase != phase || entry.session.plan != nil ||
                    entry.session.applePossibleBelayAt != active?.session.applePossibleBelayAt ||
                    entry.session.applePossibleBelaySampleAt != active?.session.applePossibleBelaySampleAt ||
                    entry.session.appleBelay != active?.session.appleBelay ||
                    entry.session.attempts.count != active?.session.attempts.count || choicesChanged {
                    recorderEntry = entry
                }
                active = entry
                if phase == "paused" {
                    sensors.stop()
                    stopLocation()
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
        if (try? Data(contentsOf: url(entry.id))) == Data(json.utf8) { return }
        // A received session must never overwrite a local recording, even on an ID collision.
        try Data(json.utf8).write(to: url(entry.id), options: .withoutOverwriting)
        companion.receivedFinished(entry.id)
        history.insert(entry, at: 0)
        history.sort { $0.id > $1.id }
        #if os(iOS)
        fitTransfer.enqueue(id: entry.id)
        dofek.enqueue(entry.session)
        #endif
    }
}
