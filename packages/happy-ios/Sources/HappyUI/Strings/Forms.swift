import Foundation
import HappyCore

extension Strings {
    /// The GenUI Forms tray's own words. English only while the forms are a
    /// prototype: they go into `TranslationCatalog.nativeSources` with every
    /// language before the tray ships. A form's label, title and body are
    /// the server's and shown as written.
    enum Forms {
        static func page(_ page: Int, of count: Int) -> String { "\(page) of \(count)" }
        static var previous: String { "Previous request" }
        static var next: String { "Next request" }
        static var showChanges: String { "Show changes" }
        static var hideChanges: String { "Hide changes" }
        static func timeLeft(_ time: String) -> String { "\(time) left" }
        static var happy: String { "Happy" }
        static var agent: String { "Agent" }
        static var fromHappy: String { "Asked by Happy" }
        static var fromAgent: String { "Asked by the agent" }
        static var secretValue: String { "Paste the secret value" }
        static var secretMissing: String { "Paste the value first" }
        static var cannotAnswer: String { "Waiting for someone who can answer this" }
        static var failed: String { "Couldn’t send. Try again." }
        static var refused: String { "Couldn’t send this answer" }
    }
}
