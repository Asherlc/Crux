import AVFoundation
import XCTest
#if os(watchOS)
@testable import CruxWatch
#else
@testable import Crux
#endif

final class MemoStoreTests: XCTestCase {
    func testMemoNamesAndPinValidation() throws {
        XCTAssertEqual(try MemoStore.fileName(session: 12345, pin: 0), "crux-12345.m4a")
        XCTAssertEqual(try MemoStore.fileName(session: 12345, pin: 12), "crux-12345-pin-12.m4a")
        XCTAssertThrowsError(try MemoStore.fileName(session: -1, pin: 0))
        XCTAssertThrowsError(try MemoStore.fileName(session: 1, pin: 13))
        XCTAssertThrowsError(try MemoStore.importData(Data([1, 2, 3]), session: 1, pin: 0))
        XCTAssertThrowsError(try MemoStore.importData(Data(repeating: 0, count: MemoStore.sharingLimit + 1), session: 1, pin: 0))
    }

    func testImportPlayableMemoAndRejectDuplicate() throws {
        let fixture = try makeMemoFixture()
        defer { try? FileManager.default.removeItem(at: fixture) }
        let data = try Data(contentsOf: fixture)
        let session = Int64.random(in: 1...Int64.max)
        var imported = false
        defer { if imported { try? MemoStore.remove(session: session, pin: 2) } }

        try MemoStore.importData(data, session: session, pin: 2)
        imported = true
        XCTAssertThrowsError(try MemoStore.importData(data, session: session, pin: 2))
    }

    private func makeMemoFixture() throws -> URL {
        let fixture = FileManager.default.temporaryDirectory.appending(path: "memo-\(UUID().uuidString).m4a")
        try autoreleasepool {
            let sampleRate = 22_050.0
            let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1))
            let file = try AVAudioFile(forWriting: fixture,
                                       settings: [AVFormatIDKey: Int(kAudioFormatMPEG4AAC), AVSampleRateKey: sampleRate,
                                                  AVNumberOfChannelsKey: 1])
            let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sampleRate)))
            buffer.frameLength = buffer.frameCapacity
            buffer.floatChannelData?[0].initialize(repeating: 0, count: Int(buffer.frameLength))
            try file.write(from: buffer)
        }
        return fixture
    }
}
