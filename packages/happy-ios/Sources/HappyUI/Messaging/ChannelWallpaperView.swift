#if canImport(UIKit)
import HappyLayout
import UIKit

/// A channel's or DM's wallpaper: one seamless 320-point tile of line
/// doodles, the same on desktop and Android, repeated from the screen's
/// top left under the transcript, the header and the composer. It stays
/// where it is while the messages scroll over it. The tile has its ground
/// and ink baked in (`Palette.channelGround`, `Palette.channelDoodle`),
/// one for light and one for dark; without it the ground alone shows.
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

    private func apply() {
        let tile = Self.tile(dark: traitCollection.userInterfaceStyle == .dark, traits: traitCollection)
        backgroundColor = tile.map { UIColor(patternImage: $0) } ?? UIColor(Palette.channelGround)
    }
}
#endif
