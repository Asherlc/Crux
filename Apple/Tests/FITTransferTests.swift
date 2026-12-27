import Foundation
import XCTest
import CruxCore
#if os(iOS)
@testable import Crux

final class FITTransferTests: XCTestCase {
    func testUploadRequestCarriesRawFITAndBearerHeaders() throws {
        let body = Data([0x0e, 0x20, 0x00, 0xff])
        let request = try FITUploadRequest.make(
            url: "https://receiver.example:8443/upload?kind=activity",
            token: "Abc_123+/=",
            body: body
        )

        XCTAssertEqual(request.url?.absoluteString, "https://receiver.example:8443/upload?kind=activity")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.httpBody, body)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/octet-stream")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer Abc_123+/=")
    }

    func testUploadRequestRejectsUnsafeOrInvalidReceiverAndToken() {
        for url in [
            "http://receiver.example/upload",
            "https://user@receiver.example/upload",
            "https://user:pass@receiver.example/upload",
            "https://receiver.example/upload#fragment",
            "https://receiver.example:0/upload",
            "https://receiver.example:65536/upload",
            "https://receiver.example/a b",
            "https://receiver.example/%ZZ",
            "https://receiver.example/\nupload"
        ] {
            XCTAssertFalse(FITUploadRequest.validEndpoint(url), "Accepted unsafe URL: \(url)")
        }
        XCTAssertTrue(FITUploadRequest.validEndpoint("https://receiver.example/upload"))
        XCTAssertFalse(FITUploadRequest.validToken("token with spaces"))
        XCTAssertFalse(FITUploadRequest.validToken("token!"))
        XCTAssertTrue(FITUploadRequest.validToken("abc.DEF_123+/=="))
        XCTAssertThrowsError(try FITUploadRequest.make(url: "http://receiver.example", token: "valid", body: Data()))
    }

    func testPendingQueuePreservesAllItemsAndDuplicateIDs() throws {
        let initial = (1...32).map { PendingFIT(id: Int64($0)) }
        let expanded = try XCTUnwrap(FITPendingQueue.append(PendingFIT(id: 33), to: initial))
        XCTAssertEqual(expanded.count, 33)
        XCTAssertEqual(expanded.first?.id, 1)
        XCTAssertNil(FITPendingQueue.append(PendingFIT(id: 33), to: expanded))
        let persisted = (1...40).map { PendingFIT(id: Int64($0)) }
        XCTAssertEqual(FITPendingQueue.decode(try JSONEncoder().encode(persisted)), persisted)
    }

    @MainActor
    func testRetryPendingKeepsRejectedHeadAndUploadsSecondSession() async throws {
        let core = try CruxCore()
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let suite = "CruxFITTransferTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let account = "Crux.DirectFIT.test.\(UUID().uuidString)"
        defer { try? KeychainToken.delete(account: account) }
        let endpoint = "https://receiver.example/upload"
        let cutoff: Int64 = 1_800_000_000_000
        let ids = [cutoff, cutoff + 10_000]
        for id in ids {
            var json = try core.start(mode: "Indoor", now: id)
            json = try core.finish(json, now: id + 5_000)
            try json.write(to: directory.appending(path: "\(id).json"), atomically: true, encoding: .utf8)
        }
        defaults.set(endpoint, forKey: "fitEndpoint")
        defaults.set(true, forKey: "fitEnabled")
        defaults.set(Double(cutoff), forKey: "fitEnabledAt")
        defaults.set(try JSONEncoder().encode(ids.map(PendingFIT.init(id:))), forKey: "fitPendingSessions")
        try KeychainToken.save("old-token", account: account)
        let delivered = expectation(description: "second item delivered")
        var responses = [422, 200]
        let transfer = FITTransfer(core: core, directory: directory, defaults: defaults, keychainAccount: account) { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer new-token")
            guard !responses.isEmpty else { XCTFail("Retried an already attempted session"); return 429 }
            let response = responses.removeFirst()
            if responses.isEmpty { delivered.fulfill() }
            return response
        }
        XCTAssertThrowsError(try transfer.configure(url: endpoint, token: "new-token"))
        XCTAssertThrowsError(try transfer.configure(url: "https://other.example/upload", token: "new-token", replacingSameAccount: true))
        XCTAssertEqual(try KeychainToken.load(account: account), "old-token")
        XCTAssertEqual(transfer.pendingCount, 2)
        try transfer.configure(url: endpoint, token: "new-token", replacingSameAccount: true)
        await fulfillment(of: [delivered], timeout: 5)
        XCTAssertEqual(transfer.pendingCount, 1)
        XCTAssertEqual(Int64(defaults.double(forKey: "fitEnabledAt")), cutoff)
        XCTAssertEqual(FITPendingQueue.decode(try XCTUnwrap(defaults.data(forKey: "fitPendingSessions"))), [PendingFIT(id: ids[0])])
        XCTAssertEqual(try KeychainToken.load(account: account), "new-token")
    }

    @MainActor
    func testCompanionRestoresSafeNamesAndRoundTripsTemporaryRootFilename() throws {
        let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: base) }
        let trailingRoot = URL(fileURLWithPath: base.path + "/", isDirectory: true)
        let book = try Logbook(directory: trailingRoot)
        let file = base.appending(path: "42.json")
        XCTAssertEqual(book.companionFilename(for: file), "42.json")
        let dir = book.companionDirectory
        let restored = Companion.restorePending(["42.json", "../outside.json", "nested/43.json", "bad.txt"], directory: dir)
        XCTAssertEqual(restored, [dir.appending(path: "42.json")])
        XCTAssertTrue(Companion.acceptedSessionReply(Data([1])))
        XCTAssertFalse(Companion.acceptedSessionReply(Data([0])))
        XCTAssertTrue(Companion.successfulSessionTransfer(kind: nil, error: nil))
        XCTAssertFalse(Companion.successfulSessionTransfer(kind: nil, error: CocoaError(.fileReadUnknown)))
        XCTAssertFalse(Companion.successfulSessionTransfer(kind: "area", error: nil))
    }

    func testFileTransferStatusUsesTransferKindAndNeutralFailure() {
        XCTAssertEqual(Companion.fileTransferStatus(kind: "area", succeeded: true), "Area transferred")
        XCTAssertEqual(Companion.fileTransferStatus(kind: nil, succeeded: true), "Session transferred")
        XCTAssertEqual(Companion.fileTransferStatus(kind: nil, succeeded: false), "Session transfer failed.")
    }
}
#endif
