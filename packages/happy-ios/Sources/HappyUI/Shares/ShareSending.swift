#if canImport(UIKit)
import HappyCore
import UIKit

/// Share's one sheet, the same on every platform: "Share <name>", Copy
/// link and Share… (the system's sheet) at the top, then the chat picker
/// (people, channels, DMs, tasks, subtasks, bots and automata, the recent
/// first). The one chat chosen there opens with the link at the end of
/// its draft, the keyboard up. Nothing is sent until the person sends it
/// there. Every Share comes here, so every one lists the same chats.
@MainActor
enum ShareSending {
    /// Share's sheet for `title`'s `link`.
    static func share(title: String, link: String, session: Session, from host: UIViewController) {
        let copy = ChatPickerViewController.Action(title: Strings.Shares.copyLink, image: Glyphs.image("link-outline", size: 22), identifier: "share-copy-link") { button in
            CopyLinkItem.copy(link)
            // Said where it was tapped; the link itself is never shown.
            button.configuration?.title = Strings.InstanceLinks.copied
            Task { @MainActor [weak button] in
                try? await Task.sleep(for: .seconds(2))
                button?.configuration?.title = Strings.Shares.copyLink
            }
        }
        var sheet: UIViewController?
        let system = ChatPickerViewController.Action(title: Strings.Shares.share, image: Glyphs.image("share-outline", size: 22), identifier: "share-system") { button in
            guard let sheet else { return }
            ShareActions.shareLink(link, from: sheet, view: button)
        }
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        sheet = start(.sharedLink(title: title, link: link), session: session, from: host,
                      title: trimmed.isEmpty ? Strings.Shares.title : Strings.Shares.shareNamed(trimmed), actions: [copy, system])
    }

    @discardableResult
    static func start(_ prefill: ChatPrefill, session: Session, from host: UIViewController, title: String = Strings.Shares.sendTo,
                      actions: [ChatPickerViewController.Action] = []) -> UIViewController {
        let top = host.presentedViewController ?? host
        var picker: ChatPickerViewController?
        let chosen = ChatPickerViewController(title: title, images: session.images, close: { [weak top] in top?.dismiss(animated: true) }) { [weak top] chat in
            guard let top else { return }
            choose(chat, prefill: prefill, session: session, host: top) { picker?.chooseAgain() }
        }
        chosen.actions = actions
        chosen.view.accessibilityIdentifier = "share-modal"
        picker = chosen
        let navigation = ForwardNavigation(rootViewController: chosen)
        navigation.closed = { picker = nil }
        HeaderBar.apply(to: navigation.navigationBar)
        top.present(navigation, animated: true)
        navigation.following = Task { [weak chosen] in
            async let read = Forwarding.members(session)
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

    /// `chat` chosen: opened with `prefill`; `failed` lets the picker choose again.
    static func choose(_ chat: ChatPicker.Chat, prefill: ChatPrefill, session: Session, host: UIViewController, failed: @escaping @MainActor () -> Void) {
        switch chat.destination {
        case .channel(let id):
            open(channel: id, title: chat.kind == .channel ? "# " + chat.title : chat.title, prefill: prefill, session: session, host: host)
        case .person(let id):
            Task {
                do {
                    let joined = try await session.engine.messaging.openDM(userIds: [id])
                    open(channel: joined.id, title: chat.title, prefill: prefill, session: session, host: host)
                } catch {
                    failed()
                    Alerts.show(Strings.Messaging.failed, Store.describe(error), on: host.presentedViewController ?? host)
                }
            }
        case .agent(let id):
            open(agent: id, title: chat.isPlaceholder ? "" : chat.title, prefill: prefill, session: session, host: host)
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

    private static func open(agent id: String, title: String, prefill: ChatPrefill, session: Session, host: UIViewController) {
        land(from: host) { navigation in
            // Open already, here or under this screen: added to as it stands.
            if let open = navigation.viewControllers.last(where: { ($0 as? ChatViewController)?.shownAgentId == id }) as? ChatViewController {
                if navigation.topViewController !== open { navigation.popToViewController(open, animated: true) }
                return open.append(prefill)
            }
            let row = session.home.allRows.first { $0.agentId == id }
            let next = ChatViewController(session: session, agentId: id, title: title, spaceId: row?.spaceId, intro: nil, prefill: prefill)
            next.startsWriting = true
            navigation.pushViewController(next, animated: true)
        }
    }

    private static func open(channel id: String, title: String, prefill: ChatPrefill, session: Session, host: UIViewController) {
        land(from: host) { navigation in
            if let open = navigation.viewControllers.last(where: { ($0 as? ChannelViewController)?.channelId == id }) as? ChannelViewController {
                if navigation.topViewController !== open { navigation.popToViewController(open, animated: true) }
                return open.append(prefill)
            }
            Task {
                await session.drafts.append(prefill, toChannel: id, at: (Date().timeIntervalSince1970 * 1000).rounded())
                let next = ChannelViewController(session: session, channelId: id, title: title)
                next.startsWriting = true
                navigation.pushViewController(next, animated: true)
            }
        }
    }
}
#endif
