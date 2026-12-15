import HappyCore

extension Strings {
    /// A computer paired a moment ago that is still being set up there
    /// (`SetupWait`): onboarding's notice over its home, in Android's words.
    enum SetupWait {
        static let title = "Continue setup on your computer"
        static let body = "Happy will open here when setup is complete."
        /// Home, whatever the computer says: the bar's Skip, as every
        /// onboarding step's.
        static let openAnyway = "Skip"
    }
}
