import AVFoundation
import Foundation
import Observation

enum MemoError: LocalizedError {
    case invalidIdentity, exists, unavailable, tooLarge
    var errorDescription: String? {
        switch self {
        case .invalidIdentity: "Invalid memo session or pin."
        case .exists: "Delete the existing memo before recording another."
        case .unavailable: "The memo is missing or unreadable."
        case .tooLarge: "The memo exceeds the sharing limit."
        }
    }
}

enum MemoStore {
    static let sharingLimit = 2 * 1024 * 1024
    static func fileName(session: Int64, pin: Int) throws -> String {
        guard session >= 0, (0...12).contains(pin) else { throw MemoError.invalidIdentity }
        return pin == 0 ? "crux-\(session).m4a" : "crux-\(session)-pin-\(pin).m4a"
    }
    static func url(session: Int64, pin: Int) throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                    appropriateFor: nil, create: true)
            .appending(path: "AudioMemos", directoryHint: .isDirectory)
            .appending(path: fileName(session: session, pin: pin))
    }
    static func validate(_ url: URL) throws -> URL {
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: true)
            .appending(path: "AudioMemos", directoryHint: .isDirectory).standardizedFileURL
        let candidate = url.standardizedFileURL
        guard candidate.deletingLastPathComponent() == root,
              FileManager.default.fileExists(atPath: candidate.path),
              let size = try? candidate.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size > 0 else { throw MemoError.unavailable }
        guard size <= sharingLimit else { throw MemoError.tooLarge }
        let audio = try AVAudioPlayer(contentsOf: candidate)
        guard audio.duration > 0 else { throw MemoError.unavailable }
        return candidate
    }
    static func remove(session: Int64, pin: Int) throws {
        let file = try url(session: session, pin: pin)
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }
    static func importData(_ data: Data, session: Int64, pin: Int) throws {
        guard !data.isEmpty else { throw MemoError.unavailable }
        guard data.count <= sharingLimit else { throw MemoError.tooLarge }
        let destination = try url(session: session, pin: pin)
        guard !FileManager.default.fileExists(atPath: destination.path) else { throw MemoError.exists }
        let audio = try AVAudioPlayer(data: data)
        guard audio.duration > 0 else { throw MemoError.unavailable }
        try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: destination, options: .withoutOverwriting)
    }
}

@MainActor @Observable
final class AudioMemo: NSObject, AVAudioRecorderDelegate, AVAudioPlayerDelegate {
    private(set) var recording = false
    private(set) var playing = false
    private(set) var hasMemo = false
    private(set) var error: String?
    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var sessionID: Int64?
    private var pin = 0
    private var requestID = UUID()
    private var recordingURL: URL?

    override init() { super.init() }

    func refresh(session: Int64, pin: Int) {
        if sessionID != session || self.pin != pin {
            requestID = UUID()
            if recording { stop() }
        }
        sessionID = session; self.pin = pin
        hasMemo = (try? MemoStore.url(session: session, pin: pin)).map { FileManager.default.fileExists(atPath: $0.path) } ?? false
    }
    func record(session: Int64, pin: Int) {
        guard !recording && !playing else { return }
        do {
            sessionID = session; self.pin = pin
            let request = UUID()
            requestID = request
            let file = try MemoStore.url(session: session, pin: pin)
            guard !FileManager.default.fileExists(atPath: file.path) else { throw MemoError.exists }
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            AVAudioApplication.requestRecordPermission { [weak self] allowed in
                Task { @MainActor in
                    guard let self, self.requestID == request else { return }
                    guard allowed else { self.error = "Microphone access was not granted."; return }
                    self.beginRecording(file)
                }
            }
        } catch { self.error = error.localizedDescription }
    }
    private func beginRecording(_ file: URL) {
        let temporary = file.deletingLastPathComponent().appending(path: ".recording-\(UUID().uuidString).m4a")
        recordingURL = temporary
        do {
            guard !FileManager.default.fileExists(atPath: file.path) else { throw MemoError.exists }
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.playAndRecord, mode: .default)
            try audio.setActive(true)
            let made = try AVAudioRecorder(url: temporary, settings: [AVFormatIDKey: Int(kAudioFormatMPEG4AAC), AVSampleRateKey: 22_050,
                                                                      AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48_000])
            made.delegate = self
            guard made.prepareToRecord(), made.record(forDuration: 20) else { throw MemoError.unavailable }
            recorder = made; recording = true
        } catch {
            recordingURL = nil
            self.error = error.localizedDescription
            try? FileManager.default.removeItem(at: temporary)
            try? AVAudioSession.sharedInstance().setActive(false)
        }
    }
    func play(session: Int64, pin: Int) {
        guard !recording && !playing else { return }
        do {
            let file = try MemoStore.validate(MemoStore.url(session: session, pin: pin))
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
            let made = try AVAudioPlayer(contentsOf: file); made.delegate = self; player = made
            playing = made.play()
        } catch { self.error = error.localizedDescription }
    }
    func stop() {
        requestID = UUID()
        let wasActive = recorder != nil || player != nil
        if let recorder {
            recorder.stop()
            self.recorder = nil
            finishRecording()
        }
        player?.stop(); player = nil
        recording = false; playing = false
        if let sessionID { refresh(session: sessionID, pin: pin) }
        if wasActive { try? AVAudioSession.sharedInstance().setActive(false) }
    }
    func delete(session: Int64, pin: Int) {
        stop()
        do { try MemoStore.remove(session: session, pin: pin); hasMemo = false }
        catch { self.error = error.localizedDescription }
    }
    func shareURL(session: Int64, pin: Int) throws -> URL { try MemoStore.validate(MemoStore.url(session: session, pin: pin)) }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.stop() }
    }

    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in
            guard self.recorder === recorder else { return }
            self.recorder = nil; self.recording = false; self.finishRecording()
            try? AVAudioSession.sharedInstance().setActive(false)
        }
    }

    private func finishRecording() {
        guard let source = recordingURL else { return }
        recordingURL = nil
        do {
            let valid = try MemoStore.validate(source)
            guard let sessionID else { throw MemoError.invalidIdentity }
            let destination = try MemoStore.url(session: sessionID, pin: pin)
            guard !FileManager.default.fileExists(atPath: destination.path) else { throw MemoError.exists }
            try FileManager.default.moveItem(at: valid, to: destination)
            hasMemo = true
        } catch {
            self.error = error.localizedDescription
            try? FileManager.default.removeItem(at: source)
        }
    }
}
