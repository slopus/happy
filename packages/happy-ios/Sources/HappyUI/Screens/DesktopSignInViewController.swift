#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What a desktop sign-in asks for, on glass over the gradient as the
/// lists' rows are: the computer that asked, the account that would sign
/// in there and its server (`DesktopSignInCardLayout`). It keeps three
/// rows' room from the start, with a spinner in it while the request is
/// read, so the rows arrive in place. The account's row opens the
/// accounts to choose from where there is something to choose
/// (`onSwitchAccount`).
final class DesktopSignInCard: UIView {
    struct Details: Equatable {
        var computer: String
        var account: String
        var server: String
    }

    private final class Row: UIControl {
        let name = StyledLabel(style: TextStyle(.regular, size: 17, lineHeight: 22, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                               color: Palette.startTextSecondary, lines: 1)
        // Up to three lines: a long computer name or email is read whole.
        let value = StyledLabel(style: TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                color: Palette.startText, lines: 3, alignment: .right)
        let chevron = UIImageView(image: UIImage(systemName: "chevron.forward", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)))
        let separator = UIView()

        init(_ title: String, identifier: String) {
            super.init(frame: .zero)
            name.string = title
            value.lineBreakMode = .byTruncatingMiddle
            chevron.tintColor = UIColor(Palette.startTextSecondary).withAlphaComponent(0.6)
            chevron.contentMode = .center
            separator.backgroundColor = UIColor(Palette.startText).withAlphaComponent(0.12)
            for view in [name, value, chevron, separator] as [UIView] {
                view.isUserInteractionEnabled = false
                addSubview(view)
            }
            isAccessibilityElement = true
            accessibilityLabel = title
            accessibilityIdentifier = identifier
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool {
            didSet { backgroundColor = isHighlighted ? UIColor(Palette.startText).withAlphaComponent(0.08) : nil }
        }
    }

    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let computer = Row(Strings.DesktopSignIn.computer, identifier: "desktop-signin-computer")
    private let account = Row(Strings.DesktopSignIn.account, identifier: "desktop-signin-account")
    private let server = Row(Strings.DesktopSignIn.server, identifier: "desktop-signin-server")
    private var rows: [Row] { [computer, account, server] }

    /// nil: nothing to show (the request isn't read yet, or it couldn't be).
    var details: Details? {
        didSet {
            guard details != oldValue else { return }
            for (row, value) in zip(rows, [details?.computer, details?.account, details?.server]) {
                row.value.string = Self.wrapping(value ?? "")
                // Read out as it is, without the places it may wrap at.
                row.accessibilityValue = value
            }
            apply()
        }
    }
    /// The request is being read: the card with its spinner, no rows.
    var isLoading = false {
        didSet { if isLoading != oldValue { apply() } }
    }
    /// The account's row is a button that says this; nil, it is a line as the others.
    var onSwitchAccount: (() -> Void)? {
        didSet { apply() }
    }

    /// `text` with leave to wrap after an `@` or a dot inside it, so an
    /// email or a host name too long for one line breaks between its
    /// parts, not in the middle of a word.
    static func wrapping(_ text: String) -> String {
        var out = ""
        for (index, character) in text.enumerated() {
            out.append(character)
            if character == "@" || character == ".", index > 0, index < text.count - 1 { out.append("\u{200B}") }
        }
        return out
    }

    init() {
        super.init(frame: .zero)
        glass.clipsToBounds = true
        glass.layer.cornerRadius = DesktopSignInCardLayout.Metrics.radius
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        clipsToBounds = true
        layer.cornerRadius = DesktopSignInCardLayout.Metrics.radius
        layer.cornerCurve = .continuous
        spinner.color = StartViewController.Colors.text
        spinner.hidesWhenStopped = true
        for row in rows { addSubview(row) }
        addSubview(spinner)
        account.addAction(UIAction { [weak self] _ in self?.onSwitchAccount?() }, for: .touchUpInside)
        accessibilityIdentifier = "desktop-signin-card"
        apply()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func apply() {
        let shown = details != nil
        alpha = shown || isLoading ? 1 : 0
        if isLoading && !shown { spinner.startAnimating() } else { spinner.stopAnimating() }
        for row in rows {
            row.isHidden = !shown
            row.isUserInteractionEnabled = false
            row.accessibilityTraits = .staticText
            row.accessibilityHint = nil
            row.chevron.isHidden = true
        }
        if shown, onSwitchAccount != nil {
            account.isUserInteractionEnabled = true
            account.accessibilityTraits = .button
            account.accessibilityHint = Strings.DesktopSignIn.change
            account.chevron.isHidden = false
        }
        setNeedsLayout()
    }

    private func layout(width: CGFloat) -> DesktopSignInCardLayout {
        DesktopSignInCardLayout(width: width, items: rows.map {
            .init(label: $0.name.measurable, value: $0.value.measurable, opens: !$0.chevron.isHidden)
        }, pixel: 1 / max(1, traitCollection.displayScale))
    }

    /// Three one-line rows at the person's text size: its room before the values are known.
    var steadyHeight: CGFloat {
        DesktopSignInCardLayout.height(rows: rows.count, line: computer.value.lineHeight)
    }

    /// As tall as its rows are at `width`, never less than its steady
    /// room; nothing where there is nothing to show, so a step that says
    /// why not has the room for its words.
    func height(width: CGFloat) -> CGFloat {
        guard details != nil else { return isLoading ? steadyHeight : 0 }
        return max(steadyHeight, layout(width: width).height)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
        let layout = layout(width: bounds.width)
        for (index, (row, frames)) in zip(rows, layout.rows).enumerated() {
            row.setLayoutFrame(frames.frame)
            let origin = frames.frame.origin
            row.name.setLayoutFrame(frames.label.offsetBy(dx: -origin.x, dy: -origin.y))
            row.value.setLayoutFrame(frames.value.offsetBy(dx: -origin.x, dy: -origin.y))
            row.chevron.setLayoutFrame(frames.chevron.offsetBy(dx: -origin.x, dy: -origin.y))
            row.separator.isHidden = index == 0
            if index > 0 { row.separator.frame = layout.separators[index - 1].offsetBy(dx: -origin.x, dy: -origin.y) }
        }
    }
}

/// Happy Desktop asked to sign in to Happy Cloud by showing a code, and
/// this phone read it (`DesktopSignInLink`): the step that says who would
/// be signed in where, and waits for Approve. A Status step
/// (docs/full-screen-steps.md): the TV, a one-line title, a line, and the
/// request on a card (`DesktopSignInCard`), with Approve alone at the
/// bottom and Cancel in the bar, where the sign-in before it has Close:
/// the one button under the card is the one that signs the computer in,
/// and the step fits the smallest phone without scrolling. Nothing is
/// approved before Approve is tapped on what the card
/// shows, and what it shows comes from the account's own server, never
/// from the code.
///
/// Approved, there is nothing more to say here and no step that says so:
/// the server that approved opens at once, as any server on the phone
/// does (`CloudScreens.open`), over this step. Its setup is the
/// computer's to walk now (`SetupWait`), so while its onboarding isn't
/// finished it opens on Continue setup on your computer, which opens the
/// server by itself once it is; a server already set up opens on its
/// home. Approve spins until then, for no longer than the server takes to
/// say which (3 seconds at most), and nothing is approved twice: the
/// request is posted once, and after it only the server's onboarding is
/// read.
///
/// The card keeps its room while the request is read, and every state's
/// title is one line, so reading, asking and approving all sit in the
/// same places. The account's row switches the account where
/// the answer wasn't the one meant. The line over the card is the
/// warning: a code proves nothing about who shows it, so only one on the
/// person's own computer is approved, never a link someone sent.
///
/// A code that is over (expired, used, unusable) offers the scanner for a
/// new one, read on the same step with the same account: someone who
/// signed up on the way here need not find the scanner again.
///
/// One request belongs to one presentation. If Cloud needs to sign in,
/// its navigation retains this step until a server is ready to open.
/// Closing or replacing the presentation drops the request with it. The
/// server signed in to on the way stays on the phone either way, as any
/// server joined does, and Cancel opens it with nothing approved and
/// nothing held: Happy Desktop's session is checked against the phone's,
/// so nothing here ever signs the phone out of it.
final class DesktopSignInViewController: CloudStageViewController {
    /// What the step shows; `details` beside it are the request as last read.
    enum Stage: Equatable {
        /// `approving` lasts from Approve until the server opens over the step.
        case loading, confirm, approving
        case failed(DesktopSignIn.Failure)
    }

    private var link: DesktopSignInLink
    private let card = DesktopSignInCard()
    /// The Happy Cloud step this was scanned from (Your servers), if any.
    private weak var under: UIViewController?
    /// Happy Cloud's sign-in ran here, in the app's one connect flow: the
    /// steps under this (`under`) lost it, and get it back if this closes
    /// with nothing opened.
    private var tookFlow = false
    private weak var chooser: UIAlertController?
    /// Cancel, in the bar: closes the step with nothing approved.
    private(set) lazy var cancel = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.finish() })
    private var connection: String?
    private var signedInHere = false
    private var work: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var finished = false
    /// Shown as given and never loaded: the harness's screenshots.
    private var staged: (Stage, DesktopSignInCard.Details?)?
    private(set) var stage: Stage = .loading
    var details: DesktopSignInCard.Details? { card.details }

    /// `over` is the screen the code was read on.
    static func flow(_ link: DesktopSignInLink, context: AppContext, over: UIViewController? = nil) -> CloudNavigationController {
        let step = DesktopSignInViewController(link, context: context)
        if let over, CloudScreens.driver(for: context).shows(over) { step.under = over }
        let navigation = CloudNavigationController()
        navigation.desktopSignIn = step
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let connections = context.account.agentConnections
        let accounts = connections.desktopSignInAccounts
        if let account = accounts.first(where: { $0.id == connections.activeID }) ?? (accounts.count == 1 ? accounts.first : nil) {
            step.connection = account.id
            navigation.setViewControllers([step], animated: false)
        } else if accounts.isEmpty {
            step.signIn(in: navigation)
        } else {
            navigation.setViewControllers([step], animated: false)
        }
        return navigation
    }

    private init(_ link: DesktopSignInLink, context: AppContext) {
        self.link = link
        let copy = Strings.DesktopSignIn.self
        super.init(context: context, scene: .tv, title: copy.title, body: copy.checking, primary: copy.approve)
        // Every state is centred as the question is, whatever its line says.
        steadyBody = copy.body
        // The warning's second sentence, heavier and in the title's ink.
        bodyLabel.decoration = { text in
            let range = (text.string as NSString).range(of: copy.bodyWarning)
            guard range.location != NSNotFound, let font = text.attribute(.font, at: range.location, effectiveRange: nil) as? UIFont else { return }
            text.addAttributes([.font: UIFont(name: FontFace.semiBold.rawValue, size: font.pointSize) ?? font,
                                .foregroundColor: UIColor(Palette.startText)], range: range)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "desktop-signin"
        primary.accessibilityIdentifier = "desktop-signin-action"
        cancel.accessibilityIdentifier = "desktop-signin-cancel"
        content.addSubview(card)
        if let staged { show(staged.0, details: staged.1) } else { show(.loading, details: nil) }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard staged == nil, work == nil, !finished else { return }
        if let connection { load(connection) } else { chooseAccount() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if !CloudScreens.isShown(self) { stop() }
    }

    // MARK: What it shows

    override func contentHeight(width: CGFloat) -> CGFloat { card.height(width: width) }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { card.steadyHeight }
    override func layoutContent() { card.setLayoutFrame(content.bounds) }

    /// One state of the step: its words, the card, and which actions it
    /// offers. What the actions do is set by whoever shows it.
    private func show(_ stage: Stage, details: DesktopSignInCard.Details?) {
        self.stage = stage
        let copy = Strings.DesktopSignIn.self
        card.details = details
        card.isLoading = stage == .loading
        // Switching is offered while the question stands, not once it is being answered or is.
        let switches = stage == .confirm || stage == .failed(.rateLimited) || stage == .failed(.unavailable)
        card.onSwitchAccount = switches ? { [weak self] in self?.chooseAccount() } : nil
        primary.isLoading = stage == .approving
        primary.isEnabled = stage != .loading
        navigationItem.leftBarButtonItem = cancel
        // Nothing is left to cancel once Approve is tapped.
        cancel.isEnabled = stage != .approving
        switch stage {
        case .loading:
            titleLabel.string = copy.title
            bodyLabel.string = copy.checking
            primary.title = copy.approve
        case .confirm, .approving:
            titleLabel.string = copy.title
            bodyLabel.string = copy.body
            primary.title = copy.approve
        case .failed(let failure):
            titleLabel.string = copy.failed(failure)
            bodyLabel.string = copy.reason(failure)
            switch failure {
            case .expired, .invalid: primary.title = copy.rescan
            case .forbidden, .signInRequired: primary.title = copy.change
            case .rateLimited, .unavailable: primary.title = copy.retry
            }
        }
        if isViewLoaded { relayout() }
    }

    // MARK: The request

    private func stop() {
        work?.cancel(); work = nil
        expiry?.cancel(); expiry = nil
        primary.onTap = nil
    }

    private func signIn(in navigation: CloudNavigationController) {
        stop()
        let welcome = CloudScreens.first(context: context)
        tookFlow = under != nil
        let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self, weak navigation] _ in
            guard let navigation else { return }
            // Read first: the navigation's is the only hold on this step while the sign-in shows.
            let returns = self?.returnsFlow
            navigation.desktopSignIn = nil
            Self.close(navigation, then: returns)
        })
        close.accessibilityIdentifier = "cloud-close"
        welcome.navigationItem.leftBarButtonItem = close
        navigation.setViewControllers([welcome], animated: navigation.viewIfLoaded?.window != nil)
    }

    /// Gives the app's connect flow back to the Happy Cloud step this was
    /// scanned from, when the sign-in here took it and nothing was opened:
    /// that step's list is read again and answers taps as before. nil when
    /// there is nothing to give back.
    private var returnsFlow: (@MainActor () -> Void)? {
        guard tookFlow else { return nil }
        return { [weak under, context] in
            guard let under, CloudScreens.isShown(under) else { return }
            CloudScreens.driver(for: context).begin(inPlaceOf: under)
        }
    }

    /// Puts the presentation away, then `then`.
    private static func close(_ navigation: UINavigationController, then: (@MainActor () -> Void)?) {
        guard navigation.presentingViewController != nil else { then?(); return }
        navigation.dismiss(animated: true) { then?() }
    }

    /// Called instead of switching the root out from under the pending
    /// confirmation. Opening this connection waits for Approve or Cancel.
    /// The step comes in once nothing is moving in the navigation (a push
    /// still under way, a sheet going), as the flow's own screens do.
    func resume(on id: String, in navigation: CloudNavigationController) {
        guard navigation.desktopSignIn === self, !navigation.isBeingDismissed else { return }
        connection = id
        signedInHere = true
        CloudScreens.whenStill(navigation) { [weak self, weak navigation] in
            guard let self, let navigation, navigation.desktopSignIn === self, !navigation.isBeingDismissed,
                  navigation.topViewController !== self else { return }
            navigation.setViewControllers([self], animated: true)
        }
    }

    private func chooseAccount() {
        guard let navigation = navigationController as? CloudNavigationController else { return }
        let chooser = UIAlertController(title: Strings.DesktopSignIn.choose, message: nil, preferredStyle: .alert)
        // A code that ran out while this was open is over: choosing asks nothing more.
        for account in context.account.agentConnections.desktopSignInAccounts {
            guard let handle = HappyCloud.handle(server: account.server) else { continue }
            chooser.addAction(UIAlertAction(title: "\(account.name) · \(handle)", style: .default) { [weak self] _ in
                guard let self, !finished else { return }
                load(account.id)
            })
        }
        chooser.addAction(UIAlertAction(title: Strings.DesktopSignIn.another, style: .default) { [weak self, weak navigation] _ in
            guard let self, !finished, let navigation else { return }
            signIn(in: navigation)
        })
        // Cancelled with nothing chosen yet, there is nothing to go back to.
        chooser.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { [weak self] _ in
            if self?.connection == nil { self?.finish() }
        })
        self.chooser = chooser
        present(chooser, animated: true)
    }

    private func load(_ id: String) {
        stop()
        connection = id
        show(.loading, details: nil)
        work = Task { [weak self, link, connections = context.account.agentConnections] in
            do {
                let preview = try await connections.previewDesktopSignIn(link, on: id)
                guard !Task.isCancelled else { return }
                self?.confirm(preview)
            } catch {
                if !Task.isCancelled { self?.problem(error) }
            }
        }
    }

    private func shown(_ preview: DesktopSignIn) -> DesktopSignInCard.Details {
        .init(computer: preview.computerName, account: preview.accountLabel, server: HappyCloud.handle(preview.serverName))
    }

    private func confirm(_ preview: DesktopSignIn) {
        guard preview.expiresAt > Date() else { return problem(DesktopSignIn.Failure.expired) }
        show(.confirm, details: shown(preview))
        primary.onTap = { [weak self] in self?.approve(preview) }
        expiry = Task { [weak self] in
            while preview.expiresAt > Date() {
                do { try await Task.sleep(for: .seconds(min(60, max(0, preview.expiresAt.timeIntervalSinceNow)))) }
                catch { return }
            }
            if !Task.isCancelled { self?.problem(DesktopSignIn.Failure.expired) }
        }
    }

    private func approve(_ preview: DesktopSignIn) {
        guard stage == .confirm, !finished, navigationController?.topViewController === self, CloudScreens.isShown(self) else { return }
        guard preview.expiresAt > Date() else { return problem(DesktopSignIn.Failure.expired) }
        stop()
        show(.approving, details: shown(preview))
        work = Task { [weak self, connections = context.account.agentConnections] in
            // Posted once. Only a failure of this request comes back to the
            // step; nothing after it is read as one, or asks again.
            do { try await connections.approveDesktopSignIn(preview) }
            catch {
                if !Task.isCancelled { self?.problem(error) }
                return
            }
            guard let self, !Task.isCancelled else { return }
            await approved()
        }
    }

    /// Approved: the server that approved opens over this step, with no
    /// step of its own. It was marked to wait for the computer's setup
    /// (`AgentConnections.approveDesktopSignIn`); it is asked once whether
    /// that is over, so it opens on the wait or on its home, and opens
    /// either way when it doesn't say in time. Approve keeps spinning
    /// until it does.
    private func approved() async {
        finished = true
        expiry?.cancel(); expiry = nil
        guard let navigation = navigationController as? CloudNavigationController, let connection else { return }
        await Session.session(for: connection, context: context)?.onboarding.hold()
        // Put away meanwhile, it opens nothing; the server stays marked for when it is opened.
        guard !Task.isCancelled, navigation.viewControllers.contains(self) else { return }
        navigation.desktopSignIn = nil
        let returns = returnsFlow
        // Not this step's work: opening takes the step away, which ends that.
        Task { [context] in
            do { try await CloudScreens.open(connection, context: context, from: self) }
            catch { Self.close(navigation, then: returns) }
        }
    }

    private func problem(_ error: any Error) {
        stop()
        let failure = error as? DesktopSignIn.Failure ?? .unavailable
        if failure == .signInRequired, let navigation = navigationController as? CloudNavigationController {
            return signIn(in: navigation)
        }
        // A request that can be tried again is still on its card; one that is over isn't.
        let over = failure == .expired || failure == .invalid || failure == .forbidden
        show(.failed(failure), details: over ? nil : details)
        if failure == .expired || failure == .invalid {
            // Nothing is left to choose an account for.
            chooser?.dismiss(animated: true)
            finished = true
            primary.onTap = { [weak self] in self?.rescan() }
            return
        }
        primary.onTap = { [weak self] in
            guard let self, let connection else { return }
            if failure == .forbidden { chooseAccount() } else { load(connection) }
        }
    }

    /// The scanner, for the new code Happy Desktop shows after one that
    /// is over: read here, for the account already chosen. Any other code
    /// says what this step reads; closing the scanner changes nothing.
    private func rescan() {
        guard finished, presentedViewController == nil else { return }
        Task { [weak self] in
            guard let self, let text = await HappyScan.read(from: self, explanation: Strings.Scanner.explanation) else { return }
            guard case .desktopSignIn(let link) = HappyScan.route(text, intent: .connect, context: context) else {
                return Alerts.show(Strings.DesktopSignIn.otherCodeTitle, Strings.DesktopSignIn.otherCode, on: self)
            }
            guard finished, navigationController?.topViewController === self else { return }
            self.link = link
            finished = false
            if let connection { load(connection) } else { chooseAccount() }
        }
    }

    private func finish() {
        stop()
        finished = true
        guard let navigation = navigationController as? CloudNavigationController else { return }
        navigation.desktopSignIn = nil
        let returns = returnsFlow
        guard signedInHere, let connection else { return Self.close(navigation, then: returns) }
        Task {
            do { try await CloudScreens.open(connection, context: context, from: self) }
            catch { Self.close(navigation, then: returns) }
        }
    }
}

#if DEBUG
extension DesktopSignInViewController {
    /// The step in one state with nothing asked of any server, for the
    /// harness's screenshots (`-cloudScreen desktopSignIn…`): `stage` is
    /// `loading`, `confirm`, `long` (names that need two lines),
    /// `approving`, `expired`, `invalid`, `forbidden`, `offline` or
    /// `busy`.
    static func preview(_ stage: String, context: AppContext) -> DesktopSignInViewController? {
        let value = String(repeating: "A", count: 43)
        guard let link = DesktopSignInLink(DesktopSignInLink.prefix + value + "." + value) else { return nil }
        let step = DesktopSignInViewController(link, context: context)
        let details = DesktopSignInCard.Details(computer: "Alex’s MacBook Pro", account: "Alex Rivera", server: "@acme")
        let long = DesktopSignInCard.Details(computer: "Alexandria-Rivera-MacBook-Pro-16.local", account: "alexandria.rivera@globex-labs.example.com", server: "@globex-labs-research")
        step.staged = switch stage {
        case "confirm": (.confirm, details)
        case "long": (.confirm, long)
        case "approving": (.approving, details)
        case "expired": (.failed(.expired), nil)
        case "invalid": (.failed(.invalid), nil)
        case "forbidden": (.failed(.forbidden), nil)
        case "offline": (.failed(.unavailable), details)
        case "busy": (.failed(.rateLimited), details)
        default: (.loading, nil)
        }
        return step
    }
}
#endif
#endif
