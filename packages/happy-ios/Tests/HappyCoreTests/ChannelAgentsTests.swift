import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// @happy agents in channels (happy-cluster `docs/channel-agents.md`): the
/// typed fields decode, older servers' messages and channels still do, and
/// a member's agent's message is never taken for the member's own.
final class ChannelAgentsTests: XCTestCase {
    private func message(_ json: String) throws -> MessagingWire.Message {
        try JSONDecoder().decode(MessagingWire.Message.self, from: Data(json.utf8))
    }

    func testAnAgentsMessageDecodesWithItsAgentReplyAndEmbeds() throws {
        let reply = try message(#"""
        {"id":"m2","channelId":"c","seq":2,"authorUserId":"olga","kind":"agent","agent":{"agentId":"a1","ownerUserId":"olga"},
         "text":"Here **it** is","mentions":[],"attachments":[],"status":"active","createdAt":10,"version":"1","replyToId":"m1","summonsHappy":false,
         "embeds":[
           {"type":"artifact","artifactId":"art","version":3,"title":"Q3 report","artifactKind":"markdown"},
           {"type":"artifact","artifactId":"latest","version":null,"title":"Deck","artifactKind":"html"},
           {"type":"space","spaceId":"sp","title":"Team board"},
           {"type":"genui","document":{"genuiRender":1,"root":"r","elements":{}},"media":[{"index":0,"digest":"sha256:ab","width":800,"height":600}]},
           {"type":"poll","question":"?"},
           {"type":"genui","document":"not a document"}
         ]}
        """#)
        XCTAssertTrue(reply.isAgent)
        XCTAssertEqual(reply.agent, .init(agentId: "a1", ownerUserId: "olga"))
        XCTAssertEqual(reply.replyToId, "m1")
        XCTAssertFalse(reply.isOwn("olga"), "Olga's agent's message isn't Olga's own")
        XCTAssertEqual(reply.embeds.count, 4, "an unknown or broken embed is left out")
        XCTAssertEqual(reply.embeds[0], .artifact(id: "art", version: 3, title: "Q3 report", artifactKind: "markdown"))
        XCTAssertEqual(reply.embeds[1], .artifact(id: "latest", version: nil, title: "Deck", artifactKind: "html"))
        XCTAssertEqual(reply.embeds[2], .space(id: "sp", title: "Team board"))
        guard case .genui(let document, let media) = reply.embeds[3] else { return XCTFail("not a Gen UI embed") }
        XCTAssertEqual(document["root"]?.stringValue, "r")
        XCTAssertEqual(media, [.init(index: 0, digest: "sha256:ab", width: 800, height: 600)])

        // Kept on the phone and read back, it is the same message.
        let kept = try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(reply))
        XCTAssertEqual(kept, reply)
    }

    func testAnOlderServersMessageHasNoneOfTheNewFields() throws {
        let old = try message(#"{"id":"m","channelId":"c","seq":1,"authorUserId":"steve","text":"@happy hi","createdAt":1}"#)
        XCTAssertEqual(old.kind, .user)
        XCTAssertNil(old.agent)
        XCTAssertNil(old.replyToId)
        XCTAssertEqual(old.embeds, [])
        XCTAssertFalse(old.summonsHappy)
        XCTAssertTrue(old.isOwn("steve"))

        let summons = try message(#"{"id":"m","channelId":"c","seq":1,"authorUserId":"steve","kind":"user","text":"@happy hi","createdAt":1,"summonsHappy":true,"embeds":null,"agent":null}"#)
        XCTAssertTrue(summons.summonsHappy)
        XCTAssertEqual(summons.embeds, [])
        XCTAssertNil(summons.agent)
    }

    func testAnAgentKindWithoutItsAgentIsDrawnAsItsAuthors() throws {
        let broken = try message(#"{"id":"m","channelId":"c","seq":1,"authorUserId":"olga","kind":"agent","text":"hi","createdAt":1}"#)
        XCTAssertEqual(broken.kind, .user)
        XCTAssertNil(broken.agent)
    }

    func testAgentsWorkingDecodesAndIsNilWhereNothingWasSaid() throws {
        let json = #"{"id":"c","kind":"channel","name":"general","visibility":"public","createdBy":"s","version":"1","agentsWorking":[{"agentId":"a","ownerUserId":"olga","since":1700000000000,"replyToId":"m1"},{"agentId":"broken"}]}"#
        let channel = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(json.utf8))
        XCTAssertEqual(channel.agentsWorking, [.init(agentId: "a", ownerUserId: "olga", since: 1_700_000_000_000, replyToId: "m1")])
        let older = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(#"{"id":"c","kind":"channel","name":"general","visibility":"public","createdBy":"s","version":"1"}"#.utf8))
        XCTAssertNil(older.agentsWorking)
        XCTAssertEqual(older.working, [])
        // What a snapshot says wins; one that says nothing keeps what was held.
        XCTAssertEqual(MessagingRules.mergeChannel(older, into: channel).working.map(\.agentId), ["a"])
        var cleared = older
        cleared.agentsWorking = []
        XCTAssertEqual(MessagingRules.mergeChannel(cleared, into: channel).working, [])
    }

    private func joined(read: Int = 4) -> MessagingWire.JoinedChannel {
        .init(channel: .init(id: "c", kind: .channel, name: "team", visibility: .public, createdBy: "me", lastSeq: read, version: "v1"),
              membership: .init(notify: .mentions), read: .init(readSeq: read, lastSeq: read))
    }

    private func working(_ working: Bool, agent: String = "a1", owner: String = "olga") -> JSONValue {
        .object(["type": .string("messaging.agent_working"), "payload": .object([
            "channelId": .string("c"), "agentId": .string(agent), "ownerUserId": .string(owner), "working": .bool(working), "replyToId": .string("m1"), "at": .number(42),
        ])])
    }

    func testAgentWorkingEventsStartAndStopTheIndicator() throws {
        guard case .changed(let started) = MessagingRules.apply(working(true), to: [joined()], me: "me") else { return XCTFail("not applied") }
        XCTAssertEqual(started[0].channel.working, [.init(agentId: "a1", ownerUserId: "olga", since: 42, replyToId: "m1")])
        guard case .changed(let two) = MessagingRules.apply(working(true, agent: "a2", owner: "me"), to: started, me: "me") else { return XCTFail("not applied") }
        XCTAssertEqual(two[0].channel.working.map(\.ownerUserId), ["olga", "me"])
        XCTAssertEqual(MessagingRules.apply(working(true), to: started, me: "me"), .none, "the same start again changes nothing")
        guard case .changed(let stopped) = MessagingRules.apply(working(false), to: two, me: "me") else { return XCTFail("not applied") }
        XCTAssertEqual(stopped[0].channel.working.map(\.agentId), ["a2"])
        XCTAssertEqual(MessagingRules.apply(working(false, agent: "gone"), to: stopped, me: "me"), .none)
    }

    func testTheReadersOwnAgentsReplyIsUnreadAndRings() throws {
        let reply = MessagingWire.Message(id: "r", channelId: "c", seq: 5, authorUserId: "me", kind: .agent, text: "Done", createdAt: Date().timeIntervalSince1970 * 1000,
                                          agent: .init(agentId: "a", ownerUserId: "me"), replyToId: "m4")
        let event: JSONValue = .object(["type": .string("messaging.message.created"), "payload": .object(["message": try JSONValue.decode(JSONEncoder().encode(reply))])])
        guard case .changed(let list) = MessagingRules.apply(event, to: [joined()], me: "me") else { return XCTFail("not applied") }
        XCTAssertEqual(list[0].read.unread, 1, "an agent's answer isn't the reader's own post")
        XCTAssertEqual(list[0].read.readSeq, 4)
        // Their channel tells them of mentions only; their own agent's answer still rings.
        XCTAssertEqual(MessagingRules.chimes(event, in: [joined()], me: "me", now: reply.createdAt), "c")
        var muted = joined()
        muted.membership.notify = .none
        XCTAssertNil(MessagingRules.chimes(event, in: [muted], me: "me", now: reply.createdAt))
        XCTAssertNil(MessagingRules.chimes(event, in: [joined()], me: "someone", now: reply.createdAt))
    }

    func testAnAgentsMessagesAreARunOfTheirOwn() {
        let mine = MessagingWire.Message(id: "m", channelId: "c", seq: 1, authorUserId: "olga", text: "@happy?", createdAt: 0)
        let agent = MessagingWire.Message(id: "r", channelId: "c", seq: 2, authorUserId: "olga", kind: .agent, text: "Yes", createdAt: 1, agent: .init(agentId: "a", ownerUserId: "olga"))
        XCTAssertTrue(MessagingRules.startsGroup(agent, after: mine))
        XCTAssertTrue(MessagingRules.startsGroup(mine, after: agent))
        var second = agent
        second.id = "r2"
        XCTAssertFalse(MessagingRules.startsGroup(second, after: agent))
        XCTAssertEqual(MessagingRules.firstUnread([mine, agent], readSeq: 0, me: "olga"), "r")
    }

    func testTheHappyTokenStandsAloneInAnyCase() {
        func found(_ text: String) -> [String] { MessagingRules.happyRanges(in: text).map { (text as NSString).substring(with: $0) } }
        XCTAssertEqual(found("@happy what is up"), ["@happy"])
        XCTAssertEqual(found("hey @Happy, and @HAPPY."), ["@Happy", "@HAPPY"])
        XCTAssertEqual(found("(@happy)"), ["@happy"])
        XCTAssertEqual(found("mail me@happy.dev"), [])
        XCTAssertEqual(found("@happyish or x@happy or .@happy or @@happy"), [])
        XCTAssertEqual(found("no token"), [])
    }

    func testTheComposersAtOffersHappyFirstWithoutAMention() {
        let ada = TeamUser(id: "ada", name: "Ada Lovelace")
        let hap = TeamUser(id: "hap", name: "Hapsburg")
        let all = Mentions.suggestions("@", in: [ada, hap], me: nil, happy: true)
        XCTAssertEqual(all.map(\.key), ["happy", "user-ada", "user-hap"])
        XCTAssertEqual(Mentions.suggestions("@hap", in: [ada, hap], me: nil, happy: true).map(\.key), ["happy", "user-hap"])
        XCTAssertEqual(Mentions.suggestions("@ada", in: [ada, hap], me: nil, happy: true).map(\.key), ["user-ada"])
        XCTAssertEqual(Mentions.suggestions("@", in: [ada], me: nil).map(\.key), ["user-ada"], "an agent's composer has no Happy")
        let picked = Mentions.apply(Mentions.happy(ChannelAgent()), to: "ask @ha", selection: NSRange(location: 7, length: 0))
        XCTAssertEqual(picked.text, "ask @happy ")
        XCTAssertEqual(MessagingRules.mentions(in: picked.text, picked: [:]), [], "Happy is never a mention")
    }

    func testTheComposersAtOffersTheAgentAsTheServerCallsIt() {
        let jarvis = ChannelAgent(name: "Jarvis", mark: .image(path: "/v0/bots/b/avatar", thumbhash: nil))
        let offered = Mentions.suggestions("@", in: [], me: nil, happy: true, agent: jarvis)
        XCTAssertEqual(offered.map(\.kind), [.happy(jarvis)])
        XCTAssertEqual(offered.map(\.text), ["@happy"], "the one word the server reads")
        for typed in ["@jar", "@Jarvis", "@hap"] {
            XCTAssertEqual(Mentions.suggestions(typed, in: [], me: nil, happy: true, agent: jarvis).map(\.key), ["happy"], typed)
        }
        XCTAssertEqual(Mentions.suggestions("@jarl", in: [], me: nil, happy: true, agent: jarvis), [])
        XCTAssertEqual(ChannelAgent(name: " "), ChannelAgent(), "a blank name is none")
    }

    func testTheOwnersLinkReadsItsAgent() async throws {
        let transport = AgentLinkTransport([#"{"agentId":"a1"}"#, #"{"agentId":null}"#])
        let client = AgentClient(transport: transport, token: "t", signsIn: true)
        let found = try await client.channelAgent("c 1")
        XCTAssertEqual(found, "a1")
        let none = try await client.channelAgent("c")
        XCTAssertNil(none)
        let paths = await transport.requests
        XCTAssertEqual(paths, ["GET /v0/messaging/channels/c%201/agent", "GET /v0/messaging/channels/c/agent"])
    }
}

private actor AgentLinkTransport: AgentTransport {
    var responses: [String]
    var requests: [String] = []

    init(_ responses: [String]) { self.responses = responses }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        requests.append("\(method) \(path)")
        guard !responses.isEmpty else { throw AgentClientError.invalidResponse }
        return HTTP1Response(status: 200, body: Data(responses.removeFirst().utf8))
    }

    func close() {}
}
