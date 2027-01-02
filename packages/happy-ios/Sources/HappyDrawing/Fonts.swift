#if canImport(UIKit)
import CoreText
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// Desktop's faces for the V2 screens: Figtree for the interface and
/// JetBrains Mono for section titles (`--happy-font-ui`, `--happy-font-mono`).
public enum Fonts {
    private static let registration: Void = {
        for name in ["Figtree-latin", "JetBrainsMono-latin"] {
            guard let url = Bundle.module.url(forResource: name, withExtension: "woff2")
                ?? Bundle.module.url(forResource: name, withExtension: "woff2", subdirectory: "Fonts") else { continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }()

    public enum Weight: String, Sendable {
        case regular = "Figtree-Regular"
        case medium = "Figtree-Medium"
        case semiBold = "Figtree-SemiBold"
        case bold = "Figtree-Bold"
    }

    public static func ui(_ weight: Weight, size: CGFloat) -> UIFont {
        _ = registration
        if let font = UIFont(name: weight.rawValue, size: size) { return font }
        let system: UIFont.Weight = switch weight {
        case .regular: .regular
        case .medium: .medium
        case .semiBold: .semibold
        case .bold: .bold
        }
        return .systemFont(ofSize: size, weight: system)
    }

    /// `font` in italic: its own italic where it has one, else slanted, as
    /// a browser draws `em` in a face without one.
    public static func italic(_ font: UIFont) -> UIFont {
        if let italic = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)),
           italic.symbolicTraits.contains(.traitItalic) {
            return UIFont(descriptor: italic, size: font.pointSize)
        }
        return UIFont(descriptor: font.fontDescriptor.withMatrix(CGAffineTransform(a: 1, b: 0, c: 0.2, d: 1, tx: 0, ty: 0)), size: font.pointSize)
    }

    /// The face with even-width figures (`tabular-nums`), for a clock.
    public static func tabular(_ font: UIFont) -> UIFont {
        UIFont(descriptor: font.fontDescriptor.addingAttributes([.featureSettings: [[
            UIFontDescriptor.FeatureKey.type: kNumberSpacingType,
            UIFontDescriptor.FeatureKey.selector: kMonospacedNumbersSelector,
        ]]]), size: font.pointSize)
    }

    public static func mono(bold: Bool, size: CGFloat) -> UIFont {
        _ = registration
        if let font = UIFont(name: bold ? "JetBrainsMono-Bold" : "JetBrainsMono-Regular", size: size) { return font }
        return .monospacedSystemFont(ofSize: size, weight: bold ? .bold : .regular)
    }
}

/// The library's clay icons and Happy's mark, bundled at 64px.
@MainActor
public enum ClayIconImages {
    private static let cache = NSCache<NSString, UIImage>()

    public static func image(_ slug: String) -> UIImage? {
        if let cached = cache.object(forKey: slug as NSString) { return cached }
        guard ClayIcons.contains(slug),
              let url = Bundle.module.url(forResource: "clay-\(slug)", withExtension: "png")
                ?? Bundle.module.url(forResource: "clay-\(slug)", withExtension: "png", subdirectory: "ClayIcons"),
              let image = UIImage(contentsOfFile: url.path) else { return nil }
        cache.setObject(image, forKey: slug as NSString)
        return image
    }

    /// The Chief of Staff's own picture (happy-agent's `chief-of-staff.webp`),
    /// for one whose computer serves none.
    public static var chiefOfStaff: UIImage? { UIImage(named: "chief-of-staff.webp", in: .module, compatibleWith: nil) }
}

/// Desktop's icon names (`IconName`) as happy-app's icons: the glyphs a row
/// wears when it has nothing of its own, and the ones its menus and states use.
public enum Glyphs {
    public static func icon(_ name: String) -> Icon {
        switch name {
        case "search": .ionicons("search-outline")
        // New work, as home's plus draws it (`newWorkIcon`).
        case "compose": .ionicons("add")
        case "tasks": .ionicons("checkbox-outline")
        case "agents": .ionicons("person-circle-outline")
        case "doc": .ionicons("document-text-outline")
        case "calendar": .ionicons("calendar-outline")
        case "pulse": .ionicons("pulse-outline")
        case "users": .ionicons("people-outline")
        case "vault": .ionicons("folder-open-outline")
        case "chevron-right": .ionicons("chevron-forward")
        case "chevron-down": .ionicons("chevron-down")
        case "open": .ionicons("chevron-forward")
        case "pencil": .octicons("pencil")
        case "close": .ionicons("close-outline")
        case "archive": .ionicons("archive-outline")
        case "trash": .ionicons("trash-outline")
        case "list": .ionicons("list-outline")
        case "question": .ionicons("help-circle")
        case "clock": .ionicons("time-outline")
        case "layers": .ionicons("layers-outline")
        case "eye": .ionicons("eye-outline")
        case "eye-off": .ionicons("eye-off-outline")
        case "more": .materialIcons("more-horiz")
        case "terminal": .ionicons("terminal-outline")
        case "home": .ionicons("home-outline")
        // Desktop's `feed`: Activity, as GitHub draws its pulse.
        case "feed": .octicons("pulse")
        // Feedback to the Happy team, as desktop draws it.
        case "feedback": .octicons("megaphone")
        case "plugin": .ionicons("extension-puzzle-outline")
        // Desktop's `pipeline`: a fixed graph of steps, branching.
        case "pipeline": .ionicons("git-network-outline")
        // Widgets: live cards, laid out as a grid.
        case "widgets": .ionicons("grid-outline")
        // The team's handbook, its memory (a graph of things linked), its files and its quests.
        case "handbook": .ionicons("book-outline")
        case "memory": .ionicons("share-social-outline")
        case "files": .ionicons("folder-outline")
        case "quests": .ionicons("flag-outline")
        default: .ionicons(name)
        }
    }

    /// A template image to tint, `size` points as RN sizes an icon.
    public static func image(_ name: String, size: CGFloat = 16) -> UIImage {
        // Not among the generated outlines: SF Symbols' cloud, as wide as the glyph.
        // Matched on the glyph name, before it becomes an Icon, so the icon catalog
        // test does not read it as an Ionicons name the app needs generated.
        if name == "cloud-outline", let cloud = UIImage(systemName: "cloud", withConfiguration: UIImage.SymbolConfiguration(pointSize: size * 0.75)) {
            return cloud.withRenderingMode(.alwaysTemplate)
        }
        // A message's pin and unpin, which no icon font draws: SF Symbols'.
        if let symbol = ["pin": "pin", "pin-off": "pin.slash"][name],
           let pin = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: size * 0.8)) {
            return pin.withRenderingMode(.alwaysTemplate)
        }
        // A public channel's mark: the "#" desktop puts before its name,
        // in the app's own face (no icon font has one).
        if name == "hash" { return .hashGlyph(size: size) }
        let icon = icon(name)
        // Centred on its square, not on the pencil sticking out of it.
        if icon == .ionicons("create-outline") { return .composeIcon(size: size) }
        return UIImage.icon(icon, size: size)
    }
}
#endif
