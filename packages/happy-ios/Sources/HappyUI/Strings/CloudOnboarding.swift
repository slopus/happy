import Foundation
import HappyCore

// A Happy Cloud server's onboarding: the screens its gates ask for.
extension Strings {
    /// Desktop's words for each step (happy-desktop CloudOnboardingScreen.tsx
    /// and AppCloudOnboarding.tsx), but for the phone's own step, Turn on
    /// notifications, whose app is already here.
    enum CloudOnboarding {
        static let exit = "Save and exit"
        /// Out of a server whose steps block the person, to what was open before.
        static let leave = "Exit"
        static let back = "Back"
        static let skip = "Skip for now"
        static let continueAction = "Continue"
        static let checkAgain = "Check Again"
        static let couldntSkip = "Couldn’t skip this step. Try again."
        static let couldntCheck = "Couldn’t reach the server. Try again."
        /// The server, where its name isn't known yet.
        static let yourServer = "your server"
        /// Each person's own Joy, as the app labels it.
        static let joy = "Your Joy"
        /// The server's admin bot, where its row isn't read yet.
        static let chiefOfStaff = "Chief of Staff"

        /// Said on the steps that name the server and the person: nothing
        /// chosen there is final.
        static let changeLater = "You can always ask your assistant Joy to change this later."
        /// The server's name is drawn bold; Joy's sentence follows in the same paragraph.
        static func profileBody(_ server: String) -> String {
            "How your team sees you on \(server). \(changeLater)"
        }

        static let inferenceTitle = "Connect your AI"
        static let inferenceBody = "Use a plan you already pay for, or an API key."
        static let connectProvider = "Connect a Provider"
        static let inferenceNotAllowed = "You can’t connect providers here. Ask someone who manages this server."

        static let pluginsTitle = "Connect your tools"
        /// GitHub leads where the server offers it.
        static func pluginsBody(github: Bool) -> String {
            github ? "Start with GitHub, so agents can work in your team’s code." : "Plugins let agents work in the tools your team already uses."
        }
        static let setUp = "Set Up"
        static let connected = "Connected"
        static let neededPlugin = "Required"
        static let pluginsFailed = "Couldn’t read the plugins."
        static let tryAgain = "Try Again"

        static let teammatesTitle = "Invite your team"
        static func teammatesBody(_ server: String) -> String { "Everyone you invite joins \(server) as a member." }
        static let emailPlaceholder = "name@company.com"
        static let emailLabel = "Email address"
        static let sendInvite = "Invite"
        static let sent = "Invited"
        static let emailFailed = "Not sent"
        static let shareLink = "Share"
        static let inviteLink = "Invite link"
        static let inviteLinkNote = "Anyone with the link can join."
        static let shareInviteLink = "Share Invite Link"
        static let noEmail = "This server can’t send email yet. Share an invite link instead."
        static let invitesOnWeb = "This server takes invites in Happy on your computer or on the web."
        static let inviteFailed = "Couldn’t send the invite. Try again."
        static let openWeb = "Open on the Web"

        /// The phone's own step: the app is here already.
        static let notificationsTitle = "Turn on notifications"
        static let notificationsBody = "Know when an agent finishes, needs an answer, or someone mentions you, wherever you are."
        static let turnOnNotifications = "Turn On Notifications"
        static let notificationsOff = "Notifications are off for Happy. Turn them on in Settings, then come back."
        static let openSettings = "Open Settings"
        static let notificationsUnsupported = "This build of Happy can’t get this server’s notifications. Get Happy from the App Store."
        static let notificationsFailed = "Couldn’t turn on notifications. Try again."

        static let updateTitle = "Update Happy to continue"
        static let updateBody = "This server asks for a step this version of Happy can’t show. Install the latest Happy, then sign in again. You’ll pick up right here."
        static let updateAction = "Open the App Store"

        static let waitingTitle = "Waiting for your admin"
        /// "Olga", "Olga or Sam", "Olga, Sam or Ana": who the person waits on.
        static func waitingBody(_ step: String, owners: [String] = []) -> String {
            let who = switch owners.count {
            case 0: "An owner of this server"
            case 1: owners[0]
            default: owners.dropLast().joined(separator: ", ") + " or " + owners[owners.count - 1]
            }
            let next = "Let \(owners.count == 1 ? "them" : "an owner") know you’re here. This page moves on by itself once it’s done."
            return "\(who) needs to finish “\(step)” before you can start. \(next)"
        }
        static let notReadyTitle = "Almost ready"
        static func notReadyBody(_ step: String) -> String {
            "This server can’t check “\(step)” yet. There’s nothing to do here. This page moves on by itself as soon as it can."
        }

        /// A gate, as desktop's step bar names it.
        static func step(_ gate: OnboardingGate) -> String {
            switch gate.kind {
            case .profile: "Profile"
            case .inference: "AI"
            case .plugins: "Tools"
            case .computer: "Computer"
            case .teammates: "Team"
            case .mobileApp: "Phone"
            case .paymentMethod: "Payment"
            case .payment: "Credit"
            case .unknown: "More"
            }
        }
    }
}
