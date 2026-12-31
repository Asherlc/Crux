import CruxCore
import HealthKit
import XCTest
#if os(watchOS)
@testable import CruxWatch
#else
@testable import Crux
#endif

final class LogbookTests: XCTestCase {
    @MainActor
    func testLargeLiveRecordingStillDeliversControls() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let sender = try Logbook(directory: root.appending(path: "sender"))
        let receiver = try Logbook(directory: root.appending(path: "receiver"))
        sender.companion.bind(for: sender)
        receiver.companion.bind(for: receiver)
        let id = milliseconds() - 60000
        let initial = try sender.core.markRecording(sender.core.start(mode: "Boulder", now: id),
                                                    device: "watch", at: id)
        try receiver.receiveLive(Entry(initial, core: receiver.core), at: id)
        let paused = try sender.core.pause(initial, now: id + 30000)
        var fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(paused.utf8)) as? [String: Any])
        fields["sensorLog"] = (0..<4000).map { [Double($0), Double($0) * 0.123456789, Double($0 * $0)] }
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
        let entry = try Entry(sender.core.markRecording(raw, device: "watch", at: id + 30000), core: sender.core)
        let update = try XCTUnwrap(sender.companion.liveUpdate(for: entry, pulse: nil))
        XCTAssertGreaterThan(try JSONEncoder().encode(update).count, 48000)
        let data = try sender.companion.encodeLive(update)
        XCTAssertLessThan(data.count, 48000)
        receiver.companion.applyLive(data)
        XCTAssertEqual(receiver.active?.session.phase, "paused")
    }

    @MainActor
    func testRepeatedConflictingTransfersSurviveReload() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let id = milliseconds() - 100_000
        func recording(_ mode: String, _ device: String, _ duration: Int64) throws -> String {
            let start = try book.core.start(mode: mode, now: id)
            let end = try book.core.finish(start, now: id + duration)
            return try book.core.markRecording(end, device: device, at: id + duration)
        }
        let first = try recording("Boulder", "phone", 50_000)
        let second = try recording("Boulder", "phone", 60_000)
        try book.receive(recording("Outdoor", "watch", 70_000))
        for json in [first, second, first] { try book.receive(json) }
        let unreadable = root.appending(path: "\(id + 1).review")
        try Data("partial".utf8).write(to: unreadable)
        let reopened = try Logbook(directory: root)
        XCTAssertNotNil(reopened.error)
        XCTAssertTrue(FileManager.default.fileExists(atPath: unreadable.path))
        try reopened.receive(second)
        XCTAssertEqual(reopened.history.count, 1)
        XCTAssertEqual(reopened.alternatives[id]?.count, 2)
        XCTAssertEqual(Set((reopened.alternatives[id] ?? []).map(\.json)), Set([first, second]))
    }

    func testOnlyFullyCoveredLocalWorkoutWithoutMeasurementsCanRetire() {
        let local = UUID()
        let remote = UUID()
        func recording(_ owner: String, _ start: Double, _ end: Double, measured: Bool = false) -> HealthRecording {
            HealthRecording(id: owner == "watch" ? 100 : 101, owner: owner,
                            uuid: owner == "watch" ? remote : local,
                            start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: end),
                            containsMeasurements: measured)
        }
        let phone = recording("phone", 10, 100)
        let watch = recording("watch", 10, 100)
        XCTAssertTrue(phone.canRetire(keeping: watch, localUUID: local, device: "phone"))
        XCTAssertFalse(watch.canRetire(keeping: phone, localUUID: remote, device: "watch"))
        XCTAssertTrue(watch.canRetire(keeping: recording("phone", 9, 101), localUUID: remote, device: "watch"))
        XCTAssertFalse(phone.canRetire(keeping: watch, localUUID: remote, device: "phone"))
        XCTAssertFalse(phone.canRetire(keeping: watch, localUUID: local, device: "watch"))
        XCTAssertFalse(phone.canRetire(keeping: phone, localUUID: local, device: "phone"))
        XCTAssertFalse(phone.canRetire(keeping: recording("watch", 11, 101), localUUID: local, device: "phone"))
        XCTAssertFalse(phone.canRetire(keeping: recording("watch", 9, 99), localUUID: local, device: "phone"))
        XCTAssertFalse(recording("phone", 10, 10).canRetire(keeping: watch, localUUID: local, device: "phone"))
        XCTAssertFalse(recording("phone", 11, 99, measured: true)
            .canRetire(keeping: watch, localUUID: local, device: "phone"))
    }

    @MainActor
    func testCleanupRequiresOriginalCruxSourceAndHealthMetadata() throws {
        let core = try CruxCore()
        let id: Int64 = 1_700_000_000_000
        let phone = try core.markRecording(core.start(mode: "Boulder", now: id, health: true),
                                            device: "phone", at: id)
        let paused = try core.pause(phone, now: id + 59000)
        let finished = try Entry(core.finish(paused, now: id + 60000), core: core)
        let tags = HealthRecording.metadata(id: id, owner: "phone")
        let end = finished.date.addingTimeInterval(60)
        func matches(_ metadata: [String: Any], source: String = "com.asherlc.crux", offset: Double = 0) -> Bool {
            HealthRecording.matches(finished.session, source: source, metadata: metadata,
                                    start: finished.date, end: end.addingTimeInterval(offset))
        }
        XCTAssertTrue(matches(tags))
        XCTAssertFalse(matches([:]))
        XCTAssertFalse(matches(tags, source: "com.example.workouts"))
        XCTAssertFalse(matches(tags, offset: 2))
        XCTAssertFalse(matches(HealthRecording.metadata(id: id + 1, owner: "phone")))
        XCTAssertFalse(matches(HealthRecording.metadata(id: id, owner: "watch")))
        var manual = tags
        manual[HKMetadataKeyWasUserEntered] = true
        XCTAssertFalse(matches(manual))
    }

    @MainActor
    func testHealthHandoffSurvivesPhoneEditAndReload() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let id = milliseconds() - 1000
        let phone = try book.core.markRecording(book.core.start(mode: "Boulder", now: id, health: true),
                                                device: "phone", at: id)
        let watch = try book.core.watchWorkout(phone)
        let edit = try book.core.markRecording(phone, device: "phone", at: id + 500)
        let merged = try XCTUnwrap(book.core.reconcile(watch: watch, phone: edit, now: id + 600))
        try book.receiveLive(Entry(merged, core: book.core), at: id + 600)
        let saved = try XCTUnwrap(Logbook(directory: root).active?.session)
        XCTAssertEqual(saved.appleSource, "phone")
        XCTAssertEqual(saved.workoutOwner, "watch")
        XCTAssertEqual(saved.appleWorkoutID, id)
        let uuid = UUID()
        book.healthSaved(id: id, uuid: uuid)
        let active = try XCTUnwrap(book.active)
        let persisted = try String(contentsOf: root.appending(path: "\(active.id).json"), encoding: .utf8)
        XCTAssertEqual(try String(contentsOf: root.appending(path: "\(id).health"), encoding: .utf8), uuid.uuidString)
        XCTAssertFalse(persisted.contains(uuid.uuidString))
        XCTAssertFalse(active.json.contains(uuid.uuidString))
        let metadata = HealthRecording.metadata(id: id, owner: "watch")
        XCTAssertEqual(metadata[HKMetadataKeySyncIdentifier] as? String, HealthRecording.syncID(id))
        XCTAssertEqual(metadata[HKMetadataKeySyncVersion] as? Int, 1)
        XCTAssertEqual(metadata[HealthRecording.ownerKey] as? String, "watch")
    }

    #if os(watchOS)
    @MainActor
    func testLateAndUnrelatedWorkoutOffersKeepPhoneOwnership() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let id = milliseconds()
        let phone = try book.core.markRecording(book.core.start(mode: "Boulder", now: id, health: true),
                                                device: "phone", at: id)
        try book.receiveLive(Entry(phone, core: book.core), at: id)
        let late = book.canAcceptWorkout(id, until: .distantPast)
        let unrelated = book.canAcceptWorkout(id + 1, until: .distantFuture)
        XCTAssertFalse(late)
        XCTAssertFalse(unrelated)
        XCTAssertNil(book.workout.recordingID)
        XCTAssertEqual(book.active?.session.workoutOwner, "phone")
    }
    #endif

    @MainActor
    func testNearbySearchChangesWithSessionOrDiscoveryCenter() {
        let point = Session.Point(lat: 37.7, lon: -119.6)
        let search = Logbook.NearbySearch(session: 1, point: point)
        XCTAssertEqual(search, .init(session: 1, point: .init(lat: 37.7001, lon: -119.6001)))
        XCTAssertNotEqual(search, .init(session: 1, point: .init(lat: 37.703, lon: -119.6)))
        XCTAssertNotEqual(search, .init(session: 1, point: .init(lat: 37.7, lon: -119.603)))
        XCTAssertNotEqual(search, .init(session: 2, point: point))
    }

    @MainActor
    func testNearbyPickerMergesLateResultsAtRetainedPointWithoutFreshGPS() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let pack = areaFixture
        try book.importAreaData(pack)
        book.save { try $0.start(mode: "Outdoor", now: $1) }
        let point = Session.Point(lat: 37.7, lon: -119.6)
        XCTAssertNil(book.nearbyPoint)
        XCTAssertEqual(book.nearbyRoutes(at: point).map(\.name), ["Line"])
        let online = try book.core.routes(areas: [pack.replacingOccurrences(of: "Line", with: "Slab")])
        XCTAssertEqual(Set(book.nearbyRoutes(at: point, online: online).map(\.name)), ["Line", "Slab"])
        XCTAssertTrue(book.nearbyRoutes(at: .init(lat: 37.8, lon: -119.6), online: online).isEmpty)
    }

    private let areaFixture = #"{"name":"Wall","source":"test","routes":[{"name":"Line","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"}]}],"approach":[],"lines":[]}"#

    #if os(iOS)
    @MainActor
    func testManualGradeReplacesSavedRouteAndSurvivesReload() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        try book.importAreaData(areaFixture)
        let route = try XCTUnwrap(book.core.routes(areas: book.areaPacks).first)
        book.save { try $0.start(mode: "Outdoor", now: $1) }
        book.selectRoute(route)
        XCTAssertEqual(book.recorderEntry?.session.selectedRoute?.route.name, "Line")

        book.configure(discipline: "top-rope", system: "YDS", grade: "5.9")
        XCTAssertNil(book.recorderEntry?.session.selectedRoute)
        let reloaded = try Logbook(directory: root)
        XCTAssertEqual(reloaded.recorderEntry?.session.discipline, "top-rope")
        XCTAssertEqual(reloaded.grade, "5.9")
        XCTAssertNil(reloaded.recorderEntry?.session.selectedRoute)

        reloaded.selectRoute(route)
        XCTAssertEqual(reloaded.recorderEntry?.session.selectedRoute?.route.name, "Line")
        XCTAssertEqual(reloaded.grade, "5.8")
        reloaded.selectRoute(nil)
        XCTAssertEqual(reloaded.grade, "")
    }
    #endif

    @MainActor
    func testDuplicateStartKeepsFirstSession() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        await book.start("Boulder", automatic: false, health: false)
        let first = try XCTUnwrap(book.active)
        await book.start("Outdoor", automatic: false, health: false)
        XCTAssertEqual(book.active?.id, first.id)
        XCTAssertEqual(book.active?.session.mode, "Boulder")
    }

    @MainActor
    func testLiveOrderingAndRemoteStartExclusion() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let companion = book.companion
        companion.bind(for: book)
        let now = Date()
        let live = LiveStatus(id: 100, title: "Climbing", phase: "climb", grade: "5.8",
                              sends: 1, routes: 1, elapsed: 5000, pulse: 130, updated: now)
        let paused = LiveStatus(id: 100, title: live.title, phase: "paused", grade: live.grade,
                                sends: 1, routes: 1, elapsed: 6000, pulse: nil, updated: now + 1)
        let stale = LiveStatus(id: 99, title: live.title, phase: "rest", grade: nil, sends: 0,
                               routes: 0, elapsed: 0, pulse: nil, updated: now - 120)
        companion.applyLive(try JSONEncoder().encode(stale))
        XCTAssertNil(companion.remote)
        companion.applyLive(try JSONEncoder().encode(live))
        XCTAssertEqual(companion.remote, live)
        companion.applyLive(try JSONEncoder().encode(LiveUpdate(live: paused, updated: now + 1, lastEnded: nil)))
        companion.apply(LiveUpdate(live: live, updated: now, lastEnded: nil))
        companion.apply(LiveUpdate(live: nil, updated: now + 2, lastEnded: 99))
        XCTAssertEqual(companion.remote, paused)
        await book.start("Boulder", automatic: false, health: false)
        XCTAssertNil(book.active)
        companion.apply(LiveUpdate(live: nil, updated: now + 3, lastEnded: 100))
        companion.apply(LiveUpdate(live: paused, updated: now + 4, lastEnded: nil))
        XCTAssertNil(companion.remote)
    }

    @MainActor
    func testBoundRecorderCanStartAndFinishOffline() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        book.companion.bind(for: book)
        await book.start("Boulder", automatic: false, health: false)
        let active = try XCTUnwrap(book.active)
        XCTAssertNil(book.error)
        XCTAssertFalse(book.starting)
        book.save(active) { try book.core.pause($0, now: $1) }
        book.save(try XCTUnwrap(book.active)) { try book.core.finish($0, now: $1) }
        XCTAssertNil(book.active)
        XCTAssertEqual(book.history.count, 1)
        let reopened = try Logbook(directory: root)
        XCTAssertEqual(reopened.history.count, 1)
        XCTAssertNil(reopened.active)
    }

    @MainActor
    func testMirroredRecordingCanBeEditedAndFinishedOnEitherDevice() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let first = try Logbook(directory: root.appending(path: "first"))
        let second = try Logbook(directory: root.appending(path: "second"))
        first.companion.bind(for: first)
        second.companion.bind(for: second)
        await first.start("Boulder", automatic: false, health: false)
        let start = try XCTUnwrap(first.active)
        let update = try XCTUnwrap(first.companion.liveUpdate(for: start, pulse: nil))
        second.companion.applyLive(try JSONEncoder().encode(update))
        XCTAssertEqual(second.active?.id, start.id)
        await second.start("Outdoor", automatic: false, health: false)
        XCTAssertEqual(second.active?.id, start.id)
        second.save { try $0.startAttempt(start.json, grade: "V3", now: $1) }
        let climb = try XCTUnwrap(second.active)
        second.save { try $0.finishAttempt(climb.json, style: "Flash", now: $1) }
        first.companion.apply(try XCTUnwrap(second.companion.liveUpdate(for: second.active, pulse: nil)))
        XCTAssertEqual(first.active?.totals.sends, 1)
        first.save { try $0.pause(try XCTUnwrap(first.active).json, now: $1) }
        second.companion.apply(try XCTUnwrap(first.companion.liveUpdate(for: first.active, pulse: nil)))
        XCTAssertEqual(second.active?.session.phase, "paused")
        let reopened = try Logbook(directory: second.companionDirectory)
        let paused = try XCTUnwrap(reopened.active)
        reopened.save { try $0.finish(paused.json, now: $1) }
        let finished = try XCTUnwrap(reopened.history.first)
        try first.receive(finished.json)
        try first.receive(finished.json)
        XCTAssertNil(first.active)
        XCTAssertEqual(first.history.map(\.id), [start.id])
        XCTAssertEqual(first.history.first?.totals.sends, 1)
        let restored = try Logbook(directory: first.companionDirectory)
        restored.companion.bind(for: restored)
        restored.companion.apply(update)
        XCTAssertNil(restored.active)
    }

    @MainActor
    func testIndependentOverlapsConvergeAndSurviveRedelivery() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let core = book.core
        let t = milliseconds() - 500_000
        func recording(_ device: String, _ offset: Int64, _ at: Int64, _ grade: String) throws -> String {
            let start = try core.start(mode: "Boulder", now: t + offset)
            let climb = try core.startAttempt(start, grade: grade, now: t + at)
            let rest = try core.finishAttempt(climb, style: "Flash", now: t + at + 5000)
            return try core.markRecording(core.finish(rest, now: t + 400_000), device: device, at: t + 400_000)
        }
        let watch = try recording("watch", 0, 120_000, "V3")
        let phone = try recording("phone", 60_000, 180_000, "V5")
        for (index, pair) in [[phone, watch], [watch, phone]].enumerated() {
            let folder = root.appending(path: String(index))
            let receiver = try Logbook(directory: folder)
            for raw in pair { try receiver.receive(raw) }
            // Simulate a crash between the canonical write and old-file removal.
            let unfinished = try core.start(mode: "Boulder", now: t + 60_000)
            try Data(unfinished.utf8).write(to: folder.appending(path: "\(t + 60_000).json"))
            let reopened = try Logbook(directory: folder)
            XCTAssertNil(reopened.active)
            XCTAssertNil(reopened.recorderEntry)
            for raw in pair { try reopened.receive(raw) }
            XCTAssertEqual(reopened.history.map(\.id), [t])
            XCTAssertEqual(reopened.history.first?.session.attempts.compactMap(\.grade), ["V3", "V5"])
            XCTAssertEqual(reopened.history.first?.totals.routes, 2)
            reopened.companion.bind(for: reopened)
            let stale = LiveStatus(id: t + 60_000, title: "Boulder", phase: "rest", grade: nil, sends: 0,
                                   routes: 0, elapsed: 0, pulse: nil, updated: Date())
            reopened.companion.applyLive(try JSONEncoder().encode(stale))
            XCTAssertNil(reopened.companion.remote)
        }
        try book.receive(phone)
        let ambiguous = try recording("watch", 0, 181_000, "V4")
        try book.receive(ambiguous)
        let restored = try Logbook(directory: root)
        XCTAssertEqual(restored.history.count, 2)
        XCTAssertTrue(restored.history.allSatisfy { restored.needsReview($0) })
    }

    @MainActor
    func testDiscardOnlyClearsAnUnchangedMirror() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let sender = try Logbook(directory: root.appending(path: "source"))
        sender.companion.bind(for: sender)
        await sender.start("Boulder", automatic: false, health: false)
        let start = try XCTUnwrap(sender.active)
        let starting = try XCTUnwrap(sender.companion.liveUpdate(for: start, pulse: nil))
        sender.save { try $0.pause(start.json, now: $1) }
        sender.discard(try XCTUnwrap(sender.active))
        let idle = try XCTUnwrap(sender.companion.liveUpdate(for: nil, pulse: nil))
        for edited in [false, true] {
            let book = try Logbook(directory: root.appending(path: String(edited)))
            book.companion.bind(for: book)
            book.companion.apply(starting)
            if edited {
                book.save { try $0.startAttempt(start.json, grade: "V2", now: $1) }
                let climb = try XCTUnwrap(book.active)
                book.save { try $0.finishAttempt(climb.json, style: "Flash", now: $1) }
            }
            book.companion.apply(idle)
            XCTAssertEqual(book.active != nil, edited)
        }
    }

    #if os(iOS)

    @MainActor
    func testAreasWithSameLeafNameKeepDistinctFileIdentity() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        try book.importAreaData(areaFixture.replacingOccurrences(of: "\"Wall\"", with: "\"Wall\",\"path\":[\"North\",\"Wall\"]"))
        try book.importAreaData(areaFixture.replacingOccurrences(of: "\"Wall\"", with: "\"Wall\",\"path\":[\"South\",\"Wall\"]"))
        XCTAssertEqual(Set(book.downloadedAreas.map(\.file)).count, 2)
        XCTAssertEqual(Set(book.downloadedAreas.map(\.path)), ["North › Wall", "South › Wall"])
        XCTAssertEqual(Set(book.downloadedAreas.map(\.routes)), [1])
    }

    @MainActor
    func testAreaDeletionPersistsAfterReloadAndStaleIdentityFails() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        try book.importAreaData(areaFixture.replacingOccurrences(of: "\"Wall\"", with: "\"Wall\",\"path\":[\"North\",\"Wall\"]"))
        try book.importAreaData(areaFixture.replacingOccurrences(of: "\"Wall\"", with: "\"Wall\",\"path\":[\"South\",\"Wall\"]"))
        let file = try XCTUnwrap(book.downloadedAreas.first(where: { $0.path == "North › Wall" })?.file)
        XCTAssertEqual(book.downloadedAreas.count, 2)
        try book.deleteArea(file: file)
        XCTAssertThrowsError(try book.deleteArea(file: file))
        let reloaded = try Logbook(directory: root)
        XCTAssertEqual(reloaded.downloadedAreas.map(\.path), ["South › Wall"])
        XCTAssertEqual(reloaded.downloadedAreas.map(\.routes), [1])
    }

    @MainActor
    func testAreaDeletionFailureLeavesInMemoryPack() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        try book.importAreaData(areaFixture)
        let file = try XCTUnwrap(book.downloadedAreas.first?.file)
        try FileManager.default.removeItem(at: file.deletingLastPathComponent())
        XCTAssertThrowsError(try book.deleteArea(file: file))
        XCTAssertEqual(book.downloadedAreas.count, 1)
    }
    #endif

    @MainActor
    func testNestedAreasAfterReload() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let pack = #"{"name":"West Wall","path":["Valley","West","Wall"],"source":"test","routes":[{"name":"Arch","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"}]},{"name":"Block","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"boulder","system":"V","grade":"V3"}]}]}"#
        try book.importAreaData(pack)
        try book.importAreaData(pack.replacingOccurrences(of: "West", with: "East").replacingOccurrences(of: "Arch", with: "Ramp"))
        let saved = try Logbook(directory: root)
        XCTAssertEqual(saved.areaChildren(of: []), [["Valley"]])
        XCTAssertEqual(saved.areaChildren(of: ["Valley"]), [["Valley", "East"], ["Valley", "West"]])
        let routes = try saved.routes(inSubtree: ["Valley"], mode: "Outdoor")
        XCTAssertEqual(routes.map(\.name).sorted(), ["Arch", "Ramp"])
        XCTAssertEqual(routes.compactMap(\.area).sorted(), ["Valley › East › Wall", "Valley › West › Wall"])
        XCTAssertEqual(try saved.routes(inSubtree: ["Valley", "West"], mode: "Boulder").map(\.name), ["Block"])
        XCTAssertEqual(try saved.routes(inSubtree: ["Valley", "East"], mode: "Outdoor").first?.area, "Valley › East › Wall")
    }

    @MainActor
    func testUngradedClimbsSurviveRestoreAndSave() throws {
        for mode in ["Outdoor", "Boulder"] {
            let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: root) }
            let book = try Logbook(directory: root)
            book.save { try $0.start(mode: mode, now: $1) }
            XCTAssertEqual(book.grade, "")
            book.startAttempt(try XCTUnwrap(book.active), grade: book.grade)
            let restored = try Logbook(directory: root)
            let active = try XCTUnwrap(restored.active)
            XCTAssertNil(try XCTUnwrap(active.session.current).grade)
            restored.save(active) { try restored.core.finishAttempt($0, style: "Flash", now: $1) }
            let rest = try XCTUnwrap(restored.active)
            XCTAssertEqual(restored.grade, "")
            restored.save(rest) { try restored.core.finish($0, now: $1) }
            let saved = try XCTUnwrap(Logbook(directory: root).history.first)
            XCTAssertNil(try XCTUnwrap(saved.session.attempts.first).grade)
            XCTAssertEqual(saved.totals.sends, 1)
            XCTAssertTrue(saved.totals.hardest.isEmpty)
        }
    }

    @MainActor
    func testSystemAndDisciplineChangesKeepOutdoorBoulderUngraded() throws {
        for mode in ["Outdoor", "Boulder"] {
            let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: root) }
            let book = try Logbook(directory: root)
            book.save { try $0.start(mode: mode, now: $1) }
            XCTAssertEqual(book.grade, "")

            let choices = try book.core.choices(mode: mode, discipline: mode == "Boulder" ? "boulder" : "lead")
            let otherSystem = try XCTUnwrap(choices.systems.last)
            book.setSystem(otherSystem)
            let configured = try XCTUnwrap(book.active)
            XCTAssertEqual(configured.session.system, otherSystem)
            XCTAssertNil(configured.session.grade)
            XCTAssertEqual(book.grade, "")

            if mode == "Outdoor" {
                book.setDiscipline("top-rope")
                let roped = try XCTUnwrap(book.active)
                XCTAssertEqual(roped.session.discipline, "top-rope")
                XCTAssertEqual(roped.session.system, otherSystem)
                XCTAssertNil(roped.session.grade)
                XCTAssertEqual(book.grade, "")
            }
        }
    }

    @MainActor
    func testTrainingTitleRequiresAPlannedSession() throws {
        let core = try CruxCore()
        let plan = #"{"discipline":"lead","system":"YDS","grade":"5.8","reps":2,"restSeconds":5}"#
        let initial = try core.start(mode: "Indoor", now: 1000)
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(initial.utf8)) as? [String: Any])
        legacy["plan"] = try JSONSerialization.jsonObject(with: Data(plan.utf8))
        legacy["planStartedAt"] = 1000
        let training = String(decoding: try JSONSerialization.data(withJSONObject: legacy), as: UTF8.self)
        XCTAssertEqual(try Entry(training, core: core).title, "Training")
        legacy["plan"] = NSNull()
        let cleared = String(decoding: try JSONSerialization.data(withJSONObject: legacy), as: UTF8.self)
        XCTAssertEqual(try Entry(cleared, core: core).title, "Climbing")
        for mode in ["Indoor", "Outdoor"] {
            let free = try core.start(mode: mode, now: 1000)
            XCTAssertEqual(try Entry(free, core: core).title, "Climbing")
        }
    }

    @MainActor
    func testOutdoorAreaPackValidation() async throws {
        let core = try CruxCore()
        let area = #"{"name":"Test Crag","source":"test","routes":[{"name":"Line","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"}]}],"approach":[],"lines":[]}"#
        let checked = try core.validateArea(area)
        XCTAssertTrue(checked.contains("Test Crag"))
    }

    @MainActor
    func testRecordingAndCompanionImport() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let sender = root.appending(path: "sender")
        let receiver = root.appending(path: "receiver")
        let book = try Logbook(directory: sender)
        let peer = try Logbook(directory: receiver)
        let now = milliseconds() - 10000
        book.save { core, _ in try core.start(mode: "Boulder", now: now) }
        let start = try XCTUnwrap(book.active)
        book.save { core, _ in try core.startAttempt(start.json, grade: "V4", now: now + 1000) }
        book.sample(heartRate: 134)
        let climb = try XCTUnwrap(book.active)
        book.save { try $0.pause(climb.json, now: $1) }
        let recovered = try Logbook(directory: sender)
        let paused = try XCTUnwrap(recovered.active)
        XCTAssertEqual(paused.session.phase, "paused")
        XCTAssertEqual(paused.totals.heartRateAvg, 134)
        XCTAssertThrowsError(try peer.receive(paused.json))
        XCTAssertThrowsError(try peer.receive("invalid JSON"))
        recovered.save { try $0.resume(paused.json, now: $1) }
        let resumed = try XCTUnwrap(recovered.active)
        recovered.save { try $0.finishAttempt(resumed.json, style: "Flash", now: $1) }
        let rest = try XCTUnwrap(recovered.active)
        recovered.save { try $0.finish(rest.json, now: $1) }
        let finished = try XCTUnwrap(recovered.history.first)
        try peer.receive(finished.json)
        try peer.receive(finished.json)
        XCTAssertNil(peer.active)
        XCTAssertEqual(peer.history.count, 1)
        XCTAssertEqual(peer.history.first?.totals.sends, 1)
        let conflict = finished.json.replacingOccurrences(of: "V4", with: "V5")
        XCTAssertThrowsError(try peer.receive(conflict))
        let reopened = try Logbook(directory: receiver)
        XCTAssertEqual(reopened.history.map(\.json), [finished.json])
    }

    @MainActor
    func testPreferredGradeSystemIsAppliedAtomicallyAtStart() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)

        await book.start("Boulder", automatic: false, health: false, preferredSystem: "Font")
        XCTAssertEqual(book.active?.session.system, "Font")
        XCTAssertNil(book.active?.session.grade)
        XCTAssertEqual(book.grade, "")

        let otherRoot = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: otherRoot) }
        let otherBook = try Logbook(directory: otherRoot)
        await otherBook.start("Outdoor", automatic: false, health: false, preferredSystem: "invalid")
        XCTAssertEqual(otherBook.active?.session.system, "YDS")
    }

    @MainActor
    func testPausedOutdoorAndBoulderCanSaveOrDiscard() throws {
        for mode in ["Outdoor", "Boulder"] {
            let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: root) }
            let book = try Logbook(directory: root)
            let now = milliseconds() - 10000
            book.save { core, _ in try core.start(mode: mode, now: now) }
            let started = try XCTUnwrap(book.active)
            book.save { core, _ in try core.startAttempt(started.json, grade: mode == "Boulder" ? "V3" : "5.8", now: now + 1000) }
            let climbing = try XCTUnwrap(book.active)
            book.save { try $0.pause(climbing.json, now: $1) }
            let paused = try XCTUnwrap(book.active)
            book.save(paused) { try book.core.finish($0, now: $1) }
            XCTAssertNil(book.active)
            XCTAssertEqual(book.history.first?.session.phase, "finished")
            XCTAssertEqual(book.history.first?.session.attempts.first?.style, "Attempt")
            XCTAssertEqual(try Logbook(directory: root).history.count, 1)

            let discardRoot = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: discardRoot) }
            let discardBook = try Logbook(directory: discardRoot)
            discardBook.save { core, _ in try core.start(mode: mode, now: now) }
            let rest = try XCTUnwrap(discardBook.active)
            discardBook.save(rest) { try discardBook.core.pause($0, now: $1) }
            let pausedRest = try XCTUnwrap(discardBook.active)
            discardBook.discard(pausedRest)
            XCTAssertNil(discardBook.active)
            XCTAssertTrue(discardBook.history.isEmpty)
            let reopened = try Logbook(directory: discardRoot)
            XCTAssertNil(reopened.active)
            XCTAssertTrue(reopened.history.isEmpty)
            reopened.save { core, _ in try core.start(mode: mode, now: now + 5000) }
            let replacement = try XCTUnwrap(reopened.active)
            reopened.save(replacement) { try reopened.core.pause($0, now: $1) }
            let replacementPaused = try XCTUnwrap(reopened.active)
            reopened.discard(pausedRest)
            XCTAssertEqual(reopened.active?.id, replacementPaused.id)
            let file = discardRoot.appending(path: "\(replacementPaused.id).json")
            try FileManager.default.removeItem(at: file)
            reopened.discard(replacementPaused)
            XCTAssertEqual(reopened.active?.session.phase, "paused")
            XCTAssertNotNil(reopened.error)
        }
    }

    @MainActor
    func testPausedOutdoorEndPitchUpdatesRecorderWithoutSavingAndLinksRestart() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let now = milliseconds() - 10000
        book.save { core, _ in try core.start(mode: "Outdoor", now: now) }
        let started = try XCTUnwrap(book.active)
        book.save { core, _ in try core.startAttempt(started.json, grade: "5.8", now: now + 1000) }
        let climbing = try XCTUnwrap(book.active)
        book.save { core, _ in try core.pause(climbing.json, now: now + 5000) }
        let paused = try XCTUnwrap(book.active)

        book.endPitch(paused)

        let rest = try XCTUnwrap(book.active)
        XCTAssertEqual(rest.session.phase, "rest")
        XCTAssertEqual(book.recorderEntry?.session.phase, "rest")
        XCTAssertTrue(rest.session.nextPitch == true)
        XCTAssertTrue(book.history.isEmpty)

        book.save { core, time in try core.startAttempt(rest.json, grade: "5.8", now: time) }
        let next = try XCTUnwrap(book.active)
        XCTAssertEqual(next.session.current?.routeIndex, rest.session.attempts.first?.routeIndex)
        XCTAssertTrue(next.session.current?.linkedPitch == true)
        XCTAssertTrue(book.history.isEmpty)
    }

    @MainActor
    func testLocalOverlayEditsDoNotRewriteRecording() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let now = milliseconds() - 10000
        book.save { core, _ in try core.start(mode: "Boulder", now: now) }
        let started = try XCTUnwrap(book.active)
        book.save { core, _ in try core.startAttempt(started.json, grade: "V3", now: now + 1000) }
        let climbing = try XCTUnwrap(book.active)
        book.save { core, _ in try core.finishAttempt(climbing.json, style: "Attempt", now: now + 2000) }
        let rest = try XCTUnwrap(book.active)
        book.save { core, _ in try core.finish(rest.json, now: now + 3000) }
        let originalURL = root.appending(path: "\(now).json")
        let original = try String(contentsOf: originalURL, encoding: .utf8)
        let saved = try XCTUnwrap(book.history.first)
        book.edit(saved, index: 0, grade: "V4", style: "Flash", route: "Orange wall", beta: "", falls: 0,
                  pitches: 1, effort: 6, climbExcluded: false, ascent: nil, longestFall: nil)
        XCTAssertEqual(try String(contentsOf: originalURL, encoding: .utf8), original)
        XCTAssertEqual(book.history.first?.session.attempts.first?.grade, "V4")
        XCTAssertEqual(book.history.first?.session.attempts.first?.style, "Flash")
        let reopened = try Logbook(directory: root)
        try reopened.receive(original)
        XCTAssertNil(reopened.error)
        XCTAssertEqual(reopened.history.count, 1)
        XCTAssertEqual(reopened.history.first?.session.attempts.first?.grade, "V4")
        XCTAssertEqual(reopened.history.first?.totals.sends, 1)

        let edited = try XCTUnwrap(reopened.history.first)
        XCTAssertTrue(reopened.edit(edited, index: 0, grade: "", style: "Flash", route: "Orange wall", beta: "",
                                    falls: 0, pitches: 1, effort: 6, climbExcluded: false, ascent: nil, longestFall: nil))
        let cleared = try XCTUnwrap(Logbook(directory: root).history.first?.session.attempts.first)
        XCTAssertNil(cleared.grade)
        XCTAssertEqual(cleared.style, "Flash")
        XCTAssertEqual(try String(contentsOf: originalURL, encoding: .utf8), original)
    }

    @MainActor
    func testClimbEditClearsMeasurementsKeepsEmptyRouteAndReportsValidationFailure() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let now = milliseconds() - 10000
        let pack = #"{"name":"Test Crag","source":"test","routes":[{"name":"Recorded route","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"}]}],"approach":[],"lines":[]}"#
        try book.importAreaData(pack)
        let route = try XCTUnwrap(book.core.routes(areas: book.areaPacks).first)
        book.save { core, _ in try core.start(mode: "Outdoor", now: now) }
        book.selectRoute(route)
        let selected = try XCTUnwrap(book.active)
        book.save { core, _ in try core.startAttempt(selected.json, grade: "5.8", now: now + 1000) }
        let climbing = try XCTUnwrap(book.active)
        book.save { core, _ in try core.finishAttempt(climbing.json, style: "Attempt", now: now + 2000) }
        let rest = try XCTUnwrap(book.active)
        book.save { core, _ in try core.finish(rest.json, now: now + 3000) }
        let entry = try XCTUnwrap(book.history.first)
        let originalURL = root.appending(path: "\(now).json")
        let original = try String(contentsOf: originalURL, encoding: .utf8)
        XCTAssertEqual(entry.session.attempts.first?.routeName, "Recorded route")
        XCTAssertTrue(book.edit(entry, index: 0, grade: "5.8", style: "Flash", route: "Recorded route", beta: "",
                                falls: 1, pitches: 1, effort: nil, climbExcluded: false, ascent: 12, longestFall: 4))
        let edited = try XCTUnwrap(book.history.first)
        XCTAssertTrue(book.edit(edited, index: 0, grade: "5.8", style: "Flash", route: "", beta: "",
                                falls: 1, pitches: 1, effort: nil, climbExcluded: false, ascent: nil, longestFall: nil))
        let cleared = try XCTUnwrap(book.history.first?.session.attempts.first)
        XCTAssertNil(cleared.ascentM)
        XCTAssertNil(cleared.maxFallM)
        XCTAssertEqual(cleared.falls, 1)
        XCTAssertEqual(cleared.routeName, "")
        XCTAssertEqual(try String(contentsOf: originalURL, encoding: .utf8), original)
        XCTAssertFalse(book.edit(try XCTUnwrap(book.history.first), index: 0, grade: "not-a-grade", style: "Flash", route: "",
                                 beta: "", falls: 1, pitches: 1, effort: nil, climbExcluded: false, ascent: nil, longestFall: nil))
        XCTAssertNotNil(book.error)
        let reopened = try Logbook(directory: root)
        XCTAssertNil(reopened.history.first?.session.attempts.first?.ascentM)
        XCTAssertNil(reopened.history.first?.session.attempts.first?.maxFallM)
        XCTAssertEqual(reopened.history.first?.session.attempts.first?.routeName, "")
    }

    func testLiveStatusDropsLocationDataFromOlderCompanions() throws {
        let data = Data(#"{"id":1,"title":"Climbing","phase":"climb","sends":1,"routes":2,"elapsed":3000,"updated":0,"trace":[[1,2]],"pins":[[3,4]]}"#.utf8)
        let status = try JSONDecoder().decode(LiveStatus.self, from: data)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(status)) as? [String: Any])
        XCTAssertEqual(fields["phase"] as? String, "climb")
        XCTAssertNil(fields["trace"])
        XCTAssertNil(fields["pins"])
    }

    @MainActor
    func testOfflineRouteAdvancesThenClearsWithoutStartingGPS() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let pack = #"{"name":"Test Crag","source":"test","routes":[{"name":"Line","point":{"lat":37.7,"lon":-119.6},"pitches":[{"discipline":"rock","system":"YDS","grade":"5.8"},{"discipline":"rock","system":"YDS","grade":"5.9"}]}],"approach":[],"lines":[]}"#
        try book.importAreaData(pack)
        try book.importAreaData(pack)
        XCTAssertEqual(book.areaPacks.count, 1)
        let route = try XCTUnwrap(book.core.routes(areas: book.areaPacks).first)
        book.save { try $0.start(mode: "Outdoor", now: $1) }
        book.selectRoute(route)
        XCTAssertEqual(book.grade, "5.8")
        let rest = try XCTUnwrap(book.active)
        book.save { try $0.startAttempt(rest.json, grade: book.grade, now: $1) }
        let climb = try XCTUnwrap(book.active)
        book.save { try $0.finishAttempt(climb.json, style: "Onsight", now: $1) }
        XCTAssertEqual(book.grade, "5.9")
        book.selectRoute(nil)
        XCTAssertNil(book.active?.session.selectedRoute)
    }

    @MainActor
    func testDiscardClearsOnlineSuggestionOptIn() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        book.save { try $0.start(mode: "Boulder", now: $1) }
        book.suggestOnline = true
        let active = try XCTUnwrap(book.active)
        book.save(active) { try book.core.pause($0, now: $1) }
        book.discard(try XCTUnwrap(book.active))
        XCTAssertFalse(book.suggestOnline)
    }

    @MainActor
    func testRecorderControlsStayStableWhileActionsUseLatestSamples() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let now = milliseconds() - 10000
        book.save { core, _ in try core.start(mode: "Boulder", now: now) }
        let displayed = try XCTUnwrap(book.recorderEntry)
        book.sample(heartRate: 134)
        XCTAssertEqual(book.recorderEntry?.json, displayed.json)
        XCTAssertNotEqual(book.active?.json, displayed.json)
        book.startAttempt(displayed, grade: "V3")
        XCTAssertEqual(book.active?.totals.heartRateAvg, 134)
        XCTAssertEqual(book.recorderEntry?.session.phase, "climb")
        let restored = try Logbook(directory: root)
        let climb = try XCTUnwrap(restored.recorderEntry)
        XCTAssertEqual(climb.json, book.active?.json)
        restored.save(climb) { try restored.core.finishAttempt($0, style: "Flash", now: $1) }
        XCTAssertEqual(restored.grade, "")
        let rest = try XCTUnwrap(restored.recorderEntry)
        restored.save(rest) { try restored.core.finish($0, now: $1) }
        XCTAssertNil(restored.recorderEntry)
        XCTAssertEqual(restored.history.first?.totals.heartRateAvg, 134)
    }

    @MainActor
    func testStartAttemptIgnoresOldEntryFromDifferentSession() throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let book = try Logbook(directory: root)
        let now = milliseconds() - 10000
        let old = try Entry(book.core.start(mode: "Boulder", now: now - 10000), core: book.core)
        book.save { core, _ in try core.start(mode: "Boulder", now: now) }
        let current = try XCTUnwrap(book.active)
        book.startAttempt(old, grade: "V3")
        XCTAssertEqual(book.active?.json, current.json)
    }

    #if os(iOS)
    @MainActor
    func testAreaStatusResolution() throws {
        let companion = Companion()
        let raw = areaFixture
        let id = Companion.digest(for: raw)
        let file = URL.temporaryDirectory.appending(path: "wall.json")
        func status() -> AreaStatus { companion.areaStatus(file: file, raw: raw) }
        func report(_ date: Date, ids: Set<Data> = [], rejected: Set<Data> = []) throws {
            let snapshot = AreaInventory(ids: ids, checked: date, rejected: rejected)
            companion.receiveInventory(try JSONEncoder().encode(snapshot))
        }

        let now = Date(timeIntervalSinceReferenceDate: 100)
        XCTAssertEqual(status(), .waiting)
        try report(now, ids: [Companion.digest(for: raw + "other")])
        XCTAssertEqual(status(), .missing(now))
        companion.transferStarted(id)
        XCTAssertEqual(status(), .sending)
        companion.transferFinished(id, succeeded: false)
        XCTAssertEqual(status(), .failed)
        companion.transferStarted(id)
        companion.transferFinished(id, succeeded: true)
        XCTAssertEqual(status(), .waiting)
        try report(now + 1, rejected: [id])
        XCTAssertEqual(status(), .failed)
        try report(now + 2, ids: [id])
        companion.transferFinished(id, succeeded: true)
        try report(now + 1)
        XCTAssertEqual(status(), .onWatch(now + 2))
        try report(now + 3)
        XCTAssertEqual(status(), .missing(now + 3))
    }
    #endif
}
