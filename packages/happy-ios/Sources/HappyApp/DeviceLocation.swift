#if canImport(UIKit)
import CoreLocation
import HappyCore

/// iOS's location service for `DeviceLocationSharing`: while-in-use only,
/// approximate only (`kCLLocationAccuracyReduced`, and
/// `NSLocationDefaultAccuracyReduced` in the Info.plists), one reading at a
/// time. Nothing is followed, in front or in the background.
@MainActor
final class DeviceLocation: NSObject, DeviceLocating, CLLocationManagerDelegate {
    var changed: (@MainActor () -> Void)?
    private var made: CLLocationManager?
    /// iOS said the permission once, as it does for every new manager.
    private var heard = false
    private var starting: [CheckedContinuation<Void, Never>] = []
    private var asking: [CheckedContinuation<Void, Never>] = []
    private var readings: [CheckedContinuation<DeviceFix?, Never>] = []

    /// Made when first needed: never at the launch of someone who shares nothing.
    private var manager: CLLocationManager {
        if let made { return made }
        let manager = CLLocationManager()
        manager.desiredAccuracy = kCLLocationAccuracyReduced
        made = manager
        manager.delegate = self
        return manager
    }

    func permission() async -> DeviceLocationPermission {
        let manager = manager
        if !heard {
            Task {
                // Should iOS say nothing, its status is taken as it stands.
                try? await Task.sleep(for: .seconds(2))
                hear()
            }
            await withCheckedContinuation { starting.append($0) }
        }
        return Self.permission(manager.authorizationStatus)
    }

    func request() async -> DeviceLocationPermission {
        let current = await permission()
        guard current == .undetermined else { return current }
        manager.requestWhenInUseAuthorization()
        await withCheckedContinuation { asking.append($0) }
        return Self.permission(manager.authorizationStatus)
    }

    func reading() async -> DeviceFix? {
        guard await permission() == .granted else { return nil }
        return await withCheckedContinuation {
            readings.append($0)
            if readings.count == 1 { manager.requestLocation() }
        }
    }

    private static func permission(_ status: CLAuthorizationStatus) -> DeviceLocationPermission {
        switch status {
        case .notDetermined: .undetermined
        case .restricted: .restricted
        case .denied: .denied
        case .authorizedWhenInUse, .authorizedAlways: .granted
        @unknown default: .denied
        }
    }

    private func hear() {
        guard !heard else { return }
        heard = true
        let waiting = starting
        starting = []
        waiting.forEach { $0.resume() }
    }

    private func read(_ fix: DeviceFix?) {
        let waiting = readings
        readings = []
        waiting.forEach { $0.resume(returning: fix) }
    }

    // MARK: CLLocationManagerDelegate, on the main thread that made the manager

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let undetermined = manager.authorizationStatus == .notDetermined
        MainActor.assumeIsolated {
            let first = !heard
            hear()
            if !undetermined {
                let waiting = asking
                asking = []
                waiting.forEach { $0.resume() }
            }
            if !first { changed?() }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fix = locations.last.flatMap {
            DeviceFix(latitude: $0.coordinate.latitude, longitude: $0.coordinate.longitude, accuracyMeters: $0.horizontalAccuracy, observedAt: $0.timestamp)
        }
        MainActor.assumeIsolated { read(fix) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        MainActor.assumeIsolated { read(nil) }
    }
}
#endif
