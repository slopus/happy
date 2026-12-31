#if canImport(UIKit)
import HappyCore
import UIKit

/// The owner's server settings, read when shown and on `receipts.reset`
/// and `config.updated`. Only servers that offer Happy MCP show its switch.
final class ServerSettingsViewController: SettingsPageViewController {
    private let session: Session
    private var held: ServerSettings?
    private var sending: ServerSettings.Change?
    private var queued: [ServerSettings.Change] = []

    /// Overlay pending choices on the last confirmed settings so a refusal
    /// rolls back immediately, even if the follow-up read fails.
    private var shown: ServerSettings? {
        guard var settings = held else { return nil }
        if let sending { settings.apply(sending) }
        for change in queued { settings.apply(change) }
        return settings
    }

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
            while let self, held == nil, !Task.isCancelled {
                await read()
                if held != nil { return }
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
        guard sending == nil, queued.isEmpty else { return }
        reads += 1
        let asked = reads
        guard let settings = try? await session.client.serverSettings(),
              asked == reads, settings != held else { return }
        held = settings
        reload()
    }

    private func save(_ change: ServerSettings.Change) {
        guard session.permissions?.owner == true, var next = shown else { return }
        next.apply(change)
        guard next != shown else { return }
        reads += 1 // A read that started before this write can no longer win.
        queued.removeAll { $0.key == change.key }
        queued.append(change)
        reload()
        send()
    }

    private func send() {
        guard sending == nil, !queued.isEmpty else { return }
        let change = queued.removeFirst()
        sending = change
        Task {
            do {
                held = try await session.client.setServerSetting(change)
                sending = nil
                reload()
            } catch {
                sending = nil
                reload()
                if case AgentClientError.status(403, _, _) = error { session.refreshPermissions() }
                let message = Store.describe(error)
                Alerts.show(Text.couldNotSave, message.isEmpty ? error.localizedDescription : message, on: self)
                await read()
            }
            send()
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let shown else { return [] }
        var sections: [[SettingsRow]] = []
        if let mcpEnabled = shown.happyMcpEnabled {
            var mcp = SettingsRow(id: "server-happy-mcp", title: Text.happyMcp, icon: ("link-outline", .indigo), accessory: .toggle)
            mcp.isOn = mcpEnabled
            mcp.toggled = { [weak self] in self?.save(.happyMcp($0)) }
            mcp.header = Text.general
            mcp.footer = Text.happyMcpFooter
            sections.append([mcp])
        }
        let receipts = shown.receipts
        let on = receipts.enabled
        var enabled = SettingsRow(id: "server-receipts-enabled", title: Text.readReceipts, icon: ("checkmark-done-outline", .blue), accessory: .toggle)
        enabled.isOn = on
        enabled.toggled = { [weak self] in self?.save(.receiptsEnabled($0)) }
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
                        self?.save(.readTimesDays(choice.days))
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
                        self?.save(.smallGroupMaxMembers(choice.members))
                    }
                })
            }
        }
        return sections + [[enabled], [days], [members]]
    }

    /// A choice's label, or a value set some other way said plainly.
    static func label(_ value: Int, in choices: [(Int, String)], other: (Int) -> String) -> String {
        choices.first { $0.0 == value }?.1 ?? other(value)
    }
}
#endif
