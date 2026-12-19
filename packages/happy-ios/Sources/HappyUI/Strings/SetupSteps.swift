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
                body = "Sign in once in the browser. Your agents then run on your ChatGPT plan."
                primary = "Sign in with ChatGPT"
                busy = "Signing in"
                waiting = "Waiting for ChatGPT"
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
