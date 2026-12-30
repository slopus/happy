#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The page of a plugin made on the server, read-only: its picture and
/// name, what it does, whether it is only the reader's, and the way to its
/// policies. It follows the catalog; one that goes keeps what was shown.
final class CustomPluginViewController: UIViewController, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .plugin }

    private let session: Session
    private var plugin: CustomPlugin
    private var watch: Watch?
    private lazy var art = PluginArt(session: session) { [weak self] in self?.render() }
    private let scroll = UIScrollView()
    private let icon = PluginIconView()
    private let name = UILabel.store(StoreFonts.pageTitle, Palette.text, lines: 0)
    private let about = UILabel.store(StoreFonts.body, Palette.settingsSecondary, lines: 0)
    private let own = UILabel.store(StoreFonts.body, Palette.settingsSecondary, lines: 0)
    private let links = PluginLinksView()

    /// The words shown under the name, and the rows: for the tests.
    var shownWords: [String] { paragraphs.compactMap(\.text) }
    var shownLinks: [PluginLinksView.Item] { links.items }

    init(session: Session, plugin: CustomPlugin) {
        self.session = session
        self.plugin = plugin
        super.init(nibName: nil, bundle: nil)
        title = plugin.name
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "custom-plugin"
        view.backgroundColor = UIColor(Palette.storeGround)
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        name.accessibilityTraits = .header
        for view in [icon, name, about, own, links] as [UIView] { scroll.addSubview(view) }
        watch = session.plugins.watch { [weak self] in
            guard let self else { return }
            if let read = session.plugins.state.catalog?.custom(plugin.id) { plugin = read }
            render()
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitDisplayScale.self]) { (self: Self, _: UITraitCollection) in self.render() }
        render()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    private var paragraphs: [UILabel] { [about, own].filter { !$0.isHidden } }

    private func render() {
        title = plugin.name
        icon.show(art.image(plugin.image, points: PluginHeaderLayout.Metrics.icon, scale: traitCollection.displayScale), radius: PluginHeaderLayout.Metrics.iconRadius)
        name.text = plugin.name
        about.text = plugin.description
        about.isHidden = plugin.description.allSatisfy(\.isWhitespace)
        own.text = Strings.Plugins.justForYou
        own.isHidden = !plugin.isPrivate
        let (id, name) = (plugin.id, plugin.name)
        links.show([PluginLinksView.Item(id: id, title: Strings.Policies.title) { [weak self] in
            guard let self else { return }
            navigationController?.pushViewController(PluginPoliciesViewController(session: session, installationId: id, name: name), animated: true)
        }])
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let shown = paragraphs
        let layout = CustomPluginPageLayout(width: width, title: .label(name), paragraphs: shown.map { .label($0) }, linksHeight: links.layout(width: width).height)
        icon.frame = layout.icon
        name.frame = layout.title
        for (label, frame) in zip(shown, layout.paragraphs) { label.frame = frame }
        links.frame = layout.links
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }
}
#endif
