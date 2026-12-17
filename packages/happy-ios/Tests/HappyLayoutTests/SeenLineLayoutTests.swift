import XCTest
@testable import HappyLayout

final class SeenLineLayoutTests: XCTestCase {
    func testItSitsUnderAnOwnMessageAgainstItsRightEdge() {
        let line = SeenLineLayout(label: CGSize(width: 120.4, height: 15), edge: 390, room: 378, trailing: true, top: 60)
        XCTAssertEqual(line.label, CGRect(x: 263, y: 62, width: 121, height: 16))
        XCTAssertEqual(line.height, 22)
    }

    func testALongOneIsCutToTheRoom() {
        let line = SeenLineLayout(label: CGSize(width: 500, height: 15), edge: 12, room: 200, trailing: false, top: 0)
        XCTAssertEqual(line.label, CGRect(x: 18, y: 2, width: 194, height: 16))
    }
}
