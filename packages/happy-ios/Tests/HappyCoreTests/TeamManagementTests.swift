import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Managing a Happy Cloud server's teams, members and invites, as
/// happy-cluster's API.md "Teams, members and permissions" has the routes:
/// what each call sends, what it reads back, and what each refusal means.
final class TeamManagementTests: XCTestCase {
    /// Answers each `METHOD /path` with what it was told, in turn, and
    /// keeps every request with its body and headers.
    private actor Server: AgentTransport {
        struct Sent: Equatable { var route: String; var body: JSONValue?; var headers: [String: String] }
        private var answers: [String: [(Int, String)]] = [:]
        private(set) var sent: [Sent] = []

        func answer(_ route: String, _ status: Int, _ body: String = "{}") {
            answers[route, default: []].append((status, body))
        }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
            let route = "\(method) \(path)"
            sent.append(Sent(route: route, body: try body.map(JSONValue.decode), headers: headers))
            guard var queue = answers[route], let first = queue.first else {
                return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
            }
            if queue.count > 1 { queue.removeFirst(); answers[route] = queue }
            return HTTP1Response(status: first.0, body: Data(first.1.utf8))
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    static let design = #"{"id":"design","kind":"custom","name":"Design","color":"red","permissions":[],"people":["acc-ada"],"teams":["contractors"],"memberCount":2,"version":"v1"}"#
    static let designPage = #"""
    {"team":\#(design),"members":[{"accountId":"acc-ada","userId":"ada","name":"Ada","via":["design"]},{"accountId":"acc-bo","userId":"bo","name":"Bo","via":["contractors"]},{"via":[]}]}
    """#

    // MARK: Teams

    func testATeamPageSaysHowEachPersonIsInIt() async throws {
        let server = Server()
        await server.answer("GET /v0/teams/design", 200, Self.designPage)
        let page = try await AgentClient(transport: server, token: "t").teamPage("design")
        XCTAssertEqual(page.team.version, "v1")
        XCTAssertEqual(page.members.map(\.accountId), ["acc-ada", "acc-bo"], "someone it can't read is left out")
        XCTAssertTrue(page.members[0].direct(in: "design"))
        XCTAssertFalse(page.members[1].direct(in: "design"), "in it through Contractors only")
    }

    func testCreatingATeamSendsItsNameOnly() async throws {
        let server = Server()
        await server.answer("POST /v0/teams", 201, #"{"team":\#(Self.design)}"#)
        let team = try await AgentClient(transport: server, token: "t").createTeam(name: "Design", mutationId: "m1")
        XCTAssertEqual(team.id, "design")
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.body), [.object(["name": .string("Design"), "mutationId": .string("m1")])], "the server refuses unknown fields")
    }

    func testARenameNamesTheVersionAndRetriesOnceOnAStaleOne() async throws {
        let server = Server()
        let renamed = Self.design.replacingOccurrences(of: #""Design""#, with: #""Studio""#)
        await server.answer("PATCH /v0/teams/design", 409, #"{"code":"conflict","error":"The team has changed.","currentVersion":"v2"}"#)
        await server.answer("PATCH /v0/teams/design", 200, #"{"team":\#(renamed)}"#)
        await server.answer("GET /v0/teams/design", 200, Self.designPage.replacingOccurrences(of: #""v1""#, with: #""v2""#))
        let client = AgentClient(transport: server, token: "t")
        let team = try await client.renameTeam(Team(id: "design", name: "Design", version: "v1"), to: "Studio", mutationId: "m")
        XCTAssertEqual(team.name, "Studio")
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.route), ["PATCH /v0/teams/design", "GET /v0/teams/design", "PATCH /v0/teams/design"])
        XCTAssertEqual(sent.compactMap { $0.headers["If-Match"] }, ["v1", "v2"])
        XCTAssertEqual(sent[0].body, .object(["name": .string("Studio"), "mutationId": .string("m")]))
    }

    func testADeletionIsNeverRetriedOnAStaleVersion() async throws {
        let server = Server()
        await server.answer("DELETE /v0/teams/design", 409, #"{"code":"conflict","error":"The team has changed."}"#)
        let client = AgentClient(transport: server, token: "t")
        await assertThrows(try await client.deleteTeam(Team(id: "design", name: "Design", version: "v1")), TeamChangeRefusal.changed)
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.route), ["DELETE /v0/teams/design"])
        XCTAssertEqual(sent[0].headers["If-Match"], "v1")
    }

    func testOwnersAndMembersAreNeverChanged() async throws {
        let server = Server()
        await server.answer("DELETE /v0/teams/owners", 409, #"{"code":"derived_team","error":"`owners` and `members` are made from the server's people and are never deleted."}"#)
        let client = AgentClient(transport: server, token: "t")
        await assertThrows(try await client.deleteTeam(Team(id: "owners", kind: .owners, name: "Owners", version: "1")), TeamChangeRefusal.builtIn)
        // One without a version (a server before teams) isn't sent at all.
        await assertThrows(try await client.deleteTeam(Team(id: "admin", name: "Admin")), TeamChangeRefusal.builtIn)
        await assertThrows(try await client.renameTeam(Team(id: "admin", name: "Admin"), to: "Admins"), TeamChangeRefusal.builtIn)
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.route), ["DELETE /v0/teams/owners"])
    }

    func testPuttingSomeoneInOrOutAnswersTheTeamPage() async throws {
        let server = Server()
        await server.answer("PUT /v0/teams/design/people/acc-bo", 200, Self.designPage)
        await server.answer("DELETE /v0/teams/design/people/acc-ada", 403, #"{"code":"not_held","error":"You may only give or take what you hold yourself."}"#)
        let client = AgentClient(transport: server, token: "t")
        let page = try await client.setPerson("acc-bo", in: "design", true)
        XCTAssertEqual(page.team.id, "design")
        await assertThrows(try await client.setPerson("acc-ada", in: "design", false), TeamChangeRefusal.notAllowed("You may only give or take what you hold yourself."))
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.body), [nil, nil], "no body: the path says it all")
    }

    // MARK: Members

    func testAMembersTeamsAreSetAtOnce() async throws {
        let server = Server()
        await server.answer("PUT /v0/members/acc-bo/teams", 200, #"{"member":{"accountId":"acc-bo","teams":["design","research"],"owner":false}}"#)
        let teams = try await AgentClient(transport: server, token: "t").setTeams(of: "acc-bo", ["design", "research"], mutationId: "m")
        XCTAssertEqual(teams, ["design", "research"])
        let sent = await server.sent
        XCTAssertEqual(sent[0].body, .object(["teams": .array([.string("design"), .string("research")]), "mutationId": .string("m")]))
    }

    func testTheOwnerFlagAndItsRefusals() async throws {
        let server = Server()
        await server.answer("PATCH /v0/members/acc-ada", 200, #"{"member":{"accountId":"acc-ada","teams":[],"owner":false,"role":"member"}}"#)
        await server.answer("PATCH /v0/members/acc-ada", 409, #"{"code":"last_owner","error":"The server needs another owner first."}"#)
        await server.answer("PATCH /v0/members/acc-ada", 403, #"{"code":"not_owner","error":"Only an owner may give or take the owner flag."}"#)
        let client = AgentClient(transport: server, token: "t")
        try await client.setOwner("acc-ada", false, mutationId: "m")
        await assertThrows(try await client.setOwner("acc-ada", false), TeamChangeRefusal.lastOwner)
        await assertThrows(try await client.setOwner("acc-ada", true), TeamChangeRefusal.notAllowed("Only an owner may give or take the owner flag."))
        let sent = await server.sent
        XCTAssertEqual(sent[0].body, .object(["owner": .bool(false), "mutationId": .string("m")]), "`owner`, never the old `role`")
    }

    func testRemovingSomeoneFromTheServer() async throws {
        let server = Server()
        await server.answer("DELETE /v0/members/acc-bo", 204)
        try await AgentClient(transport: server, token: "t").removeMember("acc-bo")
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.route), ["DELETE /v0/members/acc-bo"])
    }

    /// The reader first, then by name, the nameless last; teams by the
    /// server's order and names, the derived two never listed.
    func testMemberRowsReadAsTheListShowsThem() {
        let teams = [Team(id: "owners", kind: .owners, name: "Owners"), Team(id: "members", kind: .members, name: "Members"),
                     Team(id: "design", name: "Design"), Team(id: "finance", name: "Finance")]
        let members = [
            ServerMember(accountId: "a-zed", userId: "zed", name: "zed", teams: ["finance", "design"]),
            ServerMember(accountId: "a-none"),
            ServerMember(accountId: "a-me", userId: "me", name: "Steve", owner: true),
            ServerMember(accountId: "a-ada", userId: "ada", name: "Ada", teams: ["gone", "owners"], owner: true),
        ]
        let users = ["ada": TeamUser(id: "ada", name: "Ada Lovelace", photo: .init(thumbhash: "hash"))]
        let rows = MemberRow.rows(members, teams: teams, users: users, me: "me")
        XCTAssertEqual(rows.map(\.accountId), ["a-me", "a-ada", "a-zed", "a-none"])
        XCTAssertTrue(rows[0].isMe)
        XCTAssertEqual(rows[1].name, "Ada Lovelace", "the name they saved, as /v0/users has it")
        XCTAssertEqual(rows[1].photo, "hash")
        XCTAssertEqual(rows[1].teams, ["gone"], "a team the list lacks keeps its ID; owners is the flag")
        XCTAssertEqual(rows[2].teams, ["Design", "Finance"])
        XCTAssertFalse(rows[3].arrived)
    }

    // MARK: Invites

    func testAnInviteIntoTeamsNamesThem() async throws {
        let server = Server()
        await server.answer("POST /v0/invites", 201, #"{"invite":{"id":"i1","link":"https://acme.happybases.com/join#t","teams":["design"],"owner":false,"role":"design"}}"#)
        await server.answer("POST /v0/invites", 201, #"{"invite":{"id":"i2","link":"https://acme.happybases.com/join#u","teams":[],"owner":true,"role":"owner"}}"#)
        let client = AgentClient(transport: server, token: "t")
        _ = try await client.invite(email: "ana@acme.com", teams: ["design"], mutationId: "m1")
        _ = try await client.invite(email: nil, owner: true, mutationId: "m2")
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.body), [
            .object(["email": .string("ana@acme.com"), "teams": .array([.string("design")]), "mutationId": .string("m1")]),
            .object(["owner": .bool(true), "mutationId": .string("m2")]),
        ], "`teams` and `owner`, never `role` with them")
    }

    func testInvitesAreListedWithWhereEachStands() async throws {
        let server = Server()
        await server.answer("GET /v0/invites", 200, #"""
        {"invites":[
          {"id":"i3","type":"email","email":"ana@acme.com","status":"pending","teams":["design"],"owner":false,"createdAt":"2026-11-27T10:00:00.000Z","expiresAt":"2026-12-04T10:00:00.000Z","deliveryStatus":"failed","uses":0,"maxUses":1},
          {"id":"i2","type":"link","email":null,"status":"accepted","teams":[],"owner":false,"acceptedAt":"2026-11-20T10:00:00.000Z"},
          {"id":"i1","type":"link","status":"exhausted","teams":[],"owner":true},
          {"id":"i0","status":"something-new"},
          {"status":"pending"}]}
        """#)
        let invites = try await AgentClient(transport: server, token: "t").invites()
        XCTAssertEqual(invites.map(\.id), ["i3", "i2", "i1", "i0"], "one it can't read is left out")
        XCTAssertEqual(invites.map(\.stage), [.pending, .accepted, .ended, .ended], "a status it doesn't know is over")
        XCTAssertEqual(invites[0].email, "ana@acme.com")
        XCTAssertTrue(invites[0].emailFailed)
        XCTAssertTrue(invites[1].isLink)
        XCTAssertTrue(invites[2].owner)
        XCTAssertEqual(ServerInvite.date(invites[0].createdAt), Date(timeIntervalSince1970: 1_795_773_600))
        XCTAssertEqual(ServerInvite.date("2026-11-27T10:00:00Z"), Date(timeIntervalSince1970: 1_795_773_600))
    }

    func testRevokingAndResendingAnInvite() async throws {
        let server = Server()
        await server.answer("DELETE /v0/invites/i3", 204)
        await server.answer("POST /v0/invites/i3/resend", 200, #"{"invite":{"id":"i3","link":"https://acme.happybases.com/join#v","deliveryStatus":"sent"}}"#)
        let client = AgentClient(transport: server, token: "t")
        try await client.revokeInvite("i3")
        let resent = try await client.resendInvite("i3")
        XCTAssertFalse(resent.emailFailed)
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.route), ["DELETE /v0/invites/i3", "POST /v0/invites/i3/resend"])
    }

    // MARK: The directory

    @MainActor
    func testTheMembersPageReadsTeamsAndFacesAndInvitesWhenAsked() async throws {
        let server = Server()
        await server.answer("GET /v0/members", 200, #"{"members":[{"accountId":"acc-ada","userId":"ada","name":"Ada","teams":[],"owner":true}]}"#)
        await server.answer("GET /v0/teams", 200, #"{"teams":[\#(Self.design)]}"#)
        await server.answer("GET /v0/invites", 200, #"{"invites":[{"id":"i1","status":"pending"}]}"#)
        await server.answer("GET /v0/users?ids=ada", 200, #"{"users":[{"id":"ada","name":"Ada Lovelace","photo":{"thumbhash":"h"}}]}"#)
        let directory = TeamDirectory(client: AgentClient(transport: server, token: "t"), page: .members)
        directory.readsInvites = true
        let read = expectation(description: "read")
        directory.changed = { read.fulfill() }
        directory.appear(interval: .seconds(3600))
        await fulfillment(of: [read], timeout: 5)
        directory.disappear()
        XCTAssertTrue(directory.loaded)
        XCTAssertNil(directory.failure)
        XCTAssertEqual(directory.members?.map(\.accountId), ["acc-ada"])
        XCTAssertEqual(directory.teams?.map(\.id), ["design"])
        XCTAssertEqual(directory.invites?.map(\.id), ["i1"])
        XCTAssertEqual(directory.users["ada"]?.photo?.thumbhash, "h")
    }

    @MainActor
    func testARefusedReadSaysSoAndStopsAsking() async throws {
        let server = Server()
        await server.answer("GET /v0/invites", 403, #"{"code":"forbidden","error":"No."}"#)
        await server.answer("GET /v0/teams", 200, #"{"teams":[]}"#)
        let directory = TeamDirectory(client: AgentClient(transport: server, token: "t"), page: .invites)
        let read = expectation(description: "read")
        directory.changed = { read.fulfill() }
        directory.appear(interval: .seconds(3600))
        await fulfillment(of: [read], timeout: 5)
        XCTAssertEqual(directory.failure, .forbidden)
        XCTAssertFalse(directory.loaded)
        let before = await server.sent.count
        directory.refresh()
        XCTAssertNil(directory.reading, "a refusal isn't asked again")
        let after = await server.sent.count
        XCTAssertEqual(before, after)
        directory.disappear()
    }

    @MainActor
    func testADeletedTeamIsMissing() async throws {
        let server = Server()
        let directory = TeamDirectory(client: AgentClient(transport: server, token: "t"), page: .team("gone"))
        let read = expectation(description: "read")
        directory.changed = { read.fulfill() }
        directory.appear(interval: .seconds(3600))
        await fulfillment(of: [read], timeout: 5)
        directory.disappear()
        XCTAssertEqual(directory.failure, .missing)
    }

    /// A team gives its own permissions and those of every team holding
    /// it; one the reader doesn't hold everything of is not theirs to give.
    func testATeamIsGivenOnlyByWhoeverHoldsWhatItGives() {
        let teams = [
            Team(id: "owners", kind: .owners, name: "Owners", teams: ["leads"]),
            Team(id: "leads", name: "Leads", teams: [], permissions: ["config.manage"]),
            Team(id: "design", name: "Design", teams: ["contractors"], permissions: ["content.write", "zones.manage"]),
            Team(id: "contractors", name: "Contractors", permissions: ["content.write"]),
        ]
        XCTAssertEqual(Team.gives("contractors", in: teams), ["content.write", "zones.manage"])
        XCTAssertNil(Team.gives("leads", in: teams), "inside owners gives everything")
        let reader = Permissions(granted: ["content.write"])
        XCTAssertFalse(reader.mayGive("contractors", in: teams), "Design, holding it, gives zones.manage")
        XCTAssertTrue(Permissions(granted: ["content.write", "zones.manage"]).mayGive("design", in: teams))
        XCTAssertFalse(Permissions(granted: ["config.manage"]).mayGive("leads", in: teams))
        XCTAssertTrue(Permissions(owner: true, granted: []).mayGive("leads", in: teams))
    }
}

private func assertThrows<T>(_ expression: @autoclosure () async throws -> T, _ expected: TeamChangeRefusal,
                             file: StaticString = #filePath, line: UInt = #line) async {
    do {
        _ = try await expression()
        XCTFail("didn't throw", file: file, line: line)
    } catch {
        XCTAssertEqual(error as? TeamChangeRefusal, expected, file: file, line: line)
    }
}
