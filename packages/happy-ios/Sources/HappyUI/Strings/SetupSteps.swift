import Foundation
import HappyCore

// The onboarding chat's setup step cards. English only, as the rest of
// Happy Cloud's steps are. Plain words, no cheer: a card says what the step
// is for, what one tap does, and what it came to.
extension Strings {
    enum SetupSteps {
        struct Words: Equatable {
            var title: String
            /// What the one tap does: three lines at most on a small phone.
            var body: String
            var primary: String
            /// Beside the spinner while the step works: one short word, so it never truncates.
            var busy: String
            /// Beside the primary while the step is open; nil: none.
            var secondary: String?
            /// What the secondary asks for.
            var secondaryAction: SetupStepAction
            /// Under the title.
            var status: String
            /// The foot once the step is over.
            var result: String
        }

        static let optional = "Optional"
        static let required = "Required"
        static let done = "Done"
        static let skipped = "Skipped"
        static let skip = "Skip"
        static let later = "Later"
        static let cancel = "Cancel"
        static let continued = "Continued below"
        /// A computer's step done, before the chat says what it came to.
        static func linked(_ computer: String) -> String { "Linked \(computer)" }
        /// The computer's step while the computer takes the sign-in approved for it.
        static func waitingFor(_ computer: String) -> String { "Waiting for \(computer)…" }
        /// …and once Happy Desktop has signed in with it, until it is linked.
        static func connecting(_ computer: String) -> String { "Connecting \(computer)…" }

        /// A found sign-in's name (`Claude Max`, `ChatGPT sign-in`, `OpenAI API key`).
        static func found(_ found: OnboardingGate.Found) -> String {
            switch found.kind {
            case .apiKey: return "\(found.service) API key"
            case .oauth:
                guard let plan = found.plan, !plan.isEmpty else { return "\(found.service) sign-in" }
                return "\(found.service) \(plan.prefix(1).uppercased() + plan.dropFirst())"
            }
        }
        /// Where it was found (`on Ann's Mac`).
        static func foundOn(_ found: OnboardingGate.Found) -> String { "on " + (found.computer ?? "your computer") }
        /// A found sign-in's action, and what became of it.
        static let use = "Use"
        static let imported = "Imported"
        static let retry = "Retry"
        /// Its row read out as one.
        static func foundAccessibility(_ row: FoundSignIn) -> String {
            let state = switch row.state {
            case .available: ""
            case .importing: ", importing"
            case .imported: ", imported"
            case .failed: ", couldn’t import, retry"
            }
            return found(row.found) + " " + foundOn(row.found) + state
        }
        /// The AI step while what it imported signs in.
        static func checking(_ found: OnboardingGate.Found) -> String { "Checking " + Self.found(found) + "…" }
        /// The AI step's name for what it imported before the chat says more.
        static func importedResult(_ found: OnboardingGate.Found) -> String { "Imported " + Self.found(found) }

        /// The phone's own step done: the app is here, notifications on.
        static let onThisPhone = "Notifications on for this iPhone"
        /// The person's name saved.
        static func named(_ name: String) -> String { "Saved your name, \(name)" }
        /// Their name, asked over the chat.
        static let nameTitle = "Your name"
        static let nameMessage = "How your team and your agents see you."
        static let namePlaceholder = "Name"
        static let save = "Save"
        static let nameFailed = "Couldn’t save your name. Try again."

        static func words(_ card: SetupStepCard) -> Words {
            let name: String, body: String, primary: String, busy: String, waiting: String, skippedResult: String
            var other: (String, SetupStepAction)? = card.required ? nil : (skip, .skip)
            switch card.kind {
            case .computer:
                // Its instructions are the agent's message's own (`ComputerSignIn.steps`): no title or
                // body of its own, only its actions and what it came to.
                name = ""
                body = ""
                primary = ComputerSignIn.scan
                busy = "Waiting"
                waiting = "Connecting to your computer"
                skippedResult = skipped
                if !card.required { other = (later, .skip) }
            case .inference:
                name = "AI account"
                // The provider the person named leads (Import where its sign-in was found, else
                // its own sign-in); what else was found is a tap away above it, Other under it.
                let vendor = card.focusService ?? "ChatGPT"
                if let lead = card.lead {
                    body = "Happy found \(found(lead.found)) \(foundOn(lead.found)). Use it, or pick another way."
                    primary = "Use " + found(lead.found)
                    busy = "Importing"
                    waiting = "Importing"
                } else {
                    body = card.found.isEmpty ? "Sign in once in the browser. Your agents then run on your \(vendor) plan."
                        : "Use what Happy found on your computer, or sign in with \(vendor) in the browser."
                    primary = "Sign in with " + vendor
                    busy = "Signing in"
                    waiting = "Waiting for " + vendor
                }
                skippedResult = "Connect one later in Settings."
                other = ("Other", .more)
            case .github:
                name = "GitHub"
                body = "Opens GitHub, where you choose the account and repositories agents can use."
                primary = "Connect GitHub"
                busy = "Connecting"
                waiting = "Waiting for GitHub"
                skippedResult = "Connect it later in Settings."
            case .gitlab:
                name = "GitLab"
                body = "Opens GitLab, where you sign in and approve access to your projects."
                primary = "Connect GitLab"
                busy = "Connecting"
                waiting = "Waiting for GitLab"
                skippedResult = "Connect it later in Settings."
            case .plugins:
                name = "Tools"
                body = "Opens each service to sign in. You can add more in Settings later."
                primary = "Choose tools"
                busy = "Connecting"
                waiting = "Connecting"
                skippedResult = "Add them later in Settings."
            case .teammates:
                name = "Teammates"
                body = "Makes an invite link to send. Each person joins with their own account."
                primary = "Share invite link"
                busy = "Sharing"
                waiting = "Making your link"
                skippedResult = "Invite people later from Settings."
            case .profile:
                name = "Your name"
                body = "How your team and your agents see you. Add a picture later in Settings."
                primary = "Add your name"
                busy = "Saving"
                waiting = "Saving"
                skippedResult = "Add it later in Settings."
            case .mobileApp:
                // The app is on this phone already: what is left is its notifications.
                name = "Notifications"
                body = "Happy is on this iPhone. Turn on notifications to know when an agent finishes or needs you."
                primary = "Turn on notifications"
                busy = "Turning on"
                waiting = "Turning on"
                skippedResult = "Turn them on later in Settings."
            case .paymentMethod:
                name = CloudOnboarding.cardTitle
                body = "Opens Stripe’s page to put a card on file. You won’t be charged now."
                primary = CloudOnboarding.addCard
                busy = "Waiting"
                waiting = "Finish in your browser"
                skippedResult = "Add one later in Settings."
            case .payment:
                name = CloudOnboarding.creditTitle
                body = "Pays for Happy Inference, the AI your agents use. Opens Stripe’s page; pay once, nothing renews."
                primary = card.price.map { CloudOnboarding.addCredit($0) } ?? CloudOnboarding.creditTitle
                busy = "Waiting"
                waiting = "Finish paying in your browser"
                skippedResult = "Add credit later in Settings."
            case .other(let id):
                name = id.prefix(1).uppercased() + id.dropFirst()
                body = "This step is finished in Happy Desktop or in Settings."
                primary = ""
                busy = ""
                waiting = "Working"
                skippedResult = "It’s in Settings."
            }
            switch card.phase {
            case .pending:
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: other?.0, secondaryAction: other?.1 ?? .skip,
                             status: card.required ? required : optional, result: "")
            case .waiting:
                // Their part is done: the foot says what it waits on (only the computer's step waits, and it has no status line).
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: "", result: card.note ?? waiting + "…")
            case .working:
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: cancel, secondaryAction: .cancel, status: waiting, result: "")
            case .done(let label):
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: done, result: label.isEmpty ? done : label)
            case .skipped:
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: skipped, result: skippedResult)
            case .continued:
                // The earlier of two cards for one step: what it is, and where it went on.
                return Words(title: name, body: body, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip,
                             status: card.required ? required : optional, result: continued)
            }
        }
    }
}
