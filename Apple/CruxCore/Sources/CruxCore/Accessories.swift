import Foundation

@MainActor
public extension CruxCore {
    func strapRate(_ bytes: [UInt8]) throws -> Int? {
        let data = try JSONEncoder().encode(bytes)
        let result: String = try call("decodeStrap", String(decoding: data, as: UTF8.self), String(bytes.count))
        return try JSONDecoder().decode(Int?.self, from: Data(result.utf8))
    }
}
