import CoreLocation
import Foundation

@MainActor
final class LocationRecorder: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    var onFix: ((CLLocation) -> Void)?
    var onStatus: ((String) -> Void)?
    private var requested = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 5
    }

    func start() {
        requested = true
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: manager.startUpdatingLocation()
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .denied, .restricted: onStatus?("Location access is off. Enable it in Settings to record an outdoor trail.")
        @unknown default: onStatus?("Location access is unavailable.")
        }
    }

    func stop() {
        requested = false
        manager.stopUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways {
            if manager.activityType == .other { manager.activityType = .fitness }
            if requested { manager.startUpdatingLocation() }
        } else if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            requested = false
            onStatus?("Location access is off. Enable it in Settings to record an outdoor trail.")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last, fix.horizontalAccuracy >= 0, fix.horizontalAccuracy <= 100,
              (-15...0).contains(fix.timestamp.timeIntervalSinceNow), requested else { return }
        onFix?(fix)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        onStatus?("Location unavailable. \(error.localizedDescription)")
    }
}
