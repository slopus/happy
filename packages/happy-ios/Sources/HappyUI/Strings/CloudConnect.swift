import Foundation
import HappyCore

// Happy Cloud's welcome and its steps, as happy-desktop's CloudConnectScreen
// says them (happy-desktop dca9b205, packages/happy-desktop-ui/src/
// CloudConnectScreen.tsx), word for word; Android's are the same. English
// only, as the first screen's are.
extension Strings {
    enum CloudConnect {
        /// Desktop's CLOUD_SLIDES: what Happy Cloud is, then what its plan
        /// promises.
        static let slides: [(title: String, body: String)] = [
            ("Happy Cloud", "A hardened, high-performance control plane for your agents, hosted by Happy."),
            ("Built for lots of agents", "Happy Cloud helps you unlock running any number of agents, unattended."),
            ("Programmable permissions", "Decide what every agent can see and do, and keep each one isolated."),
            ("No lock-in", "Never locked into someone else's compute. Use ours or yours, and source tokens and RAM from anywhere."),
            ("Private open source", "We share every line of Happy Cloud with select customers and security companies to review."),
        ]
        static let continueAction = "Continue"
        /// Over the sign-in buttons when the account's hour-long sign-in
        /// has ended.
        static let expired = "Your Happy Cloud sign-in has ended. Sign in again."

        /// The welcome's first way in, in the words Apple's guidelines give
        /// its button.
        static let apple = "Sign in with Apple"
        /// The second, under Apple's, in the words Google's branding
        /// guidelines give it.
        static let google = "Continue with Google"
        /// The third, under Google's.
        static let github = "Sign in with GitHub"
        /// A test account's sign-in.
        static let signInTitle = "Sign in"

        /// The choice every add starts with on a phone, in the words of
        /// desktop's Welcome chooser (happy-desktop
        /// happyAgentWelcomeChoice.ts): Happy Cloud first, then Local Happy.
        static let choiceTitle = "Welcome to Happy"
        static let choiceBody = "Choose how you want to start."
        static let cloudTitle = "Happy Cloud"
        static let cloudTag = "Beta"
        static let cloudSubtitle = "Your team and its agents, in one workspace"
        static let cloudAction = "Connect to Happy Cloud"
        static let localTitle = "Local Happy"
        static let localSubtitle = "Your agents, on your own computer"
        static let localAction = "Setup Local Happy"

        /// The way the last sign-in on this phone was made, and its email,
        /// which a tap on Forget drops.
        static let lastUsed = "Last used"
        static let forget = "Forget"
        static func forgetLabel(_ email: String) -> String { "Forget \(email)" }

        /// Your servers, desktop's: the ones in the app, then the ones the
        /// account can join; creating one is desktop's alone for now.
        static let serversTitle = "Your servers"
        static let serversMessage = "Open a server or join one your account is on."
        static let serversEmpty = "Your account isn’t on a server yet. Scan or paste an invite from your team to join one."
        /// The list's way to an invite on the phone: its code scanned, or
        /// its link pasted.
        static let scanOrPasteInvite = "Scan or paste an invite"
        static let pasteInvite = "Paste invite link"
        static let pasteInviteTitle = "Paste an invite"
        static let pasteInviteMessage = "Paste the invite link your team sent you."
        static let openInvite = "Open"
        static let notAnInvite = "That isn’t a Happy Cloud invite. Scan or paste the invite your team sent you."
        static let inThisApp = "In this app"
        static let youCanJoin = "You can join"
        static func signedInAs(_ email: String) -> String { "Signed in as \(email)" }
        static let signedIn = "Signed in to Happy Cloud"
        static let useAnotherAccount = "Use another account"
        static let open = "Open"
        static func openServer(_ name: String) -> String { "Open \(name)" }
        static let join = "Join"
        static let joined = "Joined"
        static func joinServer(_ name: String) -> String { "Join \(name)" }
        static let createOwn = "Create your own"

        /// Creating a server, desktop's step 0.
        static let createTitle = "Create your server"
        static let createMessage = "Name your team’s new server. \(CloudOnboarding.changeLater)"
        static let createFirstMessage = "Name your team’s first server. \(CloudOnboarding.changeLater)"
        static let createAction = "Create"
        static let setServerPicture = "Set server avatar"
        static let changeServerPicture = "Change server avatar"
        static let serverName = "Server name"
        static let namePlaceholder = "acme"
        static let checking = "Checking…"
        static let invalidName = "3–32 lowercase letters, digits or dashes, not starting or ending with a dash."
        static func available(_ name: String) -> String { "\(HappyCore.HappyCloud.handle(name)) is available" }

        static func unavailable(_ availability: CloudAccount.Availability, name: String) -> String? {
            switch availability {
            case .available: return nil
            case .taken: return "\(HappyCore.HappyCloud.handle(name)) is taken."
            case .reserved: return "\(HappyCore.HappyCloud.handle(name)) is reserved."
            case .invalid: return invalidName
            }
        }

        static let failedTitle = "Couldn’t connect"
        /// A server's sign-in that went on past `CloudScreens.connectLimit`.
        static func timedOut(_ server: String) -> String { "\(server) didn’t answer in time. Try again, or go back to Your servers." }
        static let backToServers = "Back to Your servers"

        /// An invite link opened in the app, in desktop's words
        /// (CloudInviteScreen.tsx): while it is asked for, then what it is.
        static let inviteLoadingTitle = "Opening your invitation"
        static let inviteLoading = "Asking Happy Cloud…"
        static func inviteTitle(_ server: String) -> String { "Join \(server)" }
        static func inviteOffer(_ name: String, role: String?) -> String {
            role.map { "\(HappyCore.HappyCloud.handle(name)) · You’ll join as \($0)." } ?? HappyCore.HappyCloud.handle(name)
        }
        /// An invite that can't be taken, by why, in the words every
        /// Happy client and the web's join page use; and one for another
        /// email.
        static func inviteRefused(_ reason: CloudInviteError) -> String {
            switch reason {
            case .invalid: "Invalid invitation"
            case .expired: "Invitation expired"
            case .revoked: "Invitation revoked"
            case .exhausted: "Invitation used up"
            case .accepted: "Invitation already accepted"
            case .emailMismatch: inviteOtherEmail
            }
        }
        static let inviteOtherEmail = "Use your invited email"
        static func invitedBy(_ name: String) -> String { "\(name) invited you" }
        /// When it says when it ends.
        static func inviteExpires(_ date: Date) -> String {
            "Expires \(date.formatted(date: .abbreviated, time: .shortened))."
        }
        /// Leaves the invite as it is, as desktop's does.
        static let inviteNotNow = "Not now"
        static let inviteJoin = "Join"
        /// Join's words while the account is signed out: the tap signs in
        /// and then joins, without a second one.
        static let inviteSignIn = "Sign in to join"
        static let inviteShowServers = "Show My Servers"
        /// A refused invite's one way out while the account is signed out.
        static let inviteClose = "Close"
        /// As the web's join page says it.
        static let inviteOtherAccount = "Sign in with another email"
        static let inviteInvalid = "This invite link doesn’t work. Ask for a new one."
        static let inviteExpired = "This invite has expired. Ask for a new link."
        static let inviteRevoked = "This invite was withdrawn. Ask for a new link."
        static let inviteExhausted = "This invite has been used up. Ask for a new link."
        static let inviteAccepted = "This invite has already been accepted. If it was you, the server is in your list."
        static func inviteEmailMismatch(_ hint: String?) -> String {
            "This invite was sent to \(hint ?? "another email address"). Sign in with that email to join."
        }
        /// Every refusal, for the room its line keeps whatever it says.
        static var inviteRefusals: [String] {
            [inviteInvalid, inviteExpired, inviteRevoked, inviteExhausted, inviteAccepted, inviteEmailMismatch("m…@…")]
        }
        /// Under a refusal's title: the API's own sentence about it. The
        /// app's only where there was none to take (a link without a
        /// token asks nothing), and for another email's, which names the
        /// address the API hinted at.
        static func invite(_ refusal: CloudInviteRefusal) -> String {
            switch refusal.reason {
            case .emailMismatch(let hint): inviteEmailMismatch(hint)
            case .invalid: refusal.message ?? inviteInvalid
            case .expired: refusal.message ?? inviteExpired
            case .revoked: refusal.message ?? inviteRevoked
            case .exhausted: refusal.message ?? inviteExhausted
            case .accepted: refusal.message ?? inviteAccepted
            }
        }

        /// Create your profile, as agreed with desktop: a member's name and
        /// picture before their first server opens.
        static let profileTitle = "Create your profile"
        static func profileMessage(_ server: String) -> String { CloudOnboarding.profileBody(server) }
        static let addPhoto = "Add photo"
        static let changePhoto = "Change photo"
        static let profileNamePlaceholder = "Your name"
        /// Every way saving the name can fail; never the server's words.
        static let nameFailed = "Couldn’t save your name. Check your connection and try again."
        /// Said once the person has landed: the picture never holds them up.
        static let photoFailed = "Your photo didn’t upload. You can add it later in Settings › Profile."
    }
}
