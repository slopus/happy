import Foundation
import XCTest
@testable import HappyWire

final class PairingLinkTests: XCTestCase {
    private func code(_ changes: [String: Any] = [:]) throws -> String {
        var bundle: [String: Any] = ["v": 1, "a": "tcAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
        bundle.merge(changes) { _, next in next }
        return PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
    }
    func testNewAndLegacyAreSeparate() throws {
        let direct = try code(["unknown": true])
        XCTAssertTrue(PairingLink.isAgentConnection(direct))
        XCTAssertEqual(try PairingLink(direct).port, 24781)
        XCTAssertNil(LegacyPairingLink(direct))
        let old = LegacyPairingLink.terminal(publicKey: Data(repeating: 7, count: 32)).urlString
        XCTAssertFalse(PairingLink.isAgentConnection(old)); XCTAssertNotNil(LegacyPairingLink(old))
        XCTAssertNotNil(LegacyPairingLink(LegacyPairingLink.account(publicKey: Data(repeating: 8, count: 32)).urlString))
    }
    func testMalformedAgentPairingNeverFallsBack() throws {
        for code in ["happy://direct?bad", "happy://direct", "happy://DIRECT?x", "happy://direct?e30=", try code(["p": 65536]), try code(["p": 0]), try code(["t": "bad"]), try code(["n": "bad\nname"])] {
            XCTAssertTrue(PairingLink.isAgentConnection(code)); XCTAssertThrowsError(try PairingLink(code)); XCTAssertNil(LegacyPairingLink(code))
        }
    }
    func testExpiryAndVersionHaveActionableErrors() throws {
        XCTAssertThrowsError(try PairingLink(code(["e": 1]))) { XCTAssertEqual($0 as? PairingError, .expired) }
        XCTAssertThrowsError(try PairingLink(code(["v": 3]))) { XCTAssertEqual($0 as? PairingError, .updateRequired) }
        XCTAssertThrowsError(try PairingLink(code(["v": "1"]))) { XCTAssertEqual($0 as? PairingError, .invalidCode) }
    }
    func testCanonicalBinary() {
        XCTAssertNil(CanonicalBase64URL.decode("AB"))
        XCTAssertNil(CanonicalBase64URL.decode("AA="))
        XCTAssertEqual(CanonicalBase64URL.decode("AA"), Data([0]))
    }
    func testVersionSpecificFieldsCannotBePresentAsNull() throws {
        XCTAssertThrowsError(try PairingLink(code(["u": NSNull()])))
        for field in ["a", "p"] {
            let bundle: [String: Any] = ["v": 2, "u": "https://agent.example.com", field: NSNull(), "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
            let text = PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
            XCTAssertThrowsError(try PairingLink(text))
        }
    }
    func testAppLinkIsTheSameCode() throws {
        let direct = try code()
        let bundle = String(direct.dropFirst(PairingLink.prefix.count))
        let link = "https://link.happy.page/#1/direct?" + bundle
        XCTAssertTrue(PairingLink.isAgentConnection(link))
        XCTAssertEqual(try PairingLink(link), try PairingLink(direct))
        XCTAssertEqual(try PairingLink(" \(link)\n"), try PairingLink(direct))
        XCTAssertEqual(HappyCode(link), HappyCode(direct))
        XCTAssertNil(LegacyPairingLink(link))
        // A broken bundle is still a pairing code, just an invalid one.
        XCTAssertEqual(HappyCode("https://link.happy.page/#1/direct?bad"), .invalid(.agentConnection(.invalidCode)))
    }
    func testOnlyTheExactAppLinkIsACode() throws {
        let bundle = String(try code().dropFirst(PairingLink.prefix.count))
        for link in [
            "http://link.happy.page/#1/direct?",
            "https://link.happy.page.evil.com/#1/direct?",
            "https://evil.com/#1/direct?",
            "https://link.happy.page/x/#1/direct?",
            "https://link.happy.page/x#1/direct?",
            "https://link.happy.page#1/direct?",
            "https://link.happy.page/#direct?",
            "https://link.happy.page/#2/direct?",
            "https://link.happy.page/#1/directx?",
            "https://link.happy.page/?#1/direct?",
            "HTTPS://LINK.HAPPY.PAGE/#1/direct?",
        ] {
            XCTAssertFalse(PairingLink.isAgentConnection(link + bundle), link)
            XCTAssertThrowsError(try PairingLink(link + bundle), link)
            XCTAssertEqual(HappyCode(link + bundle), .notHappy, link)
        }
        XCTAssertFalse(PairingLink.isAgentConnection("https://link.happy.page/#1/direct?"))
        XCTAssertThrowsError(try PairingLink("https://link.happy.page/#1/direct?"))
        XCTAssertEqual(HappyCode("https://link.happy.page/#1/direct?"), .notHappy)
    }
}
