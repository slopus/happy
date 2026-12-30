import Foundation
import XCTest
@testable import HappyCore
import HappyWire

final class NewTabTests: XCTestCase {
    private func joined(_ id: String, _ kind: MessagingWire.Channel.Kind, name: String? = nil, people: [String]? = nil, at: Double) -> MessagingWire.JoinedChannel {
        let channel = MessagingWire.Channel(id: id, kind: kind, name: name, visibility: kind == .dm ? .private : .public, dmUserIds: people, createdBy: "me",
                                            lastMessageAt: at, memberCount: 2, version: "1")
        return .init(channel: channel, membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
    }

    func testTheChannelPickerOffersNewThenRecentChannelsNewestFirst() {
        let channels = [joined("a", .channel, name: "general", at: 1), joined("b", .channel, name: "design", at: 5), joined("d", .dm, people: ["me", "o"], at: 9)]
        XCTAssertEqual(NewTab.channelItems(query: "", channels: channels), [
            .new, .section(.recent), .target(.channel(id: "b", name: "design")), .target(.channel(id: "a", name: "general")),
        ])
    }

    func testTypingFiltersAndOffersToCreateANameNoChannelHas() {
        let channels = [joined("a", .channel, name: "general", at: 1), joined("b", .channel, name: "design-review", at: 5)]
        XCTAssertEqual(NewTab.channelItems(query: "Design", channels: channels), [.create(name: "design"), .target(.channel(id: "b", name: "design-review"))])
        XCTAssertEqual(NewTab.channelItems(query: "Design Review", channels: channels), [.target(.channel(id: "b", name: "design-review"))])
        XCTAssertEqual(NewTab.channelItems(query: "#launch", channels: channels), [.create(name: "launch")])
    }

    func testNothingIsOfferedToCreateWhereThePersonMayNot() {
        let channels = [joined("a", .channel, name: "general", at: 1)]
        XCTAssertEqual(NewTab.channelItems(query: "", channels: channels, creates: false), [.section(.recent), .target(.channel(id: "a", name: "general"))])
        XCTAssertEqual(NewTab.channelItems(query: "launch", channels: channels, creates: false), [])
    }

    /// People only: the DMs already had, then the teammates without one.
    func testTheDMPickerOffersAGroupTheDMsHadAndThePeopleWithoutOne() {
        let names = ["o": "Olga", "k": "Kirill", "a": "Ada"]
        let people = [(id: "a", name: "Ada"), (id: "k", name: "Kirill"), (id: "o", name: "Olga"), (id: "me", name: "Me")]
        XCTAssertEqual(NewTab.dmItems(query: "", channels: [], me: "me", names: names, people: []), [.new])
        let alone = [joined("d1", .dm, people: ["me", "o"], at: 3)]
        XCTAssertEqual(NewTab.dmItems(query: "", channels: alone, me: "me", names: names, people: people), [
            .new, .section(.recent), .target(.dm(id: "d1", title: "Olga")),
            .section(.people), .target(.person(id: "a", name: "Ada")), .target(.person(id: "k", name: "Kirill")),
        ])
        XCTAssertEqual(NewTab.dmItems(query: "i", channels: alone, me: "me", names: names, people: people), [
            .section(.people), .target(.person(id: "k", name: "Kirill")),
        ])
        // In a group with someone is not a DM with them alone.
        let group = alone + [joined("d2", .dm, people: ["me", "o", "k"], at: 7)]
        XCTAssertEqual(NewTab.dmItems(query: "ki", channels: group, me: "me", names: names, people: people), [
            .section(.recent), .target(.dm(id: "d2", title: "Olga, Kirill")), .section(.people), .target(.person(id: "k", name: "Kirill")),
        ])
        XCTAssertEqual(NewTab.dmItems(query: "zz", channels: group, me: "me", names: names, people: people), [])
    }
}
