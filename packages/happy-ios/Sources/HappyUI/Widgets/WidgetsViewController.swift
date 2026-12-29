#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Desktop's Widgets page on a phone, where the server keeps widgets
/// (`capabilities.widgets`): "Create a widget" first, which opens the
/// person's Chief of Staff with "Create a widget that shows " typed in and
/// unsent, then every widget newest updated first, each its name, its
/// description and its live card, with Add to sidebar or Remove from
/// sidebar (the shown space) and Delete where the person made it or owns
/// the server. It follows the widgets home holds, so it is never
/// refreshed by hand. Laid out by `WidgetsPageLayout`.
final class WidgetsViewController: UIViewController, WidgetActing {
    private let session: Session
    /// The widget to bring into view once it is shown (a sidebar card's tap).
    private var focus: String?
    private let scroll = UIScrollView()
    private let placeholder = UIControl()
    private let placeholderGlyph = UIImageView()
    private let placeholderTitle = UILabel()
    private let placeholderDetail = UILabel()
    private var sections: [String: SectionViews] = [:]
    /// Each widget's charts opened past their `maxHeight`.
    private var expandedCharts: [String: Set<String>] = [:]
    private var widgets: [Widget] = []
    private var arrangement: SidebarArrangementStore.State?
    private var homeWatch: Watch?
    private var scriptsWatch: Watch?
    private var laidOut: (width: CGFloat, widgets: [Widget], arrangement: SidebarArrangement.Space?)?

    var widgetSession: Session? { session }

    /// One widget's views.
    @MainActor private final class SectionViews {
        let title = UILabel()
        let detail = UILabel()
        let block = GenUIBlockView()
        var buttons: [UIButton] = []
    }

    init(session: Session, focus: String? = nil) {
        self.session = session
        self.focus = focus
        super.init(nibName: nil, bundle: nil)
        title = Strings.Widgets.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item(focus.map(Widget.item) ?? Widget.navItem), session: session)
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "widgets"
        scroll.alwaysBounceVertical = true
        scroll.accessibilityIdentifier = "widgets-list"
        view.addSubview(scroll)
        HeaderBar.edge(scroll, in: self)

        placeholder.backgroundColor = UIColor(Palette.groupedCard)
        placeholder.layer.cornerRadius = WidgetsPageLayout.Metrics.placeholderRadius
        placeholder.layer.cornerCurve = .continuous
        placeholder.accessibilityIdentifier = "widgets-create"
        placeholder.isAccessibilityElement = true
        placeholder.accessibilityTraits = .button
        placeholder.accessibilityLabel = Strings.Widgets.create
        placeholder.accessibilityHint = Strings.Widgets.createDetail(chief: session.chiefName)
        placeholder.addTarget(self, action: #selector(create), for: .touchUpInside)
        placeholder.addTarget(self, action: #selector(pressPlaceholder), for: [.touchDown, .touchDragEnter])
        placeholder.addTarget(self, action: #selector(releasePlaceholder), for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
        placeholderGlyph.image = Glyphs.image("add-circle-outline", size: WidgetsPageLayout.Metrics.glyph)
        placeholderGlyph.tintColor = UIColor(Palette.iconBlue)
        placeholderGlyph.contentMode = .center
        placeholderTitle.text = Strings.Widgets.create
        placeholderTitle.font = Fonts.ui(.semiBold, size: 16)
        placeholderTitle.textColor = UIColor(Palette.text)
        placeholderDetail.text = Strings.Widgets.createDetail(chief: session.chiefName)
        placeholderDetail.font = Fonts.ui(.regular, size: 14)
        placeholderDetail.textColor = UIColor(Palette.textSecondary)
        placeholderDetail.numberOfLines = 0
        for view in [placeholderGlyph, placeholderTitle, placeholderDetail] {
            view.isUserInteractionEnabled = false
            placeholder.addSubview(view)
        }
        scroll.addSubview(placeholder)

        scroll.delegate = self
        homeWatch = session.watchHome { [weak self] home in self?.follow(home) }
        scriptsWatch = session.scripts.watch { [weak self] in self?.redraw($0) }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self, UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
            self.laidOut = nil
            self.view.setNeedsLayout()
        }
    }

    private func follow(_ home: HomeSnapshot) {
        let next = (home.widgets?.widgets ?? []).map(session.scripts.showing)
        guard next != widgets || home.arrangement != arrangement else { return }
        widgets = next
        arrangement = home.arrangement
        view.setNeedsLayout()
    }

    /// A widget's script drew another card: only that card is drawn again,
    /// unless its height moves what is under it.
    private func redraw(_ id: String) {
        guard let index = widgets.firstIndex(where: { $0.id == id }) else { return }
        let next = session.scripts.showing(widgets[index])
        guard next != widgets[index] else { return }
        widgets[index] = next
        guard let laid = laidOut, laid.widgets.indices.contains(index), laid.widgets[index].id == id, let block = sections[id]?.block else { return view.setNeedsLayout() }
        let embed = embed(next, width: block.frame.width)
        guard embed.height == block.frame.height else { return view.setNeedsLayout() }
        laidOut?.widgets[index] = next
        show(embed, in: block)
    }

    private func embed(_ widget: Widget, width: CGFloat) -> WidgetEmbed {
        let traits = GenUITraits(text: traitCollection.textEnvironment, displayScale: traitCollection.displayScale > 0 ? traitCollection.displayScale : 3)
        return WidgetEmbed(widget: widget, width: width, traits: traits, plugins: session.snapshot.references.genUIServed.plugins, expanded: expandedCharts[widget.id] ?? [])
    }

    private func show(_ embed: WidgetEmbed, in block: GenUIBlockView) {
        let id = embed.widget.id
        block.apply(embed) { [weak self] expanded in
            self?.expandedCharts[id] = expanded
            self?.laidOut = nil
            self?.view.setNeedsLayout()
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width, maxWidth: .greatestFiniteMagnitude)
        guard width > 0 else { return }
        let space = arrangement?.space
        if let laidOut, laidOut.width == width, laidOut.widgets == widgets, laidOut.arrangement == space { return }
        laidOut = (width, widgets, space)
        place(width: width)
    }

    /// Who may delete a widget: its creator, or a server owner; on a server
    /// that gates nothing, anyone.
    private func deletable(_ widget: Widget) -> Bool {
        switch session.gate {
        case .open: return true
        case .cloud(let permissions): return widget.deletable(by: session.home.userId, owner: permissions?.owner == true)
        }
    }

    private func place(width: CGFloat) {
        typealias M = WidgetsPageLayout.Metrics
        let column = WidgetsPageLayout.column(width: width, maxWidth: ContentWidth.maxWidth).width
        let textWidth = WidgetsPageLayout.placeholderTextWidth(column: column)
        func height(_ label: UILabel, _ width: CGFloat) -> CGFloat {
            guard label.text?.isEmpty == false else { return 0 }
            return ceil(label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
        }
        let space = arrangement?.space
        // The sidebar's buttons only where the server lays the sidebar out.
        let arranges = arrangement?.loaded == true
        var kept: [String: SectionViews] = [:]
        var measured: [WidgetsPageLayout.Section] = []
        var embeds: [WidgetEmbed] = []
        for widget in widgets {
            let views = sections[widget.id] ?? {
                let views = SectionViews()
                views.title.font = Fonts.ui(.semiBold, size: 17)
                views.title.textColor = UIColor(Palette.text)
                views.title.numberOfLines = 0
                views.detail.font = Fonts.ui(.regular, size: 14)
                views.detail.textColor = UIColor(Palette.textSecondary)
                views.detail.numberOfLines = 0
                for view in [views.title, views.detail, views.block] { scroll.addSubview(view) }
                return views
            }()
            kept[widget.id] = views
            views.title.text = widget.name
            views.detail.text = widget.description
            let item = Widget.item(widget.id)
            var titles: [(String, Bool, () -> Void)] = []
            if arranges {
                if space?.places(item) == true {
                    titles.append((Strings.Widgets.removeFromSidebar, false, { [weak self] in self?.removeFromSidebar(item) }))
                } else {
                    titles.append((Strings.Widgets.addToSidebar, false, { [weak self] in self?.addToSidebar(item) }))
                }
            }
            if deletable(widget) {
                titles.append((Strings.Widgets.delete, true, { [weak self] in self?.confirmDelete(widget) }))
            }
            views.buttons.forEach { $0.removeFromSuperview() }
            views.buttons = titles.enumerated().map { index, entry in
                let button = UIButton(type: .system)
                button.setTitle(entry.0, for: .normal)
                button.titleLabel?.font = Fonts.ui(.semiBold, size: 15)
                button.tintColor = UIColor(entry.1 ? Palette.iconRed : Palette.iconBlue)
                button.contentHorizontalAlignment = .leading
                button.accessibilityIdentifier = "widget-\(entry.1 ? "delete" : index == 0 && arranges ? "sidebar" : "action"):\(widget.id)"
                let run = entry.2
                button.addAction(UIAction { _ in run() }, for: .touchUpInside)
                scroll.addSubview(button)
                return button
            }
            let embed = embed(widget, width: column)
            embeds.append(embed)
            measured.append(WidgetsPageLayout.Section(
                title: height(views.title, column), description: height(views.detail, column), card: embed.height,
                buttons: views.buttons.map { ceil($0.sizeThatFits(CGSize(width: column, height: M.actionsHeight)).width) }
            ))
        }
        for (id, views) in sections where kept[id] == nil {
            for view in [views.title, views.detail, views.block] + views.buttons { view.removeFromSuperview() }
        }
        sections = kept
        let result = WidgetsPageLayout.layout(width: width, maxWidth: ContentWidth.maxWidth, top: 16, bottom: 32,
                                              placeholderTitle: height(placeholderTitle, textWidth), placeholderDetail: height(placeholderDetail, textWidth),
                                              sections: measured)
        placeholder.frame = result.placeholder
        let origin = result.placeholder.origin
        placeholderGlyph.frame = result.placeholderGlyph.offsetBy(dx: -origin.x, dy: -origin.y)
        placeholderTitle.frame = result.placeholderTitle.offsetBy(dx: -origin.x, dy: -origin.y)
        placeholderDetail.frame = result.placeholderDetail.offsetBy(dx: -origin.x, dy: -origin.y)
        for ((widget, embed), placed) in zip(zip(widgets, embeds), result.sections) {
            guard let views = sections[widget.id] else { continue }
            views.title.frame = placed.title
            views.detail.frame = placed.description ?? .zero
            views.detail.isHidden = placed.description == nil
            views.block.frame = placed.card
            show(embed, in: views.block)
            for (button, frame) in zip(views.buttons, placed.buttons) { button.frame = frame }
        }
        scroll.contentSize = CGSize(width: width, height: result.contentHeight)
        if let focus, let index = widgets.firstIndex(where: { $0.id == focus }), result.sections.indices.contains(index) {
            self.focus = nil
            let top = result.sections[index].title.minY - 8
            let highest = max(-scroll.adjustedContentInset.top, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
            scroll.contentOffset.y = min(max(top - scroll.adjustedContentInset.top, -scroll.adjustedContentInset.top), highest)
        }
    }

    // MARK: Acts

    @objc private func create() {
        ChiefOfStaffAsk.open(Widget.ask, session: session, from: self, admin: false)
    }

    @objc private func pressPlaceholder() { placeholder.backgroundColor = UIColor(Palette.groupedCellHighlight) }
    @objc private func releasePlaceholder() { placeholder.backgroundColor = UIColor(Palette.groupedCard) }

    /// Into the shown space's first list widget, a new one where it has none.
    private func addToSidebar(_ item: String) {
        let store = session.engine.arrangement
        Haptics.play(.drop)
        Task { await store.itemPin(item, kind: .list) }
    }

    private func removeFromSidebar(_ item: String) {
        let store = session.engine.arrangement
        Haptics.play(.drop)
        Task { await store.itemRemove(item) }
    }

    private func confirmDelete(_ widget: Widget) {
        let alert = UIAlertController(title: Strings.Widgets.deleteConfirm(widget.name), message: Strings.Widgets.deleteBody, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Strings.Widgets.delete, style: .destructive) { [weak self] _ in self?.delete(widget) })
        present(alert, animated: true)
    }

    private func delete(_ widget: Widget) {
        let library = session.engine.widgets
        Task { [weak self] in
            do {
                try await library.delete(widget.id)
            } catch {
                guard let self else { return }
                Alerts.show(Strings.Widgets.deleteFailed, Store.describe(error), on: self)
            }
        }
    }
}

extension WidgetsViewController: UIScrollViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) { session.scripts.look() }
}
#endif
