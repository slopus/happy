import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A message a member's agent wrote as them (`viaAgent`): read, forwarded
/// and counted.
final class ViaAgentTests: XCTestCase {
    private func message(_ extra: String) throws -> MessagingWire.Message {
        try JSONDecoder().decode(MessagingWire.Message.self, from: Data(#"{"id":"m5","channelId":"c","seq":5,"authorUserId":"steve","kind":"user","text":"hi","createdAt":1,"version":"1"\#(extra)}"#.utf8))
    }

    func testTheMarkIsReadAndNeverLostToAShapeItDoesNotKnow() throws {
        XCTAssertNil(try message("").viaAgent)
        XCTAssertNil(try message(#","viaAgent":null"#).viaAgent)
        XCTAssertEqual(try message(#","viaAgent":{"agentId":"a1"}"#).viaAgent, .init(agentId: "a1"))
        for odd in [#"{}"#, #"{"agentId":4}"#, "true", #""a1""#] {
            XCTAssertNotNil(try message(#","viaAgent":\#(odd)"#).viaAgent, odd)
        }
        let kept = try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(message(#","viaAgent":{"agentId":"a1"}"#)))
        XCTAssertEqual(kept.viaAgent?.agentId, "a1")
    }

    func testAForwardCarriesIt() throws {
        let read = try message(#","forwardedFrom":{"authorUserId":"olga","createdAt":1,"viaAgent":{"agentId":"a2"}}"#)
        XCTAssertNil(read.viaAgent, "the forwarder wrote the forward")
        XCTAssertEqual(read.forwardedFrom?.viaAgent?.agentId, "a2")
        // As it lands before the server has it, and forwarded on again.
        let landed = MessageForward(try message(#","viaAgent":{"agentId":"a1"}"#), isPublic: false).landed(id: "f", in: "d", by: "olga", at: 2)
        XCTAssertNil(landed.viaAgent)
        XCTAssertEqual(landed.forwardedFrom?.viaAgent?.agentId, "a1")
        XCTAssertEqual(MessageForward(landed, isPublic: false).landed(id: "g", in: "e", by: "sam", at: 3).forwardedFrom?.viaAgent?.agentId, "a1")
        XCTAssertTrue(ChatItem.Forwarded(try XCTUnwrap(landed.forwardedFrom)).withAI)
    }

    /// It is the reader's own, so nothing is unread, but it says nothing of
    /// what they have read.
    func testItLeavesTheReadersPlaceAlone() throws {
        let list: [MessagingWire.JoinedChannel] = [.init(channel: .init(id: "c", kind: .dm, name: nil, visibility: .private, dmUserIds: ["olga", "steve"], createdBy: "steve", lastSeq: 4),
                                                         membership: .init(notify: .all), read: .init(readSeq: 2, lastSeq: 4, unread: 2, mentions: 1, markedUnread: true))]
        func after(_ message: MessagingWire.Message) throws -> MessagingWire.JoinedChannel {
            let envelope: JSONValue = ["type": "messaging.message.created", "payload": ["message": try JSONValue.decode(JSONEncoder().encode(message))]]
            guard case .changed(let next) = MessagingRules.apply(envelope, to: list, me: "steve") else { throw URLError(.badServerResponse) }
            return try XCTUnwrap(next.first)
        }
        let agent = try after(message(#","viaAgent":{"agentId":"a1"}"#))
        XCTAssertEqual(agent.channel.lastSeq, 5)
        XCTAssertEqual([agent.read.readSeq, agent.read.lastSeq, agent.read.unread, agent.read.mentions], [2, 5, 2, 1])
        XCTAssertTrue(agent.read.markedUnread)
        let own = try after(message(""))
        XCTAssertEqual([own.read.readSeq, own.read.unread, own.read.mentions], [5, 0, 0])
    }

    func testTheOneOtherPersonOfADM() {
        func partner(_ kind: MessagingWire.Channel.Kind, _ ids: [String]?, me: String? = "steve") -> String? {
            MessagingRules.partner(.init(id: "c", kind: kind, name: nil, visibility: .private, dmUserIds: ids, createdBy: "steve"), me: me)
        }
        XCTAssertEqual(partner(.dm, ["olga", "steve"]), "olga")
        XCTAssertNil(partner(.dm, ["steve"]))
        XCTAssertNil(partner(.dm, ["olga", "sam", "steve"]))
        XCTAssertNil(partner(.channel, nil))
        XCTAssertNil(partner(.dm, ["olga", "steve"], me: nil))
    }
}
