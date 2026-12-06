import Foundation

// Ruflo's chip beside the composer's model control and its page in
// Settings, worded as desktop words them. English only, as desktop is.
extension Strings {
    enum Ruflo {
        static let title = "Ruflo"
        static let chipOff = "Ruflo · Off"
        static let chipKind = "Ruflo"
        static let forConversation = "Ruflo for this conversation"
        static let off = "Off"
        static let on = "On"
        static let turnedOffInSettings = "turned off in Settings"
        static let notOnThisComputer = "not available on this computer"
        static let notAModel = "Ruflo is an optional orchestration engine, not a model. It never changes model, effort, speed, or account."
        static let selectRuflo = "Ruflo for this conversation"

        // Settings › Ruflo.
        static let mainDetail = "Off by default. When off, no Ruflo process starts anywhere."
        static let extraAgents = "Extra agents per mission"
        static let usageLimit = "Usage limit per mission"
        static let standardStop = "Standard rate only · stop at limit"
        static let eligibleProjects = "Eligible projects"
        static let noneSelected = "None selected"
        static func projectsSelected(_ count: Int) -> String { count == 1 ? "1 project" : "\(count) projects" }
        static let whenTurnedOff = "When turned off"
        static let keepResume = "Keep work and checkpoints · resume natively"
    }
}
