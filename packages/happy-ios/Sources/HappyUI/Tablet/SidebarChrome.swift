#if canImport(UIKit)
import HappyLayout
import UIKit

/// Home's bar at the foot of the iPad's sidebar (`SidebarBottomBarLayout`):
/// settings at the bottom left in a glass circle, and compose at the
/// bottom right as the column's prominent action, a pill in the app's
/// primary (`Palette.composeFill`, the send button's: black on light,
/// light on dark) that says what it starts. The phone keeps compose in its
/// toolbar and settings in the header.
///
/// An agent's home also gives it the phone toolbar's microphone
/// (`setMicrophone`), in a glass circle just before compose. While it
/// records, settings' glass grows on under the microphone into the bar
/// the recording is written over, as far as compose, which goes, as the
/// phone's toolbar morphs (`setRecording`).
///
/// The list scrolls under it with iOS 26's soft edge at its foot, as it
/// does under a toolbar (`follow`).
@MainActor
final class SidebarBottomBar: UIView {
    let settings = UIButton(configuration: .glass())
    let compose = UIButton(configuration: .prominentGlass())
    /// Nothing can be started from here: settings alone.
    var showsCompose = true {
        didSet {
            compose.isHidden = !showsCompose
            superview?.setNeedsLayout()
        }
    }
    private var edge: UIInteraction?
    /// The microphone's circle, and the button in it.
    private let microphoneGlass = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
    private(set) var microphone: RecordButton?
    /// The bar's glass while the microphone records.
    private let recordingGlass = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
    private(set) var isRecording = false
    private var shown: SidebarBottomBarLayout?

    init(composeTitle: String, onSettings: @escaping () -> Void, onCompose: @escaping () -> Void) {
        super.init(frame: .zero)
        settings.configuration?.image = .icon(.ionicons("settings-outline"), size: 22)
        settings.configuration?.cornerStyle = .capsule
        settings.tintColor = UIColor(Palette.headerTint)
        settings.accessibilityLabel = Strings.openSettings
        settings.accessibilityIdentifier = "settings"
        settings.addAction(UIAction { _ in onSettings() }, for: .primaryActionTriggered)

        compose.configuration?.image = .newWorkIcon(size: 20)
        compose.configuration?.title = composeTitle
        compose.configuration?.imagePadding = 8
        compose.configuration?.cornerStyle = .capsule
        compose.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 20)
        compose.configuration?.baseForegroundColor = UIColor(Palette.composeInk)
        compose.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(.semiBold, size: 16)
            return attributes
        }
        compose.tintColor = UIColor(Palette.composeFill)
        compose.accessibilityLabel = composeTitle
        compose.accessibilityIdentifier = "compose"
        compose.addAction(UIAction { _ in onCompose() }, for: .primaryActionTriggered)
        addSubview(settings)
        addSubview(compose)
        microphoneGlass.cornerConfiguration = .capsule()
        microphoneGlass.isHidden = true
        addSubview(microphoneGlass)
        recordingGlass.cornerConfiguration = .capsule()
        recordingGlass.isUserInteractionEnabled = false
        recordingGlass.isHidden = true
        insertSubview(recordingGlass, at: 0)
    }

    /// The microphone (`RecordButton`, the toolbar's style: the circle is
    /// this bar's glass, the button the glyph in it).
    func setMicrophone(_ button: RecordButton) {
        microphone?.removeFromSuperview()
        microphone = button
        microphoneGlass.contentView.addSubview(button)
        microphoneGlass.isHidden = false
        superview?.setNeedsLayout()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The bar's frames in a sidebar of `size` and `safeArea`.
    func layout(size: CGSize, safeArea: LayoutInsets) -> SidebarBottomBarLayout {
        let width = showsCompose ? compose.sizeThatFits(CGSize(width: size.width, height: SidebarBottomBarLayout.Metrics.height)).width : nil
        return SidebarBottomBarLayout(size: size, safeArea: safeArea, composeWidth: width, microphone: microphone != nil)
    }

    /// Lays the bar over its whole host and its controls where `layout` says.
    func apply(_ layout: SidebarBottomBarLayout, in bounds: CGRect) {
        setLayoutFrame(bounds)
        shown = layout
        settings.setLayoutFrame(layout.settings)
        compose.setLayoutFrame(layout.compose ?? .zero)
        microphoneGlass.isHidden = layout.microphone == nil
        if let circle = layout.microphone {
            microphoneGlass.setLayoutFrame(circle)
            let inset = RecordToolbarLayout.Metrics.padding
            microphone?.setLayoutFrame(CGRect(origin: .zero, size: circle.size).insetBy(dx: inset, dy: inset))
        }
        if isRecording, let bar = layout.recording { recordingGlass.setLayoutFrame(bar) }
    }

    /// The bar while the microphone records, in the bar's own space; nil
    /// without a microphone.
    var recordingFrame: CGRect? { shown?.recording }

    /// Recording: settings' glass grows into the bar and compose goes,
    /// then back, on the toolbar's curve. The microphone stays.
    func setRecording(_ recording: Bool) {
        guard recording != isRecording, let layout = shown, let bar = layout.recording else { return }
        isRecording = recording
        if recording {
            recordingGlass.frame = layout.settings
            recordingGlass.isHidden = false
        }
        let animations = {
            self.recordingGlass.frame = recording ? bar : layout.settings
            self.settings.alpha = recording ? 0 : 1
            self.compose.alpha = recording ? 0 : 1
        }
        guard !UIAccessibility.isReduceMotionEnabled else {
            animations()
            recordingGlass.isHidden = !recording
            return
        }
        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction], animations: animations) { _ in
            if !self.isRecording { self.recordingGlass.isHidden = true }
        }
    }

    /// The list under the bar, whose foot iOS 26 shades softly under it.
    func follow(_ scrollView: UIScrollView?) {
        if let edge { removeInteraction(edge) }
        edge = nil
        guard let scrollView else { return }
        let interaction = UIScrollEdgeElementContainerInteraction()
        interaction.scrollView = scrollView
        interaction.edge = .bottom
        addInteraction(interaction)
        edge = interaction
    }

    /// The bar covers its host only to place its controls: touches
    /// anywhere else go to the list.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        subviews.contains { !$0.isHidden && $0.frame.contains(point) }
    }
}
#endif
