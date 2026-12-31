import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class CloudWebLinksTests: XCTestCase {
    private static let acme = "https://acme.happybases.com"

    func testReadsEveryHappyLinkAsTheServersWebAddress() throws {
        for rest in ["artifacts/a1?version=2", "artifacts/a1", "agents/x_1", "workspaces/w1", "projects/p1", "quests/q1", "surfaces/s1", "users/u1",
                     "workspaces/w1/services/s1", "agents/x1/files/src/Foo%20Bar.tsx#L42-L50", "settings/members", "settings/general?setting=hide-subtasks",
                     "settings/providers/add/api-key?vendor=openai&to=team", "spaces/abcdefghijklmnopqrstuvwx?preview=true",
                     // Share anything's: a Space, a message in a task or a channel, a vault's file.
                     "spaces/b2cdefghijklmnopqrstuvwx", "agents/x1/messages/m-1", "channels/c1/messages/m2", "surfaces/v1/files/docs/Plan%20A.md"] {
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

    func testOpensOnlyOnTheServerItNames() throws {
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
        XCTAssertEqual(InstanceLinkRoute.route("\(Self.acme)/quests/q1", connections: [other, acme], active: "other-1"),
                       .open(connection: "acme-1", link: try XCTUnwrap(CloudWebLink.parse("\(Self.acme)/quests/q1"))))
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

    func testInvitesOnTheJoinHost() throws {
        let token = String(repeating: "a", count: 42) + "_"
        for url in ["https://join.happy.engineering/#\(token)", "https://join.happy.engineering#\(token)",
                    "https://JOIN.happy.engineering/?utm_source=x#\(token)", "https://happybases.com/join#\(token)"] {
            XCTAssertEqual(CloudInviteLink(url), .invite(try XCTUnwrap(CloudInvite(token: token))), url)
        }
        XCTAssertEqual(CloudInviteLink("https://join.happy.engineering/"), .invalid)
        XCTAssertNil(CloudInviteLink("https://join.happy.engineering/join#\(token)"))
    }

    func testInvitesOnAServersOwnHost() throws {
        let token = "q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR"
        let invite = CloudInviteLink.invite(try XCTUnwrap(CloudInvite(token: token)))
        for url in ["https://acme.happybases.com/join#\(token)", "https://ACME.happybases.com/join#\(token)",
                    "https://acme.happybases.com/join?utm_source=mail#\(token)", "https://my-team-2.happybases.com/join#\(token)"] {
            XCTAssertEqual(CloudInviteLink(url), invite, url)
            XCTAssertEqual(CloudLink(url), .invite(invite), url)
            // An invite, never a share link or a page: nothing else reads it.
            XCTAssertNil(CloudWebLink.parse(url), url)
            XCTAssertEqual(InstanceLinkRoute.route(url, connections: [], active: nil), .notALink, url)
            XCTAssertEqual(HappyCode(url), .notHappy, url)
        }
        // The token from the fragment only, and a token that isn't one opens as an invite that doesn't work.
        for url in ["https://acme.happybases.com/join", "https://acme.happybases.com/join?token=\(token)",
                    "https://acme.happybases.com/join#\(token)A", "https://acme.happybases.com/join#"] {
            XCTAssertEqual(CloudInviteLink(url), .invalid, url)
        }
        for url in ["https://acme.happybases.com/join/#\(token)", "https://acme.happybases.com/Join#\(token)",
                    "https://acme.happybases.com/#\(token)", "https://api.happybases.com/join#\(token)",
                    "https://a.happybases.com/join#\(token)", "https://acme.happybases.com:443/join#\(token)",
                    "https://me@acme.happybases.com/join#\(token)", "http://acme.happybases.com/join#\(token)",
                    "https://a.b.happybases.com/join#\(token)", "https://acme.happybases.com.evil.com/join#\(token)",
                    "https://acme.evil.com/join#\(token)"] {
            XCTAssertNil(CloudInviteLink(url), url)
        }
        // Never printed: the token stays out of every description.
        XCTAssertFalse(String(describing: CloudInviteLink("https://acme.happybases.com/join#\(token)")!).contains(token))
        XCTAssertNil(CloudInviteLink("https://join.happy.engineering:8443/#\(token)"))
    }
}
