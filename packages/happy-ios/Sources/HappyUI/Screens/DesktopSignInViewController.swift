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
/// request on a card (`DesktopSignInCard`), with Approve and Cancel at the
/// bottom. Nothing is approved before Approve is tapped on what the card
/// shows, and what it shows comes from the account's own server, never
/// from the code.
///
/// The card keeps its room while the request is read and after it fails,
/// and every state's title is one line, so reading, asking, approving and
/// the answer all sit in the same places. The account's row switches the
/// account where the answer wasn't the one meant.
///
/// One request belongs to one presentation. If Cloud needs to sign in,
/// its navigation retains this step until a server is ready to open.
/// Closing or replacing the presentation drops the request with it.
final class DesktopSignInViewController: CloudStageViewController {
    /// What the step shows; `details` beside it are the request as last read.
    enum Stage: Equatable {
        case loading, confirm, approving, approved
        case failed(DesktopSignIn.Failure)
    }

    private let link: DesktopSignInLink
    private let card = DesktopSignInCard()
    private var connection: String?
    private var signedInHere = false
    private var work: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var finished = false
    /// Shown as given and never loaded: the harness's screenshots.
    private var staged: (Stage, DesktopSignInCard.Details?)?
    private(set) var stage: Stage = .loading
    var details: DesktopSignInCard.Details? { card.details }

    static func flow(_ link: DesktopSignInLink, context: AppContext) -> CloudNavigationController {
        let step = DesktopSignInViewController(link, context: context)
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
        super.init(context: context, scene: .tv, title: copy.title, body: copy.checking,
                   primary: copy.approve, secondary: Strings.Common.cancel)
        // Every state is centred as the question is, whatever its line says.
        steadyBody = copy.body
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "desktop-signin"
        primary.accessibilityIdentifier = "desktop-signin-action"
        secondary?.accessibilityIdentifier = "desktop-signin-cancel"
        secondary?.onTap = { [weak self] in self?.finish() }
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
        secondary?.isEnabled = stage != .approving
        secondary?.isHidden = false
        switch stage {
        case .loading:
            titleLabel.string = copy.title
            bodyLabel.string = copy.checking
            primary.title = copy.approve
        case .confirm, .approving:
            titleLabel.string = copy.title
            bodyLabel.string = copy.body
            primary.title = copy.approve
        case .approved:
            titleLabel.string = copy.approved
            bodyLabel.string = copy.done
            primary.title = copy.finish
            secondary?.isHidden = true
        case .failed(let failure):
            titleLabel.string = copy.failed(failure)
            bodyLabel.string = copy.reason(failure)
            switch failure {
            case .expired, .invalid:
                primary.title = Strings.Common.ok
                secondary?.isHidden = true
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
        let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak navigation] _ in
            guard let navigation else { return }
            navigation.desktopSignIn = nil
            navigation.dismiss(animated: true)
        })
        close.accessibilityIdentifier = "cloud-close"
        welcome.navigationItem.leftBarButtonItem = close
        navigation.setViewControllers([welcome], animated: navigation.viewIfLoaded?.window != nil)
    }

    /// Called instead of switching the root out from under the pending
    /// confirmation. Opening this connection waits for Done or Cancel.
    func resume(on id: String, in navigation: CloudNavigationController) {
        guard navigation.desktopSignIn === self, !navigation.isBeingDismissed else { return }
        connection = id
        signedInHere = true
        navigation.setViewControllers([self], animated: true)
    }

    private func chooseAccount() {
        guard let navigation = navigationController as? CloudNavigationController else { return }
        let chooser = UIAlertController(title: Strings.DesktopSignIn.choose, message: nil, preferredStyle: .alert)
        for account in context.account.agentConnections.desktopSignInAccounts {
            guard let handle = HappyCloud.handle(server: account.server) else { continue }
            chooser.addAction(UIAlertAction(title: "\(account.name) · \(handle)", style: .default) { [weak self] _ in self?.load(account.id) })
        }
        chooser.addAction(UIAlertAction(title: Strings.DesktopSignIn.another, style: .default) { [weak self, weak navigation] _ in
            if let navigation { self?.signIn(in: navigation) }
        })
        // Cancelled with nothing chosen yet, there is nothing to go back to.
        chooser.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { [weak self] _ in
            if self?.connection == nil { self?.finish() }
        })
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
            do {
                try await connections.approveDesktopSignIn(preview)
                guard let self, !Task.isCancelled else { return }
                show(.approved, details: details)
                done()
            } catch {
                if !Task.isCancelled { self?.problem(error) }
            }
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
        if failure == .expired || failure == .invalid { return done() }
        primary.onTap = { [weak self] in
            guard let self, let connection else { return }
            if failure == .forbidden { chooseAccount() } else { load(connection) }
        }
    }

    private func done() {
        finished = true
        primary.onTap = { [weak self] in self?.finish() }
    }

    private func finish() {
        stop()
        finished = true
        guard let navigation = navigationController as? CloudNavigationController else { return }
        navigation.desktopSignIn = nil
        guard signedInHere, let connection else { return navigation.dismiss(animated: true) }
        Task {
            do { try await CloudScreens.open(connection, context: context, from: self) }
            catch { navigation.dismiss(animated: true) }
        }
    }
}

#if DEBUG
extension DesktopSignInViewController {
    /// The step in one state with nothing asked of any server, for the
    /// harness's screenshots (`-cloudScreen desktopSignIn…`): `stage` is
    /// `loading`, `confirm`, `long` (names that need two lines),
    /// `approving`, `approved`, `expired`, `forbidden`, `offline` or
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
        case "approved": (.approved, details)
        case "expired": (.failed(.expired), nil)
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
