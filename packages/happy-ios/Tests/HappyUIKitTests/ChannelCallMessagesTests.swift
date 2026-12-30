#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A call message as a channel's row: the call's card where the message
/// is, keyed by the message, "Call unavailable" for a call that's gone, and
/// nothing for one deleted.
@MainActor
final class ChannelCallMessagesTests: XCTestCase {
    private let at = 1_796_413_500_000.0

    private func message(_ id: String, seq: Int, author: String = "olga", text: String = "hi", status: MessagingWire.Message.Status = .active) -> MessagingWire.Message {
        .init(id: id, channelId: "c", seq: seq, authorUserId: author, text: text, status: status, createdAt: at + Double(seq) * 1000)
    }

    private func callMessage(_ id: String, seq: Int, callId: String?, author: String = "olga", status: MessagingWire.Message.Status = .active) -> MessagingWire.Message {
        .init(id: id, channelId: "c", seq: seq, authorUserId: author, kind: .call, text: "Voice call", status: status, createdAt: at + Double(seq) * 1000,
              call: callId.map { .init(callId: $0) })
    }

    private func call(_ id: String, status: HappyCallWire.Status = .ended) -> HappyCallWire.Call {
        HappyCallWire.Call(id: id, channelId: "c", status: status, endReason: status == .ended ? .hangup : nil, startedBy: "olga", startedAt: at, answeredAt: at,
                           endedAt: status == .ended ? at + 60_000 : nil, participants: [.init(participantId: "p", userId: "olga", broadcast: nil, joinedAt: at)])
    }

    private func items(_ messages: [MessagingWire.Message], calls: ChannelChat.Calls = .init()) -> [ChatItem] {
        var state = ChannelFeed.State()
        state.messages = messages
        return ChannelChat.items(state, me: "steve", firstUnread: nil, calls: calls).filter { !$0.id.hasPrefix(ChannelChat.dayPrefix) }
    }

    func testACallsCardStandsWhereItsMessageIs() {
        var calls = ChannelChat.Calls()
        calls.held["k1"] = HappyCallEntry(call("k1"), recording: nil)
        let shown = items([message("a", seq: 1), callMessage("m", seq: 2, callId: "k1"), message("b", seq: 3)], calls: calls)
        XCTAssertEqual(shown.map(\.id), ["a", "m", "b"])
        guard case .call(let entry) = shown[1].role else { return XCTFail("no card") }
        XCTAssertEqual(entry.id, "k1")
        XCTAssertEqual(entry.outcome, .connected)
        XCTAssertFalse(shown[2].continues, "a call breaks a run")
    }

    func testACallNotReadYetShowsWhatItsMessageSays() {
        let shown = items([callMessage("m", seq: 2, callId: "k1", author: "steve")])
        guard case .call(let entry) = shown.first?.role else { return XCTFail("no card") }
        XCTAssertEqual(entry.startedBy, "steve")
        XCTAssertEqual(entry.startedAt, at + 2000)
        XCTAssertNil(entry.band)
    }

    func testTheCardUpdatesInPlace() {
        var calls = ChannelChat.Calls()
        calls.held["k1"] = HappyCallEntry(call("k1", status: .active), recording: nil)
        let live = items([callMessage("m", seq: 2, callId: "k1")], calls: calls)
        calls.held["k1"] = HappyCallEntry(call("k1"), recording: nil)
        let ended = items([callMessage("m", seq: 2, callId: "k1")], calls: calls)
        XCTAssertEqual(live.map(\.id), ended.map(\.id))
        XCTAssertNotEqual(live, ended)
    }

    func testAGoneCallIsOneLineAndADeletedOneNothing() {
        var calls = ChannelChat.Calls()
        calls.gone = ["k1"]
        let shown = items([callMessage("m", seq: 2, callId: "k1"), callMessage("n", seq: 3, callId: nil), callMessage("d", seq: 4, callId: "k2", status: .deleted)], calls: calls)
        XCTAssertEqual(shown.map(\.id), ["m", "n"])
        XCTAssertEqual(shown.map(\.role), [.callUnavailable, .callUnavailable])
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: [:], marks: [:], showsAuthors: true, messaging: true)
        let plan = ChatPlanner.plan(shown[0], key: key, copied: nil, syntax: CodeSyntaxService())
        XCTAssertEqual(plan.accessibilityLabel, "Call unavailable")
        XCTAssertTrue(plan.hits.isEmpty)
    }
}
#endif
