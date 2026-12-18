#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The note over the picture, on glass: who else drives the page, with
/// Take Control; a refusal, with OK; or that the stream is being reopened.
@MainActor
final class PersonalBrowserBannerView: UIView {
    struct Content: Equatable {
        var text: String
        var button: String?
    }

    private let glass = GlassCapsuleView()
    private let label = StyledLabel(style: TextStyles.personalBrowserBanner, color: Palette.text)
    let button = UIButton(configuration: .plain())
    var tapped: (() -> Void)?
    private(set) var content: Content?

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "personal-browser-banner"
        label.numberOfLines = 2
        label.accessibilityIdentifier = "personal-browser-banner-text"
        button.accessibilityIdentifier = "personal-browser-banner-button"
        button.addAction(UIAction { [weak self] _ in self?.tapped?() }, for: .primaryActionTriggered)
        addSubview(glass)
        glass.contentView.addSubview(label)
        glass.contentView.addSubview(button)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ content: Content?) {
        guard content != self.content else { return }
        self.content = content
        isHidden = content == nil
        label.string = content?.text ?? ""
        button.isHidden = content?.button == nil
        var configuration = UIButton.Configuration.plain()
        configuration.title = content?.button
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = LegacyFonts.font(.semiBold, size: 15)
            return attributes
        }
        button.configuration = configuration
        setNeedsLayout()
    }

    private func layout(maxWidth: CGFloat) -> PersonalBrowserBannerLayout {
        PersonalBrowserBannerLayout(maxWidth: maxWidth, text: label.measurable, button: button.isHidden ? nil : button.sizeThatFits(CGSize(width: maxWidth, height: 44)))
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        content == nil ? .zero : layout(maxWidth: size.width).size
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(maxWidth: bounds.width)
        glass.setLayoutFrame(bounds)
        label.setLayoutFrame(layout.text)
        button.setLayoutFrame(layout.button)
    }
}

/// What the screen shows in place of the page: a glyph, what is going on,
/// a sentence on it, and the one thing to do, laid out as the in-app
/// browser's error page is (`BrowserFailureLayout`).
@MainActor
final class PersonalBrowserStateView: UIView {
    private let icon = UIImageView()
    private let title = StyledLabel(style: TextStyles.browserFailureTitle, color: Palette.text, alignment: .center)
    private let message = StyledLabel(style: TextStyles.browserFailureMessage, color: Palette.textSecondary, alignment: .center)
    let button = UIButton(configuration: .glass())
    var tapped: (() -> Void)?
    private(set) var page: Strings.PersonalBrowser.Page?

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "personal-browser-state"
        backgroundColor = UIColor(Palette.groupedGround)
        icon.tintColor = UIColor(Palette.browserFailureIcon)
        icon.contentMode = .center
        icon.isAccessibilityElement = false
        title.accessibilityIdentifier = "personal-browser-state-title"
        title.accessibilityTraits = .header
        message.accessibilityIdentifier = "personal-browser-state-message"
        button.accessibilityIdentifier = "personal-browser-state-button"
        button.addAction(UIAction { [weak self] _ in self?.tapped?() }, for: .primaryActionTriggered)
        for view in [icon, title, message, button] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    var shownTitle: String { title.string }

    func show(_ page: Strings.PersonalBrowser.Page?) {
        guard page != self.page else { return }
        self.page = page
        isHidden = page == nil
        guard let page else { return }
        icon.image = .icon(.ionicons(page.glyph), size: BrowserMetrics.failureIcon)
        title.string = page.title
        message.string = page.message
        button.isHidden = page.button == nil
        var configuration = UIButton.Configuration.glass()
        configuration.title = page.button
        configuration.buttonSize = .large
        configuration.cornerStyle = .capsule
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 24, bottom: 12, trailing: 24)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = LegacyFonts.font(.semiBold, size: 17)
            return attributes
        }
        button.configuration = configuration
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = BrowserFailureLayout(
            size: bounds.size,
            insets: LayoutInsets(),
            title: title.measurable,
            message: message.measurable,
            button: button.isHidden ? .zero : button.sizeThatFits(bounds.size)
        )
        icon.setLayoutFrame(layout.icon)
        title.setLayoutFrame(layout.title)
        message.setLayoutFrame(layout.message)
        button.setLayoutFrame(layout.button)
    }
}
#endif
