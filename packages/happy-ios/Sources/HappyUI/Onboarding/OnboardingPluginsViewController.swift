#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The plugins gate on a phone: GitHub at the top, then any plugin the
/// server needs, each a row with Set Up, or Connected with a check once it
/// has an active installation. Set Up opens the plugin's own page on the
/// flow (`PluginScreens.open`), where it is installed and signed in as
/// from Plugins. Every other tool is only shown, as icons under the rows:
/// setting them up is for a computer, or Plugins later. A change to what
/// is connected reads onboarding again. Continue, once nothing needed is
/// left, moves on: skipping the gate while it is optional and still open.
final class OnboardingPluginsViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let gate: OnboardingGate.Plugins
    private var watch: Watch?
    private var rows: [String: CloudServerRow] = [:]
    private var order: [String] = []
    /// The other tools, shown and not set up here.
    private var icons: [UIImageView] = []
    private var iconOrder: [String] = []
    private let caption = CloudStageViewController.bodyLabel("")
    private let optional: Bool
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var pictures: [String: UIImage] = [:]
    private var asked: Set<String> = []
    /// What was connected when onboarding was last read for it.
    private var connected: Set<String>?
    /// Plugins connected while the step was on screen: it stays for more
    /// (`holds`) until Continue.
    private var connectedHere = false
    /// Lets the flow go on to the next step (Continue).
    var released: (() -> Void)?

    init(context: AppContext, session: Session, plugins: OnboardingGate.Plugins, optional: Bool) {
        self.session = session
        gate = plugins
        self.optional = optional
        let github = plugins.plugins.contains { $0.id == "github" }
        super.init(context: context, scene: .wand, title: Strings.CloudOnboarding.pluginsTitle, body: Strings.CloudOnboarding.pluginsBody(github: github),
                   primary: Strings.CloudOnboarding.tryAgain, secondary: optional ? Strings.CloudOnboarding.skip : nil)
        pinsActions = true
        raisesHeader = true
        keepsActionRoom = false
    }

    /// The gate was done when the step came, or turned done on it.
    private var gateDone = false

    /// Continue once nothing needed is left; more can still be connected.
    /// Never the flow's: Continue is always this step's own.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        gateDone = true
        if released == nil { released = leave }
        update()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-plugins"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.isHidden = true
        primary.action = { [weak self] in
            guard let self else { return }
            switch action(for: session.plugins.state) {
            case .more: released?()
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
        // Connected here or anywhere (or before the gate was read): the
        // server says what the gate makes of it.
        if let catalog = state.catalog {
            let now = Set(gate.rows(catalog).filter(\.active).map(\.id))
            if let before = connected, !now.subtracting(before).isEmpty { connectedHere = true }
            if now != connected {
                connected = now
                Task { [session] in _ = try? await session.readOnboarding() }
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
                row.picture.layer.cornerRadius = 12
                row.picture.layer.cornerCurve = .continuous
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
        let more = Array(gate.more(catalog).prefix(Self.iconLimit))
        if more.map(\.id) != iconOrder {
            icons.forEach { $0.removeFromSuperview() }
            iconOrder = more.map(\.id)
            icons = more.map { _ in
                let icon = UIImageView()
                icon.clipsToBounds = true
                icon.layer.cornerRadius = 9
                icon.layer.cornerCurve = .continuous
                icon.isAccessibilityElement = false
                content.addSubview(icon)
                return icon
            }
            caption.string = Strings.CloudOnboarding.pluginsMore(more.map(\.name))
        }
        for (icon, plugin) in zip(icons, more) { icon.image = picture(plugin.image) }
        relayout()
    }

    private func open(_ pluginId: String) {
        PluginScreens.open(pluginId: pluginId, session: session, from: self)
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

    /// Enough icons for the promise; Plugins lists every one.
    private static let iconLimit = 12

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

    /// Rows, the other tools' icons and what they promise, and the initial
    /// spinner scroll under the title while Continue stays put
    /// (`pinsActions`).
    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let rowItems = order.map { CloudColumnLayout.Item(height: rows[$0]?.height ?? CloudServerRowLayout.height(subtitleLines: 2), gap: 12) }
        let strip = CloudIconStripLayout.frames(count: icons.count, width: width).height
        return rowItems + [
            .init(height: strip, gap: 28),
            .init(height: caption.string.isEmpty ? 0 : caption.measurable.height(fitting: width), gap: 12),
            .init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let width = content.bounds.width
        let frames = CloudColumnLayout.stack(items(width: width), width: width).frames
        for (index, id) in order.enumerated() { rows[id]?.setLayoutFrame(frames[index]) }
        let strip = CloudIconStripLayout.frames(count: icons.count, width: width, origin: frames[order.count].origin).frames
        for (icon, frame) in zip(icons, strip) { icon.setLayoutFrame(frame) }
        caption.setLayoutFrame(frames[order.count + 1])
        spinner.setLayoutFrame(frames[frames.count - 1])
    }
}
#endif
