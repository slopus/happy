import Foundation
import XCTest
@testable import HappyLayout

final class ComposerChipLayoutTests: XCTestCase {
    func testTheGroundRunsUnderTheChipOnItsLine() {
        let line = CGRect(x: 0, y: 22, width: 300, height: 22)
        XCTAssertEqual(ComposerChipLayout.ground(from: 40, to: 160, line: line), CGRect(x: 40, y: 23, width: 120, height: 20))
        // Right to left.
        XCTAssertEqual(ComposerChipLayout.ground(from: 160, to: 40, line: line), CGRect(x: 40, y: 23, width: 120, height: 20))
        XCTAssertEqual(ComposerChipLayout.radius(CGRect(x: 0, y: 0, width: 120, height: 20)), 7)
        XCTAssertEqual(ComposerChipLayout.radius(CGRect(x: 0, y: 0, width: 4, height: 20)), 2)
    }
}
