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

    /// A rename makes no version, so an open Space's row is named by the
    /// Space, and knows whether its Edit opens.
    func testAnOpenSpaceTakesItsNewNameAndWhoMayEditIt() throws {
        var opened = OpenedSpaces()
        let row = SpaceApp.Opened(id: SpaceAppTests.id, title: "Old name", preview: false)
        opened.open(row)
        let space = try JSONDecoder().decode(SpaceApp.self, from: Data(SpaceAppTests.object.utf8))
        opened.reconcile(row, with: space)
        XCTAssertEqual(opened.items.first?.title, "Ballot")
        XCTAssertEqual(opened.items.first?.editable, true, "an older server's sharing says a manager")
        let refused = SpaceAppTests.object.replacingOccurrences(of: #""title":"Ballot","#, with: #""title":"Ballot","canEdit":false,"#)
        XCTAssertFalse(try JSONDecoder().decode(SpaceApp.self, from: Data(refused.utf8)).managed, "the server's word over the guess")
    }

    /// A team's picture is read again once it changes, and a server that
    /// says nothing of pictures keeps none.
    func testATeamWearsItsPicture() throws {
        func team(_ image: String) throws -> Team {
            try JSONDecoder().decode(Team.self, from: Data(#"{"id":"design","kind":"custom","name":"Design"\#(image)}"#.utf8))
        }
        let worn = try team(#","image":{"url":"/v0/teams/design/image","digest":"abc"}"#)
        XCTAssertEqual(worn.mark, .image(path: "/v0/teams/design/image?v=abc", thumbhash: nil))
        XCTAssertTrue(worn.servesImage)
        let plain = try team(#","image":null"#)
        XCTAssertNil(plain.mark)
        XCTAssertTrue(plain.servesImage)
        XCTAssertFalse(try team("").servesImage)
        XCTAssertEqual(EntityIconTarget.team("a/b").path, "/v0/teams/a%2Fb/image")
    }

    /// A task the person isn't in carries what its Edit needs.
    func testAnUnjoinedTaskSaysWhetherItMayBeEdited() throws {
        let json = #"""
        {"cursor":"c","health":{"ok":true},"projects":[],"workspaces":[],"taskMemberships":[],
         "tasks":[{"id":"t1","name":"Theirs","status":"active","canEdit":true,"avatar":{"kind":"image","thumbhash":"\#(Self.hash)"},
                   "agent":{"id":"a1","workspaceId":"w","status":"idle"}}]}
        """#
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(json.utf8))
        let row = try XCTUnwrap(SidebarRows.unjoinedTasks(desktop).first)
        XCTAssertEqual(row.canEdit, true)
        XCTAssertTrue(row.ownIcon)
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

    /// A built-in icon is read from its avatar route and drawn on a tile
    /// of its own colour, no thumbhash; Remove Icon takes it away.
    func testABuiltInIconIsDrawnOnItsTile() throws {
        let json = ##"{"kind":"icon","name":"rocket","color":"#ff8800","thumbhash":"\##(Self.hash)"}"##
        let avatar = try JSONDecoder().decode(AgentWire.Avatar.self, from: Data(json.utf8))
        XCTAssertTrue(avatar.isOwn)
        XCTAssertEqual(avatar.builtIn, EntityIcon(name: "rocket", color: "#ff8800"))
        XCTAssertEqual(AgentWire.Avatar.icon(avatar, path: "/v0/tasks/t1/avatar"), .icon(path: "/v0/entity-icons/rocket.png?color=%23ff8800", face: EntityFace(color: "#ff8800")))
        XCTAssertEqual(AgentWire.Avatar.icon(AgentWire.Avatar(thumbhash: Self.hash, kind: "image"), path: "/x"), .image(path: "/x", thumbhash: Self.hash))
        XCTAssertNil(AgentWire.Avatar(kind: "image").builtIn)
        XCTAssertNil(AgentWire.Avatar.icon(AgentWire.Avatar(kind: "sticker"), path: "/x"))
    }

    /// The server's own icon is one address for all who wear it; a custom
    /// one stays at its wearer's, and changes with its artwork or colour.
    func testAnIconIsReadWhereAllWhoWearItReadIt() throws {
        let rocket = AgentWire.Avatar(kind: "icon", source: "catalog", name: "rocket", color: "#1A73E8")
        XCTAssertEqual(AgentWire.Avatar.icon(rocket, path: "/v0/tasks/t1/avatar"), AgentWire.Avatar.icon(rocket, path: "/v0/bots/b1/avatar"))
        func custom(_ hash: String, _ color: String) -> String {
            AgentWire.Avatar(thumbhash: hash, kind: "icon", source: "custom", color: color).iconPath(own: "/v0/tasks/t1/avatar")
        }
        XCTAssertTrue(custom("a", "#1a73e8").hasPrefix("/v0/tasks/t1/avatar?v="))
        XCTAssertEqual(custom("a", "#1a73e8"), custom("a", "#1A73E8"))
        XCTAssertNotEqual(custom("a", "#1a73e8"), custom("b", "#1a73e8"))
        XCTAssertNotEqual(custom("a", "#1a73e8"), custom("a", "#d93025"))
        XCTAssertTrue(EntityIcon.sized(custom("a", "#1a73e8"), pixels: 60).hasSuffix("&size=64"))
        // An artifact keeps where its icon is, through the phone's copy too.
        let artifact = try XCTUnwrap(ArtifactSummary(json: .object(["id": .string("r1"), "type": .string("markdown"),
            "avatar": .object(["kind": .string("icon"), "source": .string("custom"), "color": .string("#1a73e8"), "thumbhash": .string("a")])])))
        let kept = try JSONDecoder().decode(ArtifactSummary.self, from: JSONEncoder().encode(artifact))
        guard case .icon(let path, _)? = kept.faceMark else { return XCTFail("no icon") }
        XCTAssertTrue(path.hasPrefix("/v0/artifacts/r1/image?v="), path)
    }

    /// An icon with a dark tone asks for `theme=dark` in dark mode; art and
    /// an emoji stand on a neutral tile, and the picker starts on them.
    func testArtEmojiAndDarkTones() throws {
        let icon = try JSONDecoder().decode(AgentWire.Avatar.self, from: Data(##"{"kind":"icon","name":"rocket","color":"#1A73E8","darkColor":"#8AB4F8"}"##.utf8))
        XCTAssertEqual(icon.face, EntityFace(color: "#1a73e8", darkColor: "#8ab4f8"))
        XCTAssertEqual(AgentWire.Avatar.icon(icon, path: "/x"), .icon(path: "/v0/entity-icons/rocket.png?color=%231a73e8", face: EntityFace(color: "#1a73e8", darkColor: "#8ab4f8")))
        XCTAssertEqual(EntityIcon.themed("/x?size=64", dark: true), "/x?size=64&theme=dark")
        XCTAssertEqual(EntityIcon.themed("/x", dark: false), "/x")

        let art = try JSONDecoder().decode(AgentWire.Avatar.self, from: Data(##"{"kind":"art","name":"sunrise","thumbhash":"x"}"##.utf8))
        XCTAssertTrue(art.isOwn)
        XCTAssertEqual(art.pick, .art("sunrise"))
        XCTAssertEqual(AgentWire.Avatar.icon(art, path: "/x"), .icon(path: "/v0/entity-icons/art/sunrise.png", face: .neutral))
        let emoji = try JSONDecoder().decode(AgentWire.Avatar.self, from: Data(##"{"kind":"emoji","emoji":"🏳️‍🌈"}"##.utf8))
        XCTAssertEqual(emoji.pick, .emoji("🏳️‍🌈"))
        // Drawn as text, on the neutral tile.
        XCTAssertEqual(AgentWire.Avatar.icon(emoji, path: "/x"), .icon(path: "/x", face: EntityFace(emoji: "🏳️‍🌈")))
        XCTAssertEqual(EntityPick.emoji("🏳️‍🌈").path, "/v0/entity-icons/emoji/1f3f3-fe0f-200d-1f308.png")
        XCTAssertEqual(EntityPick.art("sunrise").path, "/v0/entity-icons/art/sunrise.png")
        XCTAssertEqual(EntityPick.art("sunrise").body, .object(["kind": .string("art"), "name": .string("sunrise")]))
        XCTAssertEqual(EntityPick.emoji("🚀").body, .object(["kind": .string("emoji"), "emoji": .string("🚀")]))
    }

    /// The catalog pairs each colour with its dark tone, drops the tones
    /// that don't pair, and keeps the emoji it can read.
    func testTheCatalogsArtEmojiAndDarkColors() throws {
        let json = ##"{"icons":["rocket"],"colors":["#1A73E8","#d93025"],"darkColors":["#8ab4f8","#f28b82"],"art":["sunrise","sunrise",""],"emoji":[{"emoji":"🚀","name":"rocket","category":"travel","keywords":["launch"]},{"name":"broken"}]}"##
        let catalog = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(json.utf8))
        XCTAssertEqual(catalog.darkColor("#1a73e8"), "#8ab4f8")
        XCTAssertEqual(catalog.art, ["sunrise"])
        XCTAssertEqual(catalog.emoji.map(\.emoji), ["🚀"])
        XCTAssertTrue(catalog.emoji[0].matches("LAUN"))
        XCTAssertFalse(catalog.emoji[0].matches("cat"))
        let unpaired = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(##"{"icons":[],"colors":["#1a73e8","#d93025"],"darkColors":["#8ab4f8"]}"##.utf8))
        XCTAssertEqual(unpaired.darkColors, [])
        XCTAssertNil(unpaired.darkColor("#1a73e8"))
    }

    /// Art is a list of names, in runs by the server's `artSections`; one
    /// untitled run where it sends none.
    func testArtSections() throws {
        let plain = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(#"{"icons":[],"colors":[],"art":["a","b"]}"#.utf8))
        XCTAssertEqual(plain.artBySection.map(\.section), [nil])
        XCTAssertEqual(plain.artBySection.map(\.names), [["a", "b"]])
        // The server's sections, in order; art in none follows untitled, and
        // a name the list doesn't have, or a section that can't be read, is left out.
        let json = #"{"icons":[],"colors":[],"art":["a","b","c","d"],"artSections":[{"id":"work","title":"Work","names":["a","c","zz"]},{"id":"food","title":"Food","names":["b"]},{"id":"bad"}]}"#
        let sectioned = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(json.utf8))
        XCTAssertEqual(sectioned.art, ["a", "b", "c", "d"])
        XCTAssertEqual(sectioned.artSections.map(\.id), ["work", "food"])
        XCTAssertEqual(sectioned.artBySection.map(\.section), ["Work", "Food", nil])
        XCTAssertEqual(sectioned.artBySection.map(\.names), [["a", "c"], ["b"], ["d"]])
    }

    /// The server's edit flags: a bot's picture and name apart, a
    /// channel's, an automaton's and an artifact's.
    func testEditFlags() throws {
        let bot = try JSONDecoder().decode(AgentWire.Bot.self, from: Data(#"{"id":"b1","name":"Happy","canEdit":true,"canRename":false}"#.utf8))
        XCTAssertEqual(bot.canEdit, true)
        XCTAssertEqual(bot.canRename, false)
        let automaton = try JSONDecoder().decode(Automaton.self, from: Data(#"{"id":"a1","name":"Digest","canEdit":false,"canRename":true}"#.utf8))
        XCTAssertEqual(automaton.canEdit, false)
        XCTAssertEqual(automaton.canRename, true)
        let channel = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(#"{"id":"c1","kind":"channel","name":"general","canEdit":true}"#.utf8))
        XCTAssertEqual(channel.canEdit, true)
        let artifact = try XCTUnwrap(ArtifactSummary(json: .object(["id": .string("r1"), "type": .string("markdown"), "canEdit": .bool(false)])))
        XCTAssertEqual(artifact.canEdit, false)
        let older = try JSONDecoder().decode(Automaton.self, from: Data(#"{"id":"a2","name":"Digest"}"#.utf8))
        XCTAssertNil(older.canEdit)
    }

    /// Every entity's targets and an automaton's union: an emoji with no
    /// thumbhash is still its own face.
    func testEveryEntitysAvatar() throws {
        XCTAssertEqual(EntityIconTarget.automaton("a1").path, "/v0/automata/a1/avatar")
        XCTAssertEqual(EntityIconTarget.artifact("r1").path, "/v0/artifacts/r1/image")
        XCTAssertEqual(EntityIconTarget.repository("p1").path, "/v0/repositories/p1/avatar")
        XCTAssertEqual(EntityIconTarget.server.path, "/v0/node/avatar")
        XCTAssertTrue(EntityIconTarget.artifact("r1").needsVersion)
        XCTAssertFalse(EntityIconTarget.automaton("a1").needsVersion)
        let automaton = try JSONDecoder().decode(Automaton.self, from: Data(##"{"id":"a1","name":"Digest","avatar":{"kind":"emoji","emoji":"🚀"}}"##.utf8))
        XCTAssertEqual(automaton.mark, .icon(path: "/v0/automata/a1/avatar", face: EntityFace(emoji: "🚀")))
        XCTAssertEqual(automaton.pick, .emoji("🚀"))
        let plain = try JSONDecoder().decode(Automaton.self, from: Data(#"{"id":"a2","name":"Digest"}"#.utf8))
        XCTAssertEqual(plain.mark, .placeholder(seed: "a2"))
        let artifact = try XCTUnwrap(ArtifactSummary(json: .object(["id": .string("r1"), "type": .string("markdown"), "title": .string("Notes"),
                                                                    "avatar": .object(["kind": .string("art"), "name": .string("sunrise")])])))
        XCTAssertEqual(artifact.faceMark, .icon(path: "/v0/entity-icons/art/sunrise.png", face: .neutral))
        XCTAssertEqual(artifact.pick, .art("sunrise"))
    }

    func testTheIconsBodyAndTilePath() {
        let icon = EntityIcon(name: "rocket", color: "#FF8800")
        XCTAssertEqual(icon.body, .object(["kind": .string("icon"), "name": .string("rocket"), "color": .string("#ff8800")]))
        XCTAssertEqual(icon.path, "/v0/entity-icons/rocket.png?color=%23ff8800")
    }

    /// The grid and the colour row are the server's, in its order; what a
    /// PUT wouldn't take is left out.
    func testTheCatalogIsTheServers() throws {
        let json = ##"{"icons":["rocket","star",null,"rocket",""],"colors":["#5F6368","red",null,"#1a73e8","#5f6368"]}"##
        let catalog = try JSONDecoder().decode(EntityIconCatalog.self, from: Data(json.utf8))
        XCTAssertEqual(catalog.icons, ["rocket", "star"])
        XCTAssertEqual(catalog.colors, ["#5f6368", "#1a73e8"])
    }

    private struct NoComputer: AgentTransport {
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            HTTP1Response(status: 404, body: Data("{}".utf8))
        }
        func close() async {}
    }
}
