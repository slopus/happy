import Foundation
import HappyCore

// A Happy Cloud server's plugins and their store, in desktop's words.
extension Strings {
    enum Plugins {
        static let title = "Plugins"
        static let installed = "Installed"
        static let loading = "Loading plugins…"
        static let loadFailed = "Couldn’t load the plugins."
        static let tryAgain = "Try Again"
        static let noneOffered = "This server offers no plugins yet."
        static let membersCantSetUp = "Only people who manage plugins can install and set them up."
        static let notOffered = "This server doesn’t offer this plugin."
        static let noLongerOffered = "This server no longer offers this plugin."
        static let uninstall = "Uninstall"
        static func uninstallTitle(_ name: String) -> String { "Uninstall \(name)?" }
        static func uninstallKeeps(_ name: String) -> String {
            "\(name) will be hidden for you on every server you’re on. Nothing is deleted: each server keeps everything made with it, and installing it again brings it all back."
        }
        static func installBrings(_ name: String) -> String { "Installing \(name) brings it back for you on every server you’re on, with everything as it was." }
        static let uninstallFailed = "Couldn’t uninstall the plugin"
        static func version(_ version: String) -> String { "Version \(version)" }

        static let install = "Install"
        static let installAgain = "Install Again"
        static let signOut = "Sign Out"
        static let remove = "Remove"
        static func removeTitle(_ name: String) -> String { "Remove \(name)?" }
        static let removeMessage = "Its sign-in and everything it stored are deleted, and agents lose its tools."
        static let removeConfirm = "Remove Plugin"
        static let connect = "Connect"
        static let installFailed = "Couldn’t install the plugin"
        static let removeFailed = "Couldn’t remove the plugin"
        static let signOutFailed = "Couldn’t sign out"
        static let connectFailed = "Couldn’t start the sign-in"
        static let setupFailed = "Couldn’t set up the plugin"
        static let setupHint = "Sent once to the server and kept there, never on this phone."

        // The store (after the App Store).
        static let searchPlaceholder = "Search plugins"
        static let discover = "Discover"
        static let madeByTeam = "Made by your team"
        static func segment(_ title: String, count: Int) -> String { count > 0 ? "\(title) \(count)" : title }
        static let open = "Open"
        static let configure = "Configure"
        static let view = "View"
        static let noResults = "No plugins match your search."
        static let nothingInstalledYet = "Nothing installed yet."
        static let everythingInstalled = "You’ve installed every plugin."
        static let nothingFromTeam = "Your team hasn’t made a plugin yet."
        static func pill(_ action: PluginStoreAction) -> String {
            switch action {
            case .install: install
            case .open: open
            case .configure: configure
            case .view: view
            case .working: ""
            }
        }
        static let preview = "Preview"
        static let whatAgentsCanDo = "What agents can do"
        static let about = "About"
        static let information = "Information"
        static func actions(_ count: Int) -> String { count == 1 ? "1 action" : "\(count) actions" }
        static let madeBy = "Made by"
        static let category = "Category"
        static let installedFor = "Installed for"
        static let wholeTeam = "Whole team"
        static let justYou = "Just you"
        static let versionLabel = "Version"
        static let more = "More"
        /// The note beside the main button.
        static func note(_ plugin: Plugin, action: PluginStoreAction) -> String {
            let who = plugin.kind == .feature ? "For you, on every server you’re on." : "For the whole team."
            switch action {
            case .install, .view:
                switch plugin.pricing.kind {
                case .payPerUse: return "\(who) Paid from your Happy credits."
                case .ownAccount: return "\(who) Uses your own account’s plan."
                case .free: return who
                }
            case .configure: return "Installed for the whole team. Connect an account to turn it on."
            case .open: return plugin.kind == .feature ? "Installed for you." : "Installed for the whole team."
            case .working: return "Installing…"
            }
        }
        static func connectToTurnOn(_ name: String) -> String { "Connect \(name) so agents can use it." }
        static let oneStepLeftLead = "One step left."

        // Configuration: the step a plugin asks for after signing in.
        static let configuringNote = "Installed for the whole team. One more step to turn it on."
        static let connectingNote = "Connecting…"
        static func finishToTurnOn(_ name: String) -> String { "Finish setting up \(name) so agents can use it." }
        static let configurationFailedLead = "Setup failed."
        static let finishSetup = "Finish Setup"
        static let finishSetupHint = "Signed in. Choose what to connect so agents can use it."
        static let configurationTitle = "Finish Setup"
        static let cancelSetup = "Cancel Setup"
        static let cancelSetupFailed = "Couldn’t cancel the setup"
        static let submitFailed = "Couldn’t send your choice"
        static let configurationLoadFailed = "Couldn’t load this step."
        static let configurationDone = "Connected. Agents can use it now."
        static let configurationGone = "Nothing is left to set up."
        static func configurationWords(_ error: any Error) -> String {
            switch error {
            case AgentClientError.status(409, "submitting", _): "Your last choice is still being connected."
            case AgentClientError.status(409, "configuration_not_needed", _): configurationGone
            case AgentClientError.status(404, "no_element", _): "That choice isn’t on this step any more."
            default: words(error)
            }
        }

        // Configure.
        static func setUpTitle(_ name: String) -> String { "Set up \(name)" }
        static let setUpSubtitle = "For the whole team. You can change this any time."
        /// A setup step's header: "2 · Connect".
        static func step(_ number: Int, _ title: String) -> String { "\(number) · \(title)" }
        static let howItSignsIn = "How it signs in"
        static let connectStep = "Connect"
        static let pasteStep = "Paste your credentials"
        static let whatAgentsMayDo = "What agents may do"
        static let recommended = "Recommended"
        static func connectWith(_ label: String) -> String { "Connect with \(label)" }
        static let connectHint = "Opens the provider’s page. Come back here when you’re done."
        static func enterFields(_ label: String) -> String { "Enter \(label)" }
        static let connected = "Connected"
        static let howToGet = "How to get it"
        static func groupsOn(_ on: Int, of total: Int) -> String { "\(on) of \(total) groups on" }
        static let groupsFailed = "Couldn’t change what agents may do"
        static let groupsNeedSetup = "Connect first, then choose what agents may do."
        static let done = "Done"

        static func words(_ error: any Error) -> String {
            if let refusal = Strings.refusal(error) { return refusal }
            switch error {
            case let refusal as PluginFieldsRefusal: return refusal.message ?? "Some fields were refused."
            case AgentClientError.status(501, _, _): return "This server can’t do sign-ins like this yet."
            case AgentClientError.status(_, _, let message?): return message
            default: return error.localizedDescription
            }
        }

        static func status(_ installation: PluginInstallation) -> String {
            guard installation.available else { return "Unavailable" }
            switch installation.status {
            case .active: return "Ready"
            case .installing: return "Installing…"
            case .failed: return "Couldn’t install"
            case .notConfigured: return "Needs setup"
            case .methodUnavailable: return "Needs setup again"
            case .configurationNeeded: return "Needs setup"
            case .submitting: return "Connecting…"
            case .configurationFailed: return "Setup failed"
            }
        }
    }
}
