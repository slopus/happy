#if canImport(UIKit)
import HappyCore
import UIKit

/// Does the onboarding chat's setup steps for its cards, on the server the
/// person is setting up, and says where each stands between the chat's
/// reads. The chat sends nothing for a step: the host completes or skips
/// its gate the usual way, and the chat's next read says what became of it.
@MainActor
protocol SetupStepHost: AnyObject {
    /// Each known step now, by its gate's ID: working once the person
    /// started it here, done or skipped as soon as the server says so
    /// (another device included), and whether it is required.
    var live: [String: SetupStepLive] { get }
    /// `live` changed.
    var changed: (() -> Void)? { get set }
    /// A control of `card` was pressed, with the chat's screen to present over.
    func perform(_ action: SetupStepAction, on card: SetupStepCard, from screen: UIViewController)
    /// The look the person picked in the chat: saved as the server's theme setting.
    func keep(_ look: OnboardingChatInput.Look)
    /// The chat is on screen and in front (`true`), or it no longer is:
    /// the host hears of the server's gates only in between.
    func setWatching(_ watching: Bool)
}

extension SetupStepHost {
    func keep(_ look: OnboardingChatInput.Look) {}
    func setWatching(_ watching: Bool) {}
}

extension CloudScreens {
    /// Makes the host for a server's chat, by its ID. Nil until the app
    /// connects to the server while it chats; fixtures set their own.
    static var makeStepHost: (@MainActor (CloudServer) -> (any SetupStepHost)?)?
}
#endif

#if canImport(UIKit)
import SafariServices

/// The setup steps done for real, on the server the person is setting up:
/// each card's action is its gate's own flow (the scanner and the
/// computer's sign-in it approves, the provider sheet, a plugin's sign-in
/// in the browser, an invite's link in the share sheet), and skipping is
/// `POST /v0/onboarding/gates/{id}/skip`. It reads `/v0/onboarding`
/// when the server says a gate changed (`OnboardingWatch`: its own event
/// stream to the server, open while the chat is on screen), so a step
/// finished on another device turns done here too, and after each action
/// here; never on a timer. It tells the chat nothing: the chat's server
/// sees the same gates and writes the person's item itself.
@MainActor
final class ClientStepHost: NSObject, SetupStepHost, @MainActor SFSafariViewControllerDelegate {
    private(set) var live: [String: SetupStepLive] = [:]
    var changed: (() -> Void)?
    private let client: AgentClient
    private let context: AppContext
    /// The server's handle, as the provider sheet names it.
    private let handle: String
    private var onboarding: Onboarding?
    /// What the person started here and hasn't finished or stopped: by gate, or `plugins:<id>`.
    private var started: Set<String> = []
    /// The person did their part and the server hasn't seen the rest yet (a
    /// computer approved, not signed in yet): by gate.
    private var waiting: Set<String> = []
    /// The phone's connection to the server, which signs a computer in; its settings keep the theme.
    private let connection: String?
    private let engine: SyncEngine?
    /// How long a card waits on the computer before it is the person's again.
    static var patience: Duration = .seconds(120)
    /// Hears the server's gates change. The phone is signed in to the
    /// chat's server but hasn't opened it, so no engine of its holds a
    /// stream: this one is the host's own, closed before the server opens.
    private var watch: OnboardingWatch?
    private var browser: (page: SFSafariViewController, key: String)?
    /// The computer approved for a step, by its key: its card names it.
    private var computers: [String: String] = [:]

    init(client: AgentClient, context: AppContext, handle: String, connection: String? = nil, engine: SyncEngine? = nil) {
        self.client = client
        self.context = context
        self.handle = handle
        self.connection = connection
        self.engine = engine
        super.init()
        watch = OnboardingWatch(client: client) { [weak self] in await self?.read() }
    }

    func setWatching(_ watching: Bool) {
        if watching { watch?.start() } else { watch?.stop() }
    }

    private static func key(_ card: SetupStepCard) -> String { card.focus.map { card.step + ":" + $0 } ?? card.step }

    func read() async {
        guard let answer = try? await client.onboarding() else { return }
        take(answer)
    }

    private func take(_ answer: Onboarding?) {
        if let answer { onboarding = answer }
        // What the server sees done is waited on no more.
        waiting = waiting.filter { key in onboarding?.gates.first { $0.id == key }.map { $0.status != .done && $0.status != .skipped } ?? true }
        var next = onboarding?.setupLive(started: started, waiting: waiting) ?? [:]
        // The computer by its name: waited for, connecting once Happy Desktop has signed in
        // with the grant (the handoff says so), then linked, until the chat's own words say more.
        let handoff = onboarding?.desktopHandoff
        let connecting = handoff?.pairRedeemed == true || handoff?.desktop == true || handoff?.state == .desktop || handoff?.state == .paired
        for (key, name) in computers {
            switch next[key]?.phase {
            case .done(let label)? where label.isEmpty: next[key]?.phase = .done(Strings.SetupSteps.linked(name))
            case .waiting?: next[key]?.note = connecting ? Strings.SetupSteps.connecting(name) : Strings.SetupSteps.waitingFor(name)
            default: break
            }
        }
        // A step this server's gate doesn't itemise (a plugin it doesn't name) still shows it was started.
        for key in started where next[key] == nil {
            let gate = next[String(key.prefix { $0 != ":" })]
            if gate?.phase == .pending || gate == nil { next[key] = SetupStepLive(phase: .working, required: gate?.required ?? false) }
        }
        guard next != live else { return }
        live = next
        changed?()
    }

    private func begin(_ key: String) { started.insert(key); take(nil) }
    private func end(_ key: String) { started.remove(key); take(nil) }

    /// The person's part is done: the card waits on the server, for a while.
    /// Its gate is read every few seconds meanwhile, besides what the event
    /// stream says: a stream that drops or never opened must not leave the
    /// card waiting when the computer has signed in (Kirill, 2026-12-19).
    private func wait(_ key: String) {
        started.remove(key)
        waiting.insert(key)
        take(nil)
        Task { [weak self] in
            let until = ContinuousClock.now + Self.patience
            while ContinuousClock.now < until {
                try? await Task.sleep(for: Self.recheck)
                guard let self, waiting.contains(key) else { return }
                await read()
            }
            guard let self, waiting.remove(key) != nil else { return }
            take(nil)
        }
    }
    /// How often a waiting card's gate is read.
    static var recheck: Duration = .seconds(3)

    func keep(_ look: OnboardingChatInput.Look) {
        guard let engine else { return }
        ThemeController.choose(look.choice, onlyThisDevice: nil, engine: engine, in: context)
    }

    func perform(_ action: SetupStepAction, on card: SetupStepCard, from screen: UIViewController) {
        let key = Self.key(card)
        switch action {
        case .skip:
            Task { [weak self, client] in
                let answer = try? await client.skipOnboardingGate(card.step)
                // Refused (a required step): what the server says now shows instead.
                if let answer { self?.take(answer) } else { await self?.read() }
            }
        case .cancel:
            if let browser, browser.key == key { browser.page.dismiss(animated: true); self.browser = nil }
            end(key)
        case .more:
            guard card.kind == .inference else { return }
            Task { await self.providers(from: screen, key: key, chatGPT: false) }
        case .primary:
            guard !started.contains(key) else { return }
            switch card.kind {
            case .computer: Task { await self.scan(from: screen, key: key) }
            case .inference: Task { await self.providers(from: screen, key: key, chatGPT: true) }
            case .github: connect("github", key: key, from: screen)
            case .gitlab: connect("gitlab", key: key, from: screen)
            case .plugins:
                // The first plugin the gate still needs.
                guard let gate = onboarding?.gates.first(where: { $0.id == card.step }), case .plugins(let plugins) = gate.kind,
                      let next = plugins.plugins.first(where: { $0.required && !$0.active }) ?? plugins.plugins.first(where: { !$0.active }) else { return }
                connect(next.id, key: key, from: screen)
            case .teammates: Task { await self.invite(from: screen, key: key) }
            case .other: break
            }
        }
    }

    /// The scanner over the chat. The colorful H a new Happy Desktop shows
    /// is its sign-in request: the person approves it for this server, and
    /// the card then waits until the server sees the computer (the gate
    /// turns done when Desktop has signed in and paired). Any other code
    /// goes where every scan sends it.
    private func scan(from screen: UIViewController, key: String) async {
        begin(key)
        guard let reading = await HappyScan.read(from: screen) else { return end(key) }
        guard case .request(let link) = reading else {
            _ = await HappyScan.open(reading, intent: .addAccount, context: context, on: screen)
            await read()
            return end(key)
        }
        // The grant is the chat's computer step: its handoff makes Happy Desktop open the
        // server and join it as a computer, which is what turns the gate done.
        let flow = ComputerSignInViewController.flow(link, connection: connection, context: context, intent: .pair)
        guard let approval = flow.viewControllers.first as? ComputerSignInViewController else { return end(key) }
        var presenter = screen
        while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
        await withCheckedContinuation { shown in presenter.present(flow, animated: true) { shown.resume() } }
        // Until its screen closes, or the person has approved: then it goes at once, as in
        // onboarding's own step, and the card says the rest (connecting, then linked).
        while flow.presentingViewController != nil, approval.stage != .done { try? await Task.sleep(for: .milliseconds(150)) }
        if approval.stage == .done {
            computers[key] = approval.computerName
            wait(key)
            if flow.presentingViewController != nil, !flow.isBeingDismissed { flow.dismiss(animated: true) }
            await read()
            return
        }
        await read()
        end(key)
    }

    /// ChatGPT's sign-in in the browser, at once; or the other ways to
    /// connect AI (Claude, API keys, Happy Inference where the server
    /// offers it), each its own provider sheet as the AI step's.
    private func providers(from screen: UIViewController, key: String, chatGPT: Bool) async {
        begin(key)
        guard let listing = try? await client.cloudProviderListing() else { return end(key) }
        let destinations = CloudProvider.Destination.allCases
        let rows = ProviderRow.rows(offer: listing.offer ?? .everything, destinations: destinations, listed: listing.providers, custom: 0)
        func open(_ listed: ProviderRow, plan: Bool) async {
            let row = await ChatGPTSignIn.offered(listed, client: client)
            guard !row.ways.isEmpty, screen.presentedViewController == nil else { return end(key) }
            let sheet = OnboardingProviderSheetViewController(client: client, row: row, destinations: destinations, server: handle) { [weak self] _ in
                Task { await self?.read() }
            }
            sheet.startPrivatePlan = plan && row.ways.contains(.plan)
            sheet.gate = .inference
            screen.present(sheet.inSheet(), animated: true)
            end(key)
        }
        if chatGPT, let row = rows.first(where: { $0.provider == .chatGPT }) { return await open(row, plan: true) }
        guard !rows.isEmpty else { return end(key) }
        let chooser = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        for row in rows where !chatGPT || row.provider != .chatGPT {
            chooser.addAction(UIAlertAction(title: Strings.CloudOnboarding.Provider.name(row.provider), style: .default) { _ in
                Task { await open(row, plan: false) }
            })
        }
        chooser.addAction(UIAlertAction(title: Strings.SetupSteps.cancel, style: .cancel) { [weak self] _ in self?.end(key) })
        chooser.popoverPresentationController?.sourceView = screen.view
        screen.present(chooser, animated: true)
    }

    /// The plugin's own sign-in in the browser, over the chat: an
    /// installation still waiting for its sign-in is used again.
    private func connect(_ plugin: String, key: String, from screen: UIViewController) {
        begin(key)
        Task { [weak self, client] in
            do {
                let catalog = try? await client.pluginCatalog()
                let method = plugin == "github" ? OnboardingGate.Plugins.githubSignIn
                    : catalog?.plugin(plugin)?.authMethods.first(where: { if case .oauth = $0 { true } else { false } })?.id
                guard let method else { throw CancellationError() }
                let id: String
                if let waiting = catalog?.installations(of: plugin).first(where: { $0.status != .active })?.id { id = waiting } else { id = try await client.installPlugin(plugin).id }
                let url = try await client.connectPluginInstallation(id, method: method)
                guard let self, started.contains(key) else { return }
                let page = SFSafariViewController(url: url)
                page.dismissButtonStyle = .close
                page.delegate = self
                browser = (page, key)
                screen.present(page, animated: true)
            } catch {
                self?.end(key)
            }
        }
    }

    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        guard let browser, browser.page === controller else { return }
        self.browser = nil
        // Back from the browser: what the server says now, then the card is the person's again if it isn't done.
        Task { await self.read(); self.end(browser.key) }
    }

    /// An invite's link in the share sheet.
    private func invite(from screen: UIViewController, key: String) async {
        begin(key)
        defer { end(key) }
        guard let invite = try? await client.invite(email: nil), let link = invite.link.flatMap(URL.init(string:)) else { return }
        let sheet = UIActivityViewController(activityItems: [link], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = screen.view
        screen.present(sheet, animated: true)
        await read()
    }
}
#endif
