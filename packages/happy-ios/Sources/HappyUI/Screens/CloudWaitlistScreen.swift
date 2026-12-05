#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Happy Cloud's waitlist, signed in, in onboarding's place
/// (`CloudScreens.signedIn`) while the API holds the account on it
/// (`CloudMe.waitlist`): Kirill's picture and a word from him, Join
/// waitlist, then You're on the waitlist with who will write, and where.
/// One page whose words change in place, so nothing moves as it joins.
/// Under the action, the way to reach him directly, on X.
final class CloudWaitlistViewController: CloudStageViewController {
    private let account: CloudAccount
    private let me: CloudMe
    private var waitlist: CloudWaitlist
    private let picture = UIImageView(image: UIImage.happy("kirill-founder"))
    private let signature = StyledLabel(style: TextStyles.cloudStageBody)
    /// Joining, in the harness: what `account.waitlistJoin` would do.
    var join: (() async throws -> Void)?

    init(context: AppContext, account: CloudAccount, me: CloudMe, waitlist: CloudWaitlist) {
        self.account = account
        self.me = me
        self.waitlist = waitlist
        super.init(context: context, scene: nil, title: Strings.CloudWaitlist.title, body: Strings.CloudWaitlist.body,
                   primary: Strings.CloudWaitlist.join, secondary: Strings.CloudWaitlist.reach)
        signsOutOnBack = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-waitlist"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-waitlist-more")
        picture.contentMode = .scaleAspectFill
        picture.clipsToBounds = true
        picture.accessibilityLabel = Strings.CloudWaitlist.signature
        picture.isAccessibilityElement = true
        signature.string = Strings.CloudWaitlist.signature
        signature.color = Palette.startTextSecondary
        signature.textAlignment = .center
        for subview in [picture, signature] as [UIView] { scroll.addSubview(subview) }
        primary.accessibilityIdentifier = "cloud-waitlist-join"
        secondary?.accessibilityIdentifier = "cloud-waitlist-reach"
        secondary?.onTap = { UIApplication.shared.open(Strings.CloudWaitlist.x) }
        say()
    }

    /// The words for where the account stands, in the same places.
    private func say() {
        switch waitlist {
        case .pending:
            titleLabel.string = Strings.CloudWaitlist.title
            bodyLabel.string = Strings.CloudWaitlist.body
            primary.label.string = Strings.CloudWaitlist.join
            secondary?.label.string = Strings.CloudWaitlist.reach
            primary.action = { [weak self] in await self?.joinWaitlist() }
            primary.onTap = nil
        case .joined:
            titleLabel.string = Strings.CloudWaitlist.joinedTitle
            let email = me.email
            bodyLabel.string = Strings.CloudWaitlist.joinedBody(name: me.name, email: email)
            bodyLabel.decoration = { text in
                StartGalleryView.noOrphan(text)
                guard let email, !email.isEmpty else { return }
                let range = (text.string as NSString).range(of: email)
                guard range.location != NSNotFound else { return }
                text.enumerateAttribute(.font, in: range) { value, part, _ in
                    guard let font = value as? UIFont else { return }
                    text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
                }
            }
            primary.label.string = Strings.CloudWaitlist.done
            secondary?.label.string = Strings.CloudWaitlist.dm
            primary.action = nil
            primary.onTap = { [weak self] in self?.done() }
        }
        relayout()
    }

    private func joinWaitlist() async {
        do {
            try await (join ?? { [account] in try await account.waitlistJoin() })()
            guard CloudScreens.isCurrent(self) else { return }
            waitlist = .joined
            say()
        } catch CloudAccountError.signInRequired {
            CloudScreens.signedOut(context: context, from: self)
        } catch {
            guard CloudScreens.isCurrent(self) else { return }
            warn(Strings.CloudWaitlist.joinFailed)
        }
    }

    private func done() {
        context.account.cancelAddingAccount()
        CloudScreens.finish(from: self, opened: false)
    }

    // The profile step's picture and the line under it.
    override var artSide: CGFloat { CloudProfileLayout.Metrics.avatar }
    override var captionSize: CGSize {
        CloudProfileLayout.caption(textWidth: signature.measurable.size(fitting: .greatestFiniteMagnitude).width)
    }

    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) {
        for view in [picture, signature] as [UIView] { view.alpha = shown ? 1 : 0 }
        picture.setLayoutFrame(art)
        picture.layer.cornerRadius = art.width / 2
        signature.setLayoutFrame(caption)
    }
}
#endif
