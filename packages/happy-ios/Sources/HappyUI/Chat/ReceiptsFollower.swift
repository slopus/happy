#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Read receipts in a conversation, on a screen (sidebar-folders-mentions-
/// presence 5.1-5.5): the state of each of the reader's own messages on
/// screen, followed while it is open, for its ticks; who read one, and
/// when where read times are kept, on Info; and the conversation's
/// switch. Only where health's readReceipts flag is on.
@MainActor
final class ReceiptsFollower {
    private let receipts: ConversationReceipts
    private let session: Session
    private let key: String
    private var following: Task<Void, Never>?
    private var resumed: NSObjectProtocol?
    private var wanted: [String] = []
    private(set) var shown: ConversationReceipts.Shown
    /// A state or the policy moved: plan again.
    var changed: (() -> Void)?
    /// The policy moved: the conversation's settings page, while it is
    /// open, shows its switch again.
    var policyChanged: (() -> Void)?
    /// The reader list on screen, put away when receipts turn off.
    private weak var sheet: UIAlertController?

    /// What each conversation showed when it was last open, by account,
    /// server and conversation, so one opened again has its ticks at once,
    /// before the server answers again.
    private static var held: [String: ConversationReceipts.Shown] = [:]

    init(session: Session, conversation: HappyLink.Message.Conversation) {
        self.session = session
        let id = switch conversation {
        case .agent(let id): "agent:" + id
        case .channel(let id): "channel:" + id
        }
        key = [String(describing: session.server), session.home.userId ?? "", id].joined(separator: "|")
        shown = Self.held[key] ?? .init()
        receipts = ConversationReceipts(routes: session.client, store: session.store, conversation: conversation, held: shown)
    }

    func start() {
        guard following == nil else { return }
        let (receipts, key, updates) = (receipts, key, receipts.updates)
        // Back from the background: what happened meanwhile is asked again.
        resumed = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak receipts] _ in
            Task { await receipts?.refresh() }
        }
        // The stream, not the actor: a follower let go of lets go of both.
        following = Task { [weak self] in
            for await next in updates {
                guard let self else { return }
                let policyMoved = next.policy != shown.policy
                shown = next
                if Self.held.count > 64 { Self.held.removeAll() }
                Self.held[key] = next
                if next.policy?.enabled == false { sheet?.dismiss(animated: true) }
                changed?()
                if policyMoved { policyChanged?() }
            }
        }
        Task {
            await receipts.start()
            // The switch is offered before any message of the reader's is.
            await receipts.readPolicy()
        }
    }

    /// The conversation's "Read receipts", where the reader may change it.
    func switchRow(host: UIViewController, relaid: @escaping () -> Void) -> SettingsRow? {
        guard let policy = shown.policy, policy.canChange else { return nil }
        var row = SettingsRow(id: "read-receipts", title: Strings.Receipts.conversation, icon: ("checkmark-done-outline", .blue), accessory: .toggle)
        row.isOn = policy.conversation
        row.footer = Strings.Receipts.conversationFooter
        row.toggled = { [weak self, weak host] on in
            Task { @MainActor in
                do {
                    try await self?.set(enabled: on)
                } catch {
                    let alert = UIAlertController(title: Strings.Receipts.changeFailed, message: nil, preferredStyle: .alert)
                    alert.addAction(UIAlertAction(title: Strings.Receipts.ok, style: .cancel))
                    host?.present(alert, animated: true)
                }
                relaid()
            }
        }
        return row
    }

    func stop() {
        following?.cancel()
        following = nil
        resumed.map(NotificationCenter.default.removeObserver)
        resumed = nil
        let receipts = receipts
        Task { await receipts.stop() }
    }

    /// Whether the reader's messages may read past `sent` here, as last
    /// answered: unknown until the first answer.
    var on: Bool? { shown.policy?.enabled }

    /// The state of one of the reader's messages: `sent` until the server
    /// says otherwise, and always with receipts off.
    func receipt(_ messageId: String) -> ReadReceipt {
        guard shown.policy?.enabled != false else { return .sent }
        return shown.states[messageId]?.state ?? .sent
    }

    /// The reader's own messages on screen now, by server ID.
    func want(_ ids: [String]) {
        guard ids != wanted else { return }
        wanted = ids
        let receipts = receipts
        Task { await receipts.want(ids) }
    }

    /// Ask again soon: a message of the reader's joined a run.
    func nudge() {
        let receipts = receipts
        Task { await receipts.soon() }
    }

    func set(enabled: Bool) async throws {
        try await receipts.set(enabled: enabled)
    }

    /// Info on one of the reader's messages: its lift menu's item, where
    /// receipts are on here.
    func infoItem(_ messageId: String, host: UIViewController, open: @escaping (String) -> Void) -> MenuItem? {
        guard on == true else { return nil }
        return MenuItem(title: Strings.Receipts.info, icon: "information-circle-outline") { [weak self, weak host] in
            guard let self, let host else { return }
            showReads(messageId, from: host, open: open)
        }
    }

    /// Who read it, asked each time: the agent, then each person with
    /// their time where it is kept, and how many more; a pick opens the person.
    func showReads(_ messageId: String, from host: UIViewController, open: @escaping (String) -> Void) {
        let receipts = receipts
        Task { [weak self, weak host] in
            let asked = await receipts.generation
            let reads = try? await receipts.reads(messageId)
            guard let self, let host, host.presentedViewController == nil else { return }
            guard let reads else {
                let alert = UIAlertController(title: Strings.Receipts.failed, message: nil, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: Strings.Receipts.ok, style: .cancel))
                host.present(alert, animated: true)
                return
            }
            let ids = reads.people.map(\.userId)
            session.viewerPeople.want(ids)
            // Names the app hasn't read yet come in a moment.
            for _ in 0..<8 where ids.contains(where: { self.session.viewerPeople.user($0) == nil }) {
                try? await Task.sleep(for: .milliseconds(100))
            }
            // Nothing that turned receipts off or moved them meanwhile is shown.
            guard await receipts.generation == asked, shown.policy?.enabled != false, host.presentedViewController == nil else { return }
            present(reads, from: host, open: open)
        }
    }

    private func present(_ reads: MessageReads, from host: UIViewController, open: @escaping (String) -> Void) {
        let now = Date()
        let lines = Self.lines(reads, name: name, time: { Self.time($0, now: now) })
        let message: String? = !reads.receipts.enabled ? Strings.Receipts.off : lines.isEmpty ? Strings.Receipts.notRead : nil
        let sheet = UIAlertController(title: Strings.Receipts.title, message: message, preferredStyle: .actionSheet)
        for line in lines {
            sheet.addAction(UIAlertAction(title: line.text, style: .default) { _ in if let userId = line.userId { open(userId) } })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = host.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
        host.present(sheet, animated: true)
        self.sheet = sheet
    }

    /// The sheet's lines: "Read by agent · 2:13 PM", "Read by Alex · 2:14
    /// PM", "+3 more"; times only where they are kept.
    static func lines(_ reads: MessageReads, name: (String) -> String, time: (Double?) -> String?) -> [(text: String, userId: String?)] {
        guard reads.receipts.enabled else { return [] }
        var lines: [(text: String, userId: String?)] = []
        if let agent = reads.agent { lines.append((Strings.Receipts.agentRead(at: time(agent.at)), nil)) }
        for person in reads.people { lines.append((Strings.Receipts.person(name(person.userId), at: time(person.at)), person.userId)) }
        if reads.unlisted > 0 { lines.append((Strings.Receipts.more(reads.unlisted), nil)) }
        return lines
    }

    private func name(_ userId: String) -> String {
        session.viewerPeople.user(userId).map { $0.name.isEmpty ? Strings.Viewers.someone : $0.name } ?? Strings.Viewers.someone
    }

    /// A read time: the time today, else the day and the time.
    static func time(_ at: Double?, now: Date) -> String? {
        guard let at else { return nil }
        let date = Date(timeIntervalSince1970: at / 1000)
        return Calendar.current.isDate(date, inSameDayAs: now) ? MessageTime.string(at) : date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(AppLocalization.locale))
    }
}
#endif
