#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Happy Desktop's request to sign in to Happy Cloud, read on a phone
/// signed in to the same server (`DesktopSignInLink`): the scanner's, a
/// link's, or Pair my computer's after Setup Desktop. The pairing screen
/// (`AgentPairingView`) in its own words: Link your computer, "Sign <its
/// name> in to @server", and the four emoji Happy Cloud gave both devices
/// (`DesktopSignIn.preview`), with Don't match and They match, equal and
/// neither chosen. Only They match approves, once; Don't match approves
/// nothing and closes. What it shows comes from the account's own server,
/// never from the code.
///
/// Approved, the server's Setup Desktop is answered and the server opens
/// over this step, as any server on the phone does (`CloudScreens.open`).
/// The phone's own onboarding is untouched: the computer walks its own.
/// An approval whose answer was lost is never sent again (a repeat
/// answers 404): the person is told to look at the computer.
final class DesktopSignInViewController: UIViewController {
    enum Stage: Equatable {
        case loading
        case asking([String])
        case approving([String])
        case failed(String)
    }

    private let context: AppContext
    private let link: DesktopSignInLink
    let screen = AgentPairingView(words: PairingWords(
        connecting: Strings.DesktopSignIn.checking, hint: Strings.DesktopSignIn.hint, waiting: Strings.DesktopSignIn.approving,
        back: Strings.DesktopSignIn.close))
    private var connection: String?
    private var preview: DesktopSignIn?
    private var work: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var heading = ""
    private(set) var stage: Stage = .loading {
        didSet { show() }
    }
    #if DEBUG
    /// Shown as given and never loaded: the harness's screenshots.
    var staged: (Stage, String)?
    #endif

    static func flow(_ link: DesktopSignInLink, context: AppContext) -> CloudNavigationController {
        let navigation = CloudNavigationController(rootViewController: DesktopSignInViewController(link, context: context))
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }

    init(_ link: DesktopSignInLink, context: AppContext) {
        self.link = link
        self.context = context
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        work?.cancel()
        expiry?.cancel()
    }

    override func loadView() { view = screen }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "desktop-signin"
        screen.bar = { [weak self] in self?.navigationController?.navigationBar }
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        navigationItem.hidesBackButton = true
        screen.accept.onTap = { [weak self] in self?.approve() }
        screen.decline.onTap = { [weak self] in self?.close() }
        #if DEBUG
        if let staged { heading = staged.1; stage = staged.0; return }
        #endif
        show()
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        #if DEBUG
        if staged != nil { return }
        #endif
        guard work == nil, preview == nil, connection == nil else { return }
        chooseAccount()
    }

    private func show() {
        guard isViewLoaded else { return }
        switch stage {
        case .loading: screen.show(.connecting, name: heading)
        case .asking(let emoji): screen.show(.asking(emoji: emoji), name: heading)
        case .approving(let emoji): screen.show(.pairing(emoji: emoji), name: heading)
        case .failed(let reason): screen.show(.ended(reason), name: heading)
        }
    }

    /// The account that approves: the one open, when it can; the only one
    /// that can; or the person's choice. None: nothing to approve with.
    private func chooseAccount() {
        let connections = context.account.agentConnections
        let accounts = connections.desktopSignInAccounts
        if let account = accounts.first(where: { $0.id == connections.activeID }) ?? (accounts.count == 1 ? accounts.first : nil) {
            return load(account.id)
        }
        guard !accounts.isEmpty else { return stage = .failed(Strings.DesktopSignIn.noAccount) }
        let chooser = UIAlertController(title: Strings.DesktopSignIn.choose, message: nil, preferredStyle: .alert)
        for account in accounts {
            guard let handle = HappyCloud.handle(server: account.server) else { continue }
            chooser.addAction(UIAlertAction(title: "\(account.name) · \(handle)", style: .default) { [weak self] _ in self?.load(account.id) })
        }
        chooser.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { [weak self] _ in self?.close() })
        present(chooser, animated: true)
    }

    private func load(_ id: String) {
        connection = id
        stage = .loading
        work = Task { [weak self, link, connections = context.account.agentConnections] in
            do {
                let preview = try await connections.previewDesktopSignIn(link, on: id)
                guard let self, !Task.isCancelled else { return }
                ask(preview)
            } catch {
                guard !Task.isCancelled else { return }
                self?.fail(error)
            }
        }
    }

    private func ask(_ preview: DesktopSignIn) {
        self.preview = preview
        heading = Strings.DesktopSignIn.heading(computer: preview.computerName, server: HappyCloud.handle(preview.serverName))
        stage = .asking(preview.emoji)
        expiry = Task { [weak self] in
            while preview.expiresAt > Date() {
                do { try await Task.sleep(for: .seconds(min(60, max(0, preview.expiresAt.timeIntervalSinceNow)))) } catch { return }
            }
            guard let self, case .asking = stage else { return }
            fail(DesktopSignIn.Failure.expired)
        }
    }

    /// They match: approved once, never again here.
    private func approve() {
        guard case .asking(let emoji) = stage, let preview else { return }
        expiry?.cancel()
        stage = .approving(emoji)
        work = Task { [weak self, connections = context.account.agentConnections] in
            do { try await connections.approveDesktopSignIn(preview) }
            catch {
                self?.fail(error)
                return
            }
            await self?.approved(preview.connection)
        }
    }

    /// The server that approved opens over this step.
    private func approved(_ id: String) async {
        do { try await CloudScreens.open(id, context: context, from: self) }
        catch { dismissFlow() }
    }

    private func fail(_ error: any Error) {
        expiry?.cancel()
        stage = .failed(Strings.DesktopSignIn.failed(error as? DesktopSignIn.Failure ?? .unavailable))
    }

    /// Don't match, Close, or Cancel: nothing approved, the step goes.
    private func close() {
        work?.cancel()
        expiry?.cancel()
        if case .approving = stage { return }
        dismissFlow()
    }

    private func dismissFlow() {
        guard let navigation = navigationController, navigation.presentingViewController != nil else { return }
        navigation.dismiss(animated: true)
    }
}

#if DEBUG
extension DesktopSignInViewController {
    /// The step in one state with nothing asked of any server, for the
    /// harness's screenshots (`-cloudScreen desktopSignIn -cloudName …`):
    /// `loading`, `asking`, `approving`, `expired`, `unconfirmed` or `none`.
    static func preview(_ stage: String, context: AppContext) -> DesktopSignInViewController? {
        let value = String(repeating: "A", count: 43)
        guard let link = DesktopSignInLink(DesktopSignInLink.prefix + value + "." + value) else { return nil }
        let step = DesktopSignInViewController(link, context: context)
        let emoji = ["🦊", "🌵", "🚲", "🍋"]
        let heading = Strings.DesktopSignIn.heading(computer: "Alex’s MacBook Pro", server: "@acme")
        step.staged = switch stage {
        case "asking": (.asking(emoji), heading)
        case "approving": (.approving(emoji), heading)
        case "expired": (.failed(Strings.DesktopSignIn.failed(.expired)), "")
        case "unconfirmed": (.failed(Strings.DesktopSignIn.failed(.unconfirmed)), "")
        case "none": (.failed(Strings.DesktopSignIn.noAccount), "")
        default: (.loading, "")
        }
        return step
    }
}
#endif
#endif
