#if canImport(UIKit)
import Foundation
import HappyWire
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// All credentials, server names and account identities here are fixtures.
/// Nothing in these tests connects to a live service.
private struct Unreachable: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response { throw URLError(.cannotConnectToHost) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

actor DirectoryAPI: HTTPTransport {
    enum Reply { case normal, offline, differentMember, empty, emptyNoChat, waitlisted, paused, pausedEmpty, expired, long, unfinished }
    private var replies: [String: Reply] = [:]
    private var paused: [CheckedContinuation<Void, Never>] = []
    /// How long a list takes to answer.
    private var delay: Duration = .zero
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
    func take(_ delay: Duration) { self.delay = delay }
    func resume() { paused.forEach { $0.resume() }; paused = [] }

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
            if mode == .paused || mode == .pausedEmpty { await withCheckedContinuation { paused.append($0) } }
            if delay > .zero { try await Task.sleep(for: delay) }
            if mode == .offline { return HTTPResponse(status: 503, body: Data()) }
            if mode == .expired { return HTTPResponse(status: 401, body: Data()) }
            let owner = mode == .differentMember ? "someone-else" : id
            let servers = [.empty, .emptyNoChat, .waitlisted, .pausedEmpty].contains(mode) ? "[]" : mode == .long ? Self.long : mode == .unfinished ?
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
        // Email's sign-in is always maya's.
        case "/v2/auth/email/start": return HTTPResponse(status: 202, body: Data("{}".utf8))
        case "/v2/auth/email/verify": json = #"{"id_token":"e30.eyJhdWQiOiJoYXBweSIsInN1YiI6Im1heWEifQ.c2ln","expires_in":300}"#
        case "/v1/session": json = #"{"access_token":"\#(bearer("maya"))","refresh_token":"r-maya","expires_in":3600}"#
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

/// Tests that launch the app's own coordinator over saved accounts whose
/// lists `DirectoryAPI` answers.
@MainActor
class DirectoryTestCase: XCTestCase {
    private(set) var coordinator: AppCoordinator?

    func session(_ id: String, _ api: DirectoryAPI) -> CloudAccount {
        var grant = CloudAccount.session
        grant.refreshToken = "r-" + id
        return CloudAccount(access: OAuthAccess(token: id, expiresAt: .distantFuture), grant: grant, http: api, now: Date.init)
    }

    /// The app's own launch with these accounts saved: its stack's first
    /// screen is whatever the coordinator made it. `variant`: the first
    /// screen kept on this phone. `starting`: the window before anything is in it.
    func launch(_ api: DirectoryAPI, saved: [String] = ["maya", "river"], variant: WelcomeVariant? = nil, isNewInstall: Bool = false, build: AppVariant = .production,
                starting: (UIWindow, UINavigationController) async throws -> Void = { _, _ in }) async throws -> (AppContext, UINavigationController, UIWindow) {
        UserDefaults.standard.set(variant?.rawValue, forKey: WelcomeAssignment.key)
        addTeardownBlock { UserDefaults.standard.removeObject(forKey: "HappyMobileOnboarding") }
        CloudScreens.account = nil
        let keychain = NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString)
        let original = CloudDirectory(backend: keychain, http: api)
        original.setForeground(false)
        for id in saved { try await original.keep(session(id, api)) }
        let directory = CloudDirectory(backend: keychain, http: api)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: directory,
                                        agentTransport: { _ in Unreachable() }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: api)
        account.agentConnections.tokens = OAuthTokenClient(http: api)
        await account.agentConnections.setForeground(false)
        await account.restore()
        let context = AppContext(account: account, variant: build, version: "test", isNewInstall: isNewInstall)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        self.coordinator = coordinator
        coordinator.start()
        let navigation = try XCTUnwrap(window.rootViewController as? ShellViewController).phone
        try await starting(window, navigation)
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

    /// A server of its own, joined through no account here, open: its home.
    func openServer(_ context: AppContext, _ navigation: UINavigationController) async throws -> (id: String, home: AgentHomeViewController) {
        let origin = try AgentOrigin(HappyCloud.server(named: "opened"))
        let method = HappyCloud.method(server: origin.value)
        let grant = OAuthGrant(refreshToken: "opened", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin.value + "/")
        let id = try await context.account.addServer(.init(origin: origin, record: ServerSignInRecord(method: method, grant: grant, userId: "u1"),
                                                           access: OAuthAccess(token: "opened", expiresAt: .distantFuture))).id
        addTeardownBlock { @MainActor in
            Session.forget(id)
            try? await context.account.agentConnections.remove(id)
        }
        try await wait { navigation.viewControllers.first is AgentHomeViewController && navigation.viewControllers.count == 1 && navigation.transitionCoordinator == nil }
        // The dissolve is over too.
        try await Task.sleep(for: .milliseconds(500))
        return (id, try XCTUnwrap(navigation.topViewController as? AgentHomeViewController))
    }

    func wait(timeout: Duration = .seconds(6), file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never came", file: file, line: line)
        throw URLError(.timedOut)
    }
}

/// Open Happy on your computer (`ConnectViewController`) and Your servers
/// (`ServersViewController`) over the saved accounts and their lists: each
/// launch, and the way from one screen to the next.
@MainActor
final class HostedCloudDirectoryTests: DirectoryTestCase {
    /// Signed out, a launch is the first screen; signed in with no server
    /// open, Your servers or the computer, alone and as the list says.
    func testALaunchIsWhereTheAccountsBelong() async throws {
        let api = DirectoryAPI()
        let (_, first, slides) = try await launch(api, saved: [])
        XCTAssertTrue(first.viewControllers.count == 1 && first.topViewController is StartViewController)
        slides.isHidden = true
        for reply in [DirectoryAPI.Reply.empty, .waitlisted, .normal, .unfinished, .offline] {
            await api.answer("maya", reply)
            let (_, navigation, window) = try await launch(api, saved: ["maya"])
            XCTAssertEqual(navigation.viewControllers.count, 1, "nothing to go Back to")
            if reply == .empty || reply == .waitlisted {
                let computer = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
                XCTAssertEqual([computer.primary.title, computer.secondary.title], [Strings.Onboarding.scanButton, Strings.CloudConnect.continueOnMobile])
                XCTAssertEqual((computer.accountItems().first as? UIMenu)?.title, "@maya")
            } else {
                let servers = try XCTUnwrap(navigation.topViewController as? ServersViewController)
                XCTAssertEqual(servers.sections.first?.rows.count, reply == .offline ? 0 : 2, "filled in as it comes")
                XCTAssertEqual(servers.sections.first?.status.accessibilityIdentifier, reply == .offline ? "cloud-group-retry" : "cloud-group-empty")
            }
            let unexpected = await api.unexpected
            XCTAssertTrue(unexpected.isEmpty, "a launch made something: \(unexpected)")
            window.isHidden = true
        }
    }

    /// Signing out on the computer's ⋯: the first screen, the variant's own.
    func testSigningOutOnTheComputerIsTheFirstScreen() async throws {
        for variant in [nil, WelcomeVariant.computerFirst, .loginFirst] {
            let api = DirectoryAPI()
            await api.answer("maya", .empty)
            let (context, navigation, window) = try await launch(api, saved: ["maya"], variant: variant)
            XCTAssertTrue(navigation.topViewController is ConnectViewController)
            try await context.account.signOutCloud(XCTUnwrap(context.account.cloudDirectory?.entries.first))
            try await wait { !(navigation.topViewController is ConnectViewController) && navigation.transitionCoordinator == nil }
            XCTAssertEqual(navigation.viewControllers.count, 1)
            if variant == .loginFirst { XCTAssertEqual((navigation.topViewController as? CloudWelcomeViewController)?.isFirst, true) }
            else { XCTAssertTrue(navigation.topViewController is StartViewController) }
            window.isHidden = true
        }
    }

    /// Out of two accounts, the one with servers signs out: the other has
    /// none, so the computer takes its place, by that tap.
    func testSigningOutOfTheAccountWithServersIsTheComputer() async throws {
        let api = DirectoryAPI()
        await api.answer("river", .empty)
        let (context, navigation, _) = try await launch(api)
        XCTAssertTrue(navigation.topViewController is ServersViewController)
        try await context.account.signOutCloud(XCTUnwrap(context.account.cloudDirectory?.entries.first))
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers.count, 1)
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
        // Signed out of one, the other stays; of the last, the first screen.
        try await context.account.signOutCloud(directory.entries[0])
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@river"])
        XCTAssertEqual(groups.sections.first?.rows.count, 2)
        XCTAssertTrue(navigation.topViewController === groups)
        try await context.account.signOutCloud(directory.entries[0])
        try await wait { navigation.topViewController is StartViewController && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers.count, 1, "nothing of the account's is left")
        _ = try await signInAfterTheSlides(navigation)
    }

    /// The last account signed out in Add's sheet: what Add shows signed
    /// out in its place, with the sheet's Close.
    func testSigningOutInASheetKeepsItsClose() async throws {
        let api = DirectoryAPI()
        let (context, navigation, window) = try await launch(api, saved: ["maya"])
        AccountAdding.servers(context: context, from: try XCTUnwrap(navigation.topViewController))
        try await wait { (window.rootViewController?.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
        let sheet = try XCTUnwrap(window.rootViewController?.presentedViewController as? CloudNavigationController)
        XCTAssertTrue(sheet.topViewController is ServersViewController)
        try await context.account.signOutCloud(XCTUnwrap(context.account.cloudDirectory?.entries.first))
        try await wait { sheet.topViewController is ConnectViewController && sheet.transitionCoordinator == nil }
        XCTAssertEqual((sheet.topViewController as? ConnectViewController)?.isSignedIn, false)
        XCTAssertEqual(sheet.viewControllers.count, 1)
        XCTAssertEqual(sheet.topViewController?.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
    }

    func testOneSlowOrInvalidAccountCannotBlockTheOtherOrReappearAfterSignOut() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .paused)
        let still = Landing.still
        Landing.still = .milliseconds(300)
        defer { Landing.still = still }
        let (context, navigation, _) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        XCTAssertEqual(groups.sections.last?.rows.count, 2)
        XCTAssertEqual(groups.sections.first?.status.accessibilityIdentifier, "cloud-group-retry", "not answered in time")
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        XCTAssertFalse(groups.isEmpty, "unanswered is never no servers")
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

    fileprivate func signInAfterTheSlides(_ navigation: UINavigationController) async throws -> CloudWelcomeViewController {
        try XCTUnwrap(navigation.topViewController as? StartViewController).goOn()
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        let connect = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.signInTitle)
        connect.secondary.tapped()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
    }

    /// One more account, signed in from Your servers: back there, the same
    /// screen, with it.
    func testSignInToAnotherAccountComesBackToYourServers() async throws {
        let api = DirectoryAPI()
        let (_, navigation, _) = try await launch(api, saved: ["maya"])
        let connect = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        XCTAssertEqual(connect.sections.first?.rows.count, 2)
        connect.signIn()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let add = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        await add.signIn(with: .github) { self.session("river", api) }
        try await wait { navigation.topViewController === connect && connect.sections.count == 2 && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers, [connect])
        XCTAssertTrue(connect.sections.allSatisfy { $0.rows.count == 2 })
    }

    /// Your servers with nothing in it: the sign-in's list couldn't be read,
    /// and the answer that came later was empty.
    private func emptyServers(_ api: DirectoryAPI) async throws -> (AppContext, UINavigationController, ServersViewController) {
        await api.answer("maya", .offline)
        let (context, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheSlides(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
        let group = try XCTUnwrap(navigation.topViewController as? ServersViewController)
        XCTAssertEqual(navigation.viewControllers, [group], "no Back to the sign-in")
        await api.answer("maya", .empty)
        group.sections.first?.status.sendActions(for: .touchUpInside)
        try await wait { group.isEmpty }
        XCTAssertTrue(navigation.topViewController === group, "a late answer never changes the screen")
        return (context, navigation, group)
    }

    func testDesktopCreatesServersWhilePhoneIsAway() async throws {
        let api = DirectoryAPI()
        let (context, navigation, group) = try await emptyServers(api)
        let buttons = [group.primary.frame, group.secondary.frame]
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        await api.answer("maya", .normal)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { !group.isEmpty && group.sections.first?.rows.count == 2 }
        XCTAssertEqual(navigation.viewControllers, [group], "in place")
        XCTAssertEqual([group.primary.frame, group.secondary.frame], buttons, "a button jumped")
        XCTAssertNil(context.account.agentConnections.activeID)
        let taps = await api.taps
        XCTAssertTrue(taps.isEmpty, "discovery must not join a server")
        try XCTUnwrap(group.sections.first?.rows["shared"]).tapped()
        try await wait { await api.taps == ["maya"] }
    }

    func testDesktopCreatesServersWhileYourServersIsEmpty() async throws {
        let api = DirectoryAPI()
        let (_, navigation, group) = try await emptyServers(api)
        // A single missed refresh must not stop checking for the new server.
        await api.answer("maya", .offline)
        let reads = await api.reads.count
        try await wait(timeout: .seconds(10)) { await api.reads.count > reads }
        XCTAssertTrue(group.isEmpty, "a missed check is not a failed list")
        await api.answer("maya", .normal)
        try await wait(timeout: .seconds(10)) { group.sections.first?.rows.count == 2 }
        XCTAssertTrue(navigation.topViewController === group)
    }

    /// On the computer's screen nothing moves by itself: a server Happy
    /// Desktop makes is found by Continue on mobile, which makes no other.
    func testTheComputersScreenStaysUntilATap() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: ["maya"])
        let computer = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        await api.answer("maya", .normal)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(navigation.viewControllers, [computer])
        computer.secondary.tapped()
        try await wait { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.viewControllers.count, 1)
        XCTAssertEqual((navigation.topViewController as? ServersViewController)?.sections.first?.rows.count, 2)
        let unexpected = await api.unexpected
        XCTAssertTrue(unexpected.isEmpty, "made something: \(unexpected)")
    }

    func testALateReplyDoesNotUndoATap() async throws {
        let api = DirectoryAPI()
        let (_, navigation, group) = try await emptyServers(api)
        await api.answer("maya", .paused)
        let reads = await api.reads.count
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { await api.reads.count > reads }
        group.primary.tapped()
        try await wait { navigation.topViewController is ConnectViewController && navigation.transitionCoordinator == nil }
        await api.answer("maya", .normal)
        await api.resume()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(navigation.topViewController is ConnectViewController)
        XCTAssertEqual(navigation.viewControllers.count, 2)
    }

    /// The waitlist's Set up Happy on my machine: Connect over it, with the
    /// computer's steps whatever servers the account has, Back to the
    /// waitlist. The account has its server, so Continue on mobile makes no
    /// other and goes back to the list it is in.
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
        XCTAssertEqual(connect.secondary.title, Strings.CloudConnect.continueOnMobile)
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

    /// Continue on mobile with no server yet: the onboarding chat where the
    /// account has it, the waitlist's handle form where servers start
    /// there, else the name form; Back is the computer again.
    func testContinueOnMobileOpensTheAccountsOwnWay() async throws {
        for reply in [DirectoryAPI.Reply.empty, .waitlisted, .emptyNoChat] {
            let api = DirectoryAPI()
            await api.answer("maya", reply)
            let (_, navigation, window) = try await launch(api, saved: ["maya"])
            let computer = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
            let unexpected = await api.unexpected
            XCTAssertEqual(unexpected, [], "nothing is made before the tap")
            computer.secondary.tapped()
            try await wait { navigation.topViewController !== computer }
            let form = try XCTUnwrap(navigation.topViewController)
            switch reply {
            case .empty: XCTAssertTrue(form is CloudOnboardingChatViewController, "\(form)")
            case .waitlisted: XCTAssertTrue(form is CloudWaitlistViewController, "\(form)")
            default: XCTAssertTrue(form is CloudCreateViewController, "\(form)")
            }
            // The chat's server can't be made here: the name form takes its place.
            try await wait { (reply != .empty || navigation.topViewController is CloudCreateViewController) && navigation.transitionCoordinator == nil }
            navigation.popViewController(animated: false)
            try await wait { navigation.topViewController === computer && navigation.transitionCoordinator == nil }
            // Popped with no transition, it may miss having left.
            try await wait { computer.secondary.isEnabled && !computer.secondary.isLoading }
            XCTAssertEqual(navigation.viewControllers, [computer])
            window.isHidden = true
        }
    }

    /// Several accounts, none with a server: Continue on mobile asks which,
    /// and ⋯ has each with its Sign out. The switcher's Add opens the same
    /// screen with Close, whose scanner has the other ways in.
    func testEmptyAccountsAreAskedWhichAndAddIsTheSameScreen() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        await api.answer("river", .waitlisted)
        let (context, navigation, window) = try await launch(api)
        let computer = try XCTUnwrap(navigation.topViewController as? ConnectViewController)
        XCTAssertEqual(computer.secondary.menu?().children.map(\.title), ["@maya", "@river"])
        XCTAssertEqual(computer.accountItems().map { ($0 as? UIMenu)?.title }, ["@maya", "@river"])
        let unexpected = await api.unexpected
        XCTAssertEqual(unexpected, [], "an empty directory asks only for its accounts and servers")
        XCTAssertNil(CloudScreens.account)
        AccountAdding.connect(context: context, from: computer)
        func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
        try await wait { presented().map { !$0.isBeingPresented } ?? false }
        let sheet = try XCTUnwrap(presented() as? UINavigationController)
        let added = try XCTUnwrap(sheet.topViewController as? ConnectViewController)
        XCTAssertTrue(added.isSignedIn)
        XCTAssertEqual(added.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
        added.primary.tapped()
        try await wait { (sheet.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
        let scanner = try XCTUnwrap(sheet.presentedViewController as? QRScannerViewController)
        XCTAssertEqual(scanner.otherWays.map(\.title), [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount])
        scanner.cancelRead()
        try await wait { sheet.presentedViewController == nil }
        // A server has appeared: Your servers in its place, with the sheet's Close.
        await api.answer("maya", .normal)
        try XCTUnwrap(added.secondary.menu?().children.first as? UIAction).performWithSender(nil, target: nil)
        try await wait { sheet.topViewController is ServersViewController && sheet.transitionCoordinator == nil }
        XCTAssertEqual(sheet.viewControllers.count, 1)
        XCTAssertEqual(sheet.topViewController?.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
    }

    private static func view(_ identifier: String, in root: UIView) -> UIView? {
        if root.accessibilityIdentifier == identifier { return root }
        return root.subviews.lazy.compactMap { view(identifier, in: $0) }.first
    }

    /// A long list at a very large text size on whatever phone this is:
    /// every name whole inside its row, every control a finger's size, and the list's end over the pinned buttons.
    func testLongNamesAndLargeTextWrapInsideTheirCardsAndScrollClearOfTheButtons() async throws {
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
                let control = try XCTUnwrap(Self.view("cloud-group-actions", in: section))
                XCTAssertGreaterThanOrEqual(min(control.bounds.width, control.bounds.height), 44, size.rawValue)
                XCTAssertTrue(section.bounds.contains(control.frame))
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
            XCTAssertLessThanOrEqual(last.convert(last.bounds, to: window).maxY, groups.primary.convert(groups.primary.bounds, to: window).minY)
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
        LegacyFonts.registerBundledFonts()
        let device = environment["HAPPY_SHOTS_NAME"] ?? "ios"
        enum Place { case root, connect, emoji, signIn, over, chat }
        /// maya and river; nil: that account isn't here.
        typealias Shot = (name: String, place: Place, variant: WelcomeVariant, maya: DirectoryAPI.Reply?, river: DirectoryAPI.Reply?)
        let shots: [Shot] = [
            ("01-a-first", .root, .computerFirst, nil, nil), ("02-a-computer-signed-out", .connect, .computerFirst, nil, nil),
            ("03-b-first", .root, .loginFirst, nil, nil), ("04-your-servers", .root, .computerFirst, .normal, nil),
            ("05-computer-signed-in", .root, .computerFirst, .empty, nil), ("06-computer-over-servers", .over, .computerFirst, .normal, nil),
            ("07-a-sign-in", .signIn, .computerFirst, nil, nil), ("08-emoji", .emoji, .computerFirst, nil, nil),
            ("09-servers-two-accounts", .root, .computerFirst, .normal, .normal), ("10-continue-chat", .chat, .computerFirst, .empty, nil),
            ("11-servers-unfinished", .root, .computerFirst, .unfinished, nil), ("12-servers-try-again", .root, .computerFirst, .offline, nil),
            ("13-long-list", .root, .computerFirst, .normal, .long),
        ]
        for (look, style, size) in [("light", .light, .large), ("dark", .dark, .large), ("large-text", .light, .accessibilityExtraLarge)] as [(String, UIUserInterfaceStyle, UIContentSizeCategory)] {
            for shot in shots {
                let api = DirectoryAPI()
                if let maya = shot.maya { await api.answer("maya", maya) }
                if let river = shot.river { await api.answer("river", river) }
                let (context, navigation, window) = try await launch(api, saved: [shot.maya.map { _ in "maya" }, shot.river.map { _ in "river" }].compactMap { $0 }, variant: shot.variant)
                window.overrideUserInterfaceStyle = style
                window.traitOverrides.preferredContentSizeCategory = size
                if [.connect, .emoji, .signIn].contains(shot.place) {
                    navigation.pushViewController(ConnectViewController(context: context), animated: false)
                }
                if shot.place == .over { (navigation.topViewController as? ServersViewController)?.primary.tapped() }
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
                    (navigation.topViewController as? ConnectViewController)?.secondary.tapped()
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
    /// one saying so in its card, and Create from this phone asks which.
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
        XCTAssertEqual(connect.secondary.menu?().children.map(\.title), ["@maya", "@river"])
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
