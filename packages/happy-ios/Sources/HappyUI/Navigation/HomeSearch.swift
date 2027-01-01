#if canImport(UIKit)
import HappyLayout
import UIKit

/// Home's search: a field that is the first thing in home's list, inside
/// what scrolls (`SidebarList.head`) until it opens, when home takes it out
/// over its own view (`onWillBegin`). It says what is typed (`onBegin`, `onChange`, `onEnd`); home
/// answers over its list (`HomeSearchResultsView`).
///
/// On a phone (`Form.phone`, `HomeSearchLayout`) it is a pill with its words
/// centred that opens as Telegram's does: up into the header's row, its
/// words to its leading edge, and a round ✕ grows beside it. The iPad's
/// sidebar has UIKit's plain search field with Cancel beside it, and it
/// stays where it is (`Form.sidebar`, `SidebarSearchLayout`). Open, either
/// has what search looks for under it (`HomeSearchScopes`).
@MainActor
final class HomeSearchField: UIView, UITextFieldDelegate {
    enum Form { case phone, sidebar }

    let field = HomeSearchTextField()
    /// Closes search: the phone's ✕, or the sidebar's Cancel.
    let close = UIButton(configuration: .glass())
    let cancel = UIButton(configuration: .plain())
    /// What it looks for, there while it is open; Everything each time it opens.
    let scopes = HomeSearchScopes()
    /// The open pill's glass, under `fill`, the resting one's: a card's own
    /// colour, as the list's are.
    private let glass = UIVisualEffectView(effect: nil)
    private let fill = UIView()
    private let glyph = UIImageView(image: .icon(.ionicons("search-outline"), size: HomeSearchLayout.Metrics.glyph).withRenderingMode(.alwaysTemplate))
    private let label = UILabel()
    /// Closed, a tap opens it and a drag is the list's, as on a row: the
    /// text field itself would keep the finger.
    private lazy var tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    /// The list's rows' own face, a size over the sidebar's.
    private static let phoneFont = Fonts.ui(.regular, size: 17)
    private let placeholder: String

    private(set) var isActive = false
    var query: String { field.text ?? "" }
    /// It is about to open, and isn't being edited yet.
    var onWillBegin: (() -> Void)?
    var onBegin: (() -> Void)?
    var onChange: ((String) -> Void)?
    /// Whether it goes with a motion.
    var onEnd: ((_ animated: Bool) -> Void)?
    /// Whether search may open now.
    var canBegin: () -> Bool = { true }

    var form: Form = .phone {
        didSet { if form != oldValue { applyForm() } }
    }

    init(placeholder: String) {
        self.placeholder = placeholder
        super.init(frame: .zero)
        glass.cornerConfiguration = .capsule()
        glass.isUserInteractionEnabled = false
        fill.backgroundColor = UIColor(Palette.groupedCard)
        fill.cornerConfiguration = .capsule()
        fill.isUserInteractionEnabled = false
        glyph.tintColor = UIColor(Palette.textSecondary)
        glyph.contentMode = .center
        label.text = placeholder
        label.font = Self.phoneFont
        label.textColor = UIColor(Palette.textSecondary)
        label.isAccessibilityElement = false
        field.borderStyle = .none
        field.returnKeyType = .search
        field.clearButtonMode = .whileEditing
        field.delegate = self
        field.accessibilityIdentifier = "search-field"
        field.accessibilityLabel = placeholder
        field.accessibilityTraits.insert(.searchField)
        field.addAction(UIAction { [weak self] _ in self?.changed() }, for: .editingChanged)

        close.configuration?.image = .icon(.ionicons("close"), size: 24)
        close.configuration?.cornerStyle = .capsule
        close.configuration?.contentInsets = .zero
        close.tintColor = UIColor(Palette.headerTint)
        close.accessibilityLabel = Strings.close
        close.accessibilityIdentifier = "search-cancel"
        cancel.configuration?.title = Strings.Common.cancel
        cancel.configuration?.contentInsets = .zero
        cancel.configuration?.baseForegroundColor = UIColor(Palette.headerTint)
        cancel.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(.medium, size: 16)
            return attributes
        }
        cancel.accessibilityIdentifier = "search-cancel"
        for button in [close, cancel] {
            button.addAction(UIAction { [weak self] _ in self?.end() }, for: .primaryActionTriggered)
        }
        for view in [glass, fill, field, glyph, label, close, cancel, scopes] { addSubview(view) }
        scopes.alpha = 0
        addGestureRecognizer(tap)
        applyForm()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func applyForm() {
        let phone = form == .phone
        for view in [glass, fill, glyph, close] { view.isHidden = !phone }
        label.isHidden = !phone || !query.isEmpty
        cancel.isHidden = phone || !isActive
        field.pads = phone
        field.leftViewMode = phone ? .never : .always
        field.placeholder = phone ? nil : placeholder
        field.font = phone ? Self.phoneFont : Fonts.ui(.regular, size: 16)
        field.backgroundColor = phone ? .clear : UIColor(Palette.groupedCard)
        scopes.onSidebar = !phone
        field.layer.cornerRadius = phone ? 0 : SidebarSearchLayout.Metrics.height / 2
        field.layer.cornerCurve = .continuous
        field.clipsToBounds = !phone
    }

    // MARK: The phone's

    /// "Search", for the layout.
    var placeholderSize: CGSize {
        label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: HomeSearchLayout.Metrics.height))
    }

    /// Everything where `layout` says, in the host's coordinates; the view
    /// covers its whole host only to place it. Within an animation it all
    /// goes there together.
    func apply(_ layout: HomeSearchLayout, in bounds: CGRect) {
        frame = bounds
        alpha = layout.alpha
        isUserInteractionEnabled = layout.alpha > 0.5
        glass.frame = layout.field
        fill.frame = layout.field
        fill.alpha = layout.homeAlpha
        glass.effect = isActive ? Self.openGlass : nil
        // At the leading edge, whatever the keyboard's language.
        field.textAlignment = effectiveUserInterfaceLayoutDirection == .rightToLeft ? .right : .left
        field.frame = layout.field
        field.layoutIfNeeded()
        glyph.frame = layout.glyph.offsetBy(dx: layout.field.minX, dy: layout.field.minY)
        label.frame = layout.placeholder.offsetBy(dx: layout.field.minX, dy: layout.field.minY)
        // Full size and scaled, so its glyph grows with it.
        close.bounds = CGRect(x: 0, y: 0, width: HomeSearchLayout.Metrics.height, height: HomeSearchLayout.Metrics.height)
        close.center = CGPoint(x: layout.close.midX, y: layout.close.midY)
        let scale = max(0.01, layout.closeScale)
        close.transform = CGAffineTransform(scaleX: scale, y: scale)
        close.alpha = layout.closeScale
        scopes.frame = layout.scopes
        scopes.alpha = layout.scopesAlpha
        scopes.layoutIfNeeded()
    }

    private static let openGlass = UIGlassEffect(style: .regular)

    // MARK: The sidebar's

    /// Cancel's width while search is open, nil while it is closed.
    var cancelWidth: CGFloat? {
        isActive ? cancel.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: SidebarSearchLayout.Metrics.height)).width : nil
    }

    func apply(_ layout: SidebarSearchLayout, in bounds: CGRect) {
        frame = bounds
        field.setLayoutFrame(layout.field)
        cancel.setLayoutFrame(layout.cancel ?? .zero)
        scopes.setLayoutFrame(layout.scopes)
        let shown: CGFloat = isActive ? 1 : 0
        if scopes.alpha != shown {
            // In step with the results under it.
            HomeSearchMotion.animate(window != nil, travels: false) { self.scopes.alpha = shown }
        }
        alpha = layout.alpha
        isUserInteractionEnabled = layout.alpha > 0.5
    }

    // MARK: Opening and closing

    /// Opens it as a tap on it does.
    func begin() {
        guard !isActive, !isHidden, canBegin() else { return }
        onWillBegin?()
        if !field.becomeFirstResponder() { opened() }
    }

    @objc private func tapped() { begin() }

    func textFieldShouldBeginEditing(_ textField: UITextField) -> Bool {
        if isActive { return true }
        guard canBegin() else { return false }
        onWillBegin?()
        return true
    }

    func textFieldDidBeginEditing(_ textField: UITextField) { opened() }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return false
    }

    private func opened() {
        guard !isActive else { return }
        isActive = true
        scopes.select(.everything)
        tap.isEnabled = false
        cancel.isHidden = form == .phone
        onBegin?()
    }

    private func changed() {
        label.isHidden = form != .phone || !query.isEmpty
        guard isActive else { return }
        onChange?(query)
    }

    /// Search closes: the query goes at once and home comes back.
    func end(animated: Bool = true) {
        guard isActive else { return }
        isActive = false
        tap.isEnabled = true
        field.text = ""
        label.isHidden = form != .phone
        cancel.isHidden = true
        field.resignFirstResponder()
        onEnd?(animated)
    }

    override func accessibilityPerformEscape() -> Bool {
        guard isActive else { return false }
        end()
        return true
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit != nil && !isActive && field.frame.contains(point) ? self : hit
    }

    /// Only its controls take touches; the rest are the list's.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        field.frame.contains(point) || [close, cancel, scopes].contains { !$0.isHidden && $0.alpha > 0.01 && $0.frame.contains(point) }
    }
}

/// UIKit's search field, whose text the phone's pill holds clear of the
/// magnifier it draws itself (`HomeSearchLayout.Metrics.textLeading`).
final class HomeSearchTextField: UISearchTextField {
    var pads = false {
        didSet { if pads != oldValue { setNeedsLayout() } }
    }

    override func textRect(forBounds bounds: CGRect) -> CGRect { pads ? padded(bounds, trailing: HomeSearchLayout.Metrics.textTrailing) : super.textRect(forBounds: bounds) }

    override func editingRect(forBounds bounds: CGRect) -> CGRect {
        // Clear of ⓧ, which is there while there is text.
        pads ? padded(bounds, trailing: HomeSearchLayout.Metrics.height) : super.editingRect(forBounds: bounds)
    }

    private func padded(_ bounds: CGRect, trailing: CGFloat) -> CGRect {
        let leading = HomeSearchLayout.Metrics.textLeading
        let rightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        return bounds.inset(by: UIEdgeInsets(top: 0, left: rightToLeft ? trailing : leading, bottom: 0, right: rightToLeft ? leading : trailing))
    }
}

/// How search opens and closes: one spring for the pill, the header, the
/// list and the results, each turned round from where it stands. The iPad's
/// sidebar, where nothing travels, and Reduce Motion have a plain fade.
@MainActor
enum HomeSearchMotion {
    static let duration: TimeInterval = 0.35
    static let fade: TimeInterval = 0.2

    static func animate(_ animated: Bool = true, travels: Bool, _ changes: @escaping () -> Void, completion: @escaping () -> Void = {}) {
        guard animated else {
            UIView.performWithoutAnimation(changes)
            return completion()
        }
        let options: UIView.AnimationOptions = [.beginFromCurrentState, .allowUserInteraction]
        if travels {
            UIView.animate(springDuration: duration, bounce: 0, options: options, animations: changes) { _ in completion() }
        } else {
            UIView.animate(withDuration: fade, delay: 0, options: options.union(.curveEaseOut), animations: changes) { _ in completion() }
        }
    }
}

/// The navigation bar while home's search opens over it (Steve: the one
/// place the standard header may go). It is never hidden, which would take
/// its room and swipe back with it: it goes up and fades with the pill, and
/// once it is away home's items are taken out of it, so all there is to see
/// is nothing. A screen opened from search therefore finds a whole bar to
/// put its own back and title in, and coming back an empty one.
///
/// A vertical bar (an iPhone Duo's) is beside the field, not under it, and
/// UIKit doesn't bring its buttons back once they are taken out: the items
/// stay (`keepsBarInSearch`), and the title's bar goes out of sight, and so
/// out of the way of touches on the field and ✕, as ever.
@MainActor
final class HomeSearchHeader {
    private unowned let host: AgentHomeViewController
    /// Home's items are out of the bar.
    private(set) var isAway = false

    init(host: AgentHomeViewController) { self.host = host }

    private var bar: UINavigationBar? { host.navigationController?.navigationBar }
    private var isOnTop: Bool { host.navigationController?.topViewController === host }

    /// Where the header's buttons start, in `view`, wherever the bar has
    /// gone (its centre and bounds are its own, not its transform's). Read
    /// from the title while it is in the bar: an open iPhone Duo's taller
    /// bar starts its row a little under its own top.
    func top(in view: UIView) -> CGFloat? {
        guard let bar, let superview = bar.superview, view.window != nil else { return kept }
        if let title = host.navigationItem.titleView, title.isDescendant(of: bar), title.bounds.height > 0 {
            inBar = title.convert(CGPoint(x: 0, y: title.bounds.midY), to: bar).y - bar.bounds.minY - HomeSearchLayout.Metrics.height / 2
        } else if !isAway {
            inBar = 0
        }
        let top = view.convert(CGPoint(x: 0, y: bar.center.y - bar.bounds.height / 2), from: superview).y + inBar
        kept = top
        return top
    }
    /// How far under the bar's top its row stood when last in it.
    private var inBar: CGFloat = 0
    private var kept: CGFloat?

    /// What the system draws over the ends of the header's row, in `view`:
    /// an open iPhone Duo's clock and battery stand in its corner, in no
    /// safe area. The bar keeps its own items clear; the field that opens
    /// into its row has to ask.
    /// `below` its top, `height` tall: the row's own, or the one under it.
    func occludedSides(in view: UIView, below: CGFloat = 0, height: CGFloat = HomeSearchLayout.Metrics.height) -> LayoutInsets {
        var sides = LayoutInsets.zero
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *), let top = top(in: view) {
            let row = CGRect(x: 0, y: top + below, width: view.bounds.width, height: height)
            for region in view.reservedRegions(kind: .occlusion) where region.frame.intersects(row) {
                if region.frame.midX > row.midX { sides.right = max(sides.right, row.maxX - region.frame.minX) }
                else { sides.left = max(sides.left, region.frame.maxX) }
            }
        }
        #endif
        return sides
    }

    /// It is open, and the bar out of sight: its items go.
    func didLeave() {
        guard !isAway, !host.keepsBarInSearch else { return }
        isAway = true
        host.updateBar()
    }

    /// Search closes: the items are back, still out of sight, to come down.
    func willReturn() {
        guard isAway else { return }
        isAway = false
        host.updateBar()
        bar?.layoutIfNeeded()
    }

    /// The bar as search has it, while home is the screen.
    func place(lift: CGFloat, alpha: CGFloat) {
        guard isOnTop, host.isStanding, let bar else { return }
        bar.transform = CGAffineTransform(translationX: 0, y: lift)
        bar.alpha = alpha
    }

    /// Home is the screen again; with search still open, its bar is out of
    /// the field's way.
    func homeStands() {
        guard host.isSearching else { return }
        didLeave()
        bar?.alpha = 0
    }

    /// Home goes: the bar is the next screen's, whole.
    func homeLeaves() {
        if host.isSearching { didLeave() }
        guard let bar else { return }
        for key in ["transform", "opacity"] { bar.layer.removeAnimation(forKey: key) }
        bar.transform = .identity
        bar.alpha = 1
    }
}

@MainActor
enum HomeToolbar {
    static func show(for host: UIViewController, animated: Bool) {
        guard let navigation = host.navigationController else { return }
        navigation.setToolbarHidden(hidden(host, in: navigation), animated: animated)
    }

    static func leave(_ host: UIViewController, animated: Bool) {
        guard let navigation = host.navigationController, let next = navigation.topViewController,
              next !== host else { return }
        navigation.setToolbarHidden(hidden(next, in: navigation), animated: animated)
    }

    /// None to show, home's search open over its foot, or the drawer out: its floating bar would take the
    /// touches meant for the drawer under it.
    private static func hidden(_ host: UIViewController, in navigation: UINavigationController) -> Bool {
        host.toolbarItems?.isEmpty != false || (host as? AgentHomeViewController)?.isSearching == true || PhoneDrawer.of(navigation)?.isOut == true
    }
}
#endif
