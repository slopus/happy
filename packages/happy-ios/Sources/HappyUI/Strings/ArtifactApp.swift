import Foundation

// An artifact that asks to run as an app (`ArtifactPageMode`) has no screen
// in happy-app; these are the words the shared app-mode contract gives it.
extension Strings {
    enum ArtifactApp {
        /// Its kind on its card, where a page says "Web page".
        static var kind: String { L.native_artifactApp_kind }
        static var open: String { L.native_artifactApp_open }
        /// The full-screen app's one way out, as VoiceOver reads it.
        static var close: String { L.native_artifactApp_close }
    }
}
