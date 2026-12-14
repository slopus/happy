import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class CloudWebLinksTests: XCTestCase {
    private static let acme = "https://acme.happybases.com"

    func testReadsEveryHappyLinkAsTheServersWebAddress() throws {
        for rest in ["artifacts/a1?version=2", "artifacts/a1", "agents/x_1", "workspaces/w1", "projects/p1", "surfaces/s1", "users/u1",
                     "workspaces/w1/services/s1", "agents/x1/files/src/Foo%20Bar.tsx#L42-L50", "settings/members",
                     "settings/providers/add/api-key?vendor=openai&to=team", "spaces/abcdefghijklmnopqrstuvwx?preview=true"] {
            let link = try XCTUnwrap(CloudWebLink.parse("\(Self.acme)/\(rest)"), rest)
            XCTAssertEqual(link.server, "acme", rest)
            XCTAssertNil(link.instanceId, rest)
            XCTAssertEqual(link.url, "happy://\(rest)", rest)
            XCTAssertEqual(CloudWebLink.format(link, server: "acme"), "\(Self.acme)/\(rest)", rest)
        }
        let file = try XCTUnwrap(CloudWebLink.parse("\(Self.acme)/agents/x1/files/src/Foo%20Bar.tsx#L42-L50"))
        XCTAssertEqual(file.target, .file(.init(target: .agent("x1"), path: "src/Foo Bar.tsx", lines: 42...50)))
    }

    func testRefusesAnythingButExactlyOne() {
        for url in [
            "https://happybases.com/artifacts/a1", // the apex is no server
            "https://api.happybases.com/artifacts/a1", // reserved
            "https://Acme.happybases.com/artifacts/a1",
            "https://acme.happybases.com:443/artifacts/a1",
            "https://me@acme.happybases.com/artifacts/a1",
            "http://acme.happybases.com/artifacts/a1",
            "https://acme.happybases.com.evil.com/artifacts/a1",
            "https://acme.evil.com/artifacts/a1",
            "https://acme.happybases.com",
            "https://acme.happybases.com/",
            "https://acme.happybases.com/#/settings/members",
            "https://acme.happybases.com/join",
            "https://acme.happybases.com/artifacts/a1?utm_source=x",
            "https://acme.happybases.com/artifacts/a1/",
            "https://acme.happybases.com/agents/a1?version=2",
            "https://acme.happybases.com/abcdefghijklmnopqrstuvwx/artifacts/a1",
            "https://acme.happybases.com/settings/nope",
        ] {
            XCTAssertNil(CloudWebLink.parse(url), url)
        }
        XCTAssertNil(CloudWebLink.format(HappyLink(.reference(.init(kind: .agent, id: "a1"))), server: "api"))
    }

    func testOpensOnlyOnTheServerItNames() {
        var acme = AgentConnection(id: "acme-1", name: "Acme")
        acme.server = "https://acme.happy-clusters.com"
        var other = AgentConnection(id: "other-1", name: "Other")
        other.server = "https://other.happy-clusters.com"
        var paired = AgentConnection(id: "paired", name: "Mac")
        paired.instanceId = "abcdefghijklmnopqrstuvwx"
        let link = "\(Self.acme)/agents/a1"
        guard case .open("acme-1", let opened) = InstanceLinkRoute.route(link, connections: [other, paired, acme], active: "other-1") else {
            return XCTFail("not opened on acme")
        }
        XCTAssertEqual(opened.target, .reference(.init(kind: .agent, id: "a1")))
        XCTAssertEqual(InstanceLinkRoute.route("https://nope.happybases.com/agents/a1", connections: [other, paired, acme], active: nil), .unknownServer("nope"))
        XCTAssertEqual(InstanceLinkRoute.route("https://acme.happybases.com/", connections: [acme], active: nil), .notALink)
    }

    func testReadsInAConversationOnlyOnItsServer() {
        var references = References(agents: ["a1": .init(label: "Planner", agentId: "a1")])
        references.server = "acme"
        let here = "\(Self.acme)/agents/a1"
        guard case .here(let link, _) = ChatLinks.kind(here, references: references) else { return XCTFail("not here") }
        XCTAssertEqual(link.server, "acme")
        guard case .elsewhere = ChatLinks.kind("https://other.happybases.com/agents/a1", references: references) else { return XCTFail("not elsewhere") }
        XCTAssertEqual(HappyMarkdownLinks.matches("See [x](\(here)).").first?.link?.server, "acme")
        let view: (HappyReferences.Reference) -> References.View = { references.view($0) }
        XCTAssertEqual(HappyReferences.markdown("See [x](\(here)).", server: "acme", view: view), "See [Planner](\(here)).")
        XCTAssertEqual(HappyReferences.markdown("See [x](https://other.happybases.com/agents/a1).", server: "acme", view: view),
                       "See [an unavailable agent](https://other.happybases.com/agents/a1).")
        XCTAssertEqual(ChatLinks.bare(in: "Open \(here). Or not").map(\.url), [here])
        XCTAssertEqual(references.agents(in: "Open \(here)."), ["a1"])
    }

    func testReadsTheWebPagesOpenInHappyLink() throws {
        let link = try XCTUnwrap(CloudWebLink.parse("happy://cloud/servers/core/artifacts/abc?version=2"))
        XCTAssertEqual(link.server, "core")
        XCTAssertEqual(link.url, "happy://artifacts/abc?version=2")
        XCTAssertEqual(CloudWebLink.parse("HAPPY://Cloud/servers/core/agents/a1")?.server, "core")
        XCTAssertEqual(CloudWebLink.parse("happy://cloud/servers/core/agents/x1/files/src/Foo%20Bar.tsx#L42-L50")?.target,
                       .file(.init(target: .agent("x1"), path: "src/Foo Bar.tsx", lines: 42...50)))
        for url in [
            "happy://cloud/servers/core", // the server itself: CloudLink.server
            "happy://cloud/servers/core/",
            "happy://cloud/servers/api/agents/a1",
            "happy://cloud/servers/Core/agents/a1",
            "happy://cloud/servers/core/artifacts/abc?utm_source=x",
            "happy://cloud/servers/core/abcdefghijklmnopqrstuvwx/artifacts/a1",
            "happy://cloud/servers/core/#/settings/members",
            "happy://cloud/server/core/agents/a1",
            "happy://other/servers/core/agents/a1",
        ] {
            XCTAssertNil(CloudWebLink.parse(url), url)
        }
        XCTAssertEqual(CloudLink("happy://cloud/servers/core"), .server("core"))
        XCTAssertNil(CloudLink("happy://cloud/servers/core/artifacts/abc?version=2"), "not the server alone")

        var core = AgentConnection(id: "core-1", name: "Core")
        core.server = "https://core.happy-clusters.com"
        var other = AgentConnection(id: "other-1", name: "Other")
        other.server = "https://other.happy-clusters.com"
        let opened = "happy://cloud/servers/core/artifacts/abc?version=2"
        guard case .open("core-1", let found) = InstanceLinkRoute.route(opened, connections: [other, core], active: "other-1") else {
            return XCTFail("not opened on core")
        }
        XCTAssertEqual(found.target, .reference(.init(kind: .artifact, id: "abc", version: 2)))
        XCTAssertEqual(InstanceLinkRoute.route(opened, connections: [other], active: "other-1"), .unknownServer("core"))
    }

    func testInvitesOnTheJoinHost() throws {
        let token = String(repeating: "a", count: 42) + "_"
        for url in ["https://join.happy.engineering/#\(token)", "https://join.happy.engineering#\(token)",
                    "https://JOIN.happy.engineering/?utm_source=x#\(token)", "https://happybases.com/join#\(token)"] {
            XCTAssertEqual(CloudInviteLink(url), .invite(try XCTUnwrap(CloudInvite(token: token))), url)
        }
        XCTAssertEqual(CloudInviteLink("https://join.happy.engineering/"), .invalid)
        XCTAssertNil(CloudInviteLink("https://join.happy.engineering/join#\(token)"))
        XCTAssertNil(CloudInviteLink("https://join.happy.engineering:8443/#\(token)"))
    }
}
