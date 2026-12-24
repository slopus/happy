#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// The server's own settings, for its owner, as desktop's Settings ›
/// Administration has them: for now its read receipts (sidebar-folders-
/// mentions-presence 5.4), whether any conversation has them, how long read
/// times are kept and up to how many members a conversation keeps them.
/// The server takes them from the owner alone. Read when shown, and again
/// on `receipts.reset` and `config.updated`.
final class ServerSettingsViewController: SettingsPageViewController {
    private let session: Session
    /// As the server holds them, with the choices not yet answered over them.
    private var receipts: ServerReceiptSettings?
    /// Choices made and not yet sent, by key, newest wins: changes go one
    /// at a time, so the server keeps the last one made.
    private var queued: [(key: String, value: JSONValue)] = []
    private var sending = false
    /// Each read moves it on: only the newest one's answer is shown.
    private var reads = 0
    private var following: Task<Void, Never>?
    private var accessWatch: Watch?

    private typealias Text = Strings.ServerSettings

    /// How long read times are kept, desktop's choices.
    static let readTimesChoices: [(days: Int, label: String)] = [
        (0, Text.dontKeep), (7, Text.days(7)), (30, Text.days(30) + Text.byDefault), (90, Text.days(90)), (365, Text.oneYear),
    ]
    /// Up to how many members a conversation keeps read times, desktop's choices.
    static let smallGroupChoices: [(members: Int, label: String)] = [
        (10, Text.members(10)), (25, Text.members(25)), (50, Text.members(50)), (100, Text.members(100) + Text.byDefault),
        (500, Text.members(500)), (1000, Text.members(1000)),
    ]

    /// Whether `session` offers this page: a server with read receipts,
    /// and its owner, the only one it takes them from.
    static func offered(_ session: Session, receiptsServed: Bool) -> Bool {
        receiptsServed && session.permissions?.owner == true
    }

    init(session: Session) {
        self.session = session
        super.init(title: Text.title)
    }

    deinit { following?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "server-settings"
        let store = session.store
        following = Task { [weak self] in
            let events = await store.events(matching: [ConversationReceipts.reset, "config.updated"], onResume: true)
            for await _ in events {
                await self?.read()
            }
        }
        // Read until it answers: a first read that failed leaves nothing to show.
        Task { [weak self] in
            while let self, receipts == nil, !Task.isCancelled {
                await read()
                if receipts != nil { return }
                try? await Task.sleep(for: .seconds(3))
            }
        }
        // No longer the owner: nothing here is theirs to change.
        accessWatch = session.watchAccess { [weak self] in
            guard let self, session.permissions?.owner != true else { return }
            navigationController?.popViewController(animated: true)
        }
    }

    private func read() async {
        guard !sending, queued.isEmpty else { return }
        reads += 1
        let asked = reads
        guard let settings = try? await session.client.serverReceiptSettings(),
              asked == reads, !sending, queued.isEmpty, settings != receipts else { return }
        receipts = settings
        reload()
    }

    private func save(_ key: String, _ value: JSONValue, shown: ServerReceiptSettings) {
        guard shown != receipts else { return }
        receipts = shown
        queued.removeAll { $0.key == key }
        queued.append((key, value))
        reload()
        send()
    }

    /// The oldest choice not yet sent; once none is left, what the server
    /// answered, or after a refusal what it holds.
    private func send() {
        guard !sending, !queued.isEmpty else { return }
        let (key, value) = queued.removeFirst()
        sending = true
        Task { [weak self, client = session.client] in
            var held: ServerReceiptSettings?
            var refusal: Error?
            do { held = try await client.setServerReceiptSetting(key, value) } catch { refusal = error }
            guard let self else { return }
            sending = false
            if let refusal {
                if case AgentClientError.status(403, _, _) = refusal { session.refreshPermissions() }
                let message = Store.describe(refusal)
                Alerts.show(Text.couldNotSave, message.isEmpty ? refusal.localizedDescription : message, on: self)
            }
            guard queued.isEmpty else { return send() }
            if let held {
                receipts = held
                reload()
            } else {
                await read()
            }
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let receipts else { return [] }
        let on = receipts.enabled
        var enabled = SettingsRow(id: "server-receipts-enabled", title: Text.readReceipts, icon: ("checkmark-done-outline", .blue), accessory: .toggle)
        enabled.isOn = on
        enabled.toggled = { [weak self] value in
            guard let self, let current = self.receipts else { return }
            var next = current
            next.enabled = value
            save(ServerReceiptSettings.enabledKey, .bool(value), shown: next)
        }
        enabled.header = Text.readReceipts
        enabled.footer = Text.readReceiptsFooter

        var days = SettingsRow(id: "server-receipts-read-times", title: Text.keepReadTimes, icon: ("time-outline", .orange),
                               value: Self.label(receipts.readTimesDays, in: Self.readTimesChoices.map { ($0.days, $0.label) }, other: Text.days))
        days.dimmed = !on
        days.footer = Text.keepReadTimesFooter
        if on {
            days.pullDown = { [weak self] in
                UIMenu(children: Self.readTimesChoices.map { choice in
                    UIAction(title: choice.label, state: choice.days == receipts.readTimesDays ? .on : .off) { [weak self] _ in
                        guard let self, let current = self.receipts else { return }
                        var next = current
                        next.readTimesDays = choice.days
                        save(ServerReceiptSettings.readTimesDaysKey, .number(Double(choice.days)), shown: next)
                    }
                })
            }
        }

        var members = SettingsRow(id: "server-receipts-small-group", title: Text.readTimesUpTo, icon: ("people-outline", .green),
                                  value: Self.label(receipts.smallGroupMaxMembers, in: Self.smallGroupChoices.map { ($0.members, $0.label) }, other: Text.members))
        members.dimmed = !on
        members.footer = Text.readTimesUpToFooter
        if on {
            members.pullDown = { [weak self] in
                UIMenu(children: Self.smallGroupChoices.map { choice in
                    UIAction(title: choice.label, state: choice.members == receipts.smallGroupMaxMembers ? .on : .off) { [weak self] _ in
                        guard let self, let current = self.receipts else { return }
                        var next = current
                        next.smallGroupMaxMembers = choice.members
                        save(ServerReceiptSettings.smallGroupKey, .number(Double(choice.members)), shown: next)
                    }
                })
            }
        }
        return [[enabled], [days], [members]]
    }

    /// A choice's label, or a value set some other way said plainly.
    static func label(_ value: Int, in choices: [(Int, String)], other: (Int) -> String) -> String {
        choices.first { $0.0 == value }?.1 ?? other(value)
    }
}
#endif
