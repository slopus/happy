#if canImport(UIKit)
import CoreGraphics
import Foundation
import HappyCore
import ImageIO

/// Turns a frame's JPEG into a picture already decoded, off the main
/// thread, so the main thread only hands it to a layer.
actor PersonalBrowserFrameDecoder {
    struct Decoded: @unchecked Sendable {
        let frameId: Int
        /// The page the picture shows, in CSS pixels.
        let page: CGSize
        /// Nil for bytes that aren't a picture: acknowledged all the same,
        /// so the stream never waits on it.
        let image: CGImage?
    }

    func decode(_ frame: PersonalBrowserFrame) -> Decoded {
        #if DEBUG
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
        let page = CGSize(width: frame.header.viewportWidth, height: frame.header.viewportHeight)
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(frame.jpeg as CFData, options),
              let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary) else {
            return Decoded(frameId: frame.header.frameId, page: page, image: nil)
        }
        return Decoded(frameId: frame.header.frameId, page: page, image: image)
    }
}
#endif
