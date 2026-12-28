#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Settings › Members on a Happy Cloud server: who is on it, one card of
/// faces, names and what each is (Owner, their teams, or Member), the
/// reader first. Invites are not in the list: the bar's Invites button,
/// with the pending ones counted on it, opens their sheet, for those who
/// may invite. A tap opens a member's page for those who may change
/// them, else the member's profile.
final class MembersViewController: DirectoryPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .teamMembers }

    static func offered(_ session: Session) -> Bool { session.isCloud }

    init(session: Session) {
        super.init(session: session, page: .members, title: Strings.Members.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "members"
    }

    override func viewWillAppear(_ animated: Bool) {
        directory.readsInvites = managesMembers
        super.viewWillAppear(animated)
    }

    /// Permissions read after the page opened may let the reader invite:
    /// the invites are read then, for the button's count.
    override func accessChanged() {
        if managesMembers != directory.readsInvites {
            directory.readsInvites = managesMembers
            directory.refresh()
        }
        super.accessChanged()
    }

    /// Whether a tap on someone opens their member page: anything there
    /// the reader may change. Never for the reader, whose own flag and
    /// teams are someone else's to change.
    private var changesMembers: Bool { managesMembers || managesTeams || isOwner }

    /// Settings › Members' link, `happy://settings/members`.
    private lazy var shareItem = SettingsLinks.shareItem(.members, title: Strings.Members.title, session: session, from: self)
    private var invitesItem: UIBarButtonItem?

    override func updateBar() {
        guard managesMembers else {
            navigationItem.rightBarButtonItems = [shareItem].compactMap { $0 }
            return
        }
        let item = invitesItem ?? UIBarButtonItem(title: Strings.Invites.title, style: .plain, target: self, action: #selector(openInvites))
        invitesItem = item
        item.accessibilityIdentifier = "members-invites"
        let pending = directory.invites?.filter { $0.stage == .pending }.count ?? 0
        item.badge = pending > 0 ? .count(pending) : nil
        item.accessibilityValue = pending > 0 ? Strings.Invites.pendingCount(pending) : nil
        navigationItem.rightBarButtonItems = [item, shareItem].compactMap { $0 }
    }

    override func makeRows() -> [[SettingsRow]] {
        let status = statusCard(loading: Strings.Members.loading, failed: Strings.Members.failed, notAllowed: Strings.Members.notAllowed)
        guard let members = directory.members, let teams = directory.teams else { return [status].compactMap { $0 } }
        let rows = MemberRow.rows(members, teams: teams, users: directory.users, me: me)
        var card = rows.map(row)
        guard !card.isEmpty else { return [status].compactMap { $0 } }
        card[0].header = Strings.Teams.people(rows.count)
        card[card.count - 1].footer = Strings.Members.note
        return [status, card].compactMap { $0 }
    }

    private func row(_ member: MemberRow) -> SettingsRow {
        var row = personRow(id: "member-\(member.accountId)", userId: member.userId, seed: member.accountId, name: member.name, me: member.isMe)
        let standing = Strings.Members.standing(owner: member.owner, teams: member.teams)
        row.subtitle = member.arrived ? standing : "\(standing) · \(Strings.Members.notJoined)"
        row.subtitleCutsTail = true
        let opensPage = changesMembers && !member.isMe
        guard opensPage || member.userId != nil else { return row }
        row.accessory = .chevron
        row.action = { [weak self] in
            guard let self else { return }
            if opensPage {
                navigationController?.pushViewController(MemberViewController(session: session, accountId: member.accountId, name: member.name), animated: true)
            } else if let userId = member.userId {
                openProfile(userId: userId, name: member.name)
            }
        }
        return row
    }

    @objc func openInvites() {
        guard managesMembers else { return }
        InvitesViewController.present(session: session, from: self)
    }
}

/// One member's page on a Happy Cloud server, for those who may change
/// them: their face, what they are and since when; Owner, which only an
/// owner turns on or off; the server's own teams, a tap putting them in
/// or taking them out (`PUT`/`DELETE /v0/teams/:teamId/people/:accountId`,
/// one team a tap, so nobody else's change to their other teams is undone); their
/// profile; and Remove from Server. What the server refuses is said in
/// an alert and the page shows what is there.
final class MemberViewController: DirectoryPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .memberProfile }

    let accountId: String
    /// What is being saved: `owner`, `team-<id>`, `remove`.
    private(set) var saving: Set<String> = []
    /// What writes made, by team ID and of the owner flag, shown until a
    /// read started after the last of them (`settledAt`) answers.
    private var shownIn: [String: Bool] = [:]
    private var shownOwner: Bool?
    private var settledAt: Int?

    init(session: Session, accountId: String, name: String?) {
        self.accountId = accountId
        super.init(session: session, page: .members, title: name ?? Strings.Members.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "member"
    }

    private var member: ServerMember? { directory.members?.first { $0.accountId == accountId } }

    override func changed() {
        if let settledAt, directory.generation > settledAt {
            shownIn = [:]
            shownOwner = nil
            self.settledAt = nil
        }
        super.changed()
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Members
        let status = statusCard(loading: Text.loading, failed: Text.failed, notAllowed: Text.notAllowed)
        guard let members = directory.members, let teams = directory.teams else { return [status].compactMap { $0 } }
        guard var member = members.first(where: { $0.accountId == accountId }) else {
            var gone = SettingsRow(id: "member-gone", title: Text.gone, accessory: .none)
            gone.dimmed = true
            return [[gone]]
        }
        for (teamId, isIn) in shownIn {
            member.teams.removeAll { $0 == teamId }
            if isIn { member.teams.append(teamId) }
        }
        member.owner = shownOwner ?? member.owner
        let shown = MemberRow.rows([member], teams: teams, users: directory.users, me: me)[0]
        // The server keeps at least one owner.
        let lastOwner = member.owner && members.filter(\.owner).count <= 1
        title = shown.name ?? Text.noName
        var cards: [[SettingsRow]] = status.map { [$0] } ?? []

        var head = personRow(id: "member-head", userId: member.userId, seed: member.accountId, name: member.name, me: shown.isMe)
        let joined = ServerInvite.date(member.joinedAt).map { Text.joined($0.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted).locale(AppLocalization.locale))) }
        head.subtitle = [Text.standing(owner: member.owner, teams: shown.teams), joined ?? (shown.arrived ? nil : Text.notJoined)].compactMap { $0 }.joined(separator: " · ")
        var headCard = [head]
        if let userId = member.userId {
            headCard.append(SettingsRow(id: "member-profile", title: Text.viewProfile, icon: ("person-outline", .gray), action: { [weak self] in
                self?.openProfile(userId: userId, name: member.name)
            }))
        }
        cards.append(headCard)

        var owner = SettingsRow(id: "member-owner", title: Text.owner, icon: ("shield-checkmark-outline", .orange), accessory: .toggle, isOn: member.owner)
        if saving.contains("owner") {
            owner.accessory = .none
            owner.valueView = Self.spinner()
        } else if isOwner && !shown.isMe && !lastOwner {
            owner.toggled = { [weak self] on in self?.confirmOwner(on, name: shown.name ?? Text.noName) }
        } else {
            owner.dimmed = true
        }
        owner.footer = !isOwner ? Text.ownerOnly : lastOwner ? Text.lastOwner : Text.makeOwnerMessage
        cards.append([owner])

        let custom = teams.filter { $0.kind == .custom }
        var teamRows = custom.map { team -> SettingsRow in
            let id = "team-\(team.id)"
            var row = Self.wearing(team, SettingsRow(id: "member-\(id)", title: team.name, icon: Self.teamIcon(team), accessory: .none), faces: faces)
            row.subtitle = team.memberCount.map(Strings.Teams.people)
            if saving.contains(id) { row.valueView = Self.spinner() }
            else if member.teams.contains(team.id) { row.valueView = Self.checkmark() }
            let may = managesTeams && mayGive(team, among: teams)
            if may, saving.isEmpty {
                row.action = { [weak self] in self?.toggle(team.id) }
            } else if !may {
                row.dimmed = true
            }
            if managesTeams && !may { row.subtitle = Strings.Teams.notHeld }
            row.spoken = "\(team.name), \(member.teams.contains(team.id) ? Text.inTeam : Text.notInTeam)"
            return row
        }
        if teamRows.isEmpty {
            var none = SettingsRow(id: "member-no-teams", title: Strings.Teams.none, accessory: .none)
            none.dimmed = true
            teamRows = [none]
        }
        teamRows[0].header = Strings.Teams.title
        teamRows[teamRows.count - 1].footer = managesTeams ? Text.teamsNote : Text.teamsLocked
        cards.append(teamRows)

        // Only an owner takes an owner off the server.
        if managesMembers && !shown.isMe && (isOwner || !member.owner) {
            var remove = SettingsRow(id: "member-remove", title: Text.remove, accessory: .none, destructive: true)
            if saving.contains("remove") { remove.valueView = Self.spinner() }
            else { remove.action = { [weak self] in self?.confirmRemove(name: shown.name ?? Text.noName) } }
            cards.append([remove])
        }
        return cards
    }

    // MARK: Changes

    func toggle(_ teamId: String) {
        guard let member, let team = directory.teams?.first(where: { $0.id == teamId }), managesTeams, mayGive(team, among: directory.teams ?? []),
              saving.isEmpty else { return }
        let into = !(shownIn[teamId] ?? member.teams.contains(teamId))
        Analytics.shared.controlUsed(into ? .teamAddMember : .teamRemoveMember, on: .memberProfile)
        write("team-\(teamId)", into ? .teamMemberAdd : .teamMemberRemove, on: .memberProfile) { client, accountId in
            _ = try await client.setPerson(accountId, in: teamId, into)
            return { $0.shownIn[teamId] = into }
        }
    }

    private func confirmOwner(_ on: Bool, name: String) {
        typealias Text = Strings.Members
        Task { @MainActor [weak self] in
            guard let self else { return }
            let sure = await Alerts.confirm(on ? Text.makeOwnerTitle(name) : Text.removeOwnerTitle(name), on ? Text.makeOwnerMessage : Text.removeOwnerMessage,
                                            confirmTitle: on ? Text.makeOwner : Text.removeOwner, destructive: !on, on: self, dialog: .memberRole)
            guard sure else { return reload() }
            setOwner(on)
        }
    }

    func setOwner(_ on: Bool) {
        guard isOwner, saving.isEmpty else { return }
        write("owner", .memberRoleChange, on: .memberRole) { client, accountId in
            try await client.setOwner(accountId, on)
            return { $0.shownOwner = on }
        }
    }

    private func confirmRemove(name: String) {
        typealias Text = Strings.Members
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Text.removeTitle(name), Text.removeMessage, confirmTitle: Text.removeAction, destructive: true, on: self,
                                                 dialog: .memberRemoveConfirm) else { return }
            remove()
        }
    }

    func remove() {
        guard managesMembers, saving.isEmpty else { return }
        write("remove", .memberRemove, on: .memberRemoveConfirm) { client, accountId in
            try await client.removeMember(accountId)
            return { $0.leave() }
        }
    }

    /// Runs `change` with `key` saving; what it returns is applied on
    /// success, and the directory read again either way, a read already
    /// under way dropped.
    private func write(_ key: String, _ action: AnalyticsEvent.ConfigAction, on screen: AnalyticsEvent.Screen,
                       _ change: @escaping @Sendable (AgentClient, String) async throws -> @MainActor @Sendable (MemberViewController) -> Void) {
        saving.insert(key)
        reload()
        let client = session.client, accountId = accountId
        let attempt = Analytics.shared.configStarted(action, on: screen)
        Task { @MainActor [weak self] in
            do {
                let apply = try await change(client, accountId)
                attempt.succeeded()
                guard let self else { return }
                saving.remove(key)
                apply(self)
                settledAt = directory.generation
            } catch {
                attempt.ended(error)
                guard let self else { return }
                saving.remove(key)
                refused(Strings.Members.actionFailed, error)
            }
            self?.directory.reread()
            self?.reload()
        }
    }
}
#endif
