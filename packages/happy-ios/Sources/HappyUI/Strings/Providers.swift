import Foundation
import HappyCore

// Adding inference providers on Happy Cloud: this app's own screens. The
// words are shared with Android and desktop, word for word.
extension Strings {
    enum Providers {
        static var title: String { L.native_providers_title }
        static var included: String { L.native_providers_included }
        static var team: String { L.native_providers_team }
        static var mine: String { L.native_providers_mine }
        static var empty: String { L.native_providers_empty }
        static var off: String { L.native_providers_off }
        static var needsAttention: String { L.native_providers_needsAttention }
        static func credentials(_ count: Int) -> String { L.native_providers_credentials(count: count) }
        static var add: String { L.native_providers_add }
        static var footer: String { L.native_providers_footer }
        static func footer(_ section: CloudProvider.Section) -> String {
            switch section {
            case .included: L.native_providers_footer_included
            case .team: L.native_providers_footer_team
            case .mine: L.native_providers_footer_mine
            }
        }
        static var loadFailed: String { L.native_providers_loadFailed }

        /// A plugin's provider (`pluginProviders`): its models picked for everyone.
        static var plugins: String { L.native_providers_plugins }
        static var models: String { L.native_providers_models }
        static var addProvider: String { L.native_providers_addProvider }
        static var manageModels: String { L.native_providers_manageModels }
        static var removeProvider: String { L.native_providers_removeProvider }
        static var save: String { L.native_providers_save }
        static func pluginNote(_ plugin: String) -> String {
            L.native_providers_pluginNote(plugin: plugin)
        }
        static func modelCount(_ count: Int) -> String { L.native_providers_modelCount(count: count) }
        static func removeTitle(_ name: String) -> String { L.native_providers_removeTitle(name: name) }
        static var removeDetail: String { L.native_providers_removeDetail }
        static var saveFailed: String { L.native_providers_saveFailed }

        static var signInChatGPT: String { L.native_providers_signInChatGPT }
        static var claudeSetupToken: String { L.native_providers_claudeSetupToken }
        static var addAPIKey: String { L.native_providers_addAPIKey }
        static let openAI = "OpenAI"
        static let anthropic = "Anthropic"
        static let grok = "Grok"
        static var custom: String { L.native_providers_custom }
        /// The chooser's families, each with a line for its ways, and the
        /// ways where a family has two.
        static func family(_ kind: ProviderFamily.Kind) -> String {
            switch kind {
            case .chatGPT: "ChatGPT"
            case .claude: "Claude"
            case .grok: grok
            case .gemini: CloudVendor.name("gemini")
            case .custom: L.native_providers_family_custom
            }
        }
        static func ways(_ family: ProviderFamily) -> String {
            if family.kind == .custom { return L.native_providers_ways }
            let ways = family.methods.map { method in
                switch method {
                case .signIn: L.native_providers_ways_signIn
                case .setupToken: L.native_providers_ways_setupToken
                case .apiKey:
                    switch family.kind {
                    case .grok: L.native_providers_ways_apiKey
                    case .gemini: L.native_providers_method_gemini
                    case .chatGPT, .claude, .custom: L.native_providers_ways_apiKey_2
                    }
                case .custom: ""
                }
            }
            return ways.count == 2 ? L.native_providers_ways_2(ways: "\(ways[0])", ways2: "\(ways[1])") : ways.joined()
        }
        static func method(_ method: ProviderFamily.Method) -> (title: String, detail: String) {
            switch method {
            case .signIn: (signInChatGPT, L.native_providers_method_signIn)
            case .setupToken: (L.native_providers_method_setupToken, L.native_providers_method_setupToken_2)
            case .apiKey(let vendor):
                switch vendor {
                case "openai": (L.native_providers_method_5, L.native_providers_method_6)
                case "anthropic": (L.native_providers_method, L.native_providers_method_2)
                case "grok": (L.native_providers_method_3, L.native_providers_method_4)
                case "gemini": (L.native_providers_method_gemini, L.native_providers_method_geminiBilling)
                // One without words of its own keeps its own name, never another vendor's.
                default: (L.native_providers_ways_apiKey_2, CloudVendor.name(vendor))
                }
            case .custom: (custom, customBaseUrlHelp)
            }
        }
        /// Where a vendor's keys are made, for the key prompt to open.
        static func keyPage(_ vendor: String) -> (title: String, url: URL)? {
            guard vendor == "gemini", let url = URL(string: "https://aistudio.google.com/apikey") else { return nil }
            return (L.native_cloudOnboarding_provider_open(provider: "Google AI Studio"), url)
        }
        static var customName: String { L.native_providers_customName }
        static var customNamePlaceholder: String { L.native_providers_customNamePlaceholder }
        static var customBaseUrl: String { L.native_providers_customBaseUrl }
        static var customBaseUrlHelp: String { L.native_providers_customBaseUrlHelp }
        static var customModel: String { L.native_providers_customModel }
        static var customModelPlaceholder: String { L.native_providers_customModelPlaceholder }
        static var customModels: String { L.native_providers_customModels }
        static var loadModels: String { L.native_providers_loadModels }
        static var loadingModels: String { L.native_providers_loadingModels }
        static var customModelsFooter: String { L.native_providers_customModelsFooter }
        static var noModels: String { L.native_providers_noModels }
        static func contextWindow(_ tokens: Int) -> String { L.native_providers_contextWindow(formatted: "\(tokens.formatted(.number.locale(AppLocalization.locale)))") }
        static var customFooter: String { L.native_providers_customFooter }
        static var customFailed: String { L.native_providers_customFailed }
        static var addAction: String { L.native_providers_addAction }
        static var saveTo: String { L.native_providers_saveTo }
        static var destinationRefused: String { L.native_providers_destinationRefused }
        static var destinationRefusedHint: String { L.native_providers_destinationRefusedHint }

        static var copy: String { L.native_providers_copy }
        static var copied: String { L.native_providers_copied }

        static var connect: String { L.native_providers_connect }
        static var addSetupToken: String { L.native_providers_addSetupToken }
        static var setupToken: String { L.native_providers_setupToken }
        static var setupTokenHint: String { L.native_providers_setupTokenHint }

        static var apiKey: String { L.native_providers_apiKey }
        static var checking: String { L.native_providers_checking }

        static var chatGPTConnected: String { L.native_providers_chatGPTConnected }
        static var claudeConnected: String { L.native_providers_claudeConnected }
        static var keyAdded: String { L.native_providers_keyAdded }
        /// Removing a key: the row and its button, what goes with it, and a refusal's title.
        static var removeKey: String { L.native_providers_removeKey }
        static func removeKeyDetail(_ kind: CloudAccountGroup.Kind) -> String {
            kind == .team ? L.native_providers_removeKeyDetail_team : L.native_providers_removeKeyDetail_mine
        }
        static var couldNotRemoveKey: String { L.native_providers_couldNotRemoveKey }
        static var signInFailed: String { L.native_providers_signInFailed }
        static var couldNotAddKey: String { L.native_providers_couldNotAddKey }
        static var tryAgain: String { L.native_providers_tryAgain }
        static var notAvailable: String { L.native_providers_notAvailable }
    }
}
