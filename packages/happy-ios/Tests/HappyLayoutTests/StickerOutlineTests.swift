import XCTest
@testable import HappyLayout

/// The line and shadow round a sticker follow its shape, not its box.
final class StickerOutlineTests: XCTestCase {
    /// An opaque red disc in a clear picture, at one pixel to a point.
    private func disc(side: Int, radius: Double, scale: Double = 1) -> [UInt8] {
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let middle = Double(side) / 2
        for y in 0..<side {
            for x in 0..<side where hypot(Double(x) + 0.5 - middle, Double(y) + 0.5 - middle) <= radius {
                pixels[(y * side + x) * 4] = 255
                pixels[(y * side + x) * 4 + 3] = 255
            }
        }
        pixels.withUnsafeMutableBufferPointer { StickerOutline.draw(in: $0, width: side, height: side, scale: scale) }
        return pixels
    }

    private func at(_ pixels: [UInt8], _ side: Int, _ x: Int, _ y: Int) -> [UInt8] {
        Array(pixels[((y * side + x) * 4)..<((y * side + x) * 4 + 4)])
    }

    func testThePictureItselfIsLeftAsItIs() {
        XCTAssertEqual(at(disc(side: 60, radius: 20), 60, 30, 30), [255, 0, 0, 255])
    }

    func testTheLineIsWhiteAndFollowsTheShape() {
        let pixels = disc(side: 120, radius: 40, scale: 2)
        // Two pixels past the edge at the top: in the line, 3 pixels wide.
        let line = at(pixels, 120, 60, 18)
        XCTAssertGreaterThan(line[0], 210)
        XCTAssertEqual(line[0], line[2])
        XCTAssertLessThan(line[3], 255)
        // The corner of its box has nothing.
        XCTAssertEqual(at(pixels, 120, 20, 20), [0, 0, 0, 0])
    }

    func testTheShadowIsBlackFaintAndFallsBelow() {
        let pixels = disc(side: 120, radius: 40, scale: 2)
        let below = at(pixels, 120, 60, 105)
        let above = at(pixels, 120, 60, 14)
        XCTAssertEqual(below[0], 0)
        XCTAssertGreaterThan(below[3], above[3])
        XCTAssertLessThan(below[3], 46)
    }

    func testNothingReachesPastTheOutset() {
        for scale in [1, 2, 3] {
            let outset = Int(StickerMetrics.outset) * scale
            let side = 40 * scale + 2 * outset
            var pixels = [UInt8](repeating: 0, count: side * side * 4)
            for y in outset..<(side - outset) { for x in outset..<(side - outset) { pixels[(y * side + x) * 4 + 3] = 255 } }
            pixels.withUnsafeMutableBufferPointer { StickerOutline.draw(in: $0, width: side, height: side, scale: Double(scale)) }
            for edge in 0..<side {
                XCTAssertLessThanOrEqual(at(pixels, side, edge, 0)[3], 1)
                XCTAssertLessThanOrEqual(at(pixels, side, edge, side - 1)[3], 2)
                XCTAssertLessThanOrEqual(at(pixels, side, 0, edge)[3], 1)
            }
        }
    }

    func testGrowingKeepsWhatWasThereAndReachesTheRadius() {
        var alpha = [UInt8](repeating: 0, count: 81)
        alpha[40] = 255
        let grown = StickerOutline.grown(alpha, width: 9, height: 9, radius: 2)
        XCTAssertEqual(grown[40], 255)
        XCTAssertEqual(grown[42], 128, accuracy: 1)
        XCTAssertEqual(grown[41], 255)
        XCTAssertEqual(grown[43], 0)
        XCTAssertEqual(grown[60], 0)
    }

    func testBadSizesDrawNothing() {
        var pixels = [UInt8](repeating: 7, count: 8)
        pixels.withUnsafeMutableBufferPointer { StickerOutline.draw(in: $0, width: 4, height: 4, scale: 3) }
        XCTAssertEqual(pixels, [UInt8](repeating: 7, count: 8))
    }
}
