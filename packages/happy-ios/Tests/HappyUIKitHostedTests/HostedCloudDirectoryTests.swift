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
    enum Reply { case normal, offline, differentMember, empty, waitlisted, paused, expired, long }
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
            let servers = mode == .empty || mode == .waitlisted ? "[]" : mode == .long ? Self.long :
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

    func testDesktopCreatesServersWhilePhoneIsAway() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (context, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheIntro(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is InstallDesktopViewController && navigation.transitionCoordinator == nil }
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        await api.answer("maya", .normal)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { navigation.topViewController is CloudGroupsViewController && navigation.transitionCoordinator == nil }
        let group = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { group.sections.first?.rows.count == 2 }
        XCTAssertEqual(navigation.viewControllers.count, 2, "Back must not return to the waiting screen")
        XCTAssertTrue(navigation.viewControllers.first is StartViewController)
        XCTAssertNil(context.account.agentConnections.activeID)
        let taps = await api.taps
        XCTAssertTrue(taps.isEmpty, "discovery must not join a server")
        try XCTUnwrap(group.sections.first?.rows["shared"]).tapped()
        try await wait { await api.taps == ["maya"] }
    }

    func testDesktopCreatesServersWithLoginFirstStillOnScreen() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: [], variant: .loginFirst)
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is InstallDesktopViewController && navigation.transitionCoordinator == nil }
        await api.answer("maya", .normal)
        try await wait(timeout: .seconds(10)) { (navigation.topViewController as? CloudGroupsViewController)?.sections.first?.rows.count == 2 }
    }

    func testDesktopCreatesServersWhileRestoredDirectoryIsEmpty() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: ["maya"])
        let group = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { group.sections.first?.home?.servers.isEmpty == true }
        // A single missed refresh must not stop checking for the new server.
        await api.answer("maya", .offline)
        try await wait(timeout: .seconds(10)) { await api.reads.count >= 2 }
        await api.answer("maya", .normal)
        try await wait(timeout: .seconds(10)) { group.sections.first?.rows.count == 2 }
        XCTAssertTrue(navigation.topViewController === group)
    }

    func testLateDesktopReplyDoesNotUndoBack() async throws {
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        let (_, navigation, _) = try await launch(api, saved: [])
        let welcome = try await signInAfterTheIntro(navigation)
        await welcome.signIn(with: .github) { self.session("maya", api) }
        try await wait { navigation.topViewController is InstallDesktopViewController && navigation.transitionCoordinator == nil }
        await api.answer("maya", .paused)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await wait { await api.reads.count >= 2 }
        navigation.popViewController(animated: false)
        await api.resume()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(navigation.topViewController is StartViewController)
        XCTAssertEqual(navigation.viewControllers.count, 1)
    }

    func testDesktopDiscoveryLeavesAnExplicitPairingAlone() async throws {
        let api = DirectoryAPI()
        let (context, navigation, _) = try await launch(api, saved: ["maya"])
        let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { groups.sections.first?.rows.count == 2 }
        CloudScreens.account = groups.sections.first?.entry.session
        let pairing = InstallDesktopViewController(context: context, picked: true)
        navigation.pushViewController(pairing, animated: false)
        let reads = await api.reads
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await Task.sleep(for: .milliseconds(300))
        let after = await api.reads
        XCTAssertEqual(after, reads)
        XCTAssertTrue(navigation.topViewController === pairing)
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
        let context = AppContext(account: restored, variant: .production, version: "test")
        XCTAssertTrue(WelcomeEntry.first(context: context) is CloudGroupsViewController)
        XCTAssertEqual(restored.agentConnections.membership(for: id)?.serverID, "shared")
        try await restored.switchAccount(to: id)
        let chosen = await coldLaunch()
        XCTAssertEqual(chosen.agentConnections.activeID, id)
        try await chosen.signOutCloud(XCTUnwrap(chosen.cloudDirectory?.entries.first))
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
            // Each said once, over the accounts, each still there to manage.
            XCTAssertEqual(list.bodyLabel.string, Strings.CloudDirectory.noServers)
            XCTAssertTrue(list.sections.allSatisfy { $0.status.isHidden && $0.isHeadingOnly })
            let hint = try XCTUnwrap(Self.view("cloud-groups-hint", in: list.view) as? StyledLabel)
            XCTAssertFalse(hint.isHidden)
            XCTAssertEqual(hint.string, Strings.CloudDirectory.scanDesktop)
            for section in list.sections {
                XCTAssertEqual(Self.view("cloud-account-heading", in: section)?.accessibilityValue, Strings.CloudDirectory.noServers)
                XCTAssertEqual(Self.view("cloud-group-actions", in: section)?.isHidden, false)
            }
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
        XCTAssertEqual(unexpected, [], "an empty directory asks only for its accounts and servers")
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

    private static func view(_ identifier: String, in root: UIView) -> UIView? {
        if root.accessibilityIdentifier == identifier { return root }
        return root.subviews.lazy.compactMap { view(identifier, in: $0) }.first
    }

    /// A long list at a very large text size on whatever phone this is:
    /// every name whole inside its row, every control a finger's size, and the list's end over the pinned scanner.
    func testLongNamesAndLargeTextWrapInsideTheirCardsAndScrollClearOfTheScanner() async throws {
        let api = DirectoryAPI()
        await api.answer("river", .long)
        let (_, navigation, window) = try await launch(api)
        let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
        try await wait { groups.sections.first?.rows.count == 2 && groups.sections.last?.rows.count == 5 }
        for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            window.traitOverrides.preferredContentSizeCategory = size
            try await Task.sleep(for: .milliseconds(200))
            window.layoutIfNeeded()
            for section in groups.sections {
                for id in ["cloud-group-create", "cloud-group-actions"] {
                    let control = try XCTUnwrap(Self.view(id, in: section))
                    XCTAssertGreaterThanOrEqual(min(control.bounds.width, control.bounds.height), 44, "\(id) at \(size.rawValue)")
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
            let end = groups.scroll.contentSize.height - groups.scroll.bounds.height
            XCTAssertGreaterThan(end, 0, "taller than the phone's room")
            groups.scroll.contentOffset.y = end
            window.layoutIfNeeded()
            let last = try XCTUnwrap(groups.sections.last)
            XCTAssertLessThanOrEqual(last.convert(last.bounds, to: window).maxY, groups.primary.convert(groups.primary.bounds, to: window).minY)
            groups.scroll.contentOffset.y = 0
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
        typealias Shot = (name: String, maya: DirectoryAPI.Reply, river: DirectoryAPI.Reply, style: UIUserInterfaceStyle, size: UIContentSizeCategory, end: Bool)
        let shots: [Shot] = [
            ("grouped", .normal, .normal, .light, .large, false), ("grouped-dark", .normal, .normal, .dark, .large, false),
            ("empty", .empty, .waitlisted, .light, .large, false), ("empty-dark", .empty, .waitlisted, .dark, .large, false),
            ("long", .normal, .long, .light, .large, false), ("long-end", .normal, .long, .light, .large, true),
            ("mixed", .empty, .offline, .light, .large, false), ("mixed-dark", .offline, .normal, .dark, .large, false),
            ("loading", .paused, .normal, .light, .large, false), ("expired", .expired, .normal, .light, .large, false),
            ("large-text", .normal, .long, .light, .accessibilityExtraLarge, false),
            ("empty-large-text", .empty, .waitlisted, .light, .accessibilityExtraLarge, false),
        ]
        for shot in shots {
            let api = DirectoryAPI()
            await api.answer("maya", shot.maya)
            await api.answer("river", shot.river)
            let (_, navigation, window) = try await launch(api)
            window.overrideUserInterfaceStyle = shot.style
            window.traitOverrides.preferredContentSizeCategory = shot.size
            let groups = try XCTUnwrap(navigation.topViewController as? CloudGroupsViewController)
            try await wait { groups.sections.count == 2 && (shot.maya == .paused || groups.sections.allSatisfy { $0.status.accessibilityIdentifier != "cloud-group-loading" }) }
            try await Task.sleep(for: .seconds(1.5))
            window.layoutIfNeeded()
            if shot.end { groups.scroll.contentOffset.y = max(0, groups.scroll.contentSize.height - groups.scroll.bounds.height) }
            try await Task.sleep(for: .milliseconds(500))
            let ready = "\(dir)/\(shot.name)-\(device).png.ready"
            XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
            let deadline = ContinuousClock.now + .seconds(30)
            while FileManager.default.fileExists(atPath: ready), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(100)) }
            XCTAssertFalse(FileManager.default.fileExists(atPath: ready), "the picture of \(shot.name) was taken")
            await api.resume()
            window.isHidden = true
        }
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
