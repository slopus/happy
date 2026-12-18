#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The personal browser, opened from Settings where the computer's health
/// says `browser`: the owner's own Chrome, which the daemon runs headless,
/// drawn here from its frames, driven by touch, and typed into with the
/// phone's keyboard, in the same session as the computer's desktop
/// (happy-agent `API.md`, "Browser"; Happy Desktop's `AccountBrowserPanel`).
///
/// The header holds the address; the toolbar back, forward, reload or stop,
/// the tabs and the rest. The page fills the area between them, or above
/// the keyboard while a field takes typing, and that area is the viewport
/// this phone reports. Everything the stream says is read, decoded and
/// derived off the main thread (`PersonalBrowserClient`,
/// `PersonalBrowserPresentation`, `PersonalBrowserFrameDecoder`); the main
/// thread compares what changed and applies it.
final class PersonalBrowserViewController: UIViewController, UITextFieldDelegate {
    let client: PersonalBrowserClient
    private let decoder = PersonalBrowserFrameDecoder()
    let page = PersonalBrowserPageView()
    let banner = PersonalBrowserBannerView()
    let state = PersonalBrowserStateView()
    let keyInput = PersonalBrowserKeyInput()
    let address = PersonalBrowserAddressField()
    private(set) lazy var prompts = PersonalBrowserPrompts(host: self)
    let backItem = UIBarButtonItem()
    let forwardItem = UIBarButtonItem()
    let reloadItem = UIBarButtonItem()
    let tabsItem = UIBarButtonItem()
    let moreItem = UIBarButtonItem()
    /// What the screen shows now.
    private(set) var shown: PersonalBrowserPresentation?
    /// Calls to the client, in the order they were made here: typing must
    /// reach the page in the order it was typed.
    private let commands: AsyncStream<@Sendable (PersonalBrowserClient) async -> Void>.Continuation
    private var forwarding: Task<Void, Never>?
    private var visible = false
    private var keyboardTop: CGFloat?
    private var viewport: PersonalBrowserClient.Viewport?
    /// When this phone last touched or typed into the page: a field focused
    /// right after raises the keyboard though control hasn't been said yet.
    private var lastInput: TimeInterval = 0
    private var dismissedFailure: Int?
    private var failureTimer: Task<Void, Never>?

    /// `service` is the computer's `AgentClient`; `name` what the other
    /// viewers call this phone.
    init(service: any PersonalBrowserService, name: String = UIDevice.current.model) {
        client = PersonalBrowserClient(name: name.isEmpty ? "iPhone" : name, service: service)
        let (stream, continuation) = AsyncStream<@Sendable (PersonalBrowserClient) async -> Void>.makeStream()
        commands = continuation
        super.init(nibName: nil, bundle: nil)
        title = Strings.PersonalBrowser.title
        navigationItem.largeTitleDisplayMode = .never
        let client = client
        forwarding = Task {
            for await command in stream { await command(client) }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        commands.finish()
        forwarding?.cancel()
        failureTimer?.cancel()
        Task { [client] in await client.stop() }
    }

    private func send(_ command: @escaping @Sendable (PersonalBrowserClient) async -> Void) {
        commands.yield(command)
    }

    /// Input for the page; the first takes control.
    private func input(_ messages: [PersonalBrowserViewerMessage]) {
        lastInput = ProcessInfo.processInfo.systemUptime
        send { await $0.input(messages) }
    }

    /// A route on its own task: a slow answer holds no typing.
    private func perform(_ route: PersonalBrowserRoute) {
        Task { [client] in await client.perform(route) }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.personalBrowserGround)
        view.accessibilityIdentifier = "personal-browser"
        for subview in [page, state, banner, keyInput] as [UIView] { view.addSubview(subview) }
        banner.isHidden = true
        state.isHidden = true
        setUpHeader()
        setUpToolbar()
        setUpInput()

        let client = client, decoder = decoder
        let last = LastPresentation()
        let handlers = PersonalBrowserClient.Handlers(
            snapshot: { [weak self] snapshot in
                let presentation = PersonalBrowserPresentation(snapshot)
                guard last.changed(to: presentation) else { return }
                DispatchQueue.main.async { self?.apply(presentation) }
            },
            frame: { [weak self] frame in
                Task {
                    let decoded = await decoder.decode(frame)
                    let drawn = await MainActor.run { self?.draw(decoded) ?? false }
                    // Not drawn (the screen went): acknowledged all the same.
                    if !drawn { await client.drawn(decoded.frameId) }
                }
            },
            clipboard: { text in
                DispatchQueue.main.async { UIPasteboard.general.string = text }
            }
        )
        Task { await client.observe(handlers) }

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(foreground), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardWillHide(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    // MARK: Header and toolbar

    private func setUpHeader() {
        address.delegate = self
        address.placeholder = Strings.PersonalBrowser.address
        address.accessibilityIdentifier = "personal-browser-address"
        navigationItem.titleView = address
    }

    private func setUpToolbar() {
        func icon(_ icon: Icon) -> UIImage { .icon(icon, size: 22) }
        backItem.image = icon(.ionicons("chevron-back"))
        backItem.accessibilityLabel = Strings.PersonalBrowser.back
        backItem.accessibilityIdentifier = "personal-browser-back"
        backItem.primaryAction = UIAction(image: backItem.image) { [weak self] _ in self?.tabRoute(PersonalBrowserRoute.back) }
        forwardItem.image = icon(.ionicons("chevron-forward"))
        forwardItem.accessibilityLabel = Strings.PersonalBrowser.forward
        forwardItem.accessibilityIdentifier = "personal-browser-forward"
        forwardItem.primaryAction = UIAction(image: forwardItem.image) { [weak self] _ in self?.tabRoute(PersonalBrowserRoute.forward) }
        reloadItem.accessibilityIdentifier = "personal-browser-reload"
        tabsItem.image = icon(.ionicons("copy-outline"))
        tabsItem.accessibilityLabel = Strings.PersonalBrowser.tabs
        tabsItem.accessibilityIdentifier = "personal-browser-tabs"
        moreItem.image = icon(.materialIcons("more-horiz"))
        moreItem.accessibilityLabel = Strings.PersonalBrowser.more
        moreItem.accessibilityIdentifier = "personal-browser-more"
        updateReload(loading: false)
        toolbarItems = [backItem, .flexibleSpace(), forwardItem, .flexibleSpace(), reloadItem, .flexibleSpace(), tabsItem, .flexibleSpace(), moreItem]
        for item in [backItem, forwardItem, reloadItem, tabsItem, moreItem] { item.isEnabled = false }
    }

    private func tabRoute(_ route: (String) -> PersonalBrowserRoute) {
        guard let tab = shown?.activeTabId else { return }
        perform(route(tab))
    }

    private func updateReload(loading: Bool) {
        let image: UIImage = .icon(.ionicons(loading ? "close" : "refresh"), size: 22)
        reloadItem.accessibilityLabel = loading ? Strings.PersonalBrowser.stopLoading : Strings.PersonalBrowser.reload
        reloadItem.primaryAction = UIAction(image: image) { [weak self] _ in
            loading ? self?.tabRoute(PersonalBrowserRoute.stopLoading) : self?.tabRoute(PersonalBrowserRoute.reload)
        }
    }

    private func tabsMenu(_ tabs: [PersonalBrowserPresentation.Tab]) -> UIMenu {
        let list = tabs.map { tab in
            UIAction(title: tab.title.isEmpty ? Strings.PersonalBrowser.untitled : tab.title, state: tab.active ? .on : .off) { [weak self] _ in
                guard !tab.active else { return }
                self?.perform(.activate(tab.id))
            }
        }
        var actions = [UIAction(title: Strings.PersonalBrowser.newTab, image: .icon(.ionicons("add"), size: 20)) { [weak self] _ in
            self?.perform(.newTab(url: nil))
            self?.address.becomeFirstResponder()
        }]
        if let active = tabs.first(where: \.active) {
            actions.append(UIAction(title: Strings.PersonalBrowser.closeTab, image: .icon(.ionicons("close"), size: 20), attributes: .destructive) { [weak self] _ in
                self?.perform(.closeTab(active.id))
            })
        }
        return UIMenu(children: [UIMenu(options: .displayInline, children: list), UIMenu(options: .displayInline, children: actions)])
    }

    private func moreMenu(url: String) -> UIMenu {
        var actions: [UIAction] = []
        if !PersonalBrowserPresentation.host(url).isEmpty {
            actions.append(UIAction(title: Strings.PersonalBrowser.copyLink, image: .icon(.ionicons("copy-outline"), size: 20)) { _ in
                UIPasteboard.general.string = url
            })
        }
        actions.append(UIAction(title: Strings.PersonalBrowser.openOnComputer, image: .icon(.ionicons("desktop-outline"), size: 20)) { [weak self] _ in
            self?.perform(.window)
        })
        return UIMenu(children: actions)
    }

    // MARK: Input

    private func setUpInput() {
        page.tapped = { [weak self] point in
            guard let self else { return }
            input([.mouse(.move, x: point.x, y: point.y, button: .none), .mouse(.down, x: point.x, y: point.y, button: .left), .mouse(.up, x: point.x, y: point.y, button: .left)])
            // Back in the field already focused: focus doesn't move, so
            // nothing would raise the keyboard again.
            if shown?.focus != nil, !keyInput.isFirstResponder { keyInput.becomeFirstResponder() }
        }
        page.longPressed = { [weak self] point in
            self?.input([.mouse(.move, x: point.x, y: point.y, button: .none), .mouse(.down, x: point.x, y: point.y, button: .right), .mouse(.up, x: point.x, y: point.y, button: .right)])
        }
        page.scrolled = { [weak self] point, deltaX, deltaY in
            guard let self else { return }
            lastInput = ProcessInfo.processInfo.systemUptime
            send { await $0.scroll(x: point.x, y: point.y, deltaX: deltaX, deltaY: deltaY) }
        }
        page.copy = { [weak self] cut in self?.send { await $0.copy(cut: cut) } }
        page.paste = { [weak self] text in self?.input([.paste(text)]) }
        page.selectAll = { [weak self] in self?.input([.key(.down, .selectAll), .key(.up, .selectAll)]) }
        keyInput.typed = { [weak self] text in self?.input([.text(text)]) }
        keyInput.pressed = { [weak self] key in self?.input([.key(.down, key), .key(.up, key)]) }
        keyInput.hardwareChanged = { [weak self] in self?.view.setNeedsLayout() }
        banner.tapped = { [weak self] in self?.bannerTapped() }
        state.tapped = { [weak self] in self?.stateTapped() }
        // The edge swipe goes back, not into the page.
        if let pop = navigationController?.interactivePopGestureRecognizer { page.pan.require(toFail: pop) }
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        if let pop = navigationController?.interactivePopGestureRecognizer { page.pan.require(toFail: pop) }
    }

    private func bannerTapped() {
        guard let shown else { return }
        if let failure = shown.failure, failure.serial != dismissedFailure {
            dismissFailure(failure.serial)
        } else if shown.otherController != nil {
            send { await $0.takeControl() }
        }
    }

    private func stateTapped() {
        switch shown?.phase {
        case .stopped?, .crashed?: perform(.start)
        case .window?: Task { [client] in await client.bringBack() }
        case .noTabs?: perform(.newTab(url: nil))
        default: break
        }
    }

    private func dismissFailure(_ serial: Int) {
        dismissedFailure = serial
        send { await $0.dismissFailure(serial) }
        if let shown { applyBanner(shown) }
    }

    // MARK: Applying

    /// The client's news, derived off the main thread; only what changed
    /// is touched.
    private func apply(_ next: PersonalBrowserPresentation) {
        ApplyPerf.measure(.screen) {
            let old = shown
            shown = next
            var touched = 0
            if old?.phase != next.phase || old == nil {
                applyState(next)
                touched += 1
            }
            if !address.isEditing, old?.host != next.host || old == nil {
                address.text = next.host
                touched += 1
            }
            if old?.interactive != next.interactive || old?.canGoBack != next.canGoBack || old?.canGoForward != next.canGoForward || old?.loading != next.loading || old == nil {
                backItem.isEnabled = next.interactive && next.canGoBack
                forwardItem.isEnabled = next.interactive && next.canGoForward
                if old?.loading != next.loading { updateReload(loading: next.loading) }
                reloadItem.isEnabled = next.interactive
                page.isUserInteractionEnabled = next.interactive
                touched += 1
            }
            let menus = next.phase == .live || next.phase == .noTabs
            if old?.tabs != next.tabs || old?.phase != next.phase {
                tabsItem.menu = tabsMenu(next.tabs)
                tabsItem.accessibilityValue = "\(next.tabs.count)"
                tabsItem.isEnabled = menus
                touched += 1
            }
            if old?.url != next.url || old?.phase != next.phase {
                moreItem.menu = moreMenu(url: next.url)
                moreItem.isEnabled = menus
                touched += 1
            }
            if old?.failure != next.failure || old?.otherController != next.otherController || old?.phase != next.phase {
                applyBanner(next)
                touched += 1
            }
            if old?.focus != next.focus || old?.controlling != next.controlling {
                applyFocus(next, old: old?.focus)
                touched += 1
            }
            if old?.prompts != next.prompts { prompts.update(next.prompts) }
            return touched
        }
    }

    private func applyState(_ next: PersonalBrowserPresentation) {
        // A lost stream keeps the last picture, with a note over it.
        let keepPicture = next.phase == .reconnecting && page.hasPicture
        state.show(keepPicture ? nil : Strings.PersonalBrowser.page(next.phase))
        if next.phase != .live, next.phase != .reconnecting { page.clear() }
        page.isHidden = !state.isHidden
    }

    private func applyBanner(_ next: PersonalBrowserPresentation) {
        let content: PersonalBrowserBannerView.Content?
        if let failure = next.failure, failure.serial != dismissedFailure {
            content = .init(text: Strings.PersonalBrowser.failure(failure), button: Strings.PersonalBrowser.ok)
            scheduleDismissal(failure.serial)
        } else if next.phase == .reconnecting, page.hasPicture {
            content = .init(text: Strings.PersonalBrowser.reconnecting)
        } else if next.phase == .live, let other = next.otherController {
            content = .init(text: Strings.PersonalBrowser.inControl(other), button: Strings.PersonalBrowser.takeControl)
        } else {
            content = nil
        }
        guard content != banner.content else { return }
        banner.show(content)
        view.setNeedsLayout()
    }

    private func scheduleDismissal(_ serial: Int) {
        failureTimer?.cancel()
        failureTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            self?.dismissFailure(serial)
        }
    }

    /// A field took typing: the keyboard it wants comes up, when this phone
    /// is the one typing. A field focused by the computer's own typing
    /// raises nothing here.
    private func applyFocus(_ next: PersonalBrowserPresentation, old: PersonalBrowserFocus?) {
        guard let focus = next.focus else {
            page.editable = false
            if keyInput.isFirstResponder { keyInput.resignFirstResponder() }
            return
        }
        page.editable = true
        keyInput.configure(for: focus)
        let recent = ProcessInfo.processInfo.systemUptime - lastInput < 2
        guard focus != old, next.controlling || recent, visible, !address.isEditing, !keyInput.isFirstResponder else { return }
        keyInput.becomeFirstResponder()
    }

    /// A frame decoded off the main thread goes on screen, and is
    /// acknowledged. False when the screen isn't there to draw it.
    private func draw(_ decoded: PersonalBrowserFrameDecoder.Decoded) -> Bool {
        guard visible else { return false }
        ApplyPerf.measure(.screen) {
            let resized = page.pageSize != decoded.page
            if let image = decoded.image { page.show(image, page: decoded.page) }
            if resized { view.setNeedsLayout() }
            if shown?.phase == .reconnecting, let shown { applyState(shown) }
            return 1
        }
        let frameId = decoded.frameId
        send { await $0.drawn(frameId) }
        return true
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The bar runs the screen's width; the screen's is known first.
        address.width = PersonalBrowserLayout.addressWidth(bar: view.bounds.width)
        let safe = view.safeAreaInsets
        var insets = LayoutInsets(top: safe.top, left: safe.left, bottom: safe.bottom, right: safe.right)
        // The keyboard takes the bottom of the page only when it is the one
        // typing: with a hardware keyboard the on-screen one comes and goes
        // around keys, and each would resize the computer's page under them.
        if let keyboardTop, keyInput.isFirstResponder, !keyInput.hardware { insets.bottom = max(insets.bottom, view.bounds.height - keyboardTop) }
        let base = PersonalBrowserLayout(size: view.bounds.size, insets: insets, pageSize: page.pageSize, banner: nil)
        let bannerSize = banner.content == nil ? nil : banner.sizeThatFits(CGSize(width: base.bannerRoom, height: .greatestFiniteMagnitude))
        let layout = PersonalBrowserLayout(size: view.bounds.size, insets: insets, pageSize: page.pageSize, banner: bannerSize)
        page.setLayoutFrame(layout.page)
        keyInput.setLayoutFrame(layout.keyInput)
        state.setLayoutFrame(layout.state)
        banner.setLayoutFrame(layout.banner)
        reportViewport(layout.area.size)
    }

    private func reportViewport(_ area: CGSize) {
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : UIScreen.main.scale
        guard let size = PersonalBrowserLayout.viewport(area: area, scale: scale) else { return }
        let next = PersonalBrowserClient.Viewport(width: size.width, height: size.height, scale: size.scale)
        guard next != viewport else { return }
        viewport = next
        send { await $0.setViewport(next) }
    }

    @objc private func keyboardWillChange(_ notification: Notification) {
        guard let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let local = view.convert(frame, from: nil)
        keyboardTop = local.minY < view.bounds.maxY ? local.minY : nil
        relayout(notification)
    }

    @objc private func keyboardWillHide(_ notification: Notification) {
        keyboardTop = nil
        relayout(notification)
    }

    private func relayout(_ notification: Notification) {
        let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        view.setNeedsLayout()
        UIView.animate(withDuration: duration) { self.view.layoutIfNeeded() }
    }

    // MARK: Lifetime

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        visible = true
        HomeToolbar.show(for: self, animated: animated)
        Task { [client] in await client.start() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        HomeToolbar.leave(self, animated: animated)
        if keyInput.isFirstResponder { keyInput.resignFirstResponder() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Presenting a prompt's picker keeps the screen, and its stream.
        guard presentedViewController == nil else { return }
        visible = false
        page.clear()
        Task { [client] in await client.stop() }
    }

    /// In the background the viewer leaves: the computer may sleep and the
    /// browser stops when nobody else looks.
    @objc private func background() {
        guard visible else { return }
        page.clear()
        Task { [client] in await client.stop() }
    }

    @objc private func foreground() {
        guard visible else { return }
        Task { [client] in await client.start() }
    }

    // MARK: The address

    func textFieldDidBeginEditing(_ textField: UITextField) {
        address.editing(true)
        textField.text = shown?.url
        DispatchQueue.main.async { textField.selectAll(nil) }
    }

    func textFieldDidEndEditing(_ textField: UITextField) {
        address.editing(false)
        textField.text = shown?.host
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        let text = (textField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        textField.resignFirstResponder()
        guard !text.isEmpty else { return false }
        if let tab = shown?.activeTabId { perform(.navigate(tab, url: text)) } else { perform(.newTab(url: text)) }
        return false
    }

    // MARK: Prompts

    func answer(_ promptId: String, _ answer: PersonalBrowserAnswer) {
        Task { [client] in await client.answer(promptId, answer) }
    }

    func answer(_ promptId: String, files: [(name: String, data: Data)]) {
        Task { [client] in await client.answer(promptId, files: files) }
    }
}

/// The last presentation sent to the main thread, so an equal one isn't.
private final class LastPresentation: @unchecked Sendable {
    private let lock = NSLock()
    private var last: PersonalBrowserPresentation?

    func changed(to next: PersonalBrowserPresentation) -> Bool {
        lock.withLock {
            guard next != last else { return false }
            last = next
            return true
        }
    }
}

/// The address in the header: as wide as the bar leaves it, the page's
/// host centred while nobody edits it, the whole address while someone does.
final class PersonalBrowserAddressField: UITextField {
    override init(frame: CGRect) {
        super.init(frame: frame)
        borderStyle = .none
        backgroundColor = .tertiarySystemFill
        layer.cornerCurve = .continuous
        layer.cornerRadius = PersonalBrowserMetrics.addressRadius
        font = LegacyFonts.font(.regular, size: 16)
        textAlignment = .center
        keyboardType = .webSearch
        returnKeyType = .go
        autocapitalizationType = .none
        autocorrectionType = .no
        spellCheckingType = .no
        smartQuotesType = .no
        smartDashesType = .no
        clearButtonMode = .whileEditing
        textContentType = .URL
        leftView = UIView(frame: CGRect(x: 0, y: 0, width: PersonalBrowserMetrics.addressInset, height: 1))
        leftViewMode = .always
        translatesAutoresizingMaskIntoConstraints = false
        widthConstraint.priority = .defaultHigh
        NSLayoutConstraint.activate([widthConstraint, heightAnchor.constraint(equalToConstant: PersonalBrowserMetrics.addressHeight)])
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The bar lays its title view out by constraints: its width is set
    /// from the bar's (`PersonalBrowserLayout.addressWidth`).
    private lazy var widthConstraint = widthAnchor.constraint(equalToConstant: 0)

    var width: CGFloat {
        get { widthConstraint.constant }
        set { widthConstraint.constant = newValue }
    }

    func editing(_ editing: Bool) {
        textAlignment = editing ? .natural : .center
    }
}
#endif
