import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Icons of their own (`capabilities.entityAvatars`): a task's replaces its
/// owner's face, a channel's its hash and a Space's its layers, each read
/// at its own avatar route with its thumbhash while it loads; anything but
/// an image keeps the usual mark.
final class EntityIconTests: XCTestCase {
    private static let hash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
    private static let fixture = #"""
    {"cursor":"c1","profile":{"userId":"u1"},"userSettings":[],"projects":[],"workspaces":[],"bots":[],
     "tasks":[{"id":"t1","name":"One","avatar":{"kind":"image","source":"user","thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"},"agent":{"id":"t1-agent","workspaceId":"t","status":"idle"}},
              {"id":"t2","name":"Two","agent":{"id":"t2-agent","workspaceId":"t","status":"idle"}}],
     "taskMemberships":[{"taskId":"t1"},{"taskId":"t2"}],
     "surfaces":[]}
    """#

    private func decoded() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(Self.fixture.utf8))
    }

    private func row(_ label: String, _ desktop: DesktopSnapshot) throws -> Row {
        try XCTUnwrap(SidebarRows.make(desktop, settings: [:]).first { $0.label == label })
    }

    func testATaskWearsItsOwnIcon() throws {
        let desktop = try decoded()
        let one = try row("One", desktop)
        XCTAssertEqual(one.mark, .image(path: "/v0/tasks/t1/avatar", thumbhash: Self.hash))
        XCTAssertTrue(one.ownIcon)
        let two = try row("Two", desktop)
        XCTAssertEqual(two.mark, .placeholder(seed: "t2"))
        XCTAssertFalse(two.ownIcon)
    }

    /// `task.updated` sets and takes away the icon in place; nothing else
    /// about the task changes.
    func testAnUpdateSetsAndRemovesTheIcon() throws {
        var desktop = try decoded()
        func updated(_ avatar: JSONValue) -> JSONValue {
            .object(["type": "task.updated", "payload": .object(["taskId": "t2", "changes": .object(["avatar": avatar])])])
        }
        let set = updated(.object(["kind": "image", "source": "user", "thumbhash": .string(Self.hash)]))
        XCTAssertEqual(HomeEvent.apply(set, to: &desktop), .applied)
        XCTAssertEqual(try row("Two", desktop).mark, .image(path: "/v0/tasks/t2/avatar", thumbhash: Self.hash))
        XCTAssertEqual(HomeEvent.apply(updated(.null), to: &desktop), .applied)
        XCTAssertEqual(try row("Two", desktop).mark, .placeholder(seed: "t2"))
        XCTAssertFalse(try row("Two", desktop).ownIcon)
        XCTAssertEqual(try row("One", desktop).mark, .image(path: "/v0/tasks/t1/avatar", thumbhash: Self.hash))
    }

    func testAChannelWearsItsIconAndSaysWhoMayChangeIt() throws {
        func joined(_ id: String, avatar: String, role: String) throws -> MessagingWire.JoinedChannel {
            let json = #"{"channel":{"id":"\#(id)","kind":"channel","name":"\#(id)","visibility":"public","createdBy":"steve","avatar":\#(avatar)},"#
                + #""membership":{"role":"\#(role)","notify":"all"},"read":{"readSeq":0,"lastSeq":0}}"#
            return try JSONDecoder().decode(MessagingWire.JoinedChannel.self, from: Data(json.utf8))
        }
        let iconed = MessagingRows.row(try joined("design", avatar: #"{"kind":"image","thumbhash":"\#(Self.hash)"}"#, role: "admin"),
                                       me: "steve", names: [:], photos: [:])
        XCTAssertEqual(iconed.mark, .image(path: "/v0/messaging/channels/design/avatar", thumbhash: Self.hash))
        XCTAssertTrue(iconed.isChannel)
        XCTAssertTrue(iconed.ownIcon)
        XCTAssertTrue(iconed.channelAdmin)
        let plain = MessagingRows.row(try joined("humans", avatar: "null", role: "member"), me: "steve", names: [:], photos: [:])
        XCTAssertEqual(plain.mark, .glyph("hash"))
        XCTAssertFalse(plain.ownIcon)
        XCTAssertFalse(plain.channelAdmin)
    }

    func testASpaceWearsItsIconWhereItIsOpen() throws {
        let object = SpaceAppTests.object.replacingOccurrences(of: #""title":"Ballot","#, with: #""title":"Ballot","avatar":{"kind":"image","thumbhash":"\#(Self.hash)"},"#)
        let space = try JSONDecoder().decode(SpaceApp.self, from: Data(object.utf8))
        XCTAssertEqual(space.icon, .image(path: "/v0/spaces/\(SpaceAppTests.id)/avatar", thumbhash: Self.hash))
        let plain = try JSONDecoder().decode(SpaceApp.self, from: Data(SpaceAppTests.object.utf8))
        XCTAssertNil(plain.icon)
        var opened = OpenedSpaces()
        let draft = SpaceApp.Opened(id: SpaceAppTests.id, title: "Ballot", preview: false)
        opened.open(draft)
        opened.reconcile(draft, with: space)
        XCTAssertEqual(opened.items.first?.icon, space.icon)
    }

    /// Change Icon… follows what every bootstrap's health says, as the
    /// store publishes it, rather than one read of its own that a failure
    /// or a race with the bootstrap left saying no for the session.
    func testTheOfferFollowsTheServedHealth() async throws {
        let store = Store(client: AgentClient(transport: NoComputer(), token: "t"))
        var updates = store.updates.makeAsyncIterator()
        await store.externalCapabilities(AgentWire.Health.Capabilities(entityAvatars: true))
        let offered = await updates.next()
        XCTAssertEqual(offered?.references.servesEntityAvatars, true)
        await store.externalCapabilities(nil)
        let withdrawn = await updates.next()
        XCTAssertEqual(withdrawn?.references.servesEntityAvatars, false)
    }

    /// A built-in icon is drawn from its avatar route as a picture is,
    /// over its thumbhash, and Remove Icon takes it away; its name and
    /// colours only preselect the picker.
    func testABuiltInIconIsDrawnAsAPicture() throws {
        let json = ##"{"kind":"icon","name":"rocket","primary":"#ff8800","secondary":"#112233","thumbhash":"\##(Self.hash)"}"##
        let avatar = try JSONDecoder().decode(AgentWire.Avatar.self, from: Data(json.utf8))
        XCTAssertTrue(avatar.isOwn)
        XCTAssertEqual(avatar.builtIn, EntityIcon(name: "rocket", primary: "#ff8800", secondary: "#112233"))
        XCTAssertEqual(AgentWire.Avatar.icon(avatar, path: "/v0/tasks/t1/avatar"), .image(path: "/v0/tasks/t1/avatar", thumbhash: Self.hash))
        XCTAssertNil(AgentWire.Avatar(kind: "image").builtIn)
        XCTAssertNil(AgentWire.Avatar.icon(AgentWire.Avatar(kind: "emoji"), path: "/x"))
    }

    func testTheIconsBodyAndTilePath() {
        let icon = EntityIcon(name: "rocket", primary: "#FF8800", secondary: "#112233")
        XCTAssertEqual(icon.body, .object(["kind": .string("icon"), "name": .string("rocket"), "primary": .string("#ff8800"), "secondary": .string("#112233")]))
        XCTAssertEqual(icon.path, "/v0/entity-icons/rocket.png?primary=%23ff8800&secondary=%23112233")
    }

    /// The grid and the colour rows are the server's, in its order; what a
    /// PUT wouldn't take is left out.
    func testTheCatalogIsTheServers() throws {
        let json = ##"{"icons":["rocket","star",null,"rocket",""],"palette":[{"primary":"#5F6368","secondary":"#dadce0"},{"primary":"red","secondary":"#f6aea9"},{"primary":"#1a73e8"}]}"##
        let catalog = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(json.utf8))
        XCTAssertEqual(catalog.icons, ["rocket", "star"])
        XCTAssertEqual(catalog.palette, [EntityIconCatalog.Pair(primary: "#5f6368", secondary: "#dadce0")])
        XCTAssertEqual(catalog.secondary(for: "#5F6368"), "#dadce0")
        XCTAssertNil(catalog.secondary(for: "#000000"))
    }

    private struct NoComputer: AgentTransport {
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            HTTP1Response(status: 404, body: Data("{}".utf8))
        }
        func close() async {}
    }
}
