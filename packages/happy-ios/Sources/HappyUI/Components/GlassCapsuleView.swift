#if canImport(UIKit)
import UIKit

/// The system's Liquid Glass (`UIGlassEffect`) as a capsule, its ends round
/// at any size: what a chat's title sits on, as Telegram's does on iOS 26
/// (its `GlassBackgroundView` with the `.panel` tint): the regular glass,
/// a faint white over it, fainter in the dark. What it carries goes in
/// `contentView`. Interactive, it answers a finger as the bar's own
/// buttons do. Untinted, it is the bar's own buttons' glass. Reduce
/// Transparency and the like are the system's to apply.
final class GlassCapsuleView: UIVisualEffectView {
    private let interactive: Bool
    private let tinted: Bool

    init(interactive: Bool = false, tinted: Bool = true) {
        self.interactive = interactive
        self.tinted = tinted
        super.init(effect: nil)
        cornerConfiguration = .capsule()
        applyGlass()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in
            self.applyGlass()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    /// Telegram's panel tint: white at 10% in the light, 2.5% in the dark.
    private func applyGlass() {
        let glass = UIGlassEffect(style: .regular)
        if tinted { glass.tintColor = UIColor(white: 1, alpha: traitCollection.userInterfaceStyle == .dark ? 0.025 : 0.1) }
        glass.isInteractive = interactive
        effect = glass
    }
}

/// A button whose native menu opens over glass of our own
/// (`GlassCapsuleView`), not the bar's or `UIButton.Configuration.glass()`.
/// On iOS 26 a menu closes by morphing back into its source, and only the
/// system's own glass can take it: into ours it collapses into a warped,
/// blank blob, and the button's glass can be left broken after. So the menu
/// closes in place, shrinking and fading as menus did before, and the
/// button never leaves the screen (no dismissing preview). Every menu over
/// our own glass uses it (happy-ios AGENTS.md, "Native menus on our glass").
class GlassMenuButton: UIButton {
    /// Whether the glass round it is ours right now. A button that is
    /// sometimes in a bar item, on the bar's glass, says no there and gets
    /// the system's morph.
    var onOwnGlass: Bool { true }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, previewForDismissingMenuWithConfiguration configuration: UIContextMenuConfiguration) -> UITargetedPreview? {
        onOwnGlass ? nil : super.contextMenuInteraction(interaction, previewForDismissingMenuWithConfiguration: configuration)
    }
}
#endif
