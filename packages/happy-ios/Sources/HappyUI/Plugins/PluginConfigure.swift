#if canImport(UIKit)
import AVKit
import HappyAnalytics
import HappyCore
import HappyIcons
import HappyLayout
import SafariServices
import UIKit

/// Setting a plugin up, as a sheet over its page, in three steps: how it
/// signs in (its methods, the recommended one first), connecting (the
/// provider's page, or a form for what is pasted, with the plugin's guide
/// a row away), then what agents may do (a switch per tool group). Done
/// closes it; every change is sent as it is made.
final class PluginConfigureViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .pluginConfigure }

    let session: Session
    let pluginId: String
    let installationId: String
    /// The method picked here; nil follows the installation's, else the first.
    private(set) var selected: String?
    private var watch: Watch?
    private lazy var art = PluginArt(session: session) { [weak self] in self?.reload() }
    /// What agents may use, once read; read again when it becomes active.
    private var groups: PluginGroupDefaults?
    private var groupsRead = false
    /// The rows whose act is running: a spinner in place of their value.
    private(set) var busy: Set<String> = []
    /// The provider's page while a sign-in runs there.
    private var browser: SFSafariViewController?
    private var signInAttempt: ConfigAttempt?

    init(session: Session, pluginId: String, installationId: String, method: String? = nil) {
        self.session = session
        self.pluginId = pluginId
        self.installationId = installationId
        selected = method
        let catalog = session.plugins.state.catalog
        super.init(title: Strings.Plugins.setUpTitle(catalog?.installations?.first { $0.id == installationId }?.title ?? catalog?.name(of: pluginId) ?? Strings.Plugins.title))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin-configure"
        let done = UIBarButtonItem(title: Strings.Plugins.done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        done.style = .done
        done.accessibilityIdentifier = "plugin-configure-done"
        navigationItem.rightBarButtonItem = done
        watch = session.plugins.watch { [weak self] in self?.changed() }
        changed()
    }

    private var installation: PluginInstallation? {
        session.plugins.state.catalog?.installations?.first { $0.id == installationId }
    }

    private func changed() {
        // Signed in on the provider's page: the server says so, and the page goes.
        if let browser, installation?.status == .active {
            signInAttempt?.succeeded()
            signInAttempt = nil
            self.browser = nil
            browser.dismiss(animated: true)
        }
        if installation?.status == .active, !groupsRead { readGroups() }
        reload()
    }

    private func readGroups() {
        groupsRead = true
        let (client, id) = (session.client, installationId)
        Task { @MainActor [weak self] in
            let read = try? await client.pluginGroupDefaults(id)
            guard let self else { return }
            if let read { groups = read } else { groupsRead = false }
            reload()
        }
    }

    /// The method shown as chosen.
    private func chosen(_ plugin: Plugin) -> PluginAuthMethod? {
        let methods = plugin.orderedMethods
        let id = selected ?? (installation?.isSignedIn == true ? installation?.authMethod : nil)
        return plugin.authMethods.first { $0.id == id } ?? methods.first
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Plugins
        guard let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId) else {
            return [[SettingsRow(id: "configure-loading", title: Text.loading, accessory: .none, dimmed: true)]]
        }
        var head = SettingsRow(id: "configure-head", title: plugin.name, accessory: .none)
        head.subtitle = Text.setUpSubtitle(mine: installation?.isPrivate == true)
        head.subtitleLines = 0
        head.icon = ("plugin", .blue)
        if let image = art.image(plugin.image, points: SettingsLayout.Metrics.tile, scale: traitCollection.displayScale) {
            head.image = image
            head.squareImage = true
        }
        var cards: [[SettingsRow]] = [[head]]
        let methods = plugin.orderedMethods
        let manage = installation.map(catalog.mayChange) ?? catalog.canManage && installation?.available != false
        if let method = chosen(plugin) {
            var choose = methods.map { option in
                let store = plugin.methodStore(option)
                var row = SettingsRow(id: "method-\(option.id)", title: option.label, accessory: .none,
                                      action: manage ? { [weak self] in self?.selected = option.id } : nil)
                row.subtitle = store.summary.isEmpty ? nil : store.summary
                row.subtitleLines = 0
                row.valueView = option.id == (method.after ?? method.id) ? Self.check() : store.recommended ? Self.recommended() : nil
                row.spoken = [option.label, store.recommended ? Text.recommended : nil, store.summary, option.id == (method.after ?? method.id) ? Text.connected : nil]
                    .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
                return row
            }
            if methods.count > 1 {
                choose[0].header = Text.step(cards.count, Text.howItSignsIn)
                cards.append(choose)
            }
            var connect = connectCard(plugin, method: method, manage: manage)
            connect[0].header = Text.step(cards.count, method.isFields && !method.picksEndpoint ? Text.pasteStep : Text.connectStep)
            cards.append(connect)
        }
        if var allowed = groupsCard(plugin, manage: manage) {
            allowed[0].header = Text.step(cards.count, Text.whatAgentsMayDo)
            cards.append(allowed)
        }
        return cards
    }

    private func connectCard(_ plugin: Plugin, method: PluginAuthMethod, manage: Bool) -> [SettingsRow] {
        typealias Text = Strings.Plugins
        var card: [SettingsRow] = []
        let signedIn = installation?.isSignedIn == true && installation?.authMethod == method.id
        if signedIn {
            var row = SettingsRow(id: "connected-\(method.id)", title: Text.connected, icon: ("checkmark", .green), accessory: .none)
            row.subtitle = method.label
            card.append(row)
            if manage, method.picksEndpoint {
                // Another endpoint, without signing out first.
                card.append(SettingsRow(id: "change-\(method.id)", title: Text.change, icon: ("create-outline", .action), action: { [weak self] in self?.connect(method) }))
            }
            if manage {
                card.append(acting(SettingsRow(id: "sign-out", title: Text.signOut, icon: ("log-out-outline", .action), accessory: .none,
                                               action: { [weak self] in self?.signOut() })))
            }
        } else {
            switch method {
            case .oauth:
                var row = acting(SettingsRow(id: "connect-\(method.id)", title: Text.connectWith(method.label), icon: ("globe-outline", .action), accessory: .none,
                                             action: manage ? { [weak self] in self?.connect(method) } : nil))
                row.dimmed = !manage
                card.append(row)
                var copy = acting(SettingsRow(id: "copy-link-\(method.id)", title: Text.copySignInLink, icon: ("link-outline", .action), accessory: .none,
                                              action: manage ? { [weak self] in self?.copySignInLink(method) } : nil))
                copy.dimmed = !manage
                card.append(copy)
                // A sign-in that continues a form: the way back to it.
                if let form = plugin.authMethods.first(where: { $0.id == method.after }) {
                    var back = SettingsRow(id: "fields-\(form.id)", title: Text.enterFields(form.label), icon: ("key-outline", .action),
                                           action: manage ? { [weak self] in self?.connect(form) } : nil)
                    back.dimmed = !manage
                    card.append(back)
                }
                card[card.count - 1].footer = [Text.connectHint, Text.copySignInLinkHint].joined(separator: "\n\n")
            case .fields:
                var row = SettingsRow(id: "fields-\(method.id)", title: method.picksEndpoint ? Text.Endpoints.choose : Text.enterFields(method.label),
                                      icon: (method.picksEndpoint ? "link-outline" : "key-outline", .action),
                                      action: manage ? { [weak self] in self?.connect(method) } : nil)
                row.dimmed = !manage
                row.footer = Text.setupHint
                card.append(row)
            }
        }
        if let guide = plugin.methodStore(method).setupGuide {
            var row = SettingsRow(id: "guide-\(method.id)", title: Text.howToGet, icon: ("help-circle-outline", .action),
                                  action: { [weak self] in self?.openGuide(guide, method: method) })
            row.footer = card.last?.footer
            card[card.count - 1].footer = nil
            card.append(row)
        }
        return card
    }

    /// A switch per tool group, live once the installation is.
    private func groupsCard(_ plugin: Plugin, manage: Bool) -> [SettingsRow]? {
        typealias Text = Strings.Plugins
        guard let store = plugin.store, !store.toolGroups.isEmpty else { return nil }
        let active = installation?.status == .active
        let live = active && groups != nil && manage
        var card = store.toolGroups.map { group in
            var row = SettingsRow(id: "group-\(group.id)", title: group.title, accessory: .toggle)
            row.icon = (Self.glyphName(group.icon), .custom(Palette.storePillInk))
            row.subtitle = group.description.isEmpty ? nil : group.description
            row.subtitleLines = 0
            row.isOn = groups?.isOn(group.id) ?? true
            row.dimmed = !live
            if live { row.toggled = { [weak self] on in self?.setGroup(group.id, on: on) } }
            return row
        }
        let on = store.toolGroups.filter { groups?.isOn($0.id) ?? true }.count
        card[card.count - 1].footer = active ? Text.groupsOn(on, of: store.toolGroups.count) : Text.groupsNeedSetup
        return card
    }

    /// A group's glyph name when this app draws it, else the plugin's.
    private static func glyphName(_ name: String?) -> String {
        guard let name, IconCatalog.glyph(for: .ionicons(name)) != nil else { return "plugin" }
        return name
    }

    private static func check() -> UIView {
        let view = UIImageView(image: Glyphs.image("checkmark", size: 18))
        view.tintColor = UIColor(Palette.storePillInk)
        view.accessibilityLabel = Strings.Plugins.connected
        return view
    }

    private static func recommended() -> UIView {
        let label = UILabel.store(Fonts.ui(.semiBold, size: 13), Palette.storeSuccess)
        label.text = Strings.Plugins.recommended
        return label
    }

    /// A row whose act is running shows a spinner and does nothing more.
    private func acting(_ row: SettingsRow) -> SettingsRow {
        guard busy.contains(row.id) else { return row }
        var row = row
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        row.valueView = spinner
        row.action = nil
        return row
    }

    // MARK: Acts

    /// Picks a way in, as a tap on its row does.
    func choose(_ method: String) {
        selected = method
        reload()
    }

    /// Opens the chosen method's guide, if it has one.
    func openChosenGuide() {
        guard let plugin = session.plugins.state.catalog?.plugin(pluginId), let method = chosen(plugin),
              let guide = plugin.methodStore(method).setupGuide else { return }
        openGuide(guide, method: method)
    }

    /// Goes on with `method`: the provider's page, or the form to paste into.
    func connect(_ method: PluginAuthMethod) {
        selected = method.id
        reload()
        let id = installationId
        switch method {
        case .fields(_, let label, let fields):
            let endpoints = method.picksEndpoint
                ? PluginEndpointsModel(client: session.client, store: session.store, own: installation?.isPrivate == true) : nil
            // Set up this way already: its form starts from what it has.
            var current: FieldsFormViewController.Current?
            if installation?.authMethod == method.id {
                let client = session.client
                current = { try await client.currentPluginSetup(id) }
            }
            let form = FieldsFormViewController(title: method.picksEndpoint ? session.plugins.state.catalog?.name(of: pluginId) ?? label : label, fields: fields.map { .init($0, endpoints: endpoints) }, current: current, footer: Strings.Plugins.setupHint,
                                               action: Strings.Plugins.connect, failure: Strings.Plugins.setupFailed, words: Strings.Plugins.words) { [weak self] values in
                guard let self else { throw CancellationError() }
                try await SettingsAnalytics.change(.pluginConfigure, on: .pluginConfigure) {
                    do {
                        _ = try await session.plugins.write { try await $0.configurePluginInstallation(id, method: method.id, values: values) }
                    } catch let next as PluginSignInRequired {
                        // Saved: the form closes onto the sign-in that goes on from it.
                        self.selected = next.method
                        self.reload()
                    }
                }
            }
            navigationController?.pushViewController(form, animated: true)
        case .oauth:
            let row = "connect-\(method.id)"
            guard !busy.contains(row) else { return }
            busy.insert(row)
            reload()
            Task { @MainActor [weak self] in
                guard let self else { return }
                let attempt = Analytics.shared.configStarted(.pluginConfigure, on: .pluginConfigure)
                do {
                    let url = try await session.plugins.write { try await $0.connectPluginInstallation(id, method: method.id) }
                    busy.remove(row)
                    reload()
                    guard view.window != nil else { return attempt.cancelled() }
                    signInAttempt = attempt
                    openSignIn(url)
                } catch {
                    attempt.ended(error)
                    busy.remove(row)
                    reload()
                    Alerts.show(Strings.Plugins.connectFailed, Strings.Plugins.words(error), on: self)
                }
            }
        }
    }

    /// Starts a sign-in and copies its address, to finish in a browser of
    /// the person's choosing; `plugins.changed` says when it is done.
    func copySignInLink(_ method: PluginAuthMethod) {
        let (row, id) = ("copy-link-\(method.id)", installationId)
        guard !busy.contains(row) else { return }
        busy.insert(row)
        reload()
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let url = try await session.plugins.write { try await $0.connectPluginInstallation(id, method: method.id) }
                CopyLinkItem.copy(url.absoluteString, said: true)
            } catch {
                Alerts.show(Strings.Plugins.connectFailed, Strings.Plugins.words(error), on: self)
            }
            busy.remove(row)
            reload()
        }
    }

    /// The provider's page in the app's own browser. The server finishes
    /// the sign-in; `plugins.changed` says so and the page goes. Closed by
    /// hand, the list is read again.
    private func openSignIn(_ url: URL) {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = self
        browser = page
        present(page, animated: true)
    }

    private func signOut() {
        let (row, id) = ("sign-out", installationId)
        guard !busy.contains(row) else { return }
        busy.insert(row)
        reload()
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await SettingsAnalytics.change(.pluginConfigure, on: .pluginConfigure) {
                    try await session.plugins.write { try await $0.disconnectPluginInstallation(id) }
                }
            }
            catch { Alerts.show(Strings.Plugins.signOutFailed, Strings.Plugins.words(error), on: self) }
            busy.remove(row)
            reload()
        }
    }

    /// Turns one group on or off: shown at once, sent as the whole set the
    /// switches now say, put back if refused.
    func setGroup(_ group: String, on: Bool) {
        guard let plugin = session.plugins.state.catalog?.plugin(pluginId), let store = plugin.store, let before = groups else { return }
        Analytics.shared.controlUsed(on ? .pluginEnable : .pluginDisable, on: .pluginConfigure, isOn: on)
        var after = before
        after.groups[group] = on ? .on : .off
        groups = after
        reload()
        let ids = store.toolGroups.map(\.id).filter { after.isOn($0) }
        let (client, id) = (session.client, installationId)
        Task { @MainActor [weak self] in
            do {
                try await SettingsAnalytics.change(on ? .pluginEnable : .pluginDisable, on: .pluginConfigure) {
                    try await client.setPluginGroups(id, groups: ids)
                }
            } catch {
                guard let self else { return }
                groups = before
                reload()
                Alerts.show(Strings.Plugins.groupsFailed, Strings.Plugins.words(error), on: self)
            }
        }
    }

    private func openGuide(_ guide: PluginGuide, method: PluginAuthMethod) {
        navigationController?.pushViewController(PluginGuideViewController(session: session, guide: guide, title: method.label), animated: true)
    }
}

extension PluginConfigureViewController: @MainActor SFSafariViewControllerDelegate {
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        signInAttempt?.cancelled()
        signInAttempt = nil
        browser = nil
        session.plugins.load()
    }
}

private extension PluginAuthMethod {
    var isFields: Bool { if case .fields = self { true } else { false } }

    /// Its form picks an endpoint: nothing to paste.
    var picksEndpoint: Bool {
        if case .fields(_, _, let fields) = self { fields.contains { $0.kind == .endpoint } } else { false }
    }
}

/// A plugin's own guide to one way in, pushed from its setup sheet: the
/// link to where the person makes what it asks for, then its text, its
/// pictures, and its videos (a still with a play button, played in place).
final class PluginGuideViewController: UIViewController {
    private let session: Session
    private let guide: PluginGuide
    private lazy var art = PluginArt(session: session) { [weak self] in self?.render() }
    private let scroll = UIScrollView()
    private let link = UIButton(type: .system)
    private var blocks: [(block: PluginGuide.Block, view: UIView)] = []

    init(session: Session, guide: PluginGuide, title: String) {
        self.session = session
        self.guide = guide
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin-guide"
        view.backgroundColor = UIColor(Palette.storeGround)
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        if let target = guide.link {
            var configuration = UIButton.Configuration.tinted()
            configuration.title = target.label
            configuration.image = Glyphs.image("globe-outline", size: 16)
            configuration.imagePadding = 6
            configuration.cornerStyle = .capsule
            link.configuration = configuration
            link.tintColor = UIColor(Palette.storePillInk)
            link.accessibilityIdentifier = "plugin-guide-link"
            link.addAction(UIAction { [weak self] _ in
                guard let self, let url = URL(string: target.url), url.scheme?.lowercased() == "https" else { return }
                present(SFSafariViewController(url: url), animated: true)
            }, for: .touchUpInside)
            scroll.addSubview(link)
        }
        for block in guide.blocks {
            let view: UIView
            switch block {
            case .text(let markdown):
                let label = UILabel.store(StoreFonts.body, Palette.text, lines: 0)
                label.attributedText = PluginMarkdown.attributed(markdown)
                view = label
            case .asset(let asset, let alt):
                let picture = UIImageView()
                picture.contentMode = .scaleAspectFill
                picture.clipsToBounds = true
                picture.layer.cornerRadius = PluginGuideLayout.Metrics.pictureRadius
                picture.layer.cornerCurve = .continuous
                picture.backgroundColor = UIColor(Palette.storeIconEmpty)
                picture.isAccessibilityElement = true
                picture.accessibilityLabel = alt
                if asset.kind == .video {
                    picture.isUserInteractionEnabled = true
                    picture.accessibilityTraits = [.image, .button]
                    // Its play button: one picture, centred on the still.
                    let play = UIImageView(image: Self.playButton)
                    play.contentMode = .center
                    play.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                    picture.addSubview(play)
                    picture.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(playTapped(_:))))
                } else {
                    picture.accessibilityTraits = .image
                }
                view = picture
            }
            scroll.addSubview(view)
            blocks.append((block, view))
        }
        render()
    }

    private func render() {
        guard isViewLoaded else { return }
        let width = max(0, view.bounds.width - PluginGuideLayout.Metrics.margin * 2)
        for (block, view) in blocks {
            guard case .asset(let asset, _) = block, let picture = view as? UIImageView else { continue }
            ImageFade.show(art.image(asset.still, points: max(width, 320), scale: traitCollection.displayScale), in: picture, fade: picture.image != nil)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        var items: [PluginGuideLayout.Item] = []
        if guide.link != nil { items.append(.button(link.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)))) }
        for (block, view) in blocks {
            switch block {
            case .text: items.append(.text(.label(view as! UILabel)))
            case .asset(let asset, _): items.append(.picture(aspect: asset.aspect))
            }
        }
        let layout = PluginGuideLayout(width: width, items: items)
        var frames = layout.frames[...]
        if guide.link != nil, let first = frames.popFirst() { link.frame = first }
        for ((_, view), frame) in zip(blocks, frames) {
            view.frame = frame
            view.subviews.first?.frame = view.bounds
        }
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
        render()
    }

    /// A white play glyph on a dark disc.
    private static let playButton: UIImage = {
        let side: CGFloat = 60
        let glyph = Glyphs.image("play", size: 28).withTintColor(.white, renderingMode: .alwaysOriginal)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor(white: 0, alpha: 0.45).setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: side, height: side)).fill()
            glyph.draw(at: CGPoint(x: (side - glyph.size.width) / 2 + 2, y: (side - glyph.size.height) / 2))
        }
    }()

    /// Reads the video's bytes, then plays them full screen.
    @objc private func playTapped(_ gesture: UITapGestureRecognizer) {
        guard let view = gesture.view, let entry = blocks.first(where: { $0.view === view }), case .asset(let asset, _) = entry.block else { return }
        Task { @MainActor [weak self] in
            guard let self, let data = await art.bytes(asset) else { return }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("plugin-guide-\(asset.digest).\(asset.mime.contains("quicktime") ? "mov" : "mp4")")
            try? data.write(to: file, options: .atomic)
            let player = AVPlayerViewController()
            player.player = AVPlayer(url: file)
            present(player, animated: true) { player.player?.play() }
        }
    }
}
#endif
