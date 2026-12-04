import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Happy Cloud server's bots are all personal: each a definition every
/// member talks to in a conversation of their own, the Chief of Staff
/// among them. They are listed together, after home's first group, in the
/// server's order, whoever reads them; a daemon's bots, which carry no
/// kind, are listed as they always were.
final class PersonalBotsTests: XCTestCase {
    // MARK: Decoding

    func testABotDecodesItsKindEditabilityInstructionsAndRevision() throws {
        let json = #"""
        {"id":"helper","name":"Release helper","isAdmin":false,"systemKey":null,"status":"active","avatar":null,
         "kind":"personal","editable":true,"instructions":"Ship on Fridays.","revision":3,"version":"v7",
         "agent":{"id":"helper-mine","workspaceId":"w","status":"idle"}}
        """#
        let bot = try JSONDecoder().decode(AgentWire.Bot.self, from: Data(json.utf8))
        XCTAssertEqual(bot.kind, "personal")
        XCTAssertEqual(bot.isAdmin, false)
        XCTAssertEqual(bot.editable, true)
        XCTAssertEqual(bot.instructions, "Ship on Fridays.")
        XCTAssertEqual(bot.revision, 3)
        XCTAssertEqual(bot.version, "v7")
        XCTAssertEqual(bot.agent?.id, "helper-mine", "a personal bot's agent is the reader's own")
    }

    /// A daemon's bot has none of them, and reads as before.
    func testADaemonsBotHasNoKind() throws {
        let json = #"{"id":"research","name":"Research","status":"active","agent":{"id":"a","workspaceId":"w","status":"idle"}}"#
        let bot = try JSONDecoder().decode(AgentWire.Bot.self, from: Data(json.utf8))
        XCTAssertNil(bot.kind)
        XCTAssertNil(bot.editable)
        XCTAssertNil(bot.instructions)
        XCTAssertNil(bot.revision)
    }

    /// A field this build can't read is none, never a lost bot.
    func testFieldsItCantReadAreNone() throws {
        let json = #"{"id":"b","name":"B","kind":"team","editable":"yes","instructions":7,"revision":"3","isAdmin":"no"}"#
        let bot = try JSONDecoder().decode(AgentWire.Bot.self, from: Data(json.utf8))
        XCTAssertEqual(bot.kind, "team")
        XCTAssertNil(bot.editable)
        XCTAssertNil(bot.instructions)
        XCTAssertNil(bot.revision)
        XCTAssertNil(bot.isAdmin)
        let bad = #"{"cursor":"c","profile":{"userId":"u"},"userSettings":[],"projects":[],"workspaces":[],"bots":[{"id":"b","name":"B","kind":5,"editable":"yes","agent":{"id":"a","workspaceId":"w","status":"idle"}}]}"#
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(bad.utf8))
        XCTAssertEqual(desktop.bots?.first?.id, "b", "a bad kind lost the bootstrap")
        XCTAssertNil(desktop.bots?.first?.kind)
        XCTAssertNil(desktop.bots?.first?.editable)
    }

    // MARK: Listing

    private static func bootstrap(bots: String) -> String {
        #"""
        {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[],
         "bots":[\#(bots)],
         "tasks":[{"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"t","status":"idle"}}],
         "taskMemberships":[{"taskId":"t1","orderKey":"a"}],"surfaces":[]}
        """#
    }

    private static let chief = #"{"id":"cos","name":"Chief of Staff","systemKey":"chief_of_staff","isAdmin":true,"kind":"personal","editable":false,"status":"active","agent":{"id":"cos-mine","workspaceId":"cw","status":"idle","subtasks":[{"id":"cos-sub","workspaceId":"cw","parentAgentId":"cos-mine","title":"Hiring","status":"idle"}]}}"#
    private static let helper = #"{"id":"helper","name":"Release helper","isAdmin":false,"kind":"personal","editable":true,"revision":2,"status":"active","agent":{"id":"helper-mine","workspaceId":"hw","status":"idle"}}"#
    private static let notes = #"{"id":"notes","name":"Notes","isAdmin":false,"kind":"personal","editable":false,"status":"active","agent":{"id":"notes-mine","workspaceId":"nw","status":"idle"}}"#

    private func rows(_ bots: String, settings: [String: JSONValue] = [:]) throws -> [Row] {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.bootstrap(bots: bots).utf8))
        return SidebarRows.make(desktop, settings: settings, feed: .init(unread: 0))
    }

    /// The Chief of Staff (and its subtask) is a bot like the others, each
    /// opening the reader's own conversation; it alone is nobody's to edit
    /// or archive.
    func testTheChiefOfStaffIsListedAmongTheBots() throws {
        let rows = try rows([Self.chief, Self.helper, Self.notes].joined(separator: ","))
        XCTAssertEqual(rows.map(\.id), [
            "direct:feed", "direct:artifacts",
            "direct:bots", "bot:cos", "session:cos-sub", "bot:helper", "bot:notes",
            "direct:tasks", "task:t1",
            "direct:projects",
        ])
        let chief = try XCTUnwrap(rows.first { $0.id == "bot:cos" })
        XCTAssertTrue(chief.isHappy)
        XCTAssertFalse(chief.editable)
        XCTAssertFalse(chief.canArchive)
        XCTAssertEqual(chief.agentId, "cos-mine")
        XCTAssertEqual(chief.targetKind, "bot")
        XCTAssertEqual(chief.targetId, "cos")
        XCTAssertTrue(SidebarReorder.movable(chief))
        let helper = try XCTUnwrap(rows.first { $0.id == "bot:helper" })
        XCTAssertTrue(helper.editable)
        XCTAssertEqual(helper.agentId, "helper-mine")
        XCTAssertFalse(try XCTUnwrap(rows.first { $0.id == "bot:notes" }).editable)
        // The bots move among themselves only.
        XCTAssertEqual(SidebarReorder.family(rows, at: rows.firstIndex { $0.id == "bot:helper" }!)?.count, 3)
    }

    /// An older server's `shared` bot is listed with the others too: nothing
    /// is placed by kind any more.
    func testASharedBotFromAnOlderServerIsListedWithTheBots() throws {
        let shared = #"{"id":"desk","name":"Front desk","isAdmin":false,"kind":"shared","status":"active","agent":{"id":"desk-agent","workspaceId":"d","status":"idle"}}"#
        let rows = try rows([shared, Self.helper].joined(separator: ","))
        XCTAssertEqual(Array(rows.map(\.id).prefix(5)), ["direct:feed", "direct:artifacts", "direct:bots", "bot:desk", "bot:helper"])
    }

    /// A setting desktop hid a bot with takes it away, the Chief of Staff's too.
    func testHidingTakesAnyBot() throws {
        let hidden: [String: JSONValue] = [
            "happy-desktop.bot.cos": .object(["hidden": .bool(true)]),
            "happy-desktop.bot.helper": .object(["hidden": .bool(true)]),
        ]
        let rows = try rows([Self.chief, Self.helper, Self.notes].joined(separator: ","), settings: hidden)
        XCTAssertEqual(rows.filter { $0.targetKind == "bot" }.map(\.id), ["bot:notes"])
    }

    /// A daemon's bots carry no kind: listed after the separator, as they
    /// always were, the Chief of Staff among them; none is editable.
    func testADaemonsBotsAreListedAsBefore() throws {
        let legacyChief = #"{"id":"cos","name":"Happy","systemKey":"chief_of_staff","status":"active","agent":{"id":"cos-agent","workspaceId":"cw","status":"idle"}}"#
        let legacy = #"{"id":"research","name":"Research","status":"active","agent":{"id":"research-agent","workspaceId":"r","status":"idle"}}"#
        let rows = try rows([legacyChief, legacy].joined(separator: ","))
        XCTAssertEqual(Array(rows.map(\.id).prefix(5)), ["direct:feed", "direct:artifacts", "direct:bots", "bot:cos", "bot:research"])
        XCTAssertFalse(rows.contains { $0.editable })
        XCTAssertTrue(try XCTUnwrap(rows.first { $0.id == "bot:cos" }).isHappy)
    }
}
