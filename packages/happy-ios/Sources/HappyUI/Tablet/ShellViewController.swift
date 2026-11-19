#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Keep the system action (including its keyboard shortcut), but distinguish
/// invoking it from UIKit changing its columns during a display handoff.
private final class SidebarSplitViewController: UISplitViewController {
    var willToggleSidebar: (() -> Void)?

    override func toggleSidebar(_ sender: Any?) {
        willToggleSidebar?()
        super.toggleSidebar(sender)
    }
}

/// The window's root (docs/IPAD.md). It holds a `UISplitViewController`
/// with the system sidebar, on any device whose window can grow roomy
/// enough (an iPad, an iPhone Duo open in landscape):
///
///     sidebar (primary)        main panel (secondary)
///     [home]                   [chat, profile, …] or the placeholder
///
///     compact column: `phone`, [home, chat, profile, …]
///
/// Home is the sidebar and never pushes: what it opens becomes the main
/// panel's root (`SidebarNavigationController`), and everything opened
/// from there is pushed in the main panel. The system's sidebar button and
/// ⌃⌘S hide the sidebar, giving the main panel the whole window; the choice
/// is kept per window.
///
/// The split view collapses by size class, and this shell also collapses
/// it below `SplitRule.minWidth` and whenever the root isn't a home
/// (onboarding, sign-in) by giving it a compact size class. Collapsing
/// moves the columns' screens onto `phone` as one stack, home first;
/// expanding moves them back (`SplitStack`). The same screens move, so
/// drafts, scroll positions and the selection survive a resize.
///
/// AppCoordinator sees one stack either way (`stack`, `setStack`), and this
/// shell is the delegate of every stack in it.
public final class ShellViewController: UIViewController {
    let context: AppContext
    /// The phone's stack: the split's compact column, and the only one when
    /// there is no split.
    let phone: UINavigationController
    let split: UISplitViewController?
    let sidebar: SidebarNavigationController
    let main: BrowserNavigationController
    /// The secondary column: the main panel's stack held to the column's
    /// safe area (`MainPanelLayout`), under a navigation controller whose
    /// own bar never shows.
    private let column: MainColumnViewController
    private let secondary: UINavigationController
    /// The root that wears the sidebar's button.
    private weak var toggleOwner: UIViewController?
    /// The sidebar's button: the system's symbol and the system's
    /// `toggleSidebar(_:)`, as ⌃⌘S sends it. The split's own
    /// `displayModeButtonItem` is a new object at every change, and shows
    /// nothing outside the bars it places it in itself.
    private lazy var toggle: UIBarButtonItem = {
        let item = UIBarButtonItem(image: UIImage(systemName: "sidebar.left"), primaryAction: UIAction { [weak self] _ in
            self?.split?.toggleSidebar(nil)
        })
        item.accessibilityIdentifier = "sidebar-toggle"
        return item
    }()
    /// The main panel with nothing open.
    let placeholder = MainPanelPlaceholderViewController()
    /// The columns hold the screens; otherwise `phone` holds them all.
    private(set) var isExpanded = false
    private var gestures: [PopGestureDelegate] = []
    /// Moving screens between the stacks: display-mode changes meanwhile
    /// aren't the person's.
    private var rewriting = false
    /// The window is being resized or the split collapsing or expanding:
    /// display-mode changes until it settles are the split's, not the
    /// person's.
    private var resizing = false
    /// UIKit may announce its default columns before the expansion has
    /// applied the window's saved mode, including on a cold launch.
    private var restoringSidebar = false
    /// The sidebar slides over the main panel rather than sits beside it
    /// (`SplitRule.sidebar`, `.over`): a display that folds, open too thin.
    private(set) var overlays = false
    /// The display folds (iOS 27.1's hinge): an iPhone Duo.
    private(set) var folds = false
    /// The voice call's bar across the window's top (`CallController`), and
    /// whether it shows. While it does, the content's safe area starts at its foot.
    let callBar = CallBarView()
    private(set) var callBarShown = false
    /// The bar's own window, over whatever the app presents (`CallBarWindow`).
    private var callWindow: CallBarWindow?
    private lazy var callPresentations = CallPresentations(bar: callBar, root: { [weak self] in self }, foot: { [weak self] in
        guard let self, self.callBarShown else { return 0 }
        return self.callBar.barHeight
    })
    /// What fills the window under the bar: `phone` or the split.
    private var content: UIViewController?

    /// `splits`: hold the split view. Every device does: whether it shows is
    /// the window's width and size classes (`SplitRule`), never the idiom,
    /// so an iPhone Duo open in landscape gets the sidebar and folded the
    /// phone's one stack, and a fold mid-session moves the same screens
    /// between them. A test can leave it out.
    public init(context: AppContext, phone: UINavigationController, splits: Bool = true) {
        self.context = context
        self.phone = phone
        sidebar = SidebarNavigationController(context: context)
        main = BrowserNavigationController(context: context)
        column = MainColumnViewController(main: main)
        secondary = UINavigationController(rootViewController: column)
        split = splits ? SidebarSplitViewController(style: .doubleColumn) : nil
        super.init(nibName: nil, bundle: nil)
        sidebar.shell = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    public override var childForStatusBarStyle: UIViewController? { statusBarOverCall ? nil : isExpanded ? main : phone }
    /// White over the call's bar.
    public override var preferredStatusBarStyle: UIStatusBarStyle { statusBarOverCall ? .lightContent : .default }
    /// The status bar's words are over the call's bar: it shows, and the
    /// status bar runs across the top. iOS 27.1 stands an iPhone Duo's up
    /// the window's side (`verticalBarEdge`), beside the bar over the
    /// app's own ground, where it keeps the app's style.
    private var statusBarOverCall: Bool { callBarShown && !statusBarUpTheSide }
    private var statusBarUpTheSide = false

    private var hasVerticalBar: Bool {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) { return traitCollection.verticalBarEdge != .unspecified }
        #endif
        return false
    }
    public override var childForStatusBarHidden: UIViewController? { isExpanded ? main : phone }
    public override var childForHomeIndicatorAutoHidden: UIViewController? { isExpanded ? main : phone }
    /// A phone's stack decides, so a screen held upright there
    /// (`portraitOnPhone`) holds the window upright; a tablet turns freely.
    public override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        split == nil ? phone.supportedInterfaceOrientations : super.supportedInterfaceOrientations
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedBackground)
        for navigation in [phone, sidebar, main] {
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            navigation.delegate = self
        }
        // UIKit makes a stack's swipe recognizers with its view, and takes
        // them back as their delegate when it does: load both first, or the
        // swipes stay UIKit's own (`PopGestureDelegate`).
        phone.loadViewIfNeeded()
        main.loadViewIfNeeded()
        gestures = [PopGestureDelegate(navigation: phone), PopGestureDelegate(navigation: main)]
        main.setViewControllers([placeholder], animated: false)
        guard let split else {
            embed(phone)
            return
        }
        split.delegate = self
        if UIDevice.current.userInterfaceIdiom == .phone {
            (split as? SidebarSplitViewController)?.willToggleSidebar = { [weak self] in
                guard let self else { return }
                rememberPhoneSidebar(hidden: showsSidebar)
            }
            NotificationCenter.default.addObserver(self, selector: #selector(sceneDidActivate(_:)), name: UIScene.didActivateNotification, object: nil)
        }
        observeHinge()
        registerForTraitChanges([UITraitHorizontalSizeClass.self, UITraitVerticalSizeClass.self]) { (self: Self, _) in self.updateMode() }
        split.preferredSplitBehavior = .tile
        split.presentsWithGesture = true
        // The button is put in the main panel's bar, at its root's leading
        // edge (`placeToggle`), not over the sidebar.
        split.displayModeButtonVisibility = .never
        // Home's ground goes there, so the system's sidebar shows.
        sidebar.traitOverrides.isSidebarColumn = true
        secondary.setNavigationBarHidden(true, animated: false)
        split.setViewController(sidebar, for: .primary)
        split.setViewController(secondary, for: .secondary)
        split.setViewController(phone, for: .compact)
        // Collapsed until a home is the root on a window wide enough.
        split.traitOverrides.horizontalSizeClass = .compact
        embed(split)
    }

    private func embed(_ child: UIViewController) {
        addChild(child)
        child.view.frame = view.bounds
        child.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(child.view)
        child.didMove(toParent: self)
        content = child
        callBar.isHidden = true
    }

    /// The window the bar is drawn in, made with the first call.
    private func barWindow() -> CallBarWindow? {
        if let callWindow { return callWindow }
        guard let scene = view.window?.windowScene else { return nil }
        let window = CallBarWindow(scene: scene, bar: callBar)
        window.host.onLayout = { [weak self] in self?.placeCallBar() }
        callWindow = window
        return window
    }

    // MARK: The call's bar

    /// Slides the call's bar in from above the window, or back out, while
    /// the top of the content's safe area moves down to its foot or back,
    /// on the same curve, and nothing else of the content: Telegram's in-call
    /// status bar (adapted from Telegram-iOS
    /// `Display/Source/Navigation/NavigationController.swift`,
    /// `setForceInCallStatusBar`), the navigation bar pushed down with the
    /// rest rather than covered. Reduce Motion fades it instead.
    func setCallBarShown(_ shown: Bool, animated: Bool) {
        guard shown != callBarShown else { return }
        callBarShown = shown
        let window = barWindow()
        window?.host.shown = shown
        if shown { window?.isHidden = false }
        placeCallBar()
        let hidden = CGAffineTransform(translationX: 0, y: CallBarMotion.hiddenOffset(barHeight: callBar.barHeight))
        let slides = animated && !UIAccessibility.isReduceMotionEnabled
        if shown {
            callBar.isHidden = false
            callBar.transform = slides ? hidden : .identity
            callBar.alpha = slides || !animated ? 1 : 0
        }
        let changes = {
            self.callBar.transform = shown || !slides ? .identity : hidden
            if !slides { self.callBar.alpha = shown ? 1 : 0 }
            self.layoutCallBar()
            self.layOutStacks()
            self.setNeedsStatusBarAppearanceUpdate()
            // What is presented over the app moves with the rest.
            self.callPresentations.setActive(shown)
        }
        let done: (Bool) -> Void = { _ in
            guard !self.callBarShown else { return }
            self.callBar.isHidden = true
            self.callBar.transform = .identity
            self.callBar.alpha = 1
            self.callWindow?.isHidden = true
        }
        guard animated, view.window != nil else {
            changes()
            done(true)
            return
        }
        UIView.animate(withDuration: CallBarMotion.duration, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState], animations: changes, completion: done)
    }

    /// The bar at the window's top, from the window's own safe area and
    /// status bar, and the content's safe area from its foot down
    /// (`CallBarLayout.contentTopInset`).
    private func layoutCallBar() {
        guard let content else { return }
        placeCallBar()
        let top = callBarShown ? CallBarLayout.contentTopInset(barHeight: callBar.barHeight, safeTop: view.safeAreaInsets.top) : 0
        if content.additionalSafeAreaInsets.top != top { content.additionalSafeAreaInsets.top = top }
        if callBarShown { callPresentations.update() }
    }

    /// The content laid out under its new safe-area top, each stack twice:
    /// UIKit moves a stack's bar in one pass but gives its screen the safe
    /// area under the bar only in the next, from where the bar was, so a
    /// bar going away left the screen's top as low as under it, and home's
    /// rows with it.
    private func layOutStacks() {
        content?.view.layoutIfNeeded()
        for navigation in [phone, sidebar, main, secondary] where navigation.viewIfLoaded?.window != nil {
            navigation.view.setNeedsLayout()
            navigation.view.layoutIfNeeded()
        }
    }

    /// The bar alone, where it is when shown; a transform slides it.
    private func placeCallBar() {
        let bounds = view.bounds
        let landscape = bounds.width > bounds.height
        // A fold or a turn can stand the status bar up the side, or lay it back.
        if hasVerticalBar != statusBarUpTheSide {
            statusBarUpTheSide = hasVerticalBar
            if callBarShown { setNeedsStatusBarAppearanceUpdate() }
        }
        callWindow?.host.statusBarUpTheSide = statusBarUpTheSide
        callBar.environment = CallBarView.Environment(
            safeArea: LayoutInsets(view.safeAreaInsets),
            statusBar: view.window?.windowScene?.statusBarManager?.statusBarFrame.height ?? view.safeAreaInsets.top,
            compactWidth: traitCollection.horizontalSizeClass == .compact,
            landscape: landscape
        )
        let waves = CGRect(x: 0, y: 0, width: bounds.width, height: callBar.barHeight + CallWaves.overhang)
        callBar.bounds = CGRect(origin: .zero, size: waves.size)
        callBar.center = CGPoint(x: waves.midX, y: waves.midY)
    }

    // MARK: The one stack

    /// The window's navigation as one stack, root first: home, then what
    /// the main panel shows. The placeholder is never in it.
    var stack: [UIViewController] {
        isExpanded ? SplitStack.collapsed(sidebar: sidebar.viewControllers, main: main.viewControllers, placeholder: placeholder) : phone.viewControllers
    }

    /// Puts `stack` where it belongs: all on the phone's stack, or its root
    /// in the sidebar and the rest in the main panel.
    func setStack(_ stack: [UIViewController], animated: Bool) {
        if isExpanded {
            let columns = SplitStack.expanded(stack, placeholder: placeholder)
            let sameRoot = sidebar.viewControllers.first === columns.sidebar.first
            if !sameRoot { sidebar.setViewControllers(columns.sidebar, animated: false) }
            main.setViewControllers(columns.main, animated: animated && sameRoot)
        } else {
            phone.setViewControllers(stack, animated: animated)
            PhoneDrawer.follow(phone, root: stack.first)
        }
        updateMode()
        followMainPanel()
    }

    /// The agent connection's home the stack is over: its root, or, on an
    /// iPhone, the one behind the place its drawer made the root.
    var agentHome: AgentHomeViewController? {
        if let home = stack.first as? AgentHomeViewController { return home }
        return isExpanded ? nil : PhoneDrawer.home(of: phone) as? AgentHomeViewController
    }

    /// A Happy CLI account's home the stack is over, as `agentHome`.
    var legacyHome: LegacyHomeViewController? {
        if let home = stack.first as? LegacyHomeViewController { return home }
        return isExpanded ? nil : PhoneDrawer.home(of: phone) as? LegacyHomeViewController
    }

    /// The screen on top: the main panel's (its placeholder, with nothing
    /// open) beside the sidebar, the phone's otherwise.
    var topViewController: UIViewController? {
        isExpanded ? main.topViewController : phone.topViewController
    }

    /// A push or pop under way on any of the stacks.
    var stackTransition: (any UIViewControllerTransitionCoordinator)? {
        phone.transitionCoordinator ?? main.transitionCoordinator ?? sidebar.transitionCoordinator
    }

    /// What an account switch dissolves: the whole split beside the
    /// sidebar, the phone's stack otherwise.
    var crossfadeView: UIView {
        isExpanded ? (split?.view ?? phone.view) : phone.view
    }

    /// The sidebar is beside the main panel, rather than hidden.
    var showsSidebar: Bool {
        guard isExpanded, let split else { return false }
        return split.displayMode != .secondaryOnly
    }

    /// Home's sidebar in view: beside the main panel, or on a phone home
    /// made the root again, whatever was pushed over it going. A search
    /// open over it closes, as its results would cover it.
    func revealHome() {
        agentHome?.endSearch()
        if isExpanded { return setSidebarHidden(false) }
        guard let home = agentHome else { return }
        if let drawer = PhoneDrawer.of(phone) { drawer.showHome() } else { setStack([home], animated: true) }
    }

    /// Hides or shows the sidebar, as its button and ⌃⌘S do.
    func setSidebarHidden(_ hidden: Bool) {
        guard isExpanded, let split else { return }
        rememberPhoneSidebar(hidden: hidden)
        if hidden { split.hide(.primary) } else { split.show(.primary) }
    }

    private func rememberPhoneSidebar(hidden: Bool) {
        guard UIDevice.current.userInterfaceIdiom == .phone,
              Self.acceptsSidebarChoice(active: view.window?.windowScene?.activationState == .foregroundActive,
                                        beside: isExpanded && !overlays, moving: rewriting || resizing || restoringSidebar) else { return }
        sidebarHidden = hidden
    }

    // MARK: Opening from the sidebar

    /// What the sidebar opens: the main panel's new root. The same thing
    /// again goes back to its root rather than open a second copy.
    func showInMain(_ controller: UIViewController, animated: Bool) {
        let current = main.viewControllers.first.flatMap { $0 === placeholder ? nil : $0 }
        switch SplitStack.opening(MainPanelKey.of(controller), current: current.flatMap(MainPanelKey.of)) {
        case .backToRoot:
            main.popToRootViewController(animated: animated)
        case .replace:
            main.setViewControllers([controller], animated: false)
        }
        followMainPanel()
        // Over the main panel, the sidebar makes way for what it opened.
        if overlays, let split, split.displayMode != .secondaryOnly { split.hide(.primary) }
    }

    /// The sidebar's button, first at the leading edge of the main panel's
    /// root while the window is split; it says hide or show as the
    /// sidebar is.
    private func placeToggle() {
        guard let split else { return }
        toggle.accessibilityLabel = split.displayMode == .secondaryOnly ? Strings.Tablet.showSidebar : Strings.Tablet.hideSidebar
        let owner = isExpanded ? main.viewControllers.first : nil
        if let old = toggleOwner, old !== owner {
            old.navigationItem.leftBarButtonItems = old.navigationItem.leftBarButtonItems?.filter { $0 !== toggle }
        }
        toggleOwner = owner
        guard let item = owner?.navigationItem else { return }
        let others = (item.leftBarButtonItems ?? []).filter { $0 !== toggle }
        if item.leftBarButtonItems?.first !== toggle { item.leftBarButtonItems = [toggle] + others }
        item.leftItemsSupplementBackButton = true
    }

    /// `controller`'s bar starts with the sidebar's button.
    func wearsToggle(_ controller: UIViewController) -> Bool {
        controller.navigationItem.leftBarButtonItems?.first === toggle
    }

    /// The sidebar's selection follows the main panel's root.
    private func followMainPanel() {
        placeToggle()
        updateTopEdges()
        let root = isExpanded ? main.viewControllers.first.flatMap { $0 === placeholder ? nil : $0 } : nil
        let home = isExpanded ? sidebar.viewControllers.first : phone.viewControllers.first
        (home as? MainPanelFollowing)?.mainPanelDidShow(root)
    }

    // MARK: The main panel's top edge

    /// The scroll views whose soft top edge this shell turned off.
    private let unshadedEdges = NSHashTable<UIScrollView>.weakObjects()

    /// iOS 26 shades a scroll view's top softly under its bar, but only
    /// across the scroll view: in the main panel that is the panel, which
    /// starts where the floating sidebar ends, so the shade stopped in a
    /// hard line above the sidebar. While the sidebar floats beside them
    /// the main panel's screens go without it, and their top is the
    /// column's own ground right across; the chats keep their own header
    /// fade (`HeaderScrimView`). With the sidebar hidden or the window a
    /// phone's, the panel is the whole width and the shade comes back.
    private func updateTopEdges() {
        guard #available(iOS 26.0, *) else { return }
        let shown = showsSidebar ? main.viewControllers.flatMap { Self.topScrollViews(in: $0.viewIfLoaded) } : []
        for scroll in unshadedEdges.allObjects where !shown.contains(where: { $0 === scroll }) {
            scroll.topEdgeEffect.isHidden = false
            unshadedEdges.remove(scroll)
        }
        for scroll in shown where !scroll.topEdgeEffect.isHidden {
            scroll.topEdgeEffect.isHidden = true
            unshadedEdges.add(scroll)
        }
    }

    /// The outermost scroll views in `view`: a scroll view's own are its
    /// content, under no bar.
    private static func topScrollViews(in view: UIView?) -> [UIScrollView] {
        guard let view else { return [] }
        if let scroll = view as? UIScrollView { return [scroll] }
        return view.subviews.flatMap { topScrollViews(in: $0) }
    }

    // MARK: Mode

    public override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        // Split View, Slide Over and Stage Manager resizes, and rotation.
        resizing = true
        updateMode(width: size.width)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.settle() }
    }

    /// Where a display folded partway divides the window (iOS 27.1): the
    /// active division regions, in this view. None while it is flat or
    /// closed, or on a device that doesn't fold.
    private var divisions: [CGRect] {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) { return view.reservedRegions(kind: .division).map(\.frame) }
        #endif
        return []
    }

    /// The hinge moved (iOS 27.1, `UIHingeInteraction`): a display folded
    /// partway or flat again moves the sidebar's edge to the crease or back.
    /// Its first update says whether the display folds at all.
    private func observeHinge() {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            view.addInteraction(UIHingeInteraction { [weak self] _, update in
                self?.folds = update.hinge != nil
                // The division regions follow the hinge in the same update.
                DispatchQueue.main.async { self?.updateMode(animated: true) }
            })
        }
        #endif
    }

    /// After the layout pass that collapsed or expanded the split.
    private func settle() {
        DispatchQueue.main.async { [weak self] in self?.resizing = false }
    }

    public override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        updateMode()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutCallBar()
        syncStacks()
    }

    /// Collapses or expands the split for a window `width` wide (the
    /// current one by default) and the stack's root. `animated`: the
    /// sidebar's width moves in an animation, as when the display folds
    /// partway and its edge goes to the crease.
    func updateMode(width: CGFloat? = nil, animated: Bool = false) {
        guard let split, isViewLoaded else { return }
        // Mid-resize the crease is the old window's; layout asks again.
        let creases = width == nil ? divisions : []
        let width = width ?? view.bounds.width
        let sidebarWidth = SplitRule.sidebarWidth(window: CGSize(width: width, height: view.bounds.height), divisions: creases,
                                                  sidebarOnLeft: view.effectiveUserInterfaceLayoutDirection == .leftToRight,
                                                  scale: traitCollection.displayScale)
        if split.preferredPrimaryColumnWidth != sidebarWidth {
            let resize = {
                split.minimumPrimaryColumnWidth = sidebarWidth
                split.maximumPrimaryColumnWidth = sidebarWidth
                split.preferredPrimaryColumnWidth = sidebarWidth
                if animated { split.view.layoutIfNeeded() }
            }
            if animated, isExpanded {
                UIView.animate(withDuration: 0.35, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction], animations: resize)
            } else {
                resize()
            }
        }
        let placement = SplitRule.sidebar(
            width: width,
            isRegularWidth: traitCollection.horizontalSizeClass == .regular,
            isRegularHeight: traitCollection.verticalSizeClass != .compact,
            folds: folds,
            // A place an iPhone's drawer made the root has its home behind it.
            showsHome: Self.isHome(stack.first) || agentHome != nil || legacyHome != nil
        )
        let wanted = placement != .none
        if wanted, overlays != (placement == .over) {
            overlays = placement == .over
            split.preferredSplitBehavior = overlays ? .overlay : .tile
            if isExpanded {
                resizing = true
                settle()
                split.preferredDisplayMode = preferredMode
                if !overlays { DispatchQueue.main.async { [weak self] in self?.restoreSidebar() } }
            }
        }
        let forcedCompact = split.traitOverrides.contains(UITraitHorizontalSizeClass.self)
        if wanted == forcedCompact {
            resizing = true
            settle()
            if wanted {
                split.traitOverrides.remove(UITraitHorizontalSizeClass.self)
            } else {
                split.traitOverrides.horizontalSizeClass = .compact
            }
        }
    }

    /// The screens follow the split: in the columns while it is expanded,
    /// on the phone's stack while collapsed. The delegate moves them just
    /// before the split changes; this catches the first layout, which
    /// asks no delegate.
    private func syncStacks() {
        guard let split else { return }
        if split.isCollapsed, isExpanded { collapseStacks() }
        if !split.isCollapsed, !isExpanded { expandStacks() }
    }

    static func isHome(_ controller: UIViewController?) -> Bool {
        controller is LegacyHomeViewController || controller is AgentHomeViewController
    }

    private func collapseStacks() {
        guard isExpanded else { return }
        rewriting = true
        defer { rewriting = false }
        let stack = SplitStack.collapsed(sidebar: sidebar.viewControllers, main: main.viewControllers, placeholder: placeholder)
        isExpanded = false
        ScreenMoves.perform(in: view) {
            sidebar.setViewControllers([], animated: false)
            main.setViewControllers([placeholder], animated: false)
            leave(sidebar, main)
        }
        phone.setViewControllers(stack, animated: false)
        (stack.first as? AgentHomeViewController)?.updateDrawer()
        (stack.first as? LegacyHomeViewController)?.updateDrawer()
        placeToggle()
        updateTopEdges()
        (stack.first as? MainPanelFollowing)?.mainPanelDidShow(nil)
        setNeedsStatusBarAppearanceUpdate()
    }

    private func expandStacks() {
        guard !isExpanded else { return }
        rewriting = true
        restoringSidebar = true
        defer { rewriting = false }
        let columns = SplitStack.expanded(PhoneDrawer.release(phone), placeholder: placeholder)
        isExpanded = true
        ScreenMoves.perform(in: view) {
            phone.setViewControllers([], animated: false)
            leave(phone)
        }
        sidebar.setViewControllers(columns.sidebar, animated: false)
        (columns.sidebar.first as? AgentHomeViewController)?.updateDrawer()
        (columns.sidebar.first as? LegacyHomeViewController)?.updateDrawer()
        main.setViewControllers(columns.main, animated: false)
        followMainPanel()
        setNeedsStatusBarAppearanceUpdate()
        // The window's choice: the split comes back as it was left, the
        // sidebar hidden if the person hid it.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            defer { restoringSidebar = false }
            restoreSidebar()
        }
    }

    /// The screens just taken off `stacks` hear they disappeared now, before
    /// the stack they move to tells them they appeared: a stack set without
    /// animation says so at its next layout, which may come after the other
    /// stack's.
    private func leave(_ stacks: UINavigationController...) {
        for stack in stacks where stack.isViewLoaded {
            stack.view.setNeedsLayout()
            stack.view.layoutIfNeeded()
        }
    }

    // MARK: The window's choice

    static let sidebarHiddenKey = "happy.sidebarHidden"

    /// Only the phone's split needs an on-disk choice. UIKit keeps the
    /// iPad's existing per-window session state. Use the session's ID, not
    /// its transient display or hinge traits, so a fold keeps the choice.
    static func sidebarDefaultsKey(sceneID: String) -> String { "\(sidebarHiddenKey).\(sceneID)" }

    private(set) var sidebarHidden: Bool {
        get {
            guard let session = view.window?.windowScene?.session else { return false }
            if let hidden = session.userInfo?[Self.sidebarHiddenKey] as? Bool { return hidden }
            return UIDevice.current.userInterfaceIdiom == .phone &&
                UserDefaults.standard.bool(forKey: Self.sidebarDefaultsKey(sceneID: session.persistentIdentifier))
        }
        set {
            guard let session = view.window?.windowScene?.session else { return }
            var info = session.userInfo ?? [:]
            info[Self.sidebarHiddenKey] = newValue
            session.userInfo = info
            if UIDevice.current.userInterfaceIdiom == .phone {
                let key = Self.sidebarDefaultsKey(sceneID: session.persistentIdentifier)
                if newValue { UserDefaults.standard.set(true, forKey: key) }
                else { UserDefaults.standard.removeObject(forKey: key) }
            }
        }
    }

    @objc private func sceneDidActivate(_ note: Notification) {
        guard let scene = note.object as? UIWindowScene, scene === view.window?.windowScene else { return }
        // UIKit may report the outer display while the Duo is inactive.
        // Its automatic column changes do not replace the saved choice.
        restoreSidebar()
    }

    private func restoreSidebar() {
        guard let split, isExpanded, !overlays else { return }
        UIView.performWithoutAnimation {
            let mode = preferredMode
            if split.preferredDisplayMode != mode { split.preferredDisplayMode = mode }
            if sidebarHidden, split.displayMode != .secondaryOnly { split.hide(.primary) }
        }
    }

    /// Beside the main panel, as the person left it. Over it, put away,
    /// unless the main panel has nothing to show.
    private var preferredMode: UISplitViewController.DisplayMode {
        if overlays { return main.viewControllers.first === placeholder ? .oneOverSecondary : .secondaryOnly }
        return sidebarHidden ? .secondaryOnly : .oneBesideSecondary
    }

    public override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        split?.preferredDisplayMode = preferredMode
        updateMode()
    }
}

extension ShellViewController: UISplitViewControllerDelegate {
    public func splitViewController(_ svc: UISplitViewController, topColumnForCollapsingToProposedTopColumn proposedTopColumn: UISplitViewController.Column) -> UISplitViewController.Column {
        collapseStacks()
        return .compact
    }

    public func splitViewController(_ svc: UISplitViewController, displayModeForExpandingToProposedDisplayMode proposedDisplayMode: UISplitViewController.DisplayMode) -> UISplitViewController.DisplayMode {
        expandStacks()
        return preferredMode
    }

    public func splitViewController(_ svc: UISplitViewController, willChangeTo displayMode: UISplitViewController.DisplayMode) {
        // The sidebar coming or going, whoever moved it: the main panel's
        // top edge and the button's words follow once the mode has changed.
        DispatchQueue.main.async { [weak self] in
            self?.updateTopEdges()
            self?.placeToggle()
        }
        guard UIDevice.current.userInterfaceIdiom != .phone,
              Self.acceptsSidebarChoice(active: view.window?.windowScene?.activationState == .foregroundActive,
                                        beside: isExpanded && !overlays && !svc.isCollapsed,
                                        moving: rewriting || resizing || restoringSidebar) else { return }
        // iPad keeps UIKit's existing display-mode handling. On the Duo,
        // the explicit action above saves the choice instead.
        switch displayMode {
        case .secondaryOnly: sidebarHidden = true
        case .oneBesideSecondary: sidebarHidden = false
        default: return
        }
        // Kept through rotation and resizing, which go back to the
        // preferred mode.
        if svc.preferredDisplayMode != displayMode { svc.preferredDisplayMode = displayMode }
    }

    static func acceptsSidebarChoice(active: Bool, beside: Bool, moving: Bool) -> Bool {
        active && beside && !moving
    }
}

extension ShellViewController: UINavigationControllerDelegate {
    public func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        Self.minimalBackButtons(in: navigationController)
        // Before the screen slides in, so its top never flashes the shade.
        if navigationController === main { updateTopEdges() }
    }

    public func navigationController(_ navigationController: UINavigationController, didShow viewController: UIViewController, animated: Bool) {
        // An interactive pop that was cancelled ends here on the screen it
        // started from.
        if navigationController === main { followMainPanel() }
        CallController.shared.topDidChange()
    }

    /// Every screen in the stack, legacy and agent alike, is gone back to
    /// with the chevron alone in its glass circle: never "Back" nor the
    /// screen's title. Said before the bar draws the screen coming in.
    static func minimalBackButtons(in navigation: UINavigationController) {
        for controller in navigation.viewControllers where controller.navigationItem.backButtonDisplayMode != .minimal {
            controller.navigationItem.backButtonDisplayMode = .minimal
            controller.navigationItem.backButtonTitle = nil
        }
    }

    /// A screen with its own way in and out (new work from home's dock)
    /// brings it; every other one slides as UIKit's does. A pop the
    /// system's swipe is driving is UIKit's own: a screen's animator there
    /// would leave the swipe with nothing to drive, and it would not start.
    public func navigationController(
        _ navigationController: UINavigationController, animationControllerFor operation: UINavigationController.Operation,
        from fromVC: UIViewController, to toVC: UIViewController
    ) -> (any UIViewControllerAnimatedTransitioning)? {
        if operation == .pop, gestures.contains(where: { $0.isSwiping }) { return nil }
        switch operation {
        case .push: return (toVC as? NavigationTransitionProviding)?.navigationTransition(.push, other: fromVC)
        case .pop: return (fromVC as? NavigationTransitionProviding)?.navigationTransition(.pop, other: toVC)
        default: return nil
        }
    }
}

/// The secondary column's content: the main panel's stack, held to the
/// column's horizontal safe area, outside which the floating sidebar is.
final class MainColumnViewController: UIViewController {
    let main: UINavigationController

    init(main: UINavigationController) {
        self.main = main
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var childForStatusBarStyle: UIViewController? { main }
    override var childForStatusBarHidden: UIViewController? { main }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        addChild(main)
        view.addSubview(main.view)
        main.didMove(toParent: self)
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        // The sidebar coming or going: the panel follows, in its animation.
        view.setNeedsLayout()
        view.layoutIfNeeded()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let layout = MainPanelLayout(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets),
                                     sidebarOnLeft: view.effectiveUserInterfaceLayoutDirection == .leftToRight)
        main.view.setLayoutFrame(layout.panel)
    }
}

/// A home that keeps the row of what the main panel shows selected.
@MainActor
protocol MainPanelFollowing: AnyObject {
    /// The main panel's root beside the sidebar; nil with nothing open, or
    /// when the window is a phone, where nothing stays selected.
    func mainPanelDidShow(_ root: UIViewController?)
}

/// The sidebar's stack: home alone. A push onto it (every way home opens
/// something) becomes the main panel's new root instead.
final class SidebarNavigationController: BrowserNavigationController {
    weak var shell: ShellViewController?

    override func pushViewController(_ viewController: UIViewController, animated: Bool) {
        guard let shell, shell.isExpanded, !viewControllers.isEmpty else {
            super.pushViewController(viewController, animated: animated)
            return
        }
        shell.showInMain(viewController, animated: animated)
    }
}

/// What a main panel's root stands for, so opening the same thing from the
/// sidebar again goes back to it rather than open a second copy.
@MainActor
enum MainPanelKey {
    private final class Box {
        let key: String
        init(_ key: String) { self.key = key }
    }

    private static let keys = NSMapTable<UIViewController, Box>.weakToStrongObjects()

    /// Names what `controller` shows, for a screen the type doesn't tell.
    static func record(_ key: String, for controller: UIViewController) {
        keys.setObject(Box(key), forKey: controller)
    }

    static func of(_ controller: UIViewController) -> String? {
        if let box = keys.object(forKey: controller) { return box.key }
        if let route = TabletRoutes.route(of: controller) { return "route:\(route)" }
        if let chat = controller as? ChatViewController, !chat.shownAgentId.isEmpty { return "agent:\(chat.shownAgentId)" }
        if controller is SettingsViewController { return "settings" }
        if controller is ArtifactsViewController { return "artifacts" }
        if controller is AutomationsViewController { return "automations" }
        if controller is FeedViewController { return "feed" }
        if controller is InboxViewController { return "inbox" }
        return nil
    }
}

/// A screen whose own content takes the back swipe while it has somewhere
/// to go back to: the browser, with history. UIKit's pop doesn't begin
/// then, so the swipe goes back a page; on the first page it closes the
/// screen as everywhere else.
@MainActor
protocol TakesBackSwipe: AnyObject {
    var takesBackSwipe: Bool { get }
}

/// UIKit's own swipe back, kept wherever there is something to go back
/// to. UIKit stops its edge swipe on a screen whose back button is hidden
/// or replaced (happy-app's plain headers, a bar item at the left);
/// react-native-screens' stack keeps it, and so does this. The swipe is
/// the system's: its gesture, its animation, iOS 26's swipe from anywhere
/// on the screen included. Only when it may begin is decided here.
final class PopGestureDelegate: NSObject, UIGestureRecognizerDelegate {
    private weak var navigation: UINavigationController?
    private weak var edgeSystem: (any UIGestureRecognizerDelegate)?
    private weak var contentSystem: (any UIGestureRecognizerDelegate)?

    init(navigation: UINavigationController) {
        self.navigation = navigation
        edgeSystem = navigation.interactivePopGestureRecognizer?.delegate
        if #available(iOS 26.0, *) { contentSystem = navigation.interactiveContentPopGestureRecognizer?.delegate }
        super.init()
        navigation.interactivePopGestureRecognizer?.delegate = self
        if #available(iOS 26.0, *) { navigation.interactiveContentPopGestureRecognizer?.delegate = self }
    }

    /// The edge or content swipe is under the finger now.
    var isSwiping: Bool {
        guard let navigation else { return false }
        var gestures = [navigation.interactivePopGestureRecognizer]
        if #available(iOS 26.0, *) { gestures.append(navigation.interactiveContentPopGestureRecognizer) }
        return gestures.contains { $0?.state == .began || $0?.state == .changed }
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard let navigation else { return false }
        var begins = navigation.viewControllers.count > 1 && navigation.transitionCoordinator == nil
            && !(navigation.topViewController.map(Self.takesBackSwipe) ?? false)
        if #available(iOS 26.0, *), gesture === navigation.interactiveContentPopGestureRecognizer {
            // Unlike the edge recognizer, the content pan can begin anywhere.
            // Leave vertical scrolling and the opposite direction to content.
            let velocity = (gesture as? UIPanGestureRecognizer)?.velocity(in: navigation.view) ?? .zero
            let leading = navigation.view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? -velocity.x : velocity.x
            begins = begins && leading > abs(velocity.y)
        }
        return begins
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if isContent(gesture), Self.hasHorizontalContent(above: touch.view) { return false }
        let result = system(for: gesture)?.gestureRecognizer?(gesture, shouldReceive: touch) ?? true
        return result
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive event: UIEvent) -> Bool {
        let result = system(for: gesture)?.gestureRecognizer?(gesture, shouldReceive: event) ?? true
        return result
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        // UIKit knows its scroll-view pans, but UltraList's physics pan is a
        // regular pan that also begins for horizontal motion. It must wait
        // for the native pop rather than race it.
        if let navigation, navigation.viewControllers.count > 1,
           other is UIPanGestureRecognizer, let view = other.view,
           let top = navigation.topViewController?.viewIfLoaded, view.isDescendant(of: top) {
            if gesture === navigation.interactivePopGestureRecognizer { return true }
            if isContent(gesture), !Self.hasHorizontalContent(above: view), Self.isScrollPan(other) { return true }
        }
        let result = system(for: gesture)?.gestureRecognizer?(gesture, shouldBeRequiredToFailBy: other) ?? false
        return result
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        let result = system(for: gesture)?.gestureRecognizer?(gesture, shouldRequireFailureOf: other) ?? false
        return result
    }

    private func isContent(_ gesture: UIGestureRecognizer) -> Bool {
        if #available(iOS 26.0, *) { return gesture === navigation?.interactiveContentPopGestureRecognizer }
        return false
    }

    /// Forward only UIKit's public delegate decisions. Advertising all of
    /// its private selectors makes the replacement delegate look like the
    /// internal transition object, and the native swipes stop receiving touches.
    private func system(for gesture: UIGestureRecognizer) -> (any UIGestureRecognizerDelegate)? {
        isContent(gesture) ? contentSystem : edgeSystem
    }

    /// Whether `controller`, or a screen inside it, goes back on its own.
    private static func takesBackSwipe(_ controller: UIViewController) -> Bool {
        if let owner = controller as? TakesBackSwipe, owner.takesBackSwipe { return true }
        return controller.children.contains(where: takesBackSwipe)
    }

    static func isScrollPan(_ gesture: UIGestureRecognizer) -> Bool {
        if let scroll = gesture.view as? UIScrollView { return gesture === scroll.panGestureRecognizer }
        return (gesture.view?.superview as? UltraScrollView)?.contentView === gesture.view
    }

    static func hasHorizontalContent(above view: UIView?) -> Bool {
        var ancestor = view
        while let current = ancestor {
            if current is HorizontalListView { return true }
            if let scroll = current as? UIScrollView,
               scroll.isScrollEnabled, scroll.contentSize.width > scroll.bounds.width + 1 {
                return true
            }
            ancestor = current.superview
        }
        return false
    }
}
#endif
