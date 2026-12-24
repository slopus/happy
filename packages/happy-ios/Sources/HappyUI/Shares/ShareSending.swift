#if canImport(UIKit)
import HappyCore
import UIKit

/// Share's one sheet, the same on every platform: "Share <name>", Copy
/// link and Share… (the system's sheet) at the top, then the chat picker
/// (people, channels, DMs, tasks, subtasks, bots and automata, the recent
/// first). Choosing a chat appends a link or attaches a forward above
/// its composer. Nothing is sent until the person sends it there.
@MainActor
enum ShareSending {
    enum Choice {
        case append(ChatPrefill)
        case forward(MessageForward)
    }

    static func share(title: String, link: String, session: Session, from host: UIViewController) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        present(.append(.sharedLink(title: title, link: link)), link: link, session: session, from: host,
                title: trimmed.isEmpty ? Strings.Shares.title : Strings.Shares.shareNamed(trimmed))
    }

    static func forward(_ message: MessageForward, link: String?, session: Session, from host: UIViewController) {
        present(.forward(message), link: link, session: session, from: host, title: Strings.Messaging.forwardMessage)
    }

    private static func present(_ choice: Choice, link: String?, session: Session, from host: UIViewController, title: String) {
        guard let link else {
            start(choice, session: session, from: host, title: title)
            return
        }
        let copy = ChatPickerViewController.Action(title: Strings.Shares.copyLink, image: Glyphs.image("link-outline", size: 22), identifier: "share-copy-link") { button in
            CopyLinkItem.copy(link)
            // Said where it was tapped; the link itself is never shown.
            button.configuration?.title = Strings.InstanceLinks.copied
            Task { @MainActor [weak button] in
                try? await Task.sleep(for: .seconds(2))
                button?.configuration?.title = Strings.Shares.copyLink
            }
        }
        weak var sheet: UIViewController?
        let system = ChatPickerViewController.Action(title: Strings.Shares.share, image: Glyphs.image("share-outline", size: 22), identifier: "share-system") { button in
            guard let sheet else { return }
            ShareActions.shareLink(link, from: sheet, view: button)
        }
        sheet = start(choice, session: session, from: host, title: title, actions: [copy, system])
    }

    /// The server's people, as the DM picker reads them, with the pictures
    /// the account knows; nil where they can't be read.
    static func members(_ session: Session) async -> [TeamUser]? {
        guard let members = try? await session.client.members() else { return nil }
        let known = await session.engine.teammates()
        return members.compactMap { member in
            guard let id = member.userId, let name = member.name ?? known[id]?.name else { return nil }
            var user = known[id] ?? TeamUser(id: id, name: name)
            user.name = name
            return user
        }
    }

    @discardableResult
    static func start(_ choice: Choice, session: Session, from host: UIViewController, title: String = Strings.Shares.sendTo,
                      actions: [ChatPickerViewController.Action] = []) -> UIViewController {
        let top = host.presentedViewController ?? host
        weak var picker: ChatPickerViewController?
        let chosen = ChatPickerViewController(title: title, images: session.images, close: { [weak top] in top?.dismiss(animated: true) }) { [weak top] chat in
            guard let top else { return }
            choose(chat, choice: choice, session: session, host: top) { picker?.chooseAgain() }
        }
        chosen.actions = actions
        chosen.view.accessibilityIdentifier = "share-modal"
        picker = chosen
        let navigation = ShareNavigation(rootViewController: chosen)
        HeaderBar.apply(to: navigation.navigationBar)
        top.present(navigation, animated: true)
        navigation.following = Task { [weak chosen] in
            async let read = members(session)
            var teammates = Array(await session.engine.teammates().values)
            let messaging = session.engine.messaging
            // Tasks, bots and automata at once; channels and people as
            // messaging reads them, on a server that has it.
            @MainActor func show(_ state: MessagingLibrary.State) async {
                let (home, references, people) = (session.home, session.snapshot.references, teammates)
                let next = await Task.detached(priority: .userInitiated) {
                    ChatPicker.make(home: home, messaging: state, teammates: people, agents: true, subtasks: true) {
                        HappyReferences.plain($0, instanceId: references.instanceId, server: references.server, view: references.view)
                    }
                }.value
                guard !Task.isCancelled else { return }
                chosen?.show(next)
            }
            await show(messaging.current)
            if let read = await read {
                teammates = read
                await show(messaging.current)
            }
            for await state in await messaging.states() { await show(state) }
        }
        return chosen
    }

    /// `chat` chosen: opened with `choice`; `failed` lets the picker choose again.
    static func choose(_ chat: ChatPicker.Chat, choice: Choice, session: Session, host: UIViewController, failed: @escaping @MainActor () -> Void) {
        switch chat.destination {
        case .channel(let id):
            open(channel: id, title: chat.kind == .channel ? "# " + chat.title : chat.title, choice: choice, session: session, host: host)
        case .person(let id):
            Task {
                do {
                    let joined = try await session.engine.messaging.openDM(userIds: [id])
                    open(channel: joined.id, title: chat.title, choice: choice, session: session, host: host)
                } catch {
                    failed()
                    Alerts.show(Strings.Messaging.failed, Store.describe(error), on: host.presentedViewController ?? host)
                }
            }
        case .agent(let id):
            open(agent: id, title: chat.isPlaceholder ? "" : chat.title, choice: choice, session: session, host: host)
        }
    }

    /// The stack the chat opens on: the one under every sheet over `host`.
    private static func stack(under host: UIViewController) -> UINavigationController? {
        var base = host
        while let below = base.presentingViewController { base = below }
        if let navigation = base as? UINavigationController { return navigation }
        return base.navigationController ?? base.children.lazy.compactMap { $0 as? UINavigationController }.first ?? host.navigationController
    }

    /// Every sheet over the stack closes, then `then` runs on it.
    private static func land(from host: UIViewController, _ then: @escaping @MainActor (UINavigationController) -> Void) {
        guard let navigation = stack(under: host) else { return }
        guard let over = navigation.presentedViewController ?? navigation.parent?.presentedViewController else { return then(navigation) }
        over.presentingViewController?.dismiss(animated: true) { then(navigation) }
    }

    private static func open(agent id: String, title: String, choice: Choice, session: Session, host: UIViewController) {
        land(from: host) { navigation in
            // Open already, here or under this screen: added to as it stands.
            if let open = navigation.viewControllers.last(where: { ($0 as? ChatViewController)?.shownAgentId == id }) as? ChatViewController {
                if navigation.topViewController !== open { navigation.popToViewController(open, animated: true) }
                switch choice {
                case .append(let prefill): return open.append(prefill)
                case .forward(let message): return open.attach(message)
                }
            }
            Task {
                let prefill: ChatPrefill?
                switch choice {
                case .append(let link): prefill = link
                case .forward(let message):
                    await session.drafts.attach(message, toAgent: id)
                    prefill = nil
                }
                let row = session.home.allRows.first { $0.agentId == id }
                let next = ChatViewController(session: session, agentId: id, title: title, spaceId: row?.spaceId, intro: nil, prefill: prefill)
                next.startsWriting = true
                navigation.pushViewController(next, animated: true)
            }
        }
    }

    private static func open(channel id: String, title: String, choice: Choice, session: Session, host: UIViewController) {
        land(from: host) { navigation in
            if let open = navigation.viewControllers.last(where: { ($0 as? ChannelViewController)?.channelId == id }) as? ChannelViewController {
                if navigation.topViewController !== open { navigation.popToViewController(open, animated: true) }
                switch choice {
                case .append(let prefill): return open.append(prefill)
                case .forward(let message): return open.attach(message)
                }
            }
            Task {
                let now = (Date().timeIntervalSince1970 * 1000).rounded()
                switch choice {
                case .append(let link): await session.drafts.append(link, toChannel: id, at: now)
                case .forward(let message): await session.drafts.attach(message, toChannel: id, at: now)
                }
                let next = ChannelViewController(session: session, channelId: id, title: title)
                next.startsWriting = true
                navigation.pushViewController(next, animated: true)
            }
        }
    }
}

/// The sheet the picker is in, which stops following the chats as it goes.
private final class ShareNavigation: UINavigationController {
    var following: Task<Void, Never>?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed else { return }
        following?.cancel()
    }
}
#endif
