import Foundation
import HappyWire

/// Which device a person was last active on, and where that was, as a
/// Happy Cloud server says it (`capabilities.userLocation`).
public enum UserLocation {
    public static let capability = "userLocation"

    /// One place. A network one is estimated from the IP address: it has
    /// no radius, and a VPN makes it wrong.
    public struct Location: Decodable, Equatable, Sendable {
        public enum Source: String, Sendable { case device, network }

        public var source: Source
        /// The device's radius; nil for a network estimate and a teammate.
        public var accuracyMeters: Double?
        public var latitude: Double?
        public var longitude: Double?
        public var city: String?
        public var region: String?
        /// ISO 3166-1 alpha-2.
        public var country: String?
        public var observedAt: Double?

        public init(source: Source, accuracyMeters: Double? = nil, latitude: Double? = nil, longitude: Double? = nil,
                    city: String? = nil, region: String? = nil, country: String? = nil, observedAt: Double? = nil) {
            self.source = source
            self.accuracyMeters = source == .device ? accuracyMeters : nil
            self.latitude = latitude
            self.longitude = longitude
            self.city = city
            self.region = region
            self.country = country
            self.observedAt = observedAt
        }

        enum CodingKeys: String, CodingKey { case source, accuracyMeters, latitude, longitude, city, region, country, observedAt }

        /// A source it doesn't know is no location: it couldn't be worded.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            guard let source = Source(rawValue: try container.decode(String.self, forKey: .source)) else {
                throw DecodingError.dataCorruptedError(forKey: .source, in: container, debugDescription: "Unknown location source")
            }
            func number(_ key: CodingKeys) -> Double? { (try? container.decodeIfPresent(Double.self, forKey: key)) ?? nil }
            func text(_ key: CodingKeys) -> String? {
                let value = (try? container.decodeIfPresent(String.self, forKey: key)) ?? nil
                return value?.isEmpty == false ? value : nil
            }
            self.init(source: source, accuracyMeters: number(.accuracyMeters), latitude: number(.latitude), longitude: number(.longitude),
                      city: text(.city), region: text(.region), country: text(.country), observedAt: number(.observedAt))
        }

        /// "Berlin, Germany": the finest name known, then the country in
        /// `locale`'s words; nil without any.
        public func place(locale: Locale) -> String? {
            let country = country.map { locale.localizedString(forRegionCode: $0) ?? $0 }
            let names = [city ?? region, country].compactMap { $0 }
            return names.isEmpty ? nil : names.joined(separator: ", ")
        }
    }

    /// The device they last were active on. A field a server doesn't know,
    /// or keeps from the reader, is nil.
    public struct Current: Decodable, Equatable, Sendable {
        public var deviceKind: UserEnvironment.DeviceKind?
        public var lastActiveAt: Double?
        public var timeZone: String?
        public var locale: String?
        public var languages: [String]
        public var location: Location?

        public init(deviceKind: UserEnvironment.DeviceKind? = nil, lastActiveAt: Double? = nil, timeZone: String? = nil,
                    locale: String? = nil, languages: [String] = [], location: Location? = nil) {
            self.deviceKind = deviceKind
            self.lastActiveAt = lastActiveAt
            self.timeZone = timeZone
            self.locale = locale
            self.languages = languages
            self.location = location
        }

        enum CodingKeys: String, CodingKey { case deviceKind, lastActiveAt, timeZone, locale, languages, location }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            func text(_ key: CodingKeys) -> String? { (try? container.decodeIfPresent(String.self, forKey: key)) ?? nil }
            deviceKind = text(.deviceKind).flatMap(UserEnvironment.DeviceKind.init)
            lastActiveAt = (try? container.decodeIfPresent(Double.self, forKey: .lastActiveAt)) ?? nil
            timeZone = text(.timeZone)
            locale = text(.locale)
            languages = (try? container.decodeIfPresent([String].self, forKey: .languages)) ?? []
            location = (try? container.decodeIfPresent(Location.self, forKey: .location)) ?? nil
        }

        /// Their first language, else their locale's, in `reader`'s words.
        public func language(reader: Locale) -> String? {
            (languages.first ?? locale).flatMap { reader.localizedString(forIdentifier: $0) }
        }
    }

    /// `GET /v0/environment`, which every change of it answers with too.
    public struct Mine: Decodable, Equatable, Sendable {
        /// Whether teammates see the location on the person's profile.
        public var profileLocation: Bool
        /// The devices the server holds a location from, by id.
        public var locatedDevices: Set<String>

        public init(profileLocation: Bool, locatedDevices: Set<String> = []) {
            self.profileLocation = profileLocation
            self.locatedDevices = locatedDevices
        }

        private struct Device: Decodable { var deviceId: String; var deviceLocation: Location? }
        enum CodingKeys: String, CodingKey { case profileLocation, devices }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            profileLocation = try container.decode(Bool.self, forKey: .profileLocation)
            let devices = (try? container.decode([Lossy<Device>].self, forKey: .devices)) ?? []
            locatedDevices = Set(devices.compactMap(\.value).filter { $0.deviceLocation != nil }.map(\.deviceId))
        }
    }

    /// A radius as it is told: two digits at most, rounded up so it never
    /// claims to be closer than it is, in the reader's own unit.
    public static func radius(meters: Double, metric: Bool) -> Measurement<UnitLength> {
        let meters = max(1, meters)
        let feet = meters / 0.3048, miles = meters / 1609.344
        let (value, unit): (Double, UnitLength) = metric
            ? (meters < 1000 ? (meters, .meters) : (meters / 1000, .kilometers))
            : (miles < 0.5 ? (feet, .feet) : (miles, .miles))
        let step = pow(10, max(value < 10 && (unit == .kilometers || unit == .miles) ? -1 : 0, floor(log10(value)) - 1))
        // A hair under, so 4.1 stays 4.1 and not 4.2.
        let rounded = (value / step - 1e-9).rounded(.up) * step
        if metric, unit == .meters, rounded >= 1000 { return Measurement(value: 1, unit: .kilometers) }
        return Measurement(value: (rounded * 10).rounded() / 10, unit: unit)
    }
}

/// One reading of where this device is.
public struct DeviceFix: Equatable, Sendable {
    public var latitude: Double
    public var longitude: Double
    public var accuracyMeters: Double
    public var observedAt: Date

    /// Nil for a reading the OS calls invalid (a negative radius) or the
    /// server would refuse.
    public init?(latitude: Double, longitude: Double, accuracyMeters: Double, observedAt: Date) {
        guard (-90...90).contains(latitude), (-180...180).contains(longitude), (0...20_000_000).contains(accuracyMeters) else { return nil }
        self.latitude = latitude
        self.longitude = longitude
        self.accuracyMeters = accuracyMeters
        self.observedAt = observedAt
    }

    func report(deviceId: String, now: Date = Date()) -> JSONValue {
        .object(["deviceId": .string(deviceId), "latitude": .number(latitude), "longitude": .number(longitude), "accuracyMeters": .number(accuracyMeters),
                 "observedAt": .number((min(observedAt, now).timeIntervalSince1970 * 1000).rounded(.down))])
    }
}

extension AgentClient {
    /// Whether the server keeps where people are; asks it only if no engine
    /// has heard yet.
    func servesUserLocation() async throws -> Bool { try await health().capabilities?.userLocation == true }

    public func myEnvironment() async throws -> UserLocation.Mine {
        try await decode(UserLocation.Mine.self, "GET", "/v0/environment")
    }

    /// Whether teammates see the person's place on their profile.
    public func setProfileLocation(_ shown: Bool, mutationId: String = UUID().uuidString.lowercased()) async throws -> UserLocation.Mine {
        try await decode(UserLocation.Mine.self, "PUT", "/v0/environment/sharing", json: .object(["profileLocation": .bool(shown), "mutationId": .string(mutationId)]))
    }

    /// `404` until the device has reported its environment.
    func putLocation(_ fix: DeviceFix, deviceId: String) async throws -> UserLocation.Mine {
        try await decode(UserLocation.Mine.self, "PUT", "/v0/environment/location", json: fix.report(deviceId: deviceId))
    }

    func deleteLocation(deviceId: String) async throws {
        _ = try await send("DELETE", "/v0/environment/location?deviceId=\(Self.escape(deviceId))")
    }
}

/// Says when an environment is worth reading again. It carries no place:
/// the server's events have none.
public final class EnvironmentNews: @unchecked Sendable {
    public enum News: Equatable, Sendable {
        /// The person's own, or whatever a new stream may have missed.
        case mine
        case profile(String)
    }

    private let lock = NSLock()
    private var watching: [UUID: AsyncStream<News>.Continuation] = [:]

    public func watch() -> AsyncStream<News> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: News.self, bufferingPolicy: .bufferingNewest(8))
        lock.withLock { watching[id] = continuation }
        continuation.onTermination = { [weak self] _ in self?.leave(id) }
        return stream
    }

    private func leave(_ id: UUID) { lock.withLock { watching[id] = nil } }

    func opened() { say(.mine) }

    func heard(_ event: JSONValue) {
        switch event["type"]?.stringValue {
        case "user_environment.current.updated": say(.mine)
        case "profile.updated":
            if let id = event["payload"]?["userId"]?.stringValue { say(.profile(id)) }
        default: break
        }
    }

    func stop() {
        let all = lock.withLock { () -> [AsyncStream<News>.Continuation] in
            defer { watching = [:] }
            return Array(watching.values)
        }
        for one in all { one.finish() }
    }

    private func say(_ news: News) {
        let all = lock.withLock { Array(watching.values) }
        for one in all { one.yield(news) }
    }
}
