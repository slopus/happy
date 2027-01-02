import HappyTestSupport
import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Happy Cloud server's plugins (happy-cluster API.md, "Plugins"): the
/// catalog by name, the team's installations with what each still needs,
/// and the writes that change them.
final class PluginsTests: XCTestCase {
    static let catalog = #"""
    {"plugins":[
      {"id":"linear","name":"Linear","description":"Issues.","version":"0.2.0","image":null,"tools":[],
       "auth":{"required":false,"methods":[]}},
      {"id":"github","name":"GitHub","description":"Repositories, issues and pull requests.","version":"1.0.0",
       "image":{"digest":"ab12","mime":"image/png","thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"},
       "tools":[{"name":"list_repos","summary":"Lists repositories."},{"name":"get_issue"}],
       "auth":{"required":true,"methods":[
         {"id":"install","label":"Install the GitHub App","type":"oauth","scopes":["repo"]},
         {"id":"token","label":"Personal access token","type":"fields","fields":[
           {"key":"token","label":"Token","help":"From github.com/settings/tokens.","required":true,"secret":true,"multiline":false}]},
         {"id":"later","label":"Something newer","type":"passkey"}]}},
      {"name":"No ID"}
    ]}
    """#

    static let installations = #"""
    {"installations":[
      {"id":"i1","plugin":"github","pluginName":"GitHub","ordinal":1,"label":null,"status":"active","reason":null,
       "authMethod":"token","toolPrefix":"plugin_github_","image":{"digest":"ab12","mime":"image/png","thumbhash":null},"available":true},
      {"id":"i2","plugin":"github","pluginName":"GitHub","ordinal":2,"label":"Acme","status":"not_configured","reason":"method_unavailable",
       "authMethod":"install","toolPrefix":"plugin_github_2_","image":null,"available":true},
      {"id":"i3","plugin":"github","pluginName":"GitHub","ordinal":3,"label":null,"status":"not_configured","reason":null,
       "authMethod":null,"toolPrefix":"plugin_github_3_","image":null,"available":true},
      {"id":"i4","plugin":"jira","pluginName":null,"ordinal":1,"label":null,"status":"active","reason":null,
       "authMethod":null,"toolPrefix":"plugin_jira_","image":null,"available":false}
    ]}
    """#

    func testACloudServerListsPluginsUnderArtifacts() throws {
        let json = #"{"cursor":"c","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[],"surfaces":[]}"#
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(json.utf8))
        let cloud = SidebarRows.make(desktop, settings: [:], plugins: true).prefix(4).map(\.id)
        XCTAssertEqual(Array(cloud.prefix(2)), ["direct:artifacts", "direct:plugins"])
        XCTAssertFalse(SidebarRows.make(desktop, settings: [:]).contains { $0.targetKind == "plugins" }, "a computer listed plugins")
    }

    /// The row follows the cloud server's `capabilities.plugins`: shown
    /// once health says so, kept for a relaunch away from the server, and
    /// gone once the server stops saying so. A server that doesn't say, as
    /// deployed before plugins, never shows it; nor does a computer.
    func testThePluginsRowFollowsTheServersCapability() async throws {
        let directory = TestScratch.directory.appendingPathComponent("plugins-row-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        @Sendable func lists(_ snapshot: HomeSnapshot) -> Bool { snapshot.allRows.contains { $0.targetKind == "plugins" } }
        let transport = TeamFixture()
        await transport.setHealth(#"{"ready":true,"capabilities":{"vaults":true,"plugins":true}}"#)
        let engine = SyncEngine(client: AgentClient(transport: transport, token: "t"), directory: directory, cloud: true)
        await engine.start()
        _ = try await wait(engine) { $0.live && lists($0) }
        await engine.stop()

        await transport.configure(online: false)
        let relaunched = SyncEngine(client: AgentClient(transport: transport, token: "t"), directory: directory, cloud: true)
        await relaunched.start()
        let kept = try await wait(relaunched) { $0.loaded }
        XCTAssertTrue(lists(kept), "the row waited for the server")
        await relaunched.stop()

        await transport.configure(online: true)
        await transport.setHealth(#"{"ready":true,"capabilities":{"vaults":true}}"#)
        let withdrawn = SyncEngine(client: AgentClient(transport: transport, token: "t"), directory: directory, cloud: true)
        await withdrawn.start()
        _ = try await wait(withdrawn) { $0.live && !lists($0) }
        await withdrawn.stop()

        let computer = SyncEngine(client: AgentClient(transport: transport, token: "t"), directory: nil)
        await transport.setHealth(#"{"ready":true,"capabilities":{"plugins":true}}"#)
        await computer.start()
        let live = try await wait(computer) { $0.live }
        XCTAssertFalse(lists(live), "a computer's plugins aren't these")
        await computer.stop()
    }

    private struct Timeout: Error {}
    private func wait(_ engine: SyncEngine, _ predicate: @escaping @Sendable (HomeSnapshot) -> Bool) async throws -> HomeSnapshot {
        try await withThrowingTaskGroup(of: HomeSnapshot.self) { group in
            group.addTask {
                for await snapshot in await engine.snapshots() where predicate(snapshot) { return snapshot }
                throw Timeout()
            }
            group.addTask { try await Task.sleep(for: .seconds(4)); throw Timeout() }
            defer { group.cancelAll() }
            return try await group.next()!
        }
    }

    func testTheCatalogIsByNameAndKeepsWhatItCanRead() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, Self.catalog)
        await server.answer("GET /v0/plugins/installations", 200, Self.installations)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        XCTAssertEqual(catalog.plugins.map(\.id), ["github", "linear"], "an entry without an ID was kept, or the order isn't by name")
        XCTAssertTrue(catalog.canManage, "installations were readable, so the reader manages")
        let github = try XCTUnwrap(catalog.plugin("github"))
        XCTAssertEqual(github.image?.path, "/v0/plugins/images/ab12")
        XCTAssertEqual(github.tools, [.init(name: "list_repos", summary: "Lists repositories."), .init(name: "get_issue", summary: "")])
        XCTAssertEqual(github.authMethods, [
            .oauth(id: "install", label: "Install the GitHub App", scopes: ["repo"]),
            .fields(id: "token", label: "Personal access token", fields: [
                .init(key: "token", label: "Token", help: "From github.com/settings/tokens.", required: true, secret: true)]),
        ], "a method of a kind this build doesn't know was offered")
        XCTAssertTrue(github.authRequired)
    }

    func testEachInstallationSaysWhatItNeeds() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, Self.catalog)
        await server.answer("GET /v0/plugins/installations", 200, Self.installations)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        let installations = try XCTUnwrap(catalog.installations)
        XCTAssertEqual(installations.map(\.title), ["GitHub", "GitHub · Acme", "GitHub", "jira"])
        XCTAssertEqual(installations.map(\.status), [.active, .methodUnavailable, .notConfigured, .active])
        XCTAssertEqual(installations.map(\.isSignedIn), [true, false, false, false])
        let methods = try XCTUnwrap(catalog.plugin("github")).authMethods
        XCTAssertEqual(installations.map(catalog.setup), [.ready, .signIn(methods), .signIn(methods), .unavailable])
        XCTAssertEqual(catalog.installations(of: "github").map(\.id), ["i1", "i2", "i3"])
        XCTAssertEqual(catalog.name(of: "jira"), "jira", "a plugin the server no longer offers is named by its ID")
    }

    func testAMemberWhoCantReadInstallationsCantManage() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, Self.catalog)
        await server.answer("GET /v0/plugins/installations", 403, #"{"error":"This needs the mcp.manage permission.","code":"forbidden"}"#)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        XCTAssertNil(catalog.installations)
        XCTAssertFalse(catalog.canManage)
        XCTAssertEqual(catalog.plugins.count, 2)

        await server.answer("GET /v0/plugins/installations", 200, #"{"installations":[],"canManage":false}"#)
        let readable = try await AgentClient(transport: server, token: "t").pluginCatalog()
        XCTAssertEqual(readable.installations, [])
        XCTAssertFalse(readable.canManage, "the server's own canManage decides once it says")
    }

    func testInstallSendsThePluginAndAnswersTheInstallation() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/plugins/installations", 201, #"""
        {"installation":{"id":"i9","plugin":"github","pluginName":"GitHub","ordinal":4,"label":null,"status":"not_configured","reason":null,"authMethod":null,"toolPrefix":"plugin_github_4_","image":null,"available":true}}
        """#)
        let installation = try await AgentClient(transport: server, token: "t").installPlugin("github")
        XCTAssertEqual(installation.id, "i9")
        XCTAssertEqual(installation.status, .notConfigured)
        let bodies = await server.rawBodies
        XCTAssertEqual(bodies.last, .object(["plugin": .string("github")]))
        _ = try await AgentClient(transport: server, token: "t").installPlugin("github", private: true)
        let own = await server.rawBodies
        XCTAssertEqual(own.last, .object(["plugin": .string("github"), "private": .bool(true)]))
    }

    func testRefusedFieldsSayWhatIsWrongWithEach() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/plugins/installations/i3/configure", 422,
                            #"{"code":"invalid_fields","error":"GitHub refused the token.","fields":{"token":"GitHub didn’t accept this token."}}"#)
        let client = AgentClient(transport: server, token: "t")
        do {
            _ = try await client.configurePluginInstallation("i3", method: "token", values: ["token": "ghp_bad"])
            XCTFail("a refused token was taken")
        } catch let refusal as PluginFieldsRefusal {
            XCTAssertEqual(refusal, PluginFieldsRefusal(message: "GitHub refused the token.", fields: ["token": "GitHub didn’t accept this token."]))
        }
        let bodies = await server.rawBodies
        XCTAssertEqual(bodies.last, .object(["method": .string("token"), "values": .object(["token": .string("ghp_bad")])]))

        await server.answer("POST /v0/plugins/installations/i3/configure", 400, #"{"code":"invalid","error":"A method of another kind."}"#)
        do {
            _ = try await client.configurePluginInstallation("i3", method: "install", values: [:])
            XCTFail("a refusal was taken")
        } catch let error as AgentClientError {
            XCTAssertEqual(error, .status(400, code: "invalid", message: "A method of another kind."))
        }
    }

    /// Remote MCP: a URL whose server signs people in names the sign-in that
    /// continues the form, which is never offered to pick by itself.
    func testAServerThatSignsPeopleInGoesOnWithItsSignIn() async throws {
        let server = ProvidersServer()
        let path = "POST /v0/plugins/installations/i4/configure"
        await server.answer(path, 409, #"{"code":"sign_in_required","error":"This server signs people in: continue by signing in.","method":"sign_in"}"#)
        let client = AgentClient(transport: server, token: "t")
        do {
            _ = try await client.configurePluginInstallation("i4", method: "server", values: ["url": "https://mcp.example.com/mcp"])
            XCTFail("a sign-in was skipped")
        } catch let next as PluginSignInRequired {
            XCTAssertEqual(next, PluginSignInRequired(method: "sign_in"))
        }
        await server.answer(path, 409, #"{"code":"conflict","error":"Busy.","method":"sign_in"}"#)
        do {
            _ = try await client.configurePluginInstallation("i4", method: "server", values: [:])
            XCTFail("a refusal was taken")
        } catch let error as AgentClientError {
            XCTAssertEqual(error, .status(409, code: "conflict", message: "Busy."))
        }
        let methods = try JSONDecoder().decode([PluginAuthMethod].self, from: Data(#"""
        [{"type":"oauth","id":"sign_in","label":"Sign in","scopes":[],"after":"server"},{"type":"fields","id":"server","label":"Server","fields":[]}]
        """#.utf8))
        XCTAssertEqual(methods.map(\.after), ["server", nil])
        let plugin = Plugin(id: "mcp", name: "Remote MCP", authMethods: methods)
        XCTAssertEqual(plugin.orderedMethods.map(\.id), ["server"])
    }

    func testAFieldsKindIsTextUnlessItIsAnEndpoint() throws {
        let fields = try JSONDecoder().decode([PluginAuthMethod.Field].self, from: Data(#"""
        [{"key":"secret_id","label":"Endpoint","required":true,"kind":"endpoint"},{"key":"url","label":"URL"},{"key":"a","kind":"text"},{"key":"b","kind":"color"},{"key":"c","kind":7}]
        """#.utf8))
        XCTAssertEqual(fields.map(\.kind), [.endpoint, .text, .text, .text, .text])
        XCTAssertEqual(fields[0], .init(key: "secret_id", label: "Endpoint", required: true, kind: .endpoint))
    }

    func testEndpointOptionsSayHowEachIsReachedAndWhyOneCantBePicked() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins/endpoint-options?owner=team", 200, #"""
        {"options":[
          {"secretId":"s1","name":"Office Prometheus","host":"prometheus.tunnel","port":443,"owner":"team","tunnel":{"id":"t1","name":"Office","online":true},"usable":true,"reason":null},
          {"secretId":"s2","name":"Lab","host":"lab.tunnel","port":9090,"owner":"team","tunnel":{"id":"t2","name":"Lab","online":false},"usable":true,"reason":null},
          {"secretId":"s3","name":"","host":"metrics.example.com","port":443,"owner":"team","tunnel":null,"usable":true,"reason":null},
          {"name":"No secret","host":"x"},
          {"secretId":"s4","name":"Mine","host":"me.example.com","port":443,"owner":"me","tunnel":null,"usable":false,"reason":"personal"},
          {"secretId":"s5","name":"Wide","host":"*.example.com","port":443,"owner":"team","tunnel":null,"usable":false,"reason":"several_hosts"},
          {"secretId":"s6","name":"Gone","host":"gone.tunnel","port":443,"owner":"team","tunnel":{"id":"t3","name":"Old","online":false},"usable":false,"reason":"tunnel_removed"},
          {"secretId":"s7","name":"Later","host":"later.tunnel","port":443,"owner":"team","tunnel":null,"usable":false,"reason":"a_new_one"}]}
        """#)
        let listed = try await AgentClient(transport: server, token: "t").pluginEndpoints(own: false)
        let options = try XCTUnwrap(listed)
        XCTAssertEqual(options, [
            .init(id: "s1", name: "Office Prometheus", host: "prometheus.tunnel", tunnel: .init(name: "Office", online: true)),
            .init(id: "s2", name: "Lab", host: "lab.tunnel", port: 9090, tunnel: .init(name: "Lab", online: false)),
            .init(id: "s3", name: "metrics.example.com", host: "metrics.example.com"),
            .init(id: "s4", name: "Mine", host: "me.example.com", reason: .personal),
            .init(id: "s5", name: "Wide", host: "*.example.com", reason: .severalHosts),
            .init(id: "s6", name: "Gone", host: "gone.tunnel", tunnel: .init(name: "Old", online: false), reason: .tunnelRemoved),
            .init(id: "s7", name: "Later", host: "later.tunnel", reason: .other),
        ], "the server's order, without the entry that names no secret")
        XCTAssertEqual(options.prefix(4).map(\.usable), [true, true, true, false], "an offline tunnel stays selectable")
        XCTAssertEqual(options.prefix(2).map(\.address), ["prometheus.tunnel", "lab.tunnel:9090"])
        XCTAssertEqual(options.filter { $0.matches("office prom") }.map(\.id), ["s1"])
        XCTAssertEqual(options.filter { $0.matches("9090") }.map(\.id), ["s2"])
        XCTAssertEqual(options.filter { $0.matches(" ") }.count, options.count)
    }

    func testAServerWithoutTheEndpointListHasNone() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        let missing = try await client.pluginEndpoints(own: true)
        XCTAssertNil(missing, "404: the field is typed")
        let asked = await server.routes
        XCTAssertEqual(asked, ["GET /v0/plugins/endpoint-options?owner=me"])
        await server.answer("GET /v0/plugins/endpoint-options?owner=me", 200, #"{"options":[]}"#)
        let empty = try await client.pluginEndpoints(own: true)
        XCTAssertEqual(empty, [], "an empty list is not a missing one")
        await server.answer("GET /v0/plugins/endpoint-options?owner=me", 500, #"{"error":"Boom.","code":"internal"}"#)
        do {
            _ = try await client.pluginEndpoints(own: true)
            XCTFail("a failed read was taken for an answer")
        } catch let error as AgentClientError { XCTAssertEqual(error.status, 500) }
    }

    func testAnInstallationSaysWhatItIsSetUpWith() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        await server.answer("GET /v0/plugins/installations/i1", 200, #"{"installation":{"id":"i1","plugin":"prometheus"},"connections":[],"endpoints":{"secret_id":"s1"},"values":{"base_path":"/prometheus"}}"#)
        let set = try await client.currentPluginSetup("i1")
        XCTAssertEqual(set, ["secret_id": "s1", "base_path": "/prometheus"])
        await server.answer("GET /v0/plugins/installations/i1", 200, #"{"installation":{"id":"i1","plugin":"prometheus"},"connections":[]}"#)
        let older = try await client.currentPluginSetup("i1")
        XCTAssertEqual(older, [:])
        await server.answer("GET /v0/plugins/installations/i1", 500, #"{"error":"Boom.","code":"internal"}"#)
        do {
            _ = try await client.currentPluginSetup("i1")
            XCTFail("a failed read was taken for nothing set, which would clear it")
        } catch let error as AgentClientError { XCTAssertEqual(error.status, 500) }
    }

    func testConnectTakesOnlyAnHttpsPage() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        await server.answer("POST /v0/plugins/installations/i3/connect", 200, #"{"authorizeUrl":"https://github.com/apps/happy/installations/new?state=s"}"#)
        let url = try await client.connectPluginInstallation("i3", method: "install")
        XCTAssertEqual(url.absoluteString, "https://github.com/apps/happy/installations/new?state=s")
        await server.answer("POST /v0/plugins/installations/i3/connect", 200, #"{"authorizeUrl":"javascript:alert(1)"}"#)
        do {
            _ = try await client.connectPluginInstallation("i3", method: "install")
            XCTFail("a page that isn't https was taken")
        } catch let error as AgentClientError {
            XCTAssertEqual(error, .invalidResponse)
        }
    }

    func testRemovingOneAlreadyGoneCountsAsRemoved() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        try await client.removePluginInstallation("gone")
        await server.answer("DELETE /v0/plugins/installations/i1", 500, #"{"code":"internal","error":"Boom."}"#)
        do {
            try await client.removePluginInstallation("i1")
            XCTFail("a failed removal counted as removed")
        } catch let error as AgentClientError {
            XCTAssertEqual(error.status, 500)
        }
    }
}
