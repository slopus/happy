import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Happy Cloud server's access policies as the phone reads them: words
/// and marks are read, what decides stays the JSON the server sent.
final class AccessPoliciesTests: XCTestCase {
    private static let schema = #"""
    {"kinds":[{"kind":"plugin","label":"Plugins","description":"","example":{"mode":"allow"}},{"kind":"computer","label":"Computers","description":"","example":{"mode":"allow"}}],"teams":[]}
    """#
    private static let old = #"{"kinds":[{"kind":"plugin","label":"Plugins","description":""},{"kind":"computer","label":"Computers","description":""}],"teams":[]}"#
    /// A category, keys and values this app has never heard of, some nested.
    private static let document = #"{"mode":"deny","targets":{"all":true,"except":{"moons":["io",null,2.5]}},"rules":[{"personal":true,"who":{"actor":"automata"},"when":[[1,[false]],{}]}],"zeal":""}"#
    private static let list = #"""
    {"policies":[
      {"id":"c1","category":"computer","description":"Everyone uses the build Macs","enabled":true,"mode":"allow","version":1,"document":{"mode":"allow"},"updatedBy":{"userId":"u1","agentId":null},"updatedAt":1766000000000},
      {"id":"m1","category":"moonbase","description":"Nobody opens the airlock","enabled":false,"mode":"deny","version":3,"document":\#(document),"updatedBy":{"userId":"u1","agentId":"a1"},"updatedAt":1766000000000,"someday":{"new":1}},
      {"id":"p1","category":"plugin","description":"GitHub for everyone","enabled":true,"mode":"allow","document":{"mode":"allow"}},
      {"description":"no id"}],
     "ignored":[{"id":"x1","category":"plugin","description":"Half a rule","reason":"rules: must be a list","document":null},
                {"id":"x2","category":"tide","description":"Newer","reason":"Unknown category","document":{"a":[{"b":null}]}}],
     "canChange":false}
    """#

    private func client(_ answers: [String: (Int, String)]) async -> (AgentClient, ProvidersServer) {
        let server = ProvidersServer()
        for (path, answer) in answers { await server.answer("GET \(path)", answer.0, answer.1) }
        return (AgentClient(transport: server, token: "t"), server)
    }

    private func value<Value: PolicyDocumentRead>(_ json: JSONValue?, as: Value.Type) -> Value? { json.flatMap { PolicyAnswer<Value>.read($0) }?.value }

    func testPoliciesAreFiledInTheServersWordsAndOrderAndAnUnknownCategoryShowsAfter() async throws {
        let (client, _) = await client(["/v0/policies": (200, Self.list), "/v0/policies/schema": (200, Self.schema)])
        let listAnswer = try await client.accessPolicies()
        let list = try XCTUnwrap(value(listAnswer, as: PolicyList.self))
        XCTAssertEqual(list.sections.map(\.title), ["Plugins", "Computers", "moonbase", nil])
        XCTAssertEqual(list.sections.map { $0.policies.map(\.id) }, [["p1"], ["c1"], ["m1"], ["x1", "x2"]])
        XCTAssertEqual(list.ignored.map(\.ignoredReason), ["rules: must be a list", "Unknown category"])
        XCTAssertNil(list.ignored[0].document, "null: the server can't read it either")
        let moon = list.policies[1]
        XCTAssertTrue(moon.denies)
        XCTAssertFalse(moon.enabled)
        XCTAssertEqual(moon.updatedBy, .init(userId: "u1", agentId: "a1"))
        XCTAssertEqual(moon.updatedAt, 1_766_000_000_000)
    }

    func testTheDocumentIsKeptAndShownUntouched() async throws {
        let (client, _) = await client(["/v0/policies": (200, Self.list)])
        let answer = try await client.accessPolicies()
        let sent = try JSONValue.decode(Data(Self.document.utf8))
        // As kept on the phone too: written out and read again.
        let kept = try JSONValue.decode(JSONEncoder().encode(try XCTUnwrap(answer)))
        for json in [answer, kept] {
            let list = try XCTUnwrap(value(json, as: PolicyList.self))
            XCTAssertEqual(try JSONValue.decode(Data(XCTUnwrap(list.policies[1].document).utf8)), sent, "the text shown is the whole document")
            XCTAssertEqual(list.ignored[1].document, """
            {
              "a": [
                {
                  "b": null
                }
              ]
            }
            """)
        }
    }

    /// Numbers in their own digits and keys in the server's order, from the
    /// server and from what the phone kept, on every route.
    func testNumbersAndTheOrderOfKeysAreTheServersOwn() async throws {
        let sent = #"{"z":12345678901234567890,"a":1.0,"m":[-0.10,1E+2,{"document":2.50,"b":[],"a":{}}],"s":"\u00e9 \"} [1.0]","n":9007199254740993}"#
        let shown = #"""
        {
          "z": 12345678901234567890,
          "a": 1.0,
          "m": [
            -0.10,
            1E+2,
            {
              "document": 2.50,
              "b": [],
              "a": {}
            }
          ],
          "s": "\u00e9 \"} [1.0]",
          "n": 9007199254740993
        }
        """#
        let policy = #"{"id":"p1","category":"plugin","description":"Exact","updatedAt":1766000000000,"document":\#(sent)}"#
        let (client, _) = await client([
            "/v0/policies": (200, #"{"policies":[\#(policy)],"ignored":[{"id":"x1","description":"","reason":"No.","document":\#(sent)}]}"#),
            "/v0/policies/p1": (200, #"{"policy":\#(policy)}"#), "/v0/policies/schema": (200, Self.schema),
            "/v0/policies/applicable?kind=plugin&id=i1": (200, #"{"tools":[],"policies":[{"policy":\#(policy),"effect":"allow","appliesToYou":true}],"outcomes":[]}"#),
        ])
        let (list, page, ignored, applying) = (try await client.accessPolicies(), try await client.accessPolicy("p1"),
                                              try await client.accessPolicy("x1", ignored: true), try await client.applicablePolicies(installation: "i1"))
        for keep in [false, true] {
            func answer(_ json: JSONValue?) throws -> JSONValue { keep ? try JSONValue.decode(XCTUnwrap(json).encoded()) : try XCTUnwrap(json) }
            let read = try XCTUnwrap(value(answer(list), as: PolicyList.self))
            XCTAssertEqual(read.policies[0].document, shown)
            XCTAssertEqual(read.policies[0].updatedAt, 1_766_000_000_000)
            XCTAssertEqual(read.ignored[0].document, shown)
            XCTAssertEqual(try value(answer(page), as: PolicyPage.self)?.policy.document, shown)
            XCTAssertEqual(try value(answer(ignored), as: PolicyPage.self)?.policy.document, shown)
            XCTAssertEqual(try value(answer(applying), as: ApplicablePolicies.self)?.policies[0].policy.document, shown)
        }
    }

    func testTextThatIsntJSONIsRefused() {
        for text in ["", "{", "[1,]", "{\"a\"}", "{\"a\":1,}", "\"a", "01", "nul", "1 2", "{a:1}"] {
            XCTAssertThrowsError(try JSONText.parse(Data(text.utf8)), text)
        }
        XCTAssertEqual(try JSONText.parse(Data(" [ 1.0 , true ] ".utf8)), .array([.token("1.0"), .token("true")]))
    }

    /// A server from before `document`: descriptions, and no JSON.
    func testAnOlderServersPoliciesShowWithoutJSON() async throws {
        let (client, _) = await client(["/v0/policies/schema": (200, Self.old),
            "/v0/policies": (200, #"{"policies":[{"id":"p1","targets":{"kind":"plugin","all":true},"description":"GitHub","mode":"deny","enabled":true,"rules":[]}],"canChange":true}"#)])
        let listAnswer = try await client.accessPolicies()
        let list = try XCTUnwrap(value(listAnswer, as: PolicyList.self))
        XCTAssertEqual(list.sections.map(\.title), ["Plugins"], "filed by its targets")
        XCTAssertNil(list.policies[0].document)
        XCTAssertTrue(list.policies[0].denies)
    }

    func testARefusalAnAbsenceAndAFailureAreToldApart() async throws {
        let (refused, _) = await client(["/v0/policies": (403, #"{"error":"No."}"#), "/v0/policies/p1": (403, #"{"error":"No."}"#)])
        let (list, page) = (try await refused.accessPolicies(), try await refused.accessPolicy("p1"))
        XCTAssertEqual(list.flatMap { PolicyAnswer<PolicyList>.read($0) }, .forbidden)
        XCTAssertEqual(page.flatMap { PolicyAnswer<PolicyPage>.read($0) }, .forbidden)
        let (none, _) = await client([:])
        let absent = try await none.accessPolicies()
        XCTAssertNil(absent)
        let (broken, _) = await client(["/v0/policies": (500, "{}")])
        do { _ = try await broken.accessPolicies(); XCTFail("a failure is no answer") } catch {}
    }

    func testAPolicysPage() async throws {
        let (client, _) = await client(["/v0/policies/schema": (200, Self.schema), "/v0/policies": (200, Self.list),
                                        "/v0/policies/c1": (200, #"{"policy":{"id":"c1","category":"computer","description":"New words","document":{"k":1}},"canChange":false}"#)])
        let pageAnswer = try await client.accessPolicy("c1")
        let page = try XCTUnwrap(value(pageAnswer, as: PolicyPage.self))
        XCTAssertEqual(page.policy.description, "New words")
        XCTAssertEqual(page.category, "Computers")
        let ignoredAnswer = try await client.accessPolicy("x2", ignored: true)
        let ignored = try XCTUnwrap(value(ignoredAnswer, as: PolicyPage.self))
        XCTAssertEqual(ignored.policy.ignoredReason, "Unknown category")
        XCTAssertEqual(ignored.category, "tide")
        let gone = try await client.accessPolicy("nope")
        XCTAssertNil(gone)
    }

    private static let applicable = #"""
    {"subject":{"kind":"plugin","id":"i 1","plugin":"github","label":"GitHub","tool":null,"toolClass":null},
     "tools":[{"name":"get_file","class":"read"},{"name":"merge_pull_request","class":"destructive"},{"name":"list_merges","class":"read"}],
     "policies":[{"policy":{"id":"p1","category":"plugin","description":"GitHub for everyone","document":{"mode":"allow"},"mode":"allow"},"effect":"allow","appliesToYou":true},
                 {"policy":{"id":"p2","category":"plugin","description":"By code","document":{"code":"x"}},"effect":"on_use","appliesToYou":false}],
     "outcomes":[]}
    """#

    func testWhatAppliesToAnInstallationAndItsTools() async throws {
        let base = "/v0/policies/applicable?kind=plugin&id=i%201"
        let (client, _) = await client([
            "/v0/policies/schema": (200, Self.schema), base: (200, Self.applicable),
            base + "&tool=merge_pull_request": (200, #"""
            {"subject":{},"tools":[],"policies":[],"outcomes":[
              {"id":"agents","label":"Your agents","status":"allowed","message":null,"policyIds":["p1"]},
              {"id":"chief_of_staff","label":"Your Chief of Staff","status":"denied","message":"Ask first.","policyIds":[]},
              {"id":"later","label":"Later","status":"on_use"},{"id":"new","label":"New","status":"after_lunch"}]}
            """#),
        ])
        let pluginAnswer = try await client.applicablePolicies(installation: "i 1")
        let plugin = try XCTUnwrap(value(pluginAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(plugin.policies.map(\.effect), [.allowed, .onUse])
        XCTAssertEqual(plugin.policies.map(\.appliesToYou), [true, false])
        XCTAssertEqual(plugin.policies[1].policy.document, "{\n  \"code\": \"x\"\n}")
        XCTAssertEqual(plugin.tools(matching: "MERGE").map(\.name), ["merge_pull_request", "list_merges"])
        XCTAssertEqual(plugin.tools(matching: "merge  pull").map(\.name), ["merge_pull_request"])
        XCTAssertEqual(plugin.tools(matching: " ").count, 3)
        let toolAnswer = try await client.applicablePolicies(installation: "i 1", tool: "merge_pull_request")
        let tool = try XCTUnwrap(value(toolAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(tool.outcomes.map(\.status), [.allowed, .denied, .onUse, .other("after_lunch")])
        XCTAssertEqual(tool.outcomes.map(\.message), [nil, "Ask first.", nil, nil])
    }

    /// A plugin that can't list its tools right now isn't one without the tool; another failure is none of these.
    func testAPluginThatCantListItsToolsIsToldApart() async throws {
        let path = "/v0/policies/applicable?kind=plugin&id=i1&tool=x"
        let (client, server) = await client(["/v0/policies/schema": (200, Self.schema), path: (502, #"{"error":"GitHub did not answer.","code":"provider_unavailable"}"#)])
        let answer = try await client.applicablePolicies(installation: "i1", tool: "x")
        XCTAssertEqual(answer.flatMap { PolicyAnswer<ApplicablePolicies>.read($0) }, .toolsUnavailable)
        await server.answer("GET \(path)", 502, "{}")
        do { _ = try await client.applicablePolicies(installation: "i1", tool: "x"); XCTFail("a gateway's failure is no answer") } catch {}
    }

    /// Without a tool asked about, the installation's policies still show.
    func testAPluginThatCantListItsToolsStillHasItsPolicies() async throws {
        let (client, _) = await client([
            "/v0/policies/schema": (200, Self.schema), "/v0/policies/applicable?kind=plugin&id=i1": (502, #"{"code":"provider_unavailable"}"#),
            "/v0/policies?kind=plugin&id=i1": (200, #"{"policies":[{"id":"p1","category":"plugin","description":"GitHub","document":{"n":1.0}}]}"#),
        ])
        let answer = try await client.applicablePolicies(installation: "i1")
        let plugin = try XCTUnwrap(value(answer, as: ApplicablePolicies.self))
        XCTAssertEqual(plugin.policies.map(\.policy.document), ["{\n  \"n\": 1.0\n}"])
        XCTAssertTrue(plugin.tools.isEmpty)
    }

    /// What a real server answers (happy-cluster's own samples).
    func testARealServersAnswers() async throws {
        func sample(_ name: String) throws -> String {
            try String(contentsOf: XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures/Policies")), encoding: .utf8)
        }
        let base = "/v0/policies/applicable?kind=plugin&id=i1"
        let (client, _) = await client([
            "/v0/policies": (200, try sample("list")), "/v0/policies/schema": (200, try sample("schema")), base: (200, try sample("applicable-installation")),
            base + "&tool=owner": (200, try sample("applicable-tool-owner")), base + "&tool=code": (200, try sample("applicable-tool-on-use")),
        ])
        let raw = try JSONValue.decode(Data(sample("list").utf8))
        let listAnswer = try await client.accessPolicies()
        let list = try XCTUnwrap(value(listAnswer, as: PolicyList.self))
        XCTAssertEqual(list.policies.count, 32)
        XCTAssertEqual(try list.policies.map { try JSONValue.decode(Data(XCTUnwrap($0.document).utf8)) }, raw["policies"]?.arrayValue?.compactMap { $0["document"] }, "every document as sent")
        XCTAssertEqual(list.sections.prefix(5).map(\.title), ["Computers", "Repositories", "Vaults", "Plugins", "Secrets"])
        XCTAssertEqual(list.sections.flatMap(\.policies).count, 33)
        XCTAssertNil(list.sections.last?.title)
        XCTAssertGreaterThan(try XCTUnwrap(list.ignored.first?.ignoredReason).count, 300)
        XCTAssertNil(list.policies[0].updatedBy, "nobody: the server's own")
        let pluginAnswer = try await client.applicablePolicies(installation: "i1")
        let plugin = try XCTUnwrap(value(pluginAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(plugin.tools.map(\.name), ["list_issues", "merge_pull_request"])
        XCTAssertFalse(plugin.policies.isEmpty)
        let ownerAnswer = try await client.applicablePolicies(installation: "i1", tool: "owner")
        let owner = try XCTUnwrap(value(ownerAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(owner.outcomes, [
            .init(id: "agents", label: "Your agents", status: .denied, message: "Ask an owner to merge."),
            .init(id: "chief_of_staff", label: "Chief of Staff, in your own conversation", status: .allowed),
        ])
        let codeAnswer = try await client.applicablePolicies(installation: "i1", tool: "code")
        let code = try XCTUnwrap(value(codeAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(code.outcomes.map(\.status), [.onUse, .onUse])
        XCTAssertTrue(code.policies.contains { $0.effect == .onUse })
    }

    /// A plugin hidden from the person is nothing, never a list read some other way.
    func testAHiddenInstallationIsNothing() async throws {
        let (client, server) = await client(["/v0/policies/schema": (200, Self.schema)])
        let hidden = try await client.applicablePolicies(installation: "i1")
        XCTAssertNil(hidden)
        let routes = await server.routes
        XCTAssertFalse(routes.contains("GET /v0/policies?kind=plugin&id=i1"))
    }

    /// A server without the route: its own list for the installation, without tools to check.
    func testAnOlderServersOwnListStandsIn() async throws {
        let (client, _) = await client(["/v0/policies/schema": (200, Self.old),
            "/v0/policies?kind=plugin&id=i1": (200, #"{"policies":[{"id":"p1","targets":{"kind":"plugin","ids":["i1"]},"description":"GitHub","mode":"allow","enabled":true}],"canChange":false}"#)])
        let pluginAnswer = try await client.applicablePolicies(installation: "i1")
        let plugin = try XCTUnwrap(value(pluginAnswer, as: ApplicablePolicies.self))
        XCTAssertEqual(plugin.policies.map(\.policy.description), ["GitHub"])
        XCTAssertNil(plugin.policies[0].effect)
        XCTAssertTrue(plugin.tools.isEmpty)
        let tool = try await client.applicablePolicies(installation: "i1", tool: "x")
        XCTAssertNil(tool)
    }
}
