import CoreBluetooth
import Foundation
import Observation

@MainActor @Observable
final class HeartStrap: NSObject, @preconcurrency CBCentralManagerDelegate, @preconcurrency CBPeripheralDelegate {
    private(set) var devices: [CBPeripheral] = []
    private(set) var name: String?
    private(set) var bpm: Double?
    private(set) var updatedAt: Date?
    var onPulse: ((Double?) -> Void)?
    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var pending: Pending?
    private var scanTimeout: Timer?
    private let decode: ([UInt8]) -> Int?
    private let service = CBUUID(string: "180D")
    private let characteristic = CBUUID(string: "2A37")
    private let key = "heartStrapPeripheral"
    private enum Pending { case scan, connect(UUID) }

    init(decode: @escaping ([UInt8]) -> Int?) {
        self.decode = decode
        super.init()
    }
    private var expiry: Timer?
    var savedID: UUID? { UserDefaults.standard.string(forKey: key).flatMap(UUID.init(uuidString:)) }

    func scan() { pending = .scan; startBluetooth() }
    func connectSaved() {
        guard let id = savedID else { return }
        pending = .connect(id); startBluetooth()
    }
    func connect(_ item: CBPeripheral) {
        UserDefaults.standard.set(item.identifier.uuidString, forKey: key)
        pending = .connect(item.identifier); startBluetooth()
    }
    private func startBluetooth() {
        if central == nil { central = CBCentralManager(delegate: self, queue: .main) }
        guard central?.state == .poweredOn else { return }
        actOnPending()
    }
    private func actOnPending() {
        guard let action = pending, let central, central.state == .poweredOn else { return }
        pending = nil
        switch action {
        case .scan:
            devices = []; central.scanForPeripherals(withServices: [service])
            scanTimeout?.invalidate()
            scanTimeout = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in Task { @MainActor in self?.stopScan() } }
        case .connect(let id):
            if let item = devices.first(where: { $0.identifier == id }) ?? central.retrievePeripherals(withIdentifiers: [id]).first {
                disconnect()
                peripheral = item
                item.delegate = self
                central.connect(item)
            }
        }
    }
    func stopScan() {
        if case .scan = pending { pending = nil }
        scanTimeout?.invalidate()
        scanTimeout = nil
        central?.stopScan()
    }
    func disconnect() {
        pending = nil
        stopScan()
        expiry?.invalidate()
        if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        peripheral = nil
        name = nil
        bpm = nil
        updatedAt = nil
        onPulse?(nil)
    }
    func forget() { disconnect(); pending = nil; UserDefaults.standard.removeObject(forKey: key); devices = [] }

    func centralManagerDidUpdateState(_ central: CBCentralManager) { actOnPending() }
    func centralManager(_ central: CBCentralManager, didDiscover item: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        if !devices.contains(where: { $0.identifier == item.identifier }) { devices.append(item) }
    }
    func centralManager(_ central: CBCentralManager, didConnect item: CBPeripheral) {
        guard item.identifier == peripheral?.identifier else { central.cancelPeripheralConnection(item); return }
        name = item.name ?? "Heart rate strap"; item.discoverServices([service])
    }
    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral item: CBPeripheral, error: Error?) {
        guard item.identifier == peripheral?.identifier else { return }
        bpm = nil; updatedAt = nil; name = nil; onPulse?(nil)
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard peripheral.identifier == self.peripheral?.identifier else { return }
        guard error == nil else { disconnect(); return }
        peripheral.services?.filter { $0.uuid == service }.forEach { peripheral.discoverCharacteristics([characteristic], for: $0) }
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard peripheral.identifier == self.peripheral?.identifier else { return }
        guard error == nil else { disconnect(); return }
        service.characteristics?.filter { $0.uuid == characteristic }.forEach { peripheral.setNotifyValue(true, for: $0) }
    }
    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral.identifier == self.peripheral?.identifier, characteristic.uuid == self.characteristic else { return }
        guard error == nil, let data = characteristic.value, let rate = decode([UInt8](data)) else {
            bpm = nil; updatedAt = nil; onPulse?(nil); return
        }
        bpm = Double(rate); updatedAt = Date(); onPulse?(bpm)
        expiry?.invalidate()
        expiry = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self, let at = self.updatedAt, Date().timeIntervalSince(at) >= 5 else { return }
                self.bpm = nil
                self.updatedAt = nil
                self.onPulse?(nil)
            }
        }
    }
}
