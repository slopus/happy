@testable import HappyCore
import HappyWire
import XCTest

/// The inbox (sidebar-folders-mentions-presence 12): its pages, its
/// events and its reads.
final class InboxTests: XCTestCase {
    private func page(_ json: String) throws -> InboxList.Page {
        try JSONDecoder().decode(InboxList.Page.self, from: Data(json.utf8))
    }

    private func entry(_ id: String, kind: String = "mention", at: Double, read: Double? = nil) -> String {
        #"{"id":"\#(id)","kind":"\#(kind)","actor":{"kind":"user","id":"alex"},"conversation":{"kind":"channel","channelId":"c1"},"messageId":"m\#(id)","emoji":null,"folderId":null,"excerpt":"hi","createdAt":\#(at),"readAt":\#(read.map { "\($0)" } ?? "null")}"#
    }

    func testAPageReadsEveryKindAndPassesOverOneItDoesntKnow() throws {
        let read = try page(#"""
        {"entries":[
          {"id":"e1","kind":"mention","actor":{"kind":"agent","id":"a1"},"conversation":{"kind":"agent","agentId":"a1","taskId":"t1","botId":null,"automatonId":null},"messageId":"m1","emoji":null,"folderId":null,"excerpt":"look","createdAt":5,"readAt":null},
          {"id":"e2","kind":"reaction","actor":{"kind":"user","id":"alex"},"conversation":{"kind":"channel","channelId":"c1"},"messageId":"m2","emoji":"👍","folderId":null,"excerpt":"draft","createdAt":4,"readAt":3},
          {"id":"e3","kind":"folder_shared","actor":{"kind":"user","id":"alex"},"conversation":null,"messageId":null,"emoji":null,"folderId":"f1","excerpt":null,"createdAt":3,"readAt":null},
          {"id":"e4","kind":"poke","actor":{"kind":"user","id":"alex"},"conversation":null,"createdAt":2,"readAt":null}
        ],"unread":2,"nextBefore":"e3","cursor":"x"}
        """#)
        XCTAssertEqual(read.entries.map(\.id), ["e1", "e2", "e3"])
        XCTAssertEqual(read.entries[0].conversation, .agent(agentId: "a1", taskId: "t1"))
        XCTAssertEqual(read.entries[1].conversation, .channel(channelId: "c1"))
        XCTAssertEqual(read.entries[1].emoji, "👍")
        XCTAssertFalse(read.entries[1].unread)
        XCTAssertEqual(read.entries[2].kind, .folderShared)
        XCTAssertNil(read.entries[2].conversation)
        XCTAssertEqual(read.nextBefore, "e3")
    }

    func testPagesFollowOnAndTheFirstReadAgainTakesTheirPlace() throws {
        var list = InboxList()
        list.first(try page(#"{"entries":[\#(entry("e2", at: 2))],"unread":1,"nextBefore":"e2"}"#))
        list.next(try page(#"{"entries":[\#(entry("e2", at: 2)),\#(entry("e1", at: 1))],"unread":1,"nextBefore":null}"#))
        XCTAssertEqual(list.entries.map(\.id), ["e2", "e1"])
        XCTAssertNil(list.nextBefore)
        list.first(try page(#"{"entries":[\#(entry("e3", at: 3))],"unread":3,"nextBefore":"e3"}"#))
        XCTAssertEqual(list.entries.map(\.id), ["e3"])
        XCTAssertEqual(list.unread, 3)
    }

    func testAnEntryWrittenComesFirstAndCountsOnceUpToTheCap() throws {
        var list = InboxList()
        list.first(try page(#"{"entries":[\#(entry("e1", at: 1))],"unread":98,"nextBefore":null}"#))
        let created = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"entry":\#(entry("e2", at: 2)),"agentId":null}"#.utf8))
        XCTAssertTrue(list.created(created))
        XCTAssertFalse(list.created(created), "the same entry twice is one")
        XCTAssertEqual(list.entries.map(\.id), ["e2", "e1"])
        XCTAssertEqual(list.unread, 99)
        let another = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"entry":\#(entry("e3", at: 3))}"#.utf8))
        list.created(another)
        XCTAssertEqual(list.unread, InboxList.unreadCap)
    }

    func testReadingMarksTheEntriesAndAllOfThem() throws {
        var list = InboxList()
        list.first(try page(#"{"entries":[\#(entry("e2", at: 2)),\#(entry("e1", at: 1))],"unread":2,"nextBefore":null}"#))
        list.read(["e2"], at: 10)
        XCTAssertEqual(list.entries.map(\.unread), [false, true])
        list.readAll(at: 11)
        XCTAssertEqual(list.entries.map(\.unread), [false, false])
        XCTAssertEqual(list.entries[0].readAt, 10, "one read keeps when it was read")
        XCTAssertEqual(list.unread, 0)
    }
}
