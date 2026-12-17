#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Who has seen the reader's newest message, on a screen (sidebar-folders-
/// mentions-presence 5): the conversation's reads followed while it is
/// open, worded under the message ("Seen by Ann · 5 minutes ago", "Seen by
/// Ann and 2 others"), and listed with each one's last look on a tap.
/// Only where health's conversationReads flag is on.
@MainActor
final class SeenByFollower {
    private let reads: ConversationReads
    private let session: Session
    private var following: Task<Void, Never>?
    private(set) var all: [SeenRead] = []
    /// The reads moved, or a reader's name came: plan again.
    var changed: (() -> Void)?

    init(session: Session, conversation: HappyLink.Message.Conversation) {
        self.session = session
        reads = ConversationReads(routes: session.client, store: session.store, conversation: conversation)
        session.viewerPeople.watch(self) { [weak self] in self?.changed?() }
    }

    func start() {
        guard following == nil else { return }
        let reads = reads
        following = Task { [weak self] in
            for await next in reads.updates {
                guard let self else { return }
                all = next
                session.viewerPeople.want(next.map(\.userId))
                changed?()
            }
        }
        Task { await reads.start() }
    }

    func stop() {
        following?.cancel()
        following = nil
        let reads = reads
        Task { await reads.stop() }
    }

    private func name(_ userId: String) -> String {
        session.viewerPeople.user(userId).map { $0.name.isEmpty ? Strings.Viewers.someone : $0.name } ?? Strings.Viewers.someone
    }

    private static func when(_ seenAt: Double?, now: Double) -> String? {
        guard let seenAt else { return nil }
        return Strings.ComposeTarget.lastSeen(ComposerStatus.lastSeen(activeAt: Int64(seenAt), now: Int64(now)))
    }

    /// The line under the message.
    func words(_ seen: SeenBy, now: Double = Date().timeIntervalSince1970 * 1000) -> String {
        let first = seen.readers[0]
        if seen.readers.count > 1 { return Strings.Chat.seenByMany(name(first.userId), others: seen.readers.count - 1) }
        return Strings.Chat.seenBy(name(first.userId), when: Self.when(first.seenAt, now: now))
    }

    /// Each reader with their last look; a pick opens the person.
    func showList(_ seen: SeenBy, from host: UIViewController, open: @escaping (String) -> Void) {
        let now = Date().timeIntervalSince1970 * 1000
        let sheet = UIAlertController(title: Strings.Chat.seen, message: nil, preferredStyle: .actionSheet)
        for reader in seen.readers {
            let title = [name(reader.userId), Self.when(reader.seenAt, now: now)].compactMap { $0 }.joined(separator: " · ")
            sheet.addAction(UIAlertAction(title: title, style: .default) { _ in open(reader.userId) })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = host.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
        host.present(sheet, animated: true)
    }
}
#endif
