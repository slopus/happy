import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A `call` message as the wire sends it: only a reference to its call,
/// the starter's own, never answered, and "Voice call" in a chat's line.
final class CallMessageTests: XCTestCase {
    private func decode(_ json: String) throws -> MessagingWire.Message {
        try JSONDecoder().decode(MessagingWire.Message.self, from: Data(json.utf8))
    }

    private let wire = """
    { "id": "m1", "channelId": "ch1", "seq": 12, "kind": "call", "call": { "callId": "k1" },
      "service": null, "agent": null, "viaAgent": null, "replyToId": null, "forwardedFrom": null,
      "embeds": [], "summonsHappy": false, "mentionsChannel": false,
      "authorUserId": "steve", "text": "Voice call", "mentions": [], "attachments": [],
      "status": "active", "createdAt": 1735400000000, "editedAt": null, "deletedAt": null, "version": "v1" }
    """

    func testReadsTheCallReference() throws {
        let message = try decode(wire)
        XCTAssertEqual(message.kind, .call)
        XCTAssertTrue(message.isCall)
        XCTAssertEqual(message.call, .init(callId: "k1"))
        XCTAssertFalse(message.isAnswerable, "a call is never answered or forwarded")
        XCTAssertTrue(message.isOwn("steve"))
        XCTAssertFalse(message.isOwn("olga"))
        // It goes back out as it came.
        let again = try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(message))
        XCTAssertEqual(again, message)
    }

    func testOnlyACallMessageHoldsACall() throws {
        let person = try decode(wire.replacingOccurrences(of: "\"kind\": \"call\"", with: "\"kind\": \"user\""))
        XCTAssertNil(person.call)
        let unreadable = try decode(wire.replacingOccurrences(of: "{ \"callId\": \"k1\" }", with: "null"))
        XCTAssertTrue(unreadable.isCall)
        XCTAssertNil(unreadable.call)
    }

    func testAChatsLineSaysVoiceCall() throws {
        let message = try decode(wire)
        XCTAssertEqual(MessageExcerpt(message), .call)
        XCTAssertEqual(ChatPicker.line(message, me: "steve", names: [:], plain: { $0 }), "You: Voice call")
        XCTAssertEqual(ChatPicker.line(message, me: "olga", names: ["steve": "Steve K"], plain: { $0 }), "Steve: Voice call")
    }

    func testACallStandsInNoRun() throws {
        let call = try decode(wire)
        var next = call
        next.kind = .user
        next.call = nil
        next.createdAt += 1000
        XCTAssertTrue(MessagingRules.startsGroup(next, after: call))
        XCTAssertTrue(MessagingRules.startsGroup(call, after: next))
    }
}
