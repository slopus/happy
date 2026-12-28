import XCTest
@testable import HappyLayout

final class CloudAccountSectionLayoutTests: XCTestCase {
    func testHeadingAndRowsUseTheSameWidthAndKeepBothActionsReachable() {
        let frames = CloudAccountSectionLayout(width: 320, rowHeights: [64, 72], showsCreate: true)
        XCTAssertEqual(frames.title, CGRect(x: 0, y: 0, width: 232, height: 44))
        XCTAssertEqual(frames.create, CGRect(x: 232, y: 0, width: 44, height: 44))
        XCTAssertEqual(frames.more, CGRect(x: 276, y: 0, width: 44, height: 44))
        XCTAssertEqual(frames.rows, [CGRect(x: 0, y: 46, width: 320, height: 64), CGRect(x: 0, y: 118, width: 320, height: 72)])
        XCTAssertEqual(frames.height, 190)
        XCTAssertEqual(frames.status.height, 0)
    }

    func testEmptyAndFailedSectionsKeepTheirOwnActionAndMirrorTheHeading() {
        let frames = CloudAccountSectionLayout(width: 280, rowHeights: [], showsCreate: false, rightToLeft: true)
        XCTAssertEqual(frames.title, CGRect(x: 44, y: 0, width: 236, height: 44))
        XCTAssertEqual(frames.more, CGRect(x: 0, y: 0, width: 44, height: 44))
        XCTAssertEqual(frames.create, .zero)
        XCTAssertEqual(frames.status, CGRect(x: 0, y: 46, width: 280, height: 48))
        XCTAssertEqual(frames.height, 94)
    }
}
