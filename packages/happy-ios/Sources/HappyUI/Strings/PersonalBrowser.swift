import Foundation
import HappyCore

// The personal browser's words. happy-app has none, so en.ts has none;
// they stay English in every language, as the agent screens' others do.
extension Strings {
    enum PersonalBrowser {
        static let title = "Personal Browser"
        static let address = "Search or enter address"
        static let back = "Back"
        static let forward = "Forward"
        static let reload = "Reload"
        static let stopLoading = "Stop"
        static let tabs = "Tabs"
        static let newTab = "New Tab"
        static let closeTab = "Close Tab"
        static let more = "More"
        static let openOnComputer = "Open in a Window on the Computer"
        static let copyLink = "Copy Link"
        static let untitled = "New Tab"
        static let takeControl = "Take Control"
        static let ok = "OK"
        static let cancel = "Cancel"
        static let leave = "Leave"
        static let stay = "Stay"
        static let leavePage = "Leave this page?"
        static let leavePageMessage = "Changes you made may not be saved."
        static let choose = "Choose"
        static let photoLibrary = "Photo Library"
        static let chooseFile = "Choose File"
        static let uploadFile = "Upload a file"
        static let reconnecting = "Reconnecting…"
        /// The keyboard's field, as VoiceOver names it.
        static let pageField = "Field on the page"

        static func inControl(_ name: String?) -> String {
            guard let name, !name.isEmpty else { return "Another device is in control" }
            return "\(name) is in control"
        }

        /// What the state page says, and its button.
        struct Page: Equatable {
            var glyph: String
            var title: String
            var message: String
            var button: String?
        }

        static func page(_ phase: PersonalBrowserPhase) -> Page? {
            switch phase {
            case .live: return nil
            case .connecting:
                return Page(glyph: "globe-outline", title: "Connecting…", message: "Opening the browser on your computer.", button: nil)
            case .reconnecting:
                return Page(glyph: "cloud-offline-outline", title: "Can’t reach your computer",
                            message: "The connection was lost. Trying again.", button: nil)
            case .starting:
                return Page(glyph: "globe-outline", title: "Starting Chrome…", message: "Your browser opens with the tabs it had.", button: nil)
            case .stopping:
                return Page(glyph: "globe-outline", title: "Stopping Chrome…", message: "", button: nil)
            case .stopped:
                return Page(glyph: "globe-outline", title: "Chrome isn’t running",
                            message: "It stops 15 minutes after nobody looks at it. Your sign-ins and tabs are kept.", button: "Start Chrome")
            case .crashed(let message, let restarting):
                return Page(glyph: "bug-outline", title: "Chrome quit unexpectedly",
                            message: restarting ? "Starting it again…" : message, button: restarting ? nil : "Start Chrome")
            case .window:
                return Page(glyph: "desktop-outline", title: "Open in a window on your computer",
                            message: "The browser is an ordinary Chrome window there now, for what can’t be done from here, like some sign-ins and passkeys. Close it there, or bring it back here.",
                            button: "Bring It Back Here")
            case .noTabs:
                return Page(glyph: "globe-outline", title: "No open tabs", message: "", button: newTab)
            case .unavailable(let message):
                return Page(glyph: "laptop-outline", title: "No browser on your computer",
                            message: message ?? "Install Google Chrome on your computer to use its browser from here.", button: nil)
            case .unsupported:
                return Page(glyph: "laptop-outline", title: "Not on this computer yet",
                            message: "This Happy Agent has no personal browser. Update Happy on your computer to use it.", button: nil)
            case .forbidden:
                return Page(glyph: "lock-closed-outline", title: "Only the owner’s browser",
                            message: "The personal browser belongs to this computer’s owner.", button: nil)
            case .revoked:
                return Page(glyph: "lock-closed-outline", title: "This phone isn’t connected",
                            message: "Connect it to your computer again to use its browser.", button: nil)
            }
        }

        /// A refusal, in the daemon's words when it gave some.
        static func failure(_ failure: PersonalBrowserClient.Failure) -> String {
            switch failure.code {
            case "browser_in_window": return "The browser is open in a window on your computer."
            case "browser_unavailable": return failure.message ?? "The browser isn’t available right now."
            case "input_failed": return "Chrome didn’t take that. Try again."
            default: return failure.message ?? "That didn’t work. Try again."
            }
        }
    }
}
