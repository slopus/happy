import Foundation
import XCTest
@testable import HappyCore

/// A call's card in the transcript, as the desktop's `messagingCallEntries`
/// reads a call: how it went, who was in it, and its recording.
final class HappyCallEntryTests: XCTestCase {
    func call(_ status: HappyCallWire.Status = .ended, reason: HappyCallWire.EndReason? = .hangup, answeredAt: Double? = 1_000,
              endedAt: Double? = 61_000, recording: Bool = true) -> HappyCallWire.Call {
        HappyCallWire.Call(id: "c1", channelId: "ch", status: status, endReason: status == .ended ? reason : nil, startedBy: "ann", startedAt: 1_000,
                           answeredAt: answeredAt, endedAt: status == .ended ? endedAt : nil, recording: recording,
                           participants: [.init(participantId: "p1", userId: "ann", joinedAt: 1_000, leftAt: 30_000),
                                          .init(participantId: "p2", userId: "bob", joinedAt: 2_000),
                                          .init(participantId: "p3", userId: "ann", joinedAt: 31_000)])
    }

    func ready(_ tracks: [HappyCallWire.Track], durationMs: Double? = nil) -> HappyCallWire.Recording {
        HappyCallWire.Recording(callId: "c1", status: .ready, durationMs: durationMs, tracks: tracks)
    }

    func track(_ participant: String, offset: Double, duration: Double, size: Int = 100) -> HappyCallWire.Track {
        HappyCallWire.Track(participantId: participant, userId: participant, track: "audio", codec: "mp4a.40.2", mime: "audio/mp4",
                            startOffsetMs: offset, durationMs: duration, size: size, finished: true)
    }

    func testOutcomes() {
        XCTAssertEqual(HappyCallEntry(call(), recording: nil).outcome, .connected)
        XCTAssertEqual(HappyCallEntry(call(reason: .declined), recording: nil).outcome, .declined)
        XCTAssertEqual(HappyCallEntry(call(reason: .missed), recording: nil).outcome, .missed)
        XCTAssertEqual(HappyCallEntry(call(reason: .timeout), recording: nil).outcome, .missed)
        XCTAssertEqual(HappyCallEntry(call(answeredAt: nil), recording: nil).outcome, .missed, "a DM nobody picked up")
        XCTAssertEqual(HappyCallEntry(call(endedAt: 1_900), recording: nil).outcome, .notConnected)
        XCTAssertNil(HappyCallEntry(call(.active), recording: nil).outcome)
        XCTAssertEqual(HappyCallEntry(call(), recording: nil).durationMs, 60_000)
    }

    func testPeopleEachOnceInTheOrderTheyJoined() {
        XCTAssertEqual(HappyCallEntry(call(), recording: nil).people, ["ann", "bob"])
    }

    func testRecordingStates() {
        XCTAssertEqual(HappyCallEntry(call(recording: false), recording: ready([track("p1", offset: 0, duration: 5)])).recording, .none)
        XCTAssertEqual(HappyCallEntry(call(), recording: nil).recording, .none)
        XCTAssertEqual(HappyCallEntry(call(), recording: .init(callId: "c1", status: .processing)).recording, .processing)
        XCTAssertEqual(HappyCallEntry(call(), recording: ready([track("p1", offset: 500, duration: 4_000), track("p2", offset: 0, duration: 3_000)])).recording,
                       .ready(durationMs: 4_500), "the end of its last track")
        XCTAssertEqual(HappyCallEntry(call(), recording: ready([track("p1", offset: 0, duration: 4_000)], durationMs: 9_000)).recording, .ready(durationMs: 9_000))
        XCTAssertEqual(HappyCallEntry(call(), recording: ready([track("p1", offset: 0, duration: 4_000, size: 0)])).recording, .failed, "no voice in it")
        XCTAssertEqual(HappyCallEntry(call(), recording: ready([])).recording, .failed)
    }

    func testBands() {
        XCTAssertEqual(HappyCallEntry(call(.active), recording: nil).band, .join)
        XCTAssertEqual(HappyCallEntry(call(.ringing), recording: nil).band, .join)
        XCTAssertEqual(HappyCallEntry(call(), recording: .init(callId: "c1", status: .recording)).band, .recording)
        XCTAssertNil(HappyCallEntry(call(), recording: nil).band, "not read yet")
        XCTAssertNil(HappyCallEntry(call(reason: .missed), recording: .init(callId: "c1", status: .ready)).band)
    }
}
