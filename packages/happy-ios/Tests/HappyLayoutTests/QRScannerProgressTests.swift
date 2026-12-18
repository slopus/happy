import HappyLayout
import XCTest

final class QRScannerProgressTests: XCTestCase {
    func testProgressKeepsTheSameViewfinderAndLeavesRoomForTheHint() {
        let size = CGSize(width: 393, height: 852)
        let safe = LayoutInsets(top: 59, bottom: 34)
        let text = Measurable.fixed(width: 260, height: 44)
        let layout = QRScannerLayout(.init(size: size, safeArea: safe, mode: .scanning(hint: text, explanation: text)))
        XCTAssertEqual(layout.viewfinder, CGRect(x: 56.5, y: 298.5, width: 280, height: 280))
        XCTAssertNil(layout.progress)
        XCTAssertEqual(layout.hint, CGRect(x: 32, y: 602.5, width: 329, height: 44))
        let received = QRScannerLayout(.init(size: size, safeArea: safe, mode: .scanning(hint: text, explanation: text, receiving: true)))
        XCTAssertEqual(received.viewfinder, layout.viewfinder)
        XCTAssertEqual(received.progress, CGRect(x: 170.5, y: 594.5, width: 52, height: 52))
        XCTAssertEqual(received.hint, CGRect(x: 32, y: 654.5, width: 329, height: 44))
        XCTAssertNil(QRScannerLayout(.init(size: size, safeArea: safe, mode: .message(text: text, button: text))).progress)
    }

    /// At the largest text the hint, and the H's progress over it, stay on
    /// screen under the viewfinder, which keeps under the close button and
    /// the explanation and doesn't move when the pages start to arrive.
    func testLargeTextKeepsTheHintAndProgressOnScreen() throws {
        let screens = [(CGSize(width: 320, height: 568), LayoutInsets(top: 20, bottom: 0)),
                       (CGSize(width: 375, height: 667), LayoutInsets(top: 20, bottom: 0)),
                       (CGSize(width: 440, height: 956), LayoutInsets(top: 62, bottom: 34))]
        for (size, safe) in screens {
            for lines in [1, 3, 5] as [CGFloat] {
                let hint = Measurable.fixed(width: 260, height: ceil(lines * 22 * 1.6))
                for explanation in [nil, Measurable.fixed(width: 260, height: ceil(3 * 22 * 1.6))] {
                    let scanning = QRScannerLayout(.init(size: size, safeArea: safe, mode: .scanning(hint: hint, explanation: explanation)))
                    let receiving = QRScannerLayout(.init(size: size, safeArea: safe, mode: .scanning(hint: hint, explanation: explanation, receiving: true)))
                    let finder = try XCTUnwrap(scanning.viewfinder)
                    let progress = try XCTUnwrap(receiving.progress)
                    let bottom = size.height - safe.bottom
                    XCTAssertEqual(receiving.viewfinder, finder, "\(size) \(lines)")
                    XCTAssertGreaterThan(finder.width, 80, "\(size) \(lines)")
                    XCTAssertGreaterThanOrEqual(finder.minY, (scanning.explanation ?? scanning.close).maxY, "\(size) \(lines)")
                    XCTAssertGreaterThanOrEqual(progress.minY, finder.maxY)
                    XCTAssertGreaterThanOrEqual(try XCTUnwrap(receiving.hint).minY, progress.maxY)
                    XCTAssertLessThanOrEqual(try XCTUnwrap(receiving.hint).maxY, bottom, "\(size) \(lines)")
                    XCTAssertLessThanOrEqual(try XCTUnwrap(scanning.hint).maxY, bottom, "\(size) \(lines)")
                }
            }
        }
        XCTAssertEqual(TextStyles.scannerHint.scaled(TextScale(.accessibilityExtraExtraExtraLarge)).size, 17 * 1.6, accuracy: 0.01)
    }

    func testTileFlightsAndLandingSpotsStayOutsideTheCameraTarget() {
        let cells = PrismProgressLayout.cells
        XCTAssertEqual(cells.map(\.origin), [CGPoint(x: 0, y: 0), CGPoint(x: 36, y: 0), CGPoint(x: 0, y: 18), CGPoint(x: 36, y: 18),
                                            CGPoint(x: 0, y: 36), CGPoint(x: 36, y: 36), CGPoint(x: 18, y: 18)])
        for cell in cells {
            XCTAssertEqual(cell.size, CGSize(width: 16, height: 16))
            XCTAssertEqual(cell.midY + PrismProgressLayout.flight(to: cell).y, 0)
        }
    }
}
