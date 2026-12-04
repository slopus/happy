#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Home for an agent connection: its V2 under a clear navigation bar, the
/// list running under it with iOS 26's soft scroll edge as the bar's shade.
/// At the left the account switcher (`AccountSwitcher`): the active
/// account's picture and name, the name giving way to the link's status
/// while the computer isn't live; a tap opens the accounts' menu, which
/// switches. Settings (but on an iPhone) and the call are at the right.
/// Search is the first thing in the list, a field that opens up into the
/// header's row as Telegram's does (`HomeSearchField`, `HomeSearchLayout`),
/// the header going up out of its way (`HomeSearchHeader`); what it finds
/// shows over home. Compose and the microphone are in UIKit's bottom
/// toolbar, or compose alone at the foot of the vertical bar where there is
/// one (an iPhone Duo). Folded, a Duo has no title and no field in the list
/// either (`HomeRail.isCompact`): the account's picture, under the clock,
/// and search are buttons up that bar.
///
/// On an iPhone the face is the bar's title, centred, ☰ is at the left and
/// opens the drawer (`PhoneDrawer`), as a swipe in from the edge does; the drawer holds the
/// accounts too, the places and Settings, and home lists the bots, tasks
/// and projects (`Drawer.home`).
///
/// As the split's sidebar (`SidebarColumnTrait`), on iPad or an open Duo,
/// there is no drawer: the places open from New Tab. The header keeps the
/// switcher and the call: the field stays where it is, with Cancel beside
/// it (`SidebarSearchLayout`); settings, the microphone and compose are in
/// the bar at its foot (`SidebarBottomBar`).
final class AgentHomeViewController: UIViewController, ComposeHosting {
    private let context: AppContext
    private let id: String
    var connectionID: String { id }
    private let v2: HomeViewController
    #if DEBUG || HAPPY_FIXTURES
    var home: HomeViewController { v2 }
    #endif
    /// Search, at the head of the list.
    private(set) lazy var search = HomeSearchField(placeholder: Strings.search)
    /// The navigation bar while search is open over it.
    private(set) lazy var searchHeader = HomeSearchHeader(host: self)
    /// The bar at the foot, as the iPad's sidebar has it.
    private(set) lazy var bottomBar = SidebarBottomBar(
        composeTitle: Strings.newWork,
        onSettings: { [weak self] in self?.openSettings() },
        onCompose: { [weak self] in self?.compose() }
    )
    /// Prominent in the round button's fill, black in light and white in
    /// dark, as the iPad sidebar's New Tab is; at the end of the
    /// toolbar.
    private lazy var composeItem: UIBarButtonItem = {
        let item = HeaderBar.composeItem { [weak self] in self?.compose() }
        item.sharesBackground = false
        item.style = .prominent
        item.tintColor = UIColor(Palette.composeFill)
        return item
    }()
    /// Compose beside a vertical bar: home's own button at the foot of the
    /// bar's column (`RailComposeLayout`), in compose's
    /// prominent glass. Up the bar, UIKit moved it to the top after a push
    /// and back. It stands in the navigation's view, over the bar and under
    /// the drawer, so a push doesn't carry it off with home: it fades where
    /// it is as the bar's own buttons do (`fadeRailCompose`), and while
    /// search is open, whose close takes its place.
    private lazy var railCompose: UIButton = {
        let button = UIButton(configuration: .prominentGlass())
        button.configuration?.image = .newWorkIcon()
        button.configuration?.cornerStyle = .capsule
        button.configuration?.baseForegroundColor = UIColor(Palette.composeInk)
        button.tintColor = UIColor(Palette.composeFill)
        button.accessibilityLabel = Strings.newWork
        button.accessibilityIdentifier = "compose"
        button.addAction(UIAction { [weak self] _ in self?.compose() }, for: .primaryActionTriggered)
        button.isHidden = true
        return button
    }()
    /// A voice call with this connection's agents, before Settings in the
    /// header (`CallController`).
    private lazy var callItem = HeaderBar.callItem { [weak self] in self?.startCall() }
    /// Telegram's microphone, before compose: hold to say
    /// what a new task should do, and it starts with those words; stopped
    /// while locked, its composer opens with them as a draft.
    private lazy var record: RecordButton = {
        let button = RecordButton(style: .toolbar)
        // The toolbar becomes the bar: glass comes in beside the microphone
        // for the clock to be written over, and goes when the recording
        // ends (`RecordToolbarLayout`).
        button.bar = { [weak self] in
            guard let self, let toolbar = navigationController?.toolbar, let layout = recordingLayout(in: toolbar) else { return nil }
            return RecordBar(frame: toolbar.convert(layout.bar, to: nil), cornerRadius: layout.bar.height / 2, ground: .host)
        }
        // A cancel's bin plays over the list, on glass as wide as the bar's end.
        button.binSpot = { RecordBinSpot(ground: RecordToolbarLayout.Metrics.glass) }
        button.onRecording = { [weak self] recording in self?.morphToolbar(recording: recording) }
        hear(button)
        return button
    }()
    /// The same microphone at the sidebar's foot, 8 before compose
    /// (`SidebarBottomBarLayout`): settings' glass grows into the bar
    /// past the microphone to where
    /// compose ends; the clock is before the microphone and "Slide to
    /// cancel", then "Cancel", after it. A cancel's bin plays where the
    /// dot was.
    private lazy var sidebarRecord: RecordButton = {
        let button = RecordButton(style: .toolbar)
        button.bar = { [weak self] in
            guard let self, let frame = bottomBar.recordingFrame else { return nil }
            return RecordBar(frame: bottomBar.convert(frame, to: nil), cornerRadius: frame.height / 2, ground: .host, lane: .afterButton)
        }
        button.onRecording = { [weak self] recording in self?.bottomBar.setRecording(recording) }
        hear(button)
        return button
    }()

    /// What either microphone's words do: a new task said aloud starts
    /// with them; stopped while locked, its composer opens with them.
    private func hear(_ button: RecordButton) {
        button.multilingual = { [weak self] in self?.context.account.localSettings.multilingualDictation ?? true }
        button.onResult = { [weak self] result in
            guard let self else { return }
            endSearch()
            switch result {
            case .send(let words): v2.startWork(saying: words)
            case .draft(let words): v2.makeNewWork(draft: words)
            }
        }
    }
    private lazy var recordItem: UIBarButtonItem = {
        let item = UIBarButtonItem(customView: record)
        item.sharesBackground = false
        return item
    }()
    /// The toolbar's bar while the microphone records: room for the clock,
    /// in glass of its own.
    private let recordBarSpace = RecordBarSpace()
    private lazy var recordBarItem: UIBarButtonItem = {
        let item = UIBarButtonItem(customView: recordBarSpace)
        item.sharesBackground = false
        return item
    }()
    /// Compose's room while the microphone records, so it doesn't move.
    private let composeRoom = UIBarButtonItem.fixedSpace(RecordToolbarLayout.buttonRoom)
    /// The toolbar's frames while the microphone records; nil at rest.
    private var recordingToolbar: RecordToolbarLayout?
    private var switcher: AccountSwitcher?
    private var headerWatch: Watch?
    private var accessWatch: Watch?
    /// A cloud server's onboarding, over home while it isn't complete; or a
    /// pairing's wait for its computer's setup (`SetupWait`).
    private var onboardingFlow: OnboardingPresenter?
    /// What home announces at its top (`HomeAnnouncements`).
    private var announcement: HomeAnnouncementSlot?
    private var accountsWatch: AccountsObservation?
    /// The server's session ended: only the way to sign in again shows
    /// (`ServerSignedOutView`).
    private var signedOutView: ServerSignedOutView?
    var showsSignedOut: Bool { signedOutView != nil }
    /// The person's role may start work here (`RoleGate`): else no compose,
    /// microphone or call. A computer always may.
    private var mayWrite: Bool { Session.session(for: id, context: context)?.gate.allows(.contentWrite) ?? true }
    private var shownMayWrite: Bool?
    /// The list's room under the bar and above the toolbar, as home last
    /// stood with it.
    private var room: HomeListRoom?
    /// On top of the stack, neither coming nor going.
    private var standing = false
    var isStanding: Bool { standing }
    /// Search's place is the header's row: set as it starts on its way
    /// there, and cleared as it starts back.
    private var searchIsUp = false
    private var headerWaits = false
    /// Counts search's openings and closings: one turned round says it is
    /// done late, and is not heard.
    private var searchMoves = 0
    /// What the title says of the link (`Session.watchHeader`). Not
    /// private, so a test can flip it.
    var headerState: Strings.HeaderStatus.State = .online {
        didSet { if headerState != oldValue { updateTitle() } }
    }

    init(context: AppContext, id: String) {
        self.context = context
        self.id = id
        v2 = HomeViewController(context: context, computer: id)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The conversation's own ground, light and dark; none as the iPad's
        // sidebar, where the system's sidebar shows.
        applyGround()
        registerForTraitChanges([SidebarColumnTrait.self]) { (self: Self, _) in
            self.applyGround()
            self.updateDrawer()
            self.applyChrome()
        }
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) { (self: Self, previous: UITraitCollection) in
                guard self.traitCollection.verticalBarEdge != previous.verticalBarEdge else { return }
                self.applyChrome()
            }
        }
        #endif
        addChild(v2)
        v2.view.frame = view.bounds
        v2.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(v2.view)
        v2.didMove(toParent: self)
        v2.homeList.head.addSubview(search)
        bottomBar.setMicrophone(sidebarRecord)
        view.addSubview(bottomBar)
        announcement = HomeAnnouncementSlot(in: view, context: context)
        navigationItem.largeTitleDisplayMode = .never
        HeaderBar.edge(v2.list, in: self)
        search.canBegin = { [weak self] in self?.canSearch == true }
        search.onWillBegin = { [weak self] in self?.raiseSearch() }
        search.onBegin = { [weak self] in self?.searchBegan() }
        search.onChange = { [weak self] query in self?.searched(query) }
        search.scopes.onPick = { [weak self] scope in self?.v2.search(in: scope) }
        search.scopes.onResize = { [weak self] in self?.view.setNeedsLayout() }
        search.onEnd = { [weak self] animated in self?.searchEnded(animated: animated) }
        v2.onSearchEnded = { [weak self] animated in self?.search.end(animated: animated) }
        // At rest it is in the list, and goes with it by itself.
        v2.onListScroll = { [weak self] in
            guard let self, !searchRides else { return }
            placeSearch()
        }
        v2.onListShown = { [weak self] in self?.placeSearch() }
        v2.onArrangement = { [weak self] in self?.arrangementChanged() }
        switcher = AccountSwitcher(context: context, controller: self)
        headerWatch = Session.session(for: id, context: context)?.watchHeader { [weak self] in self?.headerState = $0 }
        accessWatch = Session.session(for: id, context: context)?.watchAccess { [weak self] in
            guard let self, shownMayWrite != mayWrite else { return }
            applyChrome()
        }
        Session.session(for: id, context: context)?.readHomeCards()
        if let session = Session.session(for: id, context: context), session.isCloud || session.onboarding.awaitsSetup {
            onboardingFlow = OnboardingPresenter(session: session, context: context, id: id, home: self)
        }
        updateTitle()
        applyChrome()
        accountsWatch = context.account.observeAccounts { [weak self] _ in self?.followSignIn() }
    }

    /// A server whose session ended shows nothing but the way back in: its
    /// lists, chats, search and composer go, and what was kept of it on
    /// this phone (`Session.forget`). Signed in again, home starts afresh.
    private func followSignIn() {
        let out = context.account.agentConnections.signedOut(id)
        guard out != showsSignedOut else { return }
        guard out else { return restart() }
        Session.forget(id)
        headerWatch = nil; accessWatch = nil; onboardingFlow = nil
        search.end(animated: false)
        presentedViewController?.dismiss(animated: false)
        if let navigation = navigationController, navigation.viewControllers.contains(self), navigation.topViewController !== self {
            navigation.popToViewController(self, animated: false)
        }
        let name = context.account.agentConnections.accounts.first { $0.id == id }.flatMap { account in
            HappyCloud.handle(server: account.server) ?? account.name
        } ?? Strings.agentConnection
        let signedOut = ServerSignedOutView(server: name) { [weak self] in self?.signIn() }
        signedOut.frame = view.bounds
        signedOut.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(signedOut)
        signedOutView = signedOut
        v2.view.isHidden = true
        applyChrome()
    }

    private func signIn() {
        guard let server = context.account.agentConnections.server(for: id) else { return }
        let instanceId = context.account.agentConnections.accounts.first { $0.id == id }?.instanceId
        AccountAdding.signInToServer(context: context, from: self, server: server, instanceId: instanceId)
    }

    /// Signed in again: a new home, synced from scratch, in this one's place.
    private func restart() {
        guard let navigation = navigationController, let index = navigation.viewControllers.firstIndex(of: self) else { return }
        var stack = navigation.viewControllers
        stack[index] = AgentHomeViewController(context: context, id: id)
        navigation.setViewControllers(stack, animated: false)
    }

    private func searched(_ query: String) {
        v2.search(query)
        updateEdge()
    }

    /// The field may open: home is the screen, with a list to search.
    private var canSearch: Bool {
        v2.canSearch && navigationController.map { $0.topViewController === self } ?? true && presentedViewController == nil
    }

    /// The pill, the header and the list go up together, the results fade
    /// in and the foot's controls go, from wherever a close had them.
    private func searchBegan() {
        raiseSearch()
        fadeRailCompose(in: false)
        // Home's list and its room are laid out first, so nothing of theirs
        // moves with it.
        UIView.performWithoutAnimation { view.layoutIfNeeded() }
        v2.beginSearch()
        moveSearch(animated: true)
    }

    private func searchEnded(animated: Bool) {
        let animated = animated && standing && view.window != nil
        v2.endSearch(animated: animated)
        fadeRailCompose(in: true)
        moveSearch(animated: animated)
        // The toolbar is back: the list's room is read from it again.
        view.setNeedsLayout()
    }

    /// The field is in the list, and scrolls as its rows do.
    private var searchRides: Bool { search.superview === v2.homeList.head }

    /// Out of the list and over home, standing where it stood: open, it
    /// stays while the list goes.
    private func raiseSearch() {
        guard searchRides else { return }
        UIView.performWithoutAnimation {
            view.insertSubview(search, belowSubview: bottomBar)
            placeSearch()
        }
    }

    /// Closed and still: back into the list.
    private func landSearch() {
        guard !search.isActive, !searchRides else { return }
        UIView.performWithoutAnimation {
            v2.homeList.head.addSubview(search)
            placeSearch()
        }
    }

    /// Everything to where search, open or closed, has it.
    private func moveSearch(animated: Bool) {
        updateEdge()
        searchMoves += 1
        let move = searchMoves
        let open = search.isActive
        guard !traitCollection.isSidebarColumn else {
            placeSearch()
            guard !open else { return }
            // Over the list until that has faded back in under it.
            guard animated else { return landSearch() }
            DispatchQueue.main.asyncAfter(deadline: .now() + HomeSearchMotion.fade) { [weak self] in
                if let self, searchMoves == move { landSearch() }
            }
            return
        }
        searchIsUp = open
        let travels = !UIAccessibility.isReduceMotionEnabled
        if !open { searchHeader.willReturn() }
        if navigationController?.topViewController === self { HomeToolbar.show(for: self, animated: animated) }
        // Less motion: the pill as it was fades out as the one where it
        // goes fades in, over the header fading where it is.
        let ghost = animated && !travels ? search.snapshotView(afterScreenUpdates: false) : nil
        if let ghost {
            ghost.frame = search.frame
            ghost.alpha = CGFloat(search.layer.presentation()?.opacity ?? search.layer.opacity)
            view.insertSubview(ghost, aboveSubview: search)
            // Laying out tells of a scroll, which places the header too.
            headerWaits = true
            UIView.performWithoutAnimation {
                placeSearch()
                v2.view.layoutIfNeeded()
            }
            headerWaits = false
        }
        HomeSearchMotion.animate(animated, travels: travels) { [self] in
            placeSearch()
            v2.view.layoutIfNeeded()
            ghost?.alpha = 0
        } completion: { [weak self] in
            ghost?.removeFromSuperview()
            guard let self, searchMoves == move else { return }
            if open { searchHeader.didLeave() } else { landSearch() }
        }
        guard ghost != nil else { return }
        // From nothing, whatever it showed a moment ago: over the animation
        // above, which would take it from that.
        let appear = CABasicAnimation(keyPath: "opacity")
        appear.fromValue = 0
        appear.duration = HomeSearchMotion.fade
        appear.timingFunction = CAMediaTimingFunction(name: .easeOut)
        search.layer.add(appear, forKey: "appear")
    }

    /// Search's form, and where settings and compose are: the phone's
    /// header and toolbar, or, as the iPad's sidebar, the bar at the foot.
    /// Moving between them closes an open search.
    private func applyChrome() {
        let sidebar = traitCollection.isSidebarColumn
        search.end(animated: false)
        search.form = sidebar ? .sidebar : .phone
        if showsSignedOut {
            search.isHidden = true
            bottomBar.isHidden = true
            toolbarItems = nil
            updateBar()
            navigationController?.setToolbarHidden(true, animated: false)
            return
        }
        bottomBar.isHidden = !sidebar
        let mayWrite = mayWrite
        shownMayWrite = mayWrite
        bottomBar.showsCompose = mayWrite
        if sidebar {
            toolbarItems = nil
            bottomBar.follow(v2.list)
        } else if hasVerticalBar {
            toolbarItems = nil
            bottomBar.follow(nil)
        } else {
            toolbarItems = recordingToolbar == nil ? restingToolbarItems : recordingToolbarItems
            bottomBar.follow(nil)
        }
        updateBar()
        if navigationController?.topViewController === self { HomeToolbar.show(for: self, animated: false) }
        view.setNeedsLayout()
    }

    /// The microphone and compose at the trailing end, if this person may
    /// start work.
    private var restingToolbarItems: [UIBarButtonItem] {
        mayWrite ? Self.atTheFoot([.flexibleSpace(), recordItem, composeItem]) : []
    }

    /// The bar's room, the microphone, and compose's room.
    private var recordingToolbarItems: [UIBarButtonItem] { Self.atTheFoot([recordBarItem, .flexibleSpace(), recordItem, composeRoom]) }

    /// iOS 27.1 stands the status bar up the window's side on a device
    /// that has one (an iPhone Duo, folded or open), and runs a toolbar
    /// down that side under it.
    private var hasVerticalBar: Bool {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) { return traitCollection.verticalBarEdge != .unspecified }
        #endif
        return false
    }

    /// Home's toolbar keeps to the foot: the microphone's recording bar
    /// grows along it, and the microphone, a view of its own, can't go into
    /// a vertical bar. Beside one, home has no toolbar: compose is home's
    /// own at the bar's foot (`railCompose`), and the microphone is off.
    private static func atTheFoot(_ items: [UIBarButtonItem]) -> [UIBarButtonItem] {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            for item in items where item.axisBehavior != .horizontalOnly { item.axisBehavior = .horizontalOnly }
        }
        #endif
        return items
    }

    /// The toolbar morphs into the recording bar and back
    /// (`setToolbarItems(_:animated:)`): the bar's glass comes in beside
    /// the microphone, which stays, and compose goes.
    private func morphToolbar(recording: Bool) {
        guard let toolbar = navigationController?.toolbar else { return }
        if recording {
            guard let layout = recordingLayout(in: toolbar) else { return }
            recordingToolbar = layout
            recordBarSpace.size = layout.barView
        } else {
            guard recordingToolbar != nil else { return }
            recordingToolbar = nil
        }
        // The recording screen's animations reach the screen first: the
        // toolbar's morph lays its bar out in a transaction of its own, so
        // the circles never wait on it.
        CATransaction.flush()
        setToolbarItems(recording ? recordingToolbarItems : restingToolbarItems, animated: true)
    }


    /// The toolbar's frames while the microphone records; nil as the
    /// iPad's sidebar, whose toolbar has no microphone.
    private func recordingLayout(in toolbar: UIToolbar) -> RecordToolbarLayout? {
        guard !traitCollection.isSidebarColumn, record.window != nil else { return nil }
        return RecordToolbarLayout(width: toolbar.bounds.width, microphone: record.convert(record.bounds, to: toolbar), after: 1)
    }

    private func applyGround() {
        view.backgroundColor = traitCollection.isSidebarColumn ? .clear : UIColor(Palette.surface)
    }

    /// The link's status in the account's name's place while it isn't live.
    private func updateTitle() {
        switcher?.link = headerState
    }

    /// Account, the call and settings, and nothing while search is open over
    /// them (`HomeSearchHeader`). As the sidebar, settings is
    /// at the foot, so the call is alone beside the switcher; with the
    /// drawer, settings is the drawer's, ☰ is at the left and the switcher
    /// is the title, centred.
    func updateBar() {
        guard let switcher else { return }
        let sidebar = traitCollection.isSidebarColumn
        guard !searchHeader.isAway else {
            navigationItem.leftBarButtonItems = nil
            navigationItem.rightBarButtonItems = nil
            navigationItem.titleView = nil
            return
        }
        let upTheSide = hasVerticalBar && !sidebar && !showsSignedOut
        let compact = isCompactRail
        shownCompactRail = compact
        navigationItem.leftBarButtonItems = compact ? [switcher.iconItem, menuItem] : usesDrawer ? [menuItem] : [switcher.barItem]
        switcher.buttonsAside = upTheSide
        shownSpaces = Self.spacesShown && v2.arrangement != nil && !showsSignedOut
        let spaces = shownSpaces ? spacesItem : nil
        railCompose.isHidden = !(upTheSide && mayWrite)
        if upTheSide {
            // Down the vertical bar under ☰: the call, search when folded, spaces.
            // Compose is home's own, at the bar's foot (`railCompose`).
            navigationItem.rightBarButtonItems = [spaces, compact ? searchItem : nil].compactMap { $0 } + (mayWrite ? [callItem] : [])
        } else {
            navigationItem.rightBarButtonItems = HeaderBar.trailing([
                .spaces: spaces,
                .call: mayWrite ? callItem : nil,
                .settings: usesDrawer || sidebar ? nil : settingsItem,
            ].compactMapValues { $0 })
        }
        switcher.isTitle = usesDrawer
        navigationItem.titleView = usesDrawer && !compact ? switcher.view : nil
        // Sized for these buttons before the bar lays them out: one it
        // drops as too wide, it doesn't take back once narrowed.
        switcher.layout()
    }

    /// Beside a vertical bar with no room for a header (a folded iPhone
    /// Duo): the switcher and search are the bar's buttons.
    private var isCompactRail: Bool {
        usesDrawer && hasVerticalBar && !traitCollection.isSidebarColumn && !showsSignedOut && HomeRail.isCompact(size: view.bounds.size)
    }
    /// Search opens beside the bar, not over it: its buttons stay.
    var keepsBarInSearch: Bool { hasVerticalBar && !traitCollection.isSidebarColumn }
    /// As the bar last had it: folding and opening change it.
    private var shownCompactRail = false
    private lazy var searchItem = HeaderBar.searchItem { [weak self] in self?.search.begin() }

    /// An iPhone's one stack: the iPad keeps its sidebar, and Settings in
    /// the bar where it shows none; so does an iPhone Duo open, whose home
    /// is the split's sidebar. The stack's trait, which home's own follows
    /// only once it shows.
    private var usesDrawer: Bool {
        UIDevice.current.userInterfaceIdiom == .phone && !(navigationController ?? self).traitCollection.isSidebarColumn
    }

    /// The drawer of the stack this home is the root of.
    private var drawer: PhoneDrawer? { navigationController.flatMap(PhoneDrawer.of) }

    /// Home's rows, for the drawer's places, and their changes.
    var rows: [Row] { v2.rows }
    var drawerRows: [Row] { v2.drawerRows }
    var onRows: (([Row]) -> Void)? {
        get { v2.onRows }
        set { v2.onRows = newValue }
    }

    /// The screen a place's row opens, the drawer's.
    func place(_ row: Row) -> UIViewController? { v2.place(row) }
    func spaceRemoval(_ row: Row) -> MenuItem? { v2.spaceRemoval(row) }

    /// The screen a Surface's row opens, the drawer's; nil for one that
    /// opens a conversation.
    func surfaceScreen(_ row: Row) async -> UIViewController? { await v2.surfaceScreen(row) }

    /// Opens `row` as home's own list does: a conversation pushed over home.
    func open(_ row: Row) { v2.open(row) }

    private lazy var settingsItem = HeaderBar.settingsItem { [weak self] in self?.openSettings() }

    /// The new sidebar's spaces (`HomeViewController.spacesMenu`), while
    /// the server keeps a layout.
    private lazy var spacesItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: .icon(.ionicons("layers-outline"), size: 22), menu: nil)
        item.accessibilityLabel = Strings.SidebarArrangement.spaces
        item.accessibilityIdentifier = "spaces"
        return item
    }()

    /// The spaces menu, and switching between spaces, are put away for
    /// now, as on desktop (Steve, 2026-12-19): home shows the current
    /// space alone.
    private static let spacesShown = false

    /// The spaces menu shown in the bar, and whether there is one.
    private func arrangementChanged() {
        let menu = Self.spacesShown ? v2.spacesMenu() : nil
        spacesItem.menu = menu
        if (menu != nil) != shownSpaces { updateBar() }
    }

    /// Whether the bar shows the spaces menu.
    private var shownSpaces = false
    /// Alone at the left, on the bar's glass, which morphs into Back.
    private lazy var menuItem = HeaderBar.menuItem { [weak self] in
        // Up a vertical bar it is there while search is open.
        self?.endSearch()
        self?.drawer?.open()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        HomeToolbar.show(for: self, animated: animated)
        if let navigation = navigationController, railCompose.superview !== navigation.view {
            navigation.view.insertSubview(railCompose, aboveSubview: navigation.navigationBar)
            railCompose.alpha = 0
            placeRailCompose()
        }
        fadeRailCompose(in: !isSearching)
        updateDrawer()
        onboardingFlow?.homeWillAppear()
    }

    /// The drawer is the stack's while home is a phone's; as the sidebar,
    /// home lets a drawer go that came before the sidebar's trait did. The
    /// shell asks too whenever it moves home between its stacks (an iPhone
    /// Duo folded or opened), which may not show it: the drawer is there
    /// for the swipe, and the bar right, before home next shows.
    func updateDrawer() {
        updateBar()
        guard let navigation = navigationController, navigation.viewControllers.first === self else { return }
        if usesDrawer {
            PhoneDrawer.attach(home: self, context: context, id: id, to: navigation)
        } else if PhoneDrawer.of(navigation)?.home === self {
            _ = PhoneDrawer.release(navigation)
        }
    }

    /// The bar shades whichever list is under it: the results while they
    /// cover home, home's own otherwise.
    private func updateEdge() {
        HeaderBar.edge(v2.resultsList ?? v2.list, in: self)
        search.scopes.follow(v2.resultsList)
    }

    private func startCall() {
        guard let session = Session.session(for: id, context: context) else { return }
        CallController.shared.start(session: session, from: self)
    }

    #if DEBUG
    /// Screenshots: `HAPPY_CALL_FIXTURE` draws the bar from a script (no
    /// call), `HAPPY_CALL_TAP` presses the voice button once, for real;
    /// `HAPPY_CALL_STEPS` and the rest, as `applyTestEnvironment` says.
    private static var launchedCall = false
    private func launchCall() {
        guard !Self.launchedCall else { return }
        defer { Self.launchedCall = true }
        let environment = ProcessInfo.processInfo.environment
        CallController.shared.applyTestEnvironment { [weak self] in self?.startCall() }
        let delay = environment["HAPPY_CALL_DELAY"].flatMap(Double.init) ?? 0
        if let fixture = environment["HAPPY_CALL_FIXTURE"] {
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(delay))
                guard let self else { return }
                CallController.shared.showFixture(fixture, from: self)
            }
        } else if environment["HAPPY_CALL_TAP"] == "1" {
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(delay))
                self?.startCall()
            }
        }
    }
    #endif

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.screenViewed(.home)
        #if DEBUG
        launchCall()
        #endif
        standing = true
        searchHeader.homeStands()
        // A picture Create your profile couldn't upload, said once landed.
        if presentedViewController == nil, let note = CloudScreens.takePhotoNote() { Alerts.show(note, on: self) }
        onboardingFlow?.homeAppeared()
        // The bar and the toolbar are where home rests: the list's room is
        // read from them again (`HomeListRoom`).
        view.setNeedsLayout()
        view.layoutIfNeeded()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        standing = false
        searchHeader.homeLeaves()
        fadeRailCompose(in: false)
        onboardingFlow?.homeDisappearing()
        HomeToolbar.leave(self, animated: animated)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if navigationController?.topViewController !== self { railCompose.removeFromSuperview() }
    }

    /// Compose's "+" at the foot of the bar, in the navigation's view.
    private func placeRailCompose() {
        guard !railCompose.isHidden, let host = railCompose.superview else { return }
        railCompose.setLayoutFrame(RailComposeLayout(size: host.bounds.size, safeArea: LayoutInsets(host.safeAreaInsets), side: railSide).button)
    }

    /// The side the vertical bar stands on: the right upright, the left
    /// turned sideways (its leading or trailing edge, as the trait says).
    private var railSide: RailComposeLayout.Side {
        var leading = false
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) { leading = traitCollection.verticalBarEdge == .leading }
        #endif
        let rightToLeft = traitCollection.layoutDirection == .rightToLeft
        return leading != rightToLeft ? .left : .right
    }

    override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        // Turning, the bar changes sides: the "+" goes with it.
        coordinator.animate(alongsideTransition: { [weak self] _ in
            self?.railCompose.superview?.layoutIfNeeded()
            self?.placeRailCompose()
        })
    }

    /// The "+" comes and goes in place, with a push or pop (interactive
    /// too: a cancelled swipe puts it back) or with search.
    private func fadeRailCompose(in shown: Bool) {
        let alpha: CGFloat = shown ? 1 : 0
        if let coordinator = transitionCoordinator, coordinator.isAnimated {
            coordinator.animate(alongsideTransition: { [weak self] _ in
                self?.railCompose.alpha = alpha
            }, completion: { [weak self] context in
                if context.isCancelled { self?.railCompose.alpha = 1 - alpha }
            })
        } else if railCompose.window != nil {
            UIView.animate(withDuration: 0.2) { self.railCompose.alpha = alpha }
        } else {
            railCompose.alpha = alpha
        }
    }

    /// The microphone's glass in the toolbar, from its middle: the toolbar
    /// grows its buttons in as it comes, which their frames would follow.
    private var microphoneGlass: CGRect {
        let middle = record.convert(CGPoint(x: record.bounds.midX, y: record.bounds.midY), to: view)
        let side = RecordToolbarLayout.Metrics.glass
        return CGRect(x: middle.x.rounded() - side / 2, y: middle.y.rounded() - side / 2, width: side, height: side)
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        // UIKit doesn't always lay home out after the toolbar's return.
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if isCompactRail != shownCompactRail { updateBar() }
        switcher?.layout()
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let control: CGRect?
        if traitCollection.isSidebarColumn {
            let bar = bottomBar.layout(size: view.bounds.size, safeArea: safeArea)
            bottomBar.apply(bar, in: view.bounds)
            control = bar.bar
        } else {
            control = record.window != nil && record.window == view.window ? microphoneGlass : nil
        }
        // While search is open the toolbar is away and the header on its
        // way: the room is the one home stood with.
        let room = HomeListRoom(size: view.bounds.size, safeArea: safeArea, control: control, standing: standing && !isSearching, kept: room)
        self.room = room
        var insets = room.insets
        placeRailCompose()
        var searchInsets = room.insets
        if traitCollection.isSidebarColumn {
            announcement?.place(over: view)
            // The list starts under the field; what search finds, under
            // the field held at its rest and what it looks for.
            let rest = SidebarSearchLayout(width: view.bounds.width, chromeTop: insets.chromeTop, scrolled: 0, pinned: true, cancelWidth: nil, scopesHeight: search.scopes.height)
            insets.contentTop = rest.listTop
            searchInsets.chromeTop = rest.resultsTop
        } else {
            // The list starts under the pill, and under its announcement's
            // card at its head; what search finds, under the header's row.
            let rest = searchLayout(chromeTop: insets.chromeTop, scrolled: 0)
            placeAnnouncement()
            insets.contentTop = rest.listTop + (announcement?.card.room ?? 0)
            searchInsets.chromeTop = rest.resultsTop
        }
        if !isSearching { v2.contentInsets = insets }
        v2.searchContentInsets = searchInsets
        placeSearch()
    }

    private func searchLayout(chromeTop: CGFloat, scrolled: CGFloat) -> HomeSearchLayout {
        // The sides the list's cards keep (`SidebarList`), even on an open Duo.
        let sides = ChatScreenLayout.sides(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets))
        let home = HomeLayout(size: view.bounds.size, contentTop: 0, chromeTop: 0, listBottom: 0, maxWidth: ContentWidth.maxWidth, sides: sides)
        let scopesHeight = search.scopes.height
        return HomeSearchLayout(
            column: home.column, headerTop: searchHeader.top(in: view) ?? chromeTop, chromeTop: chromeTop, scrolled: scrolled,
            progress: searchIsUp ? 1 : 0, openSides: searchHeader.occludedSides(in: view),
            scopeSides: searchHeader.occludedSides(in: view, below: HomeSearchLayout.Metrics.height + HomeSearchLayout.Metrics.scopesSpacing, height: scopesHeight),
            scopesHeight: scopesHeight, screenWidth: view.bounds.width, placeholder: search.placeholderSize, restsInList: !isCompactRail,
            rightToLeft: view.effectiveUserInterfaceLayoutDirection == .rightToLeft
        )
    }

    /// The field in its place in the list, which takes it along; or, out of
    /// it, where the list has taken it, or open: on a phone in the header's row, the header and the list gone up with it; as the
    /// sidebar's at its rest. Hidden where there is no list to search.
    private func placeSearch() {
        let list = v2.homeList
        let scrolled = searchRides ? 0 : listScrolled
        search.isHidden = showsSignedOut || (list.isHidden && !search.isActive)
        guard !traitCollection.isSidebarColumn else {
            v2.listLift = 0
            search.apply(SidebarSearchLayout(
                width: view.bounds.width, chromeTop: v2.contentInsets.chromeTop, scrolled: scrolled,
                pinned: search.isActive, cancelWidth: search.cancelWidth, scopesHeight: search.scopes.height
            ), in: view.bounds)
            return
        }
        let layout = searchLayout(chromeTop: v2.contentInsets.chromeTop, scrolled: scrolled)
        // Less motion: the header and the list only fade.
        let lift = UIAccessibility.isReduceMotionEnabled ? 0 : layout.lift
        search.apply(layout, in: view.bounds)
        v2.listLift = lift
        guard !headerWaits else { return }
        searchHeader.place(lift: lift, alpha: layout.homeAlpha)
        placeAnnouncement()
    }

    /// How far home's list is read down from its rest.
    private var listScrolled: CGFloat { v2.homeList.contentOffsetY + v2.homeList.contentInsets.top }

    /// The announcement's card, under the pill in the list, which it
    /// scrolls and fades with; with no list, where that would start.
    private func placeAnnouncement() {
        guard let announcement else { return }
        let list = v2.homeList
        let layout = searchLayout(chromeTop: v2.contentInsets.chromeTop, scrolled: 0)
        announcement.place(over: view, in: list.isHidden ? view : list.head, top: layout.listTop)
    }

    /// The bar's compose: new work, over home.
    func compose() {
        guard mayWrite else { return }
        endSearch()
        v2.compose()
    }

    /// Search is open: compose and the like close it first.
    var isSearching: Bool { search.isActive }

    func endSearch() { search.end() }

    private func openSettings() {
        SettingsViewController.open(context: context, computer: id, from: self)
    }
}

// MARK: Voice touch

extension AgentHomeViewController {
    /// Home as the person sees it now: on screen, its list in the window.
    var isInSight: Bool {
        guard let window = view.window, !view.isHidden else { return false }
        let list = v2.homeList
        return !list.isHidden && list.window != nil && list.convert(list.bounds, to: window).intersects(window.bounds)
    }

    /// The row of home's list that opens `agentId` (`VoiceTouch`), scrolled
    /// to the middle first if it isn't wholly on screen: gliding 0.3 to
    /// 0.6 s by the distance, at once if asked for less motion.
    func voiceTouchRow(_ agentId: String) async -> VoiceTouch.Mark? {
        guard isInSight, !isSearching else { return nil }
        return await v2.homeList.reveal(agentId: agentId, glides: !VoiceTouch.reducesMotion)?.view.voiceTouch
    }

    /// Compose as home shows it: the sidebar's foot on an iPad, else the
    /// toolbar's last glass button.
    func voiceTouchCompose() -> VoiceTouch.Mark? {
        guard isInSight else { return nil }
        if traitCollection.isSidebarColumn {
            let button = bottomBar.compose
            guard button.window != nil, !button.isHidden else { return nil }
            return VoiceTouch.glassMark(button)
        }
        guard let bar = navigationController?.view else { return nil }
        let bottom = VoiceTouch.glassButtons(in: bar).filter { VoiceTouch.inFloatingBar($0) }
        let leftToRight = view.effectiveUserInterfaceLayoutDirection == .leftToRight
        let last = leftToRight ? bottom.max { $0.convert($0.bounds, to: nil).midX < $1.convert($1.bounds, to: nil).midX }
            : bottom.min { $0.convert($0.bounds, to: nil).midX < $1.convert($1.bounds, to: nil).midX }
        return last.map(VoiceTouch.glassMark)
    }
}

/// The recording bar's item: empty, its glass is the bar.
private final class RecordBarSpace: UIView {
    var size: CGSize = .zero {
        didSet {
            frame.size = size
            invalidateIntrinsicContentSize()
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: CGSize { size }
    override func sizeThatFits(_ size: CGSize) -> CGSize { self.size }
}

extension AgentHomeViewController: MainPanelFollowing {
    func mainPanelDidShow(_ root: UIViewController?) {
        v2.shownBeside = root
    }
}
#endif
