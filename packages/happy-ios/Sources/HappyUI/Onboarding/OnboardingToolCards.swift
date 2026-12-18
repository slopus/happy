#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The plugins step's cards are dark on a ground of their own, on either
/// theme (Android's `GitHubCardSpec`, `ToolsSpec`): their inks don't follow
/// the appearance.
enum OnboardingToolsInk {
    static func both(_ hex: String) -> ColorToken {
        let colour = RGBA(hex: hex) ?? .black
        return ColorToken(light: colour, dark: colour)
    }

    static let white = ColorToken(light: .white, dark: .white)
    /// The cards' second ink: a point's glyph, a card's note.
    static let secondary = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.66), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.66))
    /// GitHub's ground, top to bottom; its foot is the button's ink too.
    static let githubTop = both("#1B2230")
    static let githubBottom = both("#0D1117")
    static let buttonPressed = both("#D9D9D9")
    /// A logo's edge on a card: light on its dark ground.
    static let edge = UIColor.white.withAlphaComponent(0.14)

    /// A resource picture of the step's, by name.
    static func picture(_ name: String, _ type: String) -> UIImage? {
        let url = Bundle.module.url(forResource: name, withExtension: type) ?? Bundle.module.url(forResource: name, withExtension: type, subdirectory: "Resources")
        return url.flatMap { UIImage(contentsOfFile: $0.path) }
    }
}

/// The logos the app ships for the plugins the tools step names
/// (`OnboardingGate.Plugins.shipped`): happy-cluster's own (the `assets`
/// PNG of each plugin's crate), 224 square as `plugin_logo_<id>.png`,
/// Android's files byte for byte. Drawn at once, with no catalog and no
/// network; any other plugin's logo still comes from the server. One whose
/// logo changes on the server changes here in the next release.
@MainActor
enum OnboardingToolLogos {
    private static var read: [String: UIImage] = [:]

    /// The shipped logo of the plugin `id`; nil for a plugin the app doesn't ship.
    static func image(_ id: String) -> UIImage? {
        if let image = read[id] { return image }
        guard OnboardingGate.Plugins.shipped.contains(where: { $0.id == id }), let image = OnboardingToolsInk.picture("plugin_logo_\(id)", "png") else { return nil }
        read[id] = image
        return image
    }
}

/// GitHub's card on the plugins step (Android's `GitHubCard`), desktop's
/// list on a ground of its own, dark on either theme: #1B2230 down to
/// #0D1117, and behind the words the code doodles, cropped to fill, white
/// at 22%, turned −8° and scaled 1.1, whole in the top trailing corner and
/// fading out toward the bottom leading one, so the words read
/// (`artFade`). The plugin's picture with its name beside it over a line
/// saying why (Kirill, 2026-12-15), the three
/// points, each a glyph and a line, and Connect, the step's pill in white,
/// as wide as the card's inside (`OnboardingGitHubCardLayout`). Connected,
/// the pill stays as it is, disabled, a check and "Connected" in its
/// place, and nothing moves (Kirill). Only the pill is a button.
final class OnboardingGitHubCard: UIView {
    /// The doodles: faint, turned and enlarged so they run past the card's edges.
    static let artAlpha: CGFloat = 0.22
    static let artRotation: CGFloat = -8
    static let artScale: CGFloat = 1.1
    /// How much of the doodles shows along the card's diagonal, from its
    /// bottom leading corner to its top trailing one: nearly none behind
    /// the words, all of it in the corner beside the name, where nothing
    /// is written. Stops of the diagonal, each with the share of
    /// `artAlpha` kept there.
    static let artFade: [(at: CGFloat, kept: CGFloat)] = [(0, 0.05), (0.6, 0.1), (0.72, 0.3), (0.86, 1), (1, 1)]
    static let check: CGFloat = 20
    /// The points' glyphs, desktop's (CloudOnboardingTools.tsx).
    static let glyphs: [Icon] = [.ionicons("code-slash-outline"), .ionicons("git-pull-request-outline"), .ionicons("play-circle-outline")]

    private let ground = CAGradientLayer()
    private let art = UIImageView()
    /// The size the doodles were last drawn for.
    private var drawn: CGSize = .zero
    let picture = UIImageView()
    /// The plugin's name, the card's heading.
    let name = StyledLabel(style: TextStyle(.semiBold, size: 20, lineHeight: 24, maxScale: CloudStageLayout.Metrics.bodyMaxScale), color: OnboardingToolsInk.white, lines: 1)
    /// Why, under it (Android's pitch: 14/19, the card's secondary ink, two lines at most).
    let pitch = StyledLabel(style: TextStyle(.regular, size: 14, lineHeight: 19, maxScale: CloudStageLayout.Metrics.bodyMaxScale), color: OnboardingToolsInk.secondary, lines: 2)
    private let glyphs: [UIImageView]
    private let points: [StyledLabel]
    let connect: RoundButton
    private let inline: Bool
    /// Whether GitHub is connected: the pill says so, and is no longer a target.
    var connected = false {
        didSet { if connected != oldValue { apply() } }
    }
    /// A sign-in being started: the pill is off until it opens or fails.
    var starting = false {
        didSet { if starting != oldValue { apply() } }
    }

    init(inline: Bool = false) {
        self.inline = inline
        connect = RoundButton(title: Strings.CloudOnboarding.connect, size: inline ? .small : .large)
        glyphs = Self.glyphs.map { icon in
            let view = UIImageView(image: .icon(icon, size: OnboardingGitHubCardLayout.Metrics.pointIcon))
            view.tintColor = UIColor(OnboardingToolsInk.secondary)
            view.contentMode = .center
            return view
        }
        points = Strings.CloudOnboarding.githubPoints.map { words in
            let label = StyledLabel(style: TextStyle(.regular, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.bodyMaxScale), color: OnboardingToolsInk.white)
            label.string = words
            return label
        }
        super.init(frame: .zero)
        accessibilityIdentifier = "onboarding-github-card"
        clipsToBounds = true
        layer.cornerRadius = OnboardingGitHubCardLayout.Metrics.radius
        layer.cornerCurve = .continuous
        ground.colors = [UIColor(OnboardingToolsInk.githubTop).cgColor, UIColor(OnboardingToolsInk.githubBottom).cgColor]
        layer.addSublayer(ground)
        art.isUserInteractionEnabled = false
        picture.contentMode = .scaleAspectFill
        picture.clipsToBounds = true
        picture.layer.cornerRadius = OnboardingGitHubCardLayout.Metrics.pictureRadius
        picture.layer.cornerCurve = .continuous
        name.lineBreakMode = .byTruncatingTail
        name.accessibilityTraits = .header
        pitch.lineBreakMode = .byTruncatingTail
        pitch.string = Strings.CloudOnboarding.githubPitch
        connect.colors = .init(fill: OnboardingToolsInk.white, pressed: OnboardingToolsInk.buttonPressed, text: OnboardingToolsInk.githubBottom)
        connect.label.style.maxScale = CloudStageLayout.Metrics.pillTextMaxScale
        for view in [art, picture, name, pitch] + glyphs + points + [connect] as [UIView] { addSubview(view) }
        apply()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func apply() {
        connect.title = connected ? Strings.CloudOnboarding.connected : Strings.CloudOnboarding.connect
        connect.icon = connected ? .icon(.ionicons("checkmark-circle"), size: Self.check) : nil
        connect.isEnabled = !connected && !starting
        // The button names itself by its title whenever that changes.
        connect.accessibilityLabel = connected ? "\(title), \(Strings.CloudOnboarding.connected)" : Strings.CloudOnboarding.connectPlugin(title)
    }

    /// The plugin's name, beside its picture and in the button's spoken name.
    var title = "" {
        didSet {
            guard title != oldValue else { return }
            name.string = title
            apply()
            setNeedsLayout()
        }
    }

    private func layout(width: CGFloat) -> OnboardingGitHubCardLayout {
        let pointWidth = OnboardingGitHubCardLayout.pointWidth(width)
        return OnboardingGitHubCardLayout(width: width, name: name.lineHeight, pitch: pitch.measurable.height(fitting: OnboardingGitHubCardLayout.nameWidth(width)),
                                          points: points.map { $0.measurable.height(fitting: pointWidth) },
                                          button: connect.layout(width: width - 2 * OnboardingGitHubCardLayout.Metrics.padding).size.height)
    }

    /// Its height at `width` and the person's text size, for the step's column.
    func height(width: CGFloat) -> CGFloat { layout(width: width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ground.frame = bounds
        CATransaction.commit()
        art.frame = bounds
        if drawn != bounds.size {
            drawn = bounds.size
            art.image = Self.doodles(bounds.size, scale: window?.screen.scale ?? traitCollection.displayScale)
        }
        if inline {
            let natural = ceil(connect.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 40)).width) + 2 * RoundButtonMetrics.of(.small).paddingHorizontal
            let frame = ConnectionRowLayout(width: bounds.width, buttonWidth: natural)
            picture.setLayoutFrame(frame.logo)
            name.setLayoutFrame(frame.title)
            connect.setLayoutFrame(frame.button)
            return
        }
        picture.setLayoutFrame(layout.picture)
        name.setLayoutFrame(layout.name)
        pitch.setLayoutFrame(layout.pitch)
        for (index, point) in layout.points.enumerated() {
            glyphs[index].setLayoutFrame(point.icon)
            points[index].setLayoutFrame(point.text)
        }
        connect.setLayoutFrame(layout.button)
    }

    private static let source = OnboardingToolsInk.picture("onboarding_github_doodles", "png")

    /// The doodles for a card of `size`: cropped to fill it, white at
    /// `artAlpha`, turned and enlarged about its middle, then faded along
    /// its diagonal (`artFade`).
    static func doodles(_ size: CGSize, scale: CGFloat) -> UIImage? {
        guard let source, size.width > 0, size.height > 0, source.size.width > 0, source.size.height > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat.preferred()
        format.scale = max(1, scale)
        format.opaque = false
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            let cg = context.cgContext
            cg.saveGState()
            cg.translateBy(x: size.width / 2, y: size.height / 2)
            cg.rotate(by: artRotation * .pi / 180)
            cg.scaleBy(x: artScale, y: artScale)
            let box = CGRect(x: -size.width / 2, y: -size.height / 2, width: size.width, height: size.height)
            cg.clip(to: box)
            let fill = max(size.width / source.size.width, size.height / source.size.height)
            let drawn = CGSize(width: source.size.width * fill, height: source.size.height * fill)
            source.withTintColor(.white, renderingMode: .alwaysOriginal)
                .draw(in: CGRect(x: -drawn.width / 2, y: -drawn.height / 2, width: drawn.width, height: drawn.height), blendMode: .normal, alpha: artAlpha)
            cg.restoreGState()
            // Kept where the gradient is opaque: the doodles alone fade, the ground under them stays.
            let colours = artFade.map { UIColor.black.withAlphaComponent($0.kept).cgColor } as CFArray
            guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colours, locations: artFade.map(\.at)) else { return }
            cg.setBlendMode(.destinationIn)
            cg.drawLinearGradient(gradient, start: CGPoint(x: 0, y: size.height), end: CGPoint(x: size.width, y: 0),
                                  options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
    }
}

/// One group of the other tools as a store's feature card (Android's
/// `ToolCard`), dark on either theme on its own colour: its backdrop
/// across the top, as wide as the card, its one drawing in the top
/// trailing corner. Under that corner why one would want these tools, on
/// two lines (its words say where the line turns; smaller where one would
/// not fit, never a third), and a line under it. Then the group's logos
/// alone, no names, each opening its tool and saying its name to
/// VoiceOver. Nothing else is a target (`OnboardingToolCardLayout`).
final class OnboardingToolCard: UIView {
    /// A group's backdrop and the colour that backdrop is.
    static func look(_ group: OnboardingGate.Plugins.Group) -> (art: String, ground: ColorToken) {
        switch group {
        case .ship: ("onboarding_tools_ship", OnboardingToolsInk.both("#0D1B39"))
        case .apps: ("onboarding_tools_apps", OnboardingToolsInk.both("#052C2A"))
        case .more: ("onboarding_tools_more", OnboardingToolsInk.both("#1C0C35"))
        }
    }

    static let pitchStyle = TextStyle(.semiBold, size: OnboardingToolCardLayout.Metrics.pitchSize, lineHeight: OnboardingToolCardLayout.Metrics.pitchLine, maxScale: 1.2)

    let group: OnboardingGate.Plugins.Group
    private let art = UIImageView()
    private let scrim = CAGradientLayer()
    let pitch = StyledLabel(style: OnboardingToolCard.pitchStyle, color: OnboardingToolsInk.white, lines: 2)
    let note = StyledLabel(style: TextStyle(.regular, size: 14, lineHeight: 19, maxScale: CloudStageLayout.Metrics.bodyMaxScale), color: OnboardingToolsInk.secondary)
    let logos: [UIImageView]
    private let targets: [UIControl]
    var onTap: ((Int) -> Void)?
    /// What the pitch was last fitted for.
    private var fitted: Fit?

    private struct Fit: Equatable {
        var words: String
        var width: CGFloat
        var textSize: UIContentSizeCategory
    }

    init(group: OnboardingGate.Plugins.Group, names: [String]) {
        self.group = group
        logos = names.map { _ in UIImageView() }
        targets = names.map { _ in UIControl() }
        super.init(frame: .zero)
        let look = Self.look(group)
        let ground = UIColor(look.ground)
        accessibilityIdentifier = "onboarding-tools-\(group)"
        backgroundColor = ground
        clipsToBounds = true
        layer.cornerRadius = OnboardingToolCardLayout.Metrics.radius
        layer.cornerCurve = .continuous
        art.image = OnboardingToolsInk.picture(look.art, "jpg")
        art.isUserInteractionEnabled = false
        scrim.colors = [ground.withAlphaComponent(0).cgColor, ground.cgColor]
        addSubview(art)
        layer.addSublayer(scrim)
        pitch.lineBreakMode = .byTruncatingTail
        pitch.accessibilityTraits = .header
        note.string = Strings.CloudOnboarding.toolNote(group)
        addSubview(pitch)
        addSubview(note)
        for (index, name) in names.enumerated() {
            let logo = logos[index]
            logo.contentMode = .scaleAspectFill
            logo.clipsToBounds = true
            logo.layer.cornerCurve = .continuous
            logo.layer.borderWidth = 1
            logo.layer.borderColor = OnboardingToolsInk.edge.cgColor
            let target = targets[index]
            target.isAccessibilityElement = true
            target.accessibilityLabel = name
            target.accessibilityTraits = .button
            target.accessibilityIdentifier = "onboarding-tool-\(group)-\(index)"
            target.addAction(UIAction { [weak self] _ in self?.onTap?(index) }, for: .touchUpInside)
            addSubview(logo)
            addSubview(target)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The pitch at the largest size, of whole points, at which each of
    /// its two lines fits `width`; fitted again only when its words, the
    /// width or the person's text size change.
    private func fit(width: CGFloat) {
        let fit = Fit(words: pitch.string, width: width, textSize: traitCollection.preferredContentSizeCategory)
        guard fit != fitted, width > 0 else { return }
        fitted = fit
        var style = Self.pitchStyle
        style.size = CloudInviteLayout.titleSize(full: style.size, least: OnboardingToolCardLayout.Metrics.pitchMinSize) { size in
            var candidate = style
            candidate.size = size
            pitch.style = candidate
            return pitch.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)).width <= width + 0.5
        }
        pitch.style = style
    }

    private func layout(width: CGFloat) -> OnboardingToolCardLayout {
        let textWidth = OnboardingToolCardLayout.textWidth(width)
        fit(width: textWidth)
        return OnboardingToolCardLayout(width: width, pitch: 2 * pitch.lineHeight, note: note.measurable.height(fitting: textWidth), tiles: logos.count)
    }

    /// Its height at `width` and the person's text size, for the step's column.
    func height(width: CGFloat) -> CGFloat { layout(width: width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        art.setLayoutFrame(layout.art)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        scrim.frame = layout.scrim
        CATransaction.commit()
        pitch.setLayoutFrame(layout.pitch)
        note.setLayoutFrame(layout.note)
        for (index, tile) in layout.tiles.enumerated() {
            logos[index].setLayoutFrame(tile)
            logos[index].layer.cornerRadius = layout.tileRadius
            targets[index].setLayoutFrame(tile)
        }
    }
}
#endif
