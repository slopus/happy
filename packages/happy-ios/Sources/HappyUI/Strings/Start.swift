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
        public static let toggleCloud = "Happy Cloud"
        public static let toggleComputer = "My computer"
        public static let cloudAction = "Sign in to Happy Cloud"
        public static let computerAction = "Pair my computer"
        /// Said (VoiceOver) as ten taps on the first screen turn Happy
        /// Cloud on.
        public static let cloudTurnedOn = "Happy Cloud is on"

        /// The toggle's My computer: what running Happy on your own
        /// computer gives, as the cloud's slides say what Happy Cloud does.
        public static let computerSlides: [(title: String, body: String)] = [
            ("Happy on your\u{00A0}computer", "Your agents run on your own machine, with your files and setup."),
            ("One\u{00A0}app. Every\u{00A0}agent.", "Let Claude plan, Codex build, and Grok review\u{2060}—or run them side by side."),
            ("In\u{00A0}your\u{00A0}pocket", "Pair this phone to follow and steer your agents from anywhere."),
            ("Yours\u{00A0}to\u{00A0}run. Yours\u{00A0}to\u{00A0}change.", "Open source, with the subscriptions you already pay for."),
        ]
    }
}
