import Foundation

// ChatGPT's sign-in on Happy Cloud: one button, OpenAI's page over the
// app, and a system alert when it didn't finish. Shared with Android.
extension Strings {
    enum ChatGPTSignIn {
        static var button: String { L.native_chatGPTSignIn_button }
        static var noPort: String { L.native_chatGPTSignIn_noPort }
        static var failed: String { L.native_chatGPTSignIn_failed }
        static var expired: String { L.native_chatGPTSignIn_expired }
        static var notMatched: String { L.native_chatGPTSignIn_notMatched }
    }
}
