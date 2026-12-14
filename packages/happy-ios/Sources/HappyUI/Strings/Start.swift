import Foundation

extension Strings {
    /// The first screen. Not in happy-app's catalogs; English only, as
    /// Android's are.
    public enum Start {
        public static let logo = "Happy"
        public static let button = "Start"
        public static let more = "More"
        /// Connect's way out, at the top left.
        public static let close = "Close"
        public static let enterLink = "Enter link manually"
        public static let enterLinkTitle = "Enter Link"
        public static var enterLinkMessage: String { AccountKind.enterLinkMessage }
        /// A slide's animation, as desktop's deck labels its replay (WelcomeDeck.tsx).
        public static func replay(_ title: String) -> String { "Play the \(title) animation again" }

        /// The screen after Start (Kirill's words): where desktop offers
        /// this phone its code, during its onboarding or later in its
        /// settings, and where to get it. Desktop's own names for the two.
        public static let installChoose = "Choose Link\u{00A0}Mobile\u{00A0}App during onboarding."
        public static let installSettings = "Or go to Settings\u{00A0}›\u{00A0}Mobile\u{00A0}access."
        public static let installDownloadPrefix = "Download from "

        /// The toggle over Start: where the agents run, and Start's words
        /// for each (the next step it opens).
        public static let toggleSelfHosted = "Self Hosted"
        public static let toggleCloud = "Cloud"
        /// The tag on the toggle's Happy Cloud.
        public static let cloudTag = "Beta"
        /// Happy Cloud's tag while a server of this phone's waits on the waitlist.
        public static let cloudTagWaitlist = "Beta · Waitlist"
        public static let cloudAction = "Setup Happy Cloud"
        public static let computerAction = "Pair self hosted agent"
        /// Between Start and Scan QR code, faint: either way in will do.
        public static let or = "or"
        /// Open Happy on your computer's two steps, for Local and Happy
        /// Cloud alike: both end in a code this phone scans. The first ends
        /// in the site, a link.
        public static let stepDownloadPrefix = "On your computer, download Happy from "
        public static let stepFollow = "Install and open Happy. Keep Self Hosted selected, then click the button shown below."
        /// Continue on your computer's three steps (Happy Cloud): the
        /// download, Desktop's Cloud side, then the button that shows the code.
        public static let stepInstallPrefix = "On your computer, download and install Happy from "
        public static let stepSelectCloud = "Open Happy, select Cloud, then click Setup Happy Cloud."
        public static let stepContinueMobile = "Click Continue mobile onboarding, then scan the QR code it shows."
        /// Pair self hosted agent's title.
        public static let installTitle = "Pair self hosted agent"

        /// happy-desktop's welcome deck (happy-desktop-app
        /// sources/onboarding/happyAgentWelcomeSlides.ts): its titles as
        /// they are, each line cut down to its first words for a phone.
        /// "Secure and compliant" is left out, as desktop left it out
        /// (its "No telemetry" no longer holds), and "harness" reads "app"
        /// (Steve). No-break spaces hold each short sentence of a title
        /// together, so a title breaks only between them.
        public static let slides: [(title: String, body: String)] = [
            ("Any\u{00A0}model. Your\u{00A0}team. One\u{00A0}app.", "Happy integrates models, teams, and compute into one open-source app."),
            ("Natively multiplayer", "Bring your team into one session with every agent."),
            // A word joiner keeps the dash on review's line.
            ("One\u{00A0}app. Every\u{00A0}agent.", "Let Claude plan, Codex build, and Grok review\u{2060}—or run them side by side."),
            ("Yours\u{00A0}to\u{00A0}run. Yours\u{00A0}to\u{00A0}change.", "Run it on your hardware, in your cloud, or in ours."),
        ]
    }
}
