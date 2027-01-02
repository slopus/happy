#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server with Prometheus waiting to be set up, whose
/// endpoint list and events the test changes.
private actor EndpointsCloud: AgentTransport {
    private var options: (status: Int, body: String)
    /// What it is set up with through an endpoint; nil: not set up.
    private var current: String?
    private var currentFails = false
    func failCurrent(_ fails: Bool) { currentFails = fails }
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    private var cursor = 1
    private(set) var configured: [JSONValue] = []

    init(options: (Int, String), current: String? = nil) {
        self.options = options
        self.current = current
    }

    static func list(_ options: String...) -> String { #"{"options":[\#(options.joined(separator: ","))]}"# }
    static func option(_ id: String, _ name: String, tunnel: (String, Bool)? = nil, reason: String? = nil) -> String {
        #"{"secretId":"\#(id)","name":"\#(name)","host":"\#(name.lowercased()).tunnel","port":443,"owner":"team","tunnel":\#(tunnel.map { #"{"id":"t","name":"\#($0.0)","online":\#($0.1)}"# } ?? "null"),"usable":\#(reason == nil),"reason":\#(reason.map { "\"\($0)\"" } ?? "null")}"#
    }

    /// Lists these from now on, saying so as `event`.
    func change(_ body: String, status: Int = 200, event: String?) {
        options = (status, body)
        guard let event else { return }
        cursor += 1
        for stream in streams { stream.yield(Data("event: \(event)\ndata: {\"cursor\":\"c\(cursor)\",\"type\":\"\(event)\",\"occurredAt\":1,\"payload\":{}}\n\n".utf8)) }
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ text: String, _ status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{"plugins":true}}"#
        let installation = #"{"id":"p1","plugin":"prometheus","pluginName":"Prometheus","ordinal":1,"label":null,"status":"\#(current == nil ? "not_configured" : "active")","reason":null,"authMethod":\#(current == nil ? "null" : "\"endpoint\""),"toolPrefix":"plugin_prometheus_","image":null,"available":true}"#
        switch (method, path) {
        case ("GET", "/v0/health"): return answer(health)
        case ("GET", "/v0/bootstrap/desktop"):
            return answer(#"{"cursor":"c1","health":\#(health),"profile":{"userId":"me","name":"Kai"},"teammates":[],"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#)
        case ("GET", "/v0/plugins"):
            return answer(#"{"plugins":[{"id":"prometheus","name":"Prometheus","kind":"integration","description":"","version":"1","tools":[],"auth":{"required":true,"methods":[{"id":"url","label":"Public HTTPS address","type":"fields","fields":[{"key":"url","label":"Prometheus URL","required":true},{"key":"token","label":"Bearer token","secret":true}]},{"id":"endpoint","label":"Endpoint","type":"fields","fields":[{"key":"secret_id","label":"Endpoint","required":true,"kind":"endpoint"},{"key":"base_path","label":"Base path","required":false}]}]}}]}"#)
        case ("GET", "/v0/plugins/installations"): return answer(#"{"installations":[\#(installation)],"canManage":true}"#)
        case ("GET", "/v0/plugins/installations/p1"): 
            guard !currentFails else { return answer("{}", 500) }
            return answer(#"{"installation":\#(installation),"connections":[]\#(current.map { "," + $0 } ?? "")}"#)
        case ("GET", "/v0/plugins/endpoint-options?owner=team"): return answer(options.body, options.status)
        case ("POST", "/v0/plugins/installations/p1/configure"):
            if let sent = body.flatMap({ try? JSONValue.decode($0) }) { configured.append(sent) }
            if configured.last?["values"]?["secret_id"]?.stringValue == "offline" {
                return answer(#"{"code":"provider_unavailable","error":"The tunnel HQ is offline."}"#, 502)
            }
            return answer(#"{"code":"invalid_fields","error":"Refused.","fields":{"secret_id":"The tunnel Office is offline."}}"#, 422)
        default: return answer("{}", 404)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":true}\n\n".utf8))
        return HTTP1Stream(status: 200, headers: ["content-type": "text/event-stream"], body: body)
    }
    func reset() async {}
    func close() async {}
}

/// An endpoint field of a plugin's setup: a row that opens the list, never an ID.
@MainActor
final class HostedPluginEndpointsTests: XCTestCase {
    private typealias Cloud = EndpointsCloud

    func testAnEndpointIsPickedSentAndRefusedOnItsField() async throws {
        let cloud = Cloud(options: (200, Cloud.list(Cloud.option("secret-1", "Office", tunnel: ("HQ", true)), Cloud.option("secret-2", "Mine", reason: "personal"))))
        let (session, navigation) = try await host(cloud)
        let form = try await openForm(session, navigation)
        try await until("read") { form.shownRow("field-secret_id")?.title == "Choose an endpoint" }
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, false, "it is required")
        XCTAssertEqual(input("secret_id", in: form)?.isHidden, true)

        form.tapRow("field-secret_id")
        let picker = try await openPicker(navigation)
        XCTAssertEqual(picker.shownRow("endpoint-secret-1")?.subtitle, "office.tunnel\nvia HQ · Online")
        XCTAssertEqual(picker.shownRow("endpoint-secret-2")?.subtitle, "mine.tunnel\nDirect\nOnly yours, so it can’t be used for the team")
        XCTAssertNil(picker.shownRow("endpoint-secret-2")?.action)
        XCTAssertNil(picker.navigationItem.searchController, "two need no search")
        try await until("settled") { navigation.transitionCoordinator == nil }
        picker.tapRow("endpoint-secret-1")
        try await until("back") { navigation.topViewController === form && navigation.transitionCoordinator == nil }
        XCTAssertEqual(form.shownRow("field-secret_id")?.title, "Office")
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, true)
        XCTAssertFalse(words(in: form.view).contains { $0.contains("secret-1") }, "an ID is shown")

        form.connect()
        try await until("refused") { form.shownRow("refused-secret_id") != nil }
        XCTAssertEqual(form.shownRow("refused-secret_id")?.title, "The tunnel Office is offline.")
        let sent = await cloud.configured
        XCTAssertEqual(sent, [.object(["method": .string("endpoint"), "values": .object(["secret_id": .string("secret-1")])])])

        form.tapRow("field-secret_id")
        let again = try await openPicker(navigation)
        XCTAssertEqual(again.shownRow("endpoint-secret-1")?.selected, true)
        try await until("settled") { navigation.transitionCoordinator == nil }
        again.tapRow("endpoint-secret-1")
        try await until("its refusal gone") { form.shownRow("refused-secret_id") == nil }
    }

    func testTheOpenListFollowsTheServer() async throws {
        let cloud = Cloud(options: (200, #"{"options":[]}"#), current: #""endpoints":{"secret_id":"secret-1"}"#)
        let (session, navigation) = try await host(cloud)
        try await until("live") { session.home.live }
        let form = try await openForm(session, navigation)
        try await until("read") { form.shownRow("field-secret_id")?.action != nil }
        XCTAssertEqual(form.shownRow("field-secret_id")?.title, "Choose an endpoint", "set up with one that isn't listed")
        form.tapRow("field-secret_id")
        let picker = try await openPicker(navigation)
        XCTAssertEqual(picker.shownRowIDs, [["endpoints-none"]])

        await cloud.change(Cloud.list(Cloud.option("secret-1", "Office", tunnel: ("HQ", true))), event: "cluster_secrets.changed")
        try await until("added elsewhere") { picker.shownRowIDs == [["endpoint-secret-1"]] }
        await cloud.change(Cloud.list(Cloud.option("secret-1", "Office", tunnel: ("HQ", false))), event: "tunnels.changed")
        try await until("offline") { picker.shownRow("endpoint-secret-1")?.subtitle == "office.tunnel\nvia HQ · Offline" }
        XCTAssertNotNil(picker.shownRow("endpoint-secret-1")?.action, "an offline one can be picked")
        XCTAssertEqual(form.shownRow("field-secret_id")?.title, "Office", "the one it is set up with is preselected")
        await cloud.change(Cloud.list((1...9).map { Cloud.option("s\($0)", "Cluster\($0)") }.joined(separator: ",")), event: "cluster_secret.created")
        try await until("searchable") { picker.navigationItem.searchController != nil }
        picker.navigationItem.searchController?.searchBar.text = "cluster7"
        try await until("found") { picker.shownRowIDs == [["endpoint-s7"]] }
        picker.navigationItem.searchController?.searchBar.text = "nowhere"
        try await until("nothing") { picker.shownRowIDs == [["endpoints-nothing"]] }
    }

    func testAFailedListIsTriedAgainAndAMissingOneIsTyped() async throws {
        let cloud = Cloud(options: (500, "{}"))
        let (session, navigation) = try await host(cloud)
        let form = try await openForm(session, navigation)
        try await until("failed") { form.shownRow("field-secret_id")?.title == "Couldn’t load the endpoints." }
        XCTAssertEqual(form.shownRow("field-secret_id")?.subtitle, "Try Again")
        await cloud.change("{}", status: 404, event: nil)
        form.tapRow("field-secret_id")
        try await until("typed") { self.input("secret_id", in: form)?.isHidden == false }
        XCTAssertEqual(form.shownRow("field-secret_id")?.title, "")
        let field = try XCTUnwrap(input("secret_id", in: form))
        XCTAssertEqual(field.text, "")
        field.text = "prometheus.tunnel"
        field.sendActions(for: .editingChanged)
        form.connect()
        try await until("refused") { form.shownRow("field-secret_id")?.subtitle == "The tunnel Office is offline." }
        let sent = await cloud.configured
        XCTAssertEqual(sent.last?["values"], .object(["secret_id": .string("prometheus.tunnel")]))
    }

    /// Changing the endpoint alone keeps the path: the form has it, and sends it.
    func testSettingUpAgainStartsFromWhatItHas() async throws {
        let list = Cloud.list(Cloud.option("secret-1", "Office"), Cloud.option("secret-2", "Lab"))
        let cloud = Cloud(options: (200, list), current: #""endpoints":{"secret_id":"secret-1"},"values":{"base_path":"/prometheus"}"#)
        await cloud.failCurrent(true)
        let (session, navigation) = try await host(cloud)
        let form = try await openForm(session, navigation)
        try await until("unread") { form.shownRow("current-failed") != nil }
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, false, "sending now would clear the path")
        await cloud.failCurrent(false)
        form.tapRow("current-failed")
        try await until("read") { form.shownRow("field-secret_id")?.title == "Office" }
        XCTAssertNil(form.shownRow("current-failed"))
        XCTAssertEqual(input("base_path", in: form)?.text, "/prometheus")
        form.tapRow("field-secret_id")
        let picker = try await openPicker(navigation)
        try await until("settled") { navigation.transitionCoordinator == nil }
        XCTAssertEqual(picker.shownRow("endpoint-secret-1")?.selected, true)
        picker.tapRow("endpoint-secret-2")
        try await until("picked") { form.shownRow("field-secret_id")?.title == "Lab" }
        form.connect()
        try await until("sent") { form.shownRow("refused-secret_id") != nil }
        let path = try XCTUnwrap(input("base_path", in: form))
        path.text = ""
        path.sendActions(for: .editingChanged)
        form.connect()
        try await until("sent again") { form.navigationItem.rightBarButtonItem?.customView == nil }
        let sent = await cloud.configured
        XCTAssertEqual(sent.map { $0["values"] }, [
            .object(["secret_id": .string("secret-2"), "base_path": .string("/prometheus")]),
            .object(["secret_id": .string("secret-2")]),
        ])
    }

    /// An offline tunnel is refused for the whole form, which keeps what it has.
    func testAnOfflineTunnelSaysSoAndKeepsTheForm() async throws {
        let cloud = Cloud(options: (200, Cloud.list(Cloud.option("offline", "Office", tunnel: ("HQ", false)))))
        let (session, navigation) = try await host(cloud)
        let form = try await openForm(session, navigation)
        try await until("read") { form.shownRow("field-secret_id")?.action != nil }
        form.tapRow("field-secret_id")
        let picker = try await openPicker(navigation)
        try await until("settled") { navigation.transitionCoordinator == nil }
        picker.tapRow("endpoint-offline")
        try await until("back") { navigation.topViewController === form && navigation.transitionCoordinator == nil }
        let path = try XCTUnwrap(input("base_path", in: form))
        path.text = "/prometheus"
        path.sendActions(for: .editingChanged)
        form.connect()
        try await until("said") { form.presentedViewController is UIAlertController }
        XCTAssertEqual((form.presentedViewController as? UIAlertController)?.message, "The tunnel HQ is offline.")
        XCTAssertEqual(form.shownRow("field-secret_id")?.title, "Office")
        XCTAssertNil(form.shownRow("refused-secret_id"))
        XCTAssertEqual(path.text, "/prometheus")
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, true, "it can be sent again")
        await withCheckedContinuation { done in form.dismiss(animated: false) { done.resume() } }
    }

    func testThePublicAndThePrivateWayInSwitch() async throws {
        let cloud = Cloud(options: (200, #"{"options":[]}"#))
        let (session, navigation) = try await host(cloud)
        let watch = session.plugins.watch {}
        defer { watch.invalidate() }
        try await until("the catalog") { session.plugins.state.catalog != nil }
        let setup = PluginConfigureViewController(session: session, pluginId: "prometheus", installationId: "p1")
        navigation.setViewControllers([setup], animated: false)
        setup.loadViewIfNeeded()
        for id in ["endpoint", "url", "endpoint"] {
            setup.tapRow("method-\(id)")
            XCTAssertEqual(["url", "endpoint"].filter { setup.shownRow("method-\($0)")?.valueView != nil }, [id])
            XCTAssertEqual(setup.shownRowIDs.joined().filter { $0.hasPrefix("fields-") }, ["fields-\(id)"])
        }
        setup.tapRow("method-url")
        setup.tapRow("fields-url")
        try await until("the form") { navigation.topViewController is FieldsFormViewController }
        let form = try XCTUnwrap(navigation.topViewController as? FieldsFormViewController)
        XCTAssertEqual(form.shownRowIDs, [["field-url"], ["field-token"]])
        XCTAssertEqual(input("url", in: form)?.isHidden, false)
    }

    // MARK: Helpers

    private func openForm(_ session: Session, _ navigation: UINavigationController) async throws -> FieldsFormViewController {
        let watch = session.plugins.watch {}
        defer { watch.invalidate() }
        try await until("the catalog") { session.plugins.state.catalog != nil }
        let setup = PluginConfigureViewController(session: session, pluginId: "prometheus", installationId: "p1")
        navigation.setViewControllers([setup], animated: false)
        let method = try XCTUnwrap(session.plugins.state.catalog?.plugin("prometheus")?.authMethods.first { $0.id == "endpoint" })
        setup.loadViewIfNeeded()
        setup.connect(method)
        try await until("the form") { navigation.topViewController is FieldsFormViewController }
        let form = try XCTUnwrap(navigation.topViewController as? FieldsFormViewController)
        form.loadViewIfNeeded()
        try await until("settled") { navigation.transitionCoordinator == nil }
        return form
    }

    private func openPicker(_ navigation: UINavigationController) async throws -> EndpointPickerViewController {
        try await until("the list") { navigation.topViewController is EndpointPickerViewController }
        let picker = try XCTUnwrap(navigation.topViewController as? EndpointPickerViewController)
        picker.loadViewIfNeeded()
        return picker
    }

    private func input(_ key: String, in form: FieldsFormViewController) -> UITextField? {
        form.scroll.subviews.compactMap { $0 as? UITextField }.first { $0.accessibilityIdentifier == "form-field-\(key)" }
    }

    /// What people see or hear in `view`.
    private func words(in view: UIView) -> [String] {
        [(view as? UILabel)?.text, (view as? UITextField)?.text, view.accessibilityLabel, view.accessibilityValue].compactMap { $0 } + view.subviews.flatMap(words)
    }

    private func host(_ cloud: EndpointsCloud) async throws -> (Session, UINavigationController) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "plugin-endpoints",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "endpoints-\(UUID().uuidString.prefix(8).lowercased())")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Acme")
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let navigation = UINavigationController(rootViewController: UIViewController())
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor [context] in
            _ = context
            window.isHidden = true
            previous?.makeKey()
            await session.engine.stop()
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        await session.engine.start()
        return (session, navigation)
    }

    private func until(_ what: String, seconds: Int = 10, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(30)) }
        XCTAssertTrue(condition(), what, file: file, line: line)
    }
}
#endif
