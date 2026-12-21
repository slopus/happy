#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The phone's drawer (Steve, iPhone and Android alike): a panel from the
/// leading edge over the dimmed screen. At its top the account's switcher
/// (its picture and name; a tap opens the accounts' menu), then Home, the
/// places (Activity, Artifacts, a server's Plugins and Pipelines) and the
/// Surfaces the person is in, and Settings at its foot (`Drawer`).
///
/// It opens from ☰ in the bar (home's, beside its account, which switches;
/// a place's, where back would be), and from a swipe over a root: from the
/// edge, and from 40 in (`DrawerLayout.startsInside`). Over a pushed screen
/// (a chat) every swipe is back's, the edge's and iOS 26's from anywhere
/// alike, and the drawer waits for its root. The swipe from inside yields
/// to what moves sideways under the finger: a list that scrolls sideways,
/// text, a row's own swipe (`swipeStarts`). Picking a place,
/// Settings among them, makes its screen the stack's root in home's place
/// (no push), whatever was pushed going with it, and closes the drawer;
/// what that screen opens is pushed over it, and back returns to it. Home
/// is kept the while, so going back to it finds it as it was.
///
/// One per navigation stack (`attach`), holding the home it serves; a
/// root that is neither (another account's home, Start) lets it go
/// (`follow`). The iPad keeps its sidebar and has none, as does an iPhone
/// Duo open (`release`).
///
/// A Happy CLI account's home (`LegacyHomeViewController`) has one too, as
/// a Happy Cluster home does: it has no places, so its drawer is the
/// account's switcher, Home and Settings.
///
/// Plugins is a place here and on the iPad's sidebar, and a row of
/// Settings too (Steve: desktop has it in Settings alone).
@MainActor
final class PhoneDrawer: NSObject {
    let home: UIViewController
    private let context: AppContext
    private let id: String
    private weak var navigation: UINavigationController?
    private let container = UIView()
    private let dim = UIView()
    private let panel = UIView()
    let list = SidebarList()
    let foot = SidebarList()
    private let switcher: AccountSwitcher
    private lazy var edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swiped(_:)))
    private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(swiped(_:)))
    /// The swipe from inside the screen, on any screen of the stack.
    private(set) lazy var inside = UIPanGestureRecognizer(target: self, action: #selector(swiped(_:)))
    /// 0 shut, 1 open.
    private(set) var progress: CGFloat = 0
    private var swipeStart: CGFloat = 0
    private var layout: DrawerLayout?
    /// The row whose screen is the root: Home's, or a place's.
    private(set) var shownId = Drawer.homeId
    private weak var shownRoot: UIViewController?

    /// Over the floating toolbar, whose glass is drawn above the stack's views.
    private static let depth: CGFloat = 10_000

    /// Where a stack keeps its drawer: it goes with the stack.
    private static var key: UInt8 = 0

    /// The drawer serving `navigation`, if any.
    static func of(_ navigation: UINavigationController) -> PhoneDrawer? {
        objc_getAssociatedObject(navigation, &key) as? PhoneDrawer
    }

    private static func keep(_ drawer: PhoneDrawer?, on navigation: UINavigationController) {
        objc_setAssociatedObject(navigation, &key, drawer, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    /// `home`'s drawer on its stack: the one there if it is home's, else a
    /// new one in the place of any other.
    @discardableResult
    static func attach(home: UIViewController, context: AppContext, id: String, to navigation: UINavigationController) -> PhoneDrawer {
        if let drawer = of(navigation), drawer.home === home { return drawer }
        of(navigation)?.detach()
        let drawer = PhoneDrawer(home: home, context: context, id: id, navigation: navigation)
        keep(drawer, on: navigation)
        return drawer
    }

    /// The stack's root is now `root`: a drawer that serves neither it nor
    /// its home goes.
    static func follow(_ navigation: UINavigationController, root: UIViewController?) {
        guard let drawer = of(navigation), let root, root !== drawer.shownRoot else { return }
        // Home put back by another way (a notification's chat over it): the
        // drawer says Home again.
        guard root !== drawer.home else { return drawer.homeShown() }
        drawer.detach()
        keep(nil, on: navigation)
    }

    /// The split takes the stack (an iPhone Duo opened): its sidebar is
    /// home, as the iPad's, so the drawer goes. A place the drawer made
    /// the root follows home again, without ☰.
    static func release(_ navigation: UINavigationController) -> [UIViewController] {
        let stack = navigation.viewControllers
        guard let drawer = of(navigation) else { return stack }
        drawer.detach()
        keep(nil, on: navigation)
        guard let root = stack.first, root === drawer.shownRoot else { return stack }
        root.navigationItem.leftBarButtonItem = nil
        return [drawer.home] + stack
    }

    /// The home the stack serves: its root, or the one behind a place the
    /// drawer put there.
    static func home(of navigation: UINavigationController) -> UIViewController? {
        guard let drawer = of(navigation), let root = navigation.viewControllers.first else { return nil }
        return root === drawer.home || root === drawer.shownRoot ? drawer.home : nil
    }

    /// The home as a Happy Cluster home: its rows are the drawer's places.
    /// Nil for a Happy CLI account's, which has none.
    private var agentHome: AgentHomeViewController? { home as? AgentHomeViewController }

    private init(home: UIViewController, context: AppContext, id: String, navigation: UINavigationController) {
        self.home = home
        self.context = context
        self.id = id
        self.navigation = navigation
        switcher = AccountSwitcher(context: context, controller: navigation)
        super.init()
        container.isHidden = true
        container.accessibilityViewIsModal = true
        container.accessibilityIdentifier = "drawer"
        container.frame = navigation.view.bounds
        container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        dim.backgroundColor = .black
        dim.alpha = 0
        dim.isAccessibilityElement = true
        dim.accessibilityLabel = Strings.Drawer.close
        dim.accessibilityTraits = .button
        dim.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(dimTapped)))
        container.addSubview(dim)
        panel.backgroundColor = UIColor(Palette.groupedGround)
        panel.layer.cornerRadius = DrawerLayout.Metrics.radius
        panel.layer.cornerCurve = .continuous
        panel.layer.maskedCorners = navigation.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
            ? [.layerMinXMinYCorner, .layerMinXMaxYCorner] : [.layerMaxXMinYCorner, .layerMaxXMaxYCorner]
        panel.clipsToBounds = true
        container.addSubview(panel)
        let images = Session.session(for: id, context: context)?.images
        list.images = images
        list.accessibilityIdentifier = "drawer-list"
        // The drawer starts its list below the switcher. On Duo, UIKit's
        // top scroll effect would shade Home under the vertical bar.
        if #available(iOS 26.0, *) { list.edge.topEdgeEffect.isHidden = true }
        list.onSelect = { [weak self] row in self?.select(row) }
        list.spaceRemoval = { [weak self] row in self?.agentHome?.spaceRemoval(row) }
        foot.images = images
        foot.accessibilityIdentifier = "drawer-foot"
        foot.onSelect = { [weak self] row in self?.select(row) }
        foot.panGestureRecognizer?.isEnabled = false
        panel.addSubview(list)
        panel.addSubview(foot)
        panel.addSubview(switcher.view)
        foot.apply([Drawer.settingsRow(label: Strings.Drawer.settings)])
        navigation.view.addSubview(container)
        edge.edges = navigation.view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? .right : .left
        edge.delegate = self
        navigation.view.addGestureRecognizer(edge)
        inside.maximumNumberOfTouches = 1
        inside.delegate = self
        navigation.view.addGestureRecognizer(inside)
        pan.delegate = self
        container.addGestureRecognizer(pan)
        agentHome?.onRows = { [weak self] rows in self?.show(rows) }
        show(agentHome?.drawerRows ?? [])
        list.selectedRowId = shownId
    }

    private func detach() {
        container.removeFromSuperview()
        fitToolbar()
        edge.view?.removeGestureRecognizer(edge)
        inside.view?.removeGestureRecognizer(inside)
        agentHome?.onRows = nil
    }

    private var rightToLeft: Bool { navigation?.view.effectiveUserInterfaceLayoutDirection == .rightToLeft }

    private func show(_ rows: [Row]) {
        list.apply(Drawer.items(rows, home: Drawer.homeRow(label: Strings.Drawer.home)))
    }

    /// A place's root wears this where a pushed screen has back.
    func menuItem() -> UIBarButtonItem {
        HeaderBar.menuItem { [weak self] in self?.open() }
    }

    // MARK: Opening and closing

    /// Over a root only (☰, the edge, the swipe from inside), with nothing
    /// presented and nothing moving: over a pushed screen a swipe goes back.
    var canOpen: Bool {
        guard let navigation, navigation.presentedViewController == nil, navigation.transitionCoordinator == nil,
              let root = navigation.viewControllers.first, root === home || root === shownRoot,
              navigation.viewControllers.count == 1 else { return false }
        return root !== home || agentHome?.isSearching != true
    }

    /// Whether a finger down at `point` (in the stack's view) on `view` may
    /// start the swipe from inside: not in the edge's strip, and not on
    /// anything that moves sideways itself (a list that scrolls sideways,
    /// text that selects or edits, a page). A row's own swipe and other
    /// pans are waited for instead (`shouldRequireFailureOf`).
    func swipeStarts(at point: CGPoint, on view: UIView?) -> Bool {
        guard let host = navigation?.view,
              DrawerLayout.startsInside(x: point.x, width: host.bounds.width, rightToLeft: rightToLeft) else { return false }
        var current = view
        while let ancestor = current, ancestor !== host {
            if ancestor is UITextInput || ancestor is MessageTextSelectionView { return false }
            current = ancestor.superview
        }
        return !PopGestureDelegate.hasHorizontalContent(above: view)
    }

    func open(animated: Bool = true) {
        guard canOpen else { return }
        prepare()
        settle(open: true, animated: animated, velocity: 0)
    }

    /// Out, or on its way: Home's toolbar waits (`HomeToolbar`).
    var isOut: Bool { !container.isHidden }

    func close(animated: Bool = true) {
        guard !container.isHidden else { return }
        settle(open: false, animated: animated, velocity: 0)
    }

    /// Shown and laid out for the screen as it is now, still shut. In the
    /// stack's own view, so what it holds can present (the switcher's menu
    /// finds no view controller to present from over the bare window), and
    /// above everything there: iOS 26's floating toolbar is drawn over the
    /// stack's other views, so it sits under the drawer only by depth.
    private func prepare() {
        guard let navigation, container.isHidden else { return }
        // The keyboard would stand over the panel.
        navigation.view.endEditing(true)
        let host: UIView = navigation.view
        if container.superview !== host { host.addSubview(container) }
        container.frame = host.bounds
        container.layer.zPosition = Self.depth
        host.bringSubviewToFront(container)
        container.isHidden = false
        // Its floating toolbar takes the touches under it whatever the
        // depth (the drawer's Settings, over Home's search): away while out.
        fitToolbar()
        layOut()
        list.selectedRowId = shownId
        foot.selectedRowId = shownId
        set(progress: progress)
    }

    private func layOut() {
        guard let host = container.superview else { return }
        let bounds = container.bounds
        let safe = LayoutInsets(host.safeAreaInsets)
        let width = DrawerLayout.width(for: bounds.width)
        switcher.maximumWidth = max(0, width - 2 * DrawerLayout.Metrics.side)
        let header = switcher.view.sizeThatFits(.zero)
        let layout = DrawerLayout(size: bounds.size, safeArea: safe, header: header, footerHeight: DrawerLayout.footerHeight(width: width), rightToLeft: rightToLeft)
        self.layout = layout
        dim.frame = bounds
        // The panel's own coordinates: everything in it moves with it.
        panel.transform = .identity
        panel.frame = layout.panel
        let origin = layout.panel.origin
        switcher.view.frame = layout.header.offsetBy(dx: -origin.x, dy: -origin.y)
        list.frame = layout.list.offsetBy(dx: -origin.x, dy: -origin.y)
        foot.frame = layout.footer.offsetBy(dx: -origin.x, dy: -origin.y)
        list.setInsets(.zero, indicator: .zero, keepsTop: true)
        foot.setInsets(.zero, indicator: .zero, keepsTop: true)
    }

    private func set(progress: CGFloat) {
        self.progress = progress
        let width = layout?.panel.width ?? 0
        panel.transform = CGAffineTransform(translationX: DrawerLayout.offset(progress: progress, width: width, rightToLeft: rightToLeft), y: 0)
        dim.alpha = progress * DrawerLayout.Metrics.dim
    }

    private func settle(open: Bool, animated: Bool, velocity: CGFloat) {
        if !open { list.closeSwipe(animated: false) }
        let target: CGFloat = open ? 1 : 0
        let done = { [weak self] (_: Bool) in
            guard let self, progress == target else { return }
            if !open {
                container.isHidden = true
                fitToolbar()
            }
            UIAccessibility.post(notification: .screenChanged, argument: open ? switcher.view : nil)
        }
        guard animated, !UIAccessibility.isReduceMotionEnabled else {
            set(progress: target)
            return done(true)
        }
        let width = max(1, layout?.panel.width ?? 1)
        let distance = abs(target - progress) * width
        let spring = distance > 0 ? min(30, abs(velocity) / distance) : 0
        UIView.animate(withDuration: DrawerLayout.Metrics.duration, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: spring,
                       options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.set(progress: target)
        } completion: { finished in done(finished) }
    }

    /// The toolbar as the screen under it wants it, now the drawer is out or in.
    private func fitToolbar() {
        guard let top = navigation?.topViewController else { return }
        HomeToolbar.show(for: top, animated: true)
    }

    @objc private func dimTapped() { close() }

    /// A swipe in from the edge opens it, one across the open panel or the
    /// dimmed screen beside it shuts it; either follows the finger and
    /// settles where it is let go.
    @objc private func swiped(_ gesture: UIPanGestureRecognizer) {
        guard let view = navigation?.view else { return }
        let width = layout?.panel.width ?? DrawerLayout.width(for: view.bounds.width)
        let translation = gesture.translation(in: view).x
        switch gesture.state {
        case .began:
            prepare()
            swipeStart = progress
        case .changed:
            set(progress: DrawerLayout.progress(from: swipeStart, translation: translation, width: width, rightToLeft: rightToLeft))
        case .ended:
            let velocity = gesture.velocity(in: view).x
            settle(open: DrawerLayout.settlesOpen(progress: progress, velocity: velocity, rightToLeft: rightToLeft), animated: true, velocity: velocity)
        case .cancelled, .failed:
            settle(open: swipeStart > 0.5, animated: true, velocity: 0)
        default:
            break
        }
    }

    // MARK: Picking

    func select(_ row: Row) {
        if row.openSpace != nil {
            guard let viewer = agentHome?.place(row) else { return }
            close(animated: false)
            navigation?.present(viewer, animated: true)
            return
        }
        switch row.id {
        case shownId where (navigation?.viewControllers.count ?? 1) == 1:
            close()
        case shownId:
            // Opened over a pushed screen: back to the place itself.
            guard let root = navigation?.viewControllers.first else { return close() }
            show(root, rowId: row.id)
        case Drawer.homeId:
            show(home, rowId: row.id)
        case Drawer.settingsId:
            let settings = SettingsViewController(context: context, computer: id)
            settings.navigationItem.leftBarButtonItem = menuItem()
            show(settings, rowId: row.id)
        case _ where row.targetKind == "bot":
            show(home, rowId: Drawer.homeId)
            agentHome?.open(row)
        case _ where row.isSurface:
            open(surface: row)
        default:
            guard let screen = agentHome?.place(row) else { return }
            screen.navigationItem.leftBarButtonItem = menuItem()
            show(screen, rowId: row.id)
        }
    }

    /// A Surface's row: what one kept for an artifact points at (a document
    /// in its editor) or a vault, a place as the others are; a chat's or a
    /// kept bot's or task's conversation, pushed over home as its row
    /// there would push it.
    private func open(surface row: Row) {
        guard SurfaceKinds.opensScreen(row) else {
            show(home, rowId: Drawer.homeId)
            agentHome?.open(row)
            return
        }
        Task { [weak self] in
            guard let screen = await self?.agentHome?.surfaceScreen(row), let self else { return }
            screen.navigationItem.leftBarButtonItem = menuItem()
            show(screen, rowId: row.id)
        }
    }

    /// `root` in the stack's place, without a push, as the drawer closes over it.
    private func show(_ root: UIViewController, rowId: String) {
        guard let navigation else { return }
        // A stack set while it moves is dropped: after the move, then.
        if let transition = navigation.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { [weak self] _ in self?.show(root, rowId: rowId) }
            return
        }
        shownId = rowId
        shownRoot = root === home ? nil : root
        list.selectedRowId = rowId
        foot.selectedRowId = rowId
        if navigation.viewControllers != [root] {
            UIView.performWithoutAnimation {
                if let shell = navigation.parent as? ShellViewController {
                    shell.setStack([root], animated: false)
                } else {
                    navigation.setViewControllers([root], animated: false)
                }
                navigation.view.layoutIfNeeded()
            }
            container.superview?.bringSubviewToFront(container)
        }
        close()
    }

    /// Home made the root again from elsewhere (a link, the call's
    /// `navigate`), so the drawer says Home.
    func showHome() {
        show(home, rowId: Drawer.homeId)
    }

    /// Home is the root again, put there without the drawer.
    private func homeShown() {
        shownId = Drawer.homeId
        shownRoot = nil
        list.selectedRowId = shownId
        foot.selectedRowId = shownId
    }
}

extension PhoneDrawer: UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        if gesture === edge { return container.isHidden && canOpen }
        if gesture === inside {
            guard container.isHidden, canOpen, let view = navigation?.view else { return false }
            // A finger that holds a row carries it sideways too.
            if let held = view.hitTest(inside.location(in: view), with: nil), SidebarList.holding(held)?.isHeld == true { return false }
            // Only a swipe toward the open side; up and down is the screen's.
            let velocity = inside.velocity(in: view)
            let opening = rightToLeft ? -velocity.x : velocity.x
            return opening > abs(velocity.y)
        }
        guard gesture === pan, !container.isHidden, let view = navigation?.view else { return false }
        // Only a swipe toward the closed side; the list scrolls up and down.
        let velocity = pan.velocity(in: view)
        let closing = rightToLeft ? velocity.x > 0 : velocity.x < 0
        return closing && abs(velocity.x) > abs(velocity.y)
    }

    /// The screen's own pans (a list's scroll, a row's swipe) wait for the
    /// edge's, as they do for back: a swipe from the edge opens the drawer
    /// instead of being taken by whatever list is under the finger. Where
    /// the drawer can't open the edge fails at once and they go on.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        guard let navigation, let under = other.view, other !== pan, other !== edge, other !== inside else { return false }
        if gesture === pan {
            // The nearer swipe on a Space owns a horizontal drag. The
            // drawer still closes by dragging anywhere else in the panel.
            if let shortcut = under as? SidebarItemView, shortcut.row.openSpace != nil { return false }
            // The list's own pan would take a sideways swipe across the
            // panel: it waits, and goes on at once when the swipe is up or
            // down (the drawer's fails to begin).
            return other is UIPanGestureRecognizer && under.isDescendant(of: panel)
        }
        if gesture === inside {
            // iOS 26's back swipe from anywhere, and the lists' scrolling,
            // wait for it, as they wait for back's.
            if #available(iOS 26.0, *), other === navigation.interactiveContentPopGestureRecognizer { return true }
            return PopGestureDelegate.isScrollPan(other) && under.isDescendant(of: navigation.view)
        }
        guard gesture === edge, other is UIPanGestureRecognizer else { return false }
        return under.isDescendant(of: navigation.view)
    }

    /// The swipes that open it take no touch while it is out, so nothing
    /// in it (its Settings, a row, its list's scroll) waits on them.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if gesture === edge || gesture === inside, !container.isHidden { return false }
        guard gesture === inside else { return true }
        guard let view = navigation?.view else { return false }
        return swipeStarts(at: touch.location(in: view), on: touch.view)
    }

    /// The swipe from inside waits for the screen's own sideways pans (a
    /// row's swipe, a page's drag) to fail: they began under the finger
    /// and are the nearer thing.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        guard gesture === inside, let navigation, let under = other.view, other is UIPanGestureRecognizer,
              other !== pan, other !== edge, !(other is UIScreenEdgePanGestureRecognizer),
              !PopGestureDelegate.isScrollPan(other), other !== navigation.interactivePopGestureRecognizer else { return false }
        if #available(iOS 26.0, *), other === navigation.interactiveContentPopGestureRecognizer { return false }
        return under.isDescendant(of: navigation.view)
    }
}
#endif
