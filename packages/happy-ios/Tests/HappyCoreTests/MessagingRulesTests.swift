import Foundation
import XCTest
@testable import HappyCore

final class MessagingRulesTests: XCTestCase {
    func testAChannelWithoutIsDefaultIsNotTheDefault() throws {
        let json = #"{"id":"c1","kind":"channel","name":"general","visibility":"public","createdBy":"steve","lastSeq":0,"memberCount":1,"version":"1"}"#
        let channel = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(json.utf8))
        XCTAssertFalse(channel.isDefault)
    }

    func testTheServersDefaultChannelDecodes() throws {
        let json = #"{"id":"c1","kind":"channel","name":"humans","visibility":"public","createdBy":"steve","lastSeq":0,"memberCount":1,"version":"1","isDefault":true}"#
        let channel = try JSONDecoder().decode(MessagingWire.Channel.self, from: Data(json.utf8))
        XCTAssertTrue(channel.isDefault)
    }

    func testTheDefaultChannelLeadsTheChannelsAndTheRestStayByName() {
        func joined(_ id: String, _ kind: MessagingWire.Channel.Kind, _ name: String?, isDefault: Bool = false, at: Double = 0) -> MessagingWire.JoinedChannel {
            .init(channel: .init(id: id, kind: kind, name: name, visibility: kind == .dm ? .private : .public, createdBy: "steve", lastMessageAt: at, isDefault: isDefault),
                  membership: .init(notify: .mentions), read: .init(readSeq: 0, lastSeq: 0))
        }
        let list = [
            joined("dm", .dm, nil, at: 5),
            joined("design", .channel, "design"),
            joined("humans", .channel, "humans", isDefault: true),
            joined("alpha", .channel, "alpha"),
        ]
        XCTAssertEqual(MessagingRules.sorted(list).map(\.id), ["humans", "alpha", "design", "dm"])
    }

    /// Desktop's and Android's rule to the letter, so a person is one
    /// colour on every client: FNV-1a, 32 bits, over the user ID's UTF-8
    /// bytes, modulo seven. The first three are the hash's published vectors.
    func testAPersonsNameColourIsFNV1aOfTheirID() {
        XCTAssertEqual(MessagingRules.nameHues, 7)
        XCTAssertEqual(MessagingRules.nameHue(""), Int(0x811C_9DC5 % 7))
        XCTAssertEqual(MessagingRules.nameHue("a"), Int(0xE40C_292C % 7))
        XCTAssertEqual(MessagingRules.nameHue("foobar"), Int(0xBF9C_F968 % 7))
        XCTAssertEqual(MessagingRules.nameHue("foobar"), 0)
        XCTAssertEqual(MessagingRules.nameHue("noor"), 1)
        XCTAssertEqual(MessagingRules.nameHue("u2"), 2)
        XCTAssertEqual(MessagingRules.nameHue("ada"), 3)
        XCTAssertEqual(MessagingRules.nameHue("u1"), 4)
        XCTAssertEqual(MessagingRules.nameHue("kirill"), 5)
        XCTAssertEqual(MessagingRules.nameHue("steve"), 6)
        // UTF-8 bytes, not characters or UTF-16 units: an emoji is four.
        XCTAssertEqual(MessagingRules.nameHue("😀"), Int(0x33A2_9608 % 7))
        XCTAssertEqual(MessagingRules.nameHue("cm4x9k2f80000abcd1234efgh"), 3)
    }

    /// A run breaks on another author or a pause of more than five minutes.
    func testARunBreaksOnAnotherAuthorOrAPause() {
        func message(_ id: String, by author: String, at: Double, deleted: Bool = false) -> MessagingWire.Message {
            .init(id: id, channelId: "c", seq: 1, authorUserId: author, text: "hi", status: deleted ? .deleted : .active, createdAt: at, version: "1")
        }
        let first = message("a", by: "olga", at: 0)
        XCTAssertTrue(MessagingRules.startsGroup(first, after: nil))
        XCTAssertFalse(MessagingRules.startsGroup(message("b", by: "olga", at: 5 * 60 * 1000), after: first))
        XCTAssertTrue(MessagingRules.startsGroup(message("b", by: "olga", at: 5 * 60 * 1000 + 1), after: first))
        XCTAssertTrue(MessagingRules.startsGroup(message("b", by: "sam", at: 1000), after: first))
        XCTAssertFalse(MessagingRules.startsGroup(message("b", by: "olga", at: 1000), after: message("a", by: "olga", at: 0, deleted: true)))
    }

    /// A channel and a DM of several people name their authors; a DM with
    /// one other person, or with oneself, doesn't.
    func testOnlyAOneToOneDMHidesItsAuthors() {
        func channel(_ kind: MessagingWire.Channel.Kind, _ ids: [String]?) -> MessagingWire.Channel {
            .init(id: "c", kind: kind, name: kind == .channel ? "general" : nil, visibility: .private, dmUserIds: ids, createdBy: "steve")
        }
        XCTAssertTrue(MessagingRules.showsAuthors(channel(.channel, nil)))
        XCTAssertTrue(MessagingRules.showsAuthors(channel(.dm, ["steve", "olga", "sam"])))
        XCTAssertFalse(MessagingRules.showsAuthors(channel(.dm, ["steve", "olga"])))
        XCTAssertFalse(MessagingRules.showsAuthors(channel(.dm, ["steve"])))
    }

    /// A day's pill says Today, Yesterday, the weekday within a week, else
    /// the date, with the year when it isn't this one.
    func testADaysPillNamesItAsDesktopDoes() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_796_644_800) // Mon 7 Dec 2026, 12:00 UTC
        func ms(_ days: Double, hours: Double = 0) -> Double { (now.timeIntervalSince1970 - days * 86_400 + hours * 3_600) * 1000 }
        XCTAssertEqual(MessagingRules.day(ms(0, hours: -11), now: now, calendar: calendar), .today)
        XCTAssertEqual(MessagingRules.day(ms(1), now: now, calendar: calendar), .yesterday)
        XCTAssertEqual(MessagingRules.day(ms(0, hours: -12.5), now: now, calendar: calendar), .yesterday)
        XCTAssertEqual(MessagingRules.day(ms(3), now: now, calendar: calendar), .weekday(6))
        XCTAssertEqual(MessagingRules.day(ms(6), now: now, calendar: calendar), .weekday(3))
        XCTAssertEqual(MessagingRules.day(ms(7), now: now, calendar: calendar), .date(month: 11, day: 30, year: nil))
        XCTAssertEqual(MessagingRules.day(ms(400), now: now, calendar: calendar), .date(month: 11, day: 2, year: 2025))
        XCTAssertTrue(MessagingRules.sameDay(ms(0, hours: -11), ms(0, hours: 11), calendar: calendar))
        XCTAssertFalse(MessagingRules.sameDay(ms(0, hours: -12.5), ms(0), calendar: calendar))
    }

    /// A name's colour is FNV-1a of the author's user ID, as every client's.
    func testANamesColourIsTheSharedHashOfTheUserID() {
        let vectors = ["a": 5, "ab": 2, "kirill": 5, "user1": 2, "user2": 1, "u01a21f69ba9e7102": 1, "zz9": 1, "héllo": 4]
        for (id, hue) in vectors { XCTAssertEqual(MessagingRules.nameHue(id), hue, id) }
    }
}
