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
/// Search, compose and the microphone are in UIKit's bottom toolbar, or
/// search and compose with the header at the top of the vertical bar
/// where there is one (an iPhone Duo); what search finds shows over home,
/// which stays where it was.
///
/// On an iPhone the face is the bar's title, centred, ☰ is at the left and
/// opens the drawer (`PhoneDrawer`), as a swipe in from the edge does; the drawer holds the
/// accounts too, the places and Settings, and home lists the bots, tasks
/// and projects (`Drawer.home`).
///
/// As the split's sidebar (`SidebarColumnTrait`), on iPad or an open Duo,
/// there is no drawer: the places open from New Tab. The header keeps the
/// switcher and the call; search is a field at the top of the list
/// (`SidebarSearchField`); settings, the microphone and compose are in
/// the bar at its foot (`SidebarBottomBar`).
final class AgentHomeViewController: UIViewController, ComposeHosting {
    private let context: AppContext
    private let id: String
    var connectionID: String { id }
    private let v2: HomeViewController
    #if DEBUG || HAPPY_FIXTURES
    var home: HomeViewController { v2 }
    #endif
    private(set) lazy var search = BarSearch(host: self, placeholder: Strings.search, fieldIdentifier: "search-field")
    /// Search and the bar at the foot, as the iPad's sidebar has them.
    private(set) lazy var sidebarSearch = SidebarSearchField(placeholder: Strings.search)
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
    /// bar's column, under search (`RailComposeLayout`), in compose's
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
    /// Search up a vertical bar, under the call.
    /// Its own glass, not the call's.
    private lazy var railSearchItem: UIBarButtonItem = {
        let item = HeaderBar.searchItem { [weak self] in self?.beginRailSearch() }
        item.sharesBackground = false
        return item
    }()
    /// A voice call with this connection's agents, before Settings in the
    /// header (`CallController`).
    private lazy var callItem = HeaderBar.callItem { [weak self] in self?.startCall() }
    /// Telegram's microphone, between search and compose: hold to say
    /// what a new task should do, and it starts with those words; stopped
    /// while locked, its composer opens with them as a draft.
    private lazy var record: RecordButton = {
        let button = RecordButton(style: .toolbar)
        // The toolbar becomes the bar: search's glass morphs into one item
        // the clock is written over, and back when the recording ends
        // (`RecordToolbarLayout`).
        button.bar = { [weak self] in
            guard let self, let toolbar = navigationController?.toolbar, let layout = recordingLayout(in: toolbar) else { return nil }
            return RecordBar(frame: toolbar.convert(layout.bar, to: nil), cornerRadius: layout.bar.height / 2, ground: .host)
        }
        button.onRecording = { [weak self] recording in self?.morphToolbar(recording: recording) }
        hear(button)
        // A cancel's bin stands in for search's magnifier, as Telegram's
        // stands in for the attach button: the dot is right over it.
        button.binSpot = { [weak self] in
            guard let bar = self?.navigationItem.searchController?.searchBar,
                  let magnifier = (bar.searchTextField.leftView as? UIImageView)?.image
            else { return nil }
            // The magnifier, clear: the placeholder keeps its place.
            let clear = magnifier.withTintColor(.clear, renderingMode: .alwaysOriginal)
            return RecordBinSpot(hide: { hidden in
                bar.setImage(hidden ? clear : nil, for: .search, state: .normal)
            })
        }
        return button
    }()
    /// The same microphone at the sidebar's foot, 8 before compose
    /// (`SidebarBottomBarLayout`): settings' glass grows into the bar, as
    /// search's does in the toolbar, on past the microphone to where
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
    /// in glass search's field morphs into.
    private let recordBarSpace = RecordBarSpace()
    private lazy var recordBarItem: UIBarButtonItem = {
        let item = UIBarButtonItem(customView: recordBarSpace)
        item.sharesBackground = false
        item.identifier = Self.searchIdentifier
        return item
    }()
    /// Compose's room while the microphone records, so it doesn't move.
    private let composeRoom = UIBarButtonItem.fixedSpace(RecordToolbarLayout.buttonRoom)
    private static let searchIdentifier = "home-search"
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
        view.addSubview(sidebarSearch)
        bottomBar.setMicrophone(sidebarRecord)
        view.addSubview(bottomBar)
        announcement = HomeAnnouncementSlot(in: view, context: context)
        navigationItem.largeTitleDisplayMode = .never
        HeaderBar.edge(v2.list, in: self)
        search.onBegin = { [weak self] in
            self?.v2.beginSearch()
            self?.fadeRailCompose(in: false)
        }
        search.onChange = { [weak self] query in self?.searched(query) }
        search.onEnd = { [weak self] in self?.searchEnded() }
        sidebarSearch.onBegin = { [weak self] in
            self?.v2.beginSearch()
            self?.updateEdge()
        }
        sidebarSearch.onChange = { [weak self] query in self?.searched(query) }
        sidebarSearch.onEnd = { [weak self] in self?.searchEnded() }
        sidebarSearch.onLayoutChange = { [weak self] in self?.view.setNeedsLayout() }
        v2.onSearchEnded = { [weak self] in
            self?.search.end()
            self?.sidebarSearch.end()
        }
        v2.onListScroll = { [weak self] in self?.placeSearchField() }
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
        search.end()
        sidebarSearch.end()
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

    private func searchEnded() {
        v2.endSearch()
        fadeRailCompose(in: true)
        updateEdge()
        // Beside a vertical bar the field goes with the search, and the
        // rail's button stays.
        if hasVerticalBar, !traitCollection.isSidebarColumn {
            DispatchQueue.main.async { [weak self] in
                guard let self, !search.isActive, hasVerticalBar else { return }
                navigationItem.searchController = nil
            }
        }
    }

    /// The rail's search: the field opens in the bar at the top, while
    /// search is open.
    private func beginRailSearch() {
        search.install()
        navigationController?.navigationBar.layoutIfNeeded()
        search.begin()
    }

    /// Where search, settings and compose are: the phone's toolbar and
    /// header, or, as the iPad's sidebar, the field in the list and the bar
    /// at the foot. Moving between them closes an open search.
    private func applyChrome() {
        let sidebar = traitCollection.isSidebarColumn
        search.end()
        sidebarSearch.end()
        if showsSignedOut {
            sidebarSearch.isHidden = true
            bottomBar.isHidden = true
            navigationItem.searchController = nil
            toolbarItems = nil
            updateBar()
            navigationController?.setToolbarHidden(true, animated: false)
            return
        }
        sidebarSearch.isHidden = !sidebar
        bottomBar.isHidden = !sidebar
        let mayWrite = mayWrite
        shownMayWrite = mayWrite
        bottomBar.showsCompose = mayWrite
        if sidebar {
            navigationItem.searchController = nil
            toolbarItems = nil
            bottomBar.follow(v2.list)
        } else if hasVerticalBar {
            // Search is a button until it's tapped (`beginRailSearch`).
            navigationItem.searchController = nil
            toolbarItems = nil
            bottomBar.follow(nil)
        } else {
            search.install()
            toolbarItems = recordingToolbar == nil ? restingToolbarItems : recordingToolbarItems
            bottomBar.follow(nil)
        }
        updateBar()
        if navigationController?.topViewController === self { HomeToolbar.show(for: self, animated: false) }
        view.setNeedsLayout()
    }

    /// Search, then the microphone and compose, if this person may start
    /// work.
    private var restingToolbarItems: [UIBarButtonItem] {
        let search = navigationItem.searchBarPlacementBarButtonItem
        search.identifier = Self.searchIdentifier
        return Self.atTheFoot([search, .flexibleSpace()] + (mayWrite ? [recordItem, composeItem] : []))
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
    /// grows along it from search's field, and the microphone, a view of
    /// its own, can't go into a vertical bar. Beside one, home has no
    /// toolbar: search and compose are the header's, up the side
    /// (`updateBar`), and the microphone is off.
    private static func atTheFoot(_ items: [UIBarButtonItem]) -> [UIBarButtonItem] {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            for item in items where item.axisBehavior != .horizontalOnly { item.axisBehavior = .horizontalOnly }
        }
        #endif
        return items
    }

    /// The toolbar morphs into the recording bar and back
    /// (`setToolbarItems(_:animated:)`): the bar's glass grows from
    /// search's field, the microphone stays, compose goes.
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

    /// Account, the call and settings stay in the header while search lives
    /// below: the header never changes for it. As the sidebar, settings is
    /// at the foot, so the call is alone beside the switcher; with the
    /// drawer, settings is the drawer's, ☰ is at the left and the switcher
    /// is the title, centred.
    private func updateBar() {
        guard let switcher else { return }
        let sidebar = traitCollection.isSidebarColumn
        navigationItem.leftBarButtonItems = usesDrawer ? [menuItem] : [switcher.barItem]
        let upTheSide = hasVerticalBar && !sidebar && !showsSignedOut
        switcher.buttonsAside = upTheSide
        shownSpaces = Self.spacesShown && v2.arrangement != nil && !showsSignedOut
        let spaces = shownSpaces ? spacesItem : nil
        railCompose.isHidden = !(upTheSide && mayWrite)
        if upTheSide {
            // Down the vertical bar under ☰: the call, spaces, search.
            // Compose is home's own, at the bar's foot (`railCompose`).
            navigationItem.rightBarButtonItems = [railSearchItem] + [spaces].compactMap { $0 } + (mayWrite ? [callItem] : [])
        } else {
            navigationItem.rightBarButtonItems = HeaderBar.trailing([
                .spaces: spaces,
                .call: mayWrite ? callItem : nil,
                .settings: usesDrawer || sidebar ? nil : settingsItem,
            ].compactMapValues { $0 })
        }
        switcher.isTitle = usesDrawer
        navigationItem.titleView = usesDrawer ? switcher.view : nil
    }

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
    private lazy var menuItem = HeaderBar.menuItem { [weak self] in self?.drawer?.open() }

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

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        // UIKit doesn't always lay home out after the toolbar's return.
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        switcher?.layout()
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let control: CGRect?
        if traitCollection.isSidebarColumn {
            let bar = bottomBar.layout(size: view.bounds.size, safeArea: safeArea)
            bottomBar.apply(bar, in: view.bounds)
            control = bar.bar
        } else {
            let field = search.bar.searchTextField
            control = field.window == view.window && field.bounds.height > 0 ? field.convert(field.bounds, to: view) : nil
        }
        let room = HomeListRoom(size: view.bounds.size, safeArea: safeArea, control: control, standing: standing, kept: room)
        self.room = room
        announcement?.place(in: view)
        var insets = room.insets
        placeRailCompose()
        // Its announcement over the list's top: the rows start under it.
        insets.contentTop += announcement?.card.room ?? 0
        var searchInsets = room.insets
        if traitCollection.isSidebarColumn {
            // The list starts under the field; what search finds, under
            // the field held at its rest.
            let rest = SidebarSearchLayout(width: view.bounds.width, chromeTop: insets.chromeTop, scrolled: 0, pinned: true, cancelWidth: nil)
            insets.contentTop = rest.listTop
            searchInsets.chromeTop = rest.listTop
        }
        if !isSearching { v2.contentInsets = insets }
        v2.searchContentInsets = searchInsets
        placeSearchField()
    }

    /// The sidebar's field where the list has taken it, or at its rest
    /// while search is open.
    private func placeSearchField() {
        guard traitCollection.isSidebarColumn else { return }
        let list = v2.homeList
        sidebarSearch.isHidden = list.isHidden && !sidebarSearch.isActive
        let layout = SidebarSearchLayout(
            width: view.bounds.width, chromeTop: v2.contentInsets.chromeTop,
            scrolled: list.contentOffsetY + list.contentInsets.top,
            pinned: sidebarSearch.isActive, cancelWidth: sidebarSearch.cancelWidth
        )
        sidebarSearch.apply(layout)
    }

    /// The bar's compose: new work, over home.
    func compose() {
        guard mayWrite else { return }
        endSearch()
        v2.compose()
    }

    /// Search is open: compose and the like close it first.
    var isSearching: Bool { search.isActive || sidebarSearch.isActive }

    func endSearch() {
        search.end()
        sidebarSearch.end()
    }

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
