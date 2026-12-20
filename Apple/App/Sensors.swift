import CoreMotion
import Foundation

@MainActor
final class Sensors {
    private let motion = CMMotionManager()
    private var altimeter: CMAltimeter?
    private var readings: [[Double]] = []
    private var offset: Double?
    var onSample: ((Double, [[Double]]) -> Void)?
    var onError: ((String) -> Void)?

    func start(previousAltitude: Double?) {
        guard altimeter == nil else { return }
        guard CMAltimeter.isRelativeAltitudeAvailable() else {
            onError?("No barometer available. Use the manual climb controls.")
            return
        }
        let source = CMAltimeter()
        altimeter = source
        // Batch motion peaks with each altitude sample instead of calling JS
        // on every accelerometer update. The Zepp sensor adapter uses cm/s² and °/s.
        if motion.isDeviceMotionAvailable {
            motion.deviceMotionUpdateInterval = 0.2
            motion.startDeviceMotionUpdates(to: .main) { [weak self, weak source] data, _ in
                guard let self, let source, self.altimeter === source, let data else { return }
                let a = data.userAcceleration, g = data.gravity, r = data.rotationRate
                let degrees = 180 / Double.pi
                self.readings.append([Double(milliseconds()), (a.x + g.x) * 980.665,
                                      (a.y + g.y) * 980.665, (a.z + g.z) * 980.665,
                                      r.x * degrees, r.y * degrees, r.z * degrees])
                if self.readings.count > 12 { self.readings.removeFirst() }
            }
        }
        source.startRelativeAltitudeUpdates(to: .main) { [weak self, weak source] data, error in
            guard let self, let source, self.altimeter === source else { return }
            guard let height = data?.relativeAltitude.doubleValue, height.isFinite, error == nil else {
                self.stop()
                self.onError?("Altitude unavailable. Check Motion & Fitness access or log climbs manually.")
                return
            }
            // A restarted altimeter has a new zero. Keep an in-flight attempt
            // in the same frame of reference across a pause or app relaunch.
            if self.offset == nil { self.offset = (previousAltitude ?? height) - height }
            self.onSample?(height + (self.offset ?? 0), self.readings)
            self.readings.removeAll(keepingCapacity: true)
        }
    }

    func stop() {
        altimeter?.stopRelativeAltitudeUpdates()
        altimeter = nil
        motion.stopDeviceMotionUpdates()
        readings.removeAll()
        offset = nil
    }
}
