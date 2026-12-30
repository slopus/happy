import HappyTestSupport
import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Links to a page on a computer (`links`): what counts as one, the chip an
/// agent shows, its sidebar item, a card's `open_link`, and the route it
/// opens through, each as it was wherever the flag is off.
final class PlaceLinkTests: XCTestCase {
    private func json(_ text: String) throws -> JSONValue { try JSONValue.decode(Data(text.utf8)) }
    private func link(_ url: String, type: String = "computer") -> JSONValue {
        .object(["type": .string(type), "computerId": .string("c1"), "url": .string(url)])
    }

    func testOnlyAComputersOwnLoopbackIsAComputerLink() throws {
        for (url, address) in [("http://localhost:5173/", "localhost:5173"), ("http://127.0.0.1:3000/a?b=1", "127.0.0.1:3000/a?b=1"),
                               ("https://[::1]:8443/", "https://[::1]:8443"), ("http://localhost", "localhost")] {
            let link = try XCTUnwrap(ComputerLink(link(url)), url)
            XCTAssertEqual(link.computerId, "c1")
            XCTAssertEqual(link.address, address)
        }
        for url in ["http://example.com/", "http://localhost.evil.com/", "http://user@localhost:3000/", "ftp://localhost/", "ws://localhost:3000/", "javascript:alert(1)",
                    "http://localhost:3128/", "http://localhost:28975/", "http://localhost:3000/a b", "http://localhost:3000\\@evil.com/", "http://192.168.1.2/",
                    "http://localhost:3000/" + String(repeating: "a", count: 2048), ""] {
            XCTAssertNil(ComputerLink(link(url)), url)
            XCTAssertEqual(PlaceLink(link(url)), .unknown, url)
        }
        XCTAssertNil(ComputerLink(.object(["type": .string("computer"), "url": .string("http://localhost:1/")])))
        XCTAssertEqual(PlaceLink(link("https://example.com/", type: "web")), .web(URL(string: "https://example.com/")!))
        XCTAssertEqual(PlaceLink(link("http://localhost:3000/", type: "web")), .unknown, "a web link never opens the phone's own machine")
        XCTAssertEqual(PlaceLink(link("http://localhost:3000/", type: "vault")), .unknown)
        XCTAssertEqual(PlaceLink(nil), .unknown)
    }

    func testTheFlagIsReadFromTheConfig() throws {
        XCTAssertTrue(PlaceLink.flagOn(config: try json(#"{"featureFlags":["projects","links"]}"#)))
        XCTAssertTrue(PlaceLink.flagOn(config: try json(#"{"config":{"featureFlags":["links"]}}"#)))
        XCTAssertFalse(PlaceLink.flagOn(config: try json(#"{"featureFlags":["documents"]}"#)))
        XCTAssertFalse(PlaceLink.flagOn(config: nil))
    }

    private func call(_ link: String, status: String = "completed") throws -> ChatItem.Tool {
        let text = #"{"type":"tool_call","id":"call","name":"show_link","status":"\#(status)","arguments":{"title":"Settings page","url":"http://localhost:5173/"},"#
            + #""result":{"shown":"Settings page, on core: http://localhost:5173/"},"presentation":{"type":"link","link":\#(link),"title":"Settings page","computerName":"core"}}"#
        guard case .toolCall(_, let name, let state, let presentation, let arguments, _, let result, _) = try JSONDecoder().decode(AgentWire.Block.self, from: Data(text.utf8)) else {
            throw AgentClientError.invalidResponse
        }
        return ChatItem.Tool(name: name, status: state, presentation: presentation, arguments: arguments, result: result)
    }

    func testAShownLinkNeverFoldsAwayWhileTheFlagIsOn() throws {
        let tool = try call(#"{"type":"computer","computerId":"c1","url":"http://localhost:5173/"}"#)
        let shown = try XCTUnwrap(tool.shownLink)
        XCTAssertEqual(shown.title, "Settings page")
        XCTAssertEqual(shown.detail, "On core · localhost:5173")
        XCTAssertNotNil(tool.arguments, "its own screen still has what an ordinary call's has")
        XCTAssertNotNil(tool.result)
        XCTAssertNil(try call(#"{"type":"computer","computerId":"c1","url":"http://localhost:5173/"}"#, status: "failed").shownLink)
        let items = [ChatItem(id: "call", role: .tool(tool), pieces: [], delivery: .sent, turn: "t"),
                     ChatItem(id: "reply", role: .agent, pieces: [.text("Here it is")], delivery: .sent, turn: "t"),
                     ChatItem(id: "end", role: .turnEnd(.init(reason: "completed", durationMs: nil, tools: 1, copyText: nil)), pieces: [], delivery: .sent, turn: "t")]
        for grouped in [true, false] {
            for on in [true, false] {
                var memory = ToolSections.Memory()
                let drawn = TurnFold.shown(items, working: false, queued: 0, grouped: grouped, expanded: [], memory: &memory, links: on)
                XCTAssertEqual(drawn.contains { $0.id == "call" }, on)
            }
        }
    }

    func testAnUnknownLinkTypeIsDrawnAndOpensNothing() throws {
        for link in [#"{"type":"vault","url":"happy://x"}"#, "null", "7"] {
            let shown = try XCTUnwrap(try call(link).shownLink, link)
            XCTAssertEqual(shown.link, .unknown)
            XCTAssertEqual(shown.title, "Settings page")
        }
    }

    private func layout(_ links: String) throws -> SidebarArrangement {
        try XCTUnwrap(SidebarArrangement.read(json(#"{"revision":4,"spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[{"id":"w","kind":"list","orderKey":"a"}]}],"entries":["#
            + #"{"item":"link:l1","spaceId":"home","widgetId":"w","orderKey":"a"},{"item":"link:l2","spaceId":"home","widgetId":null,"orderKey":"a"},"#
            + #"{"item":"link:gone","spaceId":"home","widgetId":null,"orderKey":"b"},{"item":"task:t1","spaceId":"home","widgetId":null,"orderKey":"c"}]\#(links)}"#)))
    }

    func testALinkStandsInTheSidebarWithWhereItOpens() throws {
        let layout = try layout(#","links":[{"id":"l1","title":"Grafana","link":{"type":"computer","computerId":"c1","url":"http://localhost:3000/"}},"#
            + #"{"id":"l2","title":"Later","link":{"type":"vault","url":"x"}},{"title":"no id"}]"#)
        XCTAssertEqual(layout.spaces[0].widgets[0].items, ["link:l1"])
        XCTAssertEqual(try JSONDecoder().decode(SidebarArrangement.self, from: JSONEncoder().encode(layout)), layout)
        var older = try XCTUnwrap(try JSONValue.decode(JSONEncoder().encode(layout)).objectValue)
        older["links"] = nil
        XCTAssertEqual(try JSONDecoder().decode(SidebarArrangement.self, from: JSONEncoder().encode(JSONValue.object(older))).links, [], "a copy kept before there were links")

        func drawn(_ computers: [String: String]?) -> [Row] {
            let things = Dictionary(uniqueKeysWithValues: layout.links.map { ("link:\($0.id)", SidebarPlacedItems.link($0, computers: computers)) })
            return SidebarArrangementRows.make(SidebarPlacedItems.adding([], space: layout.spaces[0], things: things, servesSpaces: false), space: layout.spaces[0])
                .filter { $0.arranged?.item != nil }
        }
        let rows = drawn(["c1": "core"])
        XCTAssertEqual(rows.map(\.arranged?.item), ["link:l1", "link:l2"], "one the server names no link for is not drawn")
        XCTAssertEqual(rows.map(\.label), ["Grafana", "Later"])
        XCTAssertEqual(rows[0].detail, "On core · localhost:3000")
        XCTAssertEqual(rows[0].link, ComputerLink(self.link("http://localhost:3000/")).map(PlaceLink.computer))
        XCTAssertEqual(rows[1].link, .unknown)
        XCTAssertTrue(rows[1].muted)
        XCTAssertEqual(drawn([:])[0].link, .unknown, "a computer the person can't see opens nothing")
        XCTAssertEqual(drawn(nil)[0].link, .unknown, "nor one whose name isn't read yet")
        // As with the flag off: nothing read for them, nothing drawn, the rest as it was.
        XCTAssertEqual(SidebarPlacedItems.missing([], space: layout.spaces[0], things: [:]), [])
        XCTAssertEqual(SidebarPlacedItems.adding([], space: layout.spaces[0], things: [:], servesSpaces: false), [])
    }

    func testACardOpensAComputerLinkOnlyWhereTheFlagIsOn() throws {
        let action = GenUIAction(.object(["type": .string("open_link"), "link": link("http://localhost:3000/")]))
        XCTAssertEqual(action, ComputerLink(link("http://localhost:3000/")).map(GenUIAction.openLink))
        var served = GenUIServed()
        XCTAssertFalse(GenUIHost(server: .cluster, origin: true, served: served).enables(try XCTUnwrap(action)))
        served.links = true
        XCTAssertTrue(GenUIHost(server: .cluster, origin: true, served: served).enables(try XCTUnwrap(action)))
        for other in [link("https://example.com/", type: "web"), link("http://example.com/"), .null] {
            XCTAssertEqual(GenUIAction(.object(["type": .string("open_link"), "link": other])), .unsupported)
        }
        XCTAssertFalse(GenUIMessage.enables(.open("http://localhost:3000/")))
    }

    func testAComputersRouteAndWhyItRefuses() async throws {
        let routes = Routes()
        let client = AgentClient(transport: routes, token: "test")
        let network = try await client.computerRoute("c1", agentID: "a1").network
        XCTAssertEqual(network, .network("n1"))
        _ = try await client.computerRoute("c1")
        let asked = await routes.asked
        XCTAssertEqual(asked, ["/v0/computers/c1/proxy?agentId=a1", "/v0/computers/c1/proxy"])
        for (status, code, refusal) in [(404, "not_found", ComputerRefusal.gone), (403, "forbidden", .forbidden("Only owners may use core.")), (503, "compute_offline", .offline),
                                        (409, "no_agent_on_computer", .noAgent), (409, "not_joined", .changed), (409, "no_compute", .changed), (503, "runner_unavailable", .changed)] {
            await routes.refuse(status, code)
            do { _ = try await client.computerRoute("c1"); XCTFail(code) } catch {
                XCTAssertEqual(BrowserProblem.opening(error, link: nil), .computer(refusal), code)
                let failure = BrowserFailure(error)
                let told: ComputerRefusal = if case .forbidden = refusal { .forbidden(nil) } else { refusal }
                XCTAssertEqual(BrowserProxyRefusal(status: failure.status, code: failure.code).problem, .computer(told), "a page already open says it too")
            }
        }
    }

    func testAPageFindsAnotherWayToItsComputerWhenItsAgentLeaves() async throws {
        let routes = Routes()
        let network = BrowserAgentNetwork(client: AgentClient(transport: routes, token: "test"), computerID: "c1", agentID: nil)
        for error in [BrowserError.computeGone, .upstream(404), .upstream(409), .upstream(403)] { XCTAssertTrue(network.isStale(error)) }
        XCTAssertFalse(network.isStale(.upstream(502)))
        let first = try await network.current()
        _ = try await network.current()
        await network.forget(first)
        _ = try await network.current()
        let asked = await routes.asked
        XCTAssertEqual(asked.count, 2, "asked once a page, and again once its network is gone")
        let agents = BrowserAgentNetwork(client: AgentClient(transport: routes, token: "test"), agentID: "a1")
        XCTAssertFalse(agents.isStale(.computeGone), "an agent's own page waits for its compute, as before")
    }

    /// A network goes with its agent: the one the answer names is followed, not the one asked for.
    func testAPageAsksAgainWhenTheAgentItGoesThroughMoves() async throws {
        let routes = Routes()
        let client = AgentClient(transport: routes, token: "test")
        let store = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString)).spaces
        let network = BrowserAgentNetwork(client: client, computerID: "c1", agentID: "a1")
        let following = Task { await network.follow(store) }
        defer { following.cancel() }
        _ = try await network.current()
        try await Task.sleep(for: .milliseconds(200))
        func changed(_ agent: String, _ changes: [String: JSONValue]) async throws -> [String] {
            await store.externalEvent(.object(["type": "agent.updated", "payload": .object(["agentId": .string(agent), "changes": .object(changes)])]))
            try await Task.sleep(for: .milliseconds(200))
            _ = try await network.current()
            return await routes.asked.filter { $0.hasPrefix("/v0/computers/") }
        }
        let first = "/v0/computers/c1/proxy?agentId=a1"
        var asked = try await changed("a1", ["compute": .object(["type": "none"])])
        XCTAssertEqual(asked, [first])
        asked = try await changed("a2", ["title": "New"])
        XCTAssertEqual(asked, [first])
        asked = try await changed("a2", ["compute": .object(["type": "computer", "computerId": "c2", "status": "online"])])
        XCTAssertEqual(asked, [first, "/v0/computers/c1/proxy?agentId=a2"])
    }

    private actor Routes: AgentTransport {
        var asked: [String] = []
        private var refusal: (Int, String)?
        func refuse(_ status: Int, _ code: String) { refusal = (status, code) }
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            asked.append(path)
            if let refusal { return HTTP1Response(status: refusal.0, body: Data(#"{"code":"\#(refusal.1)","error":"Only owners may use core.","message":"Only owners may use core."}"#.utf8)) }
            return HTTP1Response(status: 200, body: Data(#"{"networkId":"n1","kind":"runner","destinations":"all","agentId":"a2"}"#.utf8))
        }
        nonisolated func close() async {}
    }
}
