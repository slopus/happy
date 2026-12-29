#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct PeopleOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct PeopleNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server, as happy-cluster answers: Steve signed in, two
/// tasks of his; search finds a task and two people for "ad" (Ada with a
/// picture, Adam without), and Ada's profile is served with her numbers
/// and the tasks she was last at. Ada is an owner, in Design and
/// Research; Design sits inside Studio.
private actor PeopleServer: AgentTransport {
    static let adaHash = "HBkSHYSIeHiPiHh8eJd4eTN0EEQG"
    static let steveHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"

    static let bootstrap = #"""
    {"cursor":"cursor-1","profile":{"userId":"steve","name":"Steve","photo":{"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"}},"userSettings":[],
     "projects":[],"workspaces":[],"bots":[],
     "tasks":[
       {"id":"mine","name":"Plan the launch","ownerUserId":"steve","status":"active","agent":{"id":"mine-agent","workspaceId":"w1","status":"idle"}},
       {"id":"review","name":"Ada's onboarding review","ownerUserId":"ada","status":"active","agent":{"id":"review-agent","workspaceId":"w2","status":"idle"}}],
     "taskMemberships":[{"taskId":"mine"},{"taskId":"review"}],
     "surfaces":[],"health":{"ok":true,"capabilities":{"search":true,"userLocation":true}}}
    """#

    /// Whether Steve's own place shows on his profile.
    private var profileLocation = false

    /// Steve's `GET /v0/environment`, which every change of it answers with.
    private func environment() -> String {
        #"{"environment":\#(Self.current()),"devices":[],"profileLocation":\#(profileLocation)}"#
    }

    /// Where Steve is: a reading of this phone's, with its coordinates.
    private static func current() -> String {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        return #"""
        {"deviceId":"d1","deviceKind":"phone","lastActiveAt":\#(now - 30_000),"timeZone":"America/Los_Angeles","locale":"en-US","languages":["en-US"],
         "hourCycle":"h12","firstDayOfWeek":"sunday","calendar":"gregory",
         "location":{"source":"device","precision":"approximate","accuracyMeters":3200,"latitude":37.7749,"longitude":-122.4194,
                     "city":null,"region":null,"country":null,"observedAt":\#(now - 240_000)}}
        """#
    }

    static func ownProfile() -> String {
        #"""
        {"user":{"id":"steve","name":"Steve","photo":{"thumbhash":"\#(steveHash)"},"kind":"member","canLogIn":true,"role":null,"teamRole":"member"},
         "stats":{"tasks":{"total":17,"active":2},"lastActivityAt":\#(Int(Date().timeIntervalSince1970 * 1000) - 60_000),"activeDays":22,
                  "usage":{"hour":{},"day":{"anthropic":{"claude-opus-5":{"input":210000,"cacheRead":0,"cacheWrite":0,"output":41000,"reasoning":0}}},"week":{},"month":{}}},
         "environment":\#(current()),
         "recentTasks":[{"id":"mine","name":"Plan the launch","agent":{"id":"mine-agent","workspaceId":"w1","status":"idle"}}]}
        """#
    }

    static func profile() -> String {
        let now = Date().timeIntervalSince1970 * 1000
        func ago(_ minutes: Double) -> Int { Int(now - minutes * 60_000) }
        return #"""
        {"user":{"id":"ada","name":"Ada Lovelace","photo":{"thumbhash":"\#(adaHash)"},"version":"1","updatedAt":1,"kind":"member","canLogIn":true,
                 "role":"Design lead","follows":null,"teamRole":"owner"},
         "stats":{"tasks":{"total":42,"active":3},"lastActivityAt":\#(ago(12)),"activeDays":18,
                  "usage":{"hour":{"anthropic":{"claude-opus-5":{"input":48000,"cacheRead":210000,"cacheWrite":12000,"output":9000,"reasoning":1500}}},
                           "day":{"anthropic":{"claude-opus-5":{"input":610000,"cacheRead":2400000,"cacheWrite":130000,"output":98000,"reasoning":21000}},
                                  "openai":{"gpt-6.1":{"input":90000,"cacheRead":0,"cacheWrite":0,"output":31000,"reasoning":12000}}},
                           "week":{"anthropic":{"claude-opus-5":{"input":3100000,"cacheRead":14000000,"cacheWrite":700000,"output":520000,"reasoning":90000}}},
                           "month":{"anthropic":{"claude-opus-5":{"input":12000000,"cacheRead":61000000,"cacheWrite":2900000,"output":2100000,"reasoning":400000}}}}},
         "environment":{"deviceKind":"desktop","lastActiveAt":\#(ago(12)),"timeZone":"Europe/Berlin","languages":["de-DE","en-GB"],
                        "location":{"source":"network","precision":"city","accuracyMeters":null,"latitude":null,"longitude":null,
                                    "city":"Berlin","region":"Berlin","country":"DE","observedAt":\#(ago(12))}},
         "recentTasks":[
           {"id":"review","name":"Ada's onboarding review","agent":{"id":"review-agent","workspaceId":"w2","status":"thinking","lastActivityAt":\#(ago(12))}},
           {"id":"icons","name":"Redraw the settings icons","agent":{"id":"icons-agent","workspaceId":"w3","status":"idle","lastActivityAt":\#(ago(190))}},
           {"id":"palette","name":"Dark mode palette pass","agent":{"id":"palette-agent","workspaceId":"w4","status":"idle","lastActivityAt":\#(ago(60 * 26))}},
           {"id":"audit","name":"Accessibility audit","agent":{"id":"audit-agent","workspaceId":"w5","status":"idle","archivedAt":1,"lastActivityAt":\#(ago(60 * 24 * 6))}}]}
        """#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if path == "/v0/bootstrap/desktop" { return ok(Self.bootstrap) }
        if path == "/v0/health" { return ok(#"{"ok":true,"capabilities":{"search":true,"userLocation":true}}"#) }
        if path == "/v0/environment/sharing", let body {
            profileLocation = (try? JSONDecoder().decode(JSONValue.self, from: body))?["profileLocation"] == .bool(true)
        }
        if path.hasPrefix("/v0/environment") { return ok(environment()) }
        if path == "/v0/search" {
            return ok(#"""
            {"results":[{"type":"agent","key":"agent:review-agent","rank":1,"agentId":"review-agent","workspaceId":"w2","kind":"task","title":"Ada's onboarding review"},
                        {"type":"user","key":"user:ada","rank":2,"userId":"ada","name":"Ada Lovelace"},
                        {"type":"user","key":"user:adam","rank":3,"userId":"adam","name":"Adam Novak"}],"truncated":false,"partial":false}
            """#)
        }
        if path.hasPrefix("/v0/users?ids=") {
            return ok(#"{"users":[{"id":"ada","name":"Ada Lovelace","photo":{"thumbhash":"\#(Self.adaHash)"}},{"id":"adam","name":"Adam Novak","photo":null},{"id":"steve","name":"Steve","photo":{"thumbhash":"\#(Self.steveHash)"}}]}"#)
        }
        if path == "/v0/permissions" { return ok(#"{"owner":false,"teams":["members"],"granted":["content.write","bots.manage","pools.manage"],"role":"member"}"#) }
        if path == "/v0/members" {
            return ok(#"""
            {"members":[{"accountId":"acc-steve","userId":"steve","name":"Steve","teams":[],"owner":false,"role":"member"},
                        {"accountId":"acc-ada","userId":"ada","name":"Ada Lovelace","teams":["design","research"],"owner":true,"role":"owner"},
                        {"accountId":"acc-adam","userId":"adam","name":"Adam Novak","teams":[],"owner":false,"role":"member"}]}
            """#)
        }
        if path == "/v0/teams" {
            return ok(#"""
            {"teams":[{"id":"owners","kind":"owners","name":"Owners","teams":[]},{"id":"members","kind":"members","name":"Members","teams":[]},
                      {"id":"design","kind":"custom","name":"Design","teams":[]},{"id":"research","kind":"custom","name":"Research","teams":[]},
                      {"id":"studio","kind":"custom","name":"Studio","teams":["design"]}]}
            """#)
        }
        if path.hasPrefix("/v0/users/ada/profile") { return ok(Self.profile()) }
        if path.hasPrefix("/v0/users/steve/profile") { return ok(Self.ownProfile()) }
        if let picture = Self.picture(path) { return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: picture) }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}

    /// Faces served solid in their ThumbHash's colours: Steve blue, Ada red.
    private static func picture(_ path: String) -> Data? {
        let colors: [UIColor]
        switch path {
        case "/v0/users/steve/photo", "/v0/profile/photo": colors = [.systemBlue, .systemTeal]
        case "/v0/users/ada/photo": colors = [.systemRed, .systemOrange]
        default: return nil
        }
        return UIGraphicsImageRenderer(size: CGSize(width: 240, height: 240)).pngData { context in
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 240, y: 240), options: [])
        }
    }
}

/// A phone that lets the app have its approximate location: San Francisco.
@MainActor
private final class PeopleLocating: DeviceLocating {
    var changed: (@MainActor () -> Void)?
    func permission() async -> DeviceLocationPermission { .granted }
    func request() async -> DeviceLocationPermission { .granted }
    func reading() async -> DeviceFix? { DeviceFix(latitude: 37.7749, longitude: -122.4194, accuracyMeters: 3200, observedAt: Date()) }
}

/// Home on a Happy Cloud server with "ad" typed into search
/// (`-screen people -open search`), Ada's profile over it
/// (`-open profile`), Steve's own (`-open me`), the server's Settings
/// (`-open settings`) or its Location page (`-open location`, with this
/// device's switch on after `-share`), for screenshots; `-snapshot <name>` also draws
/// the window into the app's Documents/people/<name>.png, for a device.
@MainActor
final class PeopleHarness {
    private var account: AccountController?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let server = PeopleServer()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/people",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: PeopleOffline(), connector: PeopleNoSocket()
        )
        self.account = account
        let sharing = DeviceLocationSharing(provider: PeopleLocating(), environment: UserEnvironmentSource(deviceId: { "d1" }, current: { .current(kind: .phone) }),
                                            defaults: UserDefaults(suiteName: "people.\(UUID().uuidString)")!)
        account.agentConnections.location = sharing
        sharing.setActive(true)
        do {
            let origin = HappyCloud.server(named: "acme")
            let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            let context = AppContext(account: account, variant: .development, version: "people")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            window.layoutIfNeeded()
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            let open = arguments.firstIndex(of: "-open").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
            try? await Task.sleep(for: .seconds(1))
            switch open {
            case "search":
                home.search.begin()
                home.search.field.insertText("ad")
            case "profile":
                navigation.pushViewController(UserProfileViewController(session: session, user: TeamUser(id: "ada", name: "Ada Lovelace")), animated: false)
            case "me":
                navigation.pushViewController(UserProfileViewController(session: session, user: TeamUser(id: "steve", name: "Steve")), animated: false)
            case "location":
                if arguments.contains("-share") { _ = await sharing.turnOn(connection.id) }
                navigation.pushViewController(LocationSettingsViewController(session: session, sharing: sharing), animated: false)
            case "settings":
                navigation.pushViewController(SettingsViewController(context: context, computer: connection.id), animated: false)
            default:
                break
            }
            if let index = arguments.firstIndex(of: "-snapshot"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(3))
                snapshot(window, name: arguments[index + 1])
            }
        } catch {
            print("PEOPLE error: \(error)")
        }
    }

    private func snapshot(_ window: UIWindow, name: String) {
        guard let scene = window.windowScene else { return }
        let format = UIGraphicsImageRendererFormat()
        format.scale = window.screen.scale
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            for each in scene.windows where !each.isHidden {
                each.drawHierarchy(in: each.frame, afterScreenUpdates: true)
            }
        }
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("people")
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? image.pngData()?.write(to: directory.appendingPathComponent(name + ".png"))
    }
}
#endif
