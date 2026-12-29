#if canImport(UIKit)
import Foundation
import HappyWire
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// All credentials, server names and account identities here are fixtures.
/// Nothing in these tests connects to a live service.
actor DirectoryAPI: HTTPTransport {
    enum Reply { case normal, offline, differentMember, empty, emptyNoChat, waitlisted, paused, expired, long, unfinished }
    private var replies: [String: Reply] = [:]
    private var paused: CheckedContinuation<Void, Never>?
    private(set) var renewed = Set<String>()
    private(set) var reads: [String] = []
    private(set) var taps: [String] = []
    private(set) var unexpected: [String] = []

    /// More than a phone's room, with names no one line holds.
    private static let long = "[" + [
        ("northwind-research-engineering", "Northwind Research and Engineering"), ("studio", "Studio"),
        ("the-very-long-community-server", "The Very Long Community Server for Everyone"), ("garden", "Garden"), ("workshop", "Workshop"),
    ].map { #"{"id":"\#($0.0)","name":"\#($0.0)","displayName":"\#($0.1)","url":""}"# }.joined(separator: ",") + "]"

    func answer(_ id: String, _ reply: Reply) { replies[id] = reply }
    func resume() { paused?.resume(); paused = nil }

    private func bearer(_ id: String) -> String {
        let json = Data(#"{"aud":"\#(HappyCloud.api)/","sub":"\#(id)"}"#.utf8)
        let payload = json.base64EncodedString().replacingOccurrences(of: "=", with: "").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-")
        return "e30.\(payload).c2ln"
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let auth = request.headers["Authorization"]
        let id = ["maya", "river"].first { auth == "Bearer " + $0 || auth == "Bearer " + bearer($0) } ?? "unknown"
        let json: String
        switch request.url.path {
        case "/v1/me":
            json = #"{"account":{"id":"\#(id)","username":"\#(id)","name":"Same","email":"\#(id)@example.org"}}"#
        case "/v1/servers":
            reads.append(id)
            let mode = replies[id] ?? .normal
            if mode == .paused { await withCheckedContinuation { paused = $0 } }
            if mode == .offline { return HTTPResponse(status: 503, body: Data()) }
            if mode == .expired { return HTTPResponse(status: 401, body: Data()) }
            let owner = mode == .differentMember ? "someone-else" : id
            let servers = [.empty, .emptyNoChat, .waitlisted].contains(mode) ? "[]" : mode == .long ? Self.long : mode == .unfinished ?
                #"[{"id":"personal","name":"\#(id)-home","private":true,"url":""},{"id":"new","name":"new-abcdefghijklmnopqrstuvwxyz","onboarding_chat_open":true,"url":""}]"# :
                #"[{"id":"shared","name":"studio","displayName":"Studio","url":""},{"id":"personal","name":"\#(id)-home","private":true,"url":""}]"#
            json = #"{"account":{"id":"\#(owner)","username":"\#(owner)"},"servers":\#(servers),"server_waitlist":\#(mode == .waitlisted),"onboarding_chat":\#(mode == .empty)}"#
        case "/v1/servers/shared/token":
            taps.append(id)
            // Stop before contacting any server. This identifies the exact
            // owner used by the production grant exchange on a row tap.
            return HTTPResponse(status: 503, body: Data())
        case "/token":
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            let owner = body.contains("refresh_token=r-maya") ? "maya" : "river"
            if replies[owner] == .expired { return HTTPResponse(status: 400, body: Data(#"{"error":"invalid_grant"}"#.utf8)) }
            renewed.insert(owner)
            json = #"{"access_token":"\#(bearer(owner))","token_type":"Bearer","refresh_token":"r-\#(owner)-next","expires_in":3600}"#
        case "/revoke": json = "{}"
        case "/v1/phone-pairing/claim": json = #"{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":4102444800000}"#
        case "/v1/phone-pairing/redeem": return HTTPResponse(status: 202, body: Data(#"{"state":"claimed"}"#.utf8))
        case "/v1/phone-pairing/cancel": return HTTPResponse(status: 204, body: Data())
        default: unexpected.append(request.url.path); throw URLError(.unsupportedURL)
        }
        return HTTPResponse(status: 200, body: Data(json.utf8))
    }
}

extension CloudDirectory {
    /// A test's own, in a Keychain namespace nothing else reads.
    static func hosted() -> CloudDirectory {
        CloudDirectory(backend: NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString))
    }
}

/// Connect (`ConnectViewController`) and Your servers
/// (`ServersViewController`) over the saved accounts and their lists: each
/// launch, and the way from one screen to the next.
@MainActor
final class HostedCloudDirectoryTests: XCTestCase {
    private var coordinator: AppCoordinator?

    private func session(_ id: String, _ api: DirectoryAPI) -> CloudAccount {
        var grant = CloudAccount.session
        grant.refreshToken = "r-" + id
        return CloudAccount(access: OAuthAccess(token: id, expiresAt: .distantFuture), grant: grant, http: api, now: Date.init)
    }

    /// The app's own launch with these accounts saved: its stack's first
    /// screen is whatever the coordinator made it.
    private func launch(_ api: DirectoryAPI, saved: [String] = ["maya", "river"]) async throws -> (AppContext, UINavigationController, UIWindow) {
        CloudScreens.account = nil
        let keychain = NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString)
        let original = CloudDirectory(backend: keychain, http: api)
        original.setForeground(false)
        for id in saved { try await original.keep(session(id, api)) }
        let directory = CloudDirectory(backend: keychain, http: api)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: directory,
                                        rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: api)
        await account.agentConnections.setForeground(false)
        await account.restore()
        let context = AppContext(account: account, variant: .production, version: "test")
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        self.coordinator = coordinator
        let navigation = try XCTUnwrap(window.rootViewController as? ShellViewController).phone
        try await wait { navigation.topViewController?.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        window.layoutIfNeeded()
        addTeardownBlock { @MainActor in
            CloudScreens.driver(for: context).offScreen()
            CloudScreens.account = nil
            // Its screens go before its accounts: a list left on the stack
            // under a sheet answers the last sign-out up to two seconds
            // late, clearing the account the next test has just chosen.
            navigation.dismiss(animated: false)
            navigation.setViewControllers([], animated: false)
            window.isHidden = true
            previous?.makeKey()
            await api.resume()
            for entry in directory.entries { try? await account.signOutCloud(entry) }
        }
        return (context, navigation, window)
    }

    private func wait(timeout: Duration = .seconds(6), _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        throw URLError(.timedOut)
    }

    /// Signed out, a launch is the slides; signed in with no server open,
    /// Your servers, whatever its accounts' lists say, with Back to Connect.
    func testALaunchIsTheSlidesOrYourServers() async throws {
        let api = DirectoryAPI()
        let (_, first, slides) = try await launch(api, saved: [])
        XCTAssertTrue(first.topViewController is StartViewController)
        slides.isHidden = true
        for (reply, empty) in [(.empty, true), (.waitlisted, true), (.normal, false), (.offline, false)] as [(DirectoryAPI.Reply, Bool)] {
            await api.answer("maya", reply)
            let (_, navigation, window) = try await launch(api, saved: ["maya"])
            let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
            XCTAssertEqual(navigation.viewControllers.count, 2)
            try await wait { servers.isEmpty == empty && servers.sections.first?.status.accessibilityIdentifier != "cloud-group-loading" }
            XCTAssertEqual(servers.create.isEnabled, reply != .offline)
            navigation.popViewController(animated: false)
            let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
            window.layoutIfNeeded()
            XCTAssertEqual(connect.primary.title, Strings.Onboarding.scanButton)
            XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.serversTitle)
            // Your servers again, with no sign-in.
            connect.secondary.tapped()
            try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
            XCTAssertEqual(navigation.viewControllers.count, 2)
            window.isHidden = true
        }
    }

    func testBothMembersAreShownAndExchangeTheirOwnGrantsAtLaunchAndInAdd() async throws {
        let api = DirectoryAPI()
        let (context, navigation, window) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        try await wait { groups.sections.count == 2 && groups.sections.allSatisfy { $0.rows.count == 2 } }
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@maya", "@river"])
        let renewed = await api.renewed
        XCTAssertEqual(renewed, ["maya", "river"])
        XCTAssertNil(CloudScreens.account, "reading the sections must not select a session")
        XCTAssertTrue(groups.sections[0].rows["shared"] !== groups.sections[1].rows["shared"])
        XCTAssertNotNil(groups.sections[1].rows["personal"])
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(350))
        let attachment = XCTAttachment(image: UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        })
        attachment.name = "Grouped servers"
        attachment.lifetime = .keepAlways
        add(attachment)
        for index in [1, 0] {
            let row = try XCTUnwrap(groups.sections[index].rows["shared"])
            row.tapped()
            try await wait { navigation.topViewController is CloudConnectingViewController && navigation.transitionCoordinator == nil }
            XCTAssertTrue(CloudScreens.account === directory.entries[index].session)
            navigation.popViewController(animated: false)
            try await wait { navigation.topViewController === groups && navigation.transitionCoordinator == nil }
        }
        let taps = await api.taps
        XCTAssertEqual(taps, ["river", "maya"])
        AccountAdding.servers(context: context, from: groups)
        func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
        try await wait { presented().map { !$0.isBeingPresented } ?? false }
        let sheet = try XCTUnwrap(presented() as? UINavigationController)
        let added = try XCTUnwrap(sheet.topViewController as? ServersViewController)
        try await wait { added.sections.count == 2 && added.sections.allSatisfy { $0.rows.count == 2 } }
        XCTAssertEqual(added.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        let close = try XCTUnwrap(added.navigationItem.leftBarButtonItem?.primaryAction)
        close.performWithSender(added, target: nil)
        try await wait { presented() == nil }
        // Signed out of one, the other stays; of the last, Connect.
        try await context.account.signOutCloud(directory.entries[0])
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@river"])
        XCTAssertEqual(groups.sections.first?.rows.count, 2)
        XCTAssertTrue(navigation.topViewController === groups)
        try await context.account.signOutCloud(directory.entries[0])
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers.count, 1, "nothing of the account's is left")
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.signInTitle)
        connect.secondary.tapped()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
    }

    /// The last account signed out in a sheet of Your servers: Connect in
    /// its place, with the sheet's Close.
    func testSigningOutInASheetIsConnectWithItsClose() async throws {
        let api = DirectoryAPI()
        let (context, navigation, window) = try await launch(api, saved: ["maya"])
        AccountAdding.servers(context: context, from: try XCTUnwrap(navigation.topViewController))
        try await wait { (window.rootViewController?.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
        let sheet = try XCTUnwrap(window.rootViewController?.presentedViewController as? CloudNavigationController)
        XCTAssertTrue(sheet.topViewController is ServersViewController)
        try await context.account.signOutCloud(XCTUnwrap(context.account.cloudDirectory?.entries.first))
        try await wait { sheet.topViewController is ConnectViewController && sheet.transitionCoordinator == nil }
        XCTAssertEqual(sheet.viewControllers.count, 1)
        XCTAssertEqual(sheet.topViewController?.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
    }

    func testOneSlowOrInvalidAccountCannotBlockTheOtherOrReappearAfterSignOut() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .paused)
        let (context, navigation, _) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { groups.sections.last?.rows.count == 2 }
        XCTAssertEqual(groups.sections.first?.status.accessibilityIdentifier, "cloud-group-loading")
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        XCTAssertFalse(groups.isEmpty, "loading is never no servers")
        try await context.account.signOutCloud(directory.entries[0])
        await api.resume()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@river"])
        XCTAssertEqual(groups.sections.first?.rows.count, 2)
        await api.answer("maya", .differentMember)
        try await directory.keep(session("maya", api))
        try await wait { groups.sections.last?.status.accessibilityIdentifier == "cloud-group-retry" }
        XCTAssertTrue(groups.sections.last?.rows.isEmpty == true)
        await api.answer("maya", .offline)
        groups.sections.last?.status.sendActions(for: .touchUpInside)
        try await wait { groups.sections.last?.status.accessibilityIdentifier == "cloud-group-retry" }
        await api.answer("maya", .expired)
        groups.sections.last?.status.sendActions(for: .touchUpInside)
        try await wait { groups.sections.last?.status.accessibilityIdentifier == "cloud-group-sign-in" }
        XCTAssertEqual(groups.sections.first?.rows.count, 2)
        groups.sections.last?.status.sendActions(for: .touchUpInside)
        try await wait { navigation.topViewController is CloudWelcomeViewController }
    }

    private func signInAfterTheSlides(_ navigation: UINavigationController) async throws -> CloudWelcomeViewController {
        try XCTUnwrap(navigation.topViewController as? StartViewController).goOn()
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.signInTitle)
        connect.secondary.tapped()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
    }

    /// Slides, Connect, Sign in, and Your servers over that same Connect; a
    /// list that can't be read opens with its own retry. From there a
    /// server opens, or one is made, by a tap alone.
    func testSignInIsYourServersOverConnect() async throws {
        for reply in [DirectoryAPI.Reply.normal, .empty, .waitlisted, .offline] {
            let api = DirectoryAPI()
            await api.answer("maya", reply)
            let (context, navigation, window) = try await launch(api, saved: [])
            let welcome = try await signInAfterTheSlides(navigation)
            let under = Array(navigation.viewControllers.prefix(2))
            await welcome.signIn(with: .github) { self.session("maya", api) }
            try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
            let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
            XCTAssertEqual(navigation.viewControllers, under + [servers], "Back is Connect, not the sign-in")
            XCTAssertTrue(under[0] is StartViewController && under[1] is ConnectViewController)
            XCTAssertEqual(servers.isEmpty, reply == .empty || reply == .waitlisted)
            XCTAssertEqual(context.account.cloudDirectory?.entries.count, 1)
            if reply == .offline { try await wait { servers.sections.first?.status.accessibilityIdentifier == "cloud-group-retry" } }
            try await Task.sleep(for: .milliseconds(200))
            let unexpected = await api.unexpected
            XCTAssertTrue(unexpected.isEmpty, "signing in made something: \(unexpected)")
            XCTAssertTrue(navigation.topViewController === servers)
            if reply == .normal {
                try XCTUnwrap(servers.sections.first?.rows["shared"]).tapped()
                try await wait { await api.taps == ["maya"] }
            } else if servers.isEmpty {
                servers.create.tapped()
                try await wait { navigation.topViewController !== servers && navigation.transitionCoordinator == nil }
            }
            window.isHidden = true
        }
    }

    func testAddAccountReturnsToTheServersWithBoth() async throws {
        let api = DirectoryAPI()
        let (_, navigation, _) = try await launch(api, saved: ["maya"])
        let connect = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { connect.sections.first?.rows.count == 2 }
        connect.signIn()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let add = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        await add.signIn(with: .github) { self.session("river", api) }
        try await wait { navigation.topViewController === connect && connect.sections.count == 2 && navigation.transitionCoordinator == nil }
        XCTAssertTrue(connect.sections.allSatisfy { $0.rows.count == 2 })
    }

    func testDesktopCreatesServersWhilePhoneIsAway() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (context, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheSlides(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
        let group = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        XCTAssertTrue(group.isEmpty)
        let button = group.create.frame
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        await api.answer("maya", .normal)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { !group.isEmpty && group.sections.first?.rows.count == 2 }
        XCTAssertTrue(navigation.topViewController === group, "in place")
        XCTAssertEqual(group.create.frame, button, "the button jumped")
        XCTAssertEqual(navigation.viewControllers.count, 3)
        XCTAssertTrue(navigation.viewControllers.first is StartViewController)
        XCTAssertNil(context.account.agentConnections.activeID)
        let taps = await api.taps
        XCTAssertTrue(taps.isEmpty, "discovery must not join a server")
        try XCTUnwrap(group.sections.first?.rows["shared"]).tapped()
        try await wait { await api.taps == ["maya"] }
    }

    func testDesktopCreatesServersWhileRestoredDirectoryIsEmpty() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: ["maya"])
        let group = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { group.isEmpty }
        // A single missed refresh must not stop checking for the new server.
        await api.answer("maya", .offline)
        try await wait(timeout: .seconds(10)) { await api.reads.count >= 2 }
        XCTAssertTrue(group.isEmpty, "a missed check is not a failed list")
        await api.answer("maya", .normal)
        try await wait(timeout: .seconds(10)) { group.sections.first?.rows.count == 2 }
        XCTAssertTrue(navigation.topViewController === group)
    }

    func testLateDesktopReplyDoesNotUndoBack() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheSlides(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
        await api.answer("maya", .paused)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { await api.reads.count >= 2 }
        navigation.popViewController(animated: false)
        await api.resume()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(navigation.topViewController is ConnectViewController)
        XCTAssertEqual(navigation.viewControllers.count, 2)
    }

    /// The waitlist's Set up Happy on my machine: Connect over it, with the
    /// computer's steps whatever servers the account has, Back to the
    /// waitlist, and Your servers going back to the list it came from.
    func testTheWaitlistsComputerIsConnect() async throws {
        let api = DirectoryAPI()
        let (context, navigation, _) = try await launch(api, saved: ["maya"])
        let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { servers.sections.first?.rows.count == 2 }
        let under = navigation.viewControllers
        let waitlist = CloudWaitlistViewController(context: context, email: "maya@example.org", reserved: CloudServer(id: "shared", name: "studio", url: "", role: .owner))
        navigation.pushViewController(waitlist, animated: false)
        try await wait { waitlist.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        waitlist.primary.tapped()
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(navigation.viewControllers, under + [waitlist, connect])
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.serversTitle)
        connect.secondary.tapped()
        try await wait { navigation.topViewController === servers && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers, under)
    }

    /// The setup card needs a server token before the person opens a server.
    /// Relaunch with that membership on disk, then with an explicit choice.
    func testBackgroundJoinRestoresThePickerUntilAServerIsOpened() async throws {
        let api = DirectoryAPI()
        let backend = NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString)
        let root = TestScratch.directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        func coldLaunch() async -> AccountController {
            let directory = CloudDirectory(backend: backend, http: api)
            directory.setForeground(false)
            let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                credentialStore: InMemoryCredentialStore(), storeDirectory: root,
                agentConnectionCredentialStore: KeychainAgentConnectionCredentialStore(backend: backend), cloudDirectory: directory,
                rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: api)
            account.fallsBackToAgentConnection = true
            await account.agentConnections.setForeground(false)
            await account.restore()
            return account
        }
        let phone = await coldLaunch()
        let owner = session("maya", api)
        let directory = try XCTUnwrap(phone.cloudDirectory)
        try await directory.keep(owner)
        let origin = try AgentOrigin(HappyCloud.server(named: "studio"))
        let method = HappyCloud.method(server: origin.value)
        let grant = OAuthGrant(refreshToken: "fixture", refreshUrl: method.refreshUrl, clientId: "happy", resource: method.resource, audience: method.resource)
        let record = ServerSignInRecord(method: method, grant: grant, userId: "member")
        let signedIn = ServerSignInFlow.SignedIn(origin: origin, record: record, access: OAuthAccess(token: "fixture", expiresAt: .distantFuture))
        let id = try await phone.addServer(signedIn, open: false, owner: owner, serverID: "shared").id
        XCTAssertNil(phone.agentConnections.activeID)
        let restored = await coldLaunch()
        XCTAssertNil(restored.agentConnections.activeID, "a background join is not a home selection")
        guard case .signedOut = restored.state else { return XCTFail("Relaunch bypassed the Cloud picker") }
        XCTAssertEqual(restored.agentConnections.membership(for: id)?.serverID, "shared")
        try await restored.switchAccount(to: id)
        let chosen = await coldLaunch()
        XCTAssertEqual(chosen.agentConnections.activeID, id)
        try await chosen.signOutCloud(XCTUnwrap(chosen.cloudDirectory?.entries.first))
    }

    /// Create a server with no server yet: the onboarding chat where the
    /// account has it, the waitlist's handle form where servers start
    /// there, else the name form; Back is Your servers again.
    func testCreateFromNoServersOpensTheAccountsOwnWay() async throws {
        for reply in [DirectoryAPI.Reply.empty, .waitlisted, .emptyNoChat] {
            let api = DirectoryAPI()
            await api.answer("maya", reply)
            let (_, navigation, window) = try await launch(api, saved: ["maya"])
            let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
            try await wait { servers.isEmpty && servers.create.isEnabled }
            let unexpected = await api.unexpected
            XCTAssertEqual(unexpected, [], "nothing is made before the tap")
            servers.create.tapped()
            try await wait { navigation.topViewController !== servers }
            let form = try XCTUnwrap(navigation.topViewController)
            switch reply {
            case .empty: XCTAssertTrue(form is CloudOnboardingChatViewController, "\(form)")
            case .waitlisted: XCTAssertTrue(form is CloudWaitlistViewController, "\(form)")
            default: XCTAssertTrue(form is CloudCreateViewController, "\(form)")
            }
            // The chat's server can't be made here: the name form takes its place.
            try await wait { (reply != .empty || navigation.topViewController is CloudCreateViewController) && navigation.transitionCoordinator == nil }
            navigation.popViewController(animated: false)
            try await wait { navigation.topViewController === servers && navigation.transitionCoordinator == nil }
            try await Task.sleep(for: .milliseconds(300))
            XCTAssertTrue(navigation.topViewController === servers)
            XCTAssertTrue(servers.isEmpty)
            window.isHidden = true
        }
    }

    /// Several accounts, none with a server: a card each, saying so, and
    /// Create asks which. The switcher's Add opens Connect, whose scanner
    /// has the other ways in.
    func testEmptyAccountsEachSaySoAndAddIsConnect() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        await api.answer("river", .waitlisted)
        let (context, navigation, window) = try await launch(api)
        let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { servers.isEmpty }
        XCTAssertEqual(servers.sections.map { $0.status.accessibilityIdentifier }, ["cloud-group-empty", "cloud-group-empty"])
        XCTAssertEqual(servers.create.menu?().children.map(\.title), ["@maya", "@river"])
        let unexpected = await api.unexpected
        XCTAssertEqual(unexpected, [], "an empty directory asks only for its accounts and servers")
        XCTAssertNil(CloudScreens.account)
        AccountAdding.connect(context: context, from: servers)
        func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
        try await wait { presented().map { !$0.isBeingPresented } ?? false }
        let sheet = try XCTUnwrap(presented() as? UINavigationController)
        let added = try XCTUnwrap(sheet.topViewController as? ConnectViewController)
        XCTAssertEqual(added.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        added.primary.tapped()
        try await wait { (sheet.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
        let scanner = try XCTUnwrap(sheet.presentedViewController as? QRScannerViewController)
        XCTAssertEqual(scanner.otherWays.map(\.title), [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount])
        scanner.cancelRead()
        try await wait { sheet.presentedViewController == nil }
        // Your servers over it, with the sheet's Close still under Back.
        added.secondary.tapped()
        try await wait { sheet.topViewController is ServersViewController && sheet.transitionCoordinator == nil }
        XCTAssertTrue(sheet.viewControllers.first === added)
        XCTAssertNil(sheet.topViewController?.navigationItem.leftBarButtonItem)
    }

    private static func view(_ identifier: String, in root: UIView) -> UIView? {
        if root.accessibilityIdentifier == identifier { return root }
        return root.subviews.lazy.compactMap { view(identifier, in: $0) }.first
    }

    /// A long list at a very large text size on whatever phone this is:
    /// every name whole inside its row, every control a finger's size, and the list's end over the pinned button.
    func testLongNamesAndLargeTextWrapInsideTheirCardsAndScrollClearOfTheButton() async throws {
        let api = DirectoryAPI()
        await api.answer("river", .long)
        let (_, navigation, window) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { groups.sections.first?.rows.count == 2 && groups.sections.last?.rows.count == 5 }
        for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            window.traitOverrides.preferredContentSizeCategory = size
            try await Task.sleep(for: .milliseconds(200))
            window.layoutIfNeeded()
            for section in groups.sections {
                for control in ["cloud-group-create", "cloud-group-actions"] {
                    let control = try XCTUnwrap(Self.view(control, in: section))
                    XCTAssertGreaterThanOrEqual(min(control.bounds.width, control.bounds.height), 44, size.rawValue)
                    XCTAssertTrue(section.bounds.contains(control.frame))
                }
                for row in section.rows.values {
                    XCTAssertGreaterThanOrEqual(row.bounds.height, 76)
                    XCTAssertEqual(row.bounds.width, section.bounds.width)
                    for label in [row.title, row.subtitle] {
                        XCTAssertTrue(row.bounds.contains(label.frame), "\(label.string) at \(size.rawValue)")
                        XCTAssertEqual(label.numberOfLines, 0, "never cut short")
                        XCTAssertLessThanOrEqual(label.sizeThatFits(CGSize(width: label.bounds.width, height: .greatestFiniteMagnitude)).height, label.bounds.height + 1)
                    }
                    XCTAssertLessThanOrEqual(row.title.frame.maxX, row.chevron.frame.minX)
                }
            }
            XCTAssertEqual(groups.sections[1].frame.minY - groups.sections[0].frame.maxY, 20, accuracy: 0.5)
            let scroll = try XCTUnwrap(groups.view.subviews.compactMap { $0 as? UIScrollView }.first)
            let end = scroll.contentSize.height - scroll.bounds.height
            XCTAssertGreaterThan(end, 0, "taller than the phone's room")
            scroll.contentOffset.y = end
            window.layoutIfNeeded()
            let last = try XCTUnwrap(groups.sections.last)
            XCTAssertLessThanOrEqual(last.convert(last.bounds, to: window).maxY, groups.create.convert(groups.create.bounds, to: window).minY)
            scroll.contentOffset.y = 0
        }
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set: the simulator's own
    /// picture, which draws glass truly. The test leaves `<path>.ready` and
    /// waits for whoever watches for it to take the picture
    /// (`xcrun simctl io <udid> screenshot <path>`) and remove it.
    func testShots() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let dir = environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        let device = environment["HAPPY_SHOTS_NAME"] ?? "ios"
        enum Place { case slides, connect, emoji, signIn, servers, chat }
        /// maya and river; nil: that account isn't here.
        typealias Shot = (name: String, place: Place, maya: DirectoryAPI.Reply?, river: DirectoryAPI.Reply?)
        let shots: [Shot] = [
            ("01-slides", .slides, nil, nil), ("02-connect-signed-out", .connect, nil, nil), ("03-connect-signed-in", .connect, .normal, nil),
            ("04-emoji", .emoji, nil, nil), ("05-sign-in", .signIn, nil, nil), ("06-servers", .servers, .normal, nil),
            ("07-servers-two-accounts", .servers, .normal, .normal), ("08-servers-empty", .servers, .empty, nil), ("09-create-chat", .chat, .empty, nil),
            ("10-servers-unfinished", .servers, .unfinished, nil), ("11-failed-account", .servers, .offline, .normal),
            ("12-ended-session", .servers, .normal, .expired), ("13-long-list", .servers, .normal, .long),
        ]
        for (look, style, size) in [("light", .light, .large), ("dark", .dark, .large), ("large-text", .light, .accessibilityExtraLarge)] as [(String, UIUserInterfaceStyle, UIContentSizeCategory)] {
            for shot in shots {
                let api = DirectoryAPI()
                if let maya = shot.maya { await api.answer("maya", maya) }
                if let river = shot.river { await api.answer("river", river) }
                let (context, navigation, window) = try await launch(api, saved: [shot.maya.map { _ in "maya" }, shot.river.map { _ in "river" }].compactMap { $0 })
                window.overrideUserInterfaceStyle = style
                window.traitOverrides.preferredContentSizeCategory = size
                if let servers = navigation.topViewController as? ServersViewController {
                    try await wait { servers.sections.allSatisfy { $0.isKnown && $0.status.accessibilityIdentifier != "cloud-group-loading" } }
                    if shot.place == .connect { navigation.popViewController(animated: false) }
                } else if shot.place != .slides {
                    navigation.pushViewController(ConnectViewController(context: context), animated: false)
                }
                if shot.place == .signIn { navigation.pushViewController(CloudWelcomeViewController(context: context), animated: false) }
                if shot.place == .emoji {
                    context.account.agentConnections.tokens = OAuthTokenClient(http: api)
                    let code = "https://link.happy.page/#1/phone?" + String(repeating: "A", count: 43)
                    await HappyScan.open(code, intent: .addAccount, context: context, on: try XCTUnwrap(navigation.topViewController), start: .scan)
                    try await wait { (window.rootViewController?.presentedViewController as? CloudNavigationController)?.topViewController.map { ($0 as? PhonePairingViewController)?.stage != .claiming } ?? false }
                    window.rootViewController?.presentedViewController?.overrideUserInterfaceStyle = style
                }
                if shot.place == .chat {
                    let driver = CloudScreens.driver(for: context)
                    (driver.chats, driver.chatPending) = (OnboardingChatFake(scene: .options), .memory())
                    (navigation.topViewController as? ServersViewController)?.create.tapped()
                    try await wait { (navigation.topViewController as? CloudOnboardingChatViewController)?.server != nil }
                    try await Task.sleep(for: .seconds(3))
                }
                try await Task.sleep(for: .seconds(2))
                let ready = "\(dir)/\(shot.name)-\(look)-\(device).png.ready"
                XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
                let deadline = ContinuousClock.now + .seconds(30)
                while FileManager.default.fileExists(atPath: ready), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(100)) }
                XCTAssertFalse(FileManager.default.fileExists(atPath: ready), "the picture of \(shot.name) was taken")
                window.isHidden = true
            }
        }
    }

    /// One account with servers beside one without: Your servers, the empty
    /// one saying so in its card, and Create asks which.
    func testAnEmptyAccountBesideOneWithServersSaysSoInItsCard() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api)
        let connect = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        try await wait { connect.sections.first?.home != nil && connect.sections.last?.rows.count == 2 }
        XCTAssertFalse(connect.isEmpty)
        let empty = try XCTUnwrap(connect.sections.first)
        XCTAssertFalse(empty.isHidden)
        XCTAssertFalse(empty.status.isEnabled)
        XCTAssertEqual(empty.status.accessibilityIdentifier, "cloud-group-empty")
        XCTAssertNotNil(connect.sections.last?.rows["shared"])
        XCTAssertEqual(connect.create.menu?().children.map(\.title), ["@maya", "@river"])
    }

    func testLegacyComputerCardOnlyContinuesOnThisPhone() throws {
        var card = SetupStepCard(item: "0", step: "computer")
        card.custom = StepCopy(title: "Old title", body: "Old prompt", primaryLabel: "Old action")
        let view = SetupStepCardView()
        view.apply(card)
        var actions: [SetupStepAction] = []
        view.onAction = { actions.append($1) }
        let words = Strings.SetupSteps.words(card)
        XCTAssertEqual(words.primary, "Continue here")
        XCTAssertNil(words.secondary)
        func button(in root: UIView) -> RoundButton? {
            if root.accessibilityIdentifier == "setup-step-primary" { return root as? RoundButton }
            return root.subviews.compactMap { button(in: $0) }.first
        }
        try XCTUnwrap(button(in: view)).tapped()
        XCTAssertEqual(actions, [.skip])
    }
}
#endif
