import HappyCore

extension Strings {
    /// Pair self hosted agent and Setup desktop app, and their picture of
    /// Happy Desktop. Happy Desktop's own button names stay as Desktop says
    /// them. English only, as the first screen's are.
    enum PairMyComputer {
        static let titleLocal = "Pair self hosted agent"
        /// A Happy Cloud server's last step on the phone, after its walk.
        static let titleCloud = "Setup desktop app"
        /// The first step: its prefix, then the site as a link.
        static let downloadPrefix = "On your computer, download Happy from "
        static let installLocal = "Install and open Happy. Keep Self Hosted selected, then click the button shown below."
        static let installCloud = "Install and open Happy, then click the button shown below."
        static let hintLocal = "Connect your AI or skip ahead to the QR code."
        static let hintCloud = "A QR code will appear on your computer."

        /// The picture of Happy Desktop's welcome, and its buttons' words there.
        static let previewCaption = "Happy Desktop"
        static let desktopLocal = "Self Hosted"
        static let desktopCloud = "Cloud"
        static let selfHost = "Self host on this computer"
        static let resume = "Resume mobile onboarding"
        static func previewLabel(_ button: String) -> String { "Happy Desktop preview: the \(button) button" }
        /// Setup desktop app's way past it: the server opens.
        static let skip = "Skip for now"
    }

    /// Approving Happy Desktop's Happy Cloud sign-in from this phone
    /// (`DesktopSignInViewController`), after comparing the emoji.
    enum DesktopSignIn {
        static let checking = "Checking the code…"
        static func heading(computer: String, server: String) -> String { "Sign \(computer) in to \(server)" }
        static let hint = "Only approve if all four match."
        static let approving = "Signing your computer in…"
        static let close = "Close"
        static let choose = "Approve with which account?"
        static let noAccountTitle = "Not signed in"
        static let noAccount = "Sign in to Happy Cloud on this phone first, then scan the code on your computer again."
        static let mismatch = "Nothing was approved. If you didn’t start this on your own computer, ignore its code."
        static func failed(_ failure: HappyCore.DesktopSignIn.Failure) -> String {
            switch failure {
            case .expired: "The code expired or was already used. Show a new code in Happy on your computer and scan it."
            case .invalid: "This code can’t be used. Show a new code in Happy on your computer and scan it."
            case .signInRequired, .forbidden: "This account can’t approve sign-ins on this server. Sign in again on this phone and try once more."
            case .rateLimited: "Too many attempts. Wait a moment, then scan the code again."
            case .unavailable: "Happy Cloud can’t be reached. Check your connection and scan the code again."
            case .unconfirmed: "Your computer may already be signed in. Check it: if it still shows the code, scan it again."
            }
        }
    }
}
