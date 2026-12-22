#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Forwarding a message: the chat picker over the channel it is in, and the
/// chat chosen there opened with the message on its composer. Nothing is
/// sent until the person sends it there.
@MainActor
enum Forwarding {
    static func start(_ forward: MessageForward, session: Session, from host: ChannelViewController) {
        let source = ChatPicker.Destination.channel(forward.message.channelId)
        var picker: ChatPickerViewController?
        let chosen = ChatPickerViewController(title: Strings.Messaging.forwardTo, excluding: source, images: session.images, close: { [weak host] in host?.dismiss(animated: true) }) { [weak host] chat in
            guard let host else { return }
            choose(chat, for: forward, session: session, host: host) { picker?.chooseAgain() }
        }
        picker = chosen
        let navigation = ForwardNavigation(rootViewController: chosen)
        navigation.closed = { picker = nil }
        HeaderBar.apply(to: navigation.navigationBar)
        host.present(navigation, animated: true)
        navigation.following = Task { [weak chosen] in
            // The list never waits for who is on the server, whom only a
            // search finds: they join it once read.
            async let read = members(session)
            var teammates = Array(await session.engine.teammates().values)
            let messaging = session.engine.messaging
            @MainActor func show(_ state: MessagingLibrary.State) async {
                guard state.loaded else { return }
                let (home, references, people, agents) = (session.home, session.snapshot.references, teammates, session.home.serves("agentForwards"))
                let next = await Task.detached(priority: .userInitiated) {
                    ChatPicker.make(home: home, messaging: state, teammates: people, agents: agents) {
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
    }

    /// The server's people, as the DM picker reads them, with the pictures
    /// the account knows; nil where they can't be read.
    private static func members(_ session: Session) async -> [TeamUser]? {
        guard let members = try? await session.client.members() else { return nil }
        let known = await session.engine.teammates()
        return members.compactMap { member in
            guard let id = member.userId, let name = member.name ?? known[id]?.name else { return nil }
            var user = known[id] ?? TeamUser(id: id, name: name)
            user.name = name
            return user
        }
    }

    private static func choose(_ chat: ChatPicker.Chat, for forward: MessageForward, session: Session, host: ChannelViewController, failed: @escaping @MainActor () -> Void) {
        switch chat.destination {
        case .channel(let id):
            open(channel: id, title: chat.kind == .channel ? "# " + chat.title : chat.title, with: forward, session: session, host: host)
        case .person(let id):
            Task {
                do {
                    let joined = try await session.engine.messaging.openDM(userIds: [id])
                    open(channel: joined.id, title: chat.title, with: forward, session: session, host: host)
                } catch {
                    failed()
                    Alerts.show(Strings.Messaging.failed, Store.describe(error), on: host.presentedViewController ?? host)
                }
            }
        case .agent(let id):
            open(agent: id, title: chat.isPlaceholder ? "" : chat.title, with: forward, session: session, host: host)
        }
    }

    private static func open(agent id: String, title: String, with forward: MessageForward, session: Session, host: ChannelViewController) {
        let stack = host.navigationController?.viewControllers ?? []
        if let open = stack.last(where: { ($0 as? ChatViewController)?.shownAgentId == id }) as? ChatViewController {
            host.dismiss(animated: true)
            host.navigationController?.popToViewController(open, animated: true)
            return open.attach(forward)
        }
        Task {
            await session.drafts.attach(forward, toAgent: id)
            let row = session.home.allRows.first { $0.agentId == id }
            let next = ChatViewController(session: session, agentId: id, title: title, spaceId: row?.spaceId, intro: nil)
            next.startsWriting = true
            host.navigationController?.pushViewController(next, animated: false)
            host.dismiss(animated: true)
        }
    }

    private static func open(channel id: String, title: String, with forward: MessageForward, session: Session, host: ChannelViewController) {
        let stack = host.navigationController?.viewControllers ?? []
        // Open already, here or under this screen: attached to it as it stands.
        if let open = stack.last(where: { ($0 as? ChannelViewController)?.channelId == id }) as? ChannelViewController {
            host.dismiss(animated: true)
            if open !== host { host.navigationController?.popToViewController(open, animated: true) }
            return open.attach(forward)
        }
        Task {
            await session.drafts.attach(forward, toChannel: id, at: (Date().timeIntervalSince1970 * 1000).rounded())
            let next = ChannelViewController(session: session, channelId: id, title: title)
            next.startsWriting = true
            host.navigationController?.pushViewController(next, animated: false)
            host.dismiss(animated: true)
        }
    }
}

/// The sheet the picker is in, which stops following the chats as it goes.
private final class ForwardNavigation: UINavigationController {
    var following: Task<Void, Never>?
    var closed: (@MainActor () -> Void)?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed else { return }
        following?.cancel()
        closed?()
    }
}
#endif
