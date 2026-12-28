import Foundation

extension Strings {
    /// The first screen. Not in happy-app's catalogs; English only, as
    /// Android's are.
    public enum Start {
        public static let logo = "Happy"
        public static var button: String { L.native_start_button }
        public static var more: String { L.native_start_more }
        /// Connect's way out, at the top left.
        public static var close: String { L.native_start_close }
        public static var enterLink: String { L.native_start_enterLink }
        public static var enterLinkTitle: String { L.native_start_enterLinkTitle }
        public static var enterLinkMessage: String { AccountKind.enterLinkMessage }
        /// A slide's animation, as desktop's deck labels its replay (WelcomeDeck.tsx).
        public static func replay(_ title: String) -> String { L.native_start_replay(title: title) }

        /// The screen after Start (Kirill's words): where desktop offers
        /// this phone its code, during its onboarding or later in its
        /// settings, and where to get it. Desktop's own names for the two.
        public static var installChoose: String { L.native_start_installChoose }
        public static var installSettings: String { L.native_start_installSettings }
        public static var installDownloadPrefix: String { L.native_start_installDownloadPrefix }

        /// The toggle over Start: where the agents run, and Start's words
        /// for each (the next step it opens).
        public static var toggleSelfHosted: String { L.native_start_toggleSelfHosted }
        public static var toggleCloud: String { L.native_start_toggleCloud }
        /// The tag on the toggle's Cloud.
        public static var cloudTag: String { L.native_start_cloudTag }
        /// Happy Cloud's tag while a server of this phone's waits on the waitlist.
        public static var cloudTagWaitlist: String { L.native_start_cloudTagWaitlist }
        public static var cloudAction: String { L.native_start_cloudAction }
        public static var computerAction: String { L.native_start_computerAction }
        /// Between Start and Scan QR code, faint: either way in will do.
        public static var or: String { L.native_start_or }
        /// Open Happy on your computer's way on without one: setup on this phone.
        public static var noComputer: String { L.native_start_noComputer }
        /// The sign-in between the intro and the computer.
        public static var signUpTitle: String { L.native_start_signUpTitle }
        public static var signUpBody: String { L.native_start_signUpBody }
        /// Open Happy on your computer's two steps, for Local and Happy
        /// Cloud alike: both end in a code this phone scans. The first ends
        /// in the site, a link.
        public static var stepDownloadPrefix: String { L.native_start_stepDownloadPrefix }
        public static var stepFollow: String { L.native_start_stepFollow }

        /// happy-desktop's welcome deck (happy-desktop-app
        /// sources/onboarding/happyAgentWelcomeSlides.ts): its titles as
        /// they are, each line cut down to its first words for a phone.
        /// "Secure and compliant" is left out, as desktop left it out
        /// (its "No telemetry" no longer holds), and "harness" reads "app"
        /// (Steve). No-break spaces hold each short sentence of a title
        /// together, so a title breaks only between them.
        public static var slides: [(title: String, body: String)] { [
            (L.native_start_text, L.native_start_text_2),
            (L.native_start_text_3, L.native_start_text_4),
            // A word joiner keeps the dash on review's line.
            (L.native_start_text_5, L.native_start_text_6),
            (L.native_start_text_7, L.native_start_text_8),
        ] }
    }
}
