import Foundation

// ChatGPT's sign-in on Happy Cloud: one button, OpenAI's page over the
// app, and a short line when it didn't finish. Shared with Android.
extension Strings {
    enum ChatGPTSignIn {
        static let button = "Sign in with ChatGPT"
        static let noPort = "Couldn’t start the sign-in on this phone. Try again."
        static let cancelled = "Sign-in cancelled."
        static let expired = "The sign-in expired. Try again."
        static let notMatched = "ChatGPT’s answer didn’t match this sign-in. Try again."
    }
}
