import Foundation
import XCTest
import HappyWire
@testable import HappyCore

final class UserLocationTests: XCTestCase {
    private let english = Locale(identifier: "en_US")

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T { try JSONDecoder().decode(type, from: Data(json.utf8)) }

    func testOnesOwnEnvironmentReadsWithEveryFieldAndATeammatesWithoutCoordinates() throws {
        let mine = try decode(UserLocation.Current.self, #"""
        {"deviceId":"d1","deviceKind":"phone","lastActiveAt":1798516640000,"timeZone":"Europe/Berlin","locale":"de-DE","languages":["de-DE","en-US"],
         "hourCycle":"h23","firstDayOfWeek":1,"calendar":"gregory",
         "location":{"source":"device","precision":"approximate","accuracyMeters":3200,"latitude":52.5,"longitude":13.4,"city":null,"region":null,"country":null,"observedAt":1798516000000}}
        """#)
        XCTAssertEqual(mine, .init(deviceKind: .phone, lastActiveAt: 1_798_516_640_000, timeZone: "Europe/Berlin", locale: "de-DE", languages: ["de-DE", "en-US"],
                                   location: .init(source: .device, accuracyMeters: 3200, latitude: 52.5, longitude: 13.4, observedAt: 1_798_516_000_000)))
        XCTAssertEqual(mine.language(reader: english), "German (Germany)")
        XCTAssertNil(mine.location?.place(locale: english), "a device names no place")

        let teammate = try decode(UserLocation.Current.self, #"""
        {"deviceKind":"fridge","lastActiveAt":null,"timeZone":null,"languages":null,
         "location":{"source":"network","precision":"city","accuracyMeters":null,"latitude":null,"longitude":null,"city":"Berlin","region":"Land Berlin","country":"DE","observedAt":1}}
        """#)
        XCTAssertNil(teammate.deviceKind)
        XCTAssertNil(teammate.language(reader: english))
        XCTAssertEqual(teammate.location?.place(locale: english), "Berlin, Germany")
    }

    func testAPlaceIsTheFinestNameKnownAndItsCountry() {
        func place(_ city: String?, _ region: String?, _ country: String?) -> String? {
            UserLocation.Location(source: .network, city: city, region: region, country: country).place(locale: english)
        }
        XCTAssertEqual(place(nil, "Bavaria", "DE"), "Bavaria, Germany")
        XCTAssertEqual(place(nil, nil, "DE"), "Germany")
        XCTAssertEqual(place("Berlin", nil, nil), "Berlin")
        XCTAssertNil(place(nil, nil, nil))
        XCTAssertNil(UserLocation.Location(source: .network, accuracyMeters: 40).accuracyMeters, "an estimate never has a radius")
    }

    func testALocationOfAnUnknownSourceIsNone() throws {
        XCTAssertNil(try decode(UserLocation.Current.self, #"{"location":{"source":"psychic","city":"Berlin"}}"#).location)
    }

    func testTheProfileCarriesItAndAnOlderServersDoesNot() throws {
        let user = #""user":{"id":"ada","name":"Ada"}"#
        XCTAssertNil(try decode(AgentWire.UserProfile.self, "{\(user)}").environment)
        XCTAssertNil(try decode(AgentWire.UserProfile.self, "{\(user),\"environment\":null}").environment)
        XCTAssertEqual(try decode(AgentWire.UserProfile.self, "{\(user),\"environment\":{\"timeZone\":\"Asia/Tokyo\"}}").environment?.timeZone, "Asia/Tokyo")
    }

    func testMineSaysWhichDevicesGaveALocation() throws {
        let mine = try decode(UserLocation.Mine.self, #"""
        {"environment":null,"profileLocation":true,"devices":[
          {"deviceId":"d1","deviceLocation":{"source":"device","accuracyMeters":10},"networkLocation":null},
          {"deviceId":"d2","deviceLocation":null,"networkLocation":{"source":"network","country":"DE"}}]}
        """#)
        XCTAssertEqual(mine, .init(profileLocation: true, locatedDevices: ["d1"]))
    }

    /// Answers of happy-cluster's own (Fixtures/UserLocation).
    func testTheServersOwnAnswersRead() throws {
        func answer<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
            try JSONDecoder().decode(type, from: Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures/UserLocation"), name)))
        }
        XCTAssertEqual(try answer(UserLocation.Mine.self, "mine"), .init(profileLocation: false, locatedDevices: ["phone"]))
        let own = try XCTUnwrap(answer(AgentWire.UserProfile.self, "profile-own").environment)
        XCTAssertEqual(own, .init(deviceKind: .phone, lastActiveAt: 1_798_518_021_153, timeZone: "Europe/Berlin", locale: "de-DE", languages: ["de-DE"],
                                  location: .init(source: .device, accuracyMeters: 12.5, latitude: 48.13743, longitude: 11.57549, observedAt: 1_798_518_021_158)))
        let teammate = try XCTUnwrap(answer(AgentWire.UserProfile.self, "profile-teammate").environment)
        XCTAssertEqual(teammate, .init(deviceKind: .phone, lastActiveAt: 1_798_518_021_153, timeZone: "Europe/Berlin", languages: ["de-DE"],
                                       location: .init(source: .network, city: "Potsdam", region: "Brandenburg", country: "DE", observedAt: 1_798_518_021_153)))
    }

    func testARadiusIsRoundedUpInTheReadersUnit() {
        func said(_ meters: Double, metric: Bool = true) -> String {
            let radius = UserLocation.radius(meters: meters, metric: metric)
            return "\(radius.value) \(radius.unit.symbol)"
        }
        XCTAssertEqual(said(40), "40.0 m")
        XCTAssertEqual(said(41.2), "42.0 m")
        XCTAssertEqual(said(0), "1.0 m")
        XCTAssertEqual(said(996), "1.0 km")
        XCTAssertEqual(said(3210), "3.3 km")
        XCTAssertEqual(said(4100), "4.1 km")
        XCTAssertEqual(said(12_345), "13.0 km")
        XCTAssertEqual(said(40, metric: false), "140.0 ft")
        XCTAssertEqual(said(5000, metric: false), "3.2 mi")
    }

    func testAnInvalidReadingIsNoneAndAReportIsWholeMilliseconds() throws {
        XCTAssertNil(DeviceFix(latitude: 1, longitude: 1, accuracyMeters: -1, observedAt: .init()))
        XCTAssertNil(DeviceFix(latitude: 91, longitude: 1, accuracyMeters: 1, observedAt: .init()))
        let now = Date(timeIntervalSince1970: 1_798_516_640.4567)
        let ahead = try XCTUnwrap(DeviceFix(latitude: 52.5, longitude: 13.4, accuracyMeters: 3000, observedAt: now.addingTimeInterval(600)))
        XCTAssertEqual(ahead.report(deviceId: "d1", now: now), ["deviceId": "d1", "latitude": .number(52.5), "longitude": .number(13.4),
                                                                "accuracyMeters": .number(3000), "observedAt": .number(1_798_516_640_456)])
    }

    func testNewsNamesNoPlaceAndPassesOverOtherEvents() async {
        let news = EnvironmentNews()
        var heard = news.watch().makeAsyncIterator()
        news.heard(["type": "user_environment.updated", "payload": [:]])
        news.heard(["type": "user_environment.current.updated", "payload": [:]])
        news.heard(["type": "profile.updated", "payload": ["userId": "ada"]])
        let first = await heard.next(), second = await heard.next()
        XCTAssertEqual(first, .mine)
        XCTAssertEqual(second, .profile("ada"))
        news.stop()
        let end = await heard.next()
        XCTAssertNil(end)
    }
}

/// A server keeping one device's location, as the contract has it.
private actor LocationServer: AgentTransport {
    var capable = true
    var known = true
    var failing = 0
    var keeps = true
    private(set) var asked: [(method: String, path: String, body: JSONValue?)] = []

    func set(capable: Bool? = nil, known: Bool? = nil, failing: Int? = nil, keeps: Bool? = nil) {
        if let capable { self.capable = capable }; if let known { self.known = known }
        if let failing { self.failing = failing }; if let keeps { self.keeps = keeps }
    }
    /// Without health's.
    var said: [String] { asked.filter { $0.path != "/v0/health" }.map { "\($0.method) \($0.path)" } }
    var bodies: [JSONValue?] { asked.filter { $0.path == "/v0/environment/location" }.map(\.body) }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        asked.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
        if path == "/v0/health" { return .init(status: 200, body: Data(#"{"ready":true,"capabilities":{"userEnvironment":true,"userLocation":\#(capable)}}"#.utf8)) }
        if failing > 0 { failing -= 1; throw URLError(.networkConnectionLost) }
        if method == "PUT", path == "/v0/environment" { known = true; return .init(status: 200, body: Data("{}".utf8)) }
        if method == "PUT", !known { return .init(status: 404, body: Data(#"{"code":"not_found"}"#.utf8)) }
        let location = method == "PUT" && keeps ? #"{"source":"device"}"# : "null"
        return .init(status: 200, body: Data(#"{"environment":null,"profileLocation":false,"devices":[{"deviceId":"d1","deviceLocation":\#(location)}]}"#.utf8))
    }
    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    func reset() {}
    func close() {}
}

@MainActor
private final class FakeLocating: DeviceLocating {
    var changed: (@MainActor () -> Void)?
    var state = DeviceLocationPermission.undetermined
    var answer = DeviceLocationPermission.granted
    var prompts = 0
    var readings = 0
    var fix: DeviceFix? = DeviceFix(latitude: 52.5, longitude: 13.4, accuracyMeters: 3000, observedAt: Date(timeIntervalSince1970: 1_700_000_000))
    var holding = false
    private var held: [CheckedContinuation<Void, Never>] = []

    func permission() async -> DeviceLocationPermission { state }
    func request() async -> DeviceLocationPermission { prompts += 1; state = answer; return state }
    func reading() async -> DeviceFix? {
        readings += 1
        if holding { await withCheckedContinuation { held.append($0) } }
        return fix
    }
    func release() { holding = false; held.forEach { $0.resume() }; held = [] }
}

@MainActor
private final class FakeServers: DeviceLocationServers {
    var servers: [String: LocationServer] = ["a": LocationServer(), "b": LocationServer()]
    var loaded = true
    var locationServers: Set<String>? { loaded ? Set(servers.keys) : nil }
    func withLocationClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        guard let server = servers[id] else { throw AgentClientError.revoked }
        return try await body(AgentClient(transport: server, token: "t"))
    }
}

@MainActor
final class DeviceLocationSharingTests: XCTestCase {
    private let suite = "DeviceLocationSharingTests.\(UUID().uuidString)"
    private lazy var defaults = UserDefaults(suiteName: suite)!
    private let provider = FakeLocating()
    private let servers = FakeServers()
    private var clock = Date(timeIntervalSince1970: 1_800_000_000)
    private let put = "PUT /v0/environment/location", delete = "DELETE /v0/environment/location?deviceId=d1"

    override func tearDown() async throws { defaults.removePersistentDomain(forName: suite) }

    /// The same phone, as a launch makes it.
    private func launch(active: Bool = true) -> DeviceLocationSharing {
        let sharing = DeviceLocationSharing(provider: provider, environment: UserEnvironmentSource(deviceId: { "d1" }, current: { .current(kind: .phone) }),
                                            defaults: defaults, retry: .milliseconds(5), now: { [unowned self] in clock })
        sharing.servers = servers
        sharing.setActive(active)
        return sharing
    }

    private func said(_ id: String) async -> [String] { await servers.servers[id]!.said }

    private func eventually(_ what: String, line: UInt = #line, _ check: () async -> Bool) async {
        let deadline = Date().addingTimeInterval(3)
        while Date() < deadline {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(3))
        }
        XCTFail("never: \(what)", line: line)
    }
    private func settle() async { try? await Task.sleep(for: .milliseconds(60)) }

    func testALaunchAsksTheOSNothingAndOffIsTheDefault() async {
        let sharing = launch()
        await settle()
        XCTAssertFalse(sharing.isOn("a"))
        XCTAssertEqual(provider.prompts, 0)
        XCTAssertEqual(provider.readings, 0)
        let asked = await servers.servers["a"]!.asked.count
        XCTAssertEqual(asked, 0)
    }

    func testTurningItOnPromptsReadsOnceAndTellsOnlyThatServer() async {
        let sharing = launch()
        let permission = await sharing.turnOn("a")
        XCTAssertEqual(permission, .granted)
        XCTAssertTrue(sharing.isOn("a"))
        XCTAssertFalse(sharing.isOn("b"))
        await eventually("told") { await said("a") == [put] }
        let body = await servers.servers["a"]!.bodies.first ?? nil
        XCTAssertEqual(body, ["deviceId": "d1", "latitude": .number(52.5), "longitude": .number(13.4), "accuracyMeters": .number(3000), "observedAt": .number(1_700_000_000_000)])
        let other = await said("b")
        XCTAssertEqual(other, [])
        XCTAssertEqual(provider.prompts, 1)
        XCTAssertEqual(provider.readings, 1)
    }

    func testDeniedOrRestrictedStaysOff() async {
        for answer in [DeviceLocationPermission.denied, .restricted] {
            provider.state = .undetermined
            provider.answer = answer
            let sharing = launch()
            let permission = await sharing.turnOn("a")
            XCTAssertEqual(permission, answer)
            XCTAssertFalse(sharing.isOn("a"))
        }
        XCTAssertEqual(provider.readings, 0)
    }

    func testComingBackReadsAgainOnlyAfterFifteenMinutes() async {
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        await settle()
        clock += 14 * 60
        sharing.setActive(false); sharing.setActive(true)
        await settle()
        XCTAssertEqual(provider.readings, 1)
        clock += 2 * 60
        // Nothing runs on a clock: only coming back takes one.
        await settle()
        XCTAssertEqual(provider.readings, 1)
        sharing.setActive(false); sharing.setActive(true)
        await eventually("again") { await said("a") == [put, put] }
        XCTAssertEqual(provider.readings, 2)
    }

    func testTurningItOffIsToldAndSurvivesAFailureAndARelaunch() async {
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        sharing.setActive(false)
        sharing.turnOff("a")
        XCTAssertFalse(sharing.isOn("a"))
        await settle()
        let away = await said("a")
        XCTAssertEqual(away, [put])
        await servers.servers["a"]!.set(failing: 2)
        let again = launch()
        await eventually("forgotten") { await said("a") == [put, delete, delete, delete] }
        await settle()
        again.setActive(false); again.setActive(true)
        await settle()
        let after = await said("a")
        XCTAssertEqual(after.count, 4, "answered: not said again")
    }

    func testALostPermissionTurnsEveryServerOffAndGrantingItAgainTurnsNoneOn() async {
        let sharing = launch()
        _ = await sharing.turnOn("a")
        _ = await sharing.turnOn("b")
        await eventually("both told") { let (a, b) = (await said("a"), await said("b")); return a == [put] && b == [put] }
        provider.state = .denied
        provider.changed?()
        await eventually("both forgotten") { let (a, b) = (await said("a"), await said("b")); return a.last == delete && b.last == delete }
        XCTAssertFalse(sharing.isOn("a"))
        XCTAssertFalse(sharing.isOn("b"))
        provider.state = .granted
        provider.changed?()
        sharing.setActive(false); sharing.setActive(true)
        await settle()
        XCTAssertFalse(sharing.isOn("a"))
        XCTAssertEqual(provider.readings, 2)
    }

    /// iOS ends the app as its permission changes: the next launch finds it gone.
    func testAPermissionTakenWhileClosedIsForgottenAtTheNextLaunchWithoutAPrompt() async {
        let first = launch()
        _ = await first.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        first.setActive(false)
        provider.state = .undetermined
        let second = launch()
        await eventually("forgotten") { await said("a").last == delete }
        XCTAssertFalse(second.isOn("a"))
        XCTAssertEqual(provider.prompts, 1)
    }

    func testAReadingThatLandsAfterItIsOffGoesNowhere() async {
        provider.holding = true
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("reading") { provider.readings == 1 }
        sharing.turnOff("a")
        provider.release()
        await eventually("forgotten") { await said("a") == [delete] }
        await settle()
        let after = await said("a")
        XCTAssertEqual(after, [delete])
    }

    func testAnUnknownDeviceReportsItselfFirst() async {
        await servers.servers["a"]!.set(known: false)
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put, "PUT /v0/environment", put] }
    }

    func testAServerWithoutTheCapabilityIsSentNothing() async {
        await servers.servers["a"]!.set(capable: false)
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await settle()
        let after = await said("a")
        XCTAssertEqual(after, [])
    }

    /// The server passes over a reading from before the last forget.
    func testAReadingTheServerDidNotKeepIsTakenAgainTheNextTimeInFront() async {
        await servers.servers["a"]!.set(keeps: false)
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        await settle()
        await servers.servers["a"]!.set(keeps: true)
        sharing.setActive(false); sharing.setActive(true)
        await eventually("again") { await said("a") == [put, put] }
        await settle()
        sharing.setActive(false); sharing.setActive(true)
        await settle()
        XCTAssertEqual(provider.readings, 2)
    }

    func testAnInvalidReadingSendsNothing() async {
        provider.fix = nil
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await settle()
        let after = await said("a")
        XCTAssertEqual(after, [])
        XCTAssertTrue(sharing.isOn("a"))
    }

    func testLeavingAServerTakesItBackAndKeepsNothing() async throws {
        let sharing = launch()
        XCTAssertNil(sharing.leave("b"))
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        let farewell = try XCTUnwrap(sharing.leave("a"))
        await farewell(AgentClient(transport: servers.servers["a"]!, token: "t"))
        let after = await said("a")
        XCTAssertEqual(after, [put, delete])
        XCTAssertFalse(launch().isOn("a"))
    }

    func testNoCoordinatesAreWrittenToDisk() async throws {
        let sharing = launch()
        _ = await sharing.turnOn("a")
        await eventually("told") { await said("a") == [put] }
        await settle()
        let kept = String(decoding: try XCTUnwrap(defaults.data(forKey: "happy.deviceLocation.v1")), as: UTF8.self)
        XCTAssertFalse(kept.contains("52.5") || kept.contains("13.4"), kept)
    }
}
