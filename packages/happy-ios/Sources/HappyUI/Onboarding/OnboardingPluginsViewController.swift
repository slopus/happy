#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// The plugins gate on a phone, under the title alone (Android's
/// `PluginsStep`): GitHub's card at the top (`OnboardingGitHubCard`), then
/// any other plugin the server needs, each a row with Set Up, or Connected
/// with a check once it has an active installation. Connect, as Set Up on
/// a plugin that signs in on the web (GitHub's App), goes straight to that
/// page in the in-app browser: installed where needed, no plugin page
/// between, and the page goes once the installation is active, back on
/// this step. Any other opens the plugin's own page on the flow
/// (`PluginScreens.open`). Every other tool follows by group
/// (`OnboardingGate.Plugins.sections`), a card each (`OnboardingToolCard`)
/// saying why one would want them over their logos; any can be tapped
/// into as Set Up is. The logos of the plugins the step names ship in the
/// app (`OnboardingToolLogos`), and the step's list is the app's own:
/// GitHub's card and the three tool cards are there on the first frame,
/// whatever the server has said yet, and nothing it says later adds,
/// removes or moves one (Kirill, 2026-12-15). Nothing waits for the
/// catalog either: a logo opens its plugin's page by the app's own id,
/// and Connect goes to GitHub's sign-in by the app's own word for it. The
/// whole step scrolls (`scrollsHeader`); only the bar and the action stay. A change to what is connected reads onboarding
/// again. While the gate is optional Skip is in the bar and stays there,
/// connected or not, so ⋯ never takes its place (Kirill, 2026-12-15); the
/// action at the bottom is Set up later, a pill in the surface's colour,
/// opaque, until a tool on the step is connected and nothing needed is
/// left, then Continue, the main action's.
final class OnboardingPluginsViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let gate: OnboardingGate.Plugins
    private var watch: Watch?
    /// GitHub's card, where the step offers GitHub.
    private var github: OnboardingGitHubCard?
    /// Any other plugin the server needs.
    private var rows: [String: CloudServerRow] = [:]
    private var order: [String] = []
    /// The other tools by group, a card each.
    private var cards: [OnboardingToolCard] = []
    private var sectionOrder: [[String]] = []
    /// The cards' tools as last read, a card's in its place.
    private var tools: [[OnboardingGate.Plugins.Tool]] = []
    /// What the last card's pitch counts.
    private var library: Int?
    private let optional: Bool
    private var pictures: [String: UIImage] = [:]
    private var asked: Set<String> = []
    /// What was connected when onboarding was last read for it.
    private var connected: Set<String>?
    /// The sign-in page open for an installation, until it is active.
    private var browser: (page: SFSafariViewController, installationId: String)?
    /// The plugin being connected in the browser, until it is or isn't.
    private var attempt: ConfigAttempt?
    /// A plugin whose sign-in is being started.
    private var starting: String?

    init(context: AppContext, session: Session, plugins: OnboardingGate.Plugins, optional: Bool) {
        self.session = session
        gate = plugins
        self.optional = optional
        // The title alone: the cards say the rest.
        super.init(context: context, scene: .wand, title: Strings.CloudOnboarding.pluginsTitle, body: "",
                   primary: Strings.CloudOnboarding.tryAgain, secondary: optional ? Strings.CloudOnboarding.skipAction : nil)
        secondaryInBar = true
        pinsActions = true
        raisesHeader = true
        scrollsHeader = true
        keepsActionRoom = false
    }

    /// The gate was done when the step came, or turned done on it.
    private var gateDone = false

    /// Continue once nothing needed is left; more can still be connected.
    /// Never the flow's: Continue is always this step's own.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        gateDone = true
        // Nothing is left to skip: Skip, still in the bar, moves on as Continue does.
        secondary?.action = { [session] in
            Analytics.shared.controlUsed(.gateContinue, on: .gate(.plugins))
            session.onboarding.send(.leave("plugins"))
        }
        update()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Blurred rows over the gradient: it moves slowly, so 30 frames do.
        gradient.maximumRate = 30
        view.accessibilityIdentifier = "onboarding-plugins"
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.titles = [Strings.CloudOnboarding.tryAgain, Strings.CloudOnboarding.setUpLater, Strings.CloudOnboarding.continueAction]
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.isHidden = true
        primary.action = { [weak self] in
            guard let self else { return }
            switch action(for: session.plugins.state) {
            case .more:
                Analytics.shared.controlUsed(.gateContinue, on: .gate(.plugins))
                session.onboarding.send(.leave("plugins"))
            case .skip:
                // Set up later is Skip, here: one of them at a time.
                secondary?.isEnabled = false
                await secondary?.action?()
                secondary?.isEnabled = true
            case .retry, .none:
                Analytics.shared.controlUsed(.retry, on: .gate(.plugins))
                session.plugins.load()
            }
        }
        watch = session.plugins.watch { [weak self] in self?.changed() }
        changed()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Back from a plugin's page.
        session.plugins.load()
    }

    private func changed() {
        let state = session.plugins.state
        rebuild(state.catalog)
        if let browser, state.catalog?.installations?.first(where: { $0.id == browser.installationId })?.status == .active {
            self.browser = nil
            attempt?.succeeded()
            browser.page.dismiss(animated: true)
        }
        // Connected here or anywhere (or before the gate was read): the
        // server says what the gate makes of it.
        if let catalog = state.catalog {
            let now = Set(gate.rows(catalog).filter(\.active).map(\.id))
            if now != connected {
                connected = now
                Task { [session] in try? await session.onboarding.read() }
            }
        }
        update()
    }

    private enum Action { case none, retry, more, skip }

    /// Set up later's pill, not the main action's colour: the theme's
    /// surface, opaque over whatever scrolls under it, the text's colour.
    static let later = RoundButton.Colors(fill: Palette.surface, pressed: Palette.surfacePressed, text: Palette.text)

    /// Try Again after a failed read; Continue once a tool on the step is
    /// connected, here or before it opened, and nothing needed is left
    /// (or the gate is done), else Set up later while it is optional;
    /// nothing while a required gate waits on a row.
    private func action(for state: PluginsModel.State) -> Action {
        if state == .failed { return .retry }
        let needed = gate.rows(state.catalog).allSatisfy { !$0.required || $0.active }
        if gateDone || gate.toolConnected(state.catalog) && needed { return .more }
        return optional && secondary != nil ? .skip : .none
    }

    private func update() {
        let offered = action(for: session.plugins.state)
        primary.isHidden = offered == .none
        primary.title = switch offered {
        case .retry: Strings.CloudOnboarding.tryAgain
        case .skip: Strings.CloudOnboarding.setUpLater
        case .more, .none: Strings.CloudConnect.continueAction
        }
        primary.colors = offered == .skip ? Self.later : nil
        say(offered == .retry ? Strings.CloudOnboarding.pluginsFailed : nil)
    }

    private func rebuild(_ catalog: PluginCatalog?) {
        let plugins = gate.rows(catalog)
        if plugins.map(\.id) != order {
            rows.values.forEach { $0.removeFromSuperview() }
            github?.removeFromSuperview()
            rows = [:]
            github = nil
            order = plugins.map(\.id)
            for id in order {
                if id == Self.github {
                    let card = OnboardingGitHubCard()
                    card.connect.accessibilityIdentifier = "onboarding-plugin-\(id)"
                    card.connect.onTap = { [weak self] in self?.open(id) }
                    card.starting = starting == id
                    content.addSubview(card)
                    github = card
                    continue
                }
                let row = CloudServerRow(action: Strings.CloudOnboarding.setUp, done: Strings.CloudOnboarding.connected)
                row.subtitleLines = 2
                row.compactButton = true
                row.pictureSide = Self.rowPicture
                row.picture.layer.cornerRadius = 14
                row.picture.layer.cornerCurve = .continuous
                Self.edge(row.picture)
                row.join.accessibilityIdentifier = "onboarding-plugin-\(id)"
                row.join.onTap = { [weak self] in self?.open(id) }
                content.addSubview(row)
                rows[id] = row
            }
        }
        for plugin in plugins {
            let offered = catalog?.plugin(plugin.id)
            let name = offered?.name ?? plugin.name
            let image = picture(plugin.id, offered?.image ?? catalog?.installations(of: plugin.id).first?.image)
            if plugin.id == Self.github, let github {
                github.title = name
                github.connected = plugin.active
                github.picture.image = image
                continue
            }
            guard let row = rows[plugin.id] else { continue }
            row.title.string = name
            row.joinLabel = "\(Strings.CloudOnboarding.setUp) \(name)"
            row.subtitle.string = plugin.required ? Strings.CloudOnboarding.neededPlugin
                : offered.map { $0.description.isEmpty ? Strings.Plugins.version($0.version) : $0.description } ?? ""
            row.state = plugin.active ? .joined : .join
            row.picture.image = image
        }
        // The app's own tools, in the same places whatever the catalog says.
        let sections = gate.sections(catalog)
        tools = sections.map(\.tools)
        if tools.map({ $0.map(\.id) }) != sectionOrder {
            cards.forEach { $0.removeFromSuperview() }
            sectionOrder = tools.map { $0.map(\.id) }
            cards = sections.enumerated().map { place, section in
                let card = OnboardingToolCard(group: section.group, names: section.tools.map(\.name))
                card.onTap = { [weak self] index in
                    guard let self else { return }
                    open(tools[place][index].id)
                }
                content.addSubview(card)
                return card
            }
        }
        library = OnboardingGate.Plugins.libraryCount(catalog)
        for (card, section) in zip(cards, sections) {
            card.pitch.string = Strings.CloudOnboarding.toolPitch(section.group, library: library)
            for (index, tool) in section.tools.enumerated() {
                card.logos[index].image = picture(tool.id, nil)
            }
        }
        relayout()
    }

    /// GitHub goes straight to its web sign-in, by the app's own word for
    /// it (`OnboardingGate.Plugins.githubSignIn`): no plugin page between
    /// and nothing asked of the catalog, so Connect works from the first
    /// frame (Kirill, 2026-12-15). An installation still waiting for its
    /// sign-in is used again, never a second one made: the catalog's if
    /// it has answered, else read for the tap. Any other plugin the
    /// server needs that signs in on the web does the same once the
    /// catalog names its method; everything else opens its own page.
    private func open(_ pluginId: String) {
        let catalog = session.plugins.state.catalog
        let method = pluginId == Self.github ? OnboardingGate.Plugins.githubSignIn
            : catalog?.plugin(pluginId)?.authMethods.first(where: { if case .oauth = $0 { true } else { false } })?.id
        guard let methodId = method else {
            Analytics.shared.controlUsed(.gatePluginsConfigure, on: .gate(.plugins), target: nil)
            PluginScreens.open(pluginId: pluginId, session: session, from: self)
            return
        }
        guard starting == nil, browser == nil else { return }
        Analytics.shared.controlUsed(.gatePluginsInstall, on: .gate(.plugins))
        let attempt = Analytics.shared.configStarted(.pluginInstall, on: .gate(.plugins))
        self.attempt = attempt
        starting = pluginId
        setStarting(pluginId, true)
        let known = catalog != nil
        let waiting = catalog?.installations(of: pluginId).first { $0.status != .active }?.id
        Task { @MainActor [weak self, session] in
            do {
                let (id, url) = try await session.plugins.write { client in
                    var id = waiting
                    if id == nil, !known { id = try? await client.pluginCatalog().installations(of: pluginId).first { $0.status != .active }?.id }
                    if id == nil { id = try await client.installPlugin(pluginId).id }
                    guard let id else { throw CancellationError() }
                    return (id, try await client.connectPluginInstallation(id, method: methodId))
                }
                guard let self else { return }
                starting = nil
                setStarting(pluginId, false)
                let page = SFSafariViewController(url: url)
                page.dismissButtonStyle = .close
                page.delegate = self
                browser = (page, id)
                present(page, animated: true)
            } catch {
                guard let self else { return }
                attempt.ended(error)
                starting = nil
                setStarting(pluginId, false)
                say(Strings.Plugins.words(error))
            }
        }
    }

    /// A plugin's button is off while its sign-in is being started.
    private func setStarting(_ pluginId: String, _ starting: Bool) {
        if pluginId == Self.github, let github { github.starting = starting }
        rows[pluginId]?.join.isEnabled = !starting
    }

    private static let github = "github"

    /// The logo the app ships wherever it has one (`OnboardingToolLogos`),
    /// there at once; any other plugin's as the server serves it: its
    /// picture once read, its ThumbHash until then, else the plugin glyph.
    private func picture(_ id: String, _ image: PluginImage?) -> UIImage? {
        if let shipped = OnboardingToolLogos.image(id) { return shipped }
        guard let image else { return Self.glyph }
        if let picture = pictures[image.path] { return picture }
        if asked.insert(image.path).inserted {
            let pixels = Int(Self.rowPicture * max(1, traitCollection.displayScale))
            Task { @MainActor [weak self, session] in
                guard let picture = await session.images.picture(image.path, thumbhash: image.thumbhash, pixels: pixels) else { return }
                self?.pictures[image.path] = picture
                self?.rebuild(self?.session.plugins.state.catalog)
            }
        }
        return ThumbHashImages.image(image.thumbhash) ?? Self.glyph
    }

    /// A needed plugin's logo, larger than a server row's picture; a card's logos are no larger.
    static let rowPicture: CGFloat = 56

    /// A logo's faint edge, so a white one stands apart from a white row.
    static func edge(_ view: UIView) {
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor(Palette.startText).withAlphaComponent(0.1).cgColor
    }

    private static let glyph: UIImage? = {
        let side = CloudServerRowLayout.Metrics.picture
        let symbol = UIImage(systemName: "puzzlepiece.extension.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .medium))?
            .withTintColor(UIColor(Palette.startText), renderingMode: .alwaysOriginal)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor(Palette.startDot).setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: side, height: side))
            guard let symbol else { return }
            symbol.draw(at: CGPoint(x: (side - symbol.size.width) / 2, y: (side - symbol.size.height) / 2))
        }
    }()

    func say(_ problem: String?) { warn(problem) }

    /// GitHub's card, the needed rows and the other tools' cards
    /// (`OnboardingToolsLayout`; no spinner: the step's list is the app's
    /// own, whole from the first frame), all scrolling with the
    /// header while Continue stays put (`pinsActions`, `scrollsHeader`).
    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let heights = order.map { id in
            id == Self.github ? github?.height(width: width) ?? 0 : rows[id]?.height ?? CloudServerRowLayout.height(subtitleLines: 2)
        }
        return OnboardingToolsLayout.items(rows: heights, cards: cards.map { $0.height(width: width) }, spinner: false)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let width = content.bounds.width
        let frames = CloudColumnLayout.stack(items(width: width), width: width).frames
        for (index, id) in order.enumerated() {
            let view: UIView? = id == Self.github ? github : rows[id]
            view?.setLayoutFrame(frames[index])
        }
        for (index, card) in cards.enumerated() { card.setLayoutFrame(frames[order.count + index]) }
    }
}

extension OnboardingPluginsViewController: @MainActor SFSafariViewControllerDelegate {
    /// Closed by hand: the list is read again, and says what came of it.
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        browser = nil
        // Closed before the plugin said it was connected.
        attempt?.cancelled()
        session.plugins.load()
    }
}
#endif
