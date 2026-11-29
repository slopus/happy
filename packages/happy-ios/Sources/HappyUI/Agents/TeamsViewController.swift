#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Settings › Teams on a Happy Cloud server: Owners and Members, built
/// in, then the server's own by name, each with how many people it has,
/// what it gives and which teams it holds or sits inside; New Team for
/// those who may manage teams. A team opens its page.
final class TeamsViewController: DirectoryPageViewController {
    static func offered(_ session: Session) -> Bool { session.isCloud }

    private var creating = false

    init(session: Session) {
        super.init(session: session, page: .teams, title: Strings.Teams.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "teams"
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
        return row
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
                                                            keyboard: .default, capitalization: .words, confirmTitle: Strings.Teams.create, on: self) else { return }
            let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { return }
            creating = true
            reload()
            do {
                let team = try await session.client.createTeam(name: name)
                creating = false
                directory.refresh()
                reload()
                navigationController?.pushViewController(TeamViewController(session: session, team: team), animated: true)
            } catch {
                creating = false
                reload()
                Alerts.show(Strings.Teams.notSaved, Self.words(error), on: self)
            }
        }
    }
}

/// One team's page: its mark, name and what it is; Rename for a custom
/// team, for those who may manage teams; its people, each directly in it
/// or through a team inside it, a tap offering their profile and, for one
/// directly in a custom team, taking them out; Add People; the teams
/// inside it; and Delete Team. Owners and Members change with the
/// server's people, so their page only reads.
final class TeamViewController: DirectoryPageViewController {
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
    private var changeable: Bool { managesTeams && !team.builtIn }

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
        var headCard = [head]
        if changeable {
            var rename = SettingsRow(id: "team-rename", title: Text.rename, icon: ("create-outline", .action), accessory: .none)
            if saving.contains("rename") { rename.valueView = Self.spinner() }
            else { rename.action = { [weak self] in self?.askRename() } }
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
            } else if person.userId != nil || (changeable && direct) {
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
        if changeable, directory.members != nil {
            rows.append(SettingsRow(id: "team-add-people", title: Text.addPeople, icon: ("person-add-outline", .action), accessory: .none, action: { [weak self] in self?.addPeople() }))
        }
        rows[0].header = Text.people
        rows[rows.count - 1].footer = Text.peopleNote(team.kind)
        cards.append(rows)

        if !page.team.teams.isEmpty {
            var inside = page.team.teams.map { id -> SettingsRow in
                let nested = directory.teams?.first { $0.id == id }
                var row = SettingsRow(id: "team-inside-\(id)", title: nested?.name ?? id, icon: nested.map(Self.teamIcon) ?? ("people-outline", .gray), accessory: .none)
                row.subtitle = nested?.memberCount.map(Text.people)
                return row
            }
            inside[0].header = Text.teamsInside
            inside[inside.count - 1].footer = Text.teamsInsideNote
            cards.append(inside)
        }

        if changeable {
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
        let canTakeOut = changeable && direct
        if !canTakeOut, let userId = person.userId { return openProfile(userId: userId, name: person.name) }
        let name = person.userId.flatMap { directory.users[$0]?.name } ?? person.name ?? Strings.Members.noName
        let sheet = UIAlertController(title: name, message: nil, preferredStyle: .actionSheet)
        if let userId = person.userId {
            sheet.addAction(UIAlertAction(title: Strings.Members.viewProfile, style: .default) { [weak self] _ in self?.openProfile(userId: userId, name: person.name) })
        }
        sheet.addAction(UIAlertAction(title: Text.takeOut(of: team.name), style: .destructive) { [weak self] _ in self?.takeOut(person.accountId) })
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        present(sheet, animated: true)
    }

    func takeOut(_ accountId: String) {
        guard changeable else { return }
        write("person-\(accountId)", failure: Strings.Teams.notSaved) { client, teamId in
            try await client.setPerson(accountId, in: teamId, false)
        }
    }

    private func addPeople() {
        guard changeable, let members = directory.members, let page = directory.team else { return }
        let inside = Set(page.members.map(\.accountId))
        let candidates = MemberRow.rows(members.filter { !inside.contains($0.accountId) }, teams: directory.teams ?? [], users: directory.users, me: me)
        let picker = TeamAddPeopleViewController(page: self, team: team, candidates: candidates, users: directory.users, images: session.images)
        navigationController?.pushViewController(picker, animated: true)
    }

    /// Puts each of `accountIds` in the team, one after another; stops at
    /// the first refusal, which it says.
    func add(_ accountIds: [String]) async -> Bool {
        let client = session.client, teamId = teamId
        for accountId in accountIds {
            do {
                directory.settle(try await client.setPerson(accountId, in: teamId, true))
            } catch {
                directory.refresh()
                Alerts.show(Strings.Teams.notAdded, Self.words(error), on: navigationController?.topViewController ?? self)
                return false
            }
        }
        directory.refresh()
        return true
    }

    // MARK: The team

    private func askRename() {
        typealias Text = Strings.Teams
        Task { @MainActor [weak self] in
            guard let self, let typed = await Alerts.prompt(Text.renameTitle, nil, placeholder: Text.namePlaceholder, text: team.name, keyboard: .default,
                                                            capitalization: .words, confirmTitle: Text.save, on: self) else { return }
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
        Task { @MainActor [weak self] in
            do {
                _ = try await self?.session.client.renameTeam(team, to: name)
            } catch {
                if let self { Alerts.show(Strings.Teams.notSaved, Self.words(error), on: self) }
            }
            self?.saving.remove("rename")
            self?.directory.refresh()
            self?.reload()
        }
    }

    private func confirmDelete() {
        typealias Text = Strings.Teams
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Text.deleteTitle(team.name), Text.deleteMessage, confirmTitle: Text.delete, destructive: true, on: self) else { return }
            delete()
        }
    }

    func delete() {
        guard changeable, saving.isEmpty else { return }
        let team = team
        saving.insert("delete")
        reload()
        Task { @MainActor [weak self] in
            do {
                try await self?.session.client.deleteTeam(team)
                self?.navigationController?.popViewController(animated: true)
            } catch {
                guard let self else { return }
                saving.remove("delete")
                directory.refresh()
                reload()
                Alerts.show(Strings.Teams.notDeleted, Self.words(error), on: self)
            }
        }
    }

    private func write(_ key: String, failure: String, _ change: @escaping @Sendable (AgentClient, String) async throws -> TeamPage) {
        saving.insert(key)
        reload()
        let client = session.client, teamId = teamId
        Task { @MainActor [weak self] in
            do {
                let page = try await change(client, teamId)
                self?.directory.settle(page)
            } catch {
                if let self { Alerts.show(failure, Self.words(error), on: self) }
            }
            self?.saving.remove(key)
            self?.directory.refresh()
            self?.reload()
        }
    }
}

/// Add People: the server's people not in the team yet, a tap checking
/// each; Add, in the bar, puts them in and goes back.
final class TeamAddPeopleViewController: SettingsPageViewController {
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
            if chosen.contains(member.accountId) { row.valueView = DirectoryPageViewController.checkmark() }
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
    }

    @objc func add() {
        guard !chosen.isEmpty, !adding, let page = teamPage else { return }
        adding = true
        updateBar()
        reload()
        Task { @MainActor [weak self] in
            guard let self else { return }
            let done = await page.add(chosen)
            adding = false
            if done { navigationController?.popViewController(animated: true) }
            else { updateBar(); reload() }
        }
    }
}
#endif
