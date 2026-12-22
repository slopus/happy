import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A Happy Cloud server's Chief of Staff: known by its `systemKey` alone,
/// and never archived.
final class ChiefOfStaffTests: XCTestCase {
    /// Named "Archivist" so a name could never be what tells it apart.
    static let desktop = #"""
    {"cursor":"c","profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],
     "bots":[
       {"id":"cos","name":"Archivist","systemKey":"chief_of_staff","status":"active","canArchive":true,"agent":{"id":"cos-agent","workspaceId":"w1","status":"idle"}},
       {"id":"helper","name":"Chief of Staff","status":"active","canArchive":true,"agent":{"id":"helper-agent","workspaceId":"w2","status":"idle"}}],
     "tasks":[],"taskMemberships":[],"surfaces":[]}
    """#

    func testTheChiefOfStaffIsKnownByItsSystemKeyAndNeverArchived() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.desktop.utf8))
        let rows = SidebarRows.make(desktop, settings: [:])
        let cos = try XCTUnwrap(rows.first { $0.agentId == "cos-agent" })
        let helper = try XCTUnwrap(rows.first { $0.agentId == "helper-agent" })
        XCTAssertTrue(cos.isHappy)
        XCTAssertFalse(cos.canArchive, "the server's canArchive doesn't make the Chief of Staff archivable")
        XCTAssertFalse(helper.isHappy, "a bot named Chief of Staff is only a bot")
        XCTAssertTrue(helper.canArchive)
    }
}

/// The name a server's Chief of Staff goes by: the bootstrap's
/// `chiefOfStaff`, else its `chief_of_staff` bot's, renamed by its
/// `bot.updated` and kept per connection.
final class ChiefOfStaffNameTests: XCTestCase {
    private func desktop(_ chief: String?, bots: String = #"[{"id":"cos","name":"Archivist","systemKey":"chief_of_staff","status":"active"}]"#) throws -> DesktopSnapshot {
        let json = #"{"cursor":"c","projects":[],"bots":\#(bots)\#(chief.map { #","chiefOfStaff":\#($0)"# } ?? "")}"#
        return try JSONDecoder().decode(DesktopSnapshot.self, from: Data(json.utf8))
    }

    func testTheBootstrapNamesItElseItsBotElseNothing() throws {
        XCTAssertEqual(try desktop(#"{"botId":"cos","name":"Happy"}"#).chiefOfStaffName, "Happy")
        XCTAssertEqual(try desktop(#"{"botId":"cos","name":"Happy"}"#).chiefOfStaff, .init(botId: "cos", name: "Happy"))
        XCTAssertEqual(try desktop(nil).chiefOfStaffName, "Archivist", "an older server: its chief_of_staff bot's name")
        XCTAssertEqual(try desktop("null").chiefOfStaffName, "Archivist")
        XCTAssertEqual(try desktop(#"{"botId":"cos","name":"  "}"#).chiefOfStaffName, "Archivist", "a blank name isn't one")
        XCTAssertEqual(try desktop(#"{"name":7}"#).chiefOfStaff, nil, "one it can't read is none, never a lost bootstrap")
        XCTAssertNil(try desktop(nil, bots: #"[{"id":"b","name":"Helper"}]"#).chiefOfStaffName, "no Chief of Staff: the generic words")
    }

    func testARenameIsLaidOverTheBootstrap() throws {
        var served = try desktop(#"{"botId":"cos","name":"Happy"}"#)
        let renamed: JSONValue = .object(["botId": .string("cos"), "changes": .object(["name": .string("Jarvis")])])
        XCTAssertTrue(served.renameChiefOfStaff(renamed))
        XCTAssertEqual(served.chiefOfStaffName, "Jarvis")
        XCTAssertEqual(served.bots?.first?.name, "Jarvis")
        XCTAssertFalse(served.renameChiefOfStaff(renamed), "the same name again changes nothing")

        var older = try desktop(nil)
        XCTAssertTrue(older.renameChiefOfStaff(renamed), "an older server's bot is known by its system key")
        XCTAssertEqual(older.chiefOfStaffName, "Jarvis")

        var other = try desktop(nil)
        XCTAssertFalse(other.renameChiefOfStaff(.object(["botId": .string("b2"), "changes": .object(["name": .string("Other")])])), "another bot's rename")
        XCTAssertFalse(other.renameChiefOfStaff(.object(["botId": .string("cos"), "changes": .object(["status": .string("active")])])), "no new name")
        XCTAssertEqual(other.chiefOfStaffName, "Archivist")
    }

    func testTheNameIsKeptPerConnection() throws {
        let suite = "ChiefOfStaffNameTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertNil(ChiefOfStaffName.kept(for: "a", defaults: defaults))
        ChiefOfStaffName.keep("Happy", for: "a", defaults: defaults)
        ChiefOfStaffName.keep("Jarvis", for: "b", defaults: defaults)
        ChiefOfStaffName.keep(nil, for: "a", defaults: defaults)
        ChiefOfStaffName.keep(" ", for: "b", defaults: defaults)
        XCTAssertEqual(ChiefOfStaffName.kept(for: "a", defaults: defaults), "Happy", "nothing heard keeps what was")
        XCTAssertEqual(ChiefOfStaffName.kept(for: "b", defaults: defaults), "Jarvis")
        ChiefOfStaffName.forget("a", defaults: defaults)
        XCTAssertNil(ChiefOfStaffName.kept(for: "a", defaults: defaults))
        XCTAssertEqual(ChiefOfStaffName.kept(for: "b", defaults: defaults), "Jarvis")
    }
}
