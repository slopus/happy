import Foundation
import HappyCore

// A Happy Cloud server's onboarding: the screens its gates ask for.
extension Strings {
    /// Desktop's words for each step (happy-desktop CloudOnboardingScreen.tsx
    /// and AppCloudOnboarding.tsx), but for the phone's own step, Turn on
    /// notifications, whose app is already here.
    enum CloudOnboarding {
        static let skip = "Skip for now"
        /// Connect your AI's action while nothing is connected.
        static let skipAction = "Skip"
        static let setUpLater = "Set up later"
        static let continueAction = "Continue"
        static let checkAgain = "Check Again"
        static let couldntSkip = "Couldn’t skip this step. Try again."
        static let couldntCheck = "Couldn’t reach the server. Try again."
        /// The server, where its name isn't known yet.
        static let yourServer = "your server"
        /// Each person's own Chief of Staff, where its row isn't read yet.
        static let chiefOfStaff = "Chief of Staff"

        /// Said on the steps that name the server and the person: nothing
        /// chosen there is final.
        static let changeLater = "You can always change this later."
        /// The server's name is drawn bold; `changeLater` follows in the same paragraph.
        static func profileBody(_ server: String) -> String {
            "How your team sees you on \(server). \(changeLater)"
        }

        static let inferenceTitle = "Connect your AI"
        static let inferenceBody = "Use a plan you already pay for, or an API key."
        static let connectProvider = "Connect a Provider"

        /// The AI step's rows and each provider's sheet, in desktop's words
        /// (CloudOnboardingProviderRows.tsx, CloudOnboardingProviderDialog.tsx).
        enum Provider {
            static func name(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "ChatGPT"
                case .claude: "Claude"
                case .xai: "xAI"
                case .bedrock: "Amazon Bedrock"
                case .custom: "Custom endpoint"
                }
            }
            static func offer(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "Your ChatGPT plan, or an OpenAI API key"
                case .claude: "Your Claude plan, or an Anthropic API key"
                case .xai: "An xAI API key, for Grok"
                case .bedrock: "AWS keys, billed to your AWS account"
                case .custom: "Any server that speaks OpenAI’s API"
                }
            }
            static func accounts(_ count: Int) -> String { count == 1 ? "1 account" : "\(count) accounts" }
            static let addAnother = "Add another"
            static let close = "Close"
            static let done = "Done"

            static let connectWith = "Connect with"
            /// Who bills a key, and where to make one.
            static func keyVendor(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "OpenAI"
                case .claude: "Anthropic"
                case .xai: "xAI"
                case .bedrock: "AWS"
                case .custom: "your server"
                }
            }
            static func wayLabel(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way) -> String {
                switch (way, provider) {
                case (.plan, .chatGPT): "ChatGPT plan"
                case (.plan, _): "\(name(provider)) plan"
                case (.token, _): "Setup token"
                case (.key, .bedrock): "AWS keys"
                case (.key, .chatGPT): "OpenAI API key"
                case (.key, .claude): "Anthropic API key"
                case (.key, .xai): "xAI API key"
                case (.key, _), (.endpoint, _): name(provider)
                }
            }
            static func wayNote(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way) -> String {
                switch way {
                case .plan: "Uses the \(wayLabel(provider, way)) you already pay for. No key needed."
                case .token: "Uses your Claude plan, through a token made by Claude Code."
                case .key, .endpoint: "Billed to your \(keyVendor(provider)) account for what agents use."
                }
            }
            static func keyPlaceholder(_ provider: ProviderRow.Provider) -> String {
                switch provider {
                case .chatGPT: "sk-…"
                case .claude: "sk-ant-…"
                case .xai: "xai-…"
                case .bedrock: "ABSK…"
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

            static let copy = "Copy"

            // Claude's setup token.
            static let runCommand = "Run this where Claude Code is signed in"
            static let command = "claude setup-token"
            static let pasteToken = "Paste the token it prints"
            static let tokenPlaceholder = "sk-ant-oat01-…"
            static let tokenHint = "It starts with sk-ant-oat01."
            static let connect = "Connect"

            // An API key.
            static func keyHint(_ provider: ProviderRow.Provider) -> String { "Happy checks the key with \(keyVendor(provider)) before saving it." }
            static let noKey = "No key yet?"
            static func noKeyNote(_ provider: ProviderRow.Provider) -> String { "Create one on \(keyVendor(provider))’s API keys page, then paste it above." }
            static func open(_ provider: ProviderRow.Provider) -> String { "Open \(keyVendor(provider))" }
            static let addKey = "Add key"

            // Bedrock.
            static let signWith = "Sign with"
            static let bedrockKey = "Bedrock API key"
            static let awsKeys = "AWS access keys"
            static let region = "Region"
            static let regionPlaceholder = "us-east-1"
            static let regionHint = "Every team Bedrock key routes to the region beside it."
            static let accessKeyId = "Access key ID"
            static let accessKeyPlaceholder = "AKIA…"
            static let secretAccessKey = "Secret access key"
            static let awsHint = "These keys call Bedrock in the region above."
            static let addKeys = "Add keys"

            // A custom endpoint.
            static let addEndpoint = "Add endpoint"

            static func connected(_ provider: ProviderRow.Provider) -> String { "\(name(provider)) connected" }
            static func connectedDetail(_ provider: ProviderRow.Provider, _ way: ProviderRow.Way, team: Bool, server: String) -> String {
                "\(wayLabel(provider, way)). " + (team ? "Everyone on \(server) can use it now." : "Only you can use it.")
            }
        }

        static let pluginsTitle = "Connect your tools"
        /// GitHub's card: its button, the button's spoken name, and what
        /// agents can do once it is connected (desktop's three points,
        /// CloudOnboardingTools.tsx).
        static let connect = "Connect"
        static func connectPlugin(_ name: String) -> String { "Connect \(name)" }
        /// Under GitHub's name on its card: why.
        static let githubPitch = "Let your agents ship"
        static let githubPoints = ["Read and push code", "Open and merge pull requests", "Follow CI and re-run checks"]
        /// A card of the other tools: why one would want them, on two
        /// lines (the words say where the line turns), and a line under it.
        /// `library`: how many plugins the last card counts, nil where it
        /// names no number.
        static func toolPitch(_ group: OnboardingGate.Plugins.Group, library: Int?) -> String {
            switch group {
            case .ship: "Manage your\ndeployments"
            case .apps: "Send apps for review\nand view analytics"
            case .more: library.map { "And more with our\nlibrary of \($0)+ plugins" } ?? "And more with our\nlibrary of plugins"
            }
        }
        static func toolNote(_ group: OnboardingGate.Plugins.Group) -> String {
            switch group {
            case .ship: "Deploy, roll back and monitor from anywhere"
            case .apps: "Ship builds, answer reviews and track revenue"
            case .more: "You can also create your own with just a prompt"
            }
        }
        static let setUp = "Set Up"
        static let connected = "Connected"
        static let neededPlugin = "Required"
        static let pluginsFailed = "Couldn’t read the plugins."
        static let tryAgain = "Try Again"

        static let teammatesTitle = "Invite your team"
        static func teammatesBody(_ server: String) -> String { "Everyone you invite joins \(server) as a member." }
        static let emailPlaceholder = "name@company.com"
        static let emailLabel = "Email address"
        static let sendInvite = "Invite"
        static let sent = "Invited"
        static let emailFailed = "Not sent"
        static let shareLink = "Share"
        static let inviteLink = "Invite link"
        static let inviteLinkNote = "Anyone with the link can join."
        static let shareInviteLink = "Share Invite Link"
        static let noEmail = "This server can’t send email yet. Share an invite link instead."
        static let invitesOnWeb = "This server takes invites in Happy on your computer or on the web."
        static let inviteFailed = "Couldn’t send the invite. Try again."
        static let openWeb = "Open on the Web"

        /// The phone's own step: the app is here already.
        static let notificationsTitle = "Turn on notifications"
        static let notificationsBody = "Know when an agent finishes, needs an answer, or someone mentions you, wherever you are."
        static let turnOnNotifications = "Turn On Notifications"
        static let notificationsOff = "Notifications are off for Happy. Turn them on in Settings, then come back."
        static let openSettings = "Open Settings"
        static let notificationsUnsupported = "This build of Happy can’t get this server’s notifications. Get Happy from the App Store."
        static let notificationsFailed = "Couldn’t turn on notifications. Try again."

        /// The walk's last page, for everyone: who the Chief of Staff is.
        /// Its Start sends it its first prompt, then opens its conversation.
        /// Never the bot's own name (Steve, 2026-12-16).
        static let chiefTitle = "Meet your Chief of Staff"
        static let chiefBody = "Your personal agent."
        /// What it does, a line each, beside its icon (`chiefPointIcons`).
        static let chiefPoints = ["Gets to know you and how you work", "Sets up repos, computers and tools", "Hands bigger jobs to other agents"]
        static let chiefStart = "Start"
        static let chiefStartFailed = "Couldn’t start your Chief of Staff. Try again."

        /// Add a card (`paymentMethod`): Stripe's page in the browser.
        static let cardTitle = "Add a card"
        static let cardBody = "With a card on file, adding credit later takes one step. You won’t be charged now."
        /// What credit buys, on Add a card and Add credit: the app's own,
        /// never a promotion's, and no amount promised (Kirill, 2026-12-16).
        static let creditPerks = [
            Promotion.Perk(emoji: "🤖", title: "AI for your agents", detail: "Happy Inference: GPT, Gemini, Grok, DeepSeek and Kimi, no API key needed"),
            Promotion.Perk(emoji: "🎨", title: "Image generation", detail: "Nano Banana Pro, Seedream and more"),
            Promotion.Perk(emoji: "🎬", title: "Video models", detail: "Veo, Kling and Seedance, from a prompt or a picture"),
            Promotion.Perk(emoji: "🌐", title: "External browsers", detail: "Agents browse, sign in and fill in forms for you"),
            Promotion.Perk(emoji: "📦", title: "Sandboxes", detail: "Run code safely in a computer of its own"),
            Promotion.Perk(emoji: "🎙️", title: "Voice and audio", detail: "Speech, music and transcripts with speakers"),
        ]
        /// Use the available reward's amount and expiry, not the server headline.
        static func cardBonus(_ reward: Promotion.Reward, locale: Locale = .current) -> (title: String, body: String) {
            let exponent = Payments.exponent(reward.credit.currency)
            var unit: Int64 = 1
            for _ in 0..<exponent { unit *= 10 }
            let amount = Payments.text(reward.credit, whole: reward.credit.minor % unit == 0, locale: locale)
            let valid = reward.expiresInDays.map { ", valid for \($0) \($0 == 1 ? "day" : "days")" } ?? ""
            return ("Get \(amount) free credit", "Add a card to claim\(valid). You won’t be charged now.")
        }
        static let addCard = "Add card"
        static let cardWaiting = "Finish in your browser. This page moves on by itself."
        static let cardFailed = "Couldn’t open the card page. Try again."
        static func cardUnavailable(skippable: Bool) -> String {
            "This server can’t take a card right now." + (skippable ? " Skip for now and add one later." : " Try again later.")
        }

        /// Add credit (`payment`): a top-up on Stripe's page in the browser.
        /// `required`: the team runs on Happy Inference and has no credit.
        static let creditTitle = "Add credit"
        static func creditBody(required: Bool) -> String {
            required
                ? "Your agents run on Happy Inference, which needs credit to start. Pay once through Stripe. Nothing renews."
                : "Credit pays for Happy Inference, the AI your agents use. Pay once through Stripe. Nothing renews."
        }
        /// "Add $10": the amount chosen, whole where it is.
        static func addCredit(_ amount: Money, locale: Locale = .current) -> String {
            "Add " + amountText(amount, locale: locale)
        }
        /// "$10", or "$12.50" where it isn't whole.
        static func amountText(_ amount: Money, locale: Locale = .current) -> String {
            var unit: Int64 = 1
            for _ in 0..<Payments.exponent(amount.currency) { unit *= 10 }
            return Payments.text(amount, whole: amount.minor % unit == 0, locale: locale)
        }
        static let creditWaiting = "Finish paying in your browser. This page moves on by itself."
        static let creditFailed = "Couldn’t open the payment page. Try again."
        static func creditUnavailable(skippable: Bool) -> String {
            "This server can’t take payments right now." + (skippable ? " Skip for now and add credit later." : " Try again later.")
        }

        static let updateTitle = "Update Happy to continue"
        static let updateBody = "This server asks for a step this version of Happy can’t show. Install the latest Happy, then sign in again. You’ll pick up right here."
        static let updateAction = "Open the App Store"

        static let waitingTitle = "Waiting for your admin"
        /// "Olga", "Olga or Sam", "Olga, Sam or Ana": who the person waits on.
        static func waitingBody(_ step: String, owners: [String] = []) -> String {
            let who = switch owners.count {
            case 0: "An owner of this server"
            case 1: owners[0]
            default: owners.dropLast().joined(separator: ", ") + " or " + owners[owners.count - 1]
            }
            let next = "Let \(owners.count == 1 ? "them" : "an owner") know you’re here. This page moves on by itself once it’s done."
            return "\(who) needs to finish “\(step)” before you can start. \(next)"
        }
        static let notReadyTitle = "Almost ready"
        static func notReadyBody(_ step: String) -> String {
            "This server can’t check “\(step)” yet. There’s nothing to do here. This page moves on by itself as soon as it can."
        }

        /// A gate, as desktop's step bar names it.
        static func step(_ gate: OnboardingGate) -> String {
            switch gate.kind {
            case .profile: "Profile"
            case .inference: "AI"
            case .plugins: "Tools"
            case .computer: "Computer"
            case .teammates: "Team"
            case .mobileApp: "Phone"
            case .paymentMethod: "Payment"
            case .payment: "Credit"
            case .setup: "Setup"
            case .computerSignIn: "Computer"
            case .unknown: "More"
            }
        }
    }
}
