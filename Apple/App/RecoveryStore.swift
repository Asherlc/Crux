import Foundation

struct RecoveryStore {
    let directory: URL
    init(sessions: URL) throws {
        directory = sessions.appending(path: "Recovery", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    func url(_ session: Int64) -> URL { directory.appending(path: "\(session).json") }
    func read(_ session: Int64) -> String? {
        try? String(contentsOf: url(session), encoding: .utf8)
    }
    func write(_ record: String, session: Int64) throws {
        try record.write(to: url(session), atomically: true, encoding: .utf8)
    }
}
