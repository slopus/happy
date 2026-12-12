import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// An installation's configuration step (happy-cluster
/// `hc_plugins::configuration`): the statuses, the screen a plugin draws,
/// and the answer and cancel that end it. The screen below is what
/// GitHub Custom App's pick screen compiles to (`hc_genui::compile_entry`).
final class PluginConfigurationTests: XCTestCase {
    static let screen = #"""
    {"genuiRender":1,"compiler":"1.0.0","fallback":"Pick the GitHub organization or account to connect.","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","text","account-41","account-42"]},"card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.title"]},"card.title":{"type":"text","props":{"spans":[{"text":"Choose what to connect"}],"role":"title"}},"text":{"type":"text","props":{"spans":[{"text":"Pick the GitHub organization or account this installation connects. Install the plugin again to connect another."}],"role":"body"}},"account-41":{"type":"button","props":{"label":"acme","action":{"input":{"githubInstallationId":41},"name":"connect_account","type":"tool"},"icon":"users","variant":"secondary"}},"account-42":{"type":"button","props":{"label":"octocat","action":{"input":{"githubInstallationId":42},"name":"connect_account","type":"tool"},"icon":"user","variant":"secondary"}}}}
    """#

    static func installation(_ status: String, id: String = "g1") -> String {
        #"{"id":"\#(id)","plugin":"githubcustom","pluginName":"GitHub Custom App","ordinal":1,"label":null,"status":"\#(status)","reason":null,"authMethod":"install","toolPrefix":"plugin__githubcustom__","image":null,"available":true}"#
    }

    static func detail(_ status: String, configuration: String) -> String {
        #"{"installation":\#(installation(status)),"configuration":\#(configuration),"connections":[],"toolClasses":{},"canManage":true}"#
    }

    static let catalog = #"""
    {"plugins":[{"id":"githubcustom","name":"GitHub Custom App","description":"","version":"1.0.0","image":null,"tools":[],
      "auth":{"required":true,"methods":[{"id":"install","label":"Install the GitHub App","type":"oauth","scopes":[]}]},
      "install":{"state":"needsSetup","installationId":"g1"}}]}
    """#

    func testTheNewStatusesReadAsAStepLeftNotAsNotConfigured() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, Self.catalog)
        let statuses = ["configuration_needed", "submitting", "configuration_failed", "active", "not_configured"]
        let listed = statuses.enumerated().map { Self.installation($0.element, id: "g\($0.offset + 1)") }.joined(separator: ",")
        await server.answer("GET /v0/plugins/installations", 200, #"{"installations":[\#(listed)],"canManage":true}"#)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        let installations = try XCTUnwrap(catalog.installations)
        XCTAssertEqual(installations.map(\.status), [.configurationNeeded, .submitting, .configurationFailed, .active, .notConfigured])
        XCTAssertEqual(installations.map(\.isConfiguring), [true, true, true, false, false])
        XCTAssertEqual(installations.map(\.isSignedIn), [false, false, false, true, false], "only an active installation serves")
        let methods = try XCTUnwrap(catalog.plugin("githubcustom")).authMethods
        XCTAssertEqual(installations.map(catalog.setup), [.configure, .configure, .configure, .ready, .signIn(methods)])
        XCTAssertTrue(catalog.isSetUp("githubcustom"), "g4 is active")
    }

    func testTheStatusFactSaysWhichStepIsLeft() throws {
        let plugin = try JSONDecoder().decode([String: [Plugin]].self, from: Data(Self.catalog.utf8))["plugins"]![0]
        func status(_ status: PluginInstallation.Status) -> PluginFact? {
            let catalog = PluginCatalog(plugins: [plugin], installations: [PluginInstallation(id: "g1", pluginId: "githubcustom", status: status)], canManage: true)
            return catalog.facts(plugin).first { $0.caption == "STATUS" }
        }
        XCTAssertEqual(status(.configurationNeeded), PluginFact(caption: "STATUS", value: "Needs setup", detail: "one more step", tone: .warning))
        XCTAssertEqual(status(.submitting), PluginFact(caption: "STATUS", value: "Connecting", detail: "finishing setup"))
        XCTAssertEqual(status(.configurationFailed), PluginFact(caption: "STATUS", value: "Setup failed", detail: "try again", tone: .warning))
        XCTAssertEqual(status(.notConfigured), PluginFact(caption: "STATUS", value: "Needs setup", detail: "not connected yet", tone: .warning))
        let catalog = PluginCatalog(plugins: [plugin], installations: [PluginInstallation(id: "g1", pluginId: "githubcustom", status: .submitting)], canManage: true)
        XCTAssertEqual(catalog.action(plugin), .configure, "a running answer still opens its step, where it shows progress")
    }

    func testAnInstallationReadsWithItsScreen() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins/installations/g1", 200, Self.detail("configuration_needed", configuration: #"""
        {"screen":\#(Self.screen),"error":"GitHub no longer lists that account.","submission":{"id":"s1","element":"account-41","userId":"u1","startedAt":1765500000000}}
        """#))
        let detail = try await AgentClient(transport: server, token: "t").pluginInstallation("g1")
        XCTAssertEqual(detail.installation.status, .configurationNeeded)
        let configuration = try XCTUnwrap(detail.configuration)
        XCTAssertEqual(configuration.error, "GitHub no longer lists that account.")
        XCTAssertEqual(configuration.submission, .init(id: "s1", element: "account-41", userId: "u1", startedAt: 1765500000000))
        let screen = try XCTUnwrap(configuration.screen)
        XCTAssertEqual(screen.fallback, "Pick the GitHub organization or account to connect.")
        let tree = try XCTUnwrap(screen.tree(), "the screen draws")
        var buttons: [(String, GenUIButton)] = []
        func walk(_ node: GenUINode) {
            switch node.kind {
            case .button(let button): buttons.append((node.key, button))
            case .box(_, let children): children.forEach(walk)
            default: break
            }
        }
        walk(tree)
        XCTAssertEqual(buttons.map(\.0), ["account-41", "account-42"])
        XCTAssertEqual(buttons.map(\.1.label), ["acme", "octocat"])
        XCTAssertEqual(buttons.map(\.1.icon), ["users", "user"])
        XCTAssertEqual(buttons[0].1.action, .tool(name: "connect_account", input: .object(["githubInstallationId": .number(41)])))
        XCTAssertTrue(buttons.allSatisfy { PluginConfiguration.submits($0.1.action) })

        await server.answer("GET /v0/plugins/installations/g1", 200, Self.detail("active", configuration: "null"))
        let done = try await AgentClient(transport: server, token: "t").pluginInstallation("g1")
        XCTAssertEqual(done.installation.status, .active)
        XCTAssertNil(done.configuration)
    }

    /// A screen of its own is drawn on the page, never a card in a card:
    /// a root card loses its frame and keeps everything in it.
    func testARootCardIsDrawnBare() throws {
        let screen = try XCTUnwrap(GenUIRenderDocument.parse(Data(Self.screen.utf8)))
        let tree = try XCTUnwrap(screen.tree())
        guard case .box(let card, let children) = tree.kind else { return XCTFail("the root isn't a box") }
        XCTAssertEqual(card.role, .card)
        let bare = tree.bare
        guard case .box(let plain, let kept) = bare.kind else { return XCTFail("the bare root isn't a box") }
        XCTAssertEqual(plain.role, .plain)
        XCTAssertEqual(plain.gap, card.gap)
        XCTAssertEqual(kept, children)
        XCTAssertEqual(bare.key, tree.key)
        let row = try XCTUnwrap(children.last)
        XCTAssertEqual(row.bare, row, "only a card loses its frame")
    }

    /// Only a configuration screen runs a `tool` action, as its answer;
    /// while one runs, its buttons are disabled.
    func testOnlyTheConfigurationScreenRunsAToolAction() {
        let tool = GenUIAction.tool(name: "connect_account", input: .object([:]))
        XCTAssertTrue(GenUIHost.configuration(answering: true).enables(tool))
        XCTAssertFalse(GenUIHost.configuration(answering: false).enables(tool))
        XCTAssertFalse(GenUIHost.configuration(answering: true).enables(.message("hi")), "a screen has no agent to tell")
        XCTAssertTrue(GenUIHost.configuration(answering: true).enables(.copy("x")))
        XCTAssertFalse(GenUIHost(server: .cluster, origin: true, secretActions: true, plugins: true, actionResults: true).enables(tool),
                       "a tool action elsewhere stays undrawn as before")
        XCTAssertFalse(PluginConfiguration.submits(.open("https://github.com")))
    }

    func testAnAnswerSendsItsKeyUnderOneIdForEveryTry() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/plugins/installations/g1/configuration", inTurn: [
            (502, #"{"error":"Bad gateway.","code":"bad_gateway"}"#),
            (202, #"{"installation":\#(Self.installation("submitting"))}"#),
        ])
        let answer = PluginConfigurationAnswer(element: "account-41")
        XCTAssertNotNil(answer.id.wholeMatch(of: /[A-Za-z0-9_-]{1,64}/), "an ID the server takes")
        let installation = try await AgentClient(transport: server, token: "t").submitPluginConfiguration("g1", answer: answer, delays: [.zero])
        XCTAssertEqual(installation.status, .submitting)
        let bodies = await server.rawBodies
        XCTAssertEqual(bodies.count, 2, "a failed try was not tried again")
        let sent = JSONValue.object(["submissionId": .string(answer.id), "elementKey": .string("account-41")])
        XCTAssertEqual(bodies, [sent, sent], "a retry went under another ID, or sent values nobody entered")

        let withValues = PluginConfigurationAnswer(id: "press-2", element: "save", values: ["name": "acme"])
        _ = try await AgentClient(transport: server, token: "t").submitPluginConfiguration("g1", answer: withValues, delays: [])
        let last = await server.rawBodies.last
        XCTAssertEqual(last, .object(["submissionId": .string("press-2"), "elementKey": .string("save"), "values": .object(["name": .string("acme")])]))
    }

    func testARefusedAnswerIsNotTriedAgain() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        for (status, code) in [(409, "submitting"), (409, "configuration_not_needed"), (404, "no_element"), (400, "invalid")] {
            await server.answer("POST /v0/plugins/installations/g1/configuration", status, #"{"error":"No.","code":"\#(code)"}"#)
            let before = await server.routes.count
            do {
                _ = try await client.submitPluginConfiguration("g1", answer: PluginConfigurationAnswer(element: "account-41"), delays: [.zero, .zero])
                XCTFail("a \(status) \(code) was taken")
            } catch let error as AgentClientError {
                XCTAssertEqual(error, .status(status, code: code, message: "No."))
            }
            let after = await server.routes.count
            XCTAssertEqual(after - before, 1, "a \(code) refusal was sent again")
        }
    }

    func testCancelEndsTheStepWithoutAnAnswer() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        await server.answer("DELETE /v0/plugins/installations/g1/configuration", 200, #"{"installation":\#(Self.installation("not_configured"))}"#)
        let installation = try await client.cancelPluginConfiguration("g1")
        XCTAssertEqual(installation.status, .notConfigured)
        await server.answer("DELETE /v0/plugins/installations/g1/configuration", 409, #"{"error":"An answer is running.","code":"submitting"}"#)
        do {
            _ = try await client.cancelPluginConfiguration("g1")
            XCTFail("a cancel refused while an answer runs was taken")
        } catch let error as AgentClientError {
            XCTAssertEqual(error, .status(409, code: "submitting", message: "An answer is running."))
        }
        let routes = await server.routes
        XCTAssertEqual(routes, ["DELETE /v0/plugins/installations/g1/configuration", "DELETE /v0/plugins/installations/g1/configuration"])
    }
}
