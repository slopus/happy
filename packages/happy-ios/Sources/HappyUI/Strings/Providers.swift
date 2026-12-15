import Foundation
import HappyCore

// Adding inference providers on Happy Cloud: this app's own screens. The
// words are shared with Android and desktop, word for word.
extension Strings {
    enum Providers {
        static let title = "Inference"
        static let included = "Included"
        static let team = "Server"
        static let mine = "My account"
        static let empty = "Nothing added yet"
        static let off = "Off"
        static let needsAttention = "Needs attention"
        static func credentials(_ count: Int) -> String { count == 1 ? "1 credential" : "\(count) credentials" }
        static let add = "Add a provider"
        static let footer = "A chat runs on the connection you pick for it. Keys and sign-ins are kept on the server, never on this phone."
        static func footer(_ section: CloudProvider.Section) -> String {
            switch section {
            case .included: "Included with Happy Cloud."
            case .team: "Shared with everyone on this server."
            case .mine: "Only you can use these."
            }
        }
        static let loadFailed = "Couldn’t load the providers."

        /// A plugin's provider (`pluginProviders`): its models picked for everyone.
        static let plugins = "Plugins"
        static let models = "Models"
        static let addProvider = "Add provider"
        static let manageModels = "Manage models"
        static let removeProvider = "Remove provider"
        static let save = "Save"
        static func pluginNote(_ plugin: String) -> String {
            "Choose models for everyone on this server. The \(plugin) plugin manages access. Usage is billed to the server’s Happy credits."
        }
        static func modelCount(_ count: Int) -> String { count == 1 ? "1 model" : "\(count) models" }
        static func removeTitle(_ name: String) -> String { "Remove \(name)?" }
        static let removeDetail = "Its models leave the model picker for everyone on this server. The plugin stays installed."
        static let saveFailed = "Couldn’t save the models."

        static let signInChatGPT = "Sign in with ChatGPT"
        static let claudeSetupToken = "Use a Claude setup token"
        static let addAPIKey = "Add API key"
        static let openAI = "OpenAI"
        static let anthropic = "Anthropic"
        static let grok = "Grok"
        static let custom = "Custom provider"
        /// The chooser's families, each with a line for its ways, and the
        /// ways where a family has two.
        static func family(_ kind: ProviderFamily.Kind) -> String {
            switch kind {
            case .chatGPT: "ChatGPT"
            case .claude: "Claude"
            case .grok: grok
            case .custom: "Custom"
            }
        }
        static func ways(_ family: ProviderFamily) -> String {
            if family.kind == .custom { return "Any endpoint that speaks OpenAI’s API" }
            let ways = family.methods.map { method in
                switch method {
                case .signIn: "Sign in"
                case .setupToken: "Setup token"
                case .apiKey: family.methods.count == 1 && family.kind == .grok ? "xAI API key" : "API key"
                case .custom: ""
                }
            }
            return ways.count == 2 ? "\(ways[0]) or \(ways[1])" : ways.joined()
        }
        static func method(_ method: ProviderFamily.Method) -> (title: String, detail: String) {
            switch method {
            case .signIn: (signInChatGPT, "Uses your ChatGPT plan")
            case .setupToken: ("Use a setup token", "Uses your Claude plan, from claude setup-token")
            case .apiKey(let vendor):
                vendor == "anthropic" ? ("Anthropic API key", "Billed to your Anthropic account")
                    : vendor == "grok" ? ("xAI API key", "Billed to your xAI account")
                    : ("OpenAI API key", "Billed to your OpenAI account")
            case .custom: (custom, customBaseUrlHelp)
            }
        }
        static let customName = "Name"
        static let customNamePlaceholder = "Together AI"
        static let customBaseUrl = "Base URL"
        static let customBaseUrlHelp = "An endpoint that speaks OpenAI’s Responses API."
        static let customModel = "Model name, sent exactly as typed"
        static let customModelPlaceholder = "moonshotai/Kimi-K3.1-Pro"
        static let customModels = "Models on the endpoint"
        static let loadModels = "Load models"
        static let loadingModels = "Loading models…"
        static let customModelsFooter = "Pick one or more, or type a name above. Each is sent to the endpoint exactly as it reads here."
        static let noModels = "The endpoint lists no models. Type the model’s name above."
        static func contextWindow(_ tokens: Int) -> String { "\(tokens.formatted(.number.locale(Locale(identifier: "en_US")))) tokens of context" }
        static let customFooter = "Shared with everyone on this server. The key is sent once and kept on the server, never on this phone."
        static let customFailed = "Couldn’t add the provider"
        static let addAction = "Add"
        static let saveTo = "Save to"
        static let destinationRefused = "Can’t add to this connection"
        static let destinationRefusedHint = "You don’t have permission to save providers to the requested connection. Nothing was added."

        static let copy = "Copy"
        static let copied = "Copied"

        static let connect = "Connect"
        static let addSetupToken = "Add setup token"
        static let setupToken = "Setup token"
        static let setupTokenHint = "From `claude setup-token` on your computer."

        static let apiKey = "API key"
        static let checking = "Checking the key…"

        static let chatGPTConnected = "ChatGPT connected"
        static let claudeConnected = "Claude connected"
        static let keyAdded = "API key added"
        static let signInFailed = "Sign-in failed"
        static let couldNotAddKey = "Couldn’t add the key"
        static let tryAgain = "Try Again"
        static let notAvailable = "This server doesn’t offer this sign-in yet."
    }
}
