import Foundation
import HappyCore

extension Strings {
    /// The Happy CLI home's migration card and the screen it opens, on
    /// either path (`MigrationPath`), in Kirill's words. Not in happy-app's
    /// catalogs: every language's are in `TranslationCatalog.nativeSources`
    /// (`desktopMigrationSources`). Happy Desktop, Happy Agent, Chief of
    /// Staff and desktop's own Settings › Mobile access keep their names.
    public enum DesktopMigration {
        public static var close: String { L.native_desktopMigration_close }

        /// A Happy CLI account with no Happy Agent: move to Happy Desktop.
        public static var desktopTitle: String { L.native_desktopMigration_desktopTitle }
        public static var desktopBody: String {
            L.native_desktopMigration_desktopBody
        }
        /// The steps, in the first-run screen's words (`Strings.Onboarding`,
        /// `Strings.Start`), then a server's case; Scan QR code, its button,
        /// ends both paths.
        public static var desktopSteps: [Step] {
            [
                Step(text: Onboarding.offlineOpenStep, link: Start.installDownloadPrefix + Onboarding.installBodyLink, detail: updateStep),
                Step(text: "\(Start.installChoose)\n\(Start.installSettings)", link: nil),
                Step(text: serverStep, link: nil, detail: serverStepDetail),
            ]
        }

        /// Happy Agent already, reached through the Happy server: connect
        /// to it directly.
        public static var agentConnectionTitle: String { L.native_desktopMigration_agentConnectionTitle }
        public static var agentConnectionBody: String {
            L.native_desktopMigration_agentConnectionBody
        }
        /// Happy Desktop is set up already, so its onboarding is past: only
        /// its settings, as the first-run screen names them, then a
        /// server's case.
        public static var agentConnectionSteps: [Step] {
            [
                Step(text: Onboarding.offlineOpenStep, link: nil, detail: updateStep),
                Step(text: L.native_desktopMigration_settingsStep, link: nil),
                Step(text: serverStep, link: nil, detail: serverStepDetail),
            ]
        }

        /// Under step 1 on both paths: an old Happy Desktop shows no direct
        /// code.
        public static var updateStep: String { L.native_desktopMigration_updateStep }

        /// A Happy Agent on a server is picked in Happy Desktop and scanned
        /// the same way; Chief of Staff sets up a new one.
        public static var serverStep: String { L.native_desktopMigration_serverStep }
        public static var serverStepDetail: String {
            L.native_desktopMigration_serverStepDetail
        }

        public struct Step {
            public var text: String
            /// The site, under the step, as the first-run screen offers it.
            public var link: String?
            /// Words under the step, in the site's place and type.
            public var detail: String? = nil
        }

        /// The first-run screen's button, which opens the scanner.
        public static var scan: String { Onboarding.scanButton }
        public static var learnMore: String { L.native_desktopMigration_learnMore }
        public static let learnMoreURL = URL(string: "https://happy.engineering/migrate")!

        /// A Happy server code scanned here beside a Happy account: asked
        /// before it links that account (`ScanRoute.confirmConnectComputer`).
        public static var relayCodeTitle: String { L.native_desktopMigration_relayCodeTitle }
        public static var relayCodeBody: String {
            L.native_desktopMigration_relayCodeBody
        }
        public static var relayCodeLink: String { L.native_desktopMigration_relayCodeLink }
    }
}
