#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// Tokens here are fixtures. No request ever leaves the simulator.
private actor DirectoryAPI: HTTPTransport {
    var renewed = Set<String>()
    private func bearer(_ id: String) -> String {
        let json = Data(#"{"aud":"\#(HappyCloud.api)/","sub":"\#(id)"}"#.utf8)
        let payload = json.base64EncodedString().replacingOccurrences(of: "=", with: "").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-")
        return "e30.\(payload).c2ln"
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let id = request.headers["Authorization"] == "Bearer one" || request.headers["Authorization"] == "Bearer " + bearer("one") ? "one" : "two"
        let json: String
        switch request.url.path {
        case "/v1/me":
            json = #"{"account":{"id":"\#(id)","username":"\#(id)","name":"Same"}}"#
        case "/v1/servers":
            json = #"{"account":{"id":"\#(id)","username":"\#(id)"},"servers":[{"id":"same","name":"acme","url":""}]}"#
        case "/token":
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            let owner = body.contains("refresh_token=r-one") ? "one" : "two"
            renewed.insert(owner)
            json = #"{"access_token":"\#(bearer(owner))","token_type":"Bearer","refresh_token":"r-\#(owner)-next","expires_in":3600}"#
        case "/revoke": json = "{}"
        default: throw URLError(.unsupportedURL)
        }
        return HTTPResponse(status: 200, body: Data(json.utf8))
    }
}

@MainActor
final class HostedCloudDirectoryTests: XCTestCase {
    func testSavedAccountsRestoreAndSwitchFromNativeMenus() async throws {
        let api = DirectoryAPI()
        let keychain = NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString)
        let original = CloudDirectory(backend: keychain, http: api)
        original.setForeground(false)
        for id in ["one", "two"] {
            var grant = CloudAccount.session
            grant.refreshToken = "r-" + id
            let session = CloudAccount(access: OAuthAccess(token: id, expiresAt: .distantFuture), grant: grant, http: api, now: Date.init)
            try await original.keep(session)
        }

        let directory = CloudDirectory(backend: keychain, http: api)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: directory,
                                        rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: api)
        await account.restore()
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            for entry in directory.entries { try? await account.signOutCloud(entry) }
        }
        let context = AppContext(account: account, variant: .production, version: "test")
        let home = UIViewController()
        let navigation = UINavigationController(rootViewController: home)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            previous?.makeKey()
        }
        window.layoutIfNeeded()
        let switcher = AccountSwitcher(context: context, controller: home)
        let actions = try XCTUnwrap(switcher.menuElements().last as? UIMenu)
        let accounts = try XCTUnwrap(actions.children.first as? UIMenu)
        XCTAssertEqual(accounts.title, Strings.CloudDirectory.accounts)
        XCTAssertEqual(accounts.children.compactMap { ($0 as? UIMenu)?.title }, ["@one", "@two"])
        XCTAssertEqual((accounts.children.last as? UIAction)?.accessibilityIdentifier, "cloud-account-add")
        func select(_ item: UIMenuElement) async throws -> CloudServersViewController {
            let menu = try XCTUnwrap(item as? UIMenu)
            let choose = try XCTUnwrap(menu.children.first as? UIAction)
            choose.performWithSender(home, target: nil)
            let deadline = ContinuousClock.now + .seconds(5)
            while ContinuousClock.now < deadline {
                if let list = navigation.topViewController as? CloudServersViewController,
                   list.signedInAs == Strings.CloudConnect.signedInAs(menu.title), navigation.transitionCoordinator == nil { return list }
                try await Task.sleep(for: .milliseconds(20))
            }
            XCTFail("Could not show the selected account")
            throw URLError(.timedOut)
        }
        let one = try await select(accounts.children[0])
        XCTAssertTrue(CloudScreens.account === directory.entries[0].session)
        let saved = try XCTUnwrap(one.moreItems().first as? UIMenu)
        let two = try await select(saved.children[1])
        XCTAssertTrue(CloudScreens.account === directory.entries[1].session)
        XCTAssertTrue(two !== one)
        let renewed = await api.renewed
        XCTAssertEqual(renewed, ["one", "two"])
        try await account.signOutCloud(directory.entries[0])
        let reloaded = CloudDirectory(backend: keychain, http: api)
        reloaded.setForeground(false)
        try await reloaded.restore()
        XCTAssertEqual(reloaded.entries.map(\.label), ["@two"])
    }
}
#endif
