#if canImport(UIKit)
import HappyCore
import RaTeX
import UIKit

/// Typeset off the main thread with the rest of the chat's text. TextKit
/// gets an immutable image attachment with a real baseline and lays it out
/// as one glyph. The attributed string separately carries its source.
enum ChatMath {
    private final class Cache: @unchecked Sendable {
        let lock = NSLock()
        let images = NSCache<NSString, Result>()
        init() {
            images.countLimit = 128
            images.totalCostLimit = 8 * 1_024 * 1_024
        }
    }

    private final class Result {
        let image: UIImage?
        let descent: CGFloat
        init(image: UIImage?, descent: CGFloat = 0) {
            self.image = image
            self.descent = descent
        }
    }

    private static let cache = Cache()

    static func attachment(_ math: MarkdownMath, display: Bool, font: UIFont, color: UIColor, scale: CGFloat) -> NSTextAttachment? {
        guard withinBudget(math.latex) else { return nil }
        let size = min(font.pointSize, 48)
        let key = "\(size):\(color):\(display):\(scale):\(math.latex)" as NSString
        // Keep first-use font registration and cache misses off main, and
        // don't render the same formula twice from concurrent chat plans.
        cache.lock.lock()
        defer { cache.lock.unlock() }
        let result: Result
        if let cached = cache.images.object(forKey: key) {
            result = cached
        } else {
            result = render(math.latex, display: display, fontSize: size, color: color, scale: scale) ?? Result(image: nil)
            let pixels = result.image?.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
            cache.images.setObject(result, forKey: key, cost: pixels)
        }
        guard let image = result.image else { return nil }
        let attachment = NSTextAttachment()
        attachment.image = image
        attachment.bounds = CGRect(x: 0, y: -result.descent, width: image.size.width, height: image.size.height)
        return attachment
    }

    private static func render(_ latex: String, display: Bool, fontSize: CGFloat, color: UIColor, scale: CGFloat) -> Result? {
        guard let list = try? RaTeXEngine.shared.parse(latex, displayMode: display, color: color),
              !list.items.isEmpty else { return nil }
        let renderer = RaTeXRenderer(displayList: list, fontSize: fontSize)
        let width = ceil(renderer.width + 2)
        let height = ceil(renderer.totalHeight + 2)
        guard width > 2, height > 2, width <= 4_096, height <= 1_024,
              width * height * scale * scale <= 2_000_000 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
            // Leave a point for glyph overhang and a thin rule at an edge.
            context.cgContext.translateBy(x: 1, y: 1)
            renderer.draw(in: context.cgContext)
        }
        return Result(image: image, descent: height - renderer.height - 1)
    }

    /// Keep untrusted, pathological formulas out of the synchronous parser
    /// and bitmap allocator. Out-of-budget input reads as its original TeX.
    private static func withinBudget(_ latex: String) -> Bool {
        guard latex.utf8.count <= 768 else { return false }
        var depth = 0
        var nesting = 0
        var escaped = false
        for byte in latex.utf8 {
            if byte == 0 { return false }
            if escaped { escaped = false; continue }
            switch byte {
            case 92: escaped = true
            case 123:
                depth += 1
                if depth > 24 { return false }
            case 125:
                depth -= 1
                if depth < 0 { return false }
            case 94, 95:
                nesting += 1
                if nesting > 48 { return false }
            default: break
            }
        }
        return depth == 0
    }
}
#endif
