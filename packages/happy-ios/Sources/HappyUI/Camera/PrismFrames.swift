#if canImport(UIKit)
import CoreVideo
import Foundation
import HappyCore
import HappyPrism

/// A change to the four-page indicator, or the decoder's complete,
/// checksum-verified result. Progress alone can never start a request.
enum PrismReading: Equatable, Sendable {
    case progress(Int, wake: PrismFace? = nil)
    case complete(PrismPrefix)
}

/// Owned by the camera's serial queue. Borrow the pixels only for the
/// duration of a synchronous read, without copying or rotating the image.
struct PrismFrames {
    private var scanner = HappyPrismScanner()
    private var lastRead: Int64?
    private var lastWake: Int64?
    private var pages = 0

    mutating func interrupt() {
        happy_prism_reset(&scanner)
        pages = 0
        // A brief interruption doesn't restart the four-second limit.
    }

    mutating func read(_ image: CVPixelBuffer, area: CGRect, rotation: CGFloat, milliseconds: Int64) -> PrismReading? {
        guard lastRead.map({ milliseconds - $0 >= 65 }) ?? true,
              CVPixelBufferGetPixelFormatType(image) == kCVPixelFormatType_32BGRA,
              CVPixelBufferLockBaseAddress(image, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
        lastRead = milliseconds

        // Both outputs use the sensor's coordinates. Keep the same
        // viewfinder even when an explanation moves it off centre.
        let width = CVPixelBufferGetWidth(image), height = CVPixelBufferGetHeight(image)
        let stride = CVPixelBufferGetBytesPerRow(image)
        let x = Int(area.minX * CGFloat(width)) & ~1, y = Int(area.minY * CGFloat(height)) & ~1
        let w = min(Int(area.width * CGFloat(width)), width - x) & ~1
        let h = min(Int(area.height * CGFloat(height)), height - y) & ~1
        guard x >= 0, y >= 0, w > 0, h > 0, let base = CVPixelBufferGetBaseAddress(image) else { return nil }
        let pixels = base.advanced(by: y * stride + x * 4).assumingMemoryBound(to: UInt8.self)
        let quarter = (Int((rotation / 90).rounded()) % 4 + 4) % 4
        var output = [CChar](repeating: 0, count: 11)
        let count = Int(happy_prism_scan(&scanner, milliseconds, Int32(w), Int32(h), Int32(quarter * 90), 0,
                                         pixels, Int32(stride), nil, nil, 0, 0, &output))
        if count == 4 {
            pages = 0
            guard output[10] == 0, let prefix = PrismPrefix(String(decoding: output.prefix(10).map(UInt8.init(bitPattern:)), as: UTF8.self)) else { return nil }
            return .complete(prefix)
        }
        var wake: PrismFace?
        if lastWake.map({ milliseconds - $0 >= 4000 }) ?? true,
           let face = PrismFace(Int(happy_prism_wake(&scanner))) {
            lastWake = milliseconds
            wake = face
        }
        guard count != pages || wake != nil else { return nil }
        pages = count
        return .progress(count, wake: wake)
    }
}
#endif
