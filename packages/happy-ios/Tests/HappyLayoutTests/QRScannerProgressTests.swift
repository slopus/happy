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
