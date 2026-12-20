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

    func testTheStartIsThreadUntilOneIsSaved() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "NewTabTests-\(UUID())"))
        XCTAssertEqual(NewTab.savedStart(in: defaults), .thread)
        NewTab.saveStart(.dm, in: defaults)
        XCTAssertEqual(NewTab.savedStart(in: defaults), .dm)
        defaults.set("bogus", forKey: NewTab.startKey)
        XCTAssertEqual(NewTab.savedStart(in: defaults), .thread)
    }

    func testTheChannelFinderOffersNewThenRecentChannelsNewestFirst() {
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

    /// People only: the DMs already had, and teammates once something is typed.
    func testTheDMFinderOffersGroupsOnlyWhereThereAreSomeAndPeopleWithoutADM() {
        let names = ["o": "Olga", "k": "Kirill", "a": "Ada"]
        let people = [(id: "a", name: "Ada"), (id: "k", name: "Kirill"), (id: "o", name: "Olga"), (id: "me", name: "Me")]
        let alone = [joined("d1", .dm, people: ["me", "o"], at: 3)]
        XCTAssertEqual(NewTab.dmItems(query: "", channels: alone, me: "me", names: names, people: people), [
            .section(.recent), .target(.dm(id: "d1", title: "Olga")),
        ])
        XCTAssertEqual(NewTab.dmItems(query: "i", channels: alone, me: "me", names: names, people: people), [
            .section(.people), .target(.people(ids: ["k"], title: "Kirill")),
        ])
        let group = alone + [joined("d2", .dm, people: ["me", "o", "k"], at: 7)]
        let items = NewTab.dmItems(query: "", channels: group, me: "me", names: names, people: people)
        XCTAssertEqual(items.first, .new)
        XCTAssertEqual(items[2], .target(.dm(id: "d2", title: "Olga, Kirill")))
        XCTAssertEqual(NewTab.dmItems(query: "ad", channels: group, me: "me", names: names, people: people), [
            .section(.people), .target(.people(ids: ["a"], title: "Ada")),
        ])
    }
}
