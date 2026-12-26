#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Settings › Teams on a Happy Cloud server: Owners and Members, built
/// in, then the server's own by name, each with how many people it has,
/// what it gives and which teams it holds or sits inside; New Team for
/// those who may manage teams. A team opens its page.
final class TeamsViewController: DirectoryPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .teams }

    static func offered(_ session: Session) -> Bool { session.isCloud }

    private var creating = false

    init(session: Session) {
        super.init(session: session, page: .teams, title: Strings.Teams.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "teams"
        navigationItem.rightBarButtonItem = SettingsLinks.shareItem(.roles, title: Strings.Teams.title, session: session, from: self)
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Teams
        let status = statusCard(loading: Text.loading, failed: Text.failed, notAllowed: Text.notAllowed)
        guard let teams = directory.teams else { return [status].compactMap { $0 } }
        var builtIn = teams.filter(\.builtIn).map { row($0, among: teams) }
        var custom = teams.filter { !$0.builtIn }.map { row($0, among: teams) }
        if custom.isEmpty {
            var none = SettingsRow(id: "teams-none", title: Text.none, accessory: .none)
            none.dimmed = true
            custom = [none]
        }
        if managesTeams {
            var add = SettingsRow(id: "teams-new", title: Text.newTeam, icon: ("add", .action), accessory: .none)
            if creating { add.valueView = Self.spinner() }
            else { add.action = { [weak self] in self?.create() } }
            custom.append(add)
        }
        if !builtIn.isEmpty { builtIn[builtIn.count - 1].footer = Text.note }
        custom[custom.count - 1].footer = managesTeams ? nil : Text.manageLocked
        return [status, builtIn, custom].compactMap { $0 }.filter { !$0.isEmpty }
    }

    private func row(_ team: Team, among teams: [Team]) -> SettingsRow {
        var row = SettingsRow(id: "team-\(team.id)", title: team.name, icon: Self.teamIcon(team))
        let meta = Self.meta(team, among: teams)
        row.subtitle = team.description.isEmpty ? meta : "\(team.description)\n\(meta)"
        row.subtitleLines = team.description.isEmpty ? 1 : 2
        row.subtitleCutsTail = true
        row.action = { [weak self] in
            guard let self else { return }
            navigationController?.pushViewController(TeamViewController(session: session, team: team), animated: true)
        }
        return Self.wearing(team, row, faces: faces)
    }

    /// "4 people · 2 permissions · Holds Contractors · Inside Design", as
    /// desktop's list has it; "Built in" first for Owners and Members.
    static func meta(_ team: Team, among teams: [Team]) -> String {
        typealias Text = Strings.Teams
        let names = Dictionary(teams.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        let people = team.kind == .members ? Text.everyone : Text.people(team.memberCount ?? team.people?.count ?? 0)
        let holds = team.teams.map { names[$0] ?? $0 }
        let inside = Team.outside(team.id, in: teams).map(\.name)
        return ((team.builtIn ? [Text.builtIn] : []) + [people, team.kind == .owners ? Text.everyPermission : Text.permissions(team.permissions.count)]
                + (holds.isEmpty ? [] : [Text.holds(holds)]) + (inside.isEmpty ? [] : [Text.inside(inside)])).joined(separator: " · ")
    }

    /// New Team: a name, then the new team's page, where people are added.
    func create() {
        guard managesTeams, !creating else { return }
        Task { @MainActor [weak self] in
            guard let self, let typed = await Alerts.prompt(Strings.Teams.newTeam, Strings.Teams.newTeamMessage, placeholder: Strings.Teams.namePlaceholder,
                                                            keyboard: .default, capitalization: .words, confirmTitle: Strings.Teams.create, on: self,
                                                            dialog: .teamCreate) else { return }
            let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { return }
            creating = true
            reload()
            let attempt = Analytics.shared.configStarted(.teamCreate, on: .teamCreate)
            do {
                let team = try await session.client.createTeam(name: name)
                attempt.succeeded()
                creating = false
                directory.reread()
                reload()
                // Opened only where the reader is still on the list.
                if navigationController?.topViewController === self {
                    navigationController?.pushViewController(TeamViewController(session: session, team: team), animated: true)
                }
            } catch {
                attempt.ended(error)
                creating = false
                reload()
                refused(Strings.Teams.notSaved, error, missing: Strings.Teams.missing)
            }
        }
    }
}

/// One team's page: its mark, name and what it is; Edit (its name and picture) for a custom
/// team, for those who may manage teams; its people, each directly in it
/// or through a team inside it, a tap offering their profile and, for one
/// directly in a custom team, taking them out; Add People; the teams
/// inside it; and Delete Team. Owners and Members change with the
/// server's people, so their page only reads.
final class TeamViewController: DirectoryPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .team }

    let teamId: String
    /// What the list knew of it, drawn until its page is read.
    private let known: Team
    /// What is being saved: `rename`, `delete`, `person-<accountId>`.
    private(set) var saving: Set<String> = []

    init(session: Session, team: Team) {
        teamId = team.id
        known = team
        super.init(session: session, page: .team(team.id), title: team.name)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "team"
    }

    private var team: Team { directory.team?.team ?? known }
    /// Renaming: a custom team, for those who may manage teams.
    private var changeable: Bool { managesTeams && !team.builtIn }
    /// Its Edit: a built-in team keeps its name, but takes a picture.
    private var editable: Bool { managesTeams && (!team.builtIn || team.servesImage) }
    /// Who is in it, and deleting it, also need the reader to hold what it
    /// gives (docs/teams.md 3.5): unknown until the teams are read.
    private var peopleChangeable: Bool {
        guard changeable, let teams = directory.teams else { return false }
        return mayGive(team, among: teams)
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Teams
        let status = statusCard(loading: Text.loading, failed: Text.teamFailed, notAllowed: Text.notAllowed)
        let team = team
        title = team.name
        var cards: [[SettingsRow]] = status.map { [$0] } ?? []
        if directory.failure == .missing { return cards }

        var head = SettingsRow(id: "team-head", title: team.name, icon: Self.teamIcon(team), accessory: .none)
        let meta = TeamsViewController.meta(team, among: directory.teams ?? [team])
        head.subtitle = team.description.isEmpty ? meta : "\(team.description)\n\(meta)"
        head.subtitleLines = 0
        var headCard = [Self.wearing(team, head, faces: faces)]
        if editable {
            var rename = SettingsRow(id: "team-rename", title: team.servesImage ? Strings.EntityIcons.edit : Text.rename, icon: ("create-outline", .action), accessory: .none)
            if saving.contains("rename") { rename.valueView = Self.spinner() }
            else { rename.action = { [weak self] in self?.edit() } }
            headCard.append(rename)
        }
        headCard[headCard.count - 1].footer = team.builtIn ? Text.builtInNote : nil
        cards.append(headCard)

        guard let page = directory.team else { return cards }
        let names = Dictionary((directory.teams ?? []).map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        let people = page.members.sorted { a, b in
            switch (a.name, b.name) {
            case (let x?, let y?): x.localizedStandardCompare(y) == .orderedAscending
            case (.some, nil): true
            case (nil, .some): false
            case (nil, nil): a.accountId < b.accountId
            }
        }
        var rows = people.map { person -> SettingsRow in
            var row = personRow(id: "team-person-\(person.accountId)", userId: person.userId, seed: person.accountId, name: person.name, me: person.userId != nil && person.userId == me)
            let direct = person.direct(in: team.id)
            let through = person.via.filter { $0 != team.id }.map { names[$0] ?? $0 }
            row.subtitle = [direct ? Text.directly : nil, through.isEmpty ? nil : Text.through(through)].compactMap { $0 }.joined(separator: " · ")
            if saving.contains("person-\(person.accountId)") {
                row.valueView = Self.spinner()
            } else if person.userId != nil || (peopleChangeable && direct) {
                row.accessory = .chevron
                row.action = { [weak self] in self?.offer(person, direct: direct) }
            }
            return row
        }
        if rows.isEmpty {
            var none = SettingsRow(id: "team-nobody", title: Text.nobody, accessory: .none)
            none.dimmed = true
            rows = [none]
        }
        if peopleChangeable, directory.members != nil {
            rows.append(SettingsRow(id: "team-add-people", title: Text.addPeople, icon: ("person-add-outline", .action), accessory: .none, action: { [weak self] in self?.addPeople() }))
        }
        rows[0].header = Text.people
        rows[rows.count - 1].footer = changeable && directory.teams != nil && !peopleChangeable ? Text.notHeldNote : Text.peopleNote(team.kind)
        cards.append(rows)

        if !page.team.teams.isEmpty {
            var inside = page.team.teams.map { id -> SettingsRow in
                let nested = directory.teams?.first { $0.id == id }
                var row = SettingsRow(id: "team-inside-\(id)", title: nested?.name ?? id, icon: nested.map(Self.teamIcon) ?? ("people-outline", .gray), accessory: .none)
                row.subtitle = nested?.memberCount.map(Text.people)
                return Self.wearing(nested, row, faces: faces)
            }
            inside[0].header = Text.teamsInside
            inside[inside.count - 1].footer = Text.teamsInsideNote
            cards.append(inside)
        }

        if peopleChangeable {
            var delete = SettingsRow(id: "team-delete", title: Text.delete, accessory: .none, destructive: true)
            if saving.contains("delete") { delete.valueView = Self.spinner() }
            else { delete.action = { [weak self] in self?.confirmDelete() } }
            delete.footer = Text.deleteNote
            cards.append([delete])
        }
        return cards
    }

    // MARK: People

    /// What a tap on someone offers: their profile, and taking them out
    /// where they are in it themselves.
    private func offer(_ person: TeamPage.Member, direct: Bool) {
        typealias Text = Strings.Teams
        let canTakeOut = peopleChangeable && direct
        if !canTakeOut, let userId = person.userId { return openProfile(userId: userId, name: person.name) }
        let name = person.userId.flatMap { directory.users[$0]?.name } ?? person.name ?? Strings.Members.noName
        let sheet = UIAlertController(title: name, message: nil, preferredStyle: .actionSheet)
        if let userId = person.userId {
                sheet.addAction(UIAlertAction(title: Strings.Members.viewProfile, style: .default) { [weak self] _ in
                Analytics.shared.controlUsed(.memberOpen, on: .team, target: .screen(.memberProfile))
                self?.openProfile(userId: userId, name: person.name)
            })
        }
        sheet.addAction(UIAlertAction(title: Text.takeOut(of: team.name), style: .destructive) { [weak self] _ in
            Analytics.shared.controlUsed(.teamRemoveMember, on: .team)
            self?.takeOut(person.accountId)
        })
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { _ in Analytics.shared.controlUsed(.cancel, on: .team) })
        present(sheet: sheet, at: "team-person-\(person.accountId)")
    }

    func takeOut(_ accountId: String) {
        guard peopleChangeable else { return }
        write("person-\(accountId)", .teamMemberRemove, failure: Strings.Teams.notSaved) { client, teamId in
            try await client.setPerson(accountId, in: teamId, false)
        }
    }

    private func addPeople() {
        guard peopleChangeable, let members = directory.members, let page = directory.team else { return }
        // Someone in it only through a team inside it may be put in it
        // directly, to stay if they leave that team.
        let inside = Set(page.members.filter { $0.direct(in: teamId) }.map(\.accountId))
        let candidates = MemberRow.rows(members.filter { !inside.contains($0.accountId) }, teams: directory.teams ?? [], users: directory.users, me: me)
        let picker = TeamAddPeopleViewController(page: self, team: team, candidates: candidates, users: directory.users, images: session.images)
        navigationController?.pushViewController(picker, animated: true)
    }

    /// Puts each of `accountIds` in the team, one after another, while
    /// `going` says the picker is still open; stops at the first refusal,
    /// which it says. What was sent before the picker closed is read back.
    func add(_ accountIds: [String], while going: () -> Bool) async -> Bool {
        let client = session.client, teamId = teamId
        let attempt = Analytics.shared.configStarted(.teamMemberAdd, on: .teamAddMember)
        // Backed out before all were in.
        defer { attempt.cancelled() }
        for accountId in accountIds {
            guard going() else { break }
            do {
                directory.settle(try await client.setPerson(accountId, in: teamId, true))
            } catch {
                attempt.ended(error)
                directory.reread()
                if let top = navigationController?.topViewController, top.viewIfLoaded?.window != nil {
                    Alerts.show(Strings.Teams.notAdded, Self.words(error, missing: Strings.Teams.missing), on: top)
                }
                return false
            }
        }
        attempt.succeeded()
        directory.reread()
        return true
    }

    // MARK: The team

    private lazy var entityIcons: EntityIconActions = {
        let actions = EntityIconActions(session: session, controller: self)
        actions.changed = { [weak self] _ in self?.directory.reread() }
        return actions
    }()

    /// Its name and picture together, as anything else's Edit; its name
    /// alone on a server that keeps no pictures for teams.
    private func edit() {
        guard editable, saving.isEmpty else { return }
        guard team.servesImage else { return askRename() }
        entityIcons.choose(editSubject)
    }

    var editSubject: EntityIconActions.Subject {
        let team = team
        return .init(target: .team(team.id), name: team.name, renamable: changeable, mark: team.mark ?? .glyph("people-outline"),
                     markTint: (Palette.tileBlue, Palette.tileBlueFill), removable: team.imageDigest != nil,
                     rename: { [weak self] name in try await self?.save(name: name) })
    }

    /// The picker's new name: a refusal is thrown to it, which says it.
    private func save(name: String) async throws {
        let attempt = Analytics.shared.configStarted(.teamRename, on: .teamRename)
        do {
            _ = try await session.client.renameTeam(team, to: name)
            attempt.succeeded()
            directory.reread()
        } catch {
            attempt.ended(error)
            directory.reread()
            throw error
        }
    }

    private func askRename() {
        typealias Text = Strings.Teams
        Task { @MainActor [weak self] in
            guard let self, let typed = await Alerts.prompt(Text.renameTitle, nil, placeholder: Text.namePlaceholder, text: team.name, keyboard: .default,
                                                            capitalization: .words, confirmTitle: Text.save, on: self, dialog: .teamRename) else { return }
            let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, name != team.name else { return }
            rename(to: name)
        }
    }

    func rename(to name: String) {
        guard changeable, saving.isEmpty else { return }
        let team = team
        saving.insert("rename")
        reload()
        let attempt = Analytics.shared.configStarted(.teamRename, on: .teamRename)
        Task { @MainActor [weak self] in
            do {
                _ = try await self?.session.client.renameTeam(team, to: name)
                attempt.succeeded()
            } catch {
                attempt.ended(error)
                self?.refused(Strings.Teams.notSaved, error, missing: Strings.Teams.missing)
            }
            self?.saving.remove("rename")
            self?.directory.reread()
            self?.reload()
        }
    }

    /// The team as the reader confirmed deleting it: a version read while
    /// the alert was open isn't deleted, as the server then refuses.
    private func confirmDelete() {
        typealias Text = Strings.Teams
        let confirmed = team
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Text.deleteTitle(confirmed.name), Text.deleteMessage, confirmTitle: Text.delete, destructive: true, on: self,
                                                 dialog: .teamDeleteConfirm) else { return }
            delete(confirmed)
        }
    }

    func delete(_ team: Team) {
        guard peopleChangeable, saving.isEmpty else { return }
        saving.insert("delete")
        reload()
        let attempt = Analytics.shared.configStarted(.teamDelete, on: .teamDeleteConfirm)
        Task { @MainActor [weak self] in
            do {
                try await self?.session.client.deleteTeam(team)
                attempt.succeeded()
                self?.leave()
            } catch {
                attempt.ended(error)
                guard let self else { return }
                saving.remove("delete")
                directory.reread()
                reload()
                refused(Strings.Teams.notDeleted, error, missing: Strings.Teams.missing)
            }
        }
    }

    private func write(_ key: String, _ action: AnalyticsEvent.ConfigAction, failure: String,
                       _ change: @escaping @Sendable (AgentClient, String) async throws -> TeamPage) {
        saving.insert(key)
        reload()
        let client = session.client, teamId = teamId
        let attempt = Analytics.shared.configStarted(action, on: .team)
        Task { @MainActor [weak self] in
            do {
                let page = try await change(client, teamId)
                attempt.succeeded()
                self?.directory.settle(page)
            } catch {
                attempt.ended(error)
                self?.refused(failure, error, missing: Strings.Teams.missing)
                self?.directory.reread()
            }
            self?.saving.remove(key)
            self?.reload()
        }
    }
}

/// Add People: the server's people not in the team yet, a tap checking
/// each; Add, in the bar, puts them in and goes back.
final class TeamAddPeopleViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .teamAddMember }

    private weak var teamPage: TeamViewController?
    private let candidates: [MemberRow]
    private let users: [String: TeamUser]
    private let faces: Faces
    private(set) var chosen: [String] = []
    private var adding = false

    init(page: TeamViewController, team: Team, candidates: [MemberRow], users: [String: TeamUser], images: Images) {
        teamPage = page
        self.candidates = candidates
        self.users = users
        faces = Faces(images: images)
        super.init(title: Strings.Teams.addPeople)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        faces.changed = { [weak self] in self?.reload() }
        view.accessibilityIdentifier = "team-add-people"
        updateBar()
    }

    private func updateBar() {
        if adding {
            navigationItem.rightBarButtonItem = UIBarButtonItem(customView: DirectoryPageViewController.spinner())
            return
        }
        let item = UIBarButtonItem(title: Strings.Teams.add(chosen.count), style: .done, target: self, action: #selector(add))
        item.isEnabled = !chosen.isEmpty
        item.accessibilityIdentifier = "team-add-people-done"
        navigationItem.rightBarButtonItem = item
    }

    override func makeRows() -> [[SettingsRow]] {
        var rows = candidates.map { member -> SettingsRow in
            var row = DirectoryPageViewController.personRow(id: "candidate-\(member.accountId)", userId: member.userId, seed: member.accountId, name: member.name,
                                                            me: member.isMe, users: users, faces: faces)
            row.subtitle = Strings.Members.standing(owner: member.owner, teams: member.teams)
            let picked = chosen.contains(member.accountId)
            if picked { row.valueView = DirectoryPageViewController.checkmark() }
            row.spoken = Strings.Teams.choice(member.name ?? Strings.Members.noName, picked: picked)
            if !adding { row.action = { [weak self] in self?.choose(member.accountId) } }
            return row
        }
        if rows.isEmpty {
            var none = SettingsRow(id: "candidates-none", title: Strings.Teams.everyoneIn, accessory: .none)
            none.dimmed = true
            rows = [none]
        }
        return [rows]
    }

    func choose(_ accountId: String) {
        if let index = chosen.firstIndex(of: accountId) { chosen.remove(at: index) } else { chosen.append(accountId) }
        updateBar()
        reload()
    }

    @objc func add() {
        guard !chosen.isEmpty, !adding, let page = teamPage else { return }
        Analytics.shared.controlUsed(.teamAddMember, on: .teamAddMember)
        adding = true
        updateBar()
        reload()
        Task { @MainActor [weak self] in
            guard let self else { return }
            // Backing out stops what wasn't sent yet.
            let done = await page.add(chosen) { [weak self] in self?.navigationController != nil }
            adding = false
            if done, navigationController?.topViewController === self { navigationController?.popViewController(animated: true) }
            else { updateBar(); reload() }
        }
    }
}
#endif
