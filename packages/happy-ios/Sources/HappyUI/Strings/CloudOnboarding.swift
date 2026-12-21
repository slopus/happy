import Foundation
import HappyCore

// A Happy Cloud server's onboarding: the screens its gates ask for.
extension Strings {
    /// Desktop's words for each step (happy-desktop CloudOnboardingScreen.tsx
    /// and AppCloudOnboarding.tsx), but for the phone's own step, Turn on
    /// notifications, whose app is already here.
    enum CloudOnboarding {
        static var skip: String { L.native_cloudOnboarding_skip }
        /// Connect your AI's action while nothing is connected.
        static var skipAction: String { L.native_cloudOnboarding_skipAction }
        static var setUpLater: String { L.native_cloudOnboarding_setUpLater }
        static var continueAction: String { L.native_cloudOnboarding_continueAction }
        static var checkAgain: String { L.native_cloudOnboarding_checkAgain }
        static var couldntSkip: String { L.native_cloudOnboarding_couldntSkip }
        /// The server, where its name isn't known yet.
        static var yourServer: String { L.native_cloudOnboarding_yourServer }
        /// Each person's own Chief of Staff, where its row isn't read yet.
        static var chiefOfStaff: String { L.native_cloudOnboarding_chiefOfStaff }

        /// Said on the steps that name the server and the person: nothing
        /// chosen there is final.
        static var changeLater: String { L.native_cloudOnboarding_changeLater }
        /// The server's name is drawn bold; `changeLater` follows in the same paragraph.
        static func profileBody(_ server: String) -> String {
            L.native_cloudOnboarding_profileBody(server: server, changeLater: "\(changeLater)")
        }

        static var inferenceTitle: String { L.native_cloudOnboarding_inferenceTitle }
        static var inferenceBody: String { L.native_cloudOnboarding_inferenceBody }
        static var connectProvider: String { L.native_cloudOnboarding_connectProvider }

        /// The AI step's rows and each provider's sheet, in desktop's words
        /// (CloudOnboardingProviderRows.tsx, CloudOnboardingProviderDialog.tsx).
        enum Provider {
            static func name(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "ChatGPT"
                case .claude: "Claude"
                case .xai: L.native_cloudOnboarding_provider_name_xai
                case .bedrock: L.native_cloudOnboarding_provider_name_bedrock
                case .custom: L.native_cloudOnboarding_provider_name_custom
                }
            }
            static func offer(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: L.native_cloudOnboarding_provider_offer_chatGPT
                case .claude: L.native_cloudOnboarding_provider_offer_claude
                case .xai: L.native_cloudOnboarding_provider_offer_xai
                case .bedrock: L.native_cloudOnboarding_provider_offer_bedrock
                case .custom: L.native_cloudOnboarding_provider_offer_custom
                }
            }
            static func accounts(_ count: Int) -> String { L.native_cloudOnboarding_provider_accounts(count: count) }
            static var addAnother: String { L.native_cloudOnboarding_provider_addAnother }
            static var close: String { L.native_cloudOnboarding_provider_close }
            static var done: String { L.native_cloudOnboarding_provider_done }

            static var connectWith: String { L.native_cloudOnboarding_provider_connectWith }
            /// Who bills a key, and where to make one.
            static func keyVendor(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "OpenAI"
                case .claude: "Anthropic"
                case .xai: L.native_cloudOnboarding_provider_keyVendor_xai
                case .bedrock: "AWS"
                case .custom: L.native_cloudOnboarding_provider_keyVendor_custom
                }
            }
            static func wayLabel(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way) -> String {
                switch (way, provider) {
                case (.plan, .chatGPT): L.native_cloudOnboarding_provider_wayLabel
                case (.plan, _): L.native_cloudOnboarding_provider_wayLabel_2(provider: "\(name(provider))")
                case (.token, _): L.native_cloudOnboarding_provider_wayLabel_3
                case (.key, .bedrock): L.native_cloudOnboarding_provider_wayLabel_4
                case (.key, .chatGPT): L.native_cloudOnboarding_provider_wayLabel_5
                case (.key, .claude): L.native_cloudOnboarding_provider_wayLabel_6
                case (.key, .xai): L.native_cloudOnboarding_provider_wayLabel_7
                case (.key, _), (.endpoint, _): name(provider)
                }
            }
            static func wayNote(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way) -> String {
                switch way {
                case .plan: L.native_cloudOnboarding_provider_wayNote_plan(wayLabel: "\(wayLabel(provider, way))")
                case .token: L.native_cloudOnboarding_provider_wayNote_token
                case .key, .endpoint: L.native_cloudOnboarding_provider_wayNote_key(provider: "\(keyVendor(provider))")
                }
            }
            static func keyPlaceholder(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: L.native_cloudOnboarding_provider_keyPlaceholder_chatGPT
                case .claude: L.native_cloudOnboarding_provider_keyPlaceholder_claude
                case .xai: L.native_cloudOnboarding_provider_keyPlaceholder_xai
                case .bedrock: L.native_cloudOnboarding_provider_keyPlaceholder_bedrock
                case .custom: ""
                }
            }
            static func keysURL(_ provider: ProviderRow.Provider) -> URL? {
                switch provider {
                case .chatGPT: URL(string: "https://platform.openai.com/api-keys")
                case .claude: URL(string: "https://console.anthropic.com/settings/keys")
                case .xai: URL(string: "https://console.x.ai")
                case .bedrock: URL(string: "https://console.aws.amazon.com/bedrock")
                case .custom: nil
                }
            }

            static var copy: String { L.native_cloudOnboarding_provider_copy }

            // Claude's setup token.
            static var runCommand: String { L.native_cloudOnboarding_provider_runCommand }
            static var command: String { L.native_cloudOnboarding_provider_command }
            static var pasteToken: String { L.native_cloudOnboarding_provider_pasteToken }
            static var tokenPlaceholder: String { L.native_cloudOnboarding_provider_tokenPlaceholder }
            static var tokenHint: String { L.native_cloudOnboarding_provider_tokenHint }
            static var connect: String { L.native_cloudOnboarding_provider_connect }

            // An API key.
            static func keyHint(_ provider: ProviderRow.Provider) -> String { L.native_cloudOnboarding_provider_keyHint(provider: "\(keyVendor(provider))") }
            static var noKey: String { L.native_cloudOnboarding_provider_noKey }
            static func noKeyNote(_ provider: ProviderRow.Provider) -> String { L.native_cloudOnboarding_provider_noKeyNote(provider: "\(keyVendor(provider))") }
            static func open(_ provider: ProviderRow.Provider) -> String { L.native_cloudOnboarding_provider_open(provider: "\(keyVendor(provider))") }
            static var addKey: String { L.native_cloudOnboarding_provider_addKey }

            // Bedrock.
            static var signWith: String { L.native_cloudOnboarding_provider_signWith }
            static var bedrockKey: String { L.native_cloudOnboarding_provider_bedrockKey }
            static var awsKeys: String { L.native_cloudOnboarding_provider_awsKeys }
            static var region: String { L.native_cloudOnboarding_provider_region }
            static let regionPlaceholder = "us-east-1"
            static var regionHint: String { L.native_cloudOnboarding_provider_regionHint }
            static var accessKeyId: String { L.native_cloudOnboarding_provider_accessKeyId }
            static var accessKeyPlaceholder: String { L.native_cloudOnboarding_provider_accessKeyPlaceholder }
            static var secretAccessKey: String { L.native_cloudOnboarding_provider_secretAccessKey }
            static var awsHint: String { L.native_cloudOnboarding_provider_awsHint }
            static var addKeys: String { L.native_cloudOnboarding_provider_addKeys }

            // A custom endpoint.
            static var addEndpoint: String { L.native_cloudOnboarding_provider_addEndpoint }

            static func connected(_ provider: ProviderRow.Provider) -> String { L.native_cloudOnboarding_provider_connected(provider: "\(name(provider))") }
            static func connectedDetail(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way, team: Bool, server: String) -> String {
                "\(wayLabel(provider, way)). " + (team ? L.native_cloudOnboarding_provider_connectedDetail(server: server) : L.native_cloudOnboarding_provider_connectedDetail_2)
            }
        }

        static var pluginsTitle: String { L.native_cloudOnboarding_pluginsTitle }
        /// GitHub's card: its button, the button's spoken name, and what
        /// agents can do once it is connected (desktop's three points,
        /// CloudOnboardingTools.tsx).
        static var connect: String { L.native_cloudOnboarding_connect }
        static func connectPlugin(_ name: String) -> String { L.native_cloudOnboarding_connectPlugin(name: name) }
        /// Under GitHub's name on its card: why.
        static var githubPitch: String { L.native_cloudOnboarding_githubPitch }
        static var githubPoints: [String] { [L.native_cloudOnboarding_githubPoints, L.native_cloudOnboarding_githubPoints_2, L.native_cloudOnboarding_githubPoints_3] }
        /// A card of the other tools: why one would want them, on two
        /// lines (the words say where the line turns), and a line under it.
        /// `library`: how many plugins the last card counts, nil where it
        /// names no number.
        static func toolPitch(_ group: OnboardingGate.Plugins.Group, library: Int?) -> String {
            switch group {
            case .ship: L.native_cloudOnboarding_toolPitch_ship
            case .apps: L.native_cloudOnboarding_toolPitch_apps
            case .more: library.map { L.native_cloudOnboarding_toolPitch_more(value: "\($0)") } ?? L.native_cloudOnboarding_toolPitch_more_2
            }
        }
        static func toolNote(_ group: OnboardingGate.Plugins.Group) -> String {
            switch group {
            case .ship: L.native_cloudOnboarding_toolNote_ship
            case .apps: L.native_cloudOnboarding_toolNote_apps
            case .more: L.native_cloudOnboarding_toolNote_more
            }
        }
        static var setUp: String { L.native_cloudOnboarding_setUp }
        static var connected: String { L.native_cloudOnboarding_connected }
        static var neededPlugin: String { L.native_cloudOnboarding_neededPlugin }
        static var pluginsFailed: String { L.native_cloudOnboarding_pluginsFailed }
        static var tryAgain: String { L.native_cloudOnboarding_tryAgain }

        static var teammatesTitle: String { L.native_cloudOnboarding_teammatesTitle }
        static func teammatesBody(_ server: String) -> String { L.native_cloudOnboarding_teammatesBody(server: server) }
        static let emailPlaceholder = "name@company.com"
        static var emailLabel: String { L.native_cloudOnboarding_emailLabel }
        static var sendInvite: String { L.native_cloudOnboarding_sendInvite }
        static var sent: String { L.native_cloudOnboarding_sent }
        static var emailFailed: String { L.native_cloudOnboarding_emailFailed }
        static var shareLink: String { L.native_cloudOnboarding_shareLink }
        static var inviteLink: String { L.native_cloudOnboarding_inviteLink }
        static var inviteLinkNote: String { L.native_cloudOnboarding_inviteLinkNote }
        static var shareInviteLink: String { L.native_cloudOnboarding_shareInviteLink }
        static var noEmail: String { L.native_cloudOnboarding_noEmail }
        static var invitesOnWeb: String { L.native_cloudOnboarding_invitesOnWeb }
        static var inviteFailed: String { L.native_cloudOnboarding_inviteFailed }
        static var openWeb: String { L.native_cloudOnboarding_openWeb }

        /// The phone's own step: the app is here already.
        static var notificationsTitle: String { L.native_cloudOnboarding_notificationsTitle }
        static var notificationsBody: String { L.native_cloudOnboarding_notificationsBody }
        static var turnOnNotifications: String { L.native_cloudOnboarding_turnOnNotifications }
        static var notificationsOff: String { L.native_cloudOnboarding_notificationsOff }
        static var openSettings: String { L.native_cloudOnboarding_openSettings }
        static var notificationsUnsupported: String { L.native_cloudOnboarding_notificationsUnsupported }
        static var notificationsFailed: String { L.native_cloudOnboarding_notificationsFailed }

        /// The walk's last page, for everyone: who the Chief of Staff is.
        /// Its Start sends it its first prompt, then opens its conversation.
        /// Onboarding uses the Chief of Staff's own name (Steve, 2026-12-21):
        /// `chief`, as `Session.chiefName` says it.
        static func chiefTitle(chief: String) -> String { L.native_cloudOnboarding_chiefTitle(name: chief) }
        static var chiefBody: String { L.native_cloudOnboarding_chiefBody }
        /// What it does, a line each, beside its icon (`chiefPointIcons`).
        static var chiefPoints: [String] { [L.native_cloudOnboarding_chiefPoints, L.native_cloudOnboarding_chiefPoints_2, L.native_cloudOnboarding_chiefPoints_3] }
        static var chiefStart: String { L.native_cloudOnboarding_chiefStart }
        static func chiefStartFailed(chief: String) -> String { L.native_cloudOnboarding_chiefStartFailed(name: chief) }

        /// Add a card (`paymentMethod`): Stripe's page in the browser.
        static var cardTitle: String { L.native_cloudOnboarding_cardTitle }
        static var cardBody: String { L.native_cloudOnboarding_cardBody }
        /// What credit buys, on Add a card and Add credit: the app's own,
        /// never a promotion's, and no amount promised (Kirill, 2026-12-16).
        static var creditPerks: [Promotion.Perk] { [
            Promotion.Perk(emoji: "🤖", title: L.native_cloudOnboarding_text, detail: L.native_cloudOnboarding_text_2),
            Promotion.Perk(emoji: "🎨", title: L.native_cloudOnboarding_text_3, detail: L.native_cloudOnboarding_text_4),
            Promotion.Perk(emoji: "🎬", title: L.native_cloudOnboarding_text_5, detail: L.native_cloudOnboarding_text_6),
            Promotion.Perk(emoji: "🌐", title: L.native_cloudOnboarding_text_7, detail: L.native_cloudOnboarding_text_8),
            Promotion.Perk(emoji: "📦", title: L.native_cloudOnboarding_text_9, detail: L.native_cloudOnboarding_text_10),
            Promotion.Perk(emoji: "🎙️", title: L.native_cloudOnboarding_text_11, detail: L.native_cloudOnboarding_text_12),
        ] }
        /// Use the available reward's amount and expiry, not the server headline.
        static func cardBonus(_ reward: Promotion.Reward, locale: Locale = AppLocalization.locale) -> (title: String, body: String) {
            let exponent = Payments.exponent(reward.credit.currency)
            var unit: Int64 = 1
            for _ in 0..<exponent { unit *= 10 }
            let amount = Payments.text(reward.credit, whole: reward.credit.minor % unit == 0, locale: locale)
            let valid = reward.expiresInDays.map { L.native_cloudOnboarding_valid(days: $0) } ?? ""
            return (L.native_cloudOnboarding_cardBonus(amount: "\(amount)"), L.native_cloudOnboarding_cardBonus_2(valid: "\(valid)"))
        }
        static var addCard: String { L.native_cloudOnboarding_addCard }
        static var cardWaiting: String { L.native_cloudOnboarding_cardWaiting }
        static var cardFailed: String { L.native_cloudOnboarding_cardFailed }
        static func cardUnavailable(skippable: Bool) -> String {
            L.native_cloudOnboarding_cardUnavailable + (skippable ? L.native_cloudOnboarding_cardUnavailable_2 : L.native_cloudOnboarding_cardUnavailable_3)
        }

        /// Add credit (`payment`): a top-up on Stripe's page in the browser.
        /// `required`: the team runs on Happy Inference and has no credit.
        static var creditTitle: String { L.native_cloudOnboarding_creditTitle }
        static func creditBody(required: Bool) -> String {
            required
                ? L.native_cloudOnboarding_creditBody
                : L.native_cloudOnboarding_creditBody_2
        }
        /// "Add $10": the amount chosen, whole where it is.
        static func addCredit(_ amount: Money, locale: Locale = AppLocalization.locale) -> String {
            L.native_cloudOnboarding_addCredit + amountText(amount, locale: locale)
        }
        /// "$10", or "$12.50" where it isn't whole.
        static func amountText(_ amount: Money, locale: Locale = AppLocalization.locale) -> String {
            var unit: Int64 = 1
            for _ in 0..<Payments.exponent(amount.currency) { unit *= 10 }
            return Payments.text(amount, whole: amount.minor % unit == 0, locale: locale)
        }
        static var creditWaiting: String { L.native_cloudOnboarding_creditWaiting }
        static var creditFailed: String { L.native_cloudOnboarding_creditFailed }
        static func creditUnavailable(skippable: Bool) -> String {
            L.native_cloudOnboarding_creditUnavailable + (skippable ? L.native_cloudOnboarding_creditUnavailable_2 : L.native_cloudOnboarding_creditUnavailable_3)
        }

        static var updateTitle: String { L.native_cloudOnboarding_updateTitle }
        static var updateBody: String { L.native_cloudOnboarding_updateBody }
        static var updateAction: String { L.native_cloudOnboarding_updateAction }

        static var waitingTitle: String { L.native_cloudOnboarding_waitingTitle }
        /// "Olga", "Olga or Sam", "Olga, Sam or Ana": who the person waits on.
        static func waitingBody(_ step: String, owners: [String] = []) -> String {
            let who = switch owners.count {
            case 0: L.native_cloudOnboarding_who_0
            case 1: owners[0]
            default: owners.dropLast().joined(separator: ", ") + L.native_cloudOnboarding_who + owners[owners.count - 1]
            }
            let next = L.native_cloudOnboarding_next(count: owners.count)
            return L.native_cloudOnboarding_waitingBody(who: "\(who)", step: step, next: "\(next)")
        }
        static var notReadyTitle: String { L.native_cloudOnboarding_notReadyTitle }
        static func notReadyBody(_ step: String) -> String {
            L.native_cloudOnboarding_notReadyBody(step: step)
        }

        /// A gate, as desktop's step bar names it.
        static func step(_ gate: OnboardingGate) -> String {
            switch gate.kind {
            case .profile: L.native_cloudOnboarding_step_profile
            case .inference: "AI"
            case .plugins: L.native_cloudOnboarding_step_plugins
            case .computer: L.native_cloudOnboarding_step_computer
            case .teammates: L.native_cloudOnboarding_step_teammates
            case .mobileApp: L.native_cloudOnboarding_step_mobileApp
            case .notifications: L.native_cloudOnboarding_step_notifications
            case .paymentMethod: L.native_cloudOnboarding_step_paymentMethod
            case .payment: L.native_cloudOnboarding_step_payment
            case .setup: L.native_cloudOnboarding_step_setup
            case .computerSignIn: L.native_cloudOnboarding_step_computerSignIn
            case .unknown: L.native_cloudOnboarding_step_unknown
            }
        }
    }
}
