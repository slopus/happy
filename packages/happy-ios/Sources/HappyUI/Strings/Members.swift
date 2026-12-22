import Foundation
import HappyCore

// A Happy Cloud server's Members, Teams and invites. English only, as the
// rest of V2 is; worded as desktop's Settings › Members and Teams.
extension Strings {
    enum Members {
        static var title: String { L.native_members_title }
        static var note: String { L.native_members_note }
        static var loading: String { L.native_members_loading }
        static var failed: String { L.native_members_failed }
        static var notAllowed: String { L.native_members_notAllowed }
        static var stale: String { L.native_members_stale }
        static var noName: String { L.native_members_noName }
        static var owner: String { L.native_members_owner }
        static var member: String { L.native_members_member }
        static var notJoined: String { L.native_members_notJoined }
        static var viewProfile: String { L.native_members_viewProfile }
        static var makeOwner: String { L.native_members_makeOwner }
        static var removeOwner: String { L.native_members_removeOwner }
        static var remove: String { L.native_members_remove }
        static var actionFailed: String { L.native_members_actionFailed }
        static var lastOwner: String { L.native_members_lastOwner }
        static var changed: String { L.native_members_changed }

        /// "Owner · Design, Finance", or "Member" for someone in no team
        /// of the server's own.
        static func standing(owner: Bool, teams: [String]) -> String {
            ([owner ? Self.owner : nil, teams.isEmpty ? (owner ? nil : member) : teams.joined(separator: ", ")]).compactMap { $0 }.joined(separator: " · ")
        }

        static func removeTitle(_ name: String) -> String { L.native_members_removeTitle(name: name) }
        static var removeMessage: String { L.native_members_removeMessage }
        static var removeAction: String { L.native_members_removeAction }
        static func yourself(_ name: String) -> String { L.native_members_yourself(name: name) }
        static func joined(_ date: String) -> String { L.native_members_joined(date: date) }
        static var notAllowedChange: String { L.native_members_notAllowedChange }
        static var gone: String { L.native_members_gone }
        static var ownerOnly: String { L.native_members_ownerOnly }
        static var inTeam: String { L.native_members_inTeam }
        static var notInTeam: String { L.native_members_notInTeam }
        static var teamsNote: String { L.native_members_teamsNote }
        static var teamsLocked: String { L.native_members_teamsLocked }
        static func makeOwnerTitle(_ name: String) -> String { L.native_members_makeOwnerTitle(name: name) }
        static var makeOwnerMessage: String { L.native_members_makeOwnerMessage }
        static func removeOwnerTitle(_ name: String) -> String { L.native_members_removeOwnerTitle(name: name) }
        static var removeOwnerMessage: String { L.native_members_removeOwnerMessage }
    }

    enum Teams {
        static var title: String { L.native_teams_title }
        static var note: String { L.native_teams_note }
        static var loading: String { L.native_teams_loading }
        static var failed: String { L.native_teams_failed }
        static var teamFailed: String { L.native_teams_teamFailed }
        static var notAllowed: String { L.native_teams_notAllowed }
        static var missing: String { L.native_teams_missing }
        static var builtIn: String { L.native_teams_builtIn }
        static var notHeld: String { L.native_teams_notHeld }
        static var notHeldNote: String { L.native_teams_notHeldNote }
        /// A row a tap chooses, as VoiceOver says it.
        static func choice(_ name: String, picked: Bool) -> String { picked ? L.native_teams_choice(name: name) : name }
        static var everyone: String { L.native_teams_everyone }
        static var none: String { L.native_teams_none }
        static var newTeam: String { L.native_teams_newTeam }
        static var newTeamMessage: String { L.native_teams_newTeamMessage }
        static var namePlaceholder: String { L.native_teams_namePlaceholder }
        static var create: String { L.native_teams_create }
        static var rename: String { L.native_teams_rename }
        static var renameTitle: String { L.native_teams_renameTitle }
        static var save: String { L.native_teams_save }
        static var people: String { L.native_teams_people }
        static var addPeople: String { L.native_teams_addPeople }
        static var nobody: String { L.native_teams_nobody }
        static var everyoneIn: String { L.native_teams_everyoneIn }
        static var teamsInside: String { L.native_teams_teamsInside }
        static var teamsInsideNote: String { L.native_teams_teamsInsideNote }
        static var directly: String { L.native_teams_directly }
        static var delete: String { L.native_teams_delete }
        static var deleteNote: String { L.native_teams_deleteNote }
        static func deleteTitle(_ name: String) -> String { L.native_teams_deleteTitle(name: name) }
        static var deleteMessage: String { L.native_teams_deleteMessage }
        static var notSaved: String { L.native_teams_notSaved }
        static var notDeleted: String { L.native_teams_notDeleted }
        static var notAdded: String { L.native_teams_notAdded }
        static var everyPermission: String { L.native_teams_everyPermission }
        static func permissions(_ count: Int) -> String { count == 0 ? L.native_teams_permissions : L.native_teams_permissionCount(count: count) }
        static func holds(_ names: [String]) -> String { L.native_teams_holds(joined: "\(names.joined(separator: ", "))") }
        static func inside(_ names: [String]) -> String { L.native_teams_inside(joined: "\(names.joined(separator: ", "))") }
        static var manageLocked: String { L.native_teams_manageLocked }
        static func add(_ count: Int) -> String { count == 0 ? L.native_teams_add : L.native_teams_add_2(count: count) }
        static var builtInNote: String { L.native_teams_builtInNote }

        static func people(_ count: Int) -> String { L.native_teams_peopleCount(count: count) }
        static func through(_ teams: [String]) -> String { L.native_teams_through(joined: "\(teams.joined(separator: ", "))") }
        static func takeOut(of team: String) -> String { L.native_teams_takeOut(team: team) }

        /// Who is in it, by kind.
        static func peopleNote(_ kind: Team.Kind) -> String {
            switch kind {
            case .owners: L.native_teams_peopleNote_owners
            case .members: L.native_teams_peopleNote_members
            case .custom: L.native_teams_peopleNote_custom
            }
        }
    }

    enum Invites {
        static var title: String { L.native_invites_title }
        static var byEmail: String { L.native_invites_byEmail }
        static let emailPlaceholder = "name@company.com"
        static var emailLabel: String { L.native_invites_emailLabel }
        static var send: String { L.native_invites_send }
        static var link: String { L.native_invites_link }
        static var joinsAs: String { L.native_invites_joinsAs }
        static var idle: String { L.native_invites_idle }
        static var ownerOnly: String { L.native_invites_ownerOnly }
        static var noPending: String { L.native_invites_noPending }
        static func sentTo(_ email: String) -> String { L.native_invites_sentTo(email: email) }
        static func couldntEmail(_ email: String) -> String { L.native_invites_couldntEmail(email: email) }
        static var emailFailedNote: String { L.native_invites_emailFailedNote }
        static var emailFailed: String { L.native_invites_emailFailed }
        static func pendingCount(_ count: Int) -> String { L.native_invites_pendingCount(count: count) }
        static var revokeAction: String { L.cloudInvites_revoke }
        static var pending: String { L.native_invites_pending }
        static var past: String { L.native_invites_past }
        static var none: String { L.native_invites_none }
        static var loading: String { L.native_invites_loading }
        static var failed: String { L.native_invites_failed }
        static var notAllowed: String { L.native_invites_notAllowed }
        static var inviteLink: String { L.native_invites_inviteLink }
        static var resend: String { L.native_invites_resend }
        static var revoke: String { L.native_invites_revoke }
        static var revokeTitle: String { L.cloudInvites_revokeTitle }
        static func revokeMessage(_ email: String?) -> String {
            email.map { L.cloudInvites_revokeMessage(email: $0) } ?? L.cloudInvites_revokeLinkMessage
        }
        static var notSent: String { L.native_invites_notSent }
        static var notRevoked: String { L.native_invites_notRevoked }
        static var noEmail: String { L.native_invites_noEmail }
        static var shareLink: String { L.native_invites_shareLink }
        static var linkNote: String { L.native_invites_linkNote }

        static func status(_ status: ServerInvite.Status) -> String {
            switch status {
            case .pending: L.native_invites_status_pending
            case .accepted: L.native_invites_status_accepted
            case .expired: L.native_invites_status_expired
            case .revoked: L.native_invites_status_revoked
            case .exhausted: L.native_invites_status_exhausted
            }
        }

        static func expires(_ date: String) -> String { L.native_invites_expires(date: date) }
        static func sentOn(_ date: String) -> String { L.native_invites_sentOn(date: date) }
        static func acceptedOn(_ date: String) -> String { L.native_invites_acceptedOn(date: date) }
        static func uses(_ uses: Int, of most: Int?) -> String {
            most.map { L.native_invites_uses(uses: uses, most: $0) } ?? L.native_invites_usesCount(uses: uses)
        }
    }
}
