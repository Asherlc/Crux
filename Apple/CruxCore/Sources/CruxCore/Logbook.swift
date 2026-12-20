import Foundation

public extension CruxCore {
    func overlayRead(_ raw: String) throws -> String { try call("overlayRead", raw) }
    func overlaySave(_ raw: String, session: String) throws -> String { try call("overlaySave", raw, session) }
    func overlayEdit(_ raw: String, startedAt: Int64, key: String, changes: String) throws -> String {
        try call("overlayEdit", raw, String(startedAt), key, changes)
    }
    func overlayRoute(_ raw: String, startedAt: Int64, index: Int, name: String) throws -> String {
        try call("overlayRoute", raw, String(startedAt), String(index), name)
    }
    func overlayActivity(_ raw: String, startedAt: Int64, excluded: Bool) throws -> String {
        try call("overlayActivity", raw, String(startedAt), String(excluded))
    }
    func overlayEffort(_ raw: String, startedAt: Int64, effort: String) throws -> String {
        try call("overlayEffort", raw, String(startedAt), effort)
    }
    func overlayNotes(_ raw: String, startedAt: Int64, notes: String) throws -> String {
        try call("overlayNotes", raw, String(startedAt), notes)
    }
    func keyFor(_ raw: String, startedAt: Int64, index: Int) throws -> String {
        try call("keyFor", raw, String(startedAt), String(index))
    }
    func trends(_ raw: String, unit: String, mode: String, now: Int64) throws -> String {
        try call("trends", raw, unit, mode, String(now))
    }
    func exportSessions(_ raw: String) throws -> String { try call("exportSessions", raw) }
    func importSessions(_ raw: String) throws -> [String] { try decode(call("importSessions", raw)) }
}
