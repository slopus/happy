#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Home's switcher: the bar's title, centred, on an iPhone's home
/// (`isTitle`, ☰ at the left), and the left bar item otherwise: the active
/// account's picture and name on one line, and a chevron. A tap opens the native menu: every account and agent
/// connection (the active one ticked; another switches to it), then
/// Add (`AccountAdding.connect`: Self Hosted or Happy Cloud, or a scanned
/// code), and nothing of any one kind. Adding or a failed switch leaves
/// the active account as it was.
///
/// Every kind of account is one row in the menu: a legacy account, one made
/// for a computer and an agent connection differ only in their name and
/// picture, and to VoiceOver in their kind (Happy CLI or Happy Agent). Each picture is the account's own or its placeholder
/// (`ProfilePictures`), drawn as the same round bitmap at the same size
/// and scale. UIKit lays a symbol and a bitmap, or a row with a subtitle
/// and one without, out differently, so only rows that would read alike
/// have one: connections to the same server as different members say
/// which member (`members`).
@MainActor
final class AccountSwitcher: NSObject {
    private let context: AppContext
    private weak var controller: UIViewController?
    private let button = AccountSwitcherButton()
    private let item: UIBarButtonItem
    private var observation: AccountsObservation?
    private var images: [String: UIImage] = [:]
    /// Accounts whose picture or placeholder has arrived, for tests.
    var loadedPictureIDs: Set<String> { Set(images.keys) }
    private var imageKeys: [String: String] = [:]
    private var jobs: [String: Task<Void, Never>] = [:]
    /// Who each connection signs in as, by its email (else its name) from
    /// `GET /v0/profile`, for connections to a server another one here is
    /// on too: the rows' subtitles, which tell them apart.
    private var members: [String: String] = [:]
    private var memberJobs: [String: Task<Void, Never>] = [:]

    /// The account's link as its headers show it (`LinkIndicator`, so
    /// already debounced). While it isn't live its status takes the name's
    /// place (`Strings.HeaderStatus.title`), and VoiceOver hears the change.
    var link: LinkState = .online {
        didSet {
            guard link != oldValue else { return }
            button.setStatus(Strings.HeaderStatus.title(link), animated: true, bar: controller?.navigationController?.navigationBar)
            describe()
            announceSoon()
        }
    }
    /// The last change VoiceOver was told of, and the one on its way.
    private var announced: LinkState = .online
    private var announcement: DispatchWorkItem?
    /// Built each time it opens, which is when it says it was viewed.
    private lazy var menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
        Analytics.shared.accountSwitcherOpened()
        done(self?.menuElements() ?? [])
    }])

    init(context: AppContext, controller: UIViewController) {
        self.context = context
        self.controller = controller
        item = UIBarButtonItem(customView: button)
        // Its glass is the bar's own (the item's shared background), which
        // the bar morphs into Back as a chat is pushed and out of it as the
        // chat goes. Glass of its own, with the bar's hidden, went through
        // that morph as a hard-edged rectangle. The bar is laid out inside
        // `setStatus`'s animation, so its glass follows the width.
        super.init()
        button.accessibilityIdentifier = "account-switcher"
        button.showsMenuAsPrimaryAction = true
        button.menu = menu
        observation = context.account.observeAccounts { [weak self] _ in self?.show() }
        show()
    }

    /// The item the screen puts in its bar. One item throughout, so a
    /// screen places it once and it keeps itself up to date.
    var barItem: UIBarButtonItem { item }

    /// The picture alone, with the same menu: a plain item, as a vertical
    /// bar (an iPhone Duo's) takes no view of ours.
    private(set) lazy var iconItem: UIBarButtonItem = {
        let icon = UIBarButtonItem(image: button.picture, menu: menu)
        icon.accessibilityIdentifier = "account-switcher"
        icon.accessibilityLabel = button.accessibilityLabel
        icon.accessibilityValue = button.accessibilityValue
        madeIcon = icon
        return icon
    }()
    /// `iconItem` once a screen has asked for it.
    private var madeIcon: UIBarButtonItem?

    /// The bar's buttons stand up a vertical bar (an iPhone Duo's), not
    /// beside the title: it has the bar's width.
    var buttonsAside = false {
        didSet { if buttonsAside != oldValue { controller?.view.setNeedsLayout() } }
    }

    /// The face is the bar's title (`view` as `navigationItem.titleView`),
    /// which the bar centres, rather than `barItem`. A title has none of
    /// the bar's glass round it, so the face draws its own, as a chat's
    /// title does; it is in no item, so the bar crossfades it whole as a
    /// chat is pushed.
    var isTitle = false {
        didSet {
            guard isTitle != oldValue else { return }
            button.ownsGlass = isTitle
            button.centresOnContent = isTitle
            if !isTitle { item.customView = button }
            layout()
        }
    }

    /// The face itself, for a place outside a bar (the drawer's header).
    var view: UIButton { button }

    /// The widest the face may grow outside a bar.
    var maximumWidth: CGFloat {
        get { button.maximumWidth }
        set { button.maximumWidth = newValue }
    }

    /// The title of a screen whose content stands in the safe area's middle
    /// (onboarding's steps and their cover): over `screen`'s.
    func centre(overSafeAreaOf screen: UIView) {
        button.safeScreen = screen
        button.centreOnContent()
        button.centreSoon()
    }

    private func name(_ account: AccountSummary) -> String {
        if account.isAgentConnection, let connection = context.account.agentConnections.accounts.first(where: { $0.id == account.id }) {
            return connection.name
        }
        return account.shownName
    }

    /// The one account the switcher calls current. A signed-in Happy
    /// account and an open agent connection each report themselves active,
    /// from two fields that know nothing of each other
    /// (`AccountController.accounts`), so in that mixed case more than one
    /// says so. The first in the order they are shown in wins, which is
    /// the one the button already draws.
    private func current(in accounts: [AccountSummary]) -> AccountSummary? {
        accounts.first(where: \.isActive)
    }

    /// A waitlisted server as a row's picture is picked for it.
    private static func waitlistSummary(_ connection: AgentConnection) -> AccountSummary {
        var summary = AccountSummary(id: connection.id, serverURL: URL(string: "http://server.tailcat")!, name: connection.name,
                                     avatarThumbhash: connection.thumbhash, isActive: false, usesSharedItem: false)
        summary.isAgentConnection = true
        return summary
    }

    private func show() {
        let accounts = context.account.accounts
        accounts.forEach(loadImage)
        if context.account.showsAgentConnections { context.account.agentConnections.waitlisted.map(Self.waitlistSummary).forEach(loadImage) }
        loadMembers()
        guard let active = current(in: accounts) else { return }
        button.picture = images[active.id] ?? Self.fallback(active)
        madeIcon?.image = button.picture
        button.liveSeed = ProfilePictures.liveSeed(active, context: context)
        describe()
        // An unnamed account shows its kind's name until its own is known,
        // which may be once it is on screen: the one morphs into the other.
        button.setTitle(name(active), animated: true, bar: controller?.navigationController?.navigationBar)
        if !isTitle, item.customView !== button { item.customView = button }
        layout()
    }

    /// The status first while it stands in the name's place: "Connecting…,
    /// Steve".
    private func describe() {
        guard let active = current(in: context.account.accounts) else { return }
        button.accessibilityLabel = Strings.AccountSwitcher.switcher
        let status = Strings.HeaderStatus.title(link)
        button.accessibilityValue = [status, name(active)].compactMap { $0 }.joined(separator: ", ")
        madeIcon?.accessibilityLabel = button.accessibilityLabel
        madeIcon?.accessibilityValue = button.accessibilityValue
    }

    /// Says the change aloud once it has stood half a second, and only
    /// while home is on screen: a status that comes and goes at once is
    /// said once, or not at all if it is back where it was.
    private func announceSoon() {
        announcement?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, link != announced, controller?.viewIfLoaded?.window != nil else { return }
            announced = link
            guard let words = Self.announcement(for: link) else { return }
            UIAccessibility.post(notification: .announcement, argument: words)
        }
        announcement = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: item)
    }

    /// What VoiceOver hears for a change: the status, or that the account
    /// is online again.
    static func announcement(for link: LinkState) -> String? {
        if let title = Strings.HeaderStatus.title(link) { return title }
        guard link == .online else { return nil }
        let online = Strings.HeaderStatus.text(.online)
        return online.prefix(1).uppercased(with: Locale(identifier: AppLocalization.language)) + online.dropFirst()
    }

    func layout() {
        guard let controller, let navigation = controller.navigationController else { return }
        button.screen = navigation.view
        if isTitle {
            button.centreOnContent()
            // The bar lays its title out after the screen under it.
            button.centreSoon()
            button.maximumWidth = AccountSwitcherLayout.centredWidth(
                barWidth: navigation.navigationBar.bounds.width,
                safeArea: LayoutInsets(navigation.navigationBar.safeAreaInsets),
                leadingItems: buttonsAside ? 0 : controller.navigationItem.leftBarButtonItems?.count ?? 0,
                trailingItems: buttonsAside ? 0 : controller.navigationItem.rightBarButtonItems?.count ?? 0
            )
            return
        }
        button.maximumWidth = AccountSwitcherLayout.availableWidth(
            barWidth: navigation.navigationBar.bounds.width,
            safeArea: LayoutInsets(navigation.navigationBar.safeAreaInsets),
            leadingItems: buttonsAside ? 0 : (controller.navigationItem.leftBarButtonItems ?? []).filter { $0 !== item }.count,
            trailingItems: buttonsAside ? 0 : controller.navigationItem.rightBarButtonItems?.count ?? 0
        )
    }

    /// Until its picture is decoded: an empty circle the same size.
    private static func fallback(_ account: AccountSummary) -> UIImage? {
        AvatarPlaceholderImages.pending(side: menuPicture)
    }

    /// The side every account's picture is drawn at, in the bar and the menu.
    static let menuPicture = AccountSwitcherLayout.Metrics.picture

    private func loadImage(_ account: AccountSummary) {
        let key = ProfilePictures.key(account, context: context)
        guard imageKeys[account.id] != key else { return }
        imageKeys[account.id] = key
        jobs[account.id]?.cancel()
        // Its thumbhash or decoded placeholder at once, the picture when it comes.
        if let placeholder = ProfilePictures.immediate(account, context: context) {
            images[account.id] = Self.round(placeholder, side: Self.menuPicture)
        }
        jobs[account.id] = Task { [weak self, context] in
            let image = await ProfilePictures.load(account, context: context)
            guard !Task.isCancelled, let self, imageKeys[account.id] == key else { return }
            images[account.id] = image.map { Self.round($0, side: Self.menuPicture) }
            show()
        }
    }

    /// The connections that share a server with another one here.
    private var sharingServer: Set<String> {
        let connections = context.account.agentConnections.accounts
        let servers = Dictionary(grouping: connections.filter { $0.server != nil }, by: \.server)
        return Set(servers.values.filter { $0.count > 1 }.flatMap { $0.map(\.id) })
    }

    /// Asks each server that more than one connection here is on who the
    /// connection is there, once it answers.
    private func loadMembers() {
        let connections = context.account.agentConnections
        for id in sharingServer where members[id] == nil && memberJobs[id] == nil {
            guard let client = connections.agentClient(for: id) else { continue }
            memberJobs[id] = Task { [weak self] in
                let profile = try? await client.profile()
                guard let self else { return }
                memberJobs[id] = nil
                guard let label = [profile?.email, profile?.name].compactMap({ $0?.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) else { return }
                members[id] = label
            }
        }
    }

    private static func round(_ image: UIImage, side: CGFloat) -> UIImage {
        let size = CGSize(width: side, height: side)
        return UIGraphicsImageRenderer(size: size).image { _ in
            let rect = CGRect(origin: .zero, size: size)
            UIBezierPath(ovalIn: rect).addClip()
            image.draw(in: rect)
        }.withRenderingMode(.alwaysOriginal)
    }

    private func ownerLabel(for id: String) -> String? {
        guard let owner = context.account.agentConnections.membership(for: id)?.accountID else { return nil }
        return context.account.cloudDirectory?.entries.first { $0.id == owner }?.label
    }

    /// Not private, so a test can read what the menu would show without
    /// opening it; the menu itself asks for these on every tap.
    func menuElements() -> [UIMenuElement] {
        let accounts = context.account.accounts
        let current = current(in: accounts)?.id
        // Ones still unread are asked again, for the next time it opens.
        loadMembers()
        let shared = sharingServer
        let choices: [UIMenuElement] = accounts.map { account in
            let fullName = name(account)
            let action = UIAction(title: Self.menuTitle(fullName), image: images[account.id] ?? Self.fallback(account), state: account.id == current ? .on : .off) { [weak self] _ in
                self?.choose(account, current: current)
            }
            if let owner = ownerLabel(for: account.id) {
                action.subtitle = owner
            } else if shared.contains(account.id), let member = members[account.id] { action.subtitle = member }
            // The rows look alike, so VoiceOver says which kind each is.
            action.accessibilityLabel = [Strings.AccountKind.spoken(fullName, account.kindName), action.subtitle].compactMap { $0 }.joined(separator: ", ")
            action.accessibilityIdentifier = "account-\(account.id)"
            return action
        }
        // Self Hosted or Happy Cloud, asked every time, and the scanner
        // (`AccountAdding.connect`).
        let add = UIAction(title: Strings.AccountSwitcher.add, image: UIImage(systemName: "plus")) { [weak self] _ in
            guard let self, let controller else { return }
            Analytics.shared.controlUsed(.accountAdd, on: .accountSwitcher)
            AccountAdding.connect(context: context, from: controller)
        }
        add.accessibilityIdentifier = "account-add"
        // Servers on Happy Cloud's waitlist: under the rest, never ticked;
        // a tap shows their waitlist rather than switching.
        let waiting: [UIMenuElement] = context.account.showsAgentConnections ? context.account.agentConnections.waitlisted.map { connection in
            let handle = HappyCloud.handle(server: context.account.agentConnections.server(for: connection.id)) ?? connection.name
            let summary = Self.waitlistSummary(connection)
            let action = UIAction(title: Self.menuTitle(handle), image: images[connection.id] ?? Self.fallback(summary)) { [weak self] _ in
                guard let self, let controller else { return }
                Analytics.shared.controlUsed(.open, on: .accountSwitcher, target: .step(.waitlist))
                CloudScreens.presentWaitlist(for: connection.id, context: context, over: controller)
            }
            // Its own sign-in ended: signing in again comes before its waitlist.
            let subtitle = context.account.agentConnections.signedOut(connection.id) ? Strings.ServerSignIn.needsSignIn : Strings.AccountSwitcher.waitlist
            let detail = [ownerLabel(for: connection.id), subtitle].compactMap { $0 }.joined(separator: " · ")
            action.subtitle = detail
            action.accessibilityLabel = "\(handle), \(detail)"
            action.accessibilityIdentifier = "account-waitlist-\(connection.id)"
            return action
        } : []
        var actions: [UIMenuElement] = [add]
        if let controller, context.account.cloudDirectory?.entries.isEmpty == false {
            actions.insert(UIMenu(title: Strings.CloudDirectory.accounts, image: UIImage(systemName: "person.2"),
                                  children: CloudAccountMenu.items(context: context, from: controller)), at: 0)
        }
        return [
            UIMenu(options: .displayInline, children: choices + waiting),
            UIMenu(options: .displayInline, children: actions),
        ]
    }

    /// UIKit's compact menu reserves a fixed lane for the check and picture.
    /// UIKit wraps long titles, so allow room for roughly two lines before
    /// truncating the name.
    private static func menuTitle(_ name: String) -> String {
        let font = UIFont.preferredFont(forTextStyle: .body)
        func width(_ text: String) -> CGFloat { (text as NSString).size(withAttributes: [.font: font]).width }
        let limit: CGFloat = 300
        guard width(name) > limit else { return name }
        var title = name
        while !title.isEmpty, width(title + "…") > limit { title.removeLast() }
        return title.trimmingCharacters(in: .whitespaces) + "…"
    }

    /// `current` is the ticked one, not every account that calls itself
    /// active: in the mixed case the other one is a real switch.
    /// A choice made while another is still opening wins over it.
    private func choose(_ account: AccountSummary, current: String?) {
        guard account.id != current else { return }
        Analytics.shared.controlUsed(.accountSwitch, on: .accountSwitcher)
        let inWalk = controller?.navigationController is OnboardingNavigationController || controller is OnboardingNavigationController
        Task { [weak self] in
            guard let self else { return }
            do {
                // The coordinator puts the other account's home in place.
                try await Analytics.shared.accountSwitch(on: .screen(.accountSwitcher)) {
                    try await context.account.switchAccount(to: account.id)
                }
                if inWalk, let current { Analytics.shared.gateLeft(connection: current, how: .accountSwitched) }
            } catch is CancellationError {
                // A later choice took its place.
            } catch {
                guard let controller else { return }
                Alerts.show(Strings.Common.error, Strings.AccountSwitcher.switchFailed, on: controller)
            }
        }
    }
}

/// The switcher's single-line face, placed by `AccountSwitcherLayout`:
/// the picture, the name or the link's status in its place, and the
/// chevron. The name and the status are each in a lane of their own, as
/// wide as the button, so one can slide and fade over the other while
/// their frames stay the layout's. Its glass is the bar's, round it.
final class AccountSwitcherButton: UIButton {
    private let pictureView = UIImageView()
    private let titleLane = UIView()
    /// The name's own lane in the title's, so one name can give way to the
    /// next whether or not a status is taking the title's place.
    private let nameLane = UIView()
    private let titleText = StyledLabel(style: TextStyles.headerTitle, color: Palette.headerTint, lines: 1)
    private let statusLane = UIView()
    /// The words' own lane in the status's, so one status's words can
    /// give way to the next while the spinner stays.
    private let wordsLane = UIView()
    let spinner = LinkSpinnerView()
    private let statusText = StyledLabel(style: TextStyles.headerTitle, color: Palette.headerTint, lines: 1)
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)))

    /// The account's name. Set it through `setTitle(_:animated:)`.
    private(set) var title = ""

    /// The link's status in the name's place ("Connecting…"); nil while
    /// the name shows. Set it through `setStatus(_:animated:)`.
    private(set) var status: String?
    /// The words last shown, kept while they fade away.
    private var lastStatus: String?

    /// Its own glass capsule round it, as the bar's title: the bar's
    /// buttons' glass, 4 out on every side, as the bar draws round an item.
    var ownsGlass = false {
        didSet {
            guard ownsGlass != oldValue else { return }
            glass?.removeFromSuperview()
            glass = nil
            if ownsGlass {
                let capsule = GlassCapsuleView(tinted: false)
                capsule.isUserInteractionEnabled = false
                insertSubview(capsule, at: 0)
                glass = capsule
            }
            setNeedsLayout()
        }
    }
    private var glass: GlassCapsuleView?

    /// The menu grows out of the face and goes back into it, as a preview
    /// UIKit draws of the button. Its own is the button's bounds with
    /// barely round corners, and the capsule stands 4 out of them: the
    /// capsule's ends came out as faint square corners until the menu had
    /// closed. With its own glass the preview is the capsule.
    private func capsulePreview() -> UITargetedPreview? {
        guard let glass, window != nil else { return nil }
        let parameters = UIPreviewParameters()
        parameters.backgroundColor = .clear
        parameters.visiblePath = UIBezierPath(roundedRect: glass.frame, cornerRadius: glass.frame.height / 2)
        return UITargetedPreview(view: self, parameters: parameters)
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, previewForHighlightingMenuWithConfiguration configuration: UIContextMenuConfiguration) -> UITargetedPreview? {
        capsulePreview() ?? super.contextMenuInteraction(interaction, previewForHighlightingMenuWithConfiguration: configuration)
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, previewForDismissingMenuWithConfiguration configuration: UIContextMenuConfiguration) -> UITargetedPreview? {
        capsulePreview() ?? super.contextMenuInteraction(interaction, previewForDismissingMenuWithConfiguration: configuration)
    }

    var maximumWidth: CGFloat = .greatestFiniteMagnitude {
        didSet {
            guard maximumWidth != oldValue else { return }
            invalidateIntrinsicContentSize()
            setSize(sizeThatFits(.zero))
            setNeedsLayout()
        }
    }

    var picture: UIImage? {
        didSet { if picture !== oldValue { ImageFade.show(picture, in: pictureView, fade: oldValue != nil && picture != nil) } }
    }

    /// The placeholder's seed when `picture` is the placeholder: it moves
    /// with Animated Avatars on (`ProfilePictures.liveSeed`). The menu's
    /// pictures are the system's bitmaps and stay still.
    var liveSeed: String? {
        didSet { if liveSeed != oldValue { live.animate(seed: liveSeed) } }
    }
    private let live = AvatarPlaceholderSlot()

    override init(frame: CGRect) {
        super.init(frame: frame)
        live.liveHost = pictureView
        pictureView.contentMode = .scaleAspectFill
        pictureView.clipsToBounds = true
        pictureView.layer.cornerRadius = AccountSwitcherLayout.Metrics.picture / 2
        chevron.tintColor = UIColor(Palette.textSecondary)
        titleText.lineBreakMode = .byTruncatingTail
        statusText.lineBreakMode = .byTruncatingTail
        statusText.accessibilityIdentifier = "home-link-status"
        statusLane.alpha = 0
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        nameLane.addSubview(titleText)
        titleLane.addSubview(nameLane)
        statusLane.addSubview(spinner)
        wordsLane.addSubview(statusText)
        statusLane.addSubview(wordsLane)
        for view in [pictureView, titleLane, statusLane, chevron] as [UIView] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func measured(maxWidth: CGFloat? = nil) -> AccountSwitcherLayout {
        let unbounded = CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        return AccountSwitcherLayout(
            title: titleText.sizeThatFits(unbounded),
            status: lastStatus.map { _ in .init(spinner: spinner.sizeThatFits(.zero), text: statusText.sizeThatFits(unbounded)) },
            showing: status == nil ? .title : .status,
            chevron: chevron.image?.size ?? .zero,
            maxWidth: maxWidth ?? maximumWidth
        )
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { measured().size }
    override var intrinsicContentSize: CGSize { measured().size }

    /// The bar's title: UIKit centres it in the room its items leave,
    /// which beside an iPhone Duo's vertical bar isn't over the rows. It
    /// moves itself onto their middle (`ChatScreenLayout.sides`), as a
    /// chat's title does.
    var centresOnContent = false {
        didSet { if centresOnContent != oldValue { centreOnContent() } }
    }

    /// The navigation's view, as wide as the screen: beside a vertical bar
    /// the title's own bar is narrower, and its middle isn't the content's.
    weak var screen: UIView? {
        didSet { if screen !== oldValue { centreOnContent() } }
    }

    /// Set, the title stands over the middle of its safe area, not over the
    /// rows of `screen` (`AccountSwitcher.centre(overSafeAreaOf:)`).
    fileprivate weak var safeScreen: UIView?

    override var center: CGPoint {
        didSet { if center != oldValue { moved() } }
    }

    /// The bar sets the title's frame, which UIKit reads through the
    /// transform: at every layout the title moved back by the shift and the
    /// shift grew by as much, and as the width changed the two animated
    /// apart and the title jumped. The title is put where the bar says
    /// before its shift, which then stays the same whatever the width.
    override var frame: CGRect {
        get { super.frame }
        set {
            if centresOnContent {
                bounds.size = newValue.size
                center = CGPoint(x: newValue.midX, y: newValue.midY)
            } else {
                super.frame = newValue
            }
            moved()
        }
    }

    /// The width follows what shows: a title's about its middle, an item's
    /// from its leading edge.
    private func setSize(_ size: CGSize) {
        if centresOnContent { bounds.size = size } else { frame.size = size }
    }

    private func moved() {
        guard centresOnContent else { return }
        centreOnContent()
        centreSoon()
    }

    /// Again once the bar is done: it moves what holds the title after the
    /// title itself.
    fileprivate func centreSoon() {
        guard !centresSoon else { return }
        centresSoon = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            centresSoon = false
            centreOnContent()
        }
    }
    private var centresSoon = false

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        centreOnContent()
    }

    fileprivate func centreOnContent() {
        guard centresOnContent, let screen = safeScreen ?? screen, let superview, isDescendant(of: screen) else {
            if transform != .identity { transform = .identity }
            return
        }
        let safeArea = LayoutInsets(screen.safeAreaInsets)
        let content = (safeScreen == nil ? ChatScreenLayout.sides(size: screen.bounds.size, safeArea: safeArea) : safeArea).sides(of: screen.bounds.size)
        let placed = superview.convert(center, to: screen).x
        let shift = (content.midX - placed).rounded()
        let moved = CGAffineTransform(translationX: shift, y: 0)
        if transform != moved { transform = moved }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        centreOnContent()
        let layout = measured(maxWidth: bounds.width)
        let outset = AccountSwitcherLayout.Metrics.barGlassOutset
        glass?.frame = bounds.insetBy(dx: -outset, dy: -outset)
        pictureView.setLayoutFrame(layout.picture)
        // The lanes are the button's bounds, placed by bounds and centre so
        // a slide's transform leaves their frames alone.
        for lane in [titleLane, nameLane, statusLane, wordsLane] {
            lane.bounds = CGRect(origin: .zero, size: bounds.size)
            lane.center = CGPoint(x: bounds.midX, y: bounds.midY)
        }
        place(layout)
        chevron.setLayoutFrame(layout.chevron)
    }

    /// The name and the status where they are in their lanes: the same
    /// whatever the width, so a change places what comes before it shows.
    private func place(_ layout: AccountSwitcherLayout) {
        titleText.setLayoutFrame(layout.title)
        spinner.setLayoutFrame(layout.spinner)
        statusText.setLayoutFrame(layout.status)
    }

    /// The account's name, as it is learned or changed. Animated, the old
    /// name slides up and fades as the new one rises into its place, the
    /// way a status takes the name's place (`setStatus`), and the width
    /// follows; while a status shows, its place is kept.
    func setTitle(_ text: String, animated: Bool, bar: UIView? = nil) {
        guard text != title else {
            // The same name may measure another size by now (the text size).
            setSize(sizeThatFits(.zero))
            return
        }
        let old = titleText.string
        let oldFrame = titleText.frame
        title = text
        titleText.string = text
        invalidateIntrinsicContentSize()
        let size = sizeThatFits(.zero)
        guard animated, !old.isEmpty, window != nil, UIView.areAnimationsEnabled else {
            setSize(size)
            setNeedsLayout()
            bar?.setNeedsLayout()
            return
        }
        UIView.performWithoutAnimation { place(measured()) }
        exchange(in: nameLane, copy: Self.copy(of: titleText, saying: old, at: oldFrame), size: size, bar: bar)
    }

    /// What the title says: the name (nil) or the link's status. Animated,
    /// the one going slides up and fades as the one coming rises into its
    /// place, and the button's width follows in the same 0.25 s (Telegram's
    /// title). With Reduce Motion they only crossfade. `bar` is laid out in
    /// the animation, so the glass round the button follows its width.
    func setStatus(_ text: String?, animated: Bool, bar: UIView? = nil) {
        guard text != status else { return }
        let wasStatus = status != nil
        let words = statusText.string
        let wordsFrame = statusText.frame
        status = text
        if let text {
            lastStatus = text
            statusText.string = text
            spinner.spins = true
        }
        let isStatus = text != nil
        let incoming = isStatus ? statusLane : titleLane
        let outgoing = isStatus ? titleLane : statusLane
        invalidateIntrinsicContentSize()
        let size = sizeThatFits(.zero)
        // What comes is in its place before it fades in; only the width,
        // the glass and the chevron move.
        UIView.performWithoutAnimation { place(measured()) }
        change += 1
        guard animated, window != nil, UIView.areAnimationsEnabled else {
            wordsLane.alpha = 1; wordsLane.transform = .identity
            incoming.alpha = 1; incoming.transform = .identity
            outgoing.alpha = 0; outgoing.transform = .identity
            setSize(size)
            setNeedsLayout()
            bar?.setNeedsLayout()
            spinner.spins = isStatus
            return
        }
        if wasStatus == isStatus {
            // One status for another: the spinner stays and turns on; only
            // the words change.
            exchange(in: wordsLane, copy: Self.copy(of: statusText, saying: words, at: wordsFrame), size: size, bar: bar)
            return
        }
        // One that is still on its way out turns round where it is.
        if !Self.isSeen(incoming) { incoming.transform = CGAffineTransform(translationX: 0, y: slide) }
        let mine = change
        Self.animate {
            incoming.alpha = 1
            incoming.transform = .identity
            outgoing.alpha = 0
            outgoing.transform = CGAffineTransform(translationX: 0, y: -self.slide)
            self.resize(to: size, bar: bar)
        } completion: { [weak self] _ in
            guard let self, change == mine else { return }
            outgoing.transform = .identity
            spinner.spins = isStatus
        }
    }

    /// Counts the changes between the name and a status, so only the last
    /// one tidies up after itself.
    private var change = 0

    private var slide: CGFloat { UIAccessibility.isReduceMotionEnabled ? 0 : AccountSwitcherLayout.Metrics.slide }

    /// Whether any of `lane` shows as it is drawn now, part way through a
    /// change or not.
    private static func isSeen(_ lane: UIView) -> Bool {
        (lane.layer.presentation()?.opacity ?? lane.layer.opacity) > 0.01
    }

    /// Exchanges the words in `lane` for its new ones, in the same place:
    /// the old are lifted away from `copy`, starting as they are drawn now,
    /// while the lane rises with the new; the width follows.
    private func exchange(in lane: UIView, copy: UIView?, size: CGSize, bar: UIView?) {
        let slide = slide
        if let copy {
            let drawn = lane.layer.presentation() ?? lane.layer
            copy.alpha = CGFloat(drawn.opacity)
            copy.transform = drawn.affineTransform()
            lane.superview?.addSubview(copy)
        }
        lane.layer.removeAllAnimations()
        lane.alpha = 0
        lane.transform = CGAffineTransform(translationX: 0, y: slide)
        // From what is set here: from what is drawn, the old words' full
        // opacity, the new would stand there at once.
        Self.animate(fromDrawn: false) {
            lane.alpha = 1
            lane.transform = .identity
        }
        Self.animate {
            copy?.alpha = 0
            copy?.transform = CGAffineTransform(translationX: 0, y: -slide)
            self.resize(to: size, bar: bar)
        } completion: { _ in copy?.removeFromSuperview() }
    }

    private func resize(to size: CGSize, bar: UIView?) {
        setSize(size)
        layoutIfNeeded()
        bar?.setNeedsLayout()
        bar?.layoutIfNeeded()
    }

    static let transitionDuration: TimeInterval = 0.25

    private static func animate(fromDrawn: Bool = true, _ animations: @escaping () -> Void, completion: ((Bool) -> Void)? = nil) {
        UIView.animate(
            withDuration: transitionDuration, delay: 0,
            options: fromDrawn ? [.beginFromCurrentState, .allowUserInteraction, .curveEaseInOut] : [.allowUserInteraction, .curveEaseInOut],
            animations: animations, completion: completion
        )
    }

    /// A still of `label` saying `words` at `frame`, where they were, to fade away.
    private static func copy(of label: StyledLabel, saying words: String, at frame: CGRect) -> UIView? {
        guard !words.isEmpty else { return nil }
        let copy = StyledLabel(style: label.style, color: label.color, lines: 1)
        copy.lineBreakMode = label.lineBreakMode
        copy.string = words
        copy.frame = frame
        copy.isUserInteractionEnabled = false
        return copy
    }

    // Tests: what shows, and how far through a change it is.
    var titleLaneView: UIView { titleLane }
    var statusLaneView: UIView { statusLane }
    var statusLabel: StyledLabel { statusText }
    var nameLabel: StyledLabel { titleText }
    var nameLaneView: UIView { nameLane }
}
#endif

