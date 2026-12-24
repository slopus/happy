import HappyLayout
import XCTest

final class ServerPreviewLayoutTests: XCTestCase {
    func testCenteredColumnAndNarrowPhone() {
        let tablet = ServerPreviewLayout(width: 1024, maxContentWidth: 640, text: CGSize(width: 152.5, height: 20))
        XCTAssertEqual(tablet.size, CGSize(width: 1024, height: 52))
        XCTAssertEqual(tablet.button, CGRect(x: 208, y: 4, width: 207, height: 44))
        XCTAssertEqual(tablet.glyph, CGRect(x: 222, y: 18, width: 16, height: 16))
        XCTAssertEqual(tablet.label, CGRect(x: 246, y: 16, width: 153, height: 20))
        let phone = ServerPreviewLayout(width: 320, maxContentWidth: 640, text: CGSize(width: 400, height: 32))
        XCTAssertEqual(phone.size, CGSize(width: 320, height: 56))
        XCTAssertEqual(phone.button, CGRect(x: 16, y: 4, width: 288, height: 48))
        XCTAssertEqual(phone.glyph, CGRect(x: 30, y: 20, width: 16, height: 16))
        XCTAssertEqual(phone.label, CGRect(x: 54, y: 12, width: 234, height: 32))
    }
}
