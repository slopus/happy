#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A channel's or DM's page, opened by a tap on its header's name, as an
/// agent conversation's detail is: for a
/// channel its name, topic and visibility (changed by its admins and the
/// server's owners), the person's notifications, who is in it (Add people;
/// an admin removes someone with a hold), then Leave, and Archive for
/// admins. A DM has its people and notifications only.
final class ChannelSettingsViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .channelSettings }

    private let session: Session
    private let channelId: String
    private let library: MessagingLibrary
    private var joined: MessagingWire.JoinedChannel?
    private var members: [MessagingWire.Member] = []
    private var people: [String: TeamUser] = [:]
    private var following: [Task<Void, Never>] = []
    /// The channel's read receipts, as its screen follows them: their
    /// switch, where the reader may change it.
    private let receipts: ReceiptsFollower?
    /// Opens the reader's own @happy agent's conversation here, as the
    /// channel's screen finds it.
    var openMyHappy: (() -> Void)?

    init(session: Session, channelId: String, receipts: ReceiptsFollower? = nil) {
        self.session = session
        self.channelId = channelId
        self.receipts = receipts
        library = session.engine.messaging
        super.init(title: Strings.Messaging.settings)
    }

    deinit { following.forEach { $0.cancel() } }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "channel-settings"
        receipts?.policyChanged = { [weak self] in self?.reload() }
        let library = library
        following.append(Task { [weak self] in
            for await state in await library.states() {
                guard let self, !Task.isCancelled else { return }
                let joined = state.joined(self.channelId)
                if self.joined != nil, joined == nil, state.loaded { self.close(); return }
                guard joined != self.joined || state.people != self.people else { continue }
                self.joined = joined
                self.people = state.people
                self.title = joined?.channel.kind == .dm ? Strings.Messaging.members : Strings.Messaging.settings
                self.reload()
            }
        })
        readMembers()
    }

    private func readMembers() {
        let (routes, channelId, library) = (library.routesForScreens, channelId, library)
        Task { [weak self] in
            guard let members = try? await routes.channelMembers(channelId) else { return }
            await library.requestPeople(members.map(\.userId))
            self?.members = members.sorted { $0.joinedAt != $1.joinedAt ? $0.joinedAt < $1.joinedAt : $0.userId < $1.userId }
            self?.reload()
        }
    }

    private var isAdmin: Bool { joined?.membership.role == .admin || session.permissions?.owner == true }

    private func name(_ userId: String) -> String {
        userId == session.home.userId ? Strings.Messaging.you : MessagingRules.name(of: userId, in: people.mapValues(\.name))
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let joined else { return [] }
        let channel = joined.channel
        var cards: [[SettingsRow]] = []
        if channel.kind == .channel {
            let admin = isAdmin
            var about = [
                SettingsRow(id: "name", title: Strings.Messaging.name, icon: ("hash", .gray), value: channel.name, accessory: admin ? .chevron : .none,
                            action: admin ? { [weak self] in self?.rename() } : nil, dimmed: !admin),
                SettingsRow(id: "topic", title: Strings.Messaging.topic, icon: ("chatbubble-ellipses-outline", .blue), value: channel.topic.isEmpty ? "—" : channel.topic,
                            accessory: admin ? .chevron : .none, action: admin ? { [weak self] in self?.editTopic() } : nil, dimmed: !admin),
            ]
            var visibility = SettingsRow(id: "visibility", title: Strings.Messaging.visibility, icon: ("lock-closed-outline", .orange),
                                         value: channel.visibility == .private ? Strings.Messaging.privateChannel : Strings.Messaging.publicChannel, accessory: admin ? .chevron : .none, dimmed: !admin)
            if admin {
                visibility.pullDown = { [weak self] in
                    UIMenu(children: [MessagingWire.Channel.Visibility.public, .private].map { option in
                        UIAction(title: option == .private ? Strings.Messaging.privateChannel : Strings.Messaging.publicChannel,
                                 state: option == channel.visibility ? .on : .off) { _ in self?.change(.init(visibility: option)) }
                    })
                }
            }
            about.append(visibility)
            if admin, let level = channel.defaultNotify {
                var defaults = SettingsRow(id: "default-notify", title: Strings.Messaging.defaultNotifications,
                                           icon: ("notifications-outline", .orange), value: Strings.Messaging.notify(level))
                defaults.pullDown = { [weak self] in
                    UIMenu(children: MessagingWire.Notify.allCases.map { option in
                        UIAction(title: Strings.Messaging.notify(option), state: option == level ? .on : .off) { _ in
                            self?.change(.init(defaultNotify: option))
                        }
                    })
                }
                about.append(defaults)
            }
            cards.append(about)
        }
        let title = joined.supportsDefault ? Strings.Messaging.personalNotifications : Strings.Messaging.notifications
        let value = joined.notifyChoice == .inherited ? Strings.Messaging.channelDefault : Strings.Messaging.notify(joined.membership.notify)
        var notify = SettingsRow(id: "notify", title: title, icon: ("notifications-outline", .red), value: value)
        notify.pullDown = { [weak self] in
            UIMenu(children: joined.notifyChoices.map { option in
                UIAction(title: Strings.Messaging.notify(option, in: joined), state: option == joined.notifyChoice ? .on : .off) { _ in self?.setNotify(option) }
            })
        }
        cards.append([notify])
        if let openMyHappy {
            cards.append([SettingsRow(id: "my-happy", title: Strings.Messaging.openMyHappy, icon: ("chatbubbles-outline", .blue), accessory: .chevron, action: openMyHappy)])
        }
        if let row = receipts?.switchRow(host: self, relaid: { [weak self] in self?.reload() }) { cards.append([row]) }

        var people: [SettingsRow] = members.map { member in
            var row = SettingsRow(id: "member-\(member.userId)", title: name(member.userId), icon: ("person-outline", .gray),
                                  value: member.role == .admin ? Strings.Messaging.admin : nil, accessory: .none)
            if channel.kind == .channel, member.userId != session.home.userId, isAdmin {
                row.menu = [SettingsRow.MenuItem(title: Strings.Messaging.remove, glyph: "person-remove-outline", destructive: true) { [weak self] in self?.remove(member.userId) }]
            }
            return row
        }
        if channel.kind == .channel {
            people.append(SettingsRow(id: "add-people", title: Strings.Messaging.addPeople, icon: ("person-add-outline", .action), accessory: .none, action: { [weak self] in self?.addPeople() }))
        }
        if !people.isEmpty {
            people[0].header = Strings.Messaging.members + (members.isEmpty ? "" : " (\(members.count))")
            cards.append(people)
        }
        if channel.kind == .channel {
            var last = [SettingsRow(id: "leave", title: Strings.Messaging.leaveChannel, icon: ("exit-outline", .red), accessory: .none, destructive: true, action: { [weak self] in self?.leaveChannel() })]
            if isAdmin {
                last.append(SettingsRow(id: "archive", title: Strings.Messaging.archive, icon: ("archive", .red), accessory: .none, destructive: true, action: { [weak self] in self?.archive() }))
            }
            cards.append(last)
        }
        return cards
    }

    // MARK: Acts

    private func change(_ change: AgentClient.ChannelChange) {
        let (library, channelId) = (library, channelId)
        Task { @MainActor [weak self] in
            do { _ = try await library.update(channelId, change) }
            catch { if let self { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) } }
        }
    }

    private func rename() {
        Task { @MainActor [weak self] in
            guard let self, let typed = await Alerts.prompt(Strings.Messaging.rename, Strings.Messaging.nameHelp, text: joined?.channel.name, keyboard: .default,
                                                            confirmTitle: Strings.Messaging.save, on: self) else { return }
            let name = MessagingRules.finishedName(typed)
            guard !name.isEmpty, name != joined?.channel.name else { return }
            change(.init(name: name))
        }
    }

    private func editTopic() {
        Task { @MainActor [weak self] in
            guard let self, let typed = await Alerts.prompt(Strings.Messaging.topic, text: joined?.channel.topic, keyboard: .default, capitalization: .sentences,
                                                            confirmTitle: Strings.Messaging.save, on: self) else { return }
            change(.init(topic: String(typed.trimmingCharacters(in: .whitespacesAndNewlines).prefix(MessagingRules.topicLimit))))
        }
    }

    private func setNotify(_ notify: MessagingWire.NotifyChoice) {
        let (library, channelId) = (library, channelId)
        Task { @MainActor [weak self] in
            do { try await library.setNotify(channelId, notify) }
            catch { if let self { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) } }
        }
    }

    private func addPeople() {
        let existing = Set(members.map(\.userId))
        let picker = PeoplePickerViewController(session: session, title: Strings.Messaging.addPeople, action: Strings.Messaging.done, excluding: existing) { [weak self] ids in
            guard let self, !ids.isEmpty else { return }
            let members = try await self.library.routesForScreens.addChannelMembers(self.channelId, userIds: ids, mutationId: ClientID.make())
            self.members = members
            await self.library.requestPeople(ids)
            self.reload()
        }
        navigationController?.pushViewController(picker, animated: true)
    }

    private func remove(_ userId: String) {
        let (routes, channelId) = (library.routesForScreens, channelId)
        Task { @MainActor [weak self] in
            do {
                try await routes.removeChannelMember(channelId, userId: userId)
                self?.members.removeAll { $0.userId == userId }
                self?.reload()
            } catch { if let self { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) } }
        }
    }

    private func leaveChannel() {
        guard let name = joined?.channel.name else { return }
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Strings.Messaging.leaveConfirm(name), Strings.Messaging.leaveBody, confirmTitle: Strings.Messaging.leave, destructive: true, on: self) else { return }
            do { try await library.leave(channelId) }
            catch { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
        }
    }

    private func archive() {
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Strings.Messaging.archiveConfirm, Strings.Messaging.archiveBody, confirmTitle: Strings.Messaging.archive, destructive: true, on: self) else { return }
            change(.init(archived: true))
        }
    }

    /// Gone from the list (left, archived, removed): back past the channel.
    private func close() {
        guard let navigation = navigationController,
              let index = navigation.viewControllers.firstIndex(where: { ($0 as? ChannelViewController)?.channelId == channelId } ) ?? navigation.viewControllers.firstIndex(of: self) else { return }
        navigation.setViewControllers(Array(navigation.viewControllers[..<index]), animated: true)
    }
}
#endif
