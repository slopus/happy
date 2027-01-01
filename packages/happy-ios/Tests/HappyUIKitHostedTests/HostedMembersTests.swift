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
/// teams; `owner` whether they are an owner too, holding everything, or
/// hold only `content.write`, which Design gives more than. Every write is
/// kept, `METHOD /path`, with the version it sent.
private actor MembersTransport: AgentTransport {
    let manager: Bool
    let owner: Bool
    private(set) var writes: [String] = []
    private(set) var versions: [String?] = []
    private var adaTeams = ["design"]

    init(manager: Bool, owner: Bool) {
        self.manager = manager
        self.owner = owner
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if method != "GET" { writes.append("\(method) \(path)"); versions.append(headers["If-Match"]) }
        switch (method, path) {
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c","profile":{"userId":"me","name":"Me"},"projects":[],"workspaces":[],"health":{"ok":true}}"#)
        case ("GET", "/v0/permissions"):
            return ok(!manager ? #"{"owner":false,"teams":["members"],"granted":["content.write"]}"#
                      : owner ? #"{"owner":true,"teams":["owners","members"],"granted":["teams.manage","members.manage"]}"#
                      : #"{"owner":false,"teams":["members","admins"],"granted":["teams.manage","members.manage","content.write"]}"#)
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
                      {"id":"design","kind":"custom","name":"Design","permissions":["secrets.manage"],"people":["acc-ada"],"teams":[],"memberCount":1,"version":"4"},
                      {"id":"research","kind":"custom","name":"Research","permissions":[],"people":[],"teams":[],"memberCount":0,"version":"2"}]}
            """#)
        case ("GET", "/v0/invites"):
            return manager ? ok(#"{"invites":[{"id":"i1","email":"ana@acme.com","status":"pending","teams":[],"owner":false}]}"#)
                           : HTTP1Response(status: 403, body: Data(#"{"code":"forbidden","error":"No."}"#.utf8))
        case ("GET", "/v0/teams/design"):
            return ok(#"""
            {"team":{"id":"design","kind":"custom","name":"Design","people":["acc-ada"],"teams":[],"memberCount":1,"version":"4","image":null},
             "members":[{"accountId":"acc-ada","userId":"ada","name":"Ada Lovelace","via":["design"]}]}
            """#)
        case ("GET", "/v0/teams/members"):
            return ok(#"{"team":{"id":"members","kind":"members","name":"Members","teams":[],"memberCount":3,"version":"1","image":{"url":"/v0/teams/members/image","digest":"abc"}},"members":[]}"#)
        case ("PUT", "/v0/teams/research/people/acc-ada"):
            adaTeams.append("research")
            return ok(#"""
            {"team":{"id":"research","kind":"custom","name":"Research","people":["acc-ada"],"teams":[],"memberCount":1,"version":"3"},
             "members":[{"accountId":"acc-ada","userId":"ada","name":"Ada Lovelace","via":["research"]}]}
            """#)
        case ("DELETE", "/v0/teams/design"):
            // Version 4 is current: anything older lost a race.
            return headers["If-Match"] == "4" ? ok("{}") : HTTP1Response(status: 409, body: Data(#"{"code":"conflict","error":"Changed."}"#.utf8))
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
    private func rig(manager: Bool, owner: Bool = true) async throws -> (Session, MembersTransport) {
        let transport = MembersTransport(manager: manager, owner: owner)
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
        XCTAssertEqual(members.navigationItem.rightBarButtonItems?.map(\.accessibilityIdentifier), ["settings-share"], "the page's Share alone, no Invites")
        XCTAssertNil(members.shownRow("member-acc-bo")?.action, "nobody to open: no profile yet")
        members.tapRow("member-acc-ada")
        XCTAssertTrue(navigation.topViewController is UserProfileViewController)
    }

    /// A tap on a team puts them in it or takes them out, at once, that
    /// team alone: their other teams, as someone else may have changed
    /// them, are left as they are.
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
        XCTAssertEqual(writes, ["PUT /v0/teams/research/people/acc-ada"])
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
        XCTAssertEqual(page.shownRow("team-rename")?.title, "Edit", "its name and picture together")
        XCTAssertEqual(page.editSubject.target, .team("design"))
        XCTAssertFalse(page.editSubject.removable, "no picture yet")
        page.tapRow("team-rename")
        try await until { page.presentedViewController != nil }
        XCTAssertNotNil(page.shownRow("team-add-people"))
        XCTAssertNotNil(page.shownRow("team-delete"))
        page.dismiss(animated: false)
    }

    /// Someone who manages teams but isn't an owner gives only what they
    /// hold: Design, giving `secrets.manage`, is locked, Research isn't; they
    /// may still rename Design, as renaming gives nothing.
    func testADelegatedManagerGivesOnlyWhatTheyHold() async throws {
        let (session, _) = try await rig(manager: true, owner: false)
        let member = MemberViewController(session: session, accountId: "acc-ada", name: "Ada Lovelace")
        let navigation = try await host(member)
        try await until { member.shownRow("member-team-research") != nil && session.permissions != nil }
        XCTAssertNil(member.shownRow("member-team-design")?.action)
        XCTAssertEqual(member.shownRow("member-team-design")?.subtitle, "It gives what you don’t hold.")
        XCTAssertNotNil(member.shownRow("member-team-research")?.action)
        XCTAssertNil(member.shownRow("member-owner")?.toggled, "only an owner")
        XCTAssertNotNil(member.shownRow("member-remove"), "Ada isn't an owner")

        let team = TeamViewController(session: session, team: Team(id: "design", name: "Design"))
        navigation.pushViewController(team, animated: false)
        try await until { team.shownRow("team-person-acc-ada") != nil && team.shownRow("team-rename") != nil }
        XCTAssertNil(team.shownRow("team-add-people"))
        XCTAssertNil(team.shownRow("team-delete"))
        XCTAssertEqual(team.shownRow("team-person-acc-ada")?.footer, "It gives what you don’t hold, so you can’t change who is in it or delete it.")
    }

    /// Delete sends the version the reader confirmed, and a newer one
    /// read meanwhile is refused, not retried, nor the page left.
    func testDeleteSendsTheVersionConfirmed() async throws {
        let (session, transport) = try await rig(manager: true)
        let page = TeamViewController(session: session, team: Team(id: "design", name: "Design"))
        let navigation = try await host(UIViewController())
        navigation.pushViewController(page, animated: false)
        try await until { page.shownRow("team-delete")?.action != nil }
        page.delete(Team(id: "design", name: "Design", version: "3"))
        try await until { page.saving.isEmpty }
        let writes = await transport.writes, versions = await transport.versions
        XCTAssertEqual(writes, ["DELETE /v0/teams/design"])
        XCTAssertEqual(versions, ["3"])
        XCTAssertTrue(navigation.topViewController === page)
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

    /// A built-in team keeps its name but takes a picture, where the
    /// server keeps them.
    func testABuiltInTeamTakesAPictureAlone() async throws {
        let (session, _) = try await rig(manager: true)
        let page = TeamViewController(session: session, team: Team(id: "members", kind: .members, name: "Members"))
        _ = try await host(page)
        try await until { page.shownRow("team-rename") != nil }
        XCTAssertFalse(page.editSubject.renamable)
        XCTAssertTrue(page.editSubject.editable)
        XCTAssertTrue(page.editSubject.removable)
        XCTAssertNil(page.shownRow("team-delete"))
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
