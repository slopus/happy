#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import Intents
import UIKit

/// What the app leaves for its share extension, kept as it changes: the
/// snapshot of the open server's chats with their avatars, each server's
/// access token (`AgentConnections.shareAccess`), and the chats the system's
/// own share sheet offers. Made only in a build with the extension
/// (`HAPPY_SHARE`, Share/FullApp.yml); without one nothing is shared.
@MainActor
public final class ShareExtensionFeed {
    static private(set) var current: ShareExtensionFeed?

    private let context: AppContext
    private let file: ShareSnapshotFile
    private let writer: Writer
    private var snapshot = ShareSnapshot()
    private var read = false
    private var reading = false
    private var observation: AccountsObservation?
    private var following: (id: String, task: Task<Void, Never>)?
    private var watch: Watch?
    private var relay: Task<Void, Never>?

    /// Nil without the App Group. Before the accounts are restored: what is
    /// refreshed from then on is shared.
    @discardableResult
    public static func start(_ context: AppContext, group: ShareGroup) -> ShareExtensionFeed? {
        guard let file = group.snapshot else { return nil }
        context.account.agentConnections.shareAccess = group.access
        context.account.cliShareAccess = group.access
        let feed = ShareExtensionFeed(context, file: file)
        current = feed
        return feed
    }

    private init(_ context: AppContext, file: ShareSnapshotFile) {
        self.context = context
        self.file = file
        writer = Writer(file: file)
        observation = context.account.observeAccounts { [weak self] _ in
            // The accounts say so before they are all in place.
            Task { @MainActor in self?.update() }
        }
        // The look and the language as the app is left with them.
        NotificationCenter.default.addObserver(self, selector: #selector(left), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @objc private func left() { update() }

    /// The servers signed in to, the open one followed.
    private func update() {
        let account = context.account, connections = account.agentConnections
        guard connections.loaded else { return }
        if !read {
            guard !reading else { return }
            reading = true
            Task {
                let file = file
                if let kept = await Task.detached(priority: .utility, operation: { file.read() }).value, snapshot.servers.isEmpty { snapshot = kept }
                read = true
                update()
            }
            return
        }
        let kept = Dictionary(snapshot.servers.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var next = ShareSnapshot(current: connections.activeID)
        for connection in connections.usable {
            if connections.signedOut(connection.id) {
                next.servers.append(.signedOut(id: connection.id, name: connection.name))
                continue
            }
            let origin = connections.server(for: connection.id) ?? ""
            let userId = connections.userId(for: connection.id)
            // Another person's chats never show under this one's.
            let picker = kept[connection.id].flatMap { $0.userId == userId && $0.origin == origin ? $0.picker : nil } ?? ChatPicker()
            next.servers.append(.init(id: connection.id, name: connection.name, origin: origin, userId: userId, picker: picker))
        }
        let accounts = account.accounts.filter { !$0.isAgentConnection }
        relay?.cancel()
        if let access = account.cliShareAccess {
            access.keepCLI(Set(accounts.map { "cli:" + $0.id }))
            for cli in accounts {
                let id = "cli:" + cli.id
                if cli.isActive { next.current = id }
                let name = Strings.AccountKind.subtitle(Strings.AccountKind.cli, cli.resolvedName ?? cli.username ?? cli.serverURL.host)
                next.servers.append(.init(id: id, name: name, origin: "", userId: nil, picker: kept[id]?.picker ?? ChatPicker()))
            }
            relay = Task { [weak self] in
                for cli in accounts {
                    let id = "cli:" + cli.id
                    let chats = await account.shareCLI(cli, into: access, unnamed: AppLocalization.text.session_newChat)
                    guard !Task.isCancelled, let self, let index = snapshot.servers.firstIndex(where: { $0.id == id }) else { return }
                    if chats == nil { access.remove(id) }
                    snapshot.servers[index].picker = chats ?? ChatPicker()
                    ShareSuggestions.keep(chats: Set(chats?.recent.map(\.id) ?? []), on: id)
                    save()
                }
            }
        }
        ShareSuggestions.keep(servers: Set(next.servers.filter(\.takesShares).map(\.id)), current: next.current)
        snapshot = next
        save()
        follow(next.servers.first { $0.id == next.current && $0.takesShares && !$0.isCLI }?.id)
    }

    private func save() {
        snapshot.language = AppLocalization.language
        snapshot.preference = context.account.localSettings.themePreference.rawValue
        snapshot.theme = context.account.localSettings.customTheme.map(ThemeSettings.json)
        let snapshot = snapshot, writer = writer
        Task { await writer.write(snapshot) }
    }

    // MARK: The open server's chats

    private func follow(_ id: String?) {
        guard following?.id != id else { return }
        following?.task.cancel()
        following = nil
        watch = nil
        guard let id else { return }
        following = (id, Task { [weak self] in
            // Out of the way of a launch.
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let self, let session = Session.session(for: id, context: context) else { return }
            let (changes, change) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
            watch = session.watchHome { _ in change.yield() }
            let messages = Task { for await _ in await session.engine.messaging.states() { change.yield() } }
            defer { messages.cancel() }
            for await _ in changes {
                guard !Task.isCancelled else { return }
                await publish(session)
                // A busy team changes all the time: every few seconds is enough.
                try? await Task.sleep(for: .seconds(3))
            }
        })
    }

    private func publish(_ session: Session) async {
        let messaging = await session.engine.messaging.current
        guard messaging.loaded || snapshot.servers.contains(where: { $0.id == session.accountID && $0.paired }) else { return }
        let people = Array(await session.engine.teammates().values), home = session.home, references = session.snapshot.references
        let picker = await Task.detached(priority: .utility) {
            ChatPicker.make(home: home, messaging: messaging, teammates: people, agents: true) {
                HappyReferences.plain($0, instanceId: references.instanceId, server: references.server, view: references.view)
            }
        }.value
        guard !Task.isCancelled, following?.id == session.accountID, let index = snapshot.servers.firstIndex(where: { $0.id == session.accountID }) else { return }
        ShareSuggestions.keep(chats: Set((picker.pinned + picker.recent + picker.others).map(\.id)), on: session.accountID)
        if snapshot.servers[index].picker != picker {
            snapshot.servers[index].picker = picker
            save()
        }
        if let offline = session.offline { await writer.pictures(of: picker, from: offline, for: session.accountID, scale: UITraitCollection.current.displayScale) }
    }

    /// The person sent something to a chat: the system may offer it.
    func sent(to destination: ChatPicker.Destination, on server: String) {
        guard let entry = snapshot.servers.first(where: { $0.id == server && $0.takesShares }), let target = ShareTarget(server: server, destination: destination).identifier,
              let chat = (entry.picker.pinned + entry.picker.recent + entry.picker.others).first(where: { $0.id == destination }), !chat.isPlaceholder else { return }
        let pictures = file.pictures(of: server)
        Task.detached(priority: .utility) {
            let picture: Data? = if case .image(let path, let hash) = chat.mark { pictures.picture(path, thumbhash: hash) } else { nil }
            await ShareSuggestions.donate(chat, as: target, on: server, picture: picture)
        }
    }

    /// The files' one writer, in order and off the main thread.
    private actor Writer {
        private let file: ShareSnapshotFile
        private var written: ShareSnapshot?

        init(file: ShareSnapshotFile) { self.file = file }

        func write(_ snapshot: ShareSnapshot) {
            guard snapshot != written else { return }
            do { try file.write(snapshot); written = snapshot } catch { written = nil }
            file.keepPictures(of: Set(snapshot.servers.filter(\.takesShares).map(\.id)))
        }

        /// The first chats' avatars, those the app has, at the size of a
        /// row: an icon's as the row asks for it at `scale` (`loadIcon`).
        func pictures(of picker: ChatPicker, from offline: OfflineFile, for id: String, scale: CGFloat) {
            guard written?.servers.contains(where: { $0.id == id && $0.takesShares }) == true else { return }
            let iconPixels = Int((Metrics.mark * (scale > 0 ? scale : 3)).rounded(.up))
            // An icon with a dark tone is kept in both, for a share sheet in either appearance.
            let marks = (picker.pinned + picker.recent).prefix(60).flatMap { chat -> [(path: String, thumbhash: String?)] in
                switch chat.mark {
                case .image(let path, let hash): return [(path, hash)]
                case .icon(_, let face) where face.emoji != nil:
                    // Drawn as text there too: nothing to keep.
                    return []
                case .icon(let path, let face):
                    let sized = EntityIcon.sized(path, pixels: iconPixels)
                    return face.themed ? [(sized, nil), (EntityIcon.themed(sized, dark: true), nil)] : [(sized, nil)]
                default: return []
                }
            }
            let kept = file.pictures(of: id, writes: true)
            for mark in marks where kept.picture(mark.path, thumbhash: mark.thumbhash) == nil {
                autoreleasepool {
                    guard let data = offline.picture(mark.path, thumbhash: mark.thumbhash), let small = Images.decode(data, maxPixels: Int(Metrics.mark * 3))?.pngData() else { return }
                    kept.keepPicture(small, path: mark.path, thumbhash: mark.thumbhash)
                }
            }
            kept.keep(marks)
        }
    }
}

/// The chats offered among the people at the top of the system's share
/// sheet: those sent to on the server open now, by what the person donated
/// to this phone. They go with the sign-in, another server, and the chat.
enum ShareSuggestions {
    private static let key = "share.suggested"

    private static var donated: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : newValue.sorted(), forKey: key) }
    }

    @MainActor static func donate(_ chat: ChatPicker.Chat, as target: String, on server: String, picture: Data?) {
        let name = INSpeakableString(spokenPhrase: chat.title), image = picture.map(INImage.init(imageData:))
        let person = chat.kind == .directMessage
            ? [INPerson(personHandle: INPersonHandle(value: target, type: .unknown), nameComponents: nil, displayName: chat.title, image: image, contactIdentifier: nil, customIdentifier: target)] : nil
        let intent = INSendMessageIntent(recipients: person, outgoingMessageType: .outgoingMessageText, content: nil, speakableGroupName: person == nil ? name : nil,
                                         conversationIdentifier: target, serviceName: nil, sender: nil, attachments: nil)
        if person == nil, let image { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .outgoing
        interaction.identifier = target
        interaction.groupIdentifier = server
        donated.insert(target)
        interaction.donate()
    }

    /// Only the open server's stay.
    @MainActor static func keep(servers: Set<String>, current: String?) {
        remove { target in target.server != current || !servers.contains(target.server) }
    }

    /// Only chats still there stay on `server`: one left or archived goes.
    @MainActor static func keep(chats: Set<ChatPicker.Destination>, on server: String) {
        remove { target in target.server == server && !chats.contains(target.destination) }
    }

    @MainActor private static func remove(where goes: (ShareTarget) -> Bool) {
        let gone = donated.filter { ShareTarget(identifier: $0).map(goes) ?? true }
        guard !gone.isEmpty else { return }
        INInteraction.delete(with: Array(gone)) { _ in }
        donated.subtract(gone)
    }
}
#endif
