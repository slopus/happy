import HappyCore

extension Strings {
    /// Signing a computer in from this phone (`ComputerSignInViewController`)
    /// and onboarding's Continue on your computer
    /// (`OnboardingComputerViewController`). English only, as the first
    /// screen's are.
    enum ComputerSignIn {
        static let title = "Sign in your computer"
        static let body = "Check that your computer shows the same four emoji."
        static let match = "They match"
        static let noMatch = "They don’t match"
        static let cancel = "Cancel"
        static let close = "Close"
        static let done = "Done"
        static let emojiLabel = "Verification emoji: "
        static let approving = "Signing in your computer…"
        static let doneTitle = "Finish on your computer"
        static func doneBody(_ server: String) -> String {
            "Your computer can now sign in to \(server). Confirm the account there to finish."
        }
        static let rejectedTitle = "Nothing was signed in"
        static let rejected = "The sign-in was cancelled on your computer. If you didn’t start it, you can ignore it."
        static let failedTitle = "Couldn’t sign in your computer"
        static let noServer = "Open the Happy Cloud server your computer should join on this phone, then scan its code again."

        /// The computer and what it runs, as its request names them.
        static func computer(_ computer: HappyCore.ComputerSignIn.Computer) -> String {
            "\(computer.name) · \(platform(computer.platform))"
        }

        static func platform(_ platform: HappyCore.ComputerSignIn.Platform) -> String {
            switch platform {
            case .macos: "macOS"
            case .windows: "Windows"
            case .linux: "Linux"
            case .ios: "iOS"
            case .android: "Android"
            }
        }

        static func failed(_ failure: HappyCore.ComputerSignIn.Failure, server: String) -> String {
            switch failure {
            case .claimed: "Another device scanned this code first. Show a new QR code on your computer and scan it."
            case .expired: "The code expired. Show a new QR code on your computer and scan it."
            case .cancelled: "It was cancelled on your computer. Show a new QR code there to try again."
            case .notFound: "This code can’t be used anymore. Show a new QR code on your computer and scan it."
            case .invalid: "Happy couldn’t sign in your computer. Show a new QR code on your computer and try again."
            case .unverified: "This code didn’t check out, so nothing was signed in. Show a new QR code on your computer and scan it."
            case .busy: "Happy couldn’t sign in your computer just now. Wait a moment, then show a new QR code on your computer and scan it."
            case .offline: "Happy couldn’t connect. Check your internet connection, then scan the code again."
            case .unauthorized: "This phone is no longer signed in to \(server). Sign in again, then scan the code."
            case .alreadyApproved: "This computer was already signed in by another device."
            case .forbidden: "Your account on \(server) isn’t allowed to sign in computers. Ask an owner of the server."
            case .ineligible: "This phone’s sign-in came from another device, so it can’t sign in other devices. Sign in on your computer directly."
            }
        }

        // MARK: Continue on your computer

        static let stepTitle = "Continue on your computer"
        /// With AI already linked the step is optional (Steve, 2026-12-14).
        static let stepTitleOptional = "Set up your computer"
        /// The server's name is drawn bold. The same words as Android's.
        static func stepBody(_ server: String) -> String { "Sign in to \(server) on your computer with this phone." }
        /// With nothing linked for AI: the computer sets it up.
        static func stepBodyRequired(_ server: String) -> String { "\(stepBody(server)) You’ll set up AI on your computer." }
        /// The three steps under the line, naming desktop's controls as it
        /// labels them (its welcome's Happy Cloud toggle and rainbow
        /// Continue mobile onboarding) and this step's own rainbow Scan QR
        /// code; each of `stepControls` is drawn bold where it appears.
        static let steps = [
            "Download Happy from happy.engineering on your computer and open it.",
            "Switch to Happy Cloud at the top, then click the rainbow Continue mobile onboarding button.",
            "Tap the rainbow Scan QR code button below and scan the code your computer shows.",
        ]
        static let stepControls = ["Happy Cloud", "Continue mobile onboarding", "Scan QR code"]
        static let scan = "Scan QR code"
        static let notASignInCode = "That isn’t your computer’s sign-in code. Scan the QR code Happy shows on your computer."
    }
}
