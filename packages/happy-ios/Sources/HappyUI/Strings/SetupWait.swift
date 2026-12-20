import HappyCore

extension Strings {
    /// A computer paired a moment ago that is still being set up there
    /// (`SetupWait`): onboarding's notice over its home, in Android's words.
    enum SetupWait {
        static var title: String { L.native_setupWait_title }
        static var body: String { L.native_setupWait_body }
        /// Home, whatever the computer says.
        static var openAnyway: String { L.native_setupWait_openAnyway }
    }
}
