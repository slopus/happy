#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Does the onboarding chat's setup steps for its cards, on the server the
/// person is setting up, and says where each stands between the chat's
/// reads. The chat sends the awaited card's answer through its own outbox.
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
    func setInferenceCard(_ item: String?)
    /// The step of `card` was done from this phone, for analytics: a step
    /// finished on another device is not the person's answer here.
    func finishedHere(_ card: SetupStepCard) -> Bool
    /// Told what this phone answered the notifications card itself, and when iOS had decided.
    func onNotificationsAnswered(_ told: @escaping (OnboardingStepAnswer, Date) -> Void)
}

extension SetupStepHost {
    func finishedHere(_ card: SetupStepCard) -> Bool { true }
    func onNotificationsAnswered(_ told: @escaping (OnboardingStepAnswer, Date) -> Void) {}
    func keep(_ look: OnboardingChatInput.Look) {}
    func setWatching(_ watching: Bool) {}
    func setInferenceCard(_ item: String?) {}
}

extension CloudScreens {
    /// Makes the host for a server's chat, by its ID. Nil until the app
    /// connects to the server while it chats; fixtures set their own.
    static var makeStepHost: (@MainActor (CloudServer) -> (any SetupStepHost)?)?
}
#endif

#if canImport(UIKit)
import HappyAnalytics
import SafariServices

/// The setup steps done for real, on the server the person is setting up:
/// each card's action is its gate's own flow (the scanner and the
/// computer's sign-in it approves, the provider sheet or a sign-in found on
/// the person's computer imported there, a plugin's sign-in in the browser,
/// an invite's link in the share sheet, the name saved, notifications
/// turned on, Stripe's page for a card or credit in the app's own browser
/// as Add a card and Add credit open it outside the chat), and skipping is
/// `POST /v0/onboarding/gates/{id}/skip`. It reads `/v0/onboarding`
/// when the server says a gate changed (`OnboardingWatch`: its own event
/// stream to the server, open while the chat is on screen), so a step
/// finished on another device turns done here too, and after each action
/// here; while waiting for a computer it also rechecks on a timer.
@MainActor
final class ClientStepHost: NSObject, SetupStepHost, @MainActor SFSafariViewControllerDelegate {
    private(set) var live: [String: SetupStepLive] = [:]
    var changed: (() -> Void)?
    private let client: AgentClient
    private let context: AppContext
    /// The server's name, as the provider sheet says it (`CloudServer.shownTitle`).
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
    /// The page over the chat, for the step `key`; `pays`: Stripe's, so
    /// payments are synced when it closes, as Add a card's are.
    private var browser: (page: SFSafariViewController, key: String, pays: Bool)?
    /// What the person did a step's part of here, by its key: started and not cancelled.
    private var touched: Set<String> = []
    /// The change each step under way is making, by its key, until it ends (`config_ended`).
    private var attempts: [String: ConfigAttempt] = [:]
    /// The computer approved for a step, by its key: its card names it.
    private var computers: [String: String] = [:]
    /// The AI step's finds as its card shows them, and each import asked for here, by `FoundSignIn.id`.
    private var found: [FoundSignIn] = []
    private var imports: [String: FoundSignIn.State] = [:]
    /// One per host, so a repeated Add credit answers the same top-up and page.
    private let visit = UUID().uuidString.lowercased()

    init(client: AgentClient, context: AppContext, handle: String, connection: String? = nil, engine: SyncEngine? = nil) {
        self.client = client
        self.context = context
        self.handle = handle
        self.connection = connection
        self.engine = engine
        super.init()
        if let connection { Analytics.shared.chatSheets(of: self, connection: connection) }
        watch = OnboardingWatch(client: client) { [weak self] in await self?.read() }
        // The server counts the mobileApp step done once this phone reports itself: told now, not only once this
        // server is the open connection.
        context.account.agentConnections.reportEnvironment(to: client)
    }

    private lazy var search = OnboardingInferenceSearch(client: client) { [weak self] in await self?.read() }
    private var inferenceCard: String?
    private var watching = false

    func setInferenceCard(_ item: String?) {
        guard inferenceCard != item else { return }
        inferenceCard = item
        search.update(item: watching ? item : nil, onboarding: onboarding)
    }

    func setWatching(_ watching: Bool) {
        self.watching = watching
        if !watching { search.update(item: nil, onboarding: nil) }
        if watching { watch?.start() } else { watch?.stop() }
        // The chat in front again: consent given meanwhile, on any device, is followed now.
        if watching, let connection { NotificationConsentFollow.follow(connection: connection, client: client) }
    }

    func finishedHere(_ card: SetupStepCard) -> Bool { touched.contains(Self.key(card)) }

    func onNotificationsAnswered(_ told: @escaping (OnboardingStepAnswer, Date) -> Void) {
        guard let connection else { return }
        NotificationConsentFollow.answered[connection] = told
    }

    /// A step's change begins, from its card: in the chat, for its gate, on
    /// the server being set up. One left under way for it is over.
    private func attempt(_ action: AnalyticsEvent.ConfigAction, key: String, gate: AnalyticsEvent.OnboardingGate,
                         provider: AnalyticsEvent.ProviderKind? = nil) -> ConfigAttempt {
        attempts[key]?.cancelled()
        let attempt = Analytics.shared.configStarted(action, on: .step(.interview), provider: provider, gate: gate,
                                                     in: connection.map(EventAccount.connection) ?? .cloudAccount)
        attempts[key] = attempt
        return attempt
    }

    /// A plugin card follows its plugin; any other step (the AI step named for a provider too) its gate.
    private static func key(_ card: SetupStepCard) -> String { card.step == "plugins" ? card.focus.map { card.step + ":" + $0 } ?? card.step : card.step }

    func read() async {
        guard let answer = try? await client.onboarding() else { return }
        take(answer)
    }

    private func take(_ answer: Onboarding?) {
        if let answer {
            // Consent given on another device while the chat shows: followed as it lands.
            if case .notifications(let gate)? = answer.gate("notifications")?.kind, gate.consent == .granted,
               onboarding.map({ if case .notifications(let was)? = $0.gate("notifications")?.kind { was.consent != .granted } else { true } }) ?? true,
               let connection {
                NotificationConsentFollow.follow(connection: connection, client: client, consent: .granted)
            }
            onboarding = answer
            if watching { search.update(item: inferenceCard, onboarding: answer) }
        }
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
        // The AI step's finds: the rows it showed stay, each as its import went; what it
        // imported names its result until the chat's words say more.
        if var ai = next["inference"] {
            found = FoundSignIn.merge(kept: found, now: ai.found.map(\.found), imports: imports)
            ai.found = found
            let used = found.first { $0.state == .imported }
            switch ai.phase {
            case .done(let label) where label.isEmpty: ai.phase = .done(used.map { Strings.SetupSteps.importedResult($0.found) } ?? "")
            case .waiting: ai.note = used.map { Strings.SetupSteps.checking($0.found) }
            default: break
            }
            next["inference"] = ai
        }
        // The app is on this phone: its step is done here, whatever the server has heard yet.
        switch next["mobileApp"]?.phase {
        case .pending?, .working?, .waiting?: next["mobileApp"]?.phase = .done(Strings.SetupSteps.appOnThisPhone)
        case .done(let label)? where label.isEmpty: next["mobileApp"]?.phase = .done(Strings.SetupSteps.appOnThisPhone)
        default: break
        }
        // A step done while its page is open over the chat: the page goes, as the gate screens' do.
        if let browser, case .done? = next[browser.key]?.phase, browser.page.presentingViewController != nil, !browser.page.isBeingDismissed {
            self.browser = nil
            started.remove(browser.key)
            browser.page.dismiss(animated: true)
        }
        // A step this server's gate doesn't itemise (a plugin it doesn't name) still shows it was started.
        for key in started where next[key] == nil {
            let gate = next[String(key.prefix { $0 != ":" })]
            if gate?.phase == .pending || gate == nil { next[key] = SetupStepLive(phase: .working, required: gate?.required ?? false) }
        }
        // A change the server sees made is over, whether or not its page has closed.
        for (key, attempt) in attempts {
            // A plugin the gate doesn't itemise is done with its gate.
            switch (next[key] ?? next[String(key.prefix { $0 != ":" })])?.phase {
            case .done?: attempt.succeeded()
            case .skipped?: attempt.cancelled()
            default: break
            }
            if attempt.isEnded { attempts[key] = nil }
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
            touched.remove(key)
            attempts[key]?.cancelled()
            attempts[key] = nil
            if let browser, browser.key == key { browser.page.dismiss(animated: true); self.browser = nil }
            end(key)
        case .more:
            guard card.kind == .inference else { return }
            touched.insert(key)
            let first = card.lead == nil ? Self.named(card) : nil
            Task { await self.providers(from: screen, key: key, first: first, more: true) }
        case .use(let id):
            use(id, key: key, lead: false)
        case .primary:
            guard !started.contains(key) else { return }
            touched.insert(key)
            switch card.kind {
            case .computer: Task { await self.scan(from: screen, key: key) }
            case .inference:
                // The named provider first: its find imported, else its own sign-in.
                if let lead = card.lead { return use(lead.id, key: key, lead: true) }
                let first = Self.named(card)
                Task { await self.providers(from: screen, key: key, first: first) }
            case .github: connect("github", key: key, from: screen)
            case .gitlab: connect("gitlab", key: key, from: screen)
            case .plugins:
                // The first plugin the gate still needs.
                guard let gate = onboarding?.gates.first(where: { $0.id == card.step }), case .plugins(let plugins) = gate.kind,
                      let next = plugins.plugins.first(where: { $0.required && !$0.active }) ?? plugins.plugins.first(where: { !$0.active }) else { return }
                connect(next.id, key: key, from: screen)
            case .teammates: Task { await self.invite(from: screen, key: key) }
            case .profile: Task { await self.name(from: screen, key: key) }
            // This phone is the app: nothing to do.
            case .mobileApp: break
            case .notifications: Task { await self.notifications(from: screen, key: key) }
            case .paymentMethod:
                pay(key: key, action: .paymentMethodAdd, from: screen, required: card.required) { [client] in try await client.paymentsSetup() }
            case .payment:
                guard let price = card.price else { return }
                pay(key: key, action: .creditPurchase, from: screen, required: card.required) { [client, visit] in
                    try await client.paymentsTopUp(price, idempotencyKey: "\(visit)-\(price.minor)")
                }
            case .other: break
            }
        }
    }

    /// The scanner over the chat. The colorful H a new Happy Desktop shows,
    /// or its QR code (`#1/sign-in?`), is its sign-in request: the person
    /// approves it for this server, and the card then waits until the
    /// server sees the computer (the gate turns done when Desktop has
    /// signed in and paired). Any other code goes where every scan sends it.
    private func scan(from screen: UIViewController, key: String) async {
        begin(key)
        guard let reading = await HappyScan.read(from: screen, gate: .computer) else { return end(key) }
        // Either form is this server's: every scan's own route would approve
        // it for the server open behind the chat, an older one of the account's.
        let request: SignInRequestLink? = switch reading {
        case .request(let link): link
        case .text(let text): if case .signInRequest(let link) = HappyCode(text) { link } else { nil }
        }
        guard let link = request else {
            _ = await HappyScan.open(reading, intent: .addAccount, context: context, on: screen)
            await read()
            return end(key)
        }
        // The grant is the chat's computer step: its handoff makes Happy Desktop open the
        // server and join it as a computer, which is what turns the gate done. The chat's
        // server is signed in but not opened, so the approval holds while another is open.
        let flow = ComputerSignInViewController.flow(link, connection: connection, context: context, intent: .pair, whileActive: false)
        guard let approval = flow.viewControllers.first as? ComputerSignInViewController else { return end(key) }
        approval.analyticsGate = .computer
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

    /// The provider the AI card leads with: the one the person named, else ChatGPT.
    private static func named(_ card: SetupStepCard) -> ProviderRow.Provider { card.focusService == "Claude" ? .claude : .chatGPT }

    /// The leading provider's sign-in (`first`: ChatGPT's, or the one the
    /// person named) at once; or (`more`) the other ways to connect AI
    /// (Claude, API keys, Happy Inference where the server offers it), the
    /// lead left out, each its own provider sheet as the AI step's.
    private func providers(from screen: UIViewController, key: String, first: ProviderRow.Provider?, more: Bool = false) async {
        let offered = inferenceCard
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
        if !more, let row = rows.first(where: { $0.provider == first }) { return await open(row, plan: true) }
        guard !rows.isEmpty else { return end(key) }
        let chooser = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        // The other providers: Add a provider, before one is picked.
        let used = { (control: AnalyticsEvent.Control, provider: AnalyticsEvent.ProviderKind?) in
            Analytics.shared.controlUsed(control, on: .providerAdd, provider: provider, gate: .inference)
        }
        if more, let offered, let computer = OnboardingInferenceSearch.retryComputer(onboarding) {
            let label = Strings.SetupSteps.retry + " · " + Strings.SetupSteps.words(SetupStepCard(item: offered, step: "computer")).title
            chooser.addAction(UIAlertAction(title: label, style: .default) { [weak self] _ in
                used(.retry, nil)
                guard let self else { return }
                end(key)
                guard watching, inferenceCard == offered, OnboardingInferenceSearch.retryComputer(onboarding) == computer else { return }
                Task { await self.search.retry(computer: computer, card: offered) }
            })
        }
        for row in rows where row.provider != first {
            chooser.addAction(UIAlertAction(title: Strings.CloudOnboarding.Provider.name(row.provider), style: .default) { _ in
                used(.providerAdd, OnboardingProviderSheetViewController.kind(row.provider))
                Task { await open(row, plan: false) }
            })
        }
        chooser.addAction(UIAlertAction(title: Strings.SetupSteps.cancel, style: .cancel) { [weak self] _ in
            used(.cancel, nil)
            self?.end(key)
        })
        chooser.popoverPresentationController?.sourceView = screen.view
        guard screen.presentedViewController == nil else { return end(key) }
        Analytics.shared.screenViewed(.providerAdd)
        screen.present(chooser, animated: true)
    }

    /// The plugin's own sign-in in the browser, over the chat: an
    /// installation still waiting for its sign-in is used again.
    private func connect(_ plugin: String, key: String, from screen: UIViewController) {
        begin(key)
        let attempt = attempt(.pluginInstall, key: key, gate: .plugins)
        Task { [weak self, client] in
            do {
                let catalog = try? await client.pluginCatalog()
                let method = plugin == "github" ? OnboardingGate.Plugins.githubSignIn
                    : catalog?.plugin(plugin)?.authMethods.first(where: { if case .oauth = $0 { true } else { false } })?.id
                guard let method else {
                    // It has no sign-in on the web to open here.
                    attempt.failed(.unsupported)
                    throw CancellationError()
                }
                let id: String
                if let waiting = catalog?.installations(of: plugin).first(where: { $0.status != .active })?.id { id = waiting } else { id = try await client.installPlugin(plugin).id }
                let url = try await client.connectPluginInstallation(id, method: method)
                guard let self, started.contains(key) else { return attempt.cancelled() }
                open(url, key: key, pays: false, from: screen)
            } catch {
                attempt.ended(error)
                self?.end(key)
            }
        }
    }

    private func open(_ url: URL, key: String, pays: Bool, from screen: UIViewController) {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = self
        browser = (page, key, pays)
        Self.top(screen).present(page, animated: true)
        // Its page open, the card is the person's again: opened once more or skipped at any time, with nothing to
        // wait out. The server's word of its gate is what turns it done (Kirill, 2026-12-22).
        end(key)
        Analytics.shared.screenViewed(Self.sheet(key).screen)
        // Stripe's page closes once it is done (`take` puts it away as its gate turns done).
        guard pays else { return }
        StripePageWatch.watch(page, check: { [weak self, client] in
            try? await client.paymentsSync()
            await self?.read()
        }, back: { [weak self, weak page] in
            guard let self, let page else { return }
            page.dismiss(animated: true)
            closed(page)
        })
    }

    /// The page a step opens, as the catalog names it, and its gate.
    private static func sheet(_ key: String) -> (screen: AnalyticsEvent.Screen, gate: AnalyticsEvent.OnboardingGate) {
        switch key {
        case "paymentMethod": (.paymentMethodAdd, .paymentMethod)
        case "payment": (.creditPurchase, .payment)
        default: (.signInBrowser, .plugins)
        }
    }

    /// Its Close button.
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        guard let browser, browser.page === controller else { return }
        let sheet = Self.sheet(browser.key)
        Analytics.shared.controlUsed(.close, on: sheet.screen, gate: sheet.gate)
        closed(controller)
    }

    private func closed(_ controller: SFSafariViewController) {
        guard let browser, browser.page === controller else { return }
        self.browser = nil
        let attempt = attempts[browser.key]
        // Back from the browser: what the server says now (Stripe asked first, as Add a card
        // does). The card has been the person's again since the page opened.
        Task { [client] in
            var trouble: (any Error)?
            if browser.pays { do { try await client.paymentsSync() } catch { trouble = error } }
            await self.read()
            // Done by now, it has ended (`take`); else left unfinished, or Stripe couldn't be asked.
            if let trouble { attempt?.ended(trouble) } else { attempt?.cancelled() }
        }
    }

    /// What is on top over the chat now, to present over.
    private static func top(_ screen: UIViewController) -> UIViewController {
        var presenter = screen
        while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
        return presenter
    }

    private static func tell(_ text: String, from screen: UIViewController) {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        top(screen).present(alert, animated: true)
    }

    // MARK: Found AI sign-ins

    /// The find `id` imported by the computer it was found on, as Desktop's
    /// AI step does it: to the team's connections where the person may, else
    /// their own. Its row turns importing, then imported or Retry; once
    /// imported the card waits for the gate, which turns done when the
    /// credential has signed in.
    /// `lead`: the card's primary imports it, which works in its place, as a sign-in does.
    private func use(_ id: String, key: String, lead: Bool) {
        guard let row = found.first(where: { $0.id == id }), row.state == .available || row.state == .failed else { return }
        touched.insert(key)
        let vendor = AnalyticsEvent.ProviderKind(vendor: row.found.provider)
        // Several may be imported at once, each its own change: not the step's one.
        let attempt = attempt(.providerConnect, key: "import:" + id, gate: .inference, provider: vendor)
        imports[id] = .importing
        if lead { begin(key) } else { take(nil) }
        Task { [weak self, client] in
            let state = await client.importFoundSignIn(row.found)
            if state == .imported { attempt.succeeded() } else { attempt.failed(.unknown) }
            guard let self else { return }
            imports[id] = state
            if state == .imported { wait(key) } else if lead { end(key) } else { take(nil) }
            await read()
        }
    }

    // MARK: The name, notifications, a card and credit

    /// The person's name over the chat, prefilled with the profile's: saving it completes the step.
    private func name(from screen: UIViewController, key: String) async {
        begin(key)
        guard let profile = try? await client.profile() else { return end(key) }
        typealias Text = Strings.SetupSteps
        let used = { (control: AnalyticsEvent.Control) in Analytics.shared.controlUsed(control, on: .settingsProfile, gate: .profile) }
        let alert = UIAlertController(title: Text.nameTitle, message: Text.nameMessage, preferredStyle: .alert)
        alert.addTextField { field in
            field.text = profile.name ?? CloudScreens.appleName
            field.placeholder = Text.namePlaceholder
            field.autocapitalizationType = .words
            field.textContentType = .name
            field.returnKeyType = .done
            field.accessibilityIdentifier = "setup-step-name"
        }
        alert.addAction(UIAlertAction(title: Text.cancel, style: .cancel) { [weak self] _ in
            used(.cancel)
            self?.touched.remove(key)
            self?.end(key)
        })
        alert.addAction(UIAlertAction(title: Text.save, style: .default) { [weak self, weak alert, client] _ in
            used(.save)
            let name = (alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            Task {
                guard !name.isEmpty else { self?.end(key); return }
                do {
                    _ = try await client.renameProfile(name, email: profile.email, version: profile.version)
                    CloudScreens.appleName = nil
                } catch {
                    Self.tell(Text.nameFailed, from: screen)
                }
                await self?.read()
                self?.end(key)
            }
        })
        Self.top(screen).present(alert, animated: true)
        Analytics.shared.screenViewed(.settingsProfile)
    }

    /// Turn on mobile notifications: the person's consent on this server,
    /// recorded, which is the step done, the same on every platform. The
    /// card asks iOS nothing itself: the consent is followed as any is
    /// while the app shows (`NotificationConsentFollow`), so the prompt
    /// comes after the tap, and the person stays in the chat.
    private func notifications(from screen: UIViewController, key: String) async {
        begin(key)
        defer { end(key) }
        guard (try? await client.setNotificationConsent(.granted)) != nil else {
            return Self.tell(Strings.CloudOnboarding.notificationsFailed, from: screen)
        }
        if let connection { NotificationConsentFollow.follow(connection: connection, client: client, consent: .granted) }
        await read()
    }

    /// Stripe's page in the app's own browser, as Add a card and Add credit
    /// open it outside the chat: the card works only until the page is open,
    /// and is done once the server sees the step done. A top-up already paid has no page:
    /// it is only synced. A server that can't take payments says so.
    private func pay(key: String, action: AnalyticsEvent.ConfigAction, from screen: UIViewController, required: Bool, page: @escaping () async throws -> URL?) {
        begin(key)
        let attempt = attempt(action, key: key, gate: Self.sheet(key).gate)
        Task { [weak self, client] in
            do {
                guard let url = try await page() else {
                    var trouble: (any Error)?
                    do { try await client.paymentsSync() } catch { trouble = error }
                    await self?.read()
                    // Paid, and the server still doesn't see it done.
                    if let trouble { attempt.ended(trouble) } else { attempt.failed(.timeout) }
                    self?.end(key)
                    return
                }
                guard let self, started.contains(key) else { return attempt.cancelled() }
                open(url, key: key, pays: true, from: screen)
            } catch {
                if Payments.unavailable(error) { attempt.failed(.unsupported) } else { attempt.ended(error) }
                self?.end(key)
                let card = key == "paymentMethod"
                let words = Payments.unavailable(error)
                    ? (card ? Strings.CloudOnboarding.cardUnavailable(skippable: !required) : Strings.CloudOnboarding.creditUnavailable(skippable: !required))
                    : (card ? Strings.CloudOnboarding.cardFailed : Strings.CloudOnboarding.creditFailed)
                Self.tell(words, from: screen)
            }
        }
    }

    /// An invite's link in the share sheet.
    private func invite(from screen: UIViewController, key: String) async {
        begin(key)
        defer { end(key) }
        let attempt = attempt(.inviteLinkCreate, key: key, gate: .teammates)
        let invite: TeamInvite
        do { invite = try await client.invite(email: nil) }
        catch TeamInviteRefusal.unsupported { return attempt.failed(.unsupported) }
        catch TeamInviteRefusal.refused { return attempt.failed(.refused) }
        catch { return attempt.ended(error) }
        attempt.succeeded()
        if let connection { Analytics.shared.inviteCreated(email: false, owner: false, onboarding: true, connection: connection) }
        guard let link = invite.link.flatMap(URL.init(string:)) else { return }
        let sheet = UIActivityViewController(activityItems: [link], applicationActivities: nil)
        // Shared with something in it, or closed.
        sheet.completionWithItemsHandler = { activity, completed, _, _ in
            if completed { Analytics.shared.controlUsed(.share, on: .inviteCreate, gate: .teammates) }
            else if activity == nil { Analytics.shared.controlUsed(.close, on: .inviteCreate, gate: .teammates) }
        }
        Analytics.shared.screenViewed(.inviteCreate)
        sheet.popoverPresentationController?.sourceView = screen.view
        screen.present(sheet, animated: true)
        await read()
    }
}
#endif
