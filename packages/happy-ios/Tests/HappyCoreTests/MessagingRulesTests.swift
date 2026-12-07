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
}
