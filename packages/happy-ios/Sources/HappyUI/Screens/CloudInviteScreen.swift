#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// An invite link opened in the app, in desktop's words
/// (CloudInviteScreen.tsx): "Join <server>", its `@name` and the role it
/// gives, who invited the person and when it ends, then Join or Sign in to
/// join, with Not now under it. The invite is shown before anyone signs in
/// (`POST /v1/invites/preview`, which needs no session). Then one tap takes
/// it:
///
///     link ─ no token that could be one ──────────▶ refused(.invalid)   no request
///      ▼
///     loading ── 410 ──▶ refused                     one way out
///      │    └── network, 5xx ──▶ failed ── Try Again ──▶ loading
///      ▼ 200
///     offered ─ signed in:  Join            ─ tap ─▶ joining
///             └ signed out: Sign in to join ─ tap ─▶ the welcome, pushed over it
///     the welcome ── signed in ──▶ joining            a new invite screen in every sign-in
///                                                     step's place (`CloudScreens.signedIn`):
///                                                     the tap was the consent
///                 └─ Back ──▶ offered (signed out)
///     joining ── 200 ──▶ the connect flow             in the invite's place, for good
///             ├─ 403 email_mismatch ──▶ refused(.emailMismatch)
///             │        └ Sign in with another email ─▶ the account signed out ─▶ the welcome
///             ├─ 410 ──▶ refused
///             ├─ 401 ──▶ offered (signed out), saying the sign-in ended
///             └─ network, 5xx ──▶ failed ── Try Again ──▶ joining
///
/// Nothing is taken without a tap on Join or Sign in to join: opening a
/// link never joins, and what the preview names never stands in for the
/// tap (it is unauthenticated, and says nothing about the account). The
/// consent of Sign in to join is that one sign-in's (`CloudScreens.PendingJoin`).
///
/// Once the invite is taken this screen is over: the connect flow opens
/// the server from the account's list as a tap on its row does
/// (`CloudFlowDriver.join`), so the invite is never taken twice.
///
/// An answer that comes back after the person has left this screen (it
/// was closed, or another link took its place) or after the account
/// changed does nothing: no server opens, nobody is signed out, nothing
/// is said (`isCurrent`).
///
/// A refused invite says why in its title and, under it, in the API's own
/// sentence, in the colour the role's line has: that is what the screen
/// now is, not something to try again. It offers the account's servers
/// (one already accepted, perhaps by this account, is in that list), or
/// Close while signed out. Settings' Happy Cloud switch plays no part
/// here.
///
/// What went wrong and can be tried again (no network, the account's
/// sign-in over) is said in the toast over the top of the screen
/// (`warn`), over Try Again or the offer as it was: it takes no room, and
/// goes at the next tap.
///
/// Not now leaves the invite as it is: back to the screen under it (Your
/// servers, where it was scanned or pasted), or the flow's end where it is
/// the first.
///
/// Every state keeps one layout (`CloudInviteLayout`): the title only
/// changes its words (why, for a refusal; Use your invited email for
/// another email's) and the line under it fades out for a
/// refusal but keeps its room, the server's and the inviter's places are
/// kept while there is nothing to show in them (a link glyph in the
/// server's when the invite can't say which), the status line keeps the room of the
/// longest it can say, and the full-width button only changes its words,
/// Not now's place kept while it is hidden. A change cross-fades in place.
final class CloudInviteViewController: CloudStageViewController {
    enum Phase: Equatable {
        case loading
        case offered(CloudInvitePreview)
        case joining(CloudInvitePreview)
        case refused(CloudInviteRefusal)
        case failed(String)
    }

    /// The invite; nil for a link without a token that could be one.
    private let invite: CloudInvite?
    /// Where the preview is asked, and the welcome's sign-ins go; the
    /// tests' fake accounts.
    var http: any HTTPTransport = CloudScreens.inviteHTTP
    let picture = UIImageView()
    let inviterPicture = UIImageView()
    let inviter = StyledLabel(style: TextStyle(.regular, size: 15, lineHeight: 20), color: Palette.startTextSecondary, lines: 1)
    let status = CloudStageViewController.bodyLabel("")
    private let spinner = UIActivityIndicatorView(style: .medium)
    /// Measures each line the status could say, for the room it keeps.
    private let measure = CloudStageViewController.bodyLabel("")
    private var statusRoom: (width: CGFloat, text: String, height: CGFloat)?
    /// Where a taken invite's server goes: the connect flow; a test's stand-in.
    var joined: ((CloudServer) async -> Void)?
    /// Refused for good (not for another email): the button is the one way out.
    private var isOver: Bool {
        guard case .refused(let refusal) = phase else { return false }
        if case .emailMismatch = refusal.reason { return false }
        return true
    }
    /// What the invite offered, kept when Join is then refused or fails.
    private var offer: CloudInvitePreview?
    private(set) var phase: Phase {
        didSet { if isViewLoaded { UIView.transition(with: scroll, duration: OnboardingChatLayout.Motion.change, options: [.transitionCrossDissolve, .curveEaseOut]) { self.apply() } } }
    }

    /// The server's picture stands on the line every Status step's art does.
    override var anchorsToStart: Bool { true }

    /// `joining`: what the invite offered, for the screen that takes a
    /// sign-in's place after Sign in to join, which takes the invite at
    /// once and asks for no preview.
    init(context: AppContext, link: CloudInviteLink, joining offer: CloudInvitePreview? = nil) {
        switch link {
        case .invite(let invite):
            self.invite = invite
            self.offer = offer
            phase = offer.map { .joining($0) } ?? .loading
        case .invalid:
            invite = nil
            phase = .refused(CloudInviteRefusal(.invalid))
        }
        super.init(context: context, scene: nil, title: Strings.CloudConnect.inviteLoadingTitle, body: Strings.CloudConnect.inviteLoading,
                   primary: Strings.CloudConnect.inviteJoin, secondary: Strings.CloudConnect.inviteNotNow)
    }

    /// The account, while its session lasts.
    private var account: CloudAccount? { CloudScreens.account.flatMap { $0.isLive() ? $0 : nil } }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-invite"
        titleLabel.accessibilityIdentifier = "cloud-invite-title"
        primary.accessibilityIdentifier = "cloud-invite-join"
        typealias Invite = Strings.CloudConnect
        primary.titles = [Invite.inviteJoin, Invite.inviteSignIn, Invite.inviteOtherAccount, Invite.inviteClose, Invite.inviteShowServers, Strings.HappyCloud.tryAgain]
        status.accessibilityIdentifier = "cloud-invite-status"
        primary.onTap = { [weak self] in self?.primaryTapped() }
        secondary?.accessibilityIdentifier = "cloud-invite-not-now"
        secondary?.onTap = { [weak self] in self?.notNow() }
        for (view, side) in [(picture, CloudInviteLayout.Metrics.picture), (inviterPicture, CloudInviteLayout.Metrics.inviter)] {
            view.contentMode = .scaleAspectFill
            view.clipsToBounds = true
            view.layer.cornerRadius = side / 2
        }
        spinner.color = StartViewController.Colors.text
        // The server's picture over the title, in the art's place.
        for subview in [picture, spinner] as [UIView] { scroll.addSubview(subview) }
        for subview in [inviterPicture, inviter, status] as [UIView] { content.addSubview(subview) }
        apply()
        switch phase {
        case .loading: load()
        case .joining: join()
        case .refused(let refusal): settle(refusal)
        default: break
        }
    }

    /// Coming back (Back from the welcome, say), the button says what the
    /// account is now.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        apply()
    }

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .invite }

    /// Back on top for good (not an edge swipe let go of halfway): the
    /// sign-in it sent the person to is over, so nothing later joins on
    /// the strength of that tap. (While the welcome is on its way out it
    /// is already out of the stack, and no sign-in of its is the
    /// consent's: `PendingJoin.belongs`.)
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let invite, CloudScreens.pendingJoin?.invite == invite { CloudScreens.pendingJoin = nil }
    }

    /// Still the screen the person is on, in the flow now going.
    private var isCurrent: Bool { CloudScreens.isShown(self) }

    private func load() {
        guard let invite else { return }
        phase = .loading
        Task {
            do {
                let offer = try await CloudAccount.preview(invite, http: http)
                guard isCurrent else { return }
                self.offer = offer
                phase = .offered(offer)
            } catch {
                guard isCurrent else { return }
                settle(error)
            }
        }
    }

    private func primaryTapped() {
        // Acting again: what the toast said was about the last try.
        warn(nil)
        switch phase {
        case .offered:
            Analytics.shared.controlUsed(.inviteAccept, on: .invite)
            joinOrSignIn()
        case .refused(let refusal):
            if case .emailMismatch = refusal.reason {
                Analytics.shared.controlUsed(.inviteSwitchAccount, on: .invite)
                // Another account takes it: this one is signed out, and the
                // invite waits under the welcome as it was offered.
                CloudScreens.account = nil
                if let offer { phase = .offered(offer) }
                return signIn()
            }
            guard account != nil, navigationController != nil else {
                context.account.cancelAddingAccount()
                return CloudScreens.finish(from: self, opened: false)
            }
            // Your servers in its place, with the sheet's Close where it is the first.
            primary.isLoading = true
            Task {
                await Landing.open(from: self, context: context)
                await CloudScreens.gone(self)
                primary.isLoading = false
            }
        case .failed:
            Analytics.shared.controlUsed(.retry, on: .invite)
            if offer == nil { load() } else { joinOrSignIn() }
        case .loading, .joining:
            break
        }
    }

    /// The screen under it, or the flow's end where it is the first.
    private func notNow() {
        guard let navigation = navigationController else { return }
        Analytics.shared.controlUsed(.inviteDecline, on: .invite)
        placeLeavesByOwnControl()
        Analytics.shared.onboardingLeft(.invite, how: navigation.viewControllers.first !== self ? .back : .close)
        if navigation.viewControllers.first !== self {
            navigation.popViewController(animated: true)
            return
        }
        context.account.cancelAddingAccount()
        CloudScreens.finish(from: self, opened: false)
    }

    private func joinOrSignIn() {
        if account == nil { signIn() } else { join() }
    }

    /// Sign in to join: the welcome over the invite, which whoever signs
    /// in on it then takes (`CloudScreens.signedIn`). The consent is for
    /// this welcome's sign-in alone. Back from it is the invite again, as
    /// offered.
    private func signIn() {
        guard let invite, let offer, let navigation = navigationController else { return }
        phase = .offered(offer)
        let welcome = CloudWelcomeViewController(context: context)
        welcome.http = http
        CloudScreens.pendingJoin = CloudScreens.PendingJoin(invite: invite, offer: offer, step: welcome)
        navigation.pushViewController(welcome, animated: true)
    }

    /// Takes the invite (`POST /v1/invites/accept`), under the account,
    /// and hands the server to the connect flow.
    private func join() {
        guard let invite, let offer else { return }
        guard let account else {
            phase = .offered(offer)
            return
        }
        phase = .joining(offer)
        Task {
            do {
                let server = try await account.accept(invite)
                guard isCurrent else { return }
                // The flow in the invite's place opens it, as a tap on its row does.
                if let joined { return await joined(server) }
                await CloudScreens.driver(for: context).join(server, inPlaceOf: self)
            } catch {
                guard isCurrent else { return }
                // Another account since the tap: this answer was the old one's.
                guard CloudScreens.account === account else {
                    phase = .offered(offer)
                    return
                }
                settle(error)
            }
        }
    }

    private func settle(_ error: any Error) {
        switch error {
        case CloudAccountError.signInRequired:
            // The account's sign-in ended on the way: the invite again,
            // signed out.
            CloudScreens.account = nil
            guard let offer else { return fail(CloudScreens.problem(error)) }
            phase = .offered(offer)
            warn(Strings.CloudConnect.expired)
        case let refusal as CloudInviteRefusal:
            Analytics.shared.cloudServerJoinFailed(refusal, invite: true)
            phase = .refused(refusal)
            warn(Strings.CloudConnect.invite(refusal))
        default:
            // An unreachable preview is not an attempt to join.
            if offer != nil { Analytics.shared.cloudServerJoinFailed(error, invite: true) }
            fail(CloudScreens.problem(error))
        }
    }

    /// Something to try again: Try Again, under the toast that says what.
    private func fail(_ text: String) {
        phase = .failed(text)
        warn(text)
    }

    private func apply() {
        if case .loading = phase { spinner.startAnimating() } else { spinner.stopAnimating() }
        let side = CloudInviteLayout.Metrics.picture
        picture.image = offer.map { serverPicture($0.server) } ?? (phase == .loading ? AvatarPlaceholderImages.pending(side: side) : Self.linkGlyph)
        // A refusal's line would say the opposite; its room is kept.
        bodyLabel.string = offer.map { Strings.CloudConnect.inviteOffer($0.server.name, role: $0.roleName) } ?? Strings.CloudConnect.inviteLoading
        switch phase {
        case .refused(let refusal):
            titleLabel.string = Strings.CloudConnect.inviteRefused(refusal.reason)
            if case .emailMismatch = refusal.reason { bodyLabel.alpha = 1 } else { bodyLabel.alpha = 0 }
        case .failed where offer == nil:
            titleLabel.string = Strings.CloudConnect.failedTitle
            bodyLabel.alpha = 0
        default:
            titleLabel.string = offer.map { Strings.CloudConnect.inviteTitle($0.server.title) } ?? Strings.CloudConnect.inviteLoadingTitle
            bodyLabel.alpha = 1
        }
        // Nobody to name, nobody shown; their place is kept.
        let from = offer?.inviter.flatMap { inviter in inviter.name.flatMap { $0.isEmpty ? nil : (inviter, $0) } }
        inviterPicture.image = from.map { inviterPicture($0.0, name: $0.1) }
        inviterPicture.alpha = from == nil ? 0 : 1
        inviter.string = from.map { Strings.CloudConnect.invitedBy($0.1) } ?? ""
        let joins = account == nil ? Strings.CloudConnect.inviteSignIn : Strings.CloudConnect.inviteJoin
        var joining = false
        // Not now, but where the invite is over and its one way out is the button.
        secondary?.isHidden = isOver
        switch phase {
        case .loading, .offered, .joining:
            status.string = Self.terms(offer)
            primary.title = joins
            primary.isEnabled = phase != .loading
            if case .joining = phase { joining = true }
        case .refused(let refusal):
            status.string = ""
            primary.title = if case .emailMismatch = refusal.reason { Strings.CloudConnect.inviteOtherAccount }
                else if account == nil { Strings.CloudConnect.inviteClose } else { Strings.CloudConnect.inviteShowServers }
            primary.isEnabled = true
        case .failed:
            // What failed is in the toast; here, what is known of the invite.
            status.string = Self.terms(offer)
            primary.title = Strings.HappyCloud.tryAgain
            primary.isEnabled = true
        }
        // Whether a tap began the join or a sign-in did, the button shows it.
        primary.isLoading = joining
        secondary?.isEnabled = !joining
        relayout()
    }

    /// Until when the invite stands, where it says.
    static func terms(_ offer: CloudInvitePreview?) -> String {
        offer?.expiresAt.map(Strings.CloudConnect.inviteExpires) ?? ""
    }

    /// Its picture from the preview's `data:` URL, else the placeholder
    /// its name picks, as the server list's.
    private func serverPicture(_ server: CloudInvitePreview.Server) -> UIImage {
        if let data = server.imageData, let image = UIImage(data: data) { return image }
        let side = CloudInviteLayout.Metrics.picture
        if let cached = AvatarPlaceholderImages.cached(seed: server.name, side: side) { return cached }
        Task { [weak self] in
            guard let image = await AvatarPlaceholderImages.image(seed: server.name, side: side), let self,
                  offer?.server.name == server.name else { return }
            picture.image = image
        }
        return AvatarPlaceholderImages.pending(side: side)
    }

    /// The server's place when the invite can't say which: a link in a
    /// white circle.
    static let linkGlyph: UIImage = {
        let side = CloudInviteLayout.Metrics.picture
        let symbol = UIImage(systemName: "link", withConfiguration: UIImage.SymbolConfiguration(pointSize: 32, weight: .medium))?
            .withTintColor(UIColor(Palette.startTextSecondary), renderingMode: .alwaysOriginal)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor.white.setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: side, height: side)).fill()
            if let symbol { symbol.draw(at: CGPoint(x: (side - symbol.size.width) / 2, y: (side - symbol.size.height) / 2)) }
        }
    }()

    /// Their picture, else their initials.
    private func inviterPicture(_ inviter: CloudInvitePreview.Inviter, name: String) -> UIImage {
        if let data = inviter.imageData, let image = UIImage(data: data) { return image }
        let side = CloudInviteLayout.Metrics.inviter
        let initials = String(name.split(separator: " ").prefix(2).compactMap(\.first)).uppercased()
        let font = UIFont(name: FontFace.semiBold.rawValue, size: 10) ?? .systemFont(ofSize: 10, weight: .semibold)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor(Palette.startTextSecondary).withAlphaComponent(0.25).setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: side, height: side)).fill()
            let text = NSAttributedString(string: initials, attributes: [.font: font, .foregroundColor: UIColor(Palette.startText)])
            let size = text.size()
            text.draw(at: CGPoint(x: (side - size.width) / 2, y: (side - size.height) / 2))
        }
    }

    /// The room of the longest line the status could say at `width`: when
    /// it ends, every refusal, and what it says now.
    private func statusHeight(width: CGFloat) -> CGFloat {
        if let room = statusRoom, room.width == width, room.text == status.string { return room.height }
        let lines = [Strings.CloudConnect.inviteExpires(Date()), status.string]
        let height = lines.map { text -> CGFloat in
            measure.string = text
            return ceil(measure.measurable.height(fitting: width))
        }.max() ?? 0
        statusRoom = (width, status.string, height)
        return height
    }

    private func layout(width: CGFloat) -> CloudInviteLayout {
        CloudInviteLayout(width: width, inviterLabel: ceil(inviter.measurable.size(fitting: width).width), status: statusHeight(width: width))
    }

    override func contentHeight(width: CGFloat) -> CGFloat { layout(width: width).height }

    /// What the title was last fitted for (`fitTitle`).
    private var titleFit: TitleFit?

    private struct TitleFit: Equatable {
        var title: String
        var width: CGFloat
        var textSize: UIContentSizeCategory
    }

    /// Draws the title at the size that keeps it on one line in the
    /// column (`CloudInviteLayout.titleSize`): a long server's name, or a
    /// refusal with more to say, is a little smaller, and nothing under it
    /// moves. Fitted again only when the words, the column or the
    /// person's text size change.
    private func fitTitle() {
        let column = CloudStageLayout.column(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets))
        let fit = TitleFit(title: titleLabel.string, width: column, textSize: traitCollection.preferredContentSizeCategory)
        guard fit != titleFit else { return }
        titleFit = fit
        var style = TextStyles.startSlideTitle
        style.size = CloudInviteLayout.titleSize(full: style.size) { size in
            var candidate = style
            candidate.size = size
            titleLabel.style = candidate
            return titleLabel.measurable.size(fitting: column).height <= titleLabel.lineHeight + 0.5
        }
        titleLabel.style = style
    }

    override func viewDidLayoutSubviews() {
        fitTitle()
        super.viewDidLayoutSubviews()
    }

    override var artSide: CGFloat { CloudInviteLayout.Metrics.picture }

    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) {
        picture.setLayoutFrame(art)
        spinner.setLayoutFrame(art)
    }

    override func layoutContent() {
        let layout = layout(width: content.bounds.width)
        inviterPicture.setLayoutFrame(layout.inviterPicture)
        inviter.setLayoutFrame(layout.inviterLabel)
        status.setLayoutFrame(layout.status)
    }
}
#endif
