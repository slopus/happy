import HappyCore

extension Strings {
    /// A computer paired a moment ago that is still being set up there, or
    /// a Happy Cloud server the person chose to set up on their computer
    /// (`SetupWait`): onboarding's notice over its home, in Android's words.
    enum SetupWait {
        static let title = "Continue setup on your computer"
        static let body = "Happy will open here when setup is complete."
        /// A server's: where to finish it, on the computer.
        static func serverBody(_ handle: String) -> String {
            "Open Happy Cloud on your computer, sign in with the same account and choose \(handle). Happy will open here when setup is complete."
        }
        /// Home, whatever the computer says.
        static let openAnyway = "Open anyway"
        /// A server's way past it: its steps on the phone, as signing in here has them.
        static let onThisPhone = "Continue on this phone"
    }
}
