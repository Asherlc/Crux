import CruxCore
import Foundation
import Observation

// Decode just the fields needed for display. Always write the complete core record.
struct Session: Decodable {
    struct Attempt: Decodable {
        let grade, style: String
        let duration: Int64
    }

    struct Current: Decodable {
        let grade: String
        let startedAt, pausedMs: Int64
    }

    let mode, phase, system: String
    let startedAt, pausedMs: Int64
    let current: Current?
    let attempts: [Attempt]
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
    private let directory = URL.applicationSupportDirectory.appending(path: "Sessions")
    private(set) var active: Entry?
    private(set) var history: [Entry] = []
    private(set) var grades: [String] = []
    var grade = ""
    var error: String?

    init() throws {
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
        grade = entry.session.current?.grade ?? entry.session.attempts.last?.grade ?? grades.first ?? ""
    }

    // One atomic file per session, including in-progress sessions. Only advance
    // the UI once the updated record has been written successfully.
    func save(_ action: (CruxCore, Int64) throws -> String) {
        do {
            let entry = try Entry(action(core, milliseconds()), core: core)
            if active == nil { try selectGrades(for: entry) }
            let file = directory.appending(path: "\(entry.id).json")
            try entry.json.write(to: file, atomically: true, encoding: .utf8)
            if entry.session.phase == "finished" {
                history.insert(entry, at: 0)
                active = nil
            } else {
                active = entry
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
