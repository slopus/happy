#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// A Happy Cloud server with three people (Me, an owner; Ada, in Design;
/// Bo, invited, not here yet), Design among its teams and one pending
/// invite. `manager` says whether the reader may manage members and
/// teams. Every write is kept, `METHOD /path`.
private actor MembersTransport: AgentTransport {
    let manager: Bool
    private(set) var writes: [String] = []
    private var adaTeams = ["design"]

    init(manager: Bool) { self.manager = manager }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if method != "GET" { writes.append("\(method) \(path)") }
        switch (method, path) {
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c","profile":{"userId":"me","name":"Me"},"projects":[],"workspaces":[],"health":{"ok":true}}"#)
        case ("GET", "/v0/permissions"):
            return ok(manager ? #"{"owner":true,"teams":["owners","members"],"granted":["teams.manage","members.manage"]}"#
                              : #"{"owner":false,"teams":["members"],"granted":["content.write"]}"#)
        case ("GET", "/v0/members"):
            let teams = adaTeams.map { "\"\($0)\"" }.joined(separator: ",")
            return ok(#"""
            {"members":[{"accountId":"acc-bo","userId":null,"name":null,"teams":[],"owner":false},
                        {"accountId":"acc-ada","userId":"ada","name":"Ada Lovelace","teams":[\#(teams)],"owner":false,"joinedAt":"2026-10-02T10:00:00.000Z"},
                        {"accountId":"acc-me","userId":"me","name":"Me","teams":[],"owner":true}]}
            """#)
        case ("GET", "/v0/teams"):
            return ok(#"""
            {"teams":[{"id":"owners","kind":"owners","name":"Owners","people":["acc-me"],"teams":[],"memberCount":1,"version":"1"},
                      {"id":"members","kind":"members","name":"Members","people":null,"teams":[],"memberCount":3,"version":"1"},
                      {"id":"design","kind":"custom","name":"Design","permissions":["zones.manage"],"people":["acc-ada"],"teams":[],"memberCount":1,"version":"4"},
                      {"id":"research","kind":"custom","name":"Research","permissions":[],"people":[],"teams":[],"memberCount":0,"version":"2"}]}
            """#)
        case ("GET", "/v0/invites"):
            return manager ? ok(#"{"invites":[{"id":"i1","email":"ana@acme.com","status":"pending","teams":[],"owner":false}]}"#)
                           : HTTP1Response(status: 403, body: Data(#"{"code":"forbidden","error":"No."}"#.utf8))
        case ("GET", "/v0/teams/design"):
            return ok(#"""
            {"team":{"id":"design","kind":"custom","name":"Design","people":["acc-ada"],"teams":[],"memberCount":1,"version":"4"},
             "members":[{"accountId":"acc-ada","userId":"ada","name":"Ada Lovelace","via":["design"]}]}
            """#)
        case ("PUT", "/v0/members/acc-ada/teams"):
            let sent = (try? JSONValue.decode(body ?? Data()))?["teams"]?.arrayValue?.compactMap(\.stringValue) ?? []
            adaTeams = sent
            return ok(#"{"member":{"accountId":"acc-ada","teams":[\#(sent.map { "\"\($0)\"" }.joined(separator: ","))],"owner":false}}"#)
        default:
            if path.hasPrefix("/v0/users?ids=") { return ok(#"{"users":[{"id":"ada","name":"Ada Lovelace","photo":null},{"id":"me","name":"Me","photo":null}]}"#) }
            return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
        }
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

@MainActor
final class HostedMembersTests: XCTestCase {
    private func rig(manager: Bool) async throws -> (Session, MembersTransport) {
        let transport = MembersTransport(manager: manager)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "members-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in transport })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "acme")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Members test")
        addTeardownBlock { @MainActor in
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        await session.engine.start()
        return (session, transport)
    }

    private func host(_ controller: UIViewController) async throws -> UINavigationController {
        let navigation = UINavigationController(rootViewController: controller)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in window.isHidden = true; previous?.makeKey() }
        window.layoutIfNeeded()
        return navigation
    }

    private func until(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    /// The reader first, then by name, the one not here yet last; each
    /// says what they are. A manager has Invites, counted, in the bar.
    func testMembersListsEveryoneWithWhatTheyAre() async throws {
        let (session, _) = try await rig(manager: true)
        let members = MembersViewController(session: session)
        _ = try await host(members)
        try await until { members.shownRowIDs.joined().contains("member-acc-ada") && members.navigationItem.rightBarButtonItem?.badge != nil }
        XCTAssertEqual(members.shownRowIDs, [["member-acc-me", "member-acc-ada", "member-acc-bo"]])
        XCTAssertEqual(members.shownRow("member-acc-me")?.title, "Me (you)")
        XCTAssertEqual(members.shownRow("member-acc-me")?.subtitle, "Owner")
        XCTAssertEqual(members.shownRow("member-acc-ada")?.subtitle, "Design")
        XCTAssertEqual(members.shownRow("member-acc-bo")?.subtitle, "Member · Hasn’t signed in yet")
        XCTAssertEqual(members.shownHeaders, ["3 PEOPLE"], "drawn in capitals, as every group header")
        XCTAssertEqual(members.navigationItem.rightBarButtonItem?.title, "Invites")
        XCTAssertEqual(members.navigationItem.rightBarButtonItem?.accessibilityValue, "1 pending")
    }

    /// Someone who may manage nothing sees the list, no Invites, and a
    /// tap opens a profile, never a member page.
    func testAMemberOnlyReads() async throws {
        let (session, _) = try await rig(manager: false)
        let members = MembersViewController(session: session)
        let navigation = try await host(members)
        try await until { members.shownRowIDs.joined().contains("member-acc-ada") }
        XCTAssertNil(members.navigationItem.rightBarButtonItem)
        XCTAssertNil(members.shownRow("member-acc-bo")?.action, "nobody to open: no profile yet")
        members.tapRow("member-acc-ada")
        XCTAssertTrue(navigation.topViewController is UserProfileViewController)
    }

    /// A tap on a team puts them in it or takes them out, at once, with
    /// the whole set of their teams.
    func testAMemberPageChangesTheirTeams() async throws {
        let (session, transport) = try await rig(manager: true)
        let page = MemberViewController(session: session, accountId: "acc-ada", name: "Ada Lovelace")
        _ = try await host(page)
        try await until { page.shownRow("member-team-research") != nil }
        XCTAssertNotNil(page.shownRow("member-team-design")?.valueView, "checked")
        XCTAssertNil(page.shownRow("member-team-research")?.valueView)
        XCTAssertNotNil(page.shownRow("member-remove"))
        page.tapRow("member-team-research")
        try await until { page.saving.isEmpty && page.shownRow("member-team-research")?.valueView is UIImageView }
        let writes = await transport.writes
        XCTAssertEqual(writes, ["PUT /v0/members/acc-ada/teams"])
        XCTAssertEqual(page.shownRow("member-head")?.subtitle?.hasPrefix("Design, Research"), true)
    }

    /// Teams: the two built in, then the server's own, and New Team for a
    /// manager; a team's page lists its people and can be renamed.
    func testTeamsAndATeamsPage() async throws {
        let (session, _) = try await rig(manager: true)
        let teams = TeamsViewController(session: session)
        let navigation = try await host(teams)
        try await until { teams.shownRow("team-design") != nil }
        XCTAssertEqual(teams.shownRowIDs, [["team-owners", "team-members"], ["team-design", "team-research", "teams-new"]])
        XCTAssertEqual(teams.shownRow("team-owners")?.subtitle, "Built in · 1 person · Every permission")
        XCTAssertEqual(teams.shownRow("team-members")?.subtitle, "Built in · Everyone on the server · No permissions")
        XCTAssertEqual(teams.shownRow("team-design")?.subtitle, "1 person · 1 permission")
        teams.tapRow("team-design")
        let page = try XCTUnwrap(navigation.topViewController as? TeamViewController)
        try await until { page.shownRow("team-person-acc-ada") != nil }
        XCTAssertEqual(page.shownRow("team-person-acc-ada")?.subtitle, "Directly")
        XCTAssertNotNil(page.shownRow("team-rename"))
        XCTAssertNotNil(page.shownRow("team-add-people"))
        XCTAssertNotNil(page.shownRow("team-delete"))
    }

    /// Owners and Members only read, even for a manager.
    func testABuiltInTeamOnlyReads() async throws {
        let (session, _) = try await rig(manager: true)
        let page = TeamViewController(session: session, team: Team(id: "owners", kind: .owners, name: "Owners"))
        _ = try await host(page)
        try await until { page.shownRow("team-head") != nil }
        XCTAssertNil(page.shownRow("team-rename"))
        XCTAssertNil(page.shownRow("team-delete"))
        XCTAssertNil(page.shownRow("team-add-people"))
    }

    /// The invites sheet: the form, then Pending; Send Invite waits for an
    /// address that looks whole.
    func testTheInvitesSheet() async throws {
        let (session, _) = try await rig(manager: true)
        let invites = InvitesViewController(session: session)
        _ = try await host(invites)
        try await until { invites.shownRow("invite-i1") != nil }
        XCTAssertEqual(invites.shownRow("invites-joins-as")?.value, "Member")
        XCTAssertNil(invites.shownRow("invites-send")?.action, "no address yet")
        invites.emailField.text = "ana@acme"
        invites.emailField.sendActions(for: .editingChanged)
        XCTAssertNil(invites.shownRow("invites-send")?.action)
        invites.emailField.text = "bo@acme.com"
        invites.emailField.sendActions(for: .editingChanged)
        XCTAssertNotNil(invites.shownRow("invites-send")?.action)
        XCTAssertEqual(invites.shownHeaders, ["INVITE BY EMAIL", "PENDING"])
    }
}
#endif
