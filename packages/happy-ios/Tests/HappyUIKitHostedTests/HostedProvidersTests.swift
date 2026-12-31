#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

private struct Offline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server as ONBOARDING-API v1 has it: one connection of
/// each kind, and ChatGPT's browser sign-in coming back to `loopbackPort`,
/// which ends once its callback is forwarded. Without `browser`, an older
/// server's device code only.
private actor CloudProvidersServer: AgentTransport {
    private(set) var listing: String?
    /// What each `DELETE` answers, and the list once one succeeded or said 404.
    private let removal: (status: Int, body: String), afterRemoval: String?
    private(set) var removals: [String] = []
    let grants: [String]
    let startFailure: Int?
    let browser: Bool
    let loopbackPort = Int.random(in: 42_000...48_000)
    private(set) var started: [String] = []
    private(set) var keys: [String: JSONValue] = [:]
    private(set) var cancellations = 0
    private(set) var callbacks: [JSONValue] = []

    init(grants: [String] = ["providers.own", "providers.manage", "content.write", "bots.manage", "config.manage"], startFailure: Int? = nil, browser: Bool = true, listing: String? = nil,
         removal: (status: Int, body: String) = (200, #"{"removed":true}"#), afterRemoval: String? = nil) {
        self.listing = listing
        self.removal = removal; self.afterRemoval = afterRemoval
        self.grants = grants; self.startFailure = startFailure; self.browser = browser
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { .init(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        switch (method, path) {
        case ("GET", "/v0/permissions"):
            return .init(status: 200, body: try JSONEncoder().encode(["granted": grants]))
        case ("GET", "/v0/cloud/providers"):
            if let listing { return ok(listing) }
            return ok(#"""
            {"providers":[
              {"id":"operator:openai","name":"Happy (free)","scope":"team","source":"operator","vendors":["openai"],"models":["openai/gpt-6.1-terra"],"credentialCount":0},
              {"id":"anthropic","name":"Anthropic","scope":"team","source":"tenant","vendors":["anthropic"],"models":[],"credentialCount":1,
               "credentials":[{"id":"k1","vendor":"anthropic","kind":"api_key","label":"Team key","enabled":true,"state":"invalid"}]}
            ],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"claudeSignIn":false,"geminiApiKey":true}}
            """#)
        case ("DELETE", let path) where path.hasPrefix("/v0/cloud/providers/"):
            removals.append(path)
            if let afterRemoval { listing = afterRemoval }
            return .init(status: removal.status, headers: ["content-type": "application/json"], body: Data(removal.body.utf8))
        case ("GET", "/v0/provider-clis"):
            return ok(#"{"providerClis":[{"id":"codex"},{"id":"claude"}]}"#)
        case ("POST", "/v0/provider-clis/codex/sign-in"):
            started.append(String(decoding: body ?? Data(), as: UTF8.self))
            if let startFailure, startFailure >= 500 {
                return .init(status: startFailure, body: Data(#"{"error":"The sign-in couldn’t start. Try again.","code":"server_error"}"#.utf8))
            }
            if let startFailure, startFailure >= 500 {
                return .init(status: startFailure, body: Data(#"{"error":"The sign-in couldn’t start. Try again.","code":"server_error"}"#.utf8))
            }
            if let startFailure {
                return .init(status: startFailure, body: Data(#"{"error":"Not available.","code":"unsupported"}"#.utf8))
            }
            return ok(Self.browser("waiting", port: loopbackPort))
        case ("GET", "/v0/provider-clis/codex"):
            // How it signs in, and the sign-in as it stands once one started.
            let signIn = browser
                ? #"{"methods":["device","browser"],"loopback":{"host":"127.0.0.1","ports":[\#(loopbackPort)],"path":"/auth/callback"}}"#
                : #"{"methods":["device"]}"#
            let status = cancellations > 0 ? "cancelled" : callbacks.isEmpty ? "waiting" : "succeeded"
            let operation = started.isEmpty ? #"{"providerCli":{"operation":null}}"# : Self.browser(status, port: loopbackPort)
            return ok(operation.replacingOccurrences(of: #"{"providerCli":{"#, with: #"{"providerCli":{"signIn":\#(signIn),"#))
        case ("POST", "/v0/provider-clis/codex/sign-in/callback"):
            callbacks.append(try JSONValue.decode(body ?? Data()))
            return ok(Self.browser("succeeded", port: loopbackPort))
        case ("POST", "/v0/provider-clis/codex/cancel"):
            cancellations += 1
            return ok("{}")
        case ("POST", let path) where path.hasPrefix("/v0/cloud/providers/") && path.hasSuffix("/credentials"):
            keys[path] = try JSONValue.decode(body ?? Data())
            return ok("{}")
        default:
            return .init(status: 404, headers: ["content-type": "application/json"], body: Data(#"{"error":"Not found.","code":"not_found"}"#.utf8))
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}

    static func browser(_ status: String, port: Int) -> String {
        let authorization = #"{"method":"browser","url":"https://auth.openai.com/oauth/authorize?client_id=app_x&state=s-42","userCode":null,"openedByProgram":false,"acceptsCode":false,"callback":{"url":"http://127.0.0.1:\#(port)/auth/callback"},"expiresAt":4102444800000}"#
        return #"{"providerCli":{"id":"codex","operation":{"id":"q8","kind":"sign_in","status":"\#(status)","authorization":\#(authorization),"target":{"providerId":"private"},"error":null}}}"#
    }
}

private struct ProvidersTimedOut: Error {}

@MainActor
final class HostedProvidersTests: XCTestCase {
    /// ChatGPT's page, never the real one: nothing leaves the test.
    private lazy var pages = Pages()

    override func setUp() async throws {
        _ = pages
    }

    override func tearDown() async throws {
        ChatGPTSignIn.pageForTests = nil
    }

    func testKeyHealthWithoutSubscriptionUsage() async throws {
        let now = Int(Date().timeIntervalSince1970) * 1000
        let server = CloudProvidersServer(listing: #"""
        {"providers":[{"id":"anthropic","name":"Anthropic","credentialCount":4,"credentials":[
          {"id":"k1","vendor":"anthropic","kind":"api_key","label":"Production","state":"ready","lastErrorAt":\#(now - 600000),"lastErrorKind":"network"},
          {"id":"k2","vendor":"anthropic","kind":"api_key","label":"Research","state":"cooling","reason":"rate_limited","coolingUntil":\#(now + 600000),"lastErrorAt":\#(now)},
          {"id":"k3","vendor":"anthropic","kind":"api_key","label":"Staging","state":"invalid"},
          {"id":"k4","vendor":"anthropic","kind":"api_key","label":"Backup","state":"disabled"}]},
          {"id":"private","scope":"private","credentialCount":1,"credentials":[
          {"id":"sub","vendor":"codex","kind":"oauth","label":"Personal","state":"invalid"}]}]}
        """#)
        let (list, _, window, _) = try await host(server)
        XCTAssertEqual(list.shownRow("cloud-account-k1")?.value, "Ready")
        let detail = try XCTUnwrap(list.shownRow("cloud-account-k1")?.subtitle)
        XCTAssertTrue(detail.hasPrefix("API key\nNetwork error · "))
        XCTAssertEqual(detail.split(separator: "\n").count, 2)
        XCTAssertEqual(list.shownRow("cloud-account-k2")?.value, "Rate limited")
        let cooling = try XCTUnwrap(list.shownRow("cloud-account-k2")?.subtitle)
        XCTAssertTrue(cooling.contains("Resting until"))
        XCTAssertFalse(cooling.contains("error"))
        XCTAssertEqual(list.shownRow("cloud-account-k3")?.value, "Invalid key")
        XCTAssertEqual(list.shownRow("cloud-account-k3")?.subtitle, "API key")
        XCTAssertEqual(list.shownRow("cloud-account-k4")?.value, "Disabled")
        XCTAssertEqual(list.shownRow("cloud-account-sub")?.value, "Signed out")
        XCTAssertEqual(list.shownRow("cloud-account-sub")?.subtitle, "Sign-in")
        capture(window, "providers-key-health")
    }

    func testTheListChatGPTsSignInAndEachVendorsKey() async throws {
        let server = CloudProvidersServer()
        let (list, navigation, window, session) = try await host(server)

        // Desktop's groups, read only: Team, a card per vendor, then Personal; the operator's free connection is none.
        XCTAssertEqual(list.shownRowIDs, [["providers-add"], ["cloud-section-anthropic:anthropic", "cloud-account-k1"], ["cloud-personal-empty"]])
        XCTAssertEqual(list.shownRow("cloud-account-k1")?.title, "Team key")
        XCTAssertEqual(list.shownRow("cloud-account-k1")?.value, "Invalid key")
        XCTAssertEqual(list.shownRow("cloud-account-k1")?.subtitle, "API key")
        XCTAssertEqual(list.shownFooters.last, "Only your agents use these")
        capture(window, "providers-list")

        try openLink("happy://settings/providers/add/openai", session: session, from: list)
        // No screen of its own: ChatGPT's sheet over Inference, as onboarding has it, its button inline.
        let sheet = try await chatGPTSheet(over: list)
        XCTAssertTrue(navigation.topViewController === list)
        let button = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        XCTAssertEqual(button.configuration?.attributedTitle.map { String($0.characters) }, "Sign in with ChatGPT")
        XCTAssertNil(Self.find(UILabel.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-device-code" })
        let none = await server.started
        XCTAssertTrue(none.isEmpty, "nothing starts until it is tapped")
        capture(window, "providers-chatgpt")

        button.sendActions(for: .touchUpInside)
        // Bound before the start, the port sent; the page opened with the server's address.
        let opened = try await until { pages.urls.first }
        XCTAssertEqual(opened.host, "auth.openai.com")
        let body = try JSONValue.decode(Data((await server.started.first ?? "").utf8))
        XCTAssertEqual(body["method"], .string("browser"))
        XCTAssertEqual(body["loopbackPort"], .number(Double(server.loopbackPort)))
        XCTAssertEqual(body["target"], .object(["scope": .string("private")]))
        let spinning = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        XCTAssertTrue(spinning.configuration?.showsActivityIndicator == true, "the button spins")
        capture(window, "providers-chatgpt-running")

        // OpenAI's redirect, as the page in front would follow it.
        let callback = "http://127.0.0.1:\(server.loopbackPort)/auth/callback?code=c-1&state=s-42"
        let (data, response) = try await Self.direct.data(from: URL(string: callback)!)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        XCTAssertTrue(String(decoding: data, as: UTF8.self).contains("Signed in"))
        _ = try await until(seconds: 8) { Self.find(UILabel.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-connected" } }
        capture(window, "providers-connected")
        let callbacks = await server.callbacks, cancellations = await server.cancellations
        XCTAssertEqual(callbacks.count, 1, "forwarded once")
        XCTAssertEqual(callbacks.first?["url"], .string(callback))
        XCTAssertNotNil(callbacks.first?["mutationId"]?.stringValue)
        XCTAssertEqual(cancellations, 0)
        // The listener closed with it.
        let again = try? await Self.direct.data(from: URL(string: callback)!)
        XCTAssertNil(again)
        await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }

        list.choose()
        let chooserSheet = try XCTUnwrap(list.presentedViewController as? UINavigationController)
        _ = try await until { chooserSheet.transitionCoordinator == nil ? true : nil }
        let chooser = try XCTUnwrap(chooserSheet.topViewController as? SettingsPageViewController)
        XCTAssertEqual(chooser.shownRowIDs, [["provider-family-chatgpt", "provider-family-claude", "provider-family-grok", "provider-family-gemini", "provider-family-custom"]])
        XCTAssertEqual(chooser.shownRow("provider-family-chatgpt")?.subtitle, "Sign in or API key")
        XCTAssertEqual(chooser.shownRow("provider-family-grok")?.subtitle, "xAI API key")
        XCTAssertEqual(chooser.shownRow("provider-family-gemini")?.title, "Google Gemini")
        XCTAssertEqual(chooser.shownRow("provider-family-gemini")?.subtitle, "Gemini API key")
        capture(window, "providers-chooser")
        // ChatGPT goes straight to its sheet, which holds both its ways; the
        // chooser goes first, and with both places allowed it asks where.
        chooser.tapRow("provider-family-chatgpt")
        _ = try await until { (list.presentedViewController as? UIAlertController)?.title == "Save to" ? true : nil }
        await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        let keys: [(vendor: String, name: String, destination: CloudProvider.Destination)] = [
            ("grok", "Grok", .mine), ("grok", "Grok", .team), ("gemini", "Google Gemini", .mine), ("gemini", "Google Gemini", .team),
            ("anthropic", "Anthropic", .team), ("openai", "OpenAI", .team),
        ]
        for (vendor, name, destination) in keys {
            let container = destination.container(vendor: vendor)
            if vendor == "grok", destination == .mine {
                try openLink("happy://settings/providers/add/api-key?vendor=grok", session: session, from: list)
            } else {
                list.open(.providersAddAPIKey, vendor: vendor, destination: destination)
            }
            let form = try await until { list.presentedViewController as? UIAlertController }
            _ = try await until { form.transitionCoordinator == nil ? true : nil }
            XCTAssertEqual(form.message, name)
            // Only Gemini's prompt opens the page its keys are made on.
            XCTAssertEqual(form.actions.map(\.title), ["Cancel", "Connect"] + (vendor == "gemini" ? ["Open Google AI Studio"] : []))
            let field = try XCTUnwrap(form.textFields?.first)
            XCTAssertTrue(field.isSecureTextEntry)
            field.text = "test-key"
            capture(window, "providers-\(vendor)-\(container)")
            let connect = try XCTUnwrap(form.actions.first { $0.title == "Connect" })
            try await press(connect, over: list)
            _ = try await until { (list.presentedViewController as? UIAlertController)?.title == "API key added" ? true : nil }
            _ = try await until { list.presentedViewController?.transitionCoordinator == nil ? true : nil }
            let sent = await server.keys["/v0/cloud/providers/\(container)/credentials"]
            XCTAssertEqual(sent, .object(["vendor": .string(vendor), "kind": .string("api_key"), "secret": .string("test-key")]))
            await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        }
    }

    /// A key's list: Anthropic's and Gemini's on the server and Gemini's own
    /// one, as the server answers while Gemini is off, without `gone`.
    private static func saved(gemini: String? = "false", without gone: Set<String> = []) -> String {
        func connection(_ id: String, _ scope: String, _ vendor: String, _ key: String, label: String) -> String? {
            gone.contains(key) ? nil : #"{"id":"\#(id)","name":"\#(id == "gemini" ? "Google Gemini" : "Anthropic")","scope":"\#(scope)","source":"tenant","vendors":[],"models":[],"enabled":false,"credentialCount":1,"credentials":[{"id":"\#(key)","vendor":"\#(vendor)","kind":"api_key","label":"\#(label)","enabled":true,"state":"ready"}]}"#
        }
        let connections = [
            connection("anthropic", "team", "anthropic", "k1", label: "Team key"), connection("gemini", "team", "gemini", "default", label: "Google Gemini key"),
            connection("private", "private", "gemini", "mine", label: "Google Gemini key"),
        ].compactMap { $0 }.joined(separator: ",")
        let said = gemini.map { #","geminiApiKey":\#($0)"# } ?? ""
        return #"{"providers":[\#(connections)],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"claudeSignIn":false\#(said)}}"#
    }

    /// Off, or not said: no Gemini in the chooser, its key form can't be
    /// opened, and the other vendors are as they were.
    func testGeminiIsNotOfferedUnlessTheServerSaysSo() async throws {
        for gemini in ["true", "false", nil] {
            let on = gemini == "true"
            let (list, _, window, _) = try await host(CloudProvidersServer(listing: Self.saved(gemini: gemini)))
            _ = try await until { list.adding.families.contains { $0.methods.contains(.signIn) } ? true : nil }
            XCTAssertEqual(list.adding.families.map(\.kind), [.chatGPT, .claude, .grok] + (on ? [.gemini] : []) + [.custom])
            list.open(.providersAddAPIKey, vendor: "gemini", destination: .mine)
            let shown = try await until { list.presentedViewController }
            _ = try await until { shown.transitionCoordinator == nil ? true : nil }
            XCTAssertEqual(shown is UIAlertController, on, "the key form")
            if !on {
                let chooser = try XCTUnwrap((shown as? UINavigationController)?.topViewController as? SettingsPageViewController)
                XCTAssertNil(chooser.shownRow("provider-family-gemini"))
                XCTAssertNotNil(chooser.shownRow("provider-family-grok"))
            }
            capture(window, "providers-gemini-switch-\(gemini ?? "missing")")
            await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        }
    }

    /// While Gemini is off its saved keys are listed with Remove, no other
    /// vendor's has it; Cancel sends nothing, and confirming removes that key
    /// alone, by its connection's ID and its own.
    func testASavedGeminiKeyIsRemovedOnlyOnceConfirmed() async throws {
        for (connection, key, other, detail) in [
            ("gemini", "default", "private/mine", "Everyone on this server stops using this key. This can’t be undone."),
            ("private", "mine", "gemini/default", "Your agents stop using this key. This can’t be undone."),
        ] {
            let server = CloudProvidersServer(listing: Self.saved(), afterRemoval: Self.saved(without: [key]))
            let (list, _, window, _) = try await host(server)
            let row = "cloud-remove-\(connection)/\(key)"
            XCTAssertEqual(list.shownRowIDs.joined().filter { $0.hasPrefix("cloud-remove-") }, ["cloud-remove-gemini/default", "cloud-remove-private/mine"])
            XCTAssertEqual(list.shownRow(row)?.title, "Remove key")
            capture(window, "providers-gemini-saved")

            list.tapRow(row)
            var question = try await alert(over: list)
            XCTAssertEqual(question.title, "Remove Google Gemini key?")
            XCTAssertEqual(question.message, detail)
            capture(window, "providers-gemini-remove-\(connection)")
            try await press("Cancel", in: question, over: list)
            try await Task.sleep(for: .milliseconds(200))
            let none = await server.removals
            XCTAssertEqual(none, [])
            XCTAssertNotNil(list.shownRow("cloud-account-\(key)"))

            list.tapRow(row)
            question = try await alert(over: list)
            try await press("Remove key", in: question, over: list)
            _ = try await until { list.shownRow("cloud-account-\(key)") == nil ? true : nil }
            let sent = await server.removals
            XCTAssertEqual(sent, ["/v0/cloud/providers/\(connection)/credentials/\(key)"])
            XCTAssertNil(list.shownRow(row))
            XCTAssertNotNil(list.shownRow("cloud-remove-\(other)"), "the other Gemini key stays")
            XCTAssertNotNil(list.shownRow("cloud-account-k1"))
            XCTAssertNil(list.presentedViewController)
        }
    }

    /// A refusal is said in the server's words and the key stays; one that
    /// says the key is gone takes it off, unless the list still has it.
    func testAKeyTheServerKeepsStaysAndOneAlreadyGoneLeaves() async throws {
        let missing = #"{"error":"No such credential.","code":"not_found"}"#
        for (status, body, after, said) in [
            (500, #"{"error":"The server could not remove it.","code":"internal"}"#, Self.saved(), "The server could not remove it." as String?),
            (404, missing, Self.saved(), "No such credential."), (404, missing, Self.saved(without: ["mine"]), nil),
        ] {
            let server = CloudProvidersServer(listing: Self.saved(), removal: (status, body), afterRemoval: after)
            let (list, _, window, _) = try await host(server)
            list.tapRow("cloud-remove-private/mine")
            try await press("Remove key", in: try await alert(over: list), over: list)
            if let said {
                let refusal = try await alert(over: list)
                XCTAssertEqual(refusal.title, "Couldn’t remove the key")
                XCTAssertEqual(refusal.message, said)
                XCTAssertNotNil(list.shownRow("cloud-account-mine"))
                XCTAssertNotNil(list.shownRow("cloud-remove-private/mine")?.action, "to try again")
                capture(window, "providers-gemini-remove-refused")
                await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
            } else {
                _ = try await until { list.shownRow("cloud-account-mine") == nil ? true : nil }
                XCTAssertNil(list.presentedViewController)
            }
            let sent = await server.removals
            XCTAssertEqual(sent, ["/v0/cloud/providers/private/credentials/mine"])
        }
    }

    /// Remove follows the role: the person's own with `providers.own`, the
    /// server's with `providers.manage`.
    func testRemoveIsOfferedWhereTheRoleAllowsIt() async throws {
        for (grant, row) in [("providers.own", "cloud-remove-private/mine"), ("providers.manage", "cloud-remove-gemini/default")] {
            let (list, _, _, _) = try await host(CloudProvidersServer(grants: [grant], listing: Self.saved()))
            XCTAssertEqual(list.shownRowIDs.joined().filter { $0.hasPrefix("cloud-remove-") }, [row])
        }
    }

    private func alert(over list: UIViewController) async throws -> UIAlertController {
        let alert = try await until { list.presentedViewController as? UIAlertController }
        _ = try await until { alert.transitionCoordinator == nil ? true : nil }
        return alert
    }

    private func press(_ title: String, in alert: UIAlertController, over list: UIViewController) async throws {
        try await press(try XCTUnwrap(alert.actions.first { $0.title == title }), over: list)
    }

    /// Closes the alert and runs `action`, as a finger on it would:
    /// UIAlertAction exposes no public invocation API to hosted tests.
    private func press(_ action: UIAlertAction, over list: UIViewController) async throws {
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        let handler = unsafeBitCast(try XCTUnwrap(action.value(forKey: "handler") as AnyObject?), to: Handler.self)
        await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        handler(action)
    }

    func testPrivateLinksNeverFallBackToTheTeam() async throws {
        let server = CloudProvidersServer(grants: ["providers.manage"])
        let (list, navigation, _, session) = try await host(server)
        for suffix in ["api-key?vendor=grok&to=private", "openai?to=private"] {
            try openLink("happy://settings/providers/add/\(suffix)", session: session, from: list)
            let refusal = try await until { list.presentedViewController as? UIAlertController }
            XCTAssertEqual(refusal.title, "Can’t add to this connection")
            XCTAssertTrue(refusal.textFields?.isEmpty ?? true)
            XCTAssertTrue(navigation.topViewController === list)
            _ = try await until { refusal.transitionCoordinator == nil ? true : nil }
            await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        }
        let keys = await server.keys, starts = await server.started
        XCTAssertTrue(keys.isEmpty)
        XCTAssertTrue(starts.isEmpty)
    }

    func testDefaultPrivateLinksRequireAnExplicitTeamChoiceWithoutPrivateAccess() async throws {
        let server = CloudProvidersServer(grants: ["providers.manage"])
        let (list, navigation, _, session) = try await host(server)
        for suffix in ["", "/api-key?vendor=grok", "/openai"] {
            try openLink("happy://settings/providers/add\(suffix)", session: session, from: list)
            let choice = try await until { list.presentedViewController as? UIAlertController }
            XCTAssertEqual(choice.title, "Save to")
            XCTAssertEqual(choice.actions.map(\.title), [Strings.Providers.team, Strings.Common.cancel])
            XCTAssertTrue(choice.textFields?.isEmpty ?? true)
            XCTAssertTrue(navigation.topViewController === list)
            _ = try await until { choice.transitionCoordinator == nil ? true : nil }
            await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        }
        let keys = await server.keys, starts = await server.started
        XCTAssertTrue(keys.isEmpty)
        XCTAssertTrue(starts.isEmpty)
    }

    /// Closing ChatGPT's page puts the button back and says nothing; the
    /// sign-in is cancelled on the server, and a second tap starts again.
    func testClosingChatGPTsPageSaysNothingAndCanStartAgain() async throws {
        let server = CloudProvidersServer()
        let (list, _, window, _) = try await host(server)
        list.open(.providersAddOpenAI, destination: .mine)
        let sheet = try await chatGPTSheet(over: list)
        let button = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        button.sendActions(for: .touchUpInside)
        _ = try await until { pages.urls.first }
        pages.closeByPerson()
        let idle = try await until {
            Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" && $0.configuration?.showsActivityIndicator == false }
        }
        _ = try await until { await server.cancellations == 1 ? true : nil }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(sheet.presentedViewController, "no alert")
        let problem = Self.find(UILabel.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-problem" }
        XCTAssertTrue(problem?.text?.isEmpty ?? true, "no line")
        capture(window, "providers-chatgpt-cancelled")
        idle.sendActions(for: .touchUpInside)
        _ = try await until { pages.urls.count == 2 ? true : nil }
        let starts = await server.started
        XCTAssertEqual(starts.count, 2)
    }

    func testClosingTheSheetCancelsChatGPTOnTheServer() async throws {
        let server = CloudProvidersServer()
        let (list, _, _, _) = try await host(server)
        list.open(.providersAddOpenAI, destination: .mine)
        let sheet = try await chatGPTSheet(over: list)
        let button = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        button.sendActions(for: .touchUpInside)
        _ = try await until { pages.urls.first }
        await withCheckedContinuation { done in list.dismiss(animated: false) { done.resume() } }
        _ = try await until { await server.cancellations == 1 ? true : nil }
        // The listener went with the sheet.
        let callback = "http://127.0.0.1:\(server.loopbackPort)/auth/callback?code=c-1&state=s-42"
        let reached = try? await Self.direct.data(from: URL(string: callback)!)
        XCTAssertNil(reached)
    }

    /// A server without the browser's sign-in, known before the sheet
    /// opens: no ChatGPT plan at all, the OpenAI API key form straight
    /// away, with no button, no switch and no alert.
    func testAnOlderServerOpensOnTheAPIKey() async throws {
        let server = CloudProvidersServer(browser: false)
        let (list, _, window, _) = try await host(server)
        list.open(.providersAddOpenAI, destination: .mine)
        let sheet = try await chatGPTSheet(over: list)
        XCTAssertNil(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        XCTAssertTrue(Self.find(UISegmentedControl.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-ways" }?.superview?.isHidden ?? true)
        XCTAssertNotNil(Self.find(UITextField.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-key" })
        XCTAssertNotNil(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-submit" })
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(sheet.presentedViewController, "no alert")
        capture(window, "providers-chatgpt-unsupported")
        let starts = await server.started
        XCTAssertTrue(starts.isEmpty, "nothing started: no device code")
    }

    /// Supported, the switch keeps its place through a sign-in and its end.
    func testTheSwitchStaysThroughASignInAndAFailure() async throws {
        let server = CloudProvidersServer(startFailure: 500)
        let (list, _, window, _) = try await host(server)
        list.open(.providersAddOpenAI, destination: .mine)
        let sheet = try await chatGPTSheet(over: list)
        let ways = try XCTUnwrap(Self.find(UISegmentedControl.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-ways" })
        let button = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        sheet.view.layoutIfNeeded()
        let before = ways.convert(ways.bounds, to: sheet.view), buttonBefore = button.convert(button.bounds, to: sheet.view)
        XCTAssertEqual(ways.numberOfSegments, 2)
        button.sendActions(for: .touchUpInside)
        let alert = try await until { sheet.presentedViewController as? UIAlertController }
        XCTAssertEqual(alert.title, "Couldn’t sign in to ChatGPT")
        XCTAssertEqual(alert.message, "The sign-in couldn’t start. Try again.")
        _ = try await until { alert.transitionCoordinator == nil ? true : nil }
        capture(window, "providers-chatgpt-error")
        sheet.view.layoutIfNeeded()
        let after = try XCTUnwrap(Self.find(UISegmentedControl.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-sheet-ways" })
        let buttonAfter = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        XCTAssertFalse(after.superview?.isHidden ?? true)
        XCTAssertEqual(after.numberOfSegments, 2)
        XCTAssertEqual(after.convert(after.bounds, to: sheet.view), before)
        XCTAssertEqual(buttonAfter.convert(buttonAfter.bounds, to: sheet.view), buttonBefore)
    }

    func testClaudesSetupTokenOpensFromItsOwnScreen() async throws {
        let server = CloudProvidersServer()
        let (list, navigation, window, _) = try await host(server)
        let flows = ProviderFlows(client: AgentClient(transport: server, token: "t"), destination: .mine, host: list, added: {})
        let claude = ClaudeSignInViewController(flows: flows)
        navigation.pushViewController(claude, animated: false)
        window.layoutIfNeeded()
        let token = try XCTUnwrap(Self.find(UIButton.self, in: claude.view) { $0.accessibilityIdentifier == "provider-claude-token" })
        // A setup token only: no Claude page to open, no code to paste.
        XCTAssertEqual(claude.title, "Use a Claude setup token")
        XCTAssertEqual(token.configuration?.title, "Add setup token")
        XCTAssertNil(Self.find(UIButton.self, in: claude.view) { $0.accessibilityIdentifier == "provider-claude-open" })
        XCTAssertNil(Self.find(UITextField.self, in: claude.view) { $0.accessibilityIdentifier == "provider-claude-code" })
        let shot = XCTAttachment(image: UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) })
        shot.name = "claude-setup-token"; shot.lifetime = .keepAlways; add(shot)
        token.sendActions(for: .touchUpInside)
        let form = try await until { claude.presentedViewController as? UIAlertController }
        XCTAssertEqual(form.title, "Setup token")
        XCTAssertTrue(try XCTUnwrap(form.textFields?.first).isSecureTextEntry)
    }

    func test404HidesTheSignInUntilCapabilitiesRefresh() async throws { try await unavailable(404) }
    func test501HidesTheSignInUntilCapabilitiesRefresh() async throws { try await unavailable(501) }

    private func unavailable(_ status: Int) async throws {
        let (list, _, _, _) = try await host(CloudProvidersServer(startFailure: status))
        XCTAssertTrue(list.adding.families.contains { $0.methods.contains(.signIn) })
        list.open(.providersAddOpenAI, destination: .mine)
        let sheet = try await chatGPTSheet(over: list)
        let button = try XCTUnwrap(Self.find(UIButton.self, in: sheet.view) { $0.accessibilityIdentifier == "provider-chatgpt-sign-in" })
        button.sendActions(for: .touchUpInside)
        let alert = try await until { sheet.presentedViewController as? UIAlertController }
        XCTAssertEqual(alert.message, Strings.Providers.notAvailable)
        XCTAssertFalse(list.adding.families.contains { $0.methods.contains(.signIn) })
        XCTAssertTrue(list.adding.families.contains { $0.methods.contains(.setupToken) })
        list.load()
        _ = try await until { list.adding.families.contains { $0.methods.contains(.signIn) } ? true : nil }
    }

    private func openLink(_ url: String, session: Session, from list: ProvidersViewController) throws {
        let link = try XCTUnwrap(HappyLink(url))
        guard case .settings(let page) = link.target else { return XCTFail("not a settings link") }
        ProvidersViewController.open(page, options: link.providerOptions, session: session, from: list)
    }

    private func host(_ server: CloudProvidersServer) async throws -> (ProvidersViewController, UINavigationController, UIWindow, Session) {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: Offline(), connector: NoSocket()
        )
        await controller.agentConnections.setForeground(false)
        let origin = HappyCloud.server(named: "providers-test")
        let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r1", clientId: "happy"), userId: "u1")
        let added = try await controller.agentConnections.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a1", expiresAt: nil), name: "providers-test")
        addTeardownBlock { @MainActor in
            Session.forget(added.id)
            try? await controller.agentConnections.remove(added.id)
        }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: added.id, context: context))
        let list = ProvidersViewController(session: session)
        let navigation = UINavigationController(rootViewController: list)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()

        let deadline = Date().addingTimeInterval(5)
        while list.shownRow("cloud-account-k1") == nil || list.shownRow("providers-add") == nil, Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
        return (list, navigation, window, session)
    }

    private func until<T>(seconds: Double = 5, _ value: () async -> T?) async throws -> T {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if let found = await value() { return found }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw ProvidersTimedOut()
    }

    /// Straight to 127.0.0.1, as the page in front reaches it: past any
    /// proxy the machine running the tests has.
    private static var direct: URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        configuration.timeoutIntervalForRequest = 5
        return URLSession(configuration: configuration)
    }

    /// ChatGPT's sheet over the list, settled.
    private func chatGPTSheet(over list: UIViewController) async throws -> OnboardingProviderSheetViewController {
        let sheet = try await until { list.presentedViewController as? OnboardingProviderSheetViewController }
        _ = try await until { sheet.view.window != nil && sheet.transitionCoordinator == nil ? true : nil }
        return sheet
    }

    private static func find<T: UIView>(_ type: T.Type, in view: UIView, where test: (T) -> Bool) -> T? {
        if let match = view as? T, test(match) { return match }
        for child in view.subviews { if let found = find(type, in: child, where: test) { return found } }
        return nil
    }

    private func capture(_ window: UIWindow, _ name: String) {
        window.layoutIfNeeded()
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        // For review: also written where `HAPPY_SHOTS_DIR` is set.
        if let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] {
            try? image.pngData()?.write(to: URL(fileURLWithPath: "\(dir)/ios-\(name).png"))
        }
    }
}
/// OpenAI's page as the tests see it: the addresses opened, and the
/// person closing the last one.
@MainActor
private final class Pages {
    private(set) var urls: [URL] = []
    private var close: (@MainActor () -> Void)?

    init() {
        ChatGPTSignIn.pageForTests = { [weak self] url, closed in
            self?.urls.append(url)
            self?.close = closed
        }
    }

    func closeByPerson() { close?() }
}
#endif
