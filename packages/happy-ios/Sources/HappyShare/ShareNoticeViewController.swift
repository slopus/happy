#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// A page of the share sheet that says why nothing can be sent now.
final class ShareNoticeViewController: UIViewController {
    enum Notice: Equatable {
        case signIn, openHappy, unavailable
        case nothing([ShareDraft.Problem])
    }

    private let scroll = UIScrollView()
    private let titleLabel = UILabel()
    private let body = UILabel()
    private let button = UIButton(configuration: .borderedProminent())
    private let notice: Notice
    private let again: () -> Void

    init(_ notice: Notice, close: @escaping () -> Void, again: @escaping () -> Void) {
        self.notice = notice
        self.again = again
        super.init(nibName: nil, bundle: nil)
        let cancel = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { _ in close() })
        cancel.accessibilityIdentifier = "share-cancel"
        navigationItem.leftBarButtonItem = cancel
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        let words = AppLocalization.text
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "share-notice"
        for label in [titleLabel, body] {
            label.numberOfLines = 0
            label.textAlignment = .center
            scroll.addSubview(label)
        }
        titleLabel.textColor = UIColor(Palette.text)
        titleLabel.accessibilityTraits = .header
        body.textColor = UIColor(Palette.settingsSecondary)
        switch notice {
        case .signIn: (titleLabel.text, body.text) = (words.native_share_signIn, words.native_share_signInBody)
        case .openHappy: (titleLabel.text, body.text) = (words.native_share_openHappy, words.native_share_openHappyBody)
        case .unavailable: (titleLabel.text, body.text) = (words.native_share_unavailable, words.native_share_unavailableBody)
        case .nothing(let problems): (titleLabel.text, body.text) = (words.native_share_nothing, problems.map(ShareWords.problem).joined(separator: "\n"))
        }
        button.configuration?.cornerStyle = .capsule
        button.configuration?.baseBackgroundColor = UIColor(Palette.roundButtonFill)
        button.configuration?.baseForegroundColor = UIColor(Palette.roundButtonText)
        button.addAction(UIAction { [weak self] _ in self?.again() }, for: .primaryActionTriggered)
        button.accessibilityIdentifier = "share-again"
        switch notice {
        case .signIn, .openHappy: scroll.addSubview(button)
        case .unavailable, .nothing: break
        }
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        applyFonts()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.applyFonts() }
    }

    private func applyFonts() {
        let scale = TextEnvironment(traitCollection).scale.multiplier
        titleLabel.font = Fonts.ui(.semiBold, size: 20 * scale)
        body.font = Fonts.ui(.regular, size: 15 * scale)
        button.configuration?.attributedTitle = AttributedString(AppLocalization.text.native_share_tryAgain, attributes: .init([.font: Fonts.ui(.semiBold, size: 16 * scale)]))
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let safe = view.bounds.inset(by: view.safeAreaInsets).size
        let room = CGSize(width: ShareComposeLayout.Notice.textWidth(safe.width), height: .greatestFiniteMagnitude)
        func height(_ label: UILabel) -> CGFloat { label.text?.isEmpty == false ? label.sizeThatFits(room).height.rounded(.up) : 0 }
        let layout = ShareComposeLayout.Notice(size: safe, title: height(titleLabel), body: height(body), button: button.superview == nil ? nil : button.sizeThatFits(room))
        titleLabel.frame = layout.title
        body.frame = layout.body
        if let frame = layout.button { button.frame = frame }
        scroll.contentSize = CGSize(width: safe.width, height: layout.height)
    }
}

enum ShareWords {
    static func problem(_ problem: ShareDraft.Problem) -> String {
        let words = AppLocalization.text
        let picture = [.pictureTooLarge, .cannotPreparePhoto, .photoTooLarge].contains(problem.reason)
        let name = problem.name.isEmpty ? (picture ? words.native_share_picture : words.native_share_item) : problem.name
        return switch problem.reason {
        case .photoTooLarge: words.native_share_photoTooLarge(maxMb: AttachmentRules.maxImageBytes / 1024 / 1024, name: name)
        case .fileTooLarge: words.native_share_fileTooLarge(maxMb: AttachmentRules.maxFileBytes / 1024 / 1024, name: name)
        case .pictureTooLarge: words.native_share_pictureTooLarge(name: name)
        case .cannotPreparePhoto, .unreadable: words.native_share_unreadable(name: name)
        }
    }
}
#endif
