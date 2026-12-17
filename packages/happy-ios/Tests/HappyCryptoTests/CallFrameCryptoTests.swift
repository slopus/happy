import Foundation
import XCTest
@testable import HappyCrypto

/// happy-calls-frame-v1 against happy-cluster's vectors (`crates/hc-calls/vectors/frame-v1.json`,
/// made with WebCrypto; one is the desktop's own sample).
final class CallFrameCryptoTests: XCTestCase {
    struct Vectors: Decodable {
        struct Case: Decodable {
            let name: String
            let callKey: String
            let participantId: String
            let track: String
            let counter: UInt64
            let timestampUs: UInt64
            let plaintext: String
            let senderKey: String
            let frame: String
        }
        let scheme: String
        let cases: [Case]
    }

    var vectors: Vectors!

    override func setUpWithError() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "frame-v1", withExtension: "json", subdirectory: "Fixtures"))
        vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertEqual(vectors.cases.count, 5)
    }

    private func hex(_ text: String) throws -> Data { try XCTUnwrap(Data(hexString: text)) }

    func testSchemeName() {
        XCTAssertEqual(vectors.scheme, CallFrameCrypto.scheme)
    }

    func testDerivesEachSendersKey() throws {
        for item in vectors.cases {
            let key = CallFrameCrypto.senderKey(callKey: try hex(item.callKey), participantId: item.participantId, track: item.track)
            XCTAssertEqual(key.withUnsafeBytes { Data($0) }.hexString, item.senderKey, item.name)
        }
    }

    func testSealsEveryVector() throws {
        for item in vectors.cases {
            let key = CallFrameCrypto.senderKey(callKey: try hex(item.callKey), participantId: item.participantId, track: item.track)
            let sealed = try CallFrameCrypto.seal(try hex(item.plaintext), key: key, counter: item.counter, timestampMicros: item.timestampUs)
            XCTAssertEqual(sealed.hexString, item.frame, item.name)
        }
    }

    func testOpensEveryVector() throws {
        for item in vectors.cases {
            let key = CallFrameCrypto.senderKey(callKey: try hex(item.callKey), participantId: item.participantId, track: item.track)
            let opened = try XCTUnwrap(CallFrameCrypto.open(try hex(item.frame), key: key, timestampMicros: item.timestampUs), item.name)
            XCTAssertEqual(opened.counter, item.counter, item.name)
            XCTAssertEqual(opened.payload, try hex(item.plaintext), item.name)
        }
    }

    func testTheDesktopSampleSaysHello() throws {
        let item = try XCTUnwrap(vectors.cases.first { $0.name == "desktop sample" })
        let key = CallFrameCrypto.senderKey(callKey: try hex(item.callKey), participantId: item.participantId, track: item.track)
        let opened = try XCTUnwrap(CallFrameCrypto.open(try hex(item.frame), key: key, timestampMicros: item.timestampUs))
        XCTAssertEqual(String(decoding: opened.payload, as: UTF8.self), "hello, frame")
    }

    func testRefusesWhatWasNotSealedSo() throws {
        let item = vectors.cases[1]
        let callKey = try hex(item.callKey)
        let key = CallFrameCrypto.senderKey(callKey: callKey, participantId: item.participantId, track: item.track)
        let frame = try hex(item.frame)
        // Another timestamp (the AAD), another sender, another track, a flipped bit, a cut tag,
        // another version, nothing at all.
        XCTAssertNil(CallFrameCrypto.open(frame, key: key, timestampMicros: item.timestampUs + 1))
        XCTAssertNil(CallFrameCrypto.open(frame, key: CallFrameCrypto.senderKey(callKey: callKey, participantId: "someone", track: item.track), timestampMicros: item.timestampUs))
        XCTAssertNil(CallFrameCrypto.open(frame, key: CallFrameCrypto.senderKey(callKey: callKey, participantId: item.participantId, track: "audio2"), timestampMicros: item.timestampUs))
        var flipped = frame
        flipped[12] ^= 0x01
        XCTAssertNil(CallFrameCrypto.open(flipped, key: key, timestampMicros: item.timestampUs))
        XCTAssertNil(CallFrameCrypto.open(frame.dropLast(), key: key, timestampMicros: item.timestampUs))
        var version = frame
        version[0] = 0x02
        XCTAssertNil(CallFrameCrypto.open(version, key: key, timestampMicros: item.timestampUs))
        XCTAssertNil(CallFrameCrypto.open(Data(), key: key, timestampMicros: 0))
        // Opened from a slice that doesn't start at zero, as frames arrive.
        let padded = Data([0xAA]) + frame
        XCTAssertNotNil(CallFrameCrypto.open(padded.dropFirst(), key: key, timestampMicros: item.timestampUs))
    }

    func testTheCallKeyIs32BytesOfBase64() {
        XCTAssertEqual(CallFrameCrypto.callKey(base64: Data(repeating: 7, count: 32).base64EncodedString()), Data(repeating: 7, count: 32))
        XCTAssertNil(CallFrameCrypto.callKey(base64: Data(repeating: 7, count: 31).base64EncodedString()))
        XCTAssertNil(CallFrameCrypto.callKey(base64: "not base64!"))
    }

    func testASealerCountsAndAnOpenerRefusesReplays() throws {
        let callKey = Data(repeating: 7, count: 32)
        var sealer = CallFrameSealer(callKey: callKey, participantId: "p1", track: "audio")
        var opener = CallFrameOpener(callKey: callKey, participantId: "p1", track: "audio")
        let first = try sealer.seal(Data("one".utf8), timestampMicros: 0)
        let second = try sealer.seal(Data("two".utf8), timestampMicros: 21_333)
        XCTAssertEqual(sealer.next, 2)
        XCTAssertEqual(first[1..<9], Data(count: 8))
        XCTAssertEqual(opener.open(first, timestampMicros: 0), .opened(Data("one".utf8)))
        XCTAssertEqual(opener.open(second, timestampMicros: 21_333), .opened(Data("two".utf8)))
        XCTAssertEqual(opener.open(first, timestampMicros: 0), .replayed)
        XCTAssertEqual(opener.open(second, timestampMicros: 21_333), .replayed)
        XCTAssertEqual(opener.open(second, timestampMicros: 1), .refused)
        XCTAssertEqual(opener.highest, 1)
    }

    func testCountersGoOnPerParticipantAndTrack() {
        let participant = "counters-" + UUID().uuidString
        XCTAssertEqual(CallFrameCounters.next(participantId: participant, track: "audio"), 0)
        XCTAssertEqual(CallFrameCounters.next(participantId: participant, track: "audio"), 1)
        XCTAssertEqual(CallFrameCounters.next(participantId: participant, track: "video"), 0)
        XCTAssertEqual(CallFrameCounters.next(participantId: participant + "x", track: "audio"), 0)
        XCTAssertEqual(CallFrameCounters.next(participantId: participant, track: "audio"), 2)
    }

    /// The desktop's own AAC broadcast (the recorder's `desktop-aac` fixture): participant `p1`,
    /// call key 32 bytes of 0x07, each frame hang's legacy container around a sealed frame.
    func testOpensTheDesktopsFrames() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "desktop-aac-frames", withExtension: "hex", subdirectory: "Fixtures"))
        let frames = try String(contentsOf: url, encoding: .utf8).split(whereSeparator: \.isWhitespace).map { try hex(String($0)) }
        XCTAssertEqual(frames.count, 100)
        var opener = CallFrameOpener(callKey: Data(repeating: 7, count: 32), participantId: "p1", track: "audio")
        for (index, frame) in frames.enumerated() {
            // A QUIC varint timestamp, then the sealed frame.
            let length = 1 << Int(frame[0] >> 6)
            let timestamp = frame.prefix(length).enumerated().reduce(UInt64(0)) { value, byte in
                value << 8 | UInt64(byte.offset == 0 ? byte.element & 0x3F : byte.element)
            }
            guard case .opened(let payload) = opener.open(frame.dropFirst(length), timestampMicros: timestamp) else {
                return XCTFail("frame \(index) did not open")
            }
            XCTAssertEqual(opener.highest, UInt64(index))
            // Raw AAC-LC access units: never an ADTS header.
            XCTAssertFalse(payload.count >= 2 && payload[payload.startIndex] == 0xFF && payload[payload.startIndex + 1] & 0xF0 == 0xF0)
        }
    }
}
