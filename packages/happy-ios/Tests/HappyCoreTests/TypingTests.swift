import XCTest
import HappyWire
@testable import HappyCore

final class TypingTests: XCTestCase {
    private func event(_ userId: String, _ typing: Bool, expiresAt: Double? = nil) -> JSONValue {
        var payload: [String: JSONValue] = ["channelId": .string("c"), "userId": .string(userId), "typing": .bool(typing)]
        if let expiresAt { payload["expiresAt"] = .number(expiresAt) }
        return .object(payload)
    }

    func testTypersComeInOrderGoOnStopAndLapse() {
        var people = TypingPeople()
        XCTAssertTrue(people.apply(event("ann", true, expiresAt: 7000), me: "me", now: 1000))
        XCTAssertTrue(people.apply(event("bob", true, expiresAt: 9000), me: "me", now: 2000))
        // A repeat moves only the lapse.
        XCTAssertFalse(people.apply(event("ann", true, expiresAt: 8000), me: "me", now: 2500))
        XCTAssertEqual(people.userIds, ["ann", "bob"])
        XCTAssertEqual(people.nextLapse, 8000)
        // The reader's own are never shown.
        XCTAssertFalse(people.apply(event("me", true, expiresAt: 9000), me: "me", now: 2500))
        XCTAssertTrue(people.apply(event("bob", false), me: "me", now: 3000))
        XCTAssertEqual(people.userIds, ["ann"])
        // A lost stop clears itself.
        XCTAssertFalse(people.prune(now: 7999))
        XCTAssertTrue(people.prune(now: 8000))
        XCTAssertEqual(people.userIds, [])
    }

    func testTheReaderTellsAtMostEveryThreeSecondsAndStopsOnce() {
        var teller = TypingTeller()
        XCTAssertEqual(teller.edited("h", now: 0), true)
        XCTAssertNil(teller.edited("he", now: 1000))
        XCTAssertNil(teller.edited("hel", now: 2999))
        XCTAssertEqual(teller.edited("hell", now: 3000), true)
        XCTAssertEqual(teller.edited("", now: 3100), false)
        XCTAssertNil(teller.edited("  ", now: 3200))
        XCTAssertEqual(teller.edited("x", now: 3300), true)
        XCTAssertEqual(teller.stopped(), false)
        XCTAssertNil(teller.stopped())
    }
}
