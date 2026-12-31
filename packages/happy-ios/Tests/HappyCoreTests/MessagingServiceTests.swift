import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Service messages: ones the server posts (someone joined), normal
/// messages typed with a text fallback, which a client that knows the type
/// says its own way, never groups, and never counts as unread.
final class MessagingServiceTests: XCTestCase {
    private func decode(_ json: String) throws -> MessagingWire.Message {
        try JSONDecoder().decode(MessagingWire.Message.self, from: Data(json.utf8))
    }

    private func service(_ type: String, userId: String?, text: String = "Ann Lee joined the server.", seq: Int = 5, at: Double = 0) -> MessagingWire.Message {
        MessagingWire.Message(id: "m\(seq)", channelId: "c", seq: seq, authorUserId: userId ?? "system", kind: .service,
                              service: .init(type: type, userId: userId), text: text, createdAt: at)
    }

    func testAMessageWithoutAKindIsAPersons() throws {
        let message = try decode(#"{"id":"m1","channelId":"c","seq":1,"authorUserId":"ann","text":"hi","createdAt":1}"#)
        XCTAssertEqual(message.kind, .user)
        XCTAssertNil(message.service)
        XCTAssertFalse(message.isService)
    }

    func testAKindThisClientDoesntKnowIsAPersons() throws {
        let message = try decode(#"{"id":"m1","channelId":"c","seq":1,"authorUserId":"ann","kind":"poll","text":"hi","createdAt":1}"#)
        XCTAssertEqual(message.kind, .user)
    }

    func testAServiceMessageDecodesItsType() throws {
        let json = #"{"id":"m1","channelId":"c","seq":1,"authorUserId":"ann","kind":"service","service":{"type":"member.joined","userId":"ann"},"text":"Ann Lee joined the server.","createdAt":1}"#
        let message = try decode(json)
        XCTAssertTrue(message.isService)
        XCTAssertEqual(message.service, .init(type: "member.joined", userId: "ann"))
        XCTAssertEqual(message.text, "Ann Lee joined the server.")
        // It goes back out as it came, for the feed's own copies.
        XCTAssertEqual(try decode(String(decoding: JSONEncoder().encode(message), as: UTF8.self)), message)
    }

    func testAGenericServiceMessageHasNoPerson() throws {
        let json = #"{"id":"m1","channelId":"c","seq":1,"authorUserId":"system","kind":"service","service":{"type":"server.renamed","userId":null},"text":"The server is now Acme.","createdAt":1}"#
        let message = try decode(json)
        XCTAssertEqual(message.service, .init(type: "server.renamed", userId: nil))
        XCTAssertEqual(MessagingRules.serviceText(message, names: ["ann": "Ann"]), "The server is now Acme.")
    }

    func testAServiceMessageWithoutItsTypeStillReadsItsText() throws {
        let message = try decode(#"{"id":"m1","channelId":"c","seq":1,"authorUserId":"system","kind":"service","text":"Something happened.","createdAt":1}"#)
        XCTAssertTrue(message.isService)
        XCTAssertEqual(MessagingRules.serviceText(message, names: [:]), "Something happened.")
    }

    /// A known type with a known person says it with their name as it is
    /// now; an unknown type or person reads the server's words.
    func testAKnownTypeSaysItWithThePersonsLiveName() {
        let names = ["ann": "Ann Smith"]
        XCTAssertEqual(MessagingRules.serviceText(service("member.joined", userId: "ann"), names: names), "Ann Smith joined the server.")
        XCTAssertEqual(MessagingRules.serviceText(service("member.left", userId: "ann", text: "Ann Lee left the server."), names: names), "Ann Smith left the server.")
        XCTAssertEqual(MessagingRules.serviceText(service("member.joined", userId: "bob"), names: names), "Ann Lee joined the server.", "an unknown person")
        XCTAssertEqual(MessagingRules.serviceText(service("member.joined", userId: "ann"), names: ["ann": ""]), "Ann Lee joined the server.", "a person without a name")
        XCTAssertEqual(MessagingRules.serviceText(service("member.promoted", userId: "ann", text: "Ann is an admin."), names: names), "Ann is an admin.", "an unknown type")
    }

    /// The name a tap opens: the person's, where the line starts; none
    /// where the line is the server's words.
    func testTheLinesSubjectIsThePersonsNameAtItsStart() throws {
        let names = ["ann": "Ann Smith"]
        let joined = try XCTUnwrap(MessagingRules.serviceSubject(service("member.joined", userId: "ann"), names: names))
        XCTAssertEqual(joined.userId, "ann")
        XCTAssertEqual(joined.range, NSRange(location: 0, length: 9))
        XCTAssertEqual(MessagingRules.serviceSubject(service("member.left", userId: "ann"), names: names)?.userId, "ann")
        XCTAssertNil(MessagingRules.serviceSubject(service("member.joined", userId: "bob"), names: names), "an unknown person")
        XCTAssertNil(MessagingRules.serviceSubject(service("member.promoted", userId: "ann"), names: names), "an unknown type")
        XCTAssertNil(MessagingRules.serviceSubject(service("server.renamed", userId: nil), names: names), "a generic line")
        // UTF-16, as the drawn string counts.
        XCTAssertEqual(MessagingRules.serviceSubject(service("member.joined", userId: "ann"), names: ["ann": "Zoë 🎉"])?.range.length, 6)
    }

    func testAServiceMessageNeverJoinsARun() {
        let person = MessagingWire.Message(id: "p", channelId: "c", seq: 1, authorUserId: "ann", text: "hi", createdAt: 0)
        let joined = service("member.joined", userId: "ann", seq: 2, at: 1000)
        let after = MessagingWire.Message(id: "q", channelId: "c", seq: 3, authorUserId: "ann", text: "hello", createdAt: 2000)
        XCTAssertTrue(MessagingRules.startsGroup(joined, after: person))
        XCTAssertTrue(MessagingRules.startsGroup(after, after: joined))
        XCTAssertTrue(MessagingRules.startsGroup(service("member.joined", userId: "ann", seq: 4, at: 3000), after: joined))
    }

    func testAServiceMessageIsNeverTheFirstUnread() {
        let messages = [service("member.joined", userId: "ann", seq: 5),
                        MessagingWire.Message(id: "m6", channelId: "c", seq: 6, authorUserId: "ann", text: "hi", createdAt: 0)]
        XCTAssertEqual(MessagingRules.firstUnread(messages, readSeq: 4, me: "steve"), "m6")
        XCTAssertNil(MessagingRules.firstUnread(Array(messages.prefix(1)), readSeq: 4, me: "steve"))
    }

    private func list() -> [MessagingWire.JoinedChannel] {
        [.init(channel: .init(id: "c", kind: .channel, name: "humans", visibility: .public, createdBy: "steve", lastSeq: 4, isDefault: true),
               membership: .init(notify: .all), read: .init(readSeq: 4, lastSeq: 4))]
    }

    private func event(_ type: String, _ message: MessagingWire.Message) throws -> JSONValue {
        .object(["type": .string(type), "payload": .object(["message": try JSONValue.decode(JSONEncoder().encode(message))])])
    }

    /// The list moves on to it, but its unread count doesn't, and it rings nothing.
    func testAServiceMessageIsNeverCountedUnreadOrRung() throws {
        let joined = service("member.joined", userId: "ann", at: 1_796_413_500_000)
        guard case .changed(let next) = MessagingRules.apply(try event("messaging.message.created", joined), to: list(), me: "steve") else { return XCTFail("not applied") }
        XCTAssertEqual(next[0].channel.lastSeq, 5)
        XCTAssertEqual(next[0].read.lastSeq, 5)
        XCTAssertEqual(next[0].read.unread, 0)
        XCTAssertNil(MessagingRules.chimes(try event("messaging.message.created", joined), in: list(), me: "steve", now: 1_796_413_500_000))
        var deleted = joined
        deleted.status = .deleted
        // Deleted, it is the channel's deleted last message; the counts stand, and are not asked for again.
        guard case .changed(let after) = MessagingRules.apply(try event("messaging.message.updated", deleted), to: next, me: "steve") else { return XCTFail("not applied, or read again") }
        var expected = next
        expected[0].lastMessage = deleted
        XCTAssertEqual(after, expected)
    }
}
