import Foundation
import XCTest
import HappyWire
@testable import HappyCore

/// The cases `Proofs/` prints (`lake exe vectors`), each event laid on the
/// real `MessageStreams` and `Transcript` as `Conversation` lays it, and
/// every state after it compared with the model's (`Stream.step`): the
/// proofs are about what this code does.
final class MessageStreamVectorTests: XCTestCase {
    func testEveryCaseOfTheModel() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "message-stream-vectors", withExtension: "json", subdirectory: "Fixtures"))
        let root = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: url))
        let cases = try XCTUnwrap(root["cases"]?.arrayValue)
        XCTAssertGreaterThan(cases.count, 100)
        for vector in cases {
            let name = vector["name"]?.stringValue ?? "?"
            var streams = MessageStreams()
            var transcript = Transcript()
            for (index, step) in try XCTUnwrap(vector["steps"]?.arrayValue).enumerated() {
                let event = try XCTUnwrap(step["event"])
                let now = try XCTUnwrap(step["now"]?.numberValue)
                streams.apply(try Self.event(event), to: &transcript, now: now)
                let expected = try XCTUnwrap(step["expect"])
                let at = "\(name), step \(index + 1) (\(event["type"]?.stringValue ?? ""))"
                try Self.check(streams, transcript, expected, now: now, at)
            }
        }
    }

    /// A fresh stream's hello takes the server's cursor whatever its order
    /// (`Cursor.hello`): the production loop kept the larger and resumed
    /// after a cursor the server no longer knew, forever.
    func testAFreshStreamsCursorAsTheModelTakesIt() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "message-stream-vectors", withExtension: "json", subdirectory: "Fixtures"))
        let root = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: url))
        let cases = try XCTUnwrap(root["cursors"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for vector in cases {
            let held = HelloCursors(resume: vector["resume"]?.stringValue, covered: vector["covered"]?.stringValue)
            let next = held.taking(vector["hello"]?.stringValue)
            let expected = HelloCursors(resume: vector["expect"]?["resume"]?.stringValue, covered: vector["expect"]?["covered"]?.stringValue)
            XCTAssertEqual(next, expected, "\(vector)")
        }
    }

    static func event(_ event: JSONValue) throws -> MessageStreams.Event {
        let decode = { (value: JSONValue) in Conversation.decodeMessage(value) }
        switch event["type"]?.stringValue {
        case "run.finished": return .finished("m")
        case "history": return .history(try XCTUnwrap(event["message"].flatMap(decode)), readCursor: event["readCursor"]?.stringValue)
        case "absent": return .absent("m", readCursor: event["readCursor"]?.stringValue)
        default: return try XCTUnwrap(MessageStreams.Event(event, decode: decode))
        }
    }

    static func check(_ streams: MessageStreams, _ transcript: Transcript, _ expected: JSONValue, now: Double, _ at: String) throws {
        let shown = transcript[message: "m"].map { message in
            message.content.map { block -> String in
                switch block {
                case .text(let text), .reasoning(let text): text
                default: "?"
                }
            }
        }
        let message = expected["message"]?.arrayValue?.compactMap(\.stringValue)
        switch expected["status"]?.stringValue {
        case "unknown":
            XCTAssertNil(streams.state("m"), at)
            XCTAssertNil(shown, at)
        case "live":
            var buffered: [MessageStreams.Delta] = []
            for payload in expected["buffered"]?.arrayValue ?? [] {
                guard case .delta(let delta) = try XCTUnwrap(MessageStreams.Event(.object(["type": .string("message.delta"), "payload": payload]), decode: { _ in nil })) else {
                    return XCTFail(at)
                }
                buffered.append(delta)
            }
            let live = MessageStreams.Live(applied: expected["applied"]?.numberValue.map { Int($0) },
                                           dirtySince: expected["dirtySince"]?.numberValue, buffered: buffered)
            XCTAssertEqual(streams.state("m"), .live(live), at)
            XCTAssertEqual(shown, message, at)
        case "settled":
            XCTAssertEqual(streams.state("m"), .settled(dirty: expected["dirty"] == .bool(true)), at)
            XCTAssertEqual(shown, message, at)
        case "deleted":
            guard case .deleted = streams.state("m") else { return XCTFail("\(at): \(String(describing: streams.state("m")))") }
            XCTAssertNil(shown, at)
        default:
            XCTFail(at)
        }
        XCTAssertEqual(streams.rereadDue("m", now: now, grace: 7_000), expected["due"] == .bool(true), at)
        XCTAssertEqual(streams.rereadDue("m", now: now + 7_000, grace: 7_000), expected["dueLater"] == .bool(true), at)
    }
}
