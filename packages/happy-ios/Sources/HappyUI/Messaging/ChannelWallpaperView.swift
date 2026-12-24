#if canImport(UIKit)
import HappyLayout
import UIKit

/// A channel's or DM's wallpaper: one seamless 320-point tile of line
/// doodles, the same on desktop and Android, repeated from the screen's
/// top left under the transcript, the header and the composer. It stays
/// where it is while the messages scroll over it. The tile has its ground
/// and ink baked in (`Palette.channelGround`, `Palette.channelDoodle`),
/// one for light and one for dark; a theme that recolours the ground draws
/// the doodles alone (`messaging-wallpaper-doodles`) in its own two colours
/// (`CustomTheme.wallpaper`). Without a tile the ground alone shows.
/// An agent's conversation has none.
final class ChannelWallpaperView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.apply() }
        apply()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// The tile for the style the view is in.
    static func tile(dark: Bool, traits: UITraitCollection? = nil) -> UIImage? {
        UIImage(named: dark ? "messaging-wallpaper-dark" : "messaging-wallpaper-light", in: .module, compatibleWith: traits)
    }

    /// The tile in `theme`'s colours, nil where the built-in one stays.
    static func tile(theme: CustomTheme?, traits: UITraitCollection) -> UIImage? {
        guard let colors = theme?.wallpaper,
              let doodles = UIImage(named: "messaging-wallpaper-doodles", in: .module, compatibleWith: traits) else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = doodles.scale
        format.opaque = true
        let frame = CGRect(origin: .zero, size: doodles.size)
        return UIGraphicsImageRenderer(size: frame.size, format: format).image { context in
            UIColor(colors.ground).setFill()
            context.fill(frame)
            doodles.withTintColor(UIColor(colors.doodle), renderingMode: .alwaysOriginal).draw(in: frame)
        }
    }

    private func apply() {
        let tile = Self.tile(theme: traitCollection.theme, traits: traitCollection) ?? Self.tile(dark: traitCollection.userInterfaceStyle == .dark, traits: traitCollection)
        backgroundColor = tile.map { UIColor(patternImage: $0) } ?? UIColor(Palette.channelGround)
    }
}
#endif
