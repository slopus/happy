import HappyWire
import XCTest

final class DesktopSignInLinkTests: XCTestCase {
    func testExactCanonicalLinkOnly() throws {
        let prefix = "https://link.happy.page/#1/signin?"
        let id = String(repeating: "A", count: 43)
        let secret = CanonicalBase64URL.encode(Data(repeating: 255, count: 32))
        let payload = id + "." + secret
        let link = try XCTUnwrap(DesktopSignInLink(prefix + payload))
        XCTAssertEqual(HappyCode(" \n" + prefix + payload + "\r"), .desktopSignIn(link))
        XCTAssertFalse(String(reflecting: link).contains(secret))
        XCTAssertFalse(String(describing: HappyCode(prefix + payload)).contains(id))
        for bad in ["http://link.happy.page/#1/signin?", "https://link.happy.page.evil/#1/signin?", "https://link.happy.page:443/#1/signin?",
                    "https://link.happy.page#1/signin?", "https://link.happy.page/?#1/signin?", "https://link.happy.page/#2/signin?", "happy://signin?"] {
            XCTAssertEqual(HappyCode(bad + payload), .notHappy)
        }
        for bad in [payload + "=", payload + ".", payload + "&server=example.org", id + "%2E" + secret,
                    id.dropLast() + "B." + secret, id + "." + secret.dropLast() + "9", id + "." + secret.dropFirst(),
                    id + "." + secret.replacingOccurrences(of: "_", with: "/"), secret + ".." + id, ""] {
            XCTAssertEqual(HappyCode(prefix + bad), .notHappy)
        }
    }
}
