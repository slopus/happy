import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// `@channel` (happy-cluster API.md, Happy Messaging): the composer offers
/// it where asked, a send carries `mentionsChannel` only while the picked
/// token stays, and a message's flag mentions every member but its writer.
final class ChannelMentionsTests: XCTestCase {
    private func message(_ json: String) throws -> MessagingWire.Message {
        try JSONDecoder().decode(MessagingWire.Message.self, from: Data(json.utf8))
    }

    func testTheFlagDecodesAndAnOlderServersMessageHasNone() throws {
        let everyone = try message(#"{"id":"m","channelId":"c","seq":1,"authorUserId":"ann","text":"@channel lunch","createdAt":1,"mentionsChannel":true}"#)
        XCTAssertTrue(everyone.mentionsChannel)
        let older = try message(#"{"id":"m","channelId":"c","seq":1,"authorUserId":"ann","text":"@channel lunch","createdAt":1}"#)
        XCTAssertFalse(older.mentionsChannel)
        let kept = try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(everyone))
        XCTAssertTrue(kept.mentionsChannel)
    }

    func testItMentionsEveryoneButItsWriter() {
        let everyone = MessagingWire.Message(id: "m", channelId: "c", seq: 1, authorUserId: "ann", text: "@channel", createdAt: 0, mentionsChannel: true)
        XCTAssertTrue(everyone.mentions("steve"))
        XCTAssertFalse(everyone.mentions("ann"))
        let plain = MessagingWire.Message(id: "m", channelId: "c", seq: 1, authorUserId: "ann", text: "@channel", createdAt: 0)
        XCTAssertFalse(plain.mentions("steve"), "the text alone mentions no one")
    }

    func testAnUnreadChannelMentionCountsAsTheReadersAndChimes() throws {
        let list: [MessagingWire.JoinedChannel] = [.init(channel: .init(id: "c", kind: .channel, name: "general", visibility: .public, createdBy: "ann", lastSeq: 4),
                                                         membership: .init(notify: .mentions), read: .init(readSeq: 4, lastSeq: 4))]
        let message = MessagingWire.Message(id: "m5", channelId: "c", seq: 5, authorUserId: "ann", text: "@channel hi", createdAt: 1_000, mentionsChannel: true)
        let event = JSONValue.object(["type": .string("messaging.message.created"),
                                      "payload": .object(["message": try JSONValue.decode(JSONEncoder().encode(message))])])
        guard case .changed(let next) = MessagingRules.apply(event, to: list, me: "steve") else { return XCTFail("not applied") }
        XCTAssertEqual(next[0].read.mentions, 1)
        XCTAssertEqual(MessagingRules.chimes(event, in: list, me: "steve", now: 1_000), "c")
    }

    func testTheComposerOffersItOnlyWhereAsked() {
        let ada = TeamUser(id: "ada", name: "Ada Lovelace")
        let chen = TeamUser(id: "chen", name: "Chen")
        XCTAssertEqual(Mentions.suggestions("@", in: [ada, chen], me: nil, happy: true, channel: true).map(\.key), ["happy", "channel", "user-ada", "user-chen"])
        XCTAssertEqual(Mentions.suggestions("@ch", in: [ada, chen], me: nil, happy: true, channel: true).map(\.key), ["channel", "user-chen"])
        XCTAssertEqual(Mentions.suggestions("@CHANNEL", in: [ada, chen], me: nil, channel: true).map(\.key), ["channel"])
        XCTAssertEqual(Mentions.suggestions("@ada", in: [ada, chen], me: nil, channel: true).map(\.key), ["user-ada"])
        XCTAssertEqual(Mentions.suggestions("@ch", in: [ada, chen], me: nil, happy: true).map(\.key), ["user-chen"], "a DM, or a server without it, has no @channel")
    }

    func testASendCarriesItOnlyWhileThePickedTokenStays() {
        let picked = Mentions.apply(Mentions.channel, to: "hey @ch", selection: NSRange(location: 7, length: 0))
        XCTAssertEqual(picked.text, "hey @channel ")
        XCTAssertTrue(MessagingRules.mentionsChannel(in: picked.text, picked: true))
        XCTAssertFalse(MessagingRules.mentionsChannel(in: picked.text, picked: false), "typed, not picked")
        XCTAssertFalse(MessagingRules.mentionsChannel(in: "hey @chan", picked: true), "edited away")
        XCTAssertFalse(MessagingRules.mentionsChannel(in: "hey @channels", picked: true))
        XCTAssertEqual(MessagingRules.mentions(in: picked.text, picked: [:]), [], "@channel names no one")
    }

    func testTheTokenStandsAlone() {
        func found(_ text: String) -> [String] { MessagingRules.channelRanges(in: text).map { (text as NSString).substring(with: $0) } }
        XCTAssertEqual(found("@channel lunch"), ["@channel"])
        XCTAssertEqual(found("lunch (@channel), then @channel."), ["@channel", "@channel"])
        XCTAssertEqual(found("me@channel.dev or @channels or @@channel"), [])
    }

    func testThePostSaysSoAndHealthOffersIt() async throws {
        let posted = #"{"message":{"id":"m","channelId":"c","seq":1,"authorUserId":"ann","text":"@channel","createdAt":1,"mentionsChannel":true}}"#
        let transport = BodyTransport([#"{"ready":true,"capabilities":{"channelMentions":true}}"#, posted, posted])
        let client = AgentClient(transport: transport, token: "t", signsIn: true)
        let offered = try await client.channelMentionsOffered()
        XCTAssertTrue(offered)
        let message = try await client.postMessage("c", id: "m", text: "@channel", mentions: [], mentionsChannel: true, attachments: [], replyToId: nil, mutationId: "u")
        XCTAssertTrue(message.message.mentionsChannel)
        _ = try await client.postMessage("c", id: "m2", text: "hi", mentions: [], mentionsChannel: false, attachments: [], replyToId: nil, mutationId: "u2")
        let bodies = await transport.bodies
        XCTAssertEqual(bodies[1]["mentionsChannel"], .bool(true))
        XCTAssertNil(bodies[2]["mentionsChannel"], "left out when no")
    }

    func testAnOlderServersHealthDoesNotOfferIt() async throws {
        let client = AgentClient(transport: BodyTransport([#"{"ready":true,"capabilities":{}}"#]), token: "t", signsIn: true)
        let offered = try await client.channelMentionsOffered()
        XCTAssertFalse(offered)
    }
}

private actor BodyTransport: AgentTransport {
    var responses: [String]
    var bodies: [JSONValue] = []

    init(_ responses: [String]) { self.responses = responses }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        bodies.append(body.flatMap { try? JSONValue.decode($0) } ?? .null)
        guard !responses.isEmpty else { throw AgentClientError.invalidResponse }
        return HTTP1Response(status: 200, body: Data(responses.removeFirst().utf8))
    }

    func close() {}
}
