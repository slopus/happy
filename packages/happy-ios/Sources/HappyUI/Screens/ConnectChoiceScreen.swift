#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What every add starts with on a phone (the account menu's Connect,
/// Settings' Connect): desktop's chooser, in its words. Happy Cloud, filled,
/// goes on to its sign-in or the account's servers (`CloudScreens.first`),
/// pushed here; Local Happy, outlined under it, to "Open Happy on your
/// computer" and its scanner (`InstallDesktopViewController`). The first
/// screen asks the same with its own Start and Use Happy Cloud, so it never
/// shows this.
///
/// It is the flow's start, not one of its steps: a step done for good
/// (`CloudScreens.replace`) takes the place of the steps over it and
/// leaves it, and its Close.
final class ConnectChoiceViewController: CloudStageViewController {
    let cloud = ConnectChoiceButton(title: Strings.CloudConnect.cloudTitle, tag: Strings.CloudConnect.cloudTag,
                                    subtitle: Strings.CloudConnect.cloudSubtitle, filled: true)
    let local = ConnectChoiceButton(title: Strings.CloudConnect.localTitle, tag: nil, subtitle: Strings.CloudConnect.localSubtitle, filled: false)

    init(context: AppContext) {
        super.init(context: context, scene: .sparkles, title: Strings.CloudConnect.choiceTitle, body: Strings.CloudConnect.choiceBody, primary: "")
        // Its two ways are its content.
        keepsActionRoom = false
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "connect-choice"
        primary.isHidden = true
        cloud.accessibilityIdentifier = "connect-cloud"
        cloud.accessibilityHint = Strings.CloudConnect.cloudAction
        local.accessibilityIdentifier = "connect-local"
        local.accessibilityHint = Strings.CloudConnect.localAction
        cloud.onTap = { [weak self] in self?.chooseCloud() }
        local.onTap = { [weak self] in self?.chooseLocal() }
        content.addSubview(cloud)
        content.addSubview(local)
    }

    func chooseCloud() {
        navigationController?.pushViewController(CloudScreens.first(context: context), animated: true)
    }

    func chooseLocal() {
        navigationController?.pushViewController(InstallDesktopViewController(context: context), animated: true)
    }

    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        [.init(height: cloud.height(width: width)), .init(height: local.height(width: width), gap: ConnectChoiceLayout.Metrics.gap)]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        cloud.setLayoutFrame(frames[0])
        local.setLayoutFrame(frames[1])
    }
}

/// One of the choice's ways, desktop's chooser card as a large button
/// (`ConnectChoiceLayout`): filled as a RoundButton is, or outlined as the
/// welcome's sign-in pills are on the gradient.
final class ConnectChoiceButton: UIControl {
    let filled: Bool
    let titleLabel: StyledLabel
    let subtitleLabel: StyledLabel
    /// Happy Cloud's Beta.
    let badge: CloudBadgeView?
    var onTap: (() -> Void)?

    init(title: String, tag: String?, subtitle: String, filled: Bool) {
        self.filled = filled
        titleLabel = StyledLabel(style: TextStyles.connectChoiceTitle, color: filled ? Palette.roundButtonText : Palette.startText, lines: 1)
        subtitleLabel = StyledLabel(style: TextStyles.connectChoiceSubtitle, color: filled ? Palette.connectChoiceFilledSubtitle : Palette.startTextSecondary)
        badge = tag.map { filled ? CloudBadgeView($0, fill: Palette.connectChoiceTag, ink: Palette.roundButtonText) : CloudBadgeView($0) }
        super.init(frame: .zero)
        titleLabel.string = title
        subtitleLabel.string = subtitle
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = [title, tag, subtitle].compactMap { $0 }.joined(separator: ", ")
        layer.cornerRadius = ConnectChoiceLayout.Metrics.cornerRadius
        layer.cornerCurve = .continuous
        layer.borderWidth = filled ? 0 : 1
        for view in [titleLabel, subtitleLabel, badge].compactMap({ $0 }) as [UIView] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        applyColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyColors() }
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    @objc private func tapped() { onTap?() }

    override var isHighlighted: Bool {
        didSet {
            applyColors()
            transform = isHighlighted ? CGAffineTransform(scaleX: 0.99, y: 0.99) : .identity
        }
    }

    private func applyColors() {
        if filled {
            backgroundColor = UIColor(isHighlighted ? Palette.roundButtonFillPressed : Palette.roundButtonFill)
        } else {
            backgroundColor = UIColor(isHighlighted ? Palette.cloudPillPressed : Palette.cloudPill)
            layer.borderColor = UIColor(isHighlighted ? Palette.cloudPillLinePressed : Palette.cloudPillLine).resolvedColor(with: traitCollection).cgColor
        }
    }

    private func layout(width: CGFloat) -> ConnectChoiceLayout {
        ConnectChoiceLayout(width: width, title: titleLabel.measurable.size(fitting: .greatestFiniteMagnitude),
                            tag: badge?.sizeThatFits(.zero) ?? .zero, subtitle: subtitleLabel.measurable)
    }

    func height(width: CGFloat) -> CGFloat { layout(width: width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        titleLabel.setLayoutFrame(layout.title)
        badge?.setLayoutFrame(layout.tag)
        subtitleLabel.setLayoutFrame(layout.subtitle)
    }
}
#endif
