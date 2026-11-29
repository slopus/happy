import Foundation
import HappyCore

// A Happy Cloud server's Members, Teams and invites. English only, as the
// rest of V2 is; worded as desktop's Settings › Members and Teams.
extension Strings {
    enum Members {
        static let title = "Members"
        static let note = "Everyone who can use this server, with the teams that decide what they may do."
        static let loading = "Reading the members…"
        static let failed = "Couldn’t read the members"
        static let notAllowed = "You can’t see the members here"
        static let stale = "Showing what was last read. Tap to try again."
        static let noName = "No name yet"
        static let owner = "Owner"
        static let member = "Member"
        static let notJoined = "Hasn’t signed in yet"
        static let viewProfile = "View Profile"
        static let makeOwner = "Make Owner"
        static let removeOwner = "Remove as Owner"
        static let remove = "Remove from Server"
        static let actionFailed = "Not changed"
        static let lastOwner = "The server needs another owner first."
        static let changed = "Someone else changed this meanwhile. Check it and try again."

        /// "Owner · Design, Finance", or "Member" for someone in no team
        /// of the server's own.
        static func standing(owner: Bool, teams: [String]) -> String {
            ([owner ? Self.owner : nil, teams.isEmpty ? (owner ? nil : member) : teams.joined(separator: ", ")]).compactMap { $0 }.joined(separator: " · ")
        }

        static func removeTitle(_ name: String) -> String { "Remove \(name)?" }
        static let removeMessage = "They lose access to this server until someone invites them again."
        static let removeAction = "Remove"
        static func yourself(_ name: String) -> String { "\(name) (you)" }
        static func joined(_ date: String) -> String { "Joined \(date)" }
        static let notAllowedChange = "You can’t change this."
        static let gone = "Not on this server any more"
        static let ownerOnly = "Only an owner gives or takes the owner flag."
        static let inTeam = "in this team"
        static let notInTeam = "not in this team"
        static let teamsNote = "Everyone is in Members, which needs no choosing."
        static let teamsLocked = "Only people whose teams may manage teams can change them."
        static func makeOwnerTitle(_ name: String) -> String { "Make \(name) an owner?" }
        static let makeOwnerMessage = "Owners hold every permission and manage the server itself."
        static func removeOwnerTitle(_ name: String) -> String { "Remove \(name) as owner?" }
        static let removeOwnerMessage = "They keep what their teams give them."
    }

    enum Teams {
        static let title = "Teams"
        static let note = "A person holds every permission of each team they are in. Owners hold everything, and everyone is in Members. A team can hold other teams, whose people are then in it too."
        static let loading = "Reading the teams…"
        static let failed = "Couldn’t read the teams"
        static let teamFailed = "Couldn’t read this team"
        static let notAllowed = "You can’t see the teams here"
        static let missing = "This team was deleted"
        static let builtIn = "Built in"
        static let notHeld = "It gives what you don’t hold."
        static let notHeldNote = "It gives what you don’t hold, so you can’t change who is in it or delete it."
        /// A row a tap chooses, as VoiceOver says it.
        static func choice(_ name: String, picked: Bool) -> String { picked ? "\(name), selected" : name }
        static let everyone = "Everyone on the server"
        static let none = "No teams of the server’s own yet"
        static let newTeam = "New Team"
        static let newTeamMessage = "Its ID is made from its name. Add people once it’s made."
        static let namePlaceholder = "Design"
        static let create = "Create"
        static let rename = "Rename"
        static let renameTitle = "Rename Team"
        static let save = "Save"
        static let people = "People"
        static let addPeople = "Add People"
        static let nobody = "Nobody is in this team yet."
        static let everyoneIn = "Everyone on the server is in this team already."
        static let teamsInside = "Teams Inside"
        static let teamsInsideNote = "Everyone in these teams is in this team too, as their people change."
        static let directly = "Directly"
        static let delete = "Delete Team"
        static let deleteNote = "Its people lose what it gave them, and it leaves every team, security zone, vault and secret that lists it."
        static func deleteTitle(_ name: String) -> String { "Delete \(name)?" }
        static let deleteMessage = "Its people lose what it gave them. It leaves every team, security zone, vault and secret that lists it."
        static let notSaved = "Not saved"
        static let notDeleted = "Not deleted"
        static let notAdded = "Not added"
        static let everyPermission = "Every permission"
        static func permissions(_ count: Int) -> String { count == 0 ? "No permissions" : "\(count) \(count == 1 ? "permission" : "permissions")" }
        static func holds(_ names: [String]) -> String { "Holds \(names.joined(separator: ", "))" }
        static func inside(_ names: [String]) -> String { "Inside \(names.joined(separator: ", "))" }
        static let manageLocked = "Only people whose teams may manage teams can change them."
        static func add(_ count: Int) -> String { count == 0 ? "Add" : "Add \(count)" }
        static let builtInNote = "Owners and Members are made from the server’s people: nobody renames them, deletes them or changes who is in them."

        static func people(_ count: Int) -> String { "\(count) \(count == 1 ? "person" : "people")" }
        static func through(_ teams: [String]) -> String { "Through \(teams.joined(separator: ", "))" }
        static func takeOut(of team: String) -> String { "Take Out of \(team)" }

        /// Who is in it, by kind.
        static func peopleNote(_ kind: Team.Kind) -> String {
            switch kind {
            case .owners: "Everyone whose owner flag is set. An owner gives the flag on Members."
            case .members: "Everyone on the server. Nobody adds or takes anyone out."
            case .custom: "The people in this team, directly or through a team inside it."
            }
        }
    }

    enum Invites {
        static let title = "Invites"
        static let byEmail = "Invite by Email"
        static let emailPlaceholder = "name@company.com"
        static let emailLabel = "Email address"
        static let send = "Send Invite"
        static let link = "Create Link"
        static let joinsAs = "Joins As"
        static let idle = "Anyone holding a link can join with it. A link is shown once, so copy it before you close it."
        static let ownerOnly = "Only an owner invites an owner."
        static let noPending = "No pending invites."
        static func sentTo(_ email: String) -> String { "Sent to \(email)" }
        static func couldntEmail(_ email: String) -> String { "Couldn’t email \(email). The invite was made, but its email didn’t go out." }
        static let emailFailedNote = "Share its link instead, or send the email again from Pending."
        static let emailFailed = "Email failed"
        static func pendingCount(_ count: Int) -> String { "\(count) pending" }
        static let revokeAction = "Revoke"
        static let pending = "Pending"
        static let past = "Past"
        static let none = "No invites yet"
        static let loading = "Reading the invites…"
        static let failed = "Couldn’t read the invites"
        static let notAllowed = "You can’t invite people here"
        static let inviteLink = "Invite link"
        static let resend = "Resend Email"
        static let revoke = "Revoke Invite"
        static let revokeTitle = "Revoke this invite?"
        static func revokeMessage(_ email: String?) -> String { "\(email ?? "The link") stops working. You can invite them again later." }
        static let notSent = "Not sent"
        static let notRevoked = "Not revoked"
        static let noEmail = "This server can’t send email yet. Share an invite link instead."
        static let shareLink = "Share Link"
        static let linkNote = "Anyone with the link can join. It’s shown only now: share it before closing."

        static func status(_ status: ServerInvite.Status) -> String {
            switch status {
            case .pending: "Pending"
            case .accepted: "Accepted"
            case .expired: "Expired"
            case .revoked: "Revoked"
            case .exhausted: "Used up"
            }
        }

        static func expires(_ date: String) -> String { "Expires \(date)" }
        static func sentOn(_ date: String) -> String { "Sent \(date)" }
        static func acceptedOn(_ date: String) -> String { "Accepted \(date)" }
        static func uses(_ uses: Int, of most: Int?) -> String {
            most.map { "\(uses) of \($0) uses" } ?? "\(uses) \(uses == 1 ? "use" : "uses")"
        }
    }
}
