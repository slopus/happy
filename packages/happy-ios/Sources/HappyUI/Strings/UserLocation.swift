import Foundation
import HappyCore

// Where a person is and what they were last on: the profile's rows, and
// the settings that say who is told.
extension Strings {
    enum UserLocation {
        static var title: String { L.native_userLocation_title }
        static var share: String { L.native_userLocation_share }
        static var shareFooter: String { L.native_userLocation_shareFooter }
        static var onProfile: String { L.native_userLocation_onProfile }
        static var onProfileFooter: String { L.native_userLocation_onProfileFooter }
        static var deniedTitle: String { L.native_userLocation_deniedTitle }
        static var denied: String { L.native_userLocation_denied }
        static var restricted: String { L.native_userLocation_restricted }
        static var openSettings: String { L.native_userLocation_openSettings }
        static var loadFailed: String { L.native_userLocation_loadFailed }
        static var saveFailed: String { L.native_userLocation_saveFailed }
        static var timeAndPlace: String { L.native_userLocation_timeAndPlace }
        static var localTime: String { L.native_userLocation_localTime }
        static var language: String { L.native_userLocation_language }
        static var lastDevice: String { L.native_userLocation_lastDevice }
        static var place: String { L.native_userLocation_place }
        static var coordinates: String { L.native_userLocation_coordinates }

        static func device(_ kind: UserEnvironment.DeviceKind) -> String {
            switch kind {
            case .phone: L.native_userLocation_phone
            case .tablet: L.native_userLocation_tablet
            case .desktop: L.native_userLocation_computer
            }
        }

        /// The time in `zone`, with the day where it isn't the reader's.
        static func time(_ now: Date, in zone: TimeZone, reader: TimeZone = .autoupdatingCurrent, locale: Locale = AppLocalization.locale) -> String {
            func day(_ zone: TimeZone) -> DateComponents {
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = zone
                return calendar.dateComponents([.year, .month, .day], from: now)
            }
            let formatter = DateFormatter()
            formatter.locale = locale
            formatter.timeZone = zone
            formatter.setLocalizedDateFormatFromTemplate(day(zone) == day(reader) ? "jmm" : "EEEjmm")
            return formatter.string(from: now)
        }

        /// "Central European Time · GMT+1".
        static func zone(_ zone: TimeZone, now: Date = Date(), locale: Locale = AppLocalization.locale) -> String {
            let formatter = DateFormatter()
            formatter.locale = locale
            formatter.timeZone = zone
            formatter.dateFormat = "O"
            let offset = formatter.string(from: now)
            let name = zone.localizedName(for: .generic, locale: locale) ?? zone.identifier
            return name == offset ? name : "\(name) · \(offset)"
        }

        /// Where, and how precise that is: "Berlin, Germany (estimated from
        /// network)", "Within 40 m (from device)"; nil with nothing to say.
        static func line(_ location: HappyCore.UserLocation.Location, locale: Locale = AppLocalization.locale) -> String? {
            let place = location.place(locale: locale)
            switch location.source {
            case .network:
                return place.map { L.native_userLocation_fromNetwork(place: $0) }
            case .device:
                guard let meters = location.accuracyMeters else { return place.map { L.native_userLocation_placeOnlyFromDevice(place: $0) } }
                let radius = distance(meters, locale: locale)
                return place.map { L.native_userLocation_placeFromDevice(place: $0, distance: radius) } ?? L.native_userLocation_fromDevice(distance: radius)
            }
        }

        static func distance(_ meters: Double, locale: Locale = AppLocalization.locale) -> String {
            let radius = HappyCore.UserLocation.radius(meters: meters, metric: locale.measurementSystem == .metric)
            #if canImport(Darwin)
            let formatter = MeasurementFormatter()
            formatter.locale = locale
            formatter.unitOptions = .providedUnit
            formatter.unitStyle = .medium
            formatter.numberFormatter.maximumFractionDigits = 1
            return formatter.string(from: radius)
            #else
            // Foundation has no measurement formatter off Apple's systems.
            return "\(radius.value.formatted(.number.precision(.fractionLength(0...1)).locale(locale))) \(radius.unit.symbol)"
            #endif
        }

        /// "52.52, 13.40": as many digits as an approximate place can mean.
        static func coordinates(_ location: HappyCore.UserLocation.Location) -> String? {
            guard let latitude = location.latitude, let longitude = location.longitude else { return nil }
            let digits = location.accuracyMeters.map { $0 <= 100 ? 4 : 2 } ?? 2
            return [latitude, longitude].map { String(format: "%.\(digits)f", locale: Locale(identifier: "en_US_POSIX"), $0) }.joined(separator: ", ")
        }
    }
}
