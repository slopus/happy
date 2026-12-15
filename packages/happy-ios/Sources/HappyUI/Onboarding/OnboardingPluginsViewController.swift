#if canImport(UIKit)
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// The plugins gate on a phone: GitHub at the top, then any plugin the
/// server needs, each a row with Set Up, or Connected with a check once it
/// has an active installation. Set Up on a plugin that signs in on the
/// web (GitHub's App) goes straight to that page in the in-app browser:
/// installed where needed, no plugin page between, and the page goes once
/// the installation is active, back on this step. Any other opens the
/// plugin's own page on the flow (`PluginScreens.open`). Every other tool
/// follows by group (`OnboardingGate.Plugins.sections`), a pill of logos
/// each, under a line saying the Chief of Staff is best at setting them
/// up; any can be tapped into as Set Up is. The whole step scrolls
/// (`scrollsHeader`); only the bar and Continue stay. A change to what
/// is connected reads onboarding again. Continue, once nothing needed is
/// left, moves on: skipping the gate while it is optional and still open.
final class OnboardingPluginsViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let gate: OnboardingGate.Plugins
    private var watch: Watch?
    private var rows: [String: CloudServerRow] = [:]
    private var order: [String] = []
    /// The other tools by group: each group's name over its pill.
    private var sectionTitles: [StyledLabel] = []
    private var pills: [OnboardingToolPill] = []
    private var sectionOrder: [[String]] = []
    private let caption = CloudStageViewController.bodyLabel(Strings.CloudOnboarding.pluginsMore)
    private let optional: Bool
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var pictures: [String: UIImage] = [:]
    private var asked: Set<String> = []
    /// What was connected when onboarding was last read for it.
    private var connected: Set<String>?
    /// Plugins connected while the step was on screen: it stays for more
    /// (`holds`) until Continue.
    private var connectedHere = false
    /// The sign-in page open for an installation, until it is active.
    private var browser: (page: SFSafariViewController, installationId: String)?
    /// A plugin whose sign-in is being started.
    private var starting: String?

    init(context: AppContext, session: Session, plugins: OnboardingGate.Plugins, optional: Bool) {
        self.session = session
        gate = plugins
        self.optional = optional
        let github = plugins.plugins.contains { $0.id == "github" }
        super.init(context: context, scene: .wand, title: Strings.CloudOnboarding.pluginsTitle, body: Strings.CloudOnboarding.pluginsBody(github: github),
                   primary: Strings.CloudOnboarding.tryAgain, secondary: optional ? Strings.CloudOnboarding.skip : nil)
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
        update()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Blurred rows over the gradient: it moves slowly, so 30 frames do.
        gradient.maximumRate = 30
        view.accessibilityIdentifier = "onboarding-plugins"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.isHidden = true
        primary.action = { [weak self] in
            guard let self else { return }
            switch action(for: session.plugins.state) {
            case .more: session.onboarding.send(.leave("plugins"))
            // Skip for now, as the flow set it on the quieter action.
            case .skip: await secondary?.action?()
            case .retry, .none: session.plugins.load()
            }
        }
        spinner.color = StartViewController.Colors.text
        caption.accessibilityIdentifier = "onboarding-plugins-more"
        content.addSubview(spinner)
        content.addSubview(caption)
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
        if state == .loading, rows.isEmpty { spinner.startAnimating() } else { spinner.stopAnimating() }
        rebuild(state.catalog)
        if let browser, state.catalog?.installations?.first(where: { $0.id == browser.installationId })?.status == .active {
            self.browser = nil
            browser.page.dismiss(animated: true)
        }
        // Connected here or anywhere (or before the gate was read): the
        // server says what the gate makes of it.
        if let catalog = state.catalog {
            let now = Set(gate.rows(catalog).filter(\.active).map(\.id))
            if let before = connected, !now.subtracting(before).isEmpty { connectedHere = true }
            if now != connected {
                connected = now
                Task { [session] in try? await session.onboarding.read() }
            }
        }
        update()
    }

    private enum Action { case none, retry, more, skip }

    /// Try Again after a failed read; Continue once what is needed is
    /// connected (or the gate is done), else Continue past it while it is
    /// optional; nothing while a required gate waits on a row.
    private func action(for state: PluginsModel.State) -> Action {
        if state == .failed { return .retry }
        let needed = gate.rows(state.catalog).allSatisfy { !$0.required || $0.active }
        if gateDone || connectedHere && needed { return .more }
        return optional && secondary != nil ? .skip : .none
    }

    private func update() {
        let offered = action(for: session.plugins.state)
        primary.isHidden = offered == .none
        primary.title = offered == .retry ? Strings.CloudOnboarding.tryAgain : Strings.CloudConnect.continueAction
        secondary?.isHidden = true
        say(offered == .retry ? Strings.CloudOnboarding.pluginsFailed : nil)
    }

    private func rebuild(_ catalog: PluginCatalog?) {
        let plugins = gate.rows(catalog)
        if plugins.map(\.id) != order {
            rows.values.forEach { $0.removeFromSuperview() }
            rows = [:]
            order = plugins.map(\.id)
            for id in order {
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
            guard let row = rows[plugin.id] else { continue }
            let offered = catalog?.plugin(plugin.id)
            let name = offered?.name ?? plugin.name
            row.title.string = name
            row.joinLabel = "\(Strings.CloudOnboarding.setUp) \(name)"
            row.subtitle.string = plugin.required ? Strings.CloudOnboarding.neededPlugin
                : offered.map { $0.description.isEmpty ? Strings.Plugins.version($0.version) : $0.description } ?? ""
            row.state = plugin.active ? .joined : .join
            row.picture.image = picture(offered?.image ?? catalog?.installations(of: plugin.id).first?.image)
        }
        let sections = gate.sections(catalog)
        if sections.map({ $0.plugins.map(\.id) }) != sectionOrder {
            (sectionTitles as [UIView] + pills as [UIView]).forEach { $0.removeFromSuperview() }
            sectionOrder = sections.map { $0.plugins.map(\.id) }
            sectionTitles = sections.map { section in
                let title = StyledLabel(style: TextStyle(.semiBold, size: 13, lineHeight: 18, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                        color: Palette.startTextSecondary, lines: 1)
                title.string = Strings.CloudOnboarding.toolGroup(section.group)
                title.accessibilityTraits = .header
                content.addSubview(title)
                return title
            }
            pills = sections.map { section in
                let pill = OnboardingToolPill(names: section.plugins.map(\.name))
                pill.onTap = { [weak self] index in self?.open(section.plugins[index].id) }
                content.addSubview(pill)
                return pill
            }
        }
        for (pill, section) in zip(pills, sections) {
            for (index, plugin) in section.plugins.enumerated() {
                pill.logos[index].image = picture(plugin.image ?? catalog?.installations(of: plugin.id).first?.image)
            }
        }
        relayout()
    }

    /// Straight to the web sign-in where the plugin has one (GitHub's
    /// App), reusing an installation still waiting for it; else its page.
    private func open(_ pluginId: String) {
        let catalog = session.plugins.state.catalog
        guard let plugin = catalog?.plugin(pluginId), catalog?.canManage == true,
              let method = plugin.authMethods.first(where: { if case .oauth = $0 { true } else { false } }) else {
            PluginScreens.open(pluginId: pluginId, session: session, from: self)
            return
        }
        guard starting == nil, browser == nil else { return }
        starting = pluginId
        rows[pluginId]?.join.isEnabled = false
        let waiting = catalog?.installations(of: pluginId).first { $0.status != .active }?.id
        let methodId = method.id
        Task { @MainActor [weak self, session] in
            do {
                let (id, url) = try await session.plugins.write { client in
                    var id = waiting
                    if id == nil { id = try await client.installPlugin(pluginId).id }
                    guard let id else { throw CancellationError() }
                    return (id, try await client.connectPluginInstallation(id, method: methodId))
                }
                guard let self else { return }
                starting = nil
                rows[pluginId]?.join.isEnabled = true
                let page = SFSafariViewController(url: url)
                page.dismissButtonStyle = .close
                page.delegate = self
                browser = (page, id)
                present(page, animated: true)
            } catch {
                guard let self else { return }
                starting = nil
                rows[pluginId]?.join.isEnabled = true
                say(Strings.Plugins.words(error))
            }
        }
    }

    /// Its picture once read, its ThumbHash until then, else the plugin glyph.
    private func picture(_ image: PluginImage?) -> UIImage? {
        guard let image else { return Self.glyph }
        if let picture = pictures[image.path] { return picture }
        if asked.insert(image.path).inserted {
            let pixels = Int(CloudServerRowLayout.Metrics.picture * max(1, traitCollection.displayScale))
            Task { @MainActor [weak self, session] in
                guard let picture = await session.images.picture(image.path, thumbhash: image.thumbhash, pixels: pixels) else { return }
                self?.pictures[image.path] = picture
                self?.rebuild(self?.session.plugins.state.catalog)
            }
        }
        return ThumbHashImages.image(image.thumbhash) ?? Self.glyph
    }

    /// The GitHub card's logo, larger than a server row's picture.
    static let rowPicture: CGFloat = 56

    /// A logo's faint edge, so a white one stands apart from the white pill.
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

    /// Rows, what the Chief of Staff is for, each group's name over its
    /// pill, and the initial spinner, all scrolling with the header while
    /// Continue stays put (`pinsActions`, `scrollsHeader`).
    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let rowItems = order.map { CloudColumnLayout.Item(height: rows[$0]?.height ?? CloudServerRowLayout.height(subtitleLines: 2), gap: 12) }
        let shown = !pills.isEmpty
        var items = rowItems + [.init(height: shown ? caption.measurable.height(fitting: width - 16) : 0, gap: 24)]
        for title in sectionTitles {
            items.append(.init(height: title.lineHeight, gap: 16))
            items.append(.init(height: OnboardingToolPillLayout.Metrics.height, gap: 6))
        }
        return items + [.init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true)]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let width = content.bounds.width
        let frames = CloudColumnLayout.stack(items(width: width), width: width).frames
        for (index, id) in order.enumerated() { rows[id]?.setLayoutFrame(frames[index]) }
        caption.isHidden = pills.isEmpty
        caption.setLayoutFrame(frames[order.count].insetBy(dx: 8, dy: 0))
        for (index, title) in sectionTitles.enumerated() {
            title.setLayoutFrame(frames[order.count + 1 + index * 2].insetBy(dx: CloudServerRowLayout.Metrics.padding, dy: 0))
            pills[index].setLayoutFrame(frames[order.count + 2 + index * 2])
        }
        spinner.setLayoutFrame(frames[frames.count - 1])
    }
}
/// One group of the other tools: glass as the GitHub card's, its tools
/// spread across it (`OnboardingToolPillLayout`), each a logo with a faint
/// edge over its name, cut short; a tap on one opens it.
final class OnboardingToolPill: UIView {
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    let logos: [UIImageView]
    private let names: [StyledLabel]
    private let targets: [UIControl]
    var onTap: ((Int) -> Void)?

    init(names: [String]) {
        logos = names.map { _ in UIImageView() }
        self.names = names.map { name in
            let label = StyledLabel(style: TextStyle(.regular, size: 12, lineHeight: 16, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                    color: Palette.startText, lines: 1)
            label.string = name
            label.alignment = .center
            label.lineBreakMode = .byTruncatingTail
            return label
        }
        targets = names.map { _ in UIControl() }
        super.init(frame: .zero)
        glass.clipsToBounds = true
        glass.layer.cornerRadius = 22
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        for (index, name) in names.enumerated() {
            let logo = logos[index]
            logo.contentMode = .scaleAspectFill
            logo.clipsToBounds = true
            logo.layer.cornerRadius = OnboardingToolPillLayout.Metrics.logoRadius
            logo.layer.cornerCurve = .continuous
            OnboardingPluginsViewController.edge(logo)
            let target = targets[index]
            target.isAccessibilityElement = true
            target.accessibilityLabel = name
            target.accessibilityTraits = .button
            target.accessibilityIdentifier = "onboarding-tool-\(index)"
            target.addAction(UIAction { [weak self] _ in self?.onTap?(index) }, for: .touchUpInside)
            for view in [logo, self.names[index], target] as [UIView] { addSubview(view) }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.setLayoutFrame(bounds)
        for (index, tile) in OnboardingToolPillLayout(count: logos.count, width: bounds.width).tiles.enumerated() {
            logos[index].setLayoutFrame(tile.logo)
            names[index].setLayoutFrame(tile.name)
            targets[index].setLayoutFrame(tile.frame)
        }
    }
}

extension OnboardingPluginsViewController: @MainActor SFSafariViewControllerDelegate {
    /// Closed by hand: the list is read again, and says what came of it.
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        browser = nil
        session.plugins.load()
    }
}
#endif
