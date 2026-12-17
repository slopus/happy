#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Typing in a conversation, on a screen (sidebar-folders-mentions-presence
/// 6): who else is typing, followed while it is open and worded for the
/// header ("Alex is typing…"), and the reader's own typing told to the
/// server as they edit. Only where health's typing flag is on.
@MainActor
final class TypingFollower {
    private let session: Session
    private let conversation: HappyLink.Message.Conversation
    private var people = TypingPeople()
    private var teller = TypingTeller()
    private var following: Task<Void, Never>?
    private var lapsing: Task<Void, Never>?
    /// Who is typing moved, or a typer's name came: word it again.
    var changed: (() -> Void)?

    init(session: Session, conversation: HappyLink.Message.Conversation) {
        self.session = session
        self.conversation = conversation
        session.viewerPeople.watch(self) { [weak self] in
            guard let self, !people.userIds.isEmpty else { return }
            changed?()
        }
    }

    private static var now: Double { Date().timeIntervalSince1970 * 1000 }

    func start() {
        guard following == nil else { return }
        let (key, id): (String, String) = switch conversation {
        case .agent(let id): ("agentId", id)
        case .channel(let id): ("channelId", id)
        }
        let store = session.store
        following = Task { [weak self] in
            let events = await store.events(matching: ["conversation.typing"], onResume: true) { $0["payload"]?[key]?.stringValue == id }
            for await event in events {
                guard let self else { return }
                switch event {
                case .event(let envelope):
                    guard people.apply(envelope["payload"] ?? .null, me: session.home.userId, now: Self.now) else { continue }
                case .resync:
                    // Typing is live only: what was missed has lapsed.
                    guard !people.userIds.isEmpty else { continue }
                    people.clear()
                }
                session.viewerPeople.want(people.userIds)
                lapseLater()
                changed?()
            }
        }
    }

    func stop() {
        following?.cancel()
        following = nil
        lapsing?.cancel()
        lapsing = nil
        people.clear()
        stopped()
    }

    /// Clears the typers whose typing lapsed, when the first does.
    private func lapseLater() {
        lapsing?.cancel()
        guard let next = people.nextLapse else { lapsing = nil; return }
        let wait = max(0, next - Self.now)
        lapsing = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000) + 50_000_000)
            guard !Task.isCancelled, let self else { return }
            if people.prune(now: Self.now) { changed?() }
            lapseLater()
        }
    }

    /// The header's words, or nil while nobody else is typing.
    var words: String? {
        let names = people.userIds.map { userId in
            session.viewerPeople.user(userId).map { $0.name.isEmpty ? Strings.Viewers.someone : $0.name } ?? Strings.Viewers.someone
        }
        return Strings.Chat.typing(names)
    }

    /// The reader's text is now `text`.
    func edited(_ text: String) {
        tell(teller.edited(text, now: Self.now))
    }

    /// The reader sent, or left.
    func stopped() {
        tell(teller.stopped())
    }

    private func tell(_ typing: Bool?) {
        guard let typing else { return }
        let (client, conversation) = (session.client, conversation)
        Task { try? await client.tellTyping(conversation, typing: typing) }
    }
}
#endif
