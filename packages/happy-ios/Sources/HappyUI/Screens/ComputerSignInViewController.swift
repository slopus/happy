#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A computer's request to be signed in (`SignInRequestLink`), read by the
/// scanner, typed into Enter link or opened as an app link: the phone
/// approves it for the server onboarding just set up, the one whose
/// onboarding chat is open, or the Happy Cloud server open here; where that
/// isn't certain, the person picks (`Found`). The step claims the request (`ComputerSignIn`), verified
/// against the scanned key, and shows the computer's name, what it runs
/// and four emoji derived on the phone, with They don't match and They
/// match side by side, neither leading. They match asks the cluster for the computer's grant with the
/// server's own session and hands it to the relay; then Finish on your
/// computer, where the person confirms the account. In onboarding the step
/// goes away at once instead, and the walk goes on. They don't
/// match, Cancel and anything else that puts it away while it still
/// waits cancel the request. With no server open it claims nothing and
/// says so. Status template, as Confirm on your computer.
final class ComputerSignInViewController: CloudStageViewController {
    enum Stage: Equatable {
        case claiming
        case confirming(ComputerSignIn.Request)
        case approving
        case done
        case rejected
        case failed(String)
    }

    /// A server this phone can sign the computer in to.
    struct Server {
        let connection: String
        /// The server as the person knows it, with what tells it from
        /// another that reads the same (`ComputerSignIn.names`).
        let name: String
        let bearer: ComputerSignIn.Bearer
        var intent: ComputerSignIn.Intent?
    }

    /// The servers a code scanned outside setup may be for, and the one it
    /// goes to unless the person picks another; `chosen` nil: they must pick.
    /// `unlisted`: a server being set up isn't signed in to here, so isn't one.
    struct Found {
        var servers: [Server]
        var chosen: Server?
        var unlisted = false
        /// What accounts that read the same are called, none of them open:
        /// said, never to be picked. `openFirst`: the code is for one of those.
        var unclear: [String] = []
        var openFirst = false
    }

    private let signIn: ComputerSignIn
    private var bearer: ComputerSignIn.Bearer?
    private var connection: String?
    /// The server as the person knows it, for what goes wrong with it.
    private var serverName: String
    /// Finds the servers of a code scanned outside setup, whose they are
    /// `servers` then; nil for setup's own, which is for one server.
    private let find: (@MainActor () async -> Found)?
    private var servers: [Server] = []
    private var unlisted = false
    private var unclear: [String] = []
    private var openFirst = false
    /// Only an approval from the last onboarding step has a driver.
    private let onboarding: OnboardingDriver?
    /// The onboarding handoff the grant asks for without a driver (the
    /// onboarding chat's computer step): the server chooses pair or inference.
    private var intent: ComputerSignIn.Intent?
    /// The server it joins, or that one must be picked: a menu of `servers`.
    private let serverButton = UIButton(configuration: .plain())
    private let computer = CloudStageViewController.bodyLabel("")
    private let emoji = PairingEmojiLabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var work: Task<Void, Never>?
    /// Opened from the onboarding chat's setup card, for this gate: the
    /// sheet `pairing_confirm`; nil sends nothing.
    var analyticsGate: AnalyticsEvent.OnboardingGate?

    private func used(_ control: AnalyticsEvent.Control) {
        guard let analyticsGate else { return }
        Analytics.shared.controlUsed(control, on: .pairingConfirm, gate: analyticsGate)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if analyticsGate != nil { Analytics.shared.screenViewed(.pairingConfirm) }
    }

    private(set) var stage: Stage = .claiming {
        didSet { show() }
    }
    /// The computer the request named, once claimed.
    private(set) var computerName: String?

    /// The step in a navigation of its own, full screen, for the
    /// connection `connection` (nil: none open). `whileActive` false keeps
    /// the approval going for a connection that isn't the open one.
    static func flow(_ link: SignInRequestLink, connection: String?, context: AppContext, onboarding: OnboardingDriver? = nil,
                     intent: ComputerSignIn.Intent? = nil, whileActive: Bool = true) -> CloudNavigationController {
        let connections = context.account.agentConnections
        let server = connection.flatMap(connections.server(for:))
        let name = connection.flatMap(OnboardingCache.title) ?? server.flatMap(OnboardingCache.title) ?? HappyCloud.handle(server: server) ?? HappyCloud.name
        let step = ComputerSignInViewController(connections.computerSignIn(link), bearer: connection.flatMap { connections.cloudBearer(for: $0, whileActive: whileActive) },
                                                connection: connection, serverName: name, context: context, onboarding: onboarding, intent: intent)
        return navigation(step)
    }

    private static func navigation(_ step: ComputerSignInViewController) -> CloudNavigationController {
        let navigation = CloudNavigationController(rootViewController: step)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }

    /// The step for a code scanned outside setup: its server is found, or
    /// the person picks it, before anything is approved.
    static func flow(_ link: SignInRequestLink, context: AppContext) -> CloudNavigationController {
        let connections = context.account.agentConnections
        // None to sign it in to: said at once, and nothing claimed.
        guard connections.usable.contains(where: { connections.cloudBearer(for: $0.id) != nil }) else { return flow(link, connection: nil, context: context) }
        let step = ComputerSignInViewController(connections.computerSignIn(link), bearer: nil, connection: nil, serverName: HappyCloud.name, context: context,
                                                find: { await found(context) })
        return navigation(step)
    }

    /// The servers this phone can sign a computer in to, the likeliest
    /// first (`ComputerSignIn.server`). A chat's is asked for the chat's
    /// handoff, as its own card asks.
    private static func found(_ context: AppContext) async -> Found {
        var chats: [CloudServer]?
        let owner = context.account.cloudDirectory?.entry(for: CloudScreens.account)?.id
        if let account = CloudScreens.account {
            chats = try? await CloudScreens.inTime(HappyCloud.name, limit: .seconds(5)) { try await account.home() }.servers.filter { $0.onboardingChatOpen == true }
        }
        let connections = context.account.agentConnections
        let members = await members(connections)
        let open: String? = if case .agentConnection(let shown) = context.account.state { shown.id } else { nil }
        let kept = connections.usable.filter { connections.cloudBearer(for: $0.id) != nil }
        func inChat(_ each: AgentConnection) -> Bool {
            guard let membership = connections.membership(for: each.id) else {
                return owner == nil && chats?.contains { $0.origin == connections.server(for: each.id) ?? each.server } == true
            }
            return membership.accountID == owner && chats?.contains { $0.id == membership.serverID } == true
        }
        // A chat on a shared server may belong to a different member from
        // the connection currently open. Only its own membership can sign in.
        let candidates = chats?.isEmpty == false ? kept.filter { inChat($0) } : kept
        let chosen = ComputerSignIn.server(among: candidates, open: open, chats: chats?.map { $0.origin ?? $0.url })
        // Named among every one saved: one signed out or waiting can still be taken for another.
        let saved = connections.accounts.filter { HappyCloud.isCloud(connections.server(for: $0.id) ?? $0.server) }
        let names = Dictionary(uniqueKeysWithValues: zip(saved.map(\.id), ComputerSignIn.names(saved.map { each in
            let origin = connections.server(for: each.id) ?? each.server
            let handle = HappyCloud.handle(server: origin) ?? each.name
            // A chat's server may have no name of its own yet: as Your servers lists it, with its handle where two are.
            let name = inChat(each) ? Strings.CloudOnboardingChat.listedTitle + ((chats?.count ?? 0) > 1 ? " · \(handle)" : "") : OnboardingCache.title(each.id) ?? origin.flatMap(OnboardingCache.title) ?? handle
            return (name, origin ?? each.id, members[each.id])
        })))
        let offers = ComputerSignIn.offers(names.map { ($0, $1) }, open: kept.contains { $0.id == open } ? open : nil)
        let servers = kept.compactMap { each -> Server? in
            guard offers.offered.contains(each.id), let name = names[each.id] else { return nil }
            let chat = inChat(each)
            // Picked for being the open account, it is only while it stays so.
            let asOpen = each.id == offers.openOne
            guard let bearer = connections.cloudBearer(for: each.id, whileActive: asOpen || each.id == open && !chat) else { return nil }
            return Server(connection: each.id, name: asOpen ? Strings.ComputerSignIn.openAccount(name) : name, bearer: bearer, intent: chat ? .pair : nil)
        }
        // One that reads like the open account is left out: the open one is offered for that name.
        let taken = offers.openOne.flatMap { names[$0] }
        let unclear = kept.filter { !offers.offered.contains($0.id) && names[$0.id] != taken }
        let first = servers.first { $0.connection == chosen }
        return Found(servers: (first.map { [$0] } ?? []) + servers.filter { $0.connection != chosen }, chosen: first,
                     unlisted: chats?.contains { chat in !candidates.contains { $0.server == chat.origin } } == true,
                     unclear: Set(unclear.compactMap { names[$0.id] }).sorted(), openFirst: unclear.contains { $0.id == chosen })
    }

    /// Who each sign-in is where one server has several here, by connection:
    /// every member's name is kept with each connection to the server, so
    /// any one of them that was open here names them all.
    private static func members(_ connections: AgentConnections) async -> [String: String] {
        var names: [String: String] = [:]
        for (_, here) in Dictionary(grouping: connections.accounts.filter { $0.server != nil }, by: \.server) where here.count > 1 {
            var people: [String: TeamUser] = [:]
            for each in here { people.merge(await connections.syncEngine(for: each.id)?.keptTeammates() ?? [:]) { known, _ in known } }
            for each in here {
                let name = connections.userId(for: each.id).flatMap { people[$0]?.name.trimmingCharacters(in: .whitespacesAndNewlines) }
                if let name, !name.isEmpty { names[each.id] = name }
            }
        }
        return names
    }

    init(_ signIn: ComputerSignIn, bearer: ComputerSignIn.Bearer?, connection: String?, serverName: String, context: AppContext,
         onboarding: OnboardingDriver? = nil, intent: ComputerSignIn.Intent? = nil, find: (@MainActor () async -> Found)? = nil) {
        self.signIn = signIn
        self.find = find
        self.intent = intent
        self.bearer = bearer
        self.connection = connection
        self.serverName = serverName
        self.onboarding = onboarding
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: Text.title, body: Text.body, primary: Text.match, secondary: Text.cancel, secondaryDisplay: .filled, play: .still)
        // The answers are equal pills; Cancel, Close and Done stand alone on the bottom line.
        pairsAnswers = true
        keepsActionRoom = false
        secondary?.glass = .regular
        // Each takes the other's words too, so one over the other they are one width.
        primary.titles = [Text.match, Text.noMatch, Text.done]
        secondary?.titles = [Text.match, Text.noMatch, Text.cancel, Text.close]
    }

    deinit { work?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "computer-sign-in"
        // Its own actions are the only ways out: nothing in the bar.
        navigationItem.rightBarButtonItem = nil
        navigationItem.hidesBackButton = true
        primary.accessibilityIdentifier = "computer-sign-in-match"
        secondary?.accessibilityIdentifier = "computer-sign-in-secondary"
        primary.action = { [weak self] in self?.primaryTapped() }
        secondary?.onTap = { [weak self] in self?.secondaryTapped() }
        computer.accessibilityIdentifier = "computer-sign-in-computer"
        emoji.accessibilityIdentifier = "computer-sign-in-emoji"
        spinner.color = StartViewController.Colors.text
        content.addSubview(computer)
        content.addSubview(emoji)
        content.addSubview(serverButton)
        content.addSubview(spinner)
        serverButton.accessibilityIdentifier = "computer-sign-in-server"
        serverButton.showsMenuAsPrimaryAction = true
        guard bearer != nil || find != nil else {
            // Nothing claimed: another phone, signed in to a server, may still take it.
            Analytics.shared.computerSignInFailed(nil, connection: nil)
            stage = .failed(Strings.ComputerSignIn.noServer)
            return
        }
        show()
        start()
    }

    private func start() {
        work = Task { [weak self, signIn, find] in
            do {
                if let find {
                    let found = await find()
                    try Task.checkCancellation()
                    guard let self else { return }
                    guard !found.servers.isEmpty else {
                        // Nothing is claimed, so the computer's code stays good.
                        Analytics.shared.computerSignInFailed(nil, connection: nil)
                        stage = .failed(found.unclear.isEmpty ? Strings.ComputerSignIn.noServer : Strings.ComputerSignIn.openFirst)
                        return
                    }
                    (servers, unlisted, unclear, openFirst) = (found.servers, found.unlisted, found.unclear, found.openFirst)
                    if let chosen = found.chosen { choose(chosen) }
                }
                let request = try await signIn.claim()
                self?.computerName = request.computer.name
                self?.stage = .confirming(request)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                self?.fail(error, claimed: false)
            }
        }
    }

    /// The server it is approved for, until They match.
    func choose(_ server: Server) {
        switch stage {
        case .claiming, .confirming: break
        case .approving, .done, .rejected, .failed: return
        }
        (connection, serverName, bearer, intent) = (server.connection, server.name, server.bearer, server.intent)
        show()
    }

    /// What `serverButton` says and lists.
    private func showServer() {
        typealias Text = Strings.ComputerSignIn
        let several = servers.count > 1 || !unclear.isEmpty || bearer == nil
        var configuration = UIButton.Configuration.plain()
        var title = AttributedString(bearer != nil ? Text.server(serverName) : openFirst ? Text.openFirst : unlisted ? Text.unlistedServer : Text.chooseServer)
        // The step's own face, at the person's text size, as its labels are.
        let style = TextStyles.cloudProviderButton
        title.font = (traitCollection.textEnvironment.map { style.scaled($0.scale) } ?? style).font
        let centred = NSMutableParagraphStyle()
        centred.alignment = .center
        title.paragraphStyle = centred
        configuration.contentInsets = .init(top: 8, leading: 0, bottom: 8, trailing: 0)
        configuration.attributedTitle = title
        configuration.titleAlignment = .center
        configuration.baseForegroundColor = UIColor(Palette.startText)
        configuration.image = several ? UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)) : nil
        configuration.imagePlacement = .trailing
        configuration.imagePadding = 6
        serverButton.configuration = configuration
        serverButton.isUserInteractionEnabled = several
        serverButton.menu = UIMenu(children: servers.map { server in
            UIAction(title: server.name, state: server.connection == connection ? .on : .off) { [weak self] _ in self?.choose(server) }
        } + unclear.map { UIAction(title: $0, subtitle: Text.openFirst, attributes: .disabled) { _ in } })
    }

    private func primaryTapped() {
        switch stage {
        case .confirming(let request):
            used(.pairEmojiMatch)
            approve(request)
        case .done:
            used(.done)
            dismiss(animated: true)
        default: break
        }
    }

    private func secondaryTapped() {
        switch stage {
        case .confirming(let request):
            used(.pairEmojiMismatch)
            let signIn = signIn
            Task { await signIn.reject(request) }
            stage = .rejected
        case .claiming:
            used(.cancel)
            giveUp()
            dismiss(animated: true)
        case .approving: break
        case .done, .rejected, .failed:
            used(.close)
            dismiss(animated: true)
        }
    }

    /// They match: the grant, then the relay.
    private func approve(_ request: ComputerSignIn.Request) {
        guard let bearer else { return }
        guard Date() < request.expiresAt else { return fail(ComputerSignIn.Failure.expired, claimed: true) }
        stage = .approving
        work = Task { [weak self, signIn, onboarding] in
            do {
                if let onboarding {
                    try await onboarding.approve(signIn, request: request, bearer: bearer) { [weak self] in
                        guard let self, case .failed = stage, navigationController?.presentingViewController != nil else { return }
                        dismiss(animated: true)
                    }
                    self?.dismiss(animated: true)
                } else if let intent = self?.intent {
                    do {
                        _ = try await signIn.approve(request, bearer: bearer, onboarding: intent)
                    } catch ComputerSignIn.Failure.invalid {
                        // A server that doesn't take the handoff for this grant: a plain one.
                        _ = try await signIn.approve(request, bearer: bearer)
                    }
                    self?.stage = .done
                } else {
                    try await signIn.approve(request, bearer: bearer)
                    self?.stage = .done
                }
            } catch is CancellationError {
            } catch {
                self?.fail(error, claimed: true)
            }
        }
    }

    /// Says what went wrong; a request this phone still holds is let go.
    private func fail(_ error: Error, claimed: Bool) {
        let failure = error as? ComputerSignIn.Failure ?? .invalid
        // Unverified was cancelled already; nothing else is claimed before the claim answered.
        if claimed, failure != .unverified {
            let signIn = signIn
            Task { await signIn.cancel() }
        }
        Analytics.shared.computerSignInFailed(failure, connection: connection)
        stage = .failed(Strings.ComputerSignIn.failed(failure, server: serverName))
    }

    /// Put away by anything else (a newer link in its place, say) while
    /// still waiting: the relay is told, as Cancel tells it.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if navigationController?.isBeingDismissed == true || navigationController?.presentingViewController == nil { giveUp() }
    }

    /// Stops waiting; a request still claimed for this scan is cancelled once.
    private func giveUp() {
        switch stage {
        case .claiming, .confirming:
            let signIn = signIn
            Task { await signIn.cancel() }
            stage = .rejected
        case .approving, .done, .rejected, .failed: break
        }
        work?.cancel()
    }

    private func show() {
        guard isViewLoaded else { return }
        typealias Text = Strings.ComputerSignIn
        spinner.isHidden = false
        switch stage {
        case .claiming, .approving:
            computer.string = ""
            emoji.string = ""
            spinner.startAnimating()
        case .confirming(let request):
            spinner.stopAnimating()
            computer.string = Text.computer(request.computer)
            emoji.string = request.emoji.joined(separator: " ")
            emoji.accessibilityLabel = Text.emojiLabel + request.emoji.joined(separator: ", ")
        case .done, .rejected, .failed:
            spinner.stopAnimating()
            computer.string = ""
            emoji.string = ""
        }
        switch stage {
        case .claiming: (titleLabel.string, bodyLabel.string) = (Text.title, Text.body)
        case .confirming: (titleLabel.string, bodyLabel.string) = (Text.title, Text.body)
        case .approving: (titleLabel.string, bodyLabel.string) = (Text.title, Text.approving)
        case .done: (titleLabel.string, bodyLabel.string) = (Text.doneTitle, Text.doneBody(serverName))
        case .rejected: (titleLabel.string, bodyLabel.string) = (Text.rejectedTitle, Text.rejected)
        case .failed(let reason): (titleLabel.string, bodyLabel.string) = (Text.failedTitle, reason)
        }
        let confirming = if case .confirming = stage { true } else { false }
        serverButton.isHidden = !confirming || servers.isEmpty
        if !serverButton.isHidden { showServer() }
        // Never approved for a server the person hasn't seen: with none chosen, They match waits.
        primary.isEnabled = !confirming || bearer != nil
        primary.isHidden = !(confirming || stage == .done)
        primary.title = stage == .done ? Text.done : Text.match
        // Neither answer leads; Done does.
        primary.glass = stage == .done ? nil : .regular
        for button in [stage == .done ? nil : primary, secondary] { button?.label.color = Palette.startText }
        secondary?.isHidden = stage == .done
        secondary?.title = switch stage {
        case .confirming: Text.noMatch
        case .claiming, .approving: Text.cancel
        case .done, .rejected, .failed: Text.close
        }
        secondary?.isEnabled = stage != .approving
        relayout()
    }

    // MARK: Layout

    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let fits = CGSize(width: width, height: .greatestFiniteMagnitude)
        let name = computer.string.isEmpty ? 0 : computer.sizeThatFits(fits).height
        let words = emoji.string.isEmpty ? 0 : emoji.sizeThatFits(fits).height
        let server = serverButton.isHidden ? 0 : max(44, serverButton.systemLayoutSizeFitting(
            CGSize(width: width, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height)
        return [
            .init(height: name, gap: 0),
            .init(height: words, gap: name > 0 ? 12 : 0),
            .init(height: server, gap: server > 0 ? 12 : 0),
            .init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        computer.setLayoutFrame(frames[0])
        emoji.setLayoutFrame(frames[1])
        serverButton.setLayoutFrame(frames[2])
        spinner.setLayoutFrame(frames[3])
    }
}
#endif
