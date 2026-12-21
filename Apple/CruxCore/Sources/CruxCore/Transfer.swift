import Foundation

extension CruxCore {
    public func fitBytes(_ json: String, includeGPS: Bool = false) throws -> Data {
        let values: [UInt8] = try decode(call("fitBytes", json, String(includeGPS), bridgeName: "CruxTransfer"))
        return Data(values)
    }
}
