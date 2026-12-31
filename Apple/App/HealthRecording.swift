import Foundation
import HealthKit

/// The Health identity is the original recording's start, even if a logbook
/// merge later moves the canonical start to an earlier timestamp.
struct HealthRecording {
    static let ownerKey = "com.asherlc.crux.recorder"
    static func syncID(_ id: Int64) -> String { "com.asherlc.crux.climbing.\(id)" }
    static func metadata(id: Int64, owner: String) -> [String: Any] {
        [HKMetadataKeySyncIdentifier: syncID(id), HKMetadataKeySyncVersion: 1, ownerKey: owner]
    }

    let id: Int64
    let owner: String
    let uuid: UUID
    let start: Date
    let end: Date
    let containsMeasurements: Bool

    static func matches(_ original: Session, source: String, metadata: [String: Any],
                        start: Date, end: Date) -> Bool {
        guard let owner = original.appleHealthOwner, ["phone", "watch"].contains(owner),
              let id = original.appleWorkoutID, id == original.startedAt,
              let finish = original.finishedAt, original.appleHealth == true,
              original.phase == "finished", original.appleIDs == nil,
              ["com.asherlc.crux", "com.asherlc.crux.watchkitapp"].contains(source),
              metadata[HKMetadataKeyWasUserEntered] as? Bool != true,
              metadata[ownerKey] as? String == owner,
              metadata[HKMetadataKeySyncIdentifier] as? String == syncID(id),
              metadata[HKMetadataKeySyncVersion] as? Int == 1 else { return false }
        return end > start && abs(start.timeIntervalSince1970 * 1000 - Double(id)) < 1000 &&
            abs(end.timeIntervalSince1970 * 1000 - Double(finish)) < 1000
    }

    static func verified(_ workout: HKWorkout, original: Session) -> HealthRecording? {
        guard workout.workoutActivityType == .climbing, let metadata = workout.metadata,
              let owner = original.appleHealthOwner,
              matches(original, source: workout.sourceRevision.source.bundleIdentifier, metadata: metadata,
                      start: workout.startDate, end: workout.endDate) else { return nil }
        let known = [ownerKey, HKMetadataKeySyncIdentifier, HKMetadataKeySyncVersion,
                     HKMetadataKeyIndoorWorkout, HKMetadataKeyWasUserEntered]
        let measured = !workout.allStatistics.isEmpty || workout.workoutActivities.count > 1 ||
            workout.workoutActivities.contains { !$0.allStatistics.isEmpty || !($0.metadata ?? [:]).isEmpty } ||
            metadata.keys.contains { !known.contains($0) }
        return HealthRecording(id: original.startedAt, owner: owner, uuid: workout.uuid, start: workout.startDate,
                               end: workout.endDate, containsMeasurements: measured)
    }

    /// Each device can retire only its own saved UUID. Never combine two
    /// partially overlapping Health workouts or assume samples are redundant.
    func canRetire(keeping other: HealthRecording, localUUID: UUID, device: String) -> Bool {
        guard owner == device, owner != other.owner, uuid == localUUID, end > start,
              uuid != other.uuid, id != other.id, !containsMeasurements,
              other.start <= start, other.end >= end else { return false }
        return other.start < start || other.end > end || other.owner == "watch"
    }
}

extension Logbook {
    private func healthFile(_ id: Int64) -> URL { companionDirectory.appending(path: "\(id).health") }

    func healthSaved(id: Int64, uuid: UUID) {
        do {
            try uuid.uuidString.write(to: healthFile(id), atomically: true, encoding: .utf8)
            if let entry = history.first(where: { $0.recordingIDs.contains(id) }) { checkHealthDuplicates(entry) }
        } catch {
            self.error = "The workout was saved, but Crux couldn’t store its Apple Health ID."
        }
    }

    func checkHealthDuplicates(_ entry: Entry) {
        guard let ids = entry.session.appleIDs, ids.count == 2, ids[0] == entry.id, ids[0] < ids[1],
              entry.session.phase == "finished", entry.session.appleHealth == true,
              UserDefaults.standard.bool(forKey: "healthWorkouts"), workout.canRecord,
              !checkingHealth.contains(entry.id),
              ids.contains(where: { FileManager.default.fileExists(atPath: healthFile($0).path) }),
              !needsReview(entry) else { return }
        let originals = ids.compactMap { id -> Entry? in
            let file = companionDirectory.appending(path: "\(id).original")
            guard let json = try? String(contentsOf: file, encoding: .utf8),
                  let original = try? Entry(json, core: core),
                  original.id == id, original.session.mode == entry.session.mode,
                  original.session.appleSource == original.session.appleHealthOwner,
                  original.session.appleIDs == nil, original.session.finishedAt != nil else { return nil }
            return original
        }
        guard originals.count == 2,
              let watch = originals.first(where: { $0.session.appleSource == "watch" }),
              let phone = originals.first(where: { $0.session.appleSource == "phone" }) else { return }
        let local = Self.device == "watch" ? watch.session : phone.session
        let peer = Self.device == "watch" ? phone.session : watch.session
        guard let raw = try? String(contentsOf: healthFile(local.startedAt), encoding: .utf8),
              let uuid = UUID(uuidString: raw),
              (try? core.reconcile(watch: watch.json, phone: phone.json, now: milliseconds())) != nil else { return }
        checkingHealth.insert(entry.id)
        Task {
            defer { checkingHealth.remove(entry.id) }
            do {
                let predicate = HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier,
                                                             allowedValues: ids.map(HealthRecording.syncID))
                let query = HKSampleQueryDescriptor(predicates: [.workout(predicate)], sortDescriptors: [])
                let found = try await query.result(for: workout.store)
                guard found.count == 2, let mine = found.first(where: { $0.uuid == uuid }),
                      let other = found.first(where: { $0.uuid != uuid }),
                      let redundant = HealthRecording.verified(mine, original: local),
                      let keeper = HealthRecording.verified(other, original: peer),
                      redundant.canRetire(keeping: keeper, localUUID: uuid, device: Self.device),
                      mine.sourceRevision.source == HKSource.default(),
                      (mine.workoutEvents ?? []).elementsEqual(other.workoutEvents ?? [], by: {
                          $0.type == $1.type && $0.dateInterval == $1.dateInterval &&
                          ($0.metadata ?? [:]).isEmpty && ($1.metadata ?? [:]).isEmpty
                      }),
                      mine.metadata?[HKMetadataKeyIndoorWorkout] as? Bool == other.metadata?[HKMetadataKeyIndoorWorkout] as? Bool,
                      other.duration >= mine.duration,
                      history.contains(where: { $0.json == entry.json }),
                      (try? String(contentsOf: healthFile(local.startedAt), encoding: .utf8)) == raw,
                      !needsReview(entry), UserDefaults.standard.bool(forKey: "healthWorkouts"),
                      workout.canRecord else { return }
                try await workout.store.delete(mine)
                try? FileManager.default.removeItem(at: healthFile(local.startedAt))
            } catch {
                // Keep both records and retry on foreground after Health sync or unlock.
                return
            }
        }
    }
}
