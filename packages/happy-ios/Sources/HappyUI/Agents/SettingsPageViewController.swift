#if canImport(UIKit)
import HappyAnalytics
import HappyLayout
import UIKit

/// One of settings' nested pages (Appearance, Account, Voice, Support us):
/// its rows in the same grouped cards as the main page, under the bar, a
/// card's footer under it. `rows` is asked again whenever a row changes
/// something the page shows; a page with state of its own subclasses and
/// overrides `makeRows`, calling `reload` when it changes.
class SettingsPageViewController: UIViewController, AnalyticsPlaced {
    private let rowsFor: (() -> [[SettingsRow]])?
    private let screen: AnalyticsEvent.Screen?
    /// The catalog's name for this page (`screen_viewed`); nil sends nothing.
    var analyticsScreen: AnalyticsEvent.Screen? { screen }
    let scroll = UIScrollView()
    private var cards: [SettingsCardView] = []
    private lazy var footers = SettingsFooters(in: scroll)
    private lazy var headers = SettingsFooters(in: scroll, headers: true)
    private(set) var rows: [[SettingsRow]] = []
    private var settingsLayout = SettingsLayout(width: 0, nameHeight: 0, subtitleHeight: 0, cards: [], searching: true)
    /// The row home's search found, scrolled to and flashed once shown.
    var reveal: String?
    private var appeared = false
    /// The keyboard's top in the view, as its last notification said; nil
    /// while it is down.
    private var keyboardTop: CGFloat?

    /// What the page shows, card by card: for the tests. Headers and
    /// footers are placed in layout, so reading them lays out first: a
    /// `reload` whose frame hasn't come yet reads as it will draw.
    var shownRowIDs: [[String]] { rows.map { $0.map(\.id) } }
    var shownFooters: [String] { view.layoutIfNeeded(); return footers.texts }
    var shownHeaders: [String] { view.layoutIfNeeded(); return headers.texts }
    /// The row `id` as the page shows it.
    func shownRow(_ id: String) -> SettingsRow? { rows.joined().first { $0.id == id } }
    /// Runs the row `id`'s action, as a finger on it would.
    func tapRow(_ id: String) { shownRow(id)?.action?() }

    init(title: String, screen: AnalyticsEvent.Screen? = nil, rows: (() -> [[SettingsRow]])? = nil) {
        rowsFor = rows
        self.screen = screen
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(typingBegan(_:)), name: UITextField.textDidBeginEditingNotification, object: nil)
        reload()
    }

    /// A page with fields (the Gen UI secret forms) scrolls over the
    /// keyboard: its rows end above it, and the field being typed in rises
    /// clear of it with the keyboard's own animation.
    @objc private func keyboardWillChange(_ note: Notification) {
        guard isViewLoaded, let window = view.window,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = view.convert(end, from: window.screen.coordinateSpace)
        // Undocked (an iPad's floating or split keyboard) it covers nothing.
        let docked = local.maxY >= view.bounds.maxY - 1
        let top: CGFloat? = !docked || local.isEmpty || local.minY >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : local.minY
        guard top != keyboardTop else { return }
        keyboardTop = top
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
        guard duration > 0 else {
            view.setNeedsLayout()
            view.layoutIfNeeded()
            return revealTyping(animated: false)
        }
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
            self.revealTyping(animated: false)
        }
    }

    /// Next from one field to another under the keyboard: that one rises too.
    @objc private func typingBegan(_ note: Notification) {
        guard (note.object as? UIView)?.superview === scroll else { return }
        revealTyping(animated: true)
    }

    /// Scrolls the field being typed in, if this page has one, clear of
    /// the bar and the keyboard.
    private func revealTyping(animated: Bool) {
        guard let field = scroll.subviews.first(where: { $0.isFirstResponder }),
              let y = settingsLayout.fieldOffset(field.frame, offset: scroll.contentOffset.y, viewport: scroll.bounds.height, insets: LayoutInsets(scroll.adjustedContentInset)) else { return }
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: animated)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
        appeared = true
        showRevealed()
        // A row that hasn't come by now isn't coming: never jump to it later.
        if reveal != nil { DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.reveal = nil } }
    }

    /// Scrolls to the row `reveal` names and flashes it, once: a page whose
    /// rows are read from the server has it a moment after it appears.
    private func showRevealed() {
        guard appeared, let id = reveal, let card = rows.firstIndex(where: { $0.contains { $0.id == id } }),
              let index = rows[card].firstIndex(where: { $0.id == id }), cards.indices.contains(card) else { return }
        reveal = nil
        view.layoutIfNeeded()
        if let y = settingsLayout.revealOffset(card: card, row: index, viewport: scroll.bounds.height, insets: LayoutInsets(scroll.adjustedContentInset)) {
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: true)
        }
        cards[card].flash(index)
    }

    /// Where row `id`'s title sits in the scroll view, as last laid out:
    /// for a field laid over an empty row.
    func titleFrame(_ id: String) -> CGRect? {
        for (index, card) in rows.enumerated() where settingsLayout.cards.indices.contains(index) {
            guard let row = card.firstIndex(where: { $0.id == id }) else { continue }
            let laid = settingsLayout.cards[index]
            guard laid.rows.indices.contains(row) else { return nil }
            return laid.rows[row].title.offsetBy(dx: laid.frame.minX, dy: laid.frame.minY)
        }
        return nil
    }

    /// The page's rows, card by card.
    func makeRows() -> [[SettingsRow]] { rowsFor?() ?? [] }

    func reload() {
        guard isViewLoaded else { return }
        rows = SettingsAnalytics.instrumented(makeRows()) { [weak self] in self?.analyticsScreen }.filter { !$0.isEmpty }.map { card in
            card.map { row in
                var row = row
                // A switch or a choice may change what the page shows.
                if let action = row.action { row.action = { [weak self] in action(); self?.reload() } }
                if let toggled = row.toggled { row.toggled = { [weak self] on in toggled(on); self?.reload() } }
                return row
            }
        }
        while cards.count < rows.count { let card = SettingsCardView(); scroll.addSubview(card); cards.append(card) }
        while cards.count > rows.count { cards.removeLast().removeFromSuperview() }
        view.setNeedsLayout()
        if reveal != nil, appeared { DispatchQueue.main.async { [weak self] in self?.showRevealed() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let specs = SettingsCardView.specs(rows, width: width, traits: traitCollection)
        let layout = SettingsLayout(width: width, nameHeight: 0, subtitleHeight: 0, cards: specs, footers: SettingsCardView.footers(rows, width: width), headers: SettingsCardView.headers(rows), searching: true)
        settingsLayout = layout
        for (index, card) in cards.enumerated() where layout.cards.indices.contains(index) {
            card.frame = layout.cards[index].frame
            card.show(rows[index], layout: layout.cards[index])
        }
        footers.show(rows.map { $0.last?.footer }, layout: layout.cards)
        headers.show(rows.map { $0.first?.header }, layout: layout.cards)
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
        let bottom = SettingsLayout.keyboardInset(keyboardTop: keyboardTop, height: view.bounds.height, safeBottom: view.safeAreaInsets.bottom)
        if scroll.contentInset.bottom != bottom {
            scroll.contentInset.bottom = bottom
            scroll.verticalScrollIndicatorInsets.bottom = bottom
        }
    }
}
#endif
