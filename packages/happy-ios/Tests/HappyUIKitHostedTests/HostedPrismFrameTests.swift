#if canImport(UIKit)
import CoreVideo
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// A synthetic animated H for bytes 0…31, off-centre in a landscape BGRA
/// buffer. Exercise the actual Swift/C boundary without camera access.
final class HostedPrismFrameTests: XCTestCase {
    private let pages = [[4, 5, 2, 4, 4, 2, 0], [0, 4, 3, 7, 0, 4, 3], [0, 6, 5, 7, 3, 7, 4], [2, 6, 6, 2, 0, 2, 6]]
    private let area = CGRect(x: 0.1, y: 0.1875, width: 0.5, height: 0.625)
    private let face = PrismFace(0o244254)!

    private func frame(_ tiles: [Int], turn: Int) throws -> CVPixelBuffer {
        var image: CVPixelBuffer?
        let options = [kCVPixelBufferBytesPerRowAlignmentKey as String: 512] as CFDictionary
        XCTAssertEqual(CVPixelBufferCreate(nil, 320, 256, kCVPixelFormatType_32BGRA, options, &image), kCVReturnSuccess)
        let buffer = try XCTUnwrap(image)
        XCTAssertEqual(CVPixelBufferLockBaseAddress(buffer, []), kCVReturnSuccess)
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        let base = try XCTUnwrap(CVPixelBufferGetBaseAddress(buffer))
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        memset(base, 0, stride * 256)
        let palette: [UInt32] = [0xfffa2a57, 0xfffa812a, 0xfffad42a, 0xff2afaae, 0xff2ad4fa, 0xff2a4dfa, 0xff7d2afa, 0xfffa2ad0]
        for (index, position) in [(0, 0), (0, 1), (0, 2), (2, 0), (2, 1), (2, 2), (1, 1)].enumerated() {
            var (col, row) = position
            for _ in 0..<turn { (col, row) = (row, 2 - col) }
            for y in 0..<32 {
                let start = base.advanced(by: (48 + 32 + row * 32 + y) * stride + (32 + 32 + col * 32) * 4)
                start.assumingMemoryBound(to: UInt32.self).initialize(repeating: palette[tiles[index]], count: 32)
            }
        }
        return buffer
    }

    func testAllOrientationsReportOnlyChangesThenAValidatedPrefix() throws {
        for turn in 0..<4 {
            var scanner = PrismFrames()
            var readings: [PrismReading] = []
            for (i, page) in pages.enumerated() {
                let buffer = try frame(page, turn: turn)
                for sample in 0..<3 {
                    let time = Int64(i * 300 + sample * 95)
                    if let reading = scanner.read(buffer, area: area, rotation: CGFloat(90 * turn), milliseconds: time) { readings.append(reading) }
                }
            }
            XCTAssertEqual(readings, [.progress(1, wake: face), .progress(2), .progress(3), .complete(try XCTUnwrap(PrismPrefix("kVg7gfuAWy")))])
        }
    }

    func testFramesAreThrottledAndLostProgressClears() throws {
        var scanner = PrismFrames()
        let buffer = try frame(pages[0], turn: 0)
        for time: Int64 in [0, 55, 110] {
            XCTAssertNil(scanner.read(buffer, area: area, rotation: 0, milliseconds: time))
        }
        XCTAssertEqual(scanner.read(buffer, area: area, rotation: 0, milliseconds: 205), .progress(1, wake: face))
        XCTAssertEqual(scanner.read(buffer, area: area, rotation: 0, milliseconds: 2000), .progress(0))
    }

    func testOnlyStablePageZeroWakesAtMostOncePerFourSeconds() throws {
        var scanner = PrismFrames()
        let pageZero = try frame(pages[0], turn: 0)
        let pageOne = try frame(pages[1], turn: 0)
        var readings: [PrismReading] = []
        for tick in 0...45 {
            let buffer = tick < 3 ? pageOne : pageZero
            if let reading = scanner.read(buffer, area: area, rotation: 0, milliseconds: Int64(tick * 100)) { readings.append(reading) }
            if tick == 5 { scanner.interrupt() }
            if tick == 44 { XCTAssertEqual(readings, [.progress(1), .progress(2, wake: face), .progress(1)]) }
        }
        XCTAssertEqual(readings.last, .progress(1, wake: face))
    }

    /// Optional simulator recording. The live scanner receives actual
    /// reads from the synthetic frames. Neither POST leaves this test.
    @MainActor func testSyntheticAnimationPreview() async throws {
        guard let directory = ProcessInfo.processInfo.environment["HAPPY_PRISM_PREVIEW"] else { return }
        let camera = FixtureCamera()
        let scanner = QRScannerViewController(camera: camera)
        scanner.wake = { _ in }
        scanner.resolve = { _ in try? await Task.sleep(for: .seconds(3)); return nil }
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: scanner)
        defer { window.isHidden = true }
        scanner.view.layoutIfNeeded()
        let picture = camera.preview.surface
        let context = CIContext()
        let buffers = try pages.map { try frame($0, turn: 0) }
        let images = try buffers.map { buffer in
            let image = CIImage(cvPixelBuffer: buffer)
            return try XCTUnwrap(context.createCGImage(image, from: CGRect(x: 32, y: 48, width: 160, height: 160)))
        }
        picture.contentsGravity = .center
        picture.contentsScale = 0.64
        picture.backgroundColor = UIColor(white: 0.14, alpha: 1).cgColor
        picture.contents = images[0]
        let ready = directory + "/ready"
        XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
        let deadline = ContinuousClock.now + .seconds(15)
        while FileManager.default.fileExists(atPath: ready), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        var decoder = PrismFrames()
        try await Task.sleep(for: .milliseconds(800))
        for (index, buffer) in buffers.enumerated() {
            picture.contents = images[index]
            for sample in 0..<3 {
                try await Task.sleep(for: .milliseconds(95))
                if let reading = decoder.read(buffer, area: area, rotation: 0, milliseconds: Int64(index * 800 + sample * 95)) {
                    camera.onPrism?(reading)
                }
            }
            try await Task.sleep(for: .milliseconds(510))
        }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(FileManager.default.createFile(atPath: directory + "/done", contents: nil))
        try await Task.sleep(for: .milliseconds(600))
    }
}
#endif
