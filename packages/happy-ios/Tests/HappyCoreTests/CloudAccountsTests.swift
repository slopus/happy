import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Happy Cloud's accounts as desktop now shows them: grouped Team and
/// Personal, a table per vendor, each account's windows and resets
/// (`GET /v0/account-usage/{connection}`), and the composer's pool.
final class CloudAccountsTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_765_000_000)
    private func ms(_ minutes: Double) -> Double { (now.timeIntervalSince1970 + minutes * 60) * 1000 }

    private var listing: String {
        #"""
        {"providers":[
          {"id":"operator:openai","name":"Happy (free)","scope":"team","source":"operator","vendors":["openai"],"models":[],"credentialCount":0},
          {"id":"claude-code","name":"Claude Code","scope":"team","source":"tenant","vendors":["claude-code"],"models":[],"credentialCount":3,
           "credentials":[
             {"id":"c1","vendor":"claude-code","kind":"oauth","label":"Claude Code Steve","enabled":true,"state":"ready"},
             {"id":"c2","vendor":"claude-code","kind":"oauth","label":"Claude max (ann@x.com)","enabled":true,"state":"cooling","coolingUntil":\#(ms(30))},
             {"id":"c3","vendor":"claude-code","kind":"oauth_token","label":"Claude (setup token)","enabled":true,"state":"invalid"}]},
          {"id":"codex","name":"ChatGPT","scope":"team","source":"tenant","vendors":[],"models":[],"credentialCount":1},
          {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex","openai"],"models":[],"credentialCount":2,
           "credentials":[
             {"id":"p1","vendor":"codex","kind":"oauth","label":"ChatGPT pro (kirill@x.com)","enabled":true,"state":"ready","type":"imported_oauth"},
             {"id":"p2","vendor":"openai","kind":"api_key","label":"OpenAI API key","enabled":false,"state":"ready"}]}
        ]}
        """#
    }

    private var teamUsage: String {
        #"""
        {"providerId":"claude-code","sampledAt":\#(ms(-2)),
         "pool":{"accounts":2,"utilization":60,"windows":[{"id":"fiveHour","durationMs":18000000,"utilization":30},{"id":"weekly","durationMs":null,"utilization":47.5}]},
         "accounts":[
           {"id":"c1","label":"Claude Code Steve","vendor":"claude-code","plan":"max","active":true,"metered":true,"utilization":61,
            "windows":[{"id":"fiveHour","durationMs":18000000,"utilization":20,"resetsAt":\#(ms(90))},{"id":"weekly","utilization":61,"resetsAt":\#(ms(3000))},{"id":"someday","utilization":5}]},
           {"id":"c2","label":"Claude max (ann@x.com)","vendor":"claude-code","plan":"max","active":true,"metered":true,"utilization":40,
            "windows":[{"id":"fiveHour","utilization":40,"resetsAt":\#(ms(45))},{"id":"weekly","utilization":34,"resetsAt":null}]},
           {"id":"c3","label":"Claude (setup token)","vendor":"claude-code","plan":null,"active":false,"metered":false,"utilization":null,"windows":[]}]}
        """#
    }

    private func read() async throws -> ([CloudProvider], [String: CloudAccountUsage]) {
        let server = ProvidersServer()
        await server.answer("GET /v0/cloud/providers", 200, listing)
        await server.answer("GET /v0/account-usage/claude-code", 200, teamUsage)
        await server.answer("GET /v0/account-usage/private", 200, #"{"providerId":"private","sampledAt":null,"pool":null,"accounts":[{"id":"p1","plan":"pro","active":true,"windows":[{"id":"weekly","utilization":12,"resetsAt":\#(ms(600))}]}]}"#)
        let client = AgentClient(transport: server, token: "t")
        let providers = try await client.cloudProviders()
        let usage = await client.cloudAccountUsage(of: providers)
        let routes = await server.routes
        XCTAssertFalse(routes.contains("GET /v0/account-usage/codex"), "the team's ChatGPT lists no accounts to this reader: not asked")
        XCTAssertFalse(routes.contains { $0.contains("operator") })
        return (providers, usage)
    }

    func testUsageReadsEachAccountsWindowsAndThePool() async throws {
        let (_, usage) = try await read()
        let team = try XCTUnwrap(usage["claude-code"])
        XCTAssertEqual(team.pool?.accounts, 2)
        XCTAssertEqual(team.pool?.left, 53, "the tightest window's mean: the week's 47.5% used")
        let steve = try XCTUnwrap(team.account("c1"))
        XCTAssertEqual(steve.plan, "max")
        XCTAssertEqual(steve.windows.map(\.id), [.fiveHour, .weekly], "a window this build doesn't know is left out")
        XCTAssertEqual(steve.window(.weekly)?.left, 39)
        XCTAssertEqual(steve.window(.fiveHour)?.resetsAt, Date(timeIntervalSince1970: ms(90) / 1000))
        XCTAssertNil(team.account("c2")?.window(.weekly)?.resetsAt, "a reset that passed reads as none")
        XCTAssertEqual(usage["private"]?.account("p1")?.plan, "pro")
    }

    func testAccountsAreGroupedTeamThenPersonalAVendorATable() async throws {
        let (providers, usage) = try await read()
        let groups = CloudAccountGroup.build(providers, usage: usage)
        XCTAssertEqual(groups.map(\.kind), [.team, .personal], "the operator's free connection is no group")

        let team = groups[0]
        XCTAssertEqual(team.sections.map(\.name), ["Claude Code", "ChatGPT"])
        XCTAssertEqual(team.accounts, 4)
        XCTAssertEqual(team.signedOut, 1)
        XCTAssertEqual(team.sections[0].pool?.left, 53)
        XCTAssertTrue(team.sections[1].hidden, "accounts the reader may not see: said, not listed")
        let rows = team.sections[0].rows
        XCTAssertEqual(rows.map(\.name), ["Steve", "ann@x.com", nil], "names without the service; a label naming nothing is unlabeled")
        XCTAssertEqual(rows[0].plan, "Max")
        XCTAssertEqual(rows[0].auth, .signIn)
        XCTAssertEqual(rows[0].windows.map(\.id), [.weekly, .fiveHour], "Weekly before Session, as desktop's columns")
        XCTAssertNil(rows[0].note)
        XCTAssertEqual(rows[1].restingUntil, Date(timeIntervalSince1970: ms(30) / 1000))
        XCTAssertEqual(rows[2].auth, .setupToken)
        XCTAssertEqual(rows[2].note, .signedOut)

        let personal = groups[1]
        XCTAssertEqual(personal.sections.map(\.name), ["ChatGPT", "OpenAI"], "the person's own, a table per vendor")
        XCTAssertNil(personal.sections[0].pool, "a connection of two vendors has no one average")
        XCTAssertEqual(personal.sections[0].rows.first?.auth, .imported)
        XCTAssertEqual(personal.sections[0].rows.first?.name, "kirill@x.com")
        XCTAssertEqual(personal.sections[1].rows.first?.note, .paused)
        XCTAssertEqual(personal.paused, 1)
    }

    func testAGroupWithNothingShowsOnlyWhereThePersonMayAdd() {
        XCTAssertEqual(CloudAccountGroup.build([], usage: [:]).count, 0)
        let groups = CloudAccountGroup.build([], usage: [:], team: false, personal: true)
        XCTAssertEqual(groups.map(\.kind), [.personal])
        XCTAssertEqual(groups.first?.sections.count, 0)
    }

    func testAnAccountsOwnName() {
        XCTAssertEqual(CloudAccountName.name("Claude Code Steve", vendor: "claude-code"), "Steve")
        XCTAssertEqual(CloudAccountName.name("ChatGPT pro (ann@x.com)", vendor: "codex"), "ann@x.com")
        XCTAssertEqual(CloudAccountName.name("Codex Kirill", vendor: "codex"), "Kirill")
        XCTAssertEqual(CloudAccountName.name("Work", vendor: "codex"), "Work")
        XCTAssertNil(CloudAccountName.name("Anthropic API key", vendor: "anthropic"))
        XCTAssertNil(CloudAccountName.name("Claude (setup token)", vendor: "claude-code"))
        XCTAssertNil(CloudAccountName.name("", vendor: "codex"))
    }

    func testTheComposerReadsThePoolAndEachAccount() async throws {
        let (providers, usage) = try await read()
        let credentials = try XCTUnwrap(providers.first { $0.id == "claude-code" }?.credentials)
        let read = AccountUsage.cloud(try XCTUnwrap(usage["claude-code"]), credentials: credentials, now: now)
        let pool = try XCTUnwrap(read["claude-code"])
        XCTAssertEqual(pool.week?.left, 53)
        XCTAssertEqual(pool.session?.left, 70)
        XCTAssertEqual(pool.session?.resetsAt, Date(timeIntervalSince1970: ms(45) / 1000), "the pool's session starts over when its next account's does")
        XCTAssertEqual(pool.week?.resetsAt, Date(timeIntervalSince1970: ms(3000) / 1000))
        XCTAssertEqual(read["c1"]?.week?.left, 39)
        XCTAssertEqual(read["c1"]?.planName, "Max")
        XCTAssertEqual(read["c2"]?.limited, true, "resting: held back until it cools")
        XCTAssertEqual(read["c3"]?.signedOut, true)
    }
}
