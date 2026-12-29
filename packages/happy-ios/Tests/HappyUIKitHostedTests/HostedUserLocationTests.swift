#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import WebKit
import XCTest

/// A Happy Cloud server that keeps where people are, unless `capable` is
/// false: the signed-in person's own profile and Ada's, and what the
/// person shares.
private actor LocationTransport: AgentTransport {
    let capable: Bool
    private(set) var requests: [String] = []
    private var shown = false
    private var refusesSharing = false
    init(capable: Bool) { self.capable = capable }

    func refuseSharing() { refusesSharing = true }
    func count(_ request: String) -> Int { requests.filter { $0 == request }.count }

    private static let device = #"{"source":"device","precision":"approximate","accuracyMeters":3200,"latitude":52.5211,"longitude":13.4049,"city":null,"region":null,"country":null,"observedAt":1}"#

    private static func profile(_ id: String, environment: String) -> String {
        #"""
        {"user":{"id":"\#(id)","name":"\#(id)","photo":null,"role":null,"teamRole":"member"},
         "stats":{"tasks":{"total":12,"active":3},"lastActivityAt":null,"activeDays":14,"usage":{"hour":{},"day":{},"week":{},"month":{}}},
         "environment":\#(environment),"recentTasks":[]}
        """#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        requests.append("\(method) \(path)")
        let health = #"{"ok":true,"capabilities":{"search":true,"userLocation":\#(capable)}}"#
        if path == "/v0/bootstrap/desktop" { return ok(#"{"cursor":"c","profile":{"userId":"me","name":"Me"},"projects":[],"workspaces":[],"health":\#(health)}"#) }
        if path == "/v0/health" { return ok(health) }
        if path == "/v0/environment/sharing" {
            if refusesSharing { return HTTP1Response(status: 500) }
            shown = (try? JSONDecoder().decode(JSONValue.self, from: body ?? Data()))?["profileLocation"] == .bool(true)
        }
        if path.hasPrefix("/v0/environment") {
            return ok(#"{"environment":null,"devices":[{"deviceId":"d1","deviceLocation":\#(Self.device),"networkLocation":null}],"profileLocation":\#(shown)}"#)
        }
        if path.hasPrefix("/v0/users/me/profile") {
            return ok(Self.profile("me", environment: #"{"deviceId":"d1","deviceKind":"phone","lastActiveAt":\#(Date().timeIntervalSince1970 * 1000 - 30_000),"timeZone":"Europe/Berlin","locale":"de-DE","languages":["de-DE"],"location":\#(Self.device)}"#))
        }
        if path.hasPrefix("/v0/users/ada/profile") {
            // Only what she shares: no device yet, no language.
            return ok(Self.profile("ada", environment: #"{"deviceKind":null,"lastActiveAt":null,"timeZone":"Asia/Tokyo","languages":null,"location":{"source":"network","precision":"city","accuracyMeters":null,"latitude":null,"longitude":null,"city":"Tokyo","region":null,"country":"JP","observedAt":1}}"#))
        }
        return HTTP1Response(status: 404)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

@MainActor
private final class FakeLocating: DeviceLocating {
    var changed: (@MainActor () -> Void)?
    var state = DeviceLocationPermission.undetermined
    var answer = DeviceLocationPermission.granted
    private(set) var prompts = 0
    func permission() async -> DeviceLocationPermission { state }
    func request() async -> DeviceLocationPermission { prompts += 1; state = answer; return answer }
    func reading() async -> DeviceFix? { DeviceFix(latitude: 52.5211, longitude: 13.4049, accuracyMeters: 3200, observedAt: Date()) }
}

@MainActor
final class HostedUserLocationTests: XCTestCase {
    private struct Rig {
        var context: AppContext
        var session: Session
        var transport: LocationTransport
        var locating: FakeLocating
        var sharing: DeviceLocationSharing
    }

    private func rig(capable: Bool = true) async throws -> Rig {
        let transport = LocationTransport(capable: capable)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "location-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in transport })
        await account.agentConnections.setForeground(false)
        let suite = "HostedUserLocationTests.\(UUID().uuidString)"
        let locating = FakeLocating()
        let sharing = DeviceLocationSharing(provider: locating, environment: UserEnvironmentSource(deviceId: { "d1" }, current: { .current(kind: .phone) }),
                                            defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
        account.agentConnections.location = sharing
        sharing.setActive(true)
        let origin = HappyCloud.server(named: "location-test")
        let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Location test")
        addTeardownBlock { @MainActor in
            sharing.setActive(false)
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
            UserDefaults().removePersistentDomain(forName: suite)
        }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        // Its health comes with home's bootstrap.
        await session.engine.start()
        try await until { session.home.userId == "me" }
        return Rig(context: context, session: session, transport: transport, locating: locating, sharing: sharing)
    }

    @discardableResult
    private func host(_ controller: UIViewController) async throws -> UINavigationController {
        let navigation = UINavigationController(rootViewController: controller)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in window.isHidden = true; previous?.makeKey() }
        window.layoutIfNeeded()
        return navigation
    }

    private func until(_ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while await !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let met = await condition()
        XCTAssertTrue(met)
    }

    private func profile(_ rig: Rig, _ id: String) async throws -> UserProfileViewController {
        let profile = UserProfileViewController(session: rig.session, user: TeamUser(id: id, name: id))
        try await host(profile)
        try await until { profile.shownTiles.first == "12" }
        return profile
    }

    func testOnesOwnProfileSaysWhenWhereAndOnWhatWithCoordinates() async throws {
        let rows = try await profile(rig(), "me").shownPlace
        XCTAssertEqual(rows.map(\.id), ["local-time", "language", "last-device", "place", "coordinates"])
        XCTAssertEqual(rows[1].subtitle, "German (Germany)")
        XCTAssertEqual(rows[2].value, "Phone")
        XCTAssertTrue(rows[0].subtitle?.contains("GMT+") == true, rows[0].subtitle ?? "")
        XCTAssertTrue(rows[3].subtitle?.contains("from device") == true, rows[3].subtitle ?? "")
        XCTAssertEqual(rows[4].value, "52.52, 13.40", "no more digits than the reading is good for")
    }

    func testATeammatesProfileHidesWhatIsUnknownAndNeverShowsCoordinates() async throws {
        let rows = try await profile(rig(), "ada").shownPlace
        XCTAssertEqual(rows.map(\.id), ["local-time", "place"])
        XCTAssertEqual(rows[1].subtitle, "Tokyo, Japan (estimated from network)")
    }

    func testAServerWithoutLocationsShowsNothingNew() async throws {
        let rig = try await rig(capable: false)
        let profile = try await profile(rig, "me")
        XCTAssertEqual(profile.shownPlace.map(\.id), [])
        let privacy = try await privacy(rig)
        XCTAssertNil(privacy.shownRow("location"))
        XCTAssertNotNil(privacy.shownRow(SettingsIndex.analytics.id))
        let asked = await rig.transport.requests
        XCTAssertFalse(asked.contains { $0.contains("/v0/environment") }, "\(asked)")
    }

    private func privacy(_ rig: Rig) async throws -> SettingsPageViewController {
        let settings = SettingsViewController(context: rig.context, computer: rig.session.accountID)
        let navigation = try await host(settings)
        settings.tapRow(SettingsIndex.privacySettings.id)
        try await until { (navigation.topViewController as? SettingsPageViewController)?.viewIfLoaded?.window != nil }
        return try XCTUnwrap(navigation.topViewController as? SettingsPageViewController)
    }

    func testPrivacyOpensLocationWithBothSwitchesOff() async throws {
        let rig = try await rig()
        let privacy = try await privacy(rig)
        privacy.tapRow("location")
        try await until { privacy.navigationController?.topViewController is LocationSettingsViewController }
        let page = try XCTUnwrap(privacy.navigationController?.topViewController as? LocationSettingsViewController)
        try await until { page.shownRow("location-profile")?.accessory == .toggle }
        XCTAssertEqual(page.shownRowIDs, [["location-share"], ["location-profile"]])
        XCTAssertEqual(page.shownRow("location-share")?.isOn, false)
        XCTAssertEqual(page.shownRow("location-profile")?.isOn, false)
        XCTAssertEqual(rig.locating.prompts, 0, "opening the page asks for nothing")
        XCTAssertEqual(page.shownFooters.count, 2)
        XCTAssertTrue(page.shownFooters[0].contains("approximate"), page.shownFooters[0])
    }

    func testSharingAsksIOSOnceSendsAReadingAndTakesItBack() async throws {
        let rig = try await rig()
        let page = LocationSettingsViewController(session: rig.session, sharing: rig.sharing)
        try await host(page)
        page.shownRow("location-share")?.toggled?(true)
        try await until { await rig.transport.count("PUT /v0/environment/location") == 1 }
        XCTAssertEqual(rig.locating.prompts, 1)
        XCTAssertEqual(page.shownRow("location-share")?.isOn, true)
        page.shownRow("location-share")?.toggled?(false)
        try await until { await rig.transport.count("DELETE /v0/environment/location?deviceId=d1") == 1 }
        XCTAssertEqual(page.shownRow("location-share")?.isOn, false)
    }

    func testARefusalPutsTheSwitchBackAndOffersSettings() async throws {
        let rig = try await rig()
        rig.locating.answer = .denied
        let page = LocationSettingsViewController(session: rig.session, sharing: rig.sharing)
        try await host(page)
        page.shownRow("location-share")?.toggled?(true)
        try await until { page.presentedViewController is UIAlertController }
        XCTAssertEqual(page.shownRow("location-share")?.isOn, false)
        XCTAssertEqual((page.presentedViewController as? UIAlertController)?.title, Strings.UserLocation.deniedTitle)
        let sent = await rig.transport.count("PUT /v0/environment/location")
        XCTAssertEqual(sent, 0)
        page.dismiss(animated: false)
    }

    func testTheProfileSwitchIsTheServersAndGoesBackWhenItIsNotSaved() async throws {
        let rig = try await rig()
        let page = LocationSettingsViewController(session: rig.session, sharing: rig.sharing)
        try await host(page)
        func shown() -> SettingsRow? { page.shownRow("location-profile") }
        try await until { shown()?.accessory == .toggle }
        shown()?.toggled?(true)
        try await until { shown()?.isOn == true && shown()?.dimmed == false }
        await rig.transport.refuseSharing()
        shown()?.toggled?(false)
        try await until { page.presentedViewController is UIAlertController }
        XCTAssertEqual(shown()?.isOn, true)
        page.dismiss(animated: false)
    }

    /// The app may ask for the phone's location; a page in it may not.
    func testAPageIsToldLocationIsDenied() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        PageGeolocation.deny(in: configuration.userContentController)
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: configuration)
        web.loadHTMLString("<p>page</p>", baseURL: URL(string: "https://page.invalid"))
        try await until { !web.isLoading }
        let codes = try await web.callAsyncJavaScript("""
            const ask = call => new Promise(done => call(() => done(0), error => done(error.code)));
            return [await ask((a, b) => navigator.geolocation.getCurrentPosition(a, b)), await ask((a, b) => navigator.geolocation.watchPosition(a, b))];
            """, contentWorld: .page) as? [Int]
        XCTAssertEqual(codes, [1, 1])
    }
}
#endif
