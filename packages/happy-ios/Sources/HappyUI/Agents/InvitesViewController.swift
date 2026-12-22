#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The invites sheet, from Members' Invites button: inviting someone by
/// email or making a link, into the teams Joins As chose; then the
/// pending invites, a tap offering to email one again or revoke it, and
/// the past ones (accepted, expired, revoked, used up). A link is shown
/// once, as it was made, to share before the sheet closes.
final class InvitesViewController: DirectoryPageViewController, UITextFieldDelegate {
    override var analyticsScreen: AnalyticsEvent.Screen? { .teamInvites }

    enum Notice: Equatable {
        case sent(String)
        case emailFailed(String, TeamInvite)
        case link(TeamInvite)
        case refused(String)

        /// The invite whose link it shows.
        var invite: String? {
            switch self {
            case .emailFailed(_, let invite), .link(let invite): invite.id
            case .sent, .refused: nil
            }
        }
    }

    let emailField = UITextField()
    /// Who joins as what: custom team IDs and the owner flag, as chosen.
    private var chosen = Grant()
    private(set) var sending: Bool? = nil
    private(set) var notice: Notice?
    /// Invites being revoked or sent again.
    private(set) var busy: Set<String> = []

    struct Grant: Equatable {
        var teams: [String] = []
        var owner = false
    }

    /// What the next invite gives: what was chosen, kept to what the reader
    /// may still give, as their permissions or the teams may have changed.
    var grant: Grant {
        let teams = directory.teams ?? []
        return Grant(teams: chosen.teams.filter { id in teams.contains { $0.id == id && mayGive($0, among: teams) } }, owner: isOwner && chosen.owner)
    }

    static func present(session: Session, from controller: UIViewController) {
        let invites = InvitesViewController(session: session)
        let navigation = UINavigationController(rootViewController: invites)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .pageSheet
        navigation.sheetPresentationController?.detents = [.large()]
        navigation.sheetPresentationController?.prefersGrabberVisible = true
        controller.present(navigation, animated: true)
    }

    init(session: Session) {
        super.init(session: session, page: .invites, title: Strings.Invites.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "invites"
        scroll.keyboardDismissMode = .interactive
        let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            Analytics.shared.controlUsed(.close, on: .teamInvites)
            self?.dismiss(animated: true)
        })
        close.accessibilityIdentifier = "invites-close"
        navigationItem.rightBarButtonItem = close
        emailField.font = SettingsCardView.RowView.titleFont
        emailField.textColor = UIColor(Palette.settingsText)
        emailField.tintColor = UIColor(Palette.settingsPrimary)
        emailField.placeholder = Strings.Invites.emailPlaceholder
        emailField.keyboardType = .emailAddress
        emailField.textContentType = .emailAddress
        emailField.autocapitalizationType = .none
        emailField.autocorrectionType = .no
        emailField.spellCheckingType = .no
        emailField.clearButtonMode = .whileEditing
        emailField.returnKeyType = .send
        emailField.accessibilityIdentifier = "invites-email"
        emailField.accessibilityLabel = Strings.Invites.emailLabel
        emailField.delegate = self
        emailField.addTarget(self, action: #selector(edited), for: .editingChanged)
        scroll.addSubview(emailField)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        emailField.frame = titleFrame("invites-email") ?? .zero
    }

    private var email: String { (emailField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    @objc private func edited() {
        if case .refused = notice { notice = nil }
        reload()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if EmailAddress.looksValid(email) { send(email: email) }
        return false
    }

    // MARK: Rows

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Invites
        guard managesMembers else {
            var row = SettingsRow(id: "invites-denied", title: Text.notAllowed, accessory: .none)
            row.dimmed = true
            return [[row]]
        }
        var cards: [[SettingsRow]] = []
        let teams = directory.teams ?? []

        var field = SettingsRow(id: "invites-email", title: "", accessory: .none, action: { [weak self] in self?.emailField.becomeFirstResponder() })
        field.header = Text.byEmail
        var send = SettingsRow(id: "invites-send", title: Text.send, icon: ("mail-outline", .action), accessory: .none)
        if sending == true { send.valueView = Self.spinner() }
        else if EmailAddress.looksValid(email), sending == nil { send.action = { [weak self] in self.map { $0.send(email: $0.email) } } }
        else { send.dimmed = true }
        var link = SettingsRow(id: "invites-link", title: Text.link, icon: ("link-outline", .action), accessory: .none)
        if sending == false { link.valueView = Self.spinner() }
        else if sending == nil { link.action = { [weak self] in self?.send(email: nil) } }
        else { link.dimmed = true }
        link.footer = noticeLine ?? Text.idle
        // Who they join as goes for both ways in, so it heads the second card.
        let joins = SettingsRow(id: "invites-joins-as", title: Text.joinsAs, icon: ("people-outline", .purple), value: grantText(teams), action: { [weak self] in self?.chooseGrant() })
        cards.append([field, send])
        cards.append([joins, link])

        if case .link(let invite) = notice, let url = invite.link {
            cards.append([shareRow(url, title: Text.inviteLink, footer: Text.linkNote)])
        } else if case .emailFailed(_, let invite) = notice, let url = invite.link {
            cards.append([shareRow(url, title: Text.shareLink, footer: Text.emailFailedNote)])
        }

        if let status = statusCard(loading: Text.loading, failed: Text.failed, notAllowed: Text.notAllowed) { cards.append(status) }
        guard let invites = directory.invites else { return cards }
        // Oldest first, so a new invite lands at the end and none moves.
        var pending = invites.filter { $0.stage == .pending }.reversed().map { row($0, teams: teams) }
        if pending.isEmpty {
            var none = SettingsRow(id: "invites-none", title: Text.noPending, accessory: .none)
            none.dimmed = true
            pending = [none]
        }
        pending[0].header = Text.pending
        cards.append(pending)
        var past = invites.filter { $0.stage != .pending }.map { row($0, teams: teams) }
        if !past.isEmpty {
            past[0].header = Text.past
            cards.append(past)
        }
        return cards
    }

    /// "Member", "Design, Finance" or "Owner".
    private func grantText(_ teams: [Team]) -> String {
        let names = grant.teams.map { id in teams.first { $0.id == id }?.name ?? id }
        return Strings.Members.standing(owner: grant.owner, teams: names)
    }

    private var noticeLine: String? {
        switch notice {
        case .sent(let email): Strings.Invites.sentTo(email)
        case .emailFailed(let email, _): Strings.Invites.couldntEmail(email)
        case .refused(let message): message
        case .link, nil: nil
        }
    }

    private func shareRow(_ url: String, title: String, footer: String) -> SettingsRow {
        var row = SettingsRow(id: "invites-share", title: title, icon: ("share-outline", .action), accessory: .none, action: { [weak self] in self?.share(url) })
        row.subtitle = url
        row.footer = footer
        return row
    }

    private func row(_ invite: ServerInvite, teams: [Team]) -> SettingsRow {
        typealias Text = Strings.Invites
        let names = invite.teams.map { id in teams.first { $0.id == id }?.name ?? id }
        let failed = invite.stage == .pending && invite.emailFailed
        let icon: (String, SettingsRow.Tile) = invite.isLink ? ("link-outline", .teal) : failed ? ("warning-outline", .red) : ("mail-outline", .blue)
        var row = SettingsRow(id: "invite-\(invite.id)", title: invite.email ?? Text.inviteLink, icon: icon, accessory: .none)
        row.subtitle = Self.detail(invite, teams: names)
        row.subtitleCutsTail = true
        if invite.stage != .pending {
            row.value = Text.status(invite.status)
        } else if busy.contains(invite.id) {
            row.valueView = Self.spinner()
        } else {
            row.accessory = .chevron
            row.action = { [weak self] in self?.offer(invite) }
        }
        return row
    }

    /// "Contractors · Sent yesterday · Expires in 6 days", as desktop's
    /// rows read.
    static func detail(_ invite: ServerInvite, teams: [String], now: Date = Date()) -> String {
        typealias Text = Strings.Invites
        let relative = RelativeDateTimeFormatter()
        relative.locale = AppLocalization.locale
        relative.dateTimeStyle = .named
        func when(_ text: String?) -> String? { ServerInvite.date(text).map { relative.localizedString(for: $0, relativeTo: now) } }
        var parts = [Strings.Members.standing(owner: invite.owner, teams: teams)]
        switch invite.stage {
        case .pending:
            // A failed email leads the line, where it is seen first.
            if invite.emailFailed { parts.insert(Text.emailFailed, at: 0) }
            if let sent = when(invite.createdAt) { parts.append(Text.sentOn(sent)) }
            if invite.isLink, let uses = invite.uses, invite.maxUses != nil || uses > 0 { parts.append(Text.uses(uses, of: invite.maxUses)) }
            if let expires = when(invite.expiresAt) { parts.append(Text.expires(expires)) }
        case .accepted:
            if let accepted = when(invite.acceptedAt) { parts.append(Text.acceptedOn(accepted)) }
        case .ended:
            if let sent = when(invite.createdAt) { parts.append(Text.sentOn(sent)) }
        }
        return parts.joined(separator: " · ")
    }

    // MARK: Acts

    func send(email: String?) {
        guard managesMembers, sending == nil else { return }
        sending = email != nil
        notice = nil
        emailField.isEnabled = false
        // A link is answered only to this call: the sheet stays until it is.
        holdOpen(true)
        reload()
        let client = session.client, grant = grant, connection = session.accountID
        let attempt = Analytics.shared.configStarted(email == nil ? .inviteLinkCreate : .inviteEmailSend, on: .teamInvites)
        Task { @MainActor [weak self] in
            do {
                let invite = try await client.invite(email: email, teams: grant.teams, owner: grant.owner)
                attempt.succeeded()
                Analytics.shared.inviteCreated(email: email != nil, owner: grant.owner, onboarding: false, connection: connection)
                guard let self else { return }
                if let email {
                    notice = invite.emailFailed ? .emailFailed(email, invite) : .sent(email)
                    emailField.text = ""
                } else {
                    notice = .link(invite)
                    if let url = invite.link, onScreen { share(url) }
                }
            } catch {
                attempt.ended(error)
                self?.notice = .refused(Self.words(error))
            }
            guard let self else { return }
            sending = nil
            emailField.isEnabled = true
            holdOpen(false)
            directory.reread()
            reload()
        }
    }

    private func holdOpen(_ held: Bool) {
        navigationController?.isModalInPresentation = held
        navigationItem.rightBarButtonItem?.isEnabled = !held
    }

    private func share(_ url: String) {
        guard let link = URL(string: url) else { return }
        let sheet = UIActivityViewController(activityItems: [link], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        present(sheet, animated: true)
    }

    private func chooseGrant() {
        let teams = directory.teams ?? []
        let custom = teams.filter { $0.kind == .custom }
        let givable = Set(custom.filter { mayGive($0, among: teams) }.map(\.id))
        let chooser = InviteGrantViewController(teams: custom, givable: givable, grant: grant, mayGiveOwner: isOwner) { [weak self] grant in
            self?.chosen = grant
            self?.reload()
        }
        navigationController?.pushViewController(chooser, animated: true)
    }

    /// A pending invite's acts: email it again, or revoke it.
    private func offer(_ invite: ServerInvite) {
        typealias Text = Strings.Invites
        let sheet = UIAlertController(title: invite.email ?? Text.inviteLink, message: Self.detail(invite, teams: []), preferredStyle: .actionSheet)
        // The server refuses an owner invite's email from a non-owner, and
        // any within a minute of the last.
        if !invite.isLink, !invite.owner || isOwner {
            let resend = UIAlertAction(title: Text.resend, style: .default) { [weak self] _ in
                Analytics.shared.controlUsed(.inviteSendEmail, on: .teamInvites)
                self?.resend(invite)
            }
            resend.isEnabled = invite.resendable()
            sheet.addAction(resend)
        }
        sheet.addAction(UIAlertAction(title: Text.revoke, style: .destructive) { [weak self] _ in
            Analytics.shared.controlUsed(.inviteRevoke, on: .teamInvites)
            self?.confirmRevoke(invite)
        })
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { _ in Analytics.shared.controlUsed(.cancel, on: .teamInvites) })
        present(sheet: sheet, at: "invite-\(invite.id)")
    }

    private func confirmRevoke(_ invite: ServerInvite) {
        typealias Text = Strings.Invites
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Text.revokeTitle, Text.revokeMessage(invite.email), confirmTitle: Text.revokeAction, destructive: true, on: self,
                                                 dialog: .inviteRevokeConfirm) else { return }
            // Accepted, expired or revoked elsewhere while it was asked: the list says so.
            guard directory.invites?.first(where: { $0.id == invite.id })?.stage == .pending else { return reload() }
            revoke(invite)
        }
    }

    func revoke(_ invite: ServerInvite) {
        act(invite, .inviteRevoke, on: .inviteRevokeConfirm, failure: Strings.Invites.notRevoked) { client in
            try await client.revokeInvite(invite.id)
            // Its link, if shown, no longer works.
            return { controller in if controller.notice?.invite == invite.id { controller.notice = nil } }
        }
    }

    func resend(_ invite: ServerInvite) {
        act(invite, .inviteEmailSend, on: .teamInvites, failure: Strings.Invites.notSent) { client in
            let sent = try await client.resendInvite(invite.id)
            return { controller in controller.notice = sent.emailFailed ? .emailFailed(invite.email ?? "", sent) : .sent(invite.email ?? "") }
        }
    }

    private func act(_ invite: ServerInvite, _ action: AnalyticsEvent.ConfigAction, on screen: AnalyticsEvent.Screen, failure: String,
                     _ change: @escaping @Sendable (AgentClient) async throws -> @MainActor @Sendable (InvitesViewController) -> Void) {
        guard managesMembers, busy.insert(invite.id).inserted else { return }
        reload()
        let client = session.client
        let attempt = Analytics.shared.configStarted(action, on: screen)
        Task { @MainActor [weak self] in
            do {
                let apply = try await change(client)
                attempt.succeeded()
                if let self { apply(self) }
            } catch {
                attempt.ended(error)
                self?.refused(failure, error)
            }
            self?.busy.remove(invite.id)
            self?.directory.reread()
            self?.reload()
        }
    }
}

/// Joins As: whether an invite makes an owner, which only an owner may
/// give, and the server's own teams it puts them in. Everyone is in
/// Members, which needs no choosing.
final class InviteGrantViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .inviteCreate }

    private let teams: [Team]
    /// The teams the reader may give: none giving what they don't hold.
    private let givable: Set<String>
    private var grant: InvitesViewController.Grant
    private let mayGiveOwner: Bool
    private let changed: (InvitesViewController.Grant) -> Void

    init(teams: [Team], givable: Set<String>, grant: InvitesViewController.Grant, mayGiveOwner: Bool, changed: @escaping (InvitesViewController.Grant) -> Void) {
        self.teams = teams
        self.givable = givable
        self.grant = grant
        self.mayGiveOwner = mayGiveOwner
        self.changed = changed
        super.init(title: Strings.Invites.joinsAs)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "invite-grant"
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Members
        var owner = SettingsRow(id: "grant-owner", title: Text.owner, icon: ("shield-checkmark-outline", .orange), accessory: .toggle, isOn: grant.owner)
        if mayGiveOwner {
            owner.toggled = { [weak self] on in self?.update { $0.owner = on } }
        } else {
            owner.dimmed = true
        }
        owner.footer = mayGiveOwner ? Text.makeOwnerMessage : Strings.Invites.ownerOnly
        var rows = teams.map { team -> SettingsRow in
            var row = SettingsRow(id: "grant-team-\(team.id)", title: team.name, icon: DirectoryPageViewController.teamIcon(team), accessory: .none)
            row.subtitle = team.memberCount.map(Strings.Teams.people)
            if givable.contains(team.id) {
                row.action = { [weak self] in self?.update { grant in
                    if let index = grant.teams.firstIndex(of: team.id) { grant.teams.remove(at: index) } else { grant.teams.append(team.id) }
                } }
            } else {
                row.dimmed = true
                row.subtitle = Strings.Teams.notHeld
            }
            if grant.teams.contains(team.id) { row.valueView = DirectoryPageViewController.checkmark() }
            row.spoken = Strings.Teams.choice(team.name, picked: grant.teams.contains(team.id))
            return row
        }
        if rows.isEmpty {
            var none = SettingsRow(id: "grant-no-teams", title: Strings.Teams.none, accessory: .none)
            none.dimmed = true
            rows = [none]
        }
        rows[0].header = Strings.Teams.title
        rows[rows.count - 1].footer = Text.teamsNote
        return [[owner], rows]
    }

    private func update(_ change: (inout InvitesViewController.Grant) -> Void) {
        change(&grant)
        changed(grant)
    }
}
#endif
