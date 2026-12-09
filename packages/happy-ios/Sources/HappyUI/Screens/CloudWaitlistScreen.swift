#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import OSLog
import UIKit

/// Happy Cloud's waitlist, in Create your server's place while the
/// account's list says servers start on it (`GET /v1/servers`'s
/// `server_waitlist`), as Android's, a letter (`CloudStageLayout`'s
/// `letter`): the ticket stub, small, right under the bar, the title close
/// under it, then a note from Kirill, left-aligned, one paragraph that
/// ends with the address he will write to, in bold, where it is known
/// (the email the list came with); the sign-off right under it
/// ("[picture] Kirill, Happy co-founder"); the handle's field under that,
/// desktop's fixed `@` before it and not focused for them, with what the
/// name check says centred under it in one line's kept room; then Reserve
/// and join waitlist at the bottom, enabled once the handle is free. The
/// parts stack top down (`CloudWaitlistLayout`).
///
/// It is one of the connect flow's screens (`CloudFlowDriver`), in two
/// states of the model: the name form (`naming` with a list that says
/// waitlist), and the reservation (`reserved`). The screen draws what the
/// flow says (`show`, `say`, `join`) and tells it three things: Reserve's
/// handle, Back, and that it is in front (`tick`: as it appears, every 5
/// seconds while it is on top, not while install desktop covers it, and
/// at once when the app comes back). It makes no server, asks none,
/// keeps none and goes nowhere itself.
///
/// Reserving is Create your server's own `POST /v1/servers`, the flow's:
/// while Happy Cloud's waitlist is on, the server starts waitlisted. Its
/// button spins until the server has said so; then the screen stays and
/// says it: You're on the waitlist, the field locked, its `@` faded with
/// the handle, "Secured" and a green check at its end. Under it, in room
/// both states keep, so nothing moves: "Don't want to wait your turn?
/// Just message me :D" and one centred group, Email me (mail to Kirill),
/// X and Discord, rising no higher than 24 over the primary on a short
/// phone. The primary, in the same place, is Set up Happy on my machine
/// now; it opens Start's own (install desktop): someone waiting for Happy
/// Cloud can pair their computer meanwhile, and Back from there comes
/// back here, signed in. The X at the top left is Back (or Close), as iOS
/// 26 places Close, with nothing at the right. Let in, the flow puts
/// Connecting in this screen's place and signs in as any server's row
/// does, into onboarding. A reserve that didn't go through says so over
/// the top, the API's own words where it has them (one server per account
/// while waitlisted). The ticket is never hidden: with the keyboard up it
/// scrolls up with the words. Back from the form of an account's first
/// server signs out; from a reservation it is Your servers, which lists it.
///
/// Reserved, the flow keeps the server on the phone, waitlisted, with the
/// token the server answered to (`keep`): never opened, listed as
/// Waitlist in the switcher, kept through a restart. Such a kept server
/// opens this screen joined on its own (`CloudScreens.presentWaitlist`:
/// full screen from the switcher's row with Close; never from Start's
/// Sign up, which is Happy Cloud's sign-in whatever is kept), the flow
/// asking the server itself through its kept connection.
///
/// Joined on a phone that already has a connection it can use
/// (`hasUsableConnection`: a Happy account, or an agent connection no
/// server has turned away), there is nothing to set up: no Set up Happy,
/// its room kept empty, and the group stays where it is. Android and
/// desktop do the same.
final class CloudWaitlistViewController: CloudStageViewController, UITextFieldDelegate {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .waitlist }
    override var onboardingConnection: String? { connection }
    private enum Check: Equatable {
        /// Still being typed: nothing is said until the person pauses.
        case typing
        case checking
        case answered(CloudAccount.Availability)
        /// The check couldn't be asked (offline).
        case failed
    }

    /// The kept connection to the reserved server, once the flow has kept it.
    var connection: String?
    private var email: String?
    /// The server reserved, once it is: the waitlist joined.
    private(set) var reserved: CloudServer?
    private let ticket: StateSceneView
    private let picture = UIImageView(image: UIImage.happy("kirill-founder"))
    private let signature = StyledLabel(style: TextStyles.cloudWaitlistNote, color: Palette.startTextSecondary, lines: 1)
    let field = CloudField(prefix: "@", placeholder: Strings.CloudConnect.namePlaceholder)
    let status = StyledLabel(style: TextStyles.cloudWaitlistStatus, color: Palette.startTextSecondary, lines: 1, alignment: .center)
    /// At the field's end once joined: "Secured" and a check, in green.
    private let secured = CloudWaitlistSecured()
    /// Joined, under the field: the line over the group, and the group.
    private let offer = StyledLabel(style: TextStyles.cloudWaitlistStatus, color: Palette.startTextSecondary, alignment: .center)
    private let emailButton = CloudWaitlistButton(glyph: .icon(.ionicons("mail-outline"), size: CloudWaitlistLayout.Metrics.glyph), title: Strings.CloudWaitlist.email)
    private let xButton = CloudWaitlistButton(glyph: CloudWaitlistLogo.x.image(side: CloudWaitlistLayout.Metrics.glyph), label: Strings.CloudWaitlist.xLabel)
    private let discordButton = CloudWaitlistButton(glyph: CloudWaitlistLogo.discord.image(side: CloudWaitlistLayout.Metrics.glyph), label: Strings.CloudWaitlist.discordLabel)
    private var check: Check?
    private var checking: Task<Void, Never>?
    /// The timer that tells the flow the reservation is still in front.
    private var ticking: Task<Void, Never>?
    /// The handle is on its way: the flow is reserving it.
    private(set) var busy = false
    /// Happy Cloud's welcome, measured and never shown: the ticket and
    /// title go where its art and title are, so nothing jumps between them.
    private let welcome = CloudWelcomeViewController.Reference()
    /// The Close the screen was presented with (the flow's first screen
    /// in a sheet, a kept server from the switcher), in the X's place at
    /// the top left; nil: the X is Back.
    var close: UIBarButtonItem? {
        didSet { if isViewLoaded { navigationItem.leftBarButtonItem = close ?? back } }
    }
    private lazy var back: UIBarButtonItem = {
        let back = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.navigationController?.popViewController(animated: true)
        })
        back.accessibilityIdentifier = "cloud-waitlist-back"
        return back
    }()
    /// Just reserved: once the keyboard is down, the screen scrolls only as
    /// far as the joined action needs to show (an SE's room).
    private var revealsPair = false

    /// The name check's stand-in (a preview's, a test's); the account's otherwise.
    var availability: ((String) async throws -> CloudAccount.Availability)?
    /// Whether the phone has a connection it can use (`hasUsableConnection`).
    var connected: (() -> Bool)?

    /// Whether the phone has a connection it can use: a Happy account, or
    /// an agent connection that no server has turned away (waitlisted or
    /// banned, `AgentConnections.refusals`).
    static func hasUsableConnection(_ context: AppContext) -> Bool {
        let connections = context.account.agentConnections
        return context.account.accounts.contains { !$0.isAgentConnection || connections.refusals[$0.id] == nil }
    }

    init(context: AppContext, email: String?, reserved: CloudServer? = nil, connection: String? = nil) {
        self.connection = connection
        self.email = email
        self.reserved = reserved
        ticket = StateSceneView(scene: .tickets, size: Self.ticketSide, replayLabel: Strings.CloudWaitlist.title)
        super.init(context: context, scene: nil, title: Strings.CloudWaitlist.title, body: Strings.CloudWaitlist.body, primary: Strings.CloudWaitlist.join)
        keepsArt = true
        header = .letter
    }

    /// The ticket stub: smaller than a step's scene.
    static let ticketSide: CGFloat = 96
    private static var statusLine: CGFloat { TextStyles.cloudWaitlistStatus.lineHeight ?? 18 }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-waitlist"
        // An X at the top left in Back's place, as iOS 26 places Close
        // (leading; a confirm goes trailing), nothing at the right: Back
        // (the pop, which the flow then hears), or Close where the screen
        // was presented with one (`close`).
        if close == nil, let given = navigationItem.leftBarButtonItem { close = given }
        navigationItem.hidesBackButton = true
        navigationItem.leftBarButtonItem = close ?? back
        navigationItem.rightBarButtonItem = nil
        // The title centred, as every step's; his note under it read as
        // prose, left-aligned (desktop's).
        bodyLabel.alignment = .natural
        scroll.addSubview(ticket)
        welcome.install(in: view)
        picture.contentMode = .scaleAspectFill
        picture.clipsToBounds = true
        picture.layer.cornerRadius = CloudWaitlistLayout.Metrics.picture / 2
        signature.string = Strings.CloudWaitlist.signature
        field.text.accessibilityIdentifier = "cloud-waitlist-handle"
        field.text.accessibilityLabel = Strings.CloudConnect.serverName
        field.text.keyboardType = .URL
        field.text.returnKeyType = .done
        field.text.delegate = self
        field.text.addTarget(self, action: #selector(edited), for: .editingChanged)
        secured.accessibilityIdentifier = "cloud-waitlist-secured"
        field.text.rightView = secured
        status.accessibilityIdentifier = "cloud-waitlist-status"
        offer.decoration = StartGalleryView.noOrphan
        offer.string = Strings.CloudWaitlist.offer
        offer.accessibilityIdentifier = "cloud-waitlist-offer"
        emailButton.accessibilityIdentifier = "cloud-waitlist-email"
        emailButton.addAction(UIAction { [weak self] _ in
            guard let name = self?.reserved?.name else { return }
            UIApplication.shared.open(Strings.CloudWaitlist.mail(HappyCloud.handle(name)))
        }, for: .touchUpInside)
        xButton.accessibilityIdentifier = "cloud-waitlist-x"
        xButton.addAction(UIAction { _ in UIApplication.shared.open(Strings.CloudWaitlist.x) }, for: .touchUpInside)
        discordButton.accessibilityIdentifier = "cloud-waitlist-discord"
        discordButton.addAction(UIAction { _ in UIApplication.shared.open(Strings.CloudWaitlist.discord) }, for: .touchUpInside)
        for subview in [picture, signature, field, status, offer, emailButton, xButton, discordButton] as [UIView] { content.addSubview(subview) }
        primary.accessibilityIdentifier = "cloud-waitlist-join"
        primary.onTap = { [weak self] in
            guard let self else { return }
            if reserved == nil { reserve() } else { pairComputer() }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        say()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        startTicking()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        ticking?.cancel()
        ticking = nil
    }

    // MARK: What the flow says

    /// The kept server's own sign-in ended: it shows as home shows a
    /// server signed out (`ServerSignedOutView`), its Sign In over the
    /// waitlist. Nil: the waitlist again.
    private(set) var signedOutView: ServerSignedOutView?

    func showSignedOut(_ server: String?, signIn: @escaping () -> Void) {
        guard let server else {
            signedOutView?.removeFromSuperview()
            signedOutView = nil
            return
        }
        guard signedOutView == nil else { return }
        view.endEditing(true)
        let signedOut = ServerSignedOutView(server: server, signIn: signIn)
        signedOut.frame = view.bounds
        signedOut.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(signedOut)
        signedOutView = signedOut
    }

    /// The form as the flow has it: the address the list came with, and
    /// whether the handle is on its way.
    func show(email: String?, busy: Bool) {
        if let email, email != self.email {
            self.email = email
            if isViewLoaded { showWords() }
        }
        guard busy != self.busy else { return }
        self.busy = busy
        if isViewLoaded { say() }
    }

    /// The handle wasn't reserved: another account's, the API's own
    /// refusal in its words (one server per account while waitlisted), or
    /// no answer.
    func say(_ problem: CloudFlowProblem, why: (any Error)?) {
        let at = HappyCloud.handle(handle)
        warn(why.map { Self.failure($0, handle: at) } ?? Strings.CloudWaitlist.joinFailed(at))
    }

    /// Reserved: the waitlist joined, as `server`, kept on the phone as
    /// `connection` once it is.
    func join(_ server: CloudServer, connection: String?) {
        if let connection { self.connection = connection }
        guard reserved != server else { return }
        let joins = reserved == nil
        reserved = server
        busy = false
        guard isViewLoaded else { return }
        if joins {
            warn(nil)
            revealsPair = true
            field.text.resignFirstResponder()
        }
        say()
        startTicking()
    }

    // MARK: The handle

    private var handle: String { Strings.HappyCloud.bareName(field.text.text ?? "") }

    /// 3–32 lowercase letters, digits or hyphens; the rest is the API's.
    static func isValid(_ handle: String) -> Bool {
        (3...32).contains(handle.count) && handle.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" }
    }

    @objc func edited() {
        // Lowercase as it is typed.
        if let text = field.text.text, text != text.lowercased() { field.text.text = text.lowercased() }
        checking?.cancel()
        warn(nil)
        let name = handle
        guard !name.isEmpty else {
            check = nil
            return say()
        }
        let valid = Self.isValid(name)
        check = valid ? .checking : .typing
        say()
        checking = Task { [weak self, availability, account = CloudScreens.account] in
            try? await Task.sleep(for: CloudScreens.nameCheckDelay)
            guard !Task.isCancelled else { return }
            guard valid else {
                self?.check = nil
                self?.say()
                return
            }
            let answer: Result<CloudAccount.Availability, any Error>
            do {
                if let availability { answer = .success(try await availability(name)) }
                else if let account { answer = .success(try await account.availability(name)) }
                // Nobody to ask: nothing said, never "checking" with nothing asked.
                else {
                    self?.check = nil
                    self?.say()
                    return
                }
            } catch { answer = .failure(error) }
            guard !Task.isCancelled, let self, self.handle == name else { return }
            switch answer {
            case .success(let availability): check = .answered(availability)
            // The session ended: the flow's sign-in, which says so.
            case .failure(CloudAccountError.signInRequired):
                check = nil
                say()
                driver?.sessionEnded(under: account)
                return
            case .failure: check = .failed
            }
            say()
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        // Through the button, which shows it working and runs it once.
        if primary.isEnabled { primary.tapped() }
        return false
    }

    /// The status, the button, the field and the words for where things
    /// stand.
    private func say() {
        let joined = reserved != nil
        let name = reserved?.name ?? handle
        let at = HappyCloud.handle(name)
        let (text, color): (String, ColorToken) = switch (joined, check) {
        // Joined: nothing, the field's "Secured" says it.
        case (true, _): ("", Palette.startTextSecondary)
        // Nothing yet: its room kept, nothing said.
        case _ where name.isEmpty, (_, .typing?): ("", Palette.startTextSecondary)
        case _ where !Self.isValid(name): (Strings.CloudWaitlist.rules, Palette.cloudWaitlistBad)
        // Nothing asked (nobody to ask, a check the session ended): nothing said.
        case (_, nil): ("", Palette.startTextSecondary)
        case (_, .failed?): (Strings.CloudWaitlist.checkFailed(at), Palette.cloudWaitlistBad)
        case (_, .answered(.available)?): (Strings.CloudWaitlist.available(at), Palette.cloudWaitlistGood)
        case (_, .answered(.taken)?): (Strings.CloudWaitlist.taken(at), Palette.cloudWaitlistBad)
        case (_, .answered(.reserved)?): (Strings.CloudWaitlist.unavailable(at), Palette.cloudWaitlistBad)
        case (_, .answered(.invalid)?): (Strings.CloudWaitlist.rules, Palette.cloudWaitlistBad)
        case (_, .checking?): (Strings.CloudWaitlist.checking(at), Palette.startTextSecondary)
        }
        status.string = text
        status.color = color
        if let reserved, field.text.text != reserved.name { field.text.text = reserved.name }
        primary.isLoading = busy && !joined
        field.text.isEnabled = !joined && !busy
        field.locked = joined
        field.text.rightViewMode = joined ? .always : .never
        for part in [offer, emailButton, xButton, discordButton] as [UIView] { part.isHidden = !joined }
        // Joined with a connection the phone can already use: nothing to
        // set up, the button's room kept empty.
        let offersSetup = !joined || !(connected?() ?? Self.hasUsableConnection(context))
        primary.isHidden = !offersSetup
        primary.title = joined ? Strings.CloudWaitlist.pair : Strings.CloudWaitlist.join
        primary.isEnabled = joined || check == .answered(.available) && Self.isValid(name)
        showWords()
    }

    /// The title and his note: the address, where it is known, in bold at
    /// the note's end, in both states.
    private func showWords() {
        // Kept on one line: no break at its @ or dots.
        let address = email.map { $0.trimmingCharacters(in: .whitespaces) }.flatMap { $0.isEmpty ? nil : $0 }
            .map { $0.replacingOccurrences(of: ".", with: "\u{2060}.\u{2060}").replacingOccurrences(of: "@", with: "\u{2060}@\u{2060}") }
        titleLabel.string = reserved == nil ? Strings.CloudWaitlist.title : Strings.CloudWaitlist.joinedTitle
        bodyLabel.decoration = { text in
            StartGalleryView.noOrphan(text)
            guard let address else { return }
            let range = (text.string as NSString).range(of: address)
            guard range.location != NSNotFound else { return }
            text.enumerateAttribute(.font, in: range) { value, part, _ in
                guard let font = value as? UIFont else { return }
                text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
            }
        }
        bodyLabel.string = address.map(Strings.CloudWaitlist.contact) ?? Strings.CloudWaitlist.body
        relayout()
    }

    // MARK: Reserving

    /// Reserve and join waitlist: the handle, told to the flow, which
    /// makes the server under it.
    private func reserve() {
        let name = handle
        guard Self.isValid(name), reserved == nil, !busy else { return }
        warn(nil)
        driver?.send(.submitted(name))
    }

    /// Joined, the primary button's action: Start's Pair my computer,
    /// over this screen, whose Back comes back here, still signed in.
    private func pairComputer() {
        navigationController?.pushViewController(InstallDesktopViewController(context: context), animated: true)
    }

    /// Why a reserve didn't go through: the API's own words where it has
    /// them (one server per account while waitlisted), else that the
    /// handle isn't held yet.
    static func failure(_ error: any Error, handle: String) -> String {
        if case CloudAccountError.refused(_, _, let message?) = error, !message.isEmpty { return message }
        return Strings.CloudWaitlist.joinFailed(handle)
    }

    // MARK: Waiting

    /// How often a joined waitlist tells the flow it is still in front.
    static var pollInterval: Duration = .seconds(5)

    /// Tells the flow at once, then every `pollInterval` while in front:
    /// nothing waits a whole interval before the first answer. The flow
    /// asks the server when it isn't asking already.
    private func startTicking() {
        guard reserved != nil, ticking == nil, viewIfLoaded?.window != nil else { return }
        ticking = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                if UIApplication.shared.applicationState == .active { driver?.tick(from: self) }
                try? await Task.sleep(for: Self.pollInterval)
            }
        }
    }

    @objc private func foregrounded() {
        guard reserved != nil else { return }
        driver?.tick(from: self)
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // In the keyboard's own animation, where it goes down.
        guard revealsPair, keyboardTop == nil, !scroll.isDragging else { return }
        revealsPair = false
        scroll.contentOffset.y = CloudStageLayout.reveal(primary.frame, viewport: scroll.bounds.height, safeBottom: view.safeAreaInsets.bottom,
                                                         contentHeight: scroll.contentSize.height, offset: scroll.contentOffset.y)
    }

    override var artSide: CGFloat { Self.ticketSide }
    override var letterAnchors: (art: CGRect, title: CGFloat)? { welcome.anchors(in: view, bar: navigationController?.navigationBar) }
    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) {
        ticket.alpha = shown ? 1 : 0
        ticket.setLayoutFrame(art)
    }

    /// The parts at `width`, the room the letter leaves them `room` tall.
    /// The group's room is kept whether or not it shows, so joining moves
    /// nothing; with the keyboard up (only ever before joining) it isn't,
    /// so Reserve stays close under the field.
    private func layout(width: CGFloat, room: CGFloat = 0) -> CloudWaitlistLayout {
        let label = signature.measurable.size(fitting: .greatestFiniteMagnitude)
        return CloudWaitlistLayout(
            width: width, room: room,
            signature: CGSize(width: label.width.rounded(.up), height: TextStyles.cloudWaitlistNote.lineHeight ?? label.height),
            field: CloudField.height,
            status: max(Self.statusLine, status.string.isEmpty ? 0 : status.measurable.height(fitting: width)),
            offer: offer.measurable.height(fitting: width),
            email: CloudWaitlistLayout.emailWidth(label: emailButton.labelSize.width),
            keepsOffer: reserved != nil || keyboardTop == nil
        )
    }

    override func contentHeight(width: CGFloat) -> CGFloat { layout(width: width).height }

    override func layoutContent() {
        let frames = layout(width: content.bounds.width, room: content.bounds.height)
        picture.setLayoutFrame(frames.picture)
        signature.setLayoutFrame(frames.signature)
        field.setLayoutFrame(frames.field)
        status.setLayoutFrame(frames.status)
        offer.setLayoutFrame(frames.offer)
        emailButton.setLayoutFrame(frames.email)
        xButton.setLayoutFrame(frames.x)
        discordButton.setLayoutFrame(frames.discord)
    }
}

/// A glass button on the gradient, the field's glass: Email me, its glyph
/// and words, or a round one with only a mark (X, Discord), in the
/// gradient's ink (`CloudWaitlistLayout.button`).
final class CloudWaitlistButton: UIControl {
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let glyph: UIImageView
    private let title: StyledLabel?

    init(glyph image: UIImage, title: String) {
        glyph = UIImageView(image: image)
        self.title = StyledLabel(style: TextStyles.cloudWaitlistButton, color: Palette.startText, lines: 1)
        self.title?.string = title
        super.init(frame: .zero)
        setUp()
        accessibilityLabel = title
    }

    init(glyph image: UIImage, label: String) {
        glyph = UIImageView(image: image)
        title = nil
        super.init(frame: .zero)
        setUp()
        accessibilityLabel = label
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func setUp() {
        glass.clipsToBounds = true
        glass.layer.cornerRadius = CloudWaitlistLayout.Metrics.button / 2
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        glyph.contentMode = .center
        glyph.tintColor = UIColor(Palette.startText)
        isAccessibilityElement = true
        accessibilityTraits = .button
        for view in [glass, glyph, title].compactMap({ $0 }) as [UIView] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
    }

    /// Its words on one line, as measured; zero for a round one.
    var labelSize: CGSize {
        guard let title else { return .zero }
        let size = title.measurable.size(fitting: .greatestFiniteMagnitude)
        return CGSize(width: size.width.rounded(.up), height: TextStyles.cloudWaitlistButton.lineHeight ?? size.height)
    }

    override var isHighlighted: Bool {
        didSet { for view in [glyph, title].compactMap({ $0 }) as [UIView] { view.alpha = isHighlighted ? 0.5 : 1 } }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        let frames = CloudWaitlistLayout.button(bounds, label: labelSize)
        glyph.frame = frames.glyph
        title?.setLayoutFrame(frames.label)
    }
}

/// The joined field's end: "Secured" and the green check
/// (`CloudWaitlistLayout.secured`), sized to fit as its trailing view.
final class CloudWaitlistSecured: UIView {
    private let label = StyledLabel(style: TextStyles.cloudWaitlistButton, color: Palette.success, lines: 1)
    private let check = UIImageView(image: UIImage(systemName: "checkmark.circle.fill",
                                                   withConfiguration: UIImage.SymbolConfiguration(pointSize: CloudWaitlistLayout.Metrics.check)))

    init() {
        super.init(frame: .zero)
        label.string = Strings.CloudWaitlist.secured
        check.contentMode = .center
        check.tintColor = UIColor(Palette.success)
        isAccessibilityElement = true
        accessibilityLabel = Strings.CloudWaitlist.secured
        addSubview(label)
        addSubview(check)
        frame.size = layout.size
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var layout: (size: CGSize, label: CGRect, check: CGRect) {
        let size = label.measurable.size(fitting: .greatestFiniteMagnitude)
        return CloudWaitlistLayout.secured(label: CGSize(width: size.width.rounded(.up), height: TextStyles.cloudWaitlistButton.lineHeight ?? size.height))
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout.size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = layout
        label.setLayoutFrame(frames.label)
        check.frame = frames.check
    }
}

/// X's and Discord's marks, Ionicons' `logo-x` and `logo-discord` (as
/// Android draws them), their outlines in the font's 512 units.
enum CloudWaitlistLogo {
    case x, discord

    private var outline: String {
        switch self {
        case .x:
            "M37 408L32 416L99 416L166 415L223 334Q280 252 280.5 252Q281 252 353 334L425 416L445 416L465 416L459 409Q454 403 378 317Q304 232 301 229L299 226L389 98Q479 -31 479.5 -31.5Q480 -32 413 -32L347 -32L286 55Q225 142 224.5 142Q224 142 148 55L71 -32L52 -32Q46 -32 42 -32Q38 -32 35 -32Q32 -32 33 -32Q33 -31 119.5 67.5Q206 166 206 167Q206 168 124 285Q43 401 37 408ZM284 194Q284 194 284 194L147 387L116 387Q107 387 101.5 386.5Q96 386 92.5 386Q89 386 88 386Q87 386 87 386Q87 385 226 190Q226 190 365 -4L396 -4L426 -4L424 -2Q421 2 284 194Z"
        case .discord:
            "M86 430Q91 432 255.5 431.5Q420 431 427 429Q452 423 462 396L464 390L464 171L464 -48L462 -46Q356 51 356 51Q355 51 356 48.5Q357 46 358.5 41Q360 36 361 30Q368 9 368 8Q368 8 327 8Q286 8 228 8Q88 8 84 10Q62 17 53 34Q49 43 48.5 62Q48 81 48 219.5Q48 358 48.5 376.5Q49 395 53 404Q63 425 86 430ZM220 318Q218 320 212 319Q210 318 204 317Q181 314 157 298Q151 294 148 288Q119 231 116 166L116 154L120 149Q143 122 184 118L190 118L198 127Q206 137 206 137.5Q206 138 202 139Q181 145 167 161L164 165L177 159Q229 132 284 140Q318 145 345 161Q351 165 351.5 164.5Q352 164 345 158Q332 146 310 138Q308 137 321 123L325 118L333 119Q368 122 390 145Q397 152 398 154.5Q399 157 398 170Q396 192 392 213Q384 250 368 285L364 294L356 299Q330 316 302 319Q295 319 294 317L293 315L301 312Q318 306 330 300Q348 290 350 287Q351 286 342 290Q317 302 286 307Q277 308 257 308Q224 308 197 301Q179 296 163 288Q161 287 161 287Q174 301 210 313L220 317ZM202 227Q212 232 222 228Q234 222 236 207.5Q238 193 228 184Q221 177 212 177Q197 177 191 191Q185 201 188.5 212Q192 223 202 227ZM291 228Q291 228 291 228Q295 230 300 230Q320 230 324.5 209.5Q329 189 311 180Q302 175 292.5 178.5Q283 182 278 192Q273 203 278 215Q282 223 291 228Z"
        }
    }

    /// The mark `side` points square, as a template image, the em box's
    /// baseline where Ionicons puts it.
    func image(side: CGFloat) -> UIImage {
        let path = CGMutablePath()
        let scale = side / 512
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * scale, y: (448 - y) * scale) }
        let scanner = Scanner(string: outline)
        scanner.charactersToBeSkipped = .whitespaces
        func number() -> CGFloat { CGFloat(scanner.scanDouble() ?? 0) }
        while !scanner.isAtEnd, let command = scanner.scanCharacter() {
            switch command {
            case "M": path.move(to: point(number(), number()))
            case "L": path.addLine(to: point(number(), number()))
            case "Q":
                let control = point(number(), number())
                path.addQuadCurve(to: point(number(), number()), control: control)
            case "Z": path.closeSubpath()
            default: break
            }
        }
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            context.cgContext.addPath(path)
            context.cgContext.fillPath(using: .winding)
        }.withRenderingMode(.alwaysTemplate)
    }
}
#endif
