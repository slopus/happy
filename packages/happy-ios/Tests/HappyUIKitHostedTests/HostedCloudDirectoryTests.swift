#if canImport(UIKit)
import Foundation
import HappyWire
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// All credentials, server names and account identities here are fixtures.
/// Nothing in these tests connects to a live service.
private actor DirectoryAPI: HTTPTransport {
    enum Reply { case normal, offline, differentMember, empty, waitlisted, paused, expired }
    private var replies: [String: Reply] = [:]
    private var paused: CheckedContinuation<Void, Never>?
    private(set) var renewed = Set<String>()
    private(set) var reads: [String] = []
    private(set) var taps: [String] = []
    private(set) var unexpected: [String] = []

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
            json = #"{"account":{"id":"\#(id)","username":"\#(id)","name":"Same"}}"#
        case "/v1/servers":
            reads.append(id)
            let mode = replies[id] ?? .normal
            if mode == .paused { await withCheckedContinuation { paused = $0 } }
            if mode == .offline { return HTTPResponse(status: 503, body: Data()) }
            if mode == .expired { return HTTPResponse(status: 401, body: Data()) }
            let owner = mode == .differentMember ? "someone-else" : id
            let servers = mode == .empty || mode == .waitlisted ? "[]" :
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
        default: unexpected.append(request.url.path); throw URLError(.unsupportedURL)
        }
        return HTTPResponse(status: 200, body: Data(json.utf8))
    }
}

@MainActor
final class HostedCloudDirectoryTests: XCTestCase {
    private func session(_ id: String, _ api: DirectoryAPI) -> CloudAccount {
        var grant = CloudAccount.session
        grant.refreshToken = "r-" + id
        return CloudAccount(access: OAuthAccess(token: id, expiresAt: .distantFuture), grant: grant, http: api, now: Date.init)
    }

    private func launch(_ api: DirectoryAPI, saved: [String] = ["maya", "river"], variant: WelcomeVariant = .accountFirstThenComputer) async throws -> (AppContext, UINavigationController, UIWindow) {
        CloudScreens.account = nil
        let keychain = NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString)
        let original = CloudDirectory(backend: keychain, http: api)
        original.setForeground(false)
        for id in saved { try await original.keep(session(id, api)) }
        let directory = CloudDirectory(backend: keychain, http: api)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: directory,
                                        rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: api)
        await account.restore()
        let context = AppContext(account: account, variant: .production, version: "test")
        context.welcomeVariant = variant
        let navigation = UINavigationController(rootViewController: WelcomeEntry.first(context: context))
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.layoutIfNeeded()
        addTeardownBlock { @MainActor in
            CloudScreens.driver(for: context).offScreen()
            CloudScreens.account = nil
            window.isHidden = true
            previous?.makeKey()
            await api.resume()
            for entry in directory.entries { try? await account.signOutCloud(entry) }
        }
        return (context, navigation, window)
    }

    private func wait(_ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(6)
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        throw URLError(.timedOut)
    }

    func testRestoredSplashAndAddShowBothMembersAndExchangeTheirOwnGrants() async throws {
        let api = DirectoryAPI()
        let (context, navigation, window) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        let directory = try XCTUnwrap(context.account.cloudDirectory)
        try await wait { groups.sections.count == 2 && groups.sections.allSatisfy { $0.rows.count == 2 } }
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@maya", "@river"])
        let renewed = await api.renewed
        XCTAssertEqual(renewed, ["maya", "river"])
        XCTAssertNil(CloudScreens.account, "reading the sections must not select a session")
        XCTAssertTrue(CloudScreens.first(context: context) is CloudGroupsViewController)
        XCTAssertTrue(groups.sections[0].rows["shared"] !== groups.sections[1].rows["shared"])
        XCTAssertNotNil(groups.sections[1].rows["personal"])
        context.welcomeVariant = nil
        XCTAssertTrue(WelcomeEntry.first(context: context) is CloudGroupsViewController)
        for variant in WelcomeVariant.allCases {
            context.welcomeVariant = variant
            XCTAssertTrue(WelcomeEntry.first(context: context) is CloudGroupsViewController)
        }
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
        AccountAdding.connect(context: context, from: groups)
        try await wait { groups.presentedViewController?.transitionCoordinator == nil && groups.presentedViewController != nil }
        let sheet = try XCTUnwrap(groups.presentedViewController as? UINavigationController)
        let added = try XCTUnwrap(sheet.topViewController as? CloudGroupsViewController)
        try await wait { added.sections.count == 2 && added.sections.allSatisfy { $0.rows.count == 2 } }
        let close = try XCTUnwrap(added.navigationItem.leftBarButtonItem?.primaryAction)
        close.performWithSender(added, target: nil)
        try await wait { groups.presentedViewController == nil }
        try await context.account.signOutCloud(directory.entries[0])
        XCTAssertEqual(groups.sections.map(\.entry.label), ["@river"])
        XCTAssertEqual(groups.sections.first?.rows.count, 2)
    }

    func testOneSlowOrInvalidAccountCannotBlockTheOtherOrReappearAfterSignOut() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .paused)
        let (context, navigation, _) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { groups.sections.last?.rows.count == 2 }
        XCTAssertEqual(groups.sections.first?.status.accessibilityIdentifier, "cloud-group-loading")
        let directory = try XCTUnwrap(context.account.cloudDirectory)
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

    private func signInAfterTheIntro(_ navigation: UINavigationController) async throws -> CloudWelcomeViewController {
        try XCTUnwrap(navigation.topViewController as? StartViewController).goOn()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        return try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
    }

    func testSignInAfterTheIntroOpensTheServersThereAreAndAddAccountReturnsToThem() async throws {
        let api = DirectoryAPI()
        let (_, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheIntro(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is CloudGroupsViewController && navigation.transitionCoordinator == nil }
        let group = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { group.sections.first?.rows.count == 2 }
        group.signIn()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let add = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertFalse(add.beforeComputer)
        await add.signIn(with: .github) { self.session("river", api) }
        try await wait { navigation.topViewController === group && group.sections.count == 2 && navigation.transitionCoordinator == nil }
    }

    /// A new account goes on to its computer. A list that can't be read
    /// opens with its own retry instead.
    func testSignInAfterTheIntroWithoutServersOpensTheComputer() async throws {
        for reply in [DirectoryAPI.Reply.empty, .waitlisted, .offline] {
            let api = DirectoryAPI()
            await api.answer("maya", reply)
            let (context, navigation, _) = try await launch(api, saved: [])
            let welcome = try await signInAfterTheIntro(navigation)
            await welcome.signIn(with: .github) { self.session("maya", api) }
            if reply == .offline {
                try await wait { navigation.topViewController is CloudGroupsViewController && navigation.transitionCoordinator == nil }
                continue
            }
            try await wait { navigation.topViewController is InstallDesktopViewController && navigation.transitionCoordinator == nil }
            XCTAssertEqual(navigation.viewControllers.count, 2)
            XCTAssertTrue(navigation.viewControllers.first is StartViewController)
            XCTAssertEqual(context.account.cloudDirectory?.entries.count, 1)
            let unexpected = await api.unexpected
            XCTAssertTrue(unexpected.isEmpty, "signing in made something: \(unexpected)")
        }
    }

    /// `login-first`'s welcome signs in itself, and leaves the intro under
    /// the computer or the servers.
    func testLoginFirstLeadsToTheComputerOrTheServers() async throws {
        for empty in [true, false] {
            let api = DirectoryAPI()
            if empty { await api.answer("maya", .empty) }
            let (context, navigation, _) = try await launch(api, saved: [], variant: .loginFirst)
            let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
            XCTAssertTrue(welcome.isFirst)
            await welcome.signIn(with: .github) { self.session("maya", api) }
            try await wait { navigation.transitionCoordinator == nil && (empty ? navigation.topViewController is InstallDesktopViewController : navigation.topViewController is CloudGroupsViewController) }
            XCTAssertEqual(navigation.viewControllers.count, 2)
            XCTAssertEqual((navigation.viewControllers.first as? StartViewController)?.role, .intro)
            XCTAssertTrue(WelcomeEntry.afterIntro(context: context) is InstallDesktopViewController, "signed in already")
        }
    }

    /// Can't access a computer? sets up here even for an account without
    /// servers, signed in or not: past the list, which offers the computer alone.
    func testCantAccessAComputerSetsUpOnThePhone() async throws {
        for saved in [true, false] {
            let api = DirectoryAPI()
            await api.answer("maya", .empty)
            let (context, navigation, _) = try await launch(api, saved: saved ? ["maya"] : [])
            let first = CloudScreens.setUpHere(context: context)
            navigation.pushViewController(first, animated: false)
            if !saved {
                let signIn = try XCTUnwrap(first as? CloudWelcomeViewController)
                XCTAssertTrue(signIn.setsUpHere)
                XCTAssertEqual(signIn.gallery.slides.count, 1, "a second set of slides")
                try await wait { signIn.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
                await signIn.signIn(with: .github) { self.session("maya", api) }
            }
            try await wait { navigation.topViewController is CloudOnboardingChatViewController && navigation.transitionCoordinator == nil }
        }
    }

    func testEmptyAccountsOfferOnlyTheDesktopScannerOnSplashAndAdd() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        await api.answer("river", .waitlisted)
        let (context, navigation, window) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        func check(_ list: CloudGroupsViewController) async throws {
            try await wait { list.sections.count == 2 && list.sections.allSatisfy { $0.status.accessibilityIdentifier == "cloud-group-empty" } }
            XCTAssertTrue(list.navigationItem.rightBarButtonItems?.isEmpty ?? true)
            XCTAssertTrue(list.sections.allSatisfy { !$0.status.isEnabled && $0.rows.isEmpty })
            XCTAssertFalse(list.primary.isHidden)
            XCTAssertEqual(list.primary.title, Strings.Onboarding.scanButton)
            XCTAssertEqual(list.bodyLabel.string, Strings.CloudDirectory.scanDesktop)
        }
        try await check(groups)
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(300))
        let attachment = XCTAttachment(image: UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        })
        attachment.name = "Scan desktop"
        attachment.lifetime = .keepAlways
        add(attachment)
        let unexpected = await api.unexpected
        XCTAssertTrue(unexpected.isEmpty)
        XCTAssertNil(CloudScreens.account)
        AccountAdding.connect(context: context, from: groups)
        try await wait { groups.presentedViewController != nil && groups.presentedViewController?.transitionCoordinator == nil }
        let sheet = try XCTUnwrap(groups.presentedViewController as? UINavigationController)
        let added = try XCTUnwrap(sheet.topViewController as? CloudGroupsViewController)
        try await check(added)
        added.primary.tapped()
        try await wait { added.presentedViewController is QRScannerViewController && added.presentedViewController?.transitionCoordinator == nil }
        let scanner = try XCTUnwrap(added.presentedViewController as? QRScannerViewController)
        XCTAssertTrue(scanner.otherWays.isEmpty)
        scanner.cancelRead()
        try await wait { added.presentedViewController == nil }
        let code = PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 3, count: 32))
        let result = await HappyScan.open(code, intent: .connect, context: context, on: added, start: .scan)
        XCTAssertEqual(result, .signingIn)
        try await wait { (added.presentedViewController as? UINavigationController)?.topViewController is PhonePairingViewController }
    }

    func testMixedGroupsDoNotOfferSetupForTheEmptyMember() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api)
        let group = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { group.sections.first?.home != nil && group.sections.last?.rows.count == 2 }
        let empty = try XCTUnwrap(group.sections.first)
        XCTAssertFalse(empty.status.isEnabled)
        XCTAssertTrue(empty.subviews.filter { $0.accessibilityIdentifier == "cloud-group-create" }.allSatisfy(\.isHidden))
        XCTAssertTrue(group.navigationItem.rightBarButtonItems?.isEmpty == false)
        XCTAssertNotNil(group.sections.last?.rows["shared"])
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
