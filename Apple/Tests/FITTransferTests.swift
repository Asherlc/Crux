import Foundation
import XCTest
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
        let initial = (1...32).map { PendingFIT(id: Int64($0), gpsAllowed: $0.isMultiple(of: 2)) }
        let expanded = try XCTUnwrap(FITPendingQueue.append(PendingFIT(id: 33, gpsAllowed: true), to: initial))
        XCTAssertEqual(expanded.count, 33)
        XCTAssertEqual(expanded.first?.id, 1)
        XCTAssertNil(FITPendingQueue.append(PendingFIT(id: 33, gpsAllowed: false), to: expanded))
        let persisted = (1...40).map { PendingFIT(id: Int64($0), gpsAllowed: $0.isMultiple(of: 2)) }
        XCTAssertEqual(FITPendingQueue.decode(try JSONEncoder().encode(persisted)), persisted)
    }

    func testFileTransferStatusUsesTransferKindAndNeutralFailure() {
        XCTAssertEqual(Companion.fileTransferStatus(kind: "memo", succeeded: true), "Memo transferred")
        XCTAssertEqual(Companion.fileTransferStatus(kind: "area", succeeded: true), "Area transferred")
        XCTAssertEqual(Companion.fileTransferStatus(kind: nil, succeeded: true), "Session transferred")
        XCTAssertEqual(Companion.fileTransferStatus(kind: "memo", succeeded: false), "Memo transfer failed.")
    }
}
#endif
