#if canImport(UIKit)
import HappyCore
import HappyIcons
import UIKit

/// A pin group's glyph, by the name the server keeps (`PinIcon.glyph`), as
/// desktop names them: a bare Ionicons name (`folder-outline`), or
/// `octicons:<name>` (`ionicons:<name>` read too). One the app has no
/// outline for is drawn as the closest SF Symbol, else the folder.
enum PinGlyphs {
    /// What the icon picker offers: glyphs the app ships.
    static let choices = [
        "folder-outline", "bookmark-outline", "heart-outline", "bulb-outline", "sparkles-outline", "flash-outline",
        "code-slash-outline", "terminal-outline", "git-branch-outline", "bug-outline", "construct-outline", "flask-outline",
        "server-outline", "cube-outline", "layers-outline", "globe-outline", "home-outline", "people-outline",
        "person-outline", "chatbubbles-outline", "document-text-outline", "calendar-outline", "time-outline", "checkbox-outline",
        "list-outline", "albums-outline", "archive-outline", "image-outline", "color-palette-outline", "shield-outline",
        "lock-closed-outline", "key-outline", "pulse-outline",
    ]

    /// A group without an icon of its own.
    static let fallback = "folder-outline"

    /// The outline `name` names, if the app ships it.
    static func icon(_ name: String) -> Icon? {
        let icon: Icon
        if name.hasPrefix("octicons:") {
            icon = .octicons(String(name.dropFirst("octicons:".count)))
        } else if name.hasPrefix("ionicons:") {
            icon = .ionicons(String(name.dropFirst("ionicons:".count)))
        } else {
            icon = .ionicons(name)
        }
        return IconCatalog.glyph(for: icon) == nil ? nil : icon
    }

    /// `name` drawn as a template image `size` points tall; an empty name
    /// is the folder.
    static func image(_ name: String, size: CGFloat) -> UIImage {
        let name = name.isEmpty ? fallback : name
        if let icon = icon(name) { return UIImage.icon(icon, size: size) }
        if let symbol = symbol(name), let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: size * 0.8)) {
            return image.withRenderingMode(.alwaysTemplate)
        }
        return UIImage.icon(.ionicons(fallback), size: size)
    }

    /// The SF Symbol closest to a glyph the app has no outline for.
    private static func symbol(_ name: String) -> String? {
        var base = name.split(separator: ":").last.map(String.init) ?? name
        for suffix in ["-outline", "-sharp", "-fill"] where base.hasSuffix(suffix) { base = String(base.dropLast(suffix.count)) }
        let symbols = [
            "star": "star", "flag": "flag", "pin": "pin", "pin-off": "pin.slash", "heart": "heart", "bookmark": "bookmark", "briefcase": "briefcase",
            "rocket": "paperplane", "trophy": "trophy", "book": "book", "school": "graduationcap", "cart": "cart",
            "airplane": "airplane", "leaf": "leaf", "camera": "camera", "musical-notes": "music.note", "cash": "banknote",
            "gift": "gift", "bell": "bell", "mail": "envelope", "tag": "tag", "car": "car", "bicycle": "bicycle",
            "game-controller": "gamecontroller", "film": "film", "planet": "globe", "moon": "moon", "sunny": "sun.max",
            "cloud": "cloud", "rocket-fill": "paperplane", "light-bulb": "lightbulb", "zap": "bolt",
        ]
        return symbols[base]
    }
}
#endif
