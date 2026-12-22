#if canImport(UIKit)
import HappyLayout
import UIKit

extension UIImage {
    /// A public channel's "#", in the app's face, as a template image the
    /// size of a glyph.
    public static func hashGlyph(size: CGFloat) -> UIImage {
        let key = "\(size)" as NSString
        if let cached = hashGlyphs.object(forKey: key) { return cached }
        let text = NSAttributedString(string: "#", attributes: [.font: Fonts.ui(.semiBold, size: size), .foregroundColor: UIColor.black])
        let measured = text.size()
        let box = CGSize(width: size, height: size)
        let image = UIGraphicsImageRenderer(size: box).image { _ in
            text.draw(at: CGPoint(x: (box.width - measured.width) / 2, y: (box.height - measured.height) / 2))
        }.withRenderingMode(.alwaysTemplate)
        hashGlyphs.setObject(image, forKey: key)
        return image
    }
}

private nonisolated(unsafe) let hashGlyphs = NSCache<NSString, UIImage>()
#endif
