#if canImport(ImageIO)
import HappyTestSupport
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import HappyCore

/// A send's picture measured on the phone: its upright size and a
/// thumbhash that decodes to its colours, as the server's would.
final class MessagingDraftMediaTests: XCTestCase {
    private func image(width: Int, height: Int, color: (UInt8, UInt8, UInt8)) -> CGImage {
        var pixels = [UInt8](repeating: 255, count: width * height * 4)
        for i in stride(from: 0, to: pixels.count, by: 4) { (pixels[i], pixels[i + 1], pixels[i + 2]) = color }
        let context = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        return context.makeImage()!
    }

    private func jpeg(_ image: CGImage, orientation: Int) throws -> URL {
        let url = TestScratch.directory.appendingPathComponent("draft-\(UUID().uuidString).jpg")
        let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: orientation] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    func testAPhonePhotoTurnedOnItsSideIsMeasuredUpright() throws {
        let url = try jpeg(image(width: 120, height: 90, color: (200, 40, 40)), orientation: 6)
        let size = try XCTUnwrap(MessagingDraftMedia.pixels(url))
        XCTAssertEqual(size.width, 90)
        XCTAssertEqual(size.height, 120)
        let upright = try jpeg(image(width: 120, height: 90, color: (200, 40, 40)), orientation: 1)
        XCTAssertEqual(MessagingDraftMedia.pixels(upright)?.width, 120)
    }

    func testItsThumbhashDecodesToItsColourAndShape() throws {
        let url = try jpeg(image(width: 120, height: 90, color: (30, 110, 230)), orientation: 6)
        let hash = try XCTUnwrap(MessagingDraftMedia.thumbhash(url))
        let decoded = try XCTUnwrap(ThumbHash.decode(base64: hash))
        XCTAssertLessThan(decoded.width, decoded.height, "portrait, as it is shown")
        let middle = (decoded.height / 2 * decoded.width + decoded.width / 2) * 4
        for (channel, want) in [30, 110, 230].enumerated() {
            XCTAssertEqual(Double(decoded.rgba[middle + channel]), Double(want), accuracy: 12)
        }
        XCTAssertEqual(ThumbHash.aspectRatio(base64: hash) ?? 0, 0.75, accuracy: 0.1)
    }

    func testTheEncoderMatchesTheDecodersLayout() throws {
        // A left-to-right ramp: the encoder's terms decode back to it.
        let width = 32, height = 16
        var rgba = [UInt8](repeating: 255, count: width * height * 4)
        for y in 0..<height { for x in 0..<width {
            let i = (y * width + x) * 4
            rgba[i] = UInt8(x * 255 / (width - 1)); rgba[i + 1] = 0; rgba[i + 2] = UInt8(255 - x * 255 / (width - 1))
        } }
        let hash = try XCTUnwrap(ThumbHash.encode(width: width, height: height, rgba: rgba))
        let decoded = try XCTUnwrap(ThumbHash.decode(hash))
        XCTAssertGreaterThan(decoded.width, decoded.height)
        let row = decoded.height / 2 * decoded.width
        let left = row * 4, right = (row + decoded.width - 1) * 4
        XCTAssertGreaterThan(decoded.rgba[right], decoded.rgba[left], "red grows to the right")
        XCTAssertGreaterThan(decoded.rgba[left + 2], decoded.rgba[right + 2], "blue fades to the right")
        XCTAssertNil(ThumbHash.encode(width: 101, height: 10, rgba: []))
    }
}
#endif
