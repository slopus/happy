#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

// The Plugin Store's views. Each measures its words and applies the frames
// its layout (PluginStoreLayout.swift) gives it; none decides where
// anything goes.

/// The store's faces: Figtree, at the App Store's sizes.
enum StoreFonts {
    static let rowTitle = Fonts.ui(.semiBold, size: 17)
    static let rowTagline = Fonts.ui(.regular, size: 14)
    static let pill = Fonts.ui(.bold, size: 15)
    static let largePill = Fonts.ui(.bold, size: 16)
    static let shelfTitle = Fonts.ui(.bold, size: 22)
    static let sectionTitle = Fonts.ui(.bold, size: 22)
    static let pageTitle = Fonts.ui(.bold, size: 24)
    static let pageTagline = Fonts.ui(.regular, size: 15)
    static let pageMaker = Fonts.ui(.medium, size: 15)
    static let note = Fonts.ui(.regular, size: 13)
    static let eyebrow = Fonts.ui(.bold, size: 12)
    static let headline = Fonts.ui(.bold, size: 26)
    static let factCaption = Fonts.ui(.semiBold, size: 11)
    static let factValue = Fonts.ui(.bold, size: 20)
    static let factDetail = Fonts.ui(.regular, size: 12)
    static let groupTitle = Fonts.ui(.semiBold, size: 16)
    static let groupDescription = Fonts.ui(.regular, size: 14)
    static let groupCount = Fonts.ui(.regular, size: 13)
    static let chip = Fonts.ui(.medium, size: 13)
    static let body = Fonts.ui(.regular, size: 16)
    static let bodyBold = Fonts.ui(.bold, size: 16)
    static let heading = Fonts.ui(.bold, size: 20)
    static let info = Fonts.ui(.regular, size: 15)
}

extension Measurable {
    /// A label as it would draw at a width, its line count respected.
    @MainActor static func label(_ label: UILabel) -> Measurable {
        Measurable { width in
            let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
    }
}

extension UILabel {
    @MainActor static func store(_ font: UIFont, _ color: ColorToken, lines: Int = 1) -> UILabel {
        let label = UILabel()
        label.font = font
        label.textColor = UIColor(color)
        label.numberOfLines = lines
        label.lineBreakMode = .byTruncatingTail
        return label
    }
}

/// The store's pictures (icons, previews, cards, guide shots): each read
/// once at the size it is drawn, its ThumbHash until then. `arrived`
/// redraws whoever asked.
@MainActor
final class PluginArt {
    private let session: Session
    private let arrived: () -> Void
    private var pictures: [String: UIImage] = [:]
    private var asked: Set<String> = []

    init(session: Session, arrived: @escaping () -> Void) {
        self.session = session
        self.arrived = arrived
    }

    /// The picture if read, else its placeholder, asking for it once.
    func image(_ image: PluginImage?, points: CGFloat, scale: CGFloat) -> UIImage? {
        guard let image else { return nil }
        let pixels = Int(points * max(1, scale))
        let key = "\(pixels):\(image.path)"
        if let picture = pictures[key] { return picture }
        if asked.insert(key).inserted {
            Task { @MainActor [weak self, session] in
                guard let picture = await session.images.picture(image.path, thumbhash: image.thumbhash, pixels: pixels) else { return }
                self?.pictures[key] = picture
                self?.arrived()
            }
        }
        return ThumbHashImages.image(image.thumbhash)
    }

    /// A video's bytes, for playing.
    func bytes(_ asset: PluginAsset) async -> Data? {
        await session.images.bytes(asset.image.path, thumbhash: asset.thumbhash)
    }
}

/// A plugin's icon: its own picture in a squircle (continuous corners), no
/// outline; the plugin glyph on a quiet fill until it has one.
final class PluginIconView: UIView {
    private let picture = UIImageView()
    private let glyph = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.storeIconEmpty)
        layer.cornerCurve = .continuous
        clipsToBounds = true
        picture.contentMode = .scaleAspectFill
        glyph.contentMode = .center
        glyph.tintColor = UIColor(Palette.settingsSecondary)
        addSubview(glyph)
        addSubview(picture)
        isAccessibilityElement = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `radius`: the layout's, for the icon's size.
    func show(_ image: UIImage?, radius: CGFloat) {
        layer.cornerRadius = radius
        ImageFade.show(image, in: picture, fade: picture.image != nil)
        backgroundColor = image == nil ? UIColor(Palette.storeIconEmpty) : .clear
        glyph.isHidden = image != nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        picture.frame = bounds
        // Its size is known only once it is laid out.
        if glyph.image == nil || glyph.bounds.width != bounds.width {
            glyph.image = Glyphs.image("plugin", size: max(12, (bounds.width * 0.45).rounded()))
        }
        glyph.frame = bounds
    }
}

/// Install, Open, Configure, or a spinner: one pill, sized by
/// `PluginPillLayout`. `large` is the page's main button, filled black.
final class PluginPillButton: UIControl {
    enum Style { case row, page, onPicture }

    private let label = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let style: Style
    private(set) var action: PluginStoreAction = .install
    var tapped: (() -> Void)?

    init(style: Style) {
        self.style = style
        super.init(frame: .zero)
        label.font = style == .page ? StoreFonts.largePill : StoreFonts.pill
        label.textAlignment = .center
        layer.cornerCurve = .continuous
        addSubview(label)
        addSubview(spinner)
        addAction(UIAction { [weak self] _ in
            guard let self, action != .working else { return }
            Haptics.play(.pick)
            tapped?()
        }, for: .touchUpInside)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `title` overrides the action's word (the page's disabled button).
    func show(_ action: PluginStoreAction, title: String? = nil, enabled: Bool = true) {
        self.action = action
        label.text = title ?? Strings.Plugins.pill(action)
        label.isHidden = action == .working
        action == .working ? spinner.startAnimating() : spinner.stopAnimating()
        isEnabled = enabled
        alpha = enabled ? 1 : 0.45
        let (fill, ink): (ColorToken, ColorToken) = switch (style, action) {
        case (.onPicture, _): (ColorToken(light: .white, dark: .white), ColorToken(light: .black, dark: .black))
        case (.page, .configure): (Palette.storeSetupPill, Palette.storeSetupInk)
        case (.page, .open), (.page, .view): (Palette.storePill, Palette.storePillInk)
        case (.page, _): (Palette.storePrimary, Palette.storePrimaryInk)
        case (.row, .configure): (Palette.storeSetupPill, Palette.storeSetupInk)
        case (.row, _): (Palette.storePill, Palette.storePillInk)
        }
        backgroundColor = UIColor(fill)
        label.textColor = UIColor(ink)
        spinner.color = UIColor(ink)
        accessibilityLabel = action == .working ? Strings.Plugins.note(Plugin(id: "", name: ""), action: .working) : label.text
        setNeedsLayout()
    }

    private var pill: PluginPillLayout {
        let text = label.text ?? ""
        let size = (text as NSString).size(withAttributes: [.font: label.font as Any])
        return PluginPillLayout(label: CGSize(width: ceil(size.width), height: ceil(label.font.lineHeight)), large: style == .page)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { pill.size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let pill = pill
        layer.cornerRadius = bounds.height / 2
        label.frame = pill.label
        spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }

    override var isHighlighted: Bool {
        didSet { UIView.animate(withDuration: 0.15) { self.alpha = self.isHighlighted ? 0.6 : (self.isEnabled ? 1 : 0.45) } }
    }
}

/// One plugin in a shelf: icon, name, tagline, pill. A tap on the row
/// opens the plugin; on the pill, does what it says.
final class PluginRowView: UIView {
    let icon = PluginIconView()
    let title = UILabel.store(StoreFonts.rowTitle, Palette.text)
    let tagline = UILabel.store(StoreFonts.rowTagline, Palette.settingsSecondary, lines: 2)
    let pill = PluginPillButton(style: .row)
    private let separator = UIView()
    private(set) var pluginId = ""
    var opened: (() -> Void)?
    private var showsSeparator = true

    override init(frame: CGRect) {
        super.init(frame: frame)
        separator.backgroundColor = UIColor(Palette.storeHairline)
        for view in [icon, title, tagline, pill, separator] as [UIView] { addSubview(view) }
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap)))
        isAccessibilityElement = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `count`: how many times it is installed, said before its tagline.
    func show(_ plugin: Plugin, action: PluginStoreAction, count: Int = 0, picture: UIImage?, separator: Bool) {
        let words = [count > 0 && plugin.kind == .integration ? Strings.Plugins.installedCount(count) : "", plugin.tagline].filter { !$0.isEmpty }.joined(separator: " · ")
        pill.show(action)
        pill.accessibilityIdentifier = "plugin-pill:\(plugin.id)"
        show(plugin.id, name: plugin.name, words: words, pill: true, picture: picture, separator: separator)
    }

    /// One made on the server: nothing to install, so no pill.
    func show(_ plugin: CustomPlugin, picture: UIImage?, separator: Bool) {
        show("custom:\(plugin.id)", name: plugin.name, words: plugin.description, pill: false, picture: picture, separator: separator)
    }

    private func show(_ id: String, name: String, words: String, pill shows: Bool, picture: UIImage?, separator: Bool) {
        pluginId = id
        title.text = name
        tagline.text = words
        tagline.isHidden = words.isEmpty
        pill.isHidden = !shows
        icon.show(picture, radius: PluginRowLayout.Metrics.iconRadius)
        showsSeparator = separator
        accessibilityIdentifier = "plugin-row:\(id)"
        title.accessibilityTraits = .button
        title.isAccessibilityElement = true
        title.accessibilityLabel = [name, words].filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginRowLayout {
        PluginRowLayout(width: width, title: .label(title), tagline: tagline.isHidden ? nil : .label(tagline), pill: pill.isHidden ? nil : pill.sizeThatFits(.zero),
                        separator: showsSeparator, hairline: 1 / max(1, traitCollection.displayScale))
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        icon.frame = layout.icon
        title.frame = layout.title
        tagline.frame = layout.tagline ?? .zero
        pill.frame = layout.pill ?? .zero
        separator.isHidden = layout.separator == nil
        separator.frame = layout.separator ?? .zero
    }

    @objc private func tap() { opened?() }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        backgroundColor = UIColor(Palette.rowPressed)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        UIView.animate(withDuration: 0.2) { self.backgroundColor = nil }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        backgroundColor = nil
    }
}

/// A featured plugin's card: its picture filling the card, the words over
/// it, and its row along the foot.
final class PluginFeaturedCardView: UIView {
    private let picture = UIImageView()
    private let shade = CAGradientLayer()
    private let eyebrow = UILabel.store(StoreFonts.eyebrow, ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.8), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.8)))
    private let headline = UILabel.store(StoreFonts.headline, ColorToken(light: .white, dark: .white), lines: 3)
    private let bar = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark))
    private let icon = PluginIconView()
    private let title = UILabel.store(StoreFonts.rowTitle, ColorToken(light: .white, dark: .white))
    private let tagline = UILabel.store(StoreFonts.rowTagline, ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.8), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.8)))
    let pill = PluginPillButton(style: .onPicture)
    var opened: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.storeIconEmpty)
        layer.cornerRadius = PluginFeaturedCardLayout.Metrics.radius
        layer.cornerCurve = .continuous
        clipsToBounds = true
        picture.contentMode = .scaleAspectFill
        picture.clipsToBounds = true
        shade.colors = [UIColor(white: 0, alpha: 0.45).cgColor, UIColor(white: 0, alpha: 0).cgColor]
        shade.locations = [0, 0.6]
        addSubview(picture)
        layer.addSublayer(shade)
        for view in [eyebrow, headline, bar, icon, title, tagline, pill] as [UIView] { addSubview(view) }
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap)))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ plugin: Plugin, feature: PluginFeature, action: PluginStoreAction, picture: UIImage?, icon image: UIImage?) {
        eyebrow.text = feature.eyebrow.uppercased()
        headline.text = feature.headline
        title.text = plugin.name
        tagline.text = plugin.tagline
        pill.show(action)
        ImageFade.show(picture, in: self.picture, fade: self.picture.image != nil)
        icon.show(image, radius: PluginFeaturedCardLayout.Metrics.barIconRadius)
        accessibilityIdentifier = "plugin-featured:\(plugin.id)"
        pill.accessibilityIdentifier = "plugin-featured-pill:\(plugin.id)"
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = PluginFeaturedCardLayout(width: bounds.width, eyebrow: .label(eyebrow), headline: .label(headline), title: .label(title),
                                              tagline: .label(tagline), pill: pill.sizeThatFits(.zero))
        picture.frame = layout.picture
        shade.frame = layout.picture
        eyebrow.frame = layout.eyebrow
        headline.frame = layout.headline
        bar.frame = layout.bar
        icon.frame = layout.icon
        title.frame = layout.title
        tagline.frame = layout.tagline
        pill.frame = layout.pill
    }

    @objc private func tap() { opened?() }
}

/// "One step left": an amber card with a glyph and a line.
final class PluginBannerView: UIView {
    private let card = UIView()
    private let glyph = UIImageView(image: Glyphs.image("alert-circle-outline", size: 20))
    private let text = UILabel.store(StoreFonts.note, Palette.text, lines: 0)

    override init(frame: CGRect) {
        super.init(frame: frame)
        card.backgroundColor = UIColor(Palette.storeBanner)
        card.layer.cornerRadius = PluginBannerLayout.Metrics.radius
        card.layer.cornerCurve = .continuous
        glyph.tintColor = UIColor(Palette.storeSetupInk)
        glyph.contentMode = .center
        text.font = Fonts.ui(.regular, size: 15)
        addSubview(card)
        card.addSubview(glyph)
        card.addSubview(text)
        accessibilityIdentifier = "plugin-banner"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(lead: String, rest: String) {
        let words = NSMutableAttributedString(string: lead + " ", attributes: [.font: Fonts.ui(.bold, size: 15)])
        words.append(NSAttributedString(string: rest, attributes: [.font: Fonts.ui(.regular, size: 15)]))
        text.attributedText = words
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginBannerLayout { PluginBannerLayout(width: width, text: .label(text)) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        card.frame = layout.card
        glyph.frame = layout.glyph
        text.frame = layout.text
    }
}

/// The facts strip: cells that scroll sideways between two hairlines.
final class PluginFactsView: UIView {
    private let scroll = UIScrollView()
    private let top = UIView()
    private let bottom = UIView()
    private var cells: [(caption: UILabel, value: UILabel, detail: UILabel)] = []
    private var dividers: [UIView] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        scroll.showsHorizontalScrollIndicator = false
        scroll.alwaysBounceHorizontal = true
        addSubview(scroll)
        for line in [top, bottom] {
            line.backgroundColor = UIColor(Palette.storeHairline)
            addSubview(line)
        }
        accessibilityIdentifier = "plugin-facts"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ facts: [PluginFact]) {
        while cells.count < facts.count {
            let cell = (UILabel.store(StoreFonts.factCaption, Palette.settingsSecondary), UILabel.store(StoreFonts.factValue, Palette.text),
                        UILabel.store(StoreFonts.factDetail, Palette.settingsSecondary))
            for label in [cell.0, cell.1, cell.2] { label.textAlignment = .center; scroll.addSubview(label) }
            // A value like "Needs setup" shrinks to its cell rather than truncating.
            cell.1.adjustsFontSizeToFitWidth = true
            cell.1.minimumScaleFactor = 0.7
            cells.append(cell)
        }
        while cells.count > facts.count {
            let cell = cells.removeLast()
            for label in [cell.caption, cell.value, cell.detail] { label.removeFromSuperview() }
        }
        for (cell, fact) in zip(cells, facts) {
            cell.caption.text = fact.caption
            cell.value.text = fact.value
            cell.value.textColor = UIColor(fact.tone == .warning ? Palette.storeSetupInk : fact.tone == .success ? Palette.storeSuccess : Palette.text)
            cell.detail.text = fact.detail.isEmpty ? " " : fact.detail
            cell.caption.isAccessibilityElement = false
            cell.detail.isAccessibilityElement = false
            cell.value.accessibilityLabel = [fact.caption.capitalized, fact.value, fact.detail].filter { !$0.isEmpty }.joined(separator: ", ")
        }
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginFactsLayout {
        PluginFactsLayout(width: width, cells: cells.map { .init(caption: .label($0.caption), value: .label($0.value), detail: .label($0.detail)) },
                          hairline: 1 / max(1, traitCollection.displayScale))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: layout.contentWidth, height: layout.height)
        top.frame = layout.top
        bottom.frame = layout.bottom
        for (cell, laid) in zip(cells, layout.cells) {
            cell.caption.frame = laid.caption
            cell.value.frame = laid.value
            cell.detail.frame = laid.detail
        }
        while dividers.count < layout.dividers.count {
            let line = UIView()
            line.backgroundColor = UIColor(Palette.storeHairline)
            scroll.addSubview(line)
            dividers.append(line)
        }
        for (index, line) in dividers.enumerated() {
            line.isHidden = index >= layout.dividers.count
            if index < layout.dividers.count { line.frame = layout.dividers[index] }
        }
    }
}

/// The phone previews: one row that scrolls sideways.
final class PluginPreviewStripView: UIView {
    private let scroll = UIScrollView()
    private var pictures: [UIImageView] = []
    private var aspects: [Double] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        scroll.showsHorizontalScrollIndicator = false
        scroll.decelerationRate = .fast
        addSubview(scroll)
        accessibilityIdentifier = "plugin-previews"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ previews: [PluginPreview], images: [UIImage?]) {
        aspects = previews.map(\.image.aspect)
        while pictures.count < previews.count {
            let view = UIImageView()
            view.contentMode = .scaleAspectFill
            view.clipsToBounds = true
            view.layer.cornerRadius = PluginPreviewStripLayout.Metrics.radius
            view.layer.cornerCurve = .continuous
            view.backgroundColor = UIColor(Palette.storeIconEmpty)
            view.isAccessibilityElement = true
            view.accessibilityTraits = .image
            scroll.addSubview(view)
            pictures.append(view)
        }
        while pictures.count > previews.count { pictures.removeLast().removeFromSuperview() }
        for (index, (view, preview)) in zip(pictures, previews).enumerated() {
            ImageFade.show(images[index], in: view, fade: view.image != nil)
            view.accessibilityLabel = preview.caption ?? Strings.Plugins.preview
        }
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginPreviewStripLayout { PluginPreviewStripLayout(width: width, aspects: aspects) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: layout.contentWidth, height: layout.height)
        for (view, frame) in zip(pictures, layout.previews) { view.frame = frame }
    }
}

/// "What agents can do": a card of groups; a tap opens a group to its
/// tools, by their human labels.
final class PluginToolGroupsView: UIView {
    private final class GroupView: UIView {
        let tile = UIView()
        let glyph = UIImageView()
        let title = UILabel.store(StoreFonts.groupTitle, Palette.text, lines: 2)
        let count = UILabel.store(StoreFonts.groupCount, Palette.settingsSecondary)
        let chevron = UIImageView()
        let detail = UILabel.store(StoreFonts.groupDescription, Palette.settingsSecondary, lines: 0)
        let separator = UIView()
        var chips: [(UIView, UILabel)] = []
        var open = false
        var hasSeparator = false
        var toggled: (() -> Void)?

        override init(frame: CGRect) {
            super.init(frame: frame)
            tile.backgroundColor = UIColor(Palette.storeTile)
            tile.layer.cornerRadius = PluginToolGroupLayout.Metrics.tileRadius
            tile.layer.cornerCurve = .continuous
            glyph.tintColor = UIColor(Palette.storePillInk)
            glyph.contentMode = .center
            chevron.tintColor = UIColor(Palette.settingsSecondary)
            chevron.contentMode = .center
            separator.backgroundColor = UIColor(Palette.storeHairline)
            tile.addSubview(glyph)
            for view in [tile, title, count, chevron, detail, separator] as [UIView] { addSubview(view) }
            addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap)))
            isAccessibilityElement = true
            accessibilityTraits = .button
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        func show(_ group: PluginToolGroup, open: Bool, separator: Bool) {
            self.open = open
            hasSeparator = separator
            glyph.image = PluginToolGroupsView.glyph(group.icon)
            title.text = group.title
            count.text = Strings.Plugins.actions(group.tools.count)
            chevron.image = Glyphs.image(open ? "chevron-down" : "chevron-right", size: 12)
            detail.text = group.description
            detail.isHidden = group.description.isEmpty
            while chips.count < group.tools.count {
                let chip = UIView()
                chip.backgroundColor = UIColor(Palette.storePill)
                chip.layer.cornerCurve = .continuous
                let label = UILabel.store(StoreFonts.chip, Palette.text)
                chip.addSubview(label)
                addSubview(chip)
                chips.append((chip, label))
            }
            while chips.count > group.tools.count { chips.removeLast().0.removeFromSuperview() }
            for ((chip, label), tool) in zip(chips, group.tools) {
                label.text = tool.title
                chip.isHidden = !open
            }
            accessibilityIdentifier = "plugin-group:\(group.id)"
            accessibilityLabel = [group.title, Strings.Plugins.actions(group.tools.count), group.description].filter { !$0.isEmpty }.joined(separator: ", ")
            accessibilityValue = open ? group.tools.map(\.title).joined(separator: ", ") : nil
            setNeedsLayout()
        }

        func layout(width: CGFloat) -> PluginToolGroupLayout {
            let counted = count.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
            let chipSizes = open ? chips.map { $0.1.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)) } : nil
            return PluginToolGroupLayout(width: width, title: .label(title), count: CGSize(width: ceil(counted.width), height: ceil(counted.height)),
                                         description: detail.isHidden ? nil : .label(detail), chips: chipSizes, separator: hasSeparator,
                                         hairline: 1 / max(1, traitCollection.displayScale))
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            let layout = layout(width: bounds.width)
            tile.frame = layout.tile
            glyph.frame = tile.bounds
            title.frame = layout.title
            count.frame = layout.count
            chevron.frame = layout.chevron
            detail.frame = layout.description ?? .zero
            separator.isHidden = layout.separator == nil
            separator.frame = layout.separator ?? .zero
            if let flow = layout.chips, let origin = layout.chipsOrigin {
                for (index, (chip, label)) in chips.enumerated() where index < flow.chips.count {
                    chip.frame = flow.chips[index].offsetBy(dx: origin.x, dy: origin.y)
                    chip.layer.cornerRadius = chip.frame.height / 2
                    label.frame = flow.labels[index]
                }
            }
        }

        @objc private func tap() { toggled?() }
    }

    private let card = UIView()
    private var groups: [GroupView] = []
    private(set) var opened: Set<String> = []
    private var shown: [PluginToolGroup] = []
    /// The page lays out again when a group opens or closes.
    var resized: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        card.backgroundColor = UIColor(Palette.storeCard)
        card.layer.cornerRadius = 16
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        addSubview(card)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// A group's glyph: its Ionicons name when this app has the glyph,
    /// else the plugin glyph.
    static func glyph(_ name: String?) -> UIImage {
        if let name, IconCatalog.glyph(for: .ionicons(name)) != nil { return UIImage.icon(.ionicons(name), size: 18) }
        return Glyphs.image("plugin", size: 18)
    }

    func show(_ groups: [PluginToolGroup]) {
        shown = groups
        while self.groups.count < groups.count {
            let view = GroupView()
            card.addSubview(view)
            self.groups.append(view)
        }
        while self.groups.count > groups.count { self.groups.removeLast().removeFromSuperview() }
        for (index, (view, group)) in zip(self.groups, groups).enumerated() {
            view.show(group, open: opened.contains(group.id), separator: index < groups.count - 1)
            view.toggled = { [weak self] in self?.toggle(group.id) }
        }
        setNeedsLayout()
    }

    func toggle(_ id: String) {
        if opened.remove(id) == nil { opened.insert(id) }
        show(shown)
        resized?()
    }

    func layout(width: CGFloat) -> PluginToolGroupsLayout {
        let inner = PluginToolGroupsLayout.rowWidth(width)
        return PluginToolGroupsLayout(width: width, rows: groups.map { $0.layout(width: inner).size.height })
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        card.frame = layout.card
        for (view, frame) in zip(groups, layout.rows) { view.frame = frame }
    }
}

/// "Information": label left, value right.
final class PluginInfoView: UIView {
    private var rows: [(UILabel, UILabel)] = []
    private var separators: [UIView] = []

    func show(_ items: [(String, String)]) {
        while rows.count < items.count {
            let row = (UILabel.store(StoreFonts.info, Palette.settingsSecondary), UILabel.store(StoreFonts.info, Palette.text, lines: 2))
            row.1.textAlignment = .right
            addSubview(row.0)
            addSubview(row.1)
            rows.append(row)
        }
        while rows.count > items.count { let row = rows.removeLast(); row.0.removeFromSuperview(); row.1.removeFromSuperview() }
        for (row, item) in zip(rows, items) { row.0.text = item.0; row.1.text = item.1 }
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginInfoLayout {
        PluginInfoLayout(width: width, rows: rows.map { (label: Measurable.label($0.0), value: Measurable.label($0.1)) }, hairline: 1 / max(1, traitCollection.displayScale))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        for (index, row) in rows.enumerated() where index < layout.labels.count {
            row.0.frame = layout.labels[index]
            row.1.frame = layout.values[index]
        }
        while separators.count < layout.separators.count {
            let line = UIView()
            line.backgroundColor = UIColor(Palette.storeHairline)
            addSubview(line)
            separators.append(line)
        }
        for (index, line) in separators.enumerated() {
            line.isHidden = index >= layout.separators.count
            if index < layout.separators.count { line.frame = layout.separators[index] }
        }
    }
}

/// Every installation of a plugin (`PluginInstallationsLayout`), grouped by
/// whose it is: what it is, who connected it, to where, and where it stands. A tap on one the
/// person may set up opens its setup.
final class PluginInstallationsView: UIView {
    enum Tone { case ready, waiting, quiet }

    struct Item {
        var id: String
        var picture: UIImage?
        var name: String
        var detail: String
        var status: String
        var tone: Tone
        var opened: (() -> Void)?
    }

    struct Group {
        var heading: String
        /// Whose it is, for a person's.
        var face: Row.Mark?
        var items: [Item]
    }

    private final class RowView: UIControl {
        let icon = PluginIconView()
        let name = UILabel.store(StoreFonts.groupTitle, Palette.text)
        let detail = UILabel.store(StoreFonts.groupDescription, Palette.settingsSecondary, lines: 3)
        let dot = UIView()
        let status = UILabel.store(StoreFonts.groupCount, Palette.settingsSecondary, lines: 2)
        let chevron = UIImageView(image: Glyphs.image("chevron-forward", size: 14))
        let separator = UIView()
        var opened: (() -> Void)?

        override init(frame: CGRect) {
            super.init(frame: frame)
            dot.layer.cornerRadius = PluginInstallationsLayout.Metrics.dot / 2
            status.textAlignment = .right
            chevron.tintColor = UIColor(Palette.settingsSecondary)
            chevron.contentMode = .center
            separator.backgroundColor = UIColor(Palette.storeHairline)
            for view in [icon, name, detail, dot, status, chevron, separator] as [UIView] {
                view.isUserInteractionEnabled = false
                addSubview(view)
            }
            isAccessibilityElement = true
            addAction(UIAction { [weak self] _ in self?.opened?() }, for: .touchUpInside)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool {
            didSet { backgroundColor = isHighlighted ? UIColor(Palette.rowPressed) : nil }
        }

        func show(_ item: Item) {
            icon.show(item.picture, radius: PluginInstallationsLayout.Metrics.markRadius)
            name.text = item.name
            detail.text = item.detail
            detail.isHidden = item.detail.isEmpty
            status.text = item.status
            dot.backgroundColor = UIColor(item.tone == .ready ? Palette.storeSuccess : item.tone == .waiting ? Palette.storeSetupInk : Palette.settingsSecondary)
            opened = item.opened
            isEnabled = item.opened != nil
            chevron.isHidden = item.opened == nil
            accessibilityIdentifier = "plugin-installation:\(item.id)"
            accessibilityLabel = [item.name, item.detail, item.status].filter { !$0.isEmpty }.joined(separator: ", ")
            accessibilityTraits = item.opened == nil ? .staticText : .button
        }
    }

    private var headings: [UILabel] = []
    private var faces: [DetailMarkView] = []
    private var rows: [[RowView]] = []
    /// What it shows, for the tests: each group's heading with its rows' names and details.
    private(set) var shown: [(heading: String, names: [String], details: [String])] = []

    func show(_ groups: [Group], images: Images) {
        shown = groups.map { ($0.heading, $0.items.map(\.name), $0.items.map(\.detail)) }
        if rows.map(\.count) != groups.map(\.items.count) {
            for view in headings as [UIView] + faces + rows.flatMap({ $0 }) { view.removeFromSuperview() }
            headings = groups.map { _ in
                let label = UILabel.store(StoreFonts.groupCount, Palette.settingsSecondary)
                label.accessibilityTraits = .header
                addSubview(label)
                return label
            }
            faces = groups.map { _ in
                let face = DetailMarkView()
                face.round = true
                face.isUserInteractionEnabled = false
                addSubview(face)
                return face
            }
            rows = groups.map { group in
                group.items.map { _ in
                    let row = RowView()
                    addSubview(row)
                    return row
                }
            }
        }
        for (index, group) in groups.enumerated() {
            headings[index].text = group.heading
            faces[index].images = images
            faces[index].isHidden = group.face == nil
            faces[index].mark = group.face ?? .none
            for (row, item) in zip(rows[index], group.items) { row.show(item) }
        }
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginInstallationsLayout {
        PluginInstallationsLayout(width: width, groups: zip(zip(headings, faces), rows).map { head, rows in
            .init(heading: .label(head.0), hasFace: !head.1.isHidden, rows: rows.map { .init(name: .label($0.name), detail: $0.detail.isHidden ? nil : .label($0.detail), status: .label($0.status)) })
        }, hairline: 1 / max(1, traitCollection.displayScale))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        for (index, group) in layout.groups.enumerated() {
            headings[index].frame = group.heading
            faces[index].frame = group.face ?? .zero
            for (row, laid) in zip(rows[index], group.rows) {
                row.frame = laid.frame
                row.icon.frame = laid.mark
                row.name.frame = laid.name
                row.detail.frame = laid.detail ?? .zero
                row.dot.frame = laid.dot
                row.status.frame = laid.status
                row.chevron.frame = laid.chevron
                row.separator.isHidden = laid.separator == nil
                row.separator.frame = laid.separator ?? .zero
            }
        }
    }
}

/// Plugin Markdown as people read it: headings bold and larger, then
/// inline bold, italics, code and links; lists and paragraphs as written.
enum PluginMarkdown {
    static func attributed(_ markdown: String, color: UIColor = UIColor(Palette.text)) -> NSAttributedString {
        let out = NSMutableAttributedString()
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 3
        paragraph.paragraphSpacing = 6
        let lines = markdown.split(separator: "\n", omittingEmptySubsequences: false)
        for (index, line) in lines.enumerated() {
            var text = String(line)
            var font = StoreFonts.body
            if let hashes = text.firstIndex(where: { $0 != "#" }), hashes != text.startIndex, text[hashes] == " " {
                font = StoreFonts.heading
                text = String(text[text.index(after: hashes)...])
            }
            out.append(inline(text, font: font, color: color, paragraph: paragraph))
            if index < lines.count - 1 { out.append(NSAttributedString(string: "\n", attributes: [.font: font, .paragraphStyle: paragraph])) }
        }
        return out
    }

    private static func inline(_ text: String, font: UIFont, color: UIColor, paragraph: NSParagraphStyle) -> NSAttributedString {
        let base: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
        guard let parsed = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else {
            return NSAttributedString(string: text, attributes: base)
        }
        let out = NSMutableAttributedString()
        for run in parsed.runs {
            var attributes = base
            let intent = run.inlinePresentationIntent ?? []
            let bold = intent.contains(.stronglyEmphasized) || font == StoreFonts.heading
            if intent.contains(.code) {
                attributes[.font] = Fonts.mono(bold: false, size: font.pointSize - 1)
                attributes[.backgroundColor] = UIColor(Palette.storePill)
            } else if bold {
                attributes[.font] = font == StoreFonts.heading ? font : StoreFonts.bodyBold.withSize(font.pointSize)
            }
            if intent.contains(.emphasized), let descriptor = (attributes[.font] as? UIFont)?.fontDescriptor.withSymbolicTraits(.traitItalic) {
                attributes[.font] = UIFont(descriptor: descriptor, size: font.pointSize)
            }
            if let link = run.link {
                attributes[.link] = link
                attributes[.foregroundColor] = UIColor(Palette.textLink)
            }
            out.append(NSAttributedString(string: String(parsed[run.range].characters), attributes: attributes))
        }
        return out
    }
}
#endif
