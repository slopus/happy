import HappyCore

extension Strings {
    /// Approving Happy Desktop's sign-in to Happy Cloud from this phone
    /// (`DesktopSignInViewController`). Every title fits one line on the
    /// smallest phone, so the step's states sit in the same places.
    enum DesktopSignIn {
        static let title = "Approve sign-in?"
        /// While the request is read.
        static let checking = "Checking this code…"
        static let body = "Only approve if you’re signing in to Happy Desktop on this computer."
        static let approve = "Approve"
        /// The card's rows.
        static let computer = "Computer"
        static let account = "Account"
        static let server = "Server"
        /// The account row's action, and the way on where an account can't approve.
        static let change = "Use another account"
        static let choose = "Choose an account"
        /// The chooser's way to an account this phone doesn't have yet.
        static let another = "Sign in with another account"
        static let approved = "Sign-in approved"
        static let done = "Continue in Happy Desktop on your computer."
        static let finish = "Done"
        static let retry = "Try again"
        static func failed(_ failure: HappyCore.DesktopSignIn.Failure) -> String {
            switch failure {
            case .invalid, .expired: "Code no longer valid"
            case .signInRequired, .forbidden: "No access"
            case .rateLimited: "Too many attempts"
            case .unavailable: "Couldn’t connect"
            }
        }
        static func reason(_ failure: HappyCore.DesktopSignIn.Failure) -> String {
            switch failure {
            case .invalid, .expired: "It expired or was already used. Scan a new code from Happy Desktop."
            case .signInRequired, .forbidden: "This account can’t sign in on this server. Try another account."
            case .rateLimited: "Wait a moment, then try again."
            case .unavailable: "Check your connection and try again."
            }
        }
    }
}
