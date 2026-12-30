#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import HappyPicker
import UIKit

/// The share sheet over another app: a chat is picked, the message shown
/// and sent, and the sheet goes. What was shared is read meanwhile. It
/// signs in to nothing: it sends with the access the app left it, and
/// asks for the app to be opened when that is over.
public final class ShareViewController: UIViewController, UINavigationControllerDelegate {
    private let parcels: [ShareParcel]
    private let target: ShareTarget?
    private let services: ShareServices
    private let finish: @MainActor (_ sent: Bool) -> Void
    private let navigation = UINavigationController()
    private let staging: ComposerAttachmentStaging
    private let own: [URL]
    private let message = ShareMessage()
    private var reading: Task<Void, Never>?
    private var opening: Task<Void, Never>?
    private var refreshing: Task<Void, Never>?
    private weak var picker: ChatPickerViewController?
    private weak var compose: ShareComposeViewController?
    /// The server picked in the sheet, over the one open in the app.
    private var chosen: String?
    private var connection: ShareConnection?
    private var tookTarget = false
    private var ended = false
    private var cliSender: (sender: LegacyShare.Sender, key: SendKey)?
    private var sender: (sender: ShareSender, key: SendKey)?

    /// What makes a message the same one when it is sent again.
    private struct SendKey: Equatable {
        var server: String
        var destination: ChatPicker.Destination
        var files: [URL]
        var text: String
    }

    /// `target`: the chat chosen in the system's own sheet. `temporary`: a
    /// folder of the sheet's own, gone with it. `own`: where nothing may be
    /// sent from.
    public init(parcels: [ShareParcel], target: ShareTarget?, services: ShareServices, temporary: URL, own: [URL], finish: @escaping @MainActor (_ sent: Bool) -> Void) {
        self.parcels = parcels
        self.target = target
        self.services = services
        self.own = own
        self.finish = finish
        staging = ComposerAttachmentStaging(filesDirectory: temporary)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { reading?.cancel(); opening?.cancel(); refreshing?.cancel() }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        navigation.delegate = self
        addChild(navigation)
        view.addSubview(navigation.view)
        navigation.didMove(toParent: self)
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        bar.titleTextAttributes = [.font: Fonts.ui(.semiBold, size: 17), .foregroundColor: UIColor(Palette.headerTint)]
        navigation.navigationBar.standardAppearance = bar
        navigation.navigationBar.scrollEdgeAppearance = bar
        navigation.navigationBar.tintColor = UIColor(Palette.headerTint)
        read()
        begin()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        navigation.view.frame = view.bounds
    }

    /// Back in front, from Happy perhaps: a page that asked for it looks again.
    public func returned() {
        if navigation.viewControllers.first is ShareNoticeViewController, !(message.loaded && message.draft.isEmpty) { begin() }
    }

    private func read() {
        let loader = ShareLoader(staging: staging, own: own), parcels = parcels
        reading = Task { [weak self] in
            let draft = await loader.load(parcels)
            guard let self, !Task.isCancelled else { return }
            message.draft = draft
            message.loaded = true
            if draft.isEmpty { return notice(.nothing(draft.problems)) }
            message.onLoad?()
        }
    }

    private func end(sent: Bool) {
        guard !ended else { return }
        ended = true
        reading?.cancel(); opening?.cancel(); refreshing?.cancel()
        compose?.cancel()
        connection?.close()
        finish(sent)
    }

    // MARK: The way there

    /// Reads what the app left, and shows what can be done with it now.
    private func begin() {
        opening?.cancel()
        refreshing?.cancel()
        opening = Task { [weak self] in
            guard let services = self?.services else { return }
            let snapshot = await Task.detached(priority: .userInitiated) { services.snapshot() }.value
            await self?.look(like: snapshot)
            guard let self, !Task.isCancelled, !(message.loaded && message.draft.isEmpty) else { return }
            let wanted = chosen ?? (tookTarget ? nil : target?.server)
            guard let snapshot, let server = snapshot.servers.first(where: { $0.id == wanted }) ?? snapshot.shown else { return notice(.signIn) }
            guard server.takesShares else { return notice(server.needsSignIn == true ? .signIn : .unavailable, server: server, in: snapshot) }
            let access = try? await services.source.access(for: server.id)
            guard !Task.isCancelled else { return }
            guard let access else { return notice(.openHappy, server: server, in: snapshot) }
            pick(on: server, in: snapshot, access: access)
        }
    }

    /// The app's language and look.
    private func look(like snapshot: ShareSnapshot?) async {
        let code = AppLanguage.resolve(preferred: snapshot?.language, deviceLanguages: Locale.preferredLanguages)
        AppLocalization.use(await TranslationCatalog.load(code))
        let theme = snapshot?.theme.flatMap(ThemeSettings.theme)
        ActiveTheme.current = theme
        traitOverrides[ThemeTrait.self] = theme
        overrideUserInterfaceStyle = switch theme?.base {
        case .dark?: .dark
        case .light?: .light
        case nil:
            switch snapshot?.preference.flatMap(ThemePreference.init(rawValue:)) {
            case .dark?: .dark
            case .light?: .light
            default: .unspecified
            }
        }
    }

    private func notice(_ notice: ShareNoticeViewController.Notice, server: ShareSnapshot.Server? = nil, in snapshot: ShareSnapshot? = nil) {
        refreshing?.cancel()
        let page = ShareNoticeViewController(notice, close: { [weak self] in self?.end(sent: false) }, again: { [weak self] in self?.begin() })
        if let server, let snapshot { offerServers(of: snapshot, on: page, shown: server) }
        navigation.setViewControllers([page], animated: false)
    }

    /// The server under the title; the title is its menu where there are more.
    private func offerServers(of snapshot: ShareSnapshot, on page: UIViewController, shown: ShareSnapshot.Server) {
        guard snapshot.servers.count > 1 else { return }
        page.navigationItem.title = page.navigationItem.title ?? AppLocalization.text.native_share_sendTo
        page.navigationItem.subtitle = shown.name
        page.navigationItem.titleMenuProvider = { [weak self] _ in
            UIMenu(options: .singleSelection, children: snapshot.servers.map { server in
                UIAction(title: server.name, subtitle: server.needsSignIn == true ? AppLocalization.text.native_share_signIn : nil, state: server.id == shown.id ? .on : .off) { _ in
                    guard let self, server.id != shown.id else { return }
                    self.chosen = server.id
                    self.begin()
                }
            })
        }
    }

    private func pick(on server: ShareSnapshot.Server, in snapshot: ShareSnapshot, access: ShareAccess) {
        connection?.close()
        let connection = server.isCLI ? nil : ShareConnection(access, makeTransport: services.makeTransport)
        self.connection = connection
        let page = ChatPickerViewController(title: AppLocalization.text.native_share_sendTo, images: connection.map { Images(client: $0.client, offline: services.pictures(server.id), cloud: HappyCloud.isCloud(access.origin)) },
                                            close: { [weak self] in self?.end(sent: false) }) { [weak self] chat in self?.write(to: chat, on: server) }
        offerServers(of: snapshot, on: page, shown: server)
        if server.isCLI || !server.picker.isEmpty { page.show(server.picker) }
        picker = page
        navigation.setViewControllers([page], animated: false)
        if !tookTarget, let target, target.server == server.id, let chat = (server.picker.pinned + server.picker.recent + server.picker.others).first(where: { $0.id == target.destination }) {
            tookTarget = true
            write(to: chat, on: server, animated: false)
        }
        // The list stands at once; what is new in it comes when the server answers.
        guard let connection else { return }
        refreshing = Task { [weak self, weak page] in
            let next = await connection.chats(of: server)
            guard !Task.isCancelled else { return }
            guard let next else {
                if server.picker.isEmpty, self?.navigation.topViewController === page {
                    self?.notice(server.paired ? .unavailable : .openHappy, server: server, in: snapshot)
                }
                return
            }
            page?.show(next)
        }
    }

    // MARK: The message

    private func write(to chat: ChatPicker.Chat, on server: ShareSnapshot.Server, animated: Bool = true) {
        if server.isCLI, case .agent(let id) = chat.destination {
            let relay = LegacyShare(account: server.id, source: services.source)
            opening = Task { [weak self] in
                do {
                    let rules = try await relay.rules(for: id)
                    guard !Task.isCancelled else { return }
                    self?.compose(chat, on: server, rules: rules, animated: animated)
                } catch {
                    guard !Task.isCancelled, let self else { return }
                    picker?.chooseAgain()
                    let alert = UIAlertController(title: nil, message: error as? ShareError == .openHappy ? AppLocalization.text.native_share_openHappyBody : AppLocalization.text.native_share_refused, preferredStyle: .alert)
                    alert.addAction(.init(title: AppLocalization.text.common_ok, style: .default))
                    navigation.present(alert, animated: true)
                }
            }
        } else { compose(chat, on: server, rules: nil, animated: animated) }
    }

    private func compose(_ chat: ChatPicker.Chat, on server: ShareSnapshot.Server, rules: LegacyShare.Rules?, animated: Bool) {
        let page = ShareComposeViewController(title: chat.kind == .channel ? "# " + chat.title : chat.title, message: message, rules: rules, remove: { [staging] in staging.remove($0.fileURL) },
                                              send: { [weak self] progress in try await self?.send(to: chat, on: server.id, rules: rules, progress: progress) },
                                              done: { [weak self] in self?.end(sent: true) })
        compose = page
        navigation.pushViewController(page, animated: animated)
    }

    private func send(to chat: ChatPicker.Chat, on server: String, rules: LegacyShare.Rules?, progress: @escaping @Sendable (Double) -> Void) async throws {
        let destination = chat.destination
        var draft = message.draft
        if let rules {
            let accepted = rules.plan(draft).accepted
            draft = ShareDraft()
            draft.text = message.draft.text
            for file in accepted { draft.add(file) }
        }
        let key = SendKey(server: server, destination: destination, files: draft.attachments.map(\.fileURL), text: draft.text)
        if rules != nil, case .agent(let id) = destination {
            if cliSender?.key != key { cliSender = (.init(.init(account: server, source: services.source)), key) }
            try await cliSender?.sender.send(draft, to: id, progress: progress)
            return
        }
        // The same message goes on where it stopped; a changed one is another.
        if sender?.key != key {
            sender = (ShareSender(server: server, source: services.source, directory: staging.directory, makeTransport: services.makeTransport), key)
        }
        try await sender?.sender.send(draft.attachments, text: draft.text.trimmingCharacters(in: .whitespacesAndNewlines), to: destination, kind: chat.kind, progress: progress)
    }

    public func navigationController(_ navigationController: UINavigationController, didShow viewController: UIViewController, animated: Bool) {
        if viewController === picker { picker?.chooseAgain() }
    }
}
#endif
