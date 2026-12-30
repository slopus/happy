import Foundation
import HappyWire

/// `GET /v0/onboarding` on a Happy Cloud server: the gates it holds the
/// person to, in the order the flow shows them. Gates are read live and
/// nothing latches: a gate made required later blocks again, and
/// `finished` turns false.
public struct Onboarding: Decodable, Equatable, Sendable {
    /// The server's `finished`: no gate blocks the person, and no optional
    /// one is still open for them to take. A server from before it sends
    /// `completed` alone, which meant the same then; since, `completed`
    /// stays true with optional gates open, for shipped clients.
    public var finished: Bool
    /// The server was named in the onboarding chat: whose face its agent had there.
    public var interviewAvatar: InterviewAvatar?
    private struct Interview: Decodable { let completed: Bool; let avatar: InterviewAvatar? }
    /// The IDs of the gates that block the person.
    public var blocking: [String]
    public var gates: [OnboardingGate]
    /// Present only on servers that coordinate onboarding across devices.
    public var desktopHandoff: DesktopHandoff?
    public private(set) var hasOpenChat = false
    public var continueOnDesktop = false
    private struct Chat: Decodable { let status: String }
    /// The team's owners, whom a person waiting on a server gate asks.
    public var owners: [Owner] = []
    /// The person's own Chief of Staff (`steps.chiefOfStaff`); nil where
    /// the server has none or doesn't say.
    public var chiefOfStaff: ChiefOfStaff?

    /// `started`: its first prompt has been sent. Finishing onboarding no
    /// longer sends it (`completeOnboarding(chiefIntro:)`): the walk's last
    /// page introduces it, and its Start sends it (`startChiefOfStaff`).
    /// A server from before that says nothing, which means it was sent.
    public struct ChiefOfStaff: Decodable, Equatable, Sendable {
        public var botId: String?
        public var agentId: String?
        public var canTalk: Bool
        public var started: Bool

        enum CodingKeys: String, CodingKey { case botId, agentId, canTalk, started }
        public init(botId: String? = nil, agentId: String? = nil, canTalk: Bool = true, started: Bool = true) {
            self.botId = botId; self.agentId = agentId; self.canTalk = canTalk; self.started = started
        }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            botId = try? c.decodeIfPresent(String.self, forKey: .botId)
            agentId = try? c.decodeIfPresent(String.self, forKey: .agentId)
            canTalk = (try? c.decodeIfPresent(Bool.self, forKey: .canTalk)) ?? false
            started = (try? c.decodeIfPresent(Bool.self, forKey: .started)) ?? true
        }
    }

    /// The Chief of Staff's introduction is owed: onboarding is finished
    /// and its first prompt not yet sent, so the walk's last page shows,
    /// on this launch or a later one, until its Start is pressed.
    public var chiefIntroOwed: Bool { finished && chiefOfStaff?.started == false }

    public struct Owner: Decodable, Equatable, Sendable {
        public var userId: String
        public var name: String?
    }

    public init(finished: Bool, blocking: [String] = [], gates: [OnboardingGate] = []) {
        self.finished = finished; self.blocking = blocking; self.gates = gates
    }

    /// Read from a server without gates (`Legacy`): the flow only asks the
    /// name, and never finishes onboarding (`completeOnboarding`).
    public var legacy = false

    enum CodingKeys: String, CodingKey { case finished, completed, blocking, gates, owners, desktopHandoff, steps, interview, chat }
    private struct Steps: Decodable { var chiefOfStaff: ChiefOfStaff? }

    /// A gate that can't be read is kept as `.unknown`, so a blocking one
    /// still holds the person (Update Happy) rather than vanishing.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if c.contains(.desktopHandoff) {
            // A broken new response is never a legacy answer. A later GET
            // can repair it without releasing a wait or completing locally.
            desktopHandoff = try c.decode(DesktopHandoff.self, forKey: .desktopHandoff)
            if let binding = desktopHandoff?.sessionBinding, !DesktopHandoff.validBinding(binding) {
                throw DecodingError.dataCorruptedError(forKey: .desktopHandoff, in: c, debugDescription: "Invalid session binding")
            }
            gates = try c.decode([OnboardingGate].self, forKey: .gates)
            blocking = try c.decodeIfPresent([String].self, forKey: .blocking) ?? []
        } else {
            guard c.contains(.gates) else { self = try Legacy(from: decoder).onboarding; return }
            gates = ((try? c.decodeIfPresent([Lossy<OnboardingGate>].self, forKey: .gates)) ?? []).compactMap(\.value)
            blocking = (try? c.decodeIfPresent([String].self, forKey: .blocking)) ?? []
        }
        finished = (try? c.decodeIfPresent(Bool.self, forKey: .finished)) ?? (try? c.decodeIfPresent(Bool.self, forKey: .completed)) ?? false
        gates.removeAll { OnboardingGate.retired.contains($0.id) }
        owners = ((try? c.decodeIfPresent([Lossy<Owner>].self, forKey: .owners)) ?? []).compactMap(\.value)
        chiefOfStaff = (try? c.decodeIfPresent(Steps.self, forKey: .steps))?.chiefOfStaff
        hasOpenChat = (try? c.decode(Chat.self, forKey: .chat))?.status == "open"
        if let chat = try? c.decode(Interview.self, forKey: .interview), chat.completed { interviewAvatar = chat.avatar ?? .founder }
    }

    // MARK: Legacy: delete once happy-cluster serves gates everywhere

    /// A server from before gates (`steps`, `member.steps`): only whether
    /// the person still has to give their name, the member's step over the
    /// installation's, read as one required profile gate. Neither says,
    /// and nothing is asked.
    struct Legacy: Decodable {
        struct Done: Decodable { var done: Bool }
        struct Steps: Decodable { var profile: Done? }
        struct Part: Decodable { var steps: Steps? }
        var steps: Steps?
        var member: Part?

        var onboarding: Onboarding {
            let needsName = (member?.steps?.profile ?? steps?.profile).map { !$0.done } ?? false
            var onboarding = needsName
                ? Onboarding(finished: false, blocking: ["profile"], gates: [OnboardingGate(id: "profile", requirement: .required, kind: .profile)])
                : Onboarding(finished: true)
            onboarding.legacy = true
            return onboarding
        }

        init(from decoder: Decoder) throws {
            enum Keys: String, CodingKey { case steps, member }
            let c = try decoder.container(keyedBy: Keys.self)
            steps = try? c.decodeIfPresent(Steps.self, forKey: .steps)
            member = try? c.decodeIfPresent(Part.self, forKey: .member)
        }
    }

    public func gate(_ id: String) -> OnboardingGate? { gates.first { $0.id == id } }

    /// The walk's notifications gate: the onboarding agent asks for
    /// notifications in its chat, with the step's card, and nowhere else
    /// (Steve, 2026-12-21), so the walk passes the gate over unless it holds
    /// the person back; finishing skips it. Whether the phone allowed them
    /// before says nothing of the step.
    public func notificationsInChat() -> Onboarding {
        var shaped = self
        shaped.gates.removeAll { if case .notifications = $0.kind { !$0.blocking } else { false } }
        return shaped
    }

    /// The server takes no payments now (`GET /v0/payments` says
    /// `enabled: false`), yet still reports both payment gates as ones the
    /// person can complete: Add a card and Add credit are passed over
    /// unless one holds the person back.
    public func paymentsOff(_ off: Bool) -> Onboarding {
        guard off else { return self }
        var shaped = self
        shaped.gates.removeAll { $0.isPayment && !$0.blocking }
        return shaped
    }

    /// An open payment gate the person could stand on: whether to ask
    /// `GET /v0/payments` if payments are on.
    public var asksPayments: Bool { gates.contains { $0.isPayment && $0.isPending } }

    /// The events after which it is read again; the app coming back to the
    /// foreground reads it too (a sign-in on another phone sends nothing).
    public static let refreshEvents = [
        "onboarding.updated", "profile.updated", "bot.updated", "config.updated", "plugins.changed",
        "invite.created", "member.updated", "member.removed",
    ]
}

/// One step the server holds the person to.
public struct OnboardingGate: Decodable, Equatable, Sendable {
    public enum Scope: String, Sendable { case member, server }
    public enum Requirement: String, Sendable { case optional, required }
    public enum Status: String, Sendable { case done, open, skipped, unavailable }

    /// What the gate asks, with what its screen needs. `unknown`: a gate
    /// this app can't show (a newer one, or one it couldn't read).
    public enum Kind: Equatable, Sendable {
        case profile
        case inference(Inference)
        case plugins(Plugins)
        /// One of the person's computers runs their agents' work: added on a
        /// computer, so a phone passes it over (`OnboardingPlan.passesOver`).
        case computer(Computer)
        case teammates(Teammates)
        /// One of the person's phones or tablets has reported itself
        /// (`PUT /v0/environment`): this phone does as it signs in, so a
        /// phone passes it over (`OnboardingPlan.passesOver`).
        case mobileApp(MobileApp)
        /// Turn on notifications: done once the person consents
        /// (`NotificationConsent`), on any device.
        case notifications(Notifications)
        /// A card on file (`hasPaymentMethod`), through Stripe's page: Add
        /// a card. Only owners (`payments.manage`) can complete it.
        case paymentMethod
        /// Credit bought (`hasCredit`), through Stripe's page: Add credit, a
        /// top-up that pays for Happy Inference. Only owners
        /// (`payments.manage`) can complete it.
        case payment(Payment)
        /// Wait for desktop setup, on a pairing or a Cloud handoff.
        case setup
        /// Server-required desktop setup, before any handoff is in flight.
        case computerSignIn
        case unknown
    }

    /// Gates the server no longer has, which one deployed before their
    /// removal may still send: never a step. `avatar`: the photo is an
    /// optional field of the profile step. `adminBot`: the Chief of Staff
    /// is no longer named during onboarding (desktop removed it too).
    public static let retired: Set<String> = ["avatar", "adminBot"]

    /// `connected`: the team's or the person's own providers;
    /// `freeModel`: whether the operator's free model runs meanwhile;
    /// `found`: the AI sign-ins and keys a look at the person's own
    /// computers found that can still be imported (`Found`).
    public struct Inference: Decodable, Equatable, Sendable {
        public var connected: [String]
        public var freeModel: Bool
        public var found: [Found]

        /// A previous onboarding search was denied, declined or timed out.
        var discoveryAccessDecided = false
        enum CodingKeys: String, CodingKey { case connected, freeModel, found, discoveryAccess }
        public init(connected: [String] = [], freeModel: Bool = false, found: [Found] = []) {
            self.connected = connected; self.freeModel = freeModel; self.found = found
        }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            discoveryAccessDecided = c.contains(.discoveryAccess) && (try? c.decodeNil(forKey: .discoveryAccess)) != true
            connected = ((try? c.decodeIfPresent([Lossy<String>].self, forKey: .connected)) ?? []).compactMap(\.value)
            freeModel = (try? c.decodeIfPresent(Bool.self, forKey: .freeModel)) ?? false
            found = ((try? c.decodeIfPresent([Lossy<Found>].self, forKey: .found)) ?? []).compactMap(\.value)
        }
    }

    /// One AI sign-in or key the latest look at one of the person's own
    /// computers found (`/v0/computers/{id}/inference-discovery`), which
    /// the computer imports when asked: no secret, email or account name.
    public struct Found: Decodable, Equatable, Sendable, Identifiable {
        public enum Kind: String, Decodable, Sendable { case oauth, apiKey = "api_key" }
        public var computerId: String
        /// The computer's name; nil when it has none.
        public var computer: String?
        /// The discovery item's ID on that computer.
        public var itemId: String
        /// `codex`, `claude-code`, `openai`, …
        public var provider: String
        /// The vendor as people know it: `ChatGPT`, `Claude`, `OpenAI`.
        public var service: String
        /// `max`, `plus`, `pro`; nil when the sign-in says none.
        public var plan: String?
        public var kind: Kind
        public var id: String { computerId + ":" + itemId }

        public init(computerId: String, computer: String?, itemId: String, provider: String, service: String, plan: String? = nil, kind: Kind) {
            self.computerId = computerId; self.computer = computer; self.itemId = itemId
            self.provider = provider; self.service = service; self.plan = plan; self.kind = kind
        }
    }

    /// The plugins the server asks for; with none required, any one
    /// active completes the gate.
    public struct Plugins: Decodable, Equatable, Sendable {
        public struct Plugin: Decodable, Equatable, Sendable {
            public var id: String
            public var name: String
            public var required: Bool
            public var active: Bool
        }
        public var required: [String]
        public var plugins: [Plugin]

        enum CodingKeys: String, CodingKey { case required, plugins }
        public init(required: [String] = [], plugins: [Plugin] = []) { self.required = required; self.plugins = plugins }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            required = (try? c.decodeIfPresent([String].self, forKey: .required)) ?? []
            plugins = ((try? c.decodeIfPresent([Lossy<Plugin>].self, forKey: .plugins)) ?? []).compactMap(\.value)
        }

        /// The gate's screen on a phone: GitHub first, always (the step's
        /// list is the app's own, so it is there on the first frame
        /// whatever the server has said yet; Kirill, 2026-12-15), then the
        /// plugins the server needs, in its order; each active as the
        /// catalog's installations say, else as the gate did. Every other
        /// tool is only shown (`sections`), never set up here.
        public func rows(_ catalog: PluginCatalog?) -> [Plugin] {
            let needed = plugins.filter { $0.required || required.contains($0.id) }
            let github = needed.first { $0.id == Self.github } ?? plugins.first { $0.id == Self.github }
                ?? Plugin(id: Self.github, name: Self.shipped.first { $0.id == Self.github }?.name ?? "GitHub", required: false, active: false)
            return ([github] + needed.filter { $0.id != Self.github }).map { plugin in
                var plugin = plugin
                if let installations = catalog?.installations {
                    plugin.active = installations.contains { $0.pluginId == plugin.id && $0.status == .active }
                }
                return plugin
            }
        }

        /// The groups the other tools are shown in on a phone (Android's
        /// `ToolJob`), a card each, with the plugins each lists in order;
        /// `more` is the library's card (`moreFirst`).
        public enum Group: Equatable, Sendable { case ship, apps, more }
        static let groups: [(Group, [String])] = [
            (.ship, ["vercel", "cloudflare", "kubernetes", "grafana", "gitlab"]),
            (.apps, ["app_store", "google_play", "revenuecat", "stripe", "search_console"]),
        ]
        /// What the last card shows.
        static let moreFirst = ["browser_use", "firecrawl", "telegram", "browserbase", "mcp"]
        /// At most this many logos a card: one line of them. Plugins lists every one.
        public static let perGroup = 5

        /// One tool on a card, as the app ships it: happy-cluster's id,
        /// which a tap opens its plugin's page by, and its name.
        public struct Tool: Equatable, Sendable {
            public var id: String
            public var name: String
        }

        /// Every plugin the step names (GitHub, the groups' and
        /// `moreFirst`), as the app ships it: happy-cluster's id and its
        /// name (a brand's, never translated). The app carries each one's
        /// logo too (`plugin_logo_<id>.png`, `OnboardingToolLogos`), so
        /// the step draws them on its first frame, with no catalog and no
        /// network (Kirill, 2026-12-15; Android's `BUNDLED_TOOLS`). A
        /// plugin added to the step is added here with its logo.
        public static let shipped: [(id: String, name: String)] = [
            ("github", "GitHub"), ("vercel", "Vercel"), ("cloudflare", "Cloudflare"), ("kubernetes", "Kubernetes"), ("grafana", "Grafana"),
            ("gitlab", "GitLab"), ("app_store", "App Store Connect"), ("google_play", "Google Play"), ("revenuecat", "RevenueCat"),
            ("stripe", "Stripe"), ("search_console", "Google Search Console"), ("browser_use", "Browser Use"), ("firecrawl", "Firecrawl"),
            ("telegram", "Telegram Bot"), ("browserbase", "Browserbase"), ("mcp", "Remote MCP"),
        ]

        /// GitHub's web sign-in, as happy-cluster's GitHub plugin names it
        /// (`hc-plugins-github`: the method that installs Happy's App).
        /// The app's own word for it, so Connect goes there with nothing
        /// asked of the catalog (Kirill, 2026-12-15); it changes here if
        /// the plugin ever renames it.
        public static let githubSignIn = "install"

        /// The other tools, by group: the app's own lists (`groups`,
        /// `moreFirst`, each by its `shipped` name), never the server's, so
        /// the cards are whole on the step's first frame, each logo opens
        /// its plugin from then on, and nothing the server says later
        /// adds, removes or moves one (Kirill, 2026-12-15). A tool with a
        /// row of its own (`rows`) is not also on a card.
        public func sections(_ catalog: PluginCatalog?) -> [(group: Group, tools: [Tool])] {
            let shown = Set(rows(catalog).map(\.id))
            return (Self.groups + [(Group.more, Self.moreFirst)]).map { group, ids in
                (group: group, tools: ids.filter { !shown.contains($0) }.prefix(Self.perGroup).compactMap { id in
                    Self.shipped.first { $0.id == id }.map { Tool(id: $0.id, name: $0.name) }
                })
            }.filter { !$0.tools.isEmpty }
        }

        /// How many plugins the server's library holds, as the last card
        /// says it: the catalog's integrations rounded down to tens
        /// ("40+"); nil under ten, where the card names no number.
        public static func libraryCount(_ catalog: PluginCatalog?) -> Int? {
            let tens = (catalog?.integrations.count ?? 0) / 10 * 10
            return tens >= 10 ? tens : nil
        }

        /// Whether anything the step offers is connected: one of `rows`,
        /// or any other integration of the catalog; before the catalog
        /// answers, as the gate said.
        public func toolConnected(_ catalog: PluginCatalog?) -> Bool {
            if rows(catalog).contains(where: \.active) { return true }
            guard let catalog, let installations = catalog.installations else { return plugins.contains(where: \.active) }
            let integrations = Set(catalog.integrations.map(\.id))
            return installations.contains { $0.status == .active && integrations.contains($0.pluginId) }
        }

        static let github = "github"
    }

    public struct Teammates: Decodable, Equatable, Sendable {
        public var invited: Bool
        public var members: Int

        enum CodingKeys: String, CodingKey { case invited, members }
        public init(invited: Bool = false, members: Int = 1) { self.invited = invited; self.members = members }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            invited = (try? c.decodeIfPresent(Bool.self, forKey: .invited)) ?? false
            members = (try? c.decodeIfPresent(Int.self, forKey: .members)) ?? 1
        }
    }

    /// The amounts a top-up offers, in `currency`'s minor units, in the
    /// server's order; `requiredForInference`: the team runs on Happy
    /// Inference with no credit, so the gate is required.
    public struct Payment: Decodable, Equatable, Sendable {
        /// What a server that names no amounts offers.
        public static let standard: [Int64] = [500, 1000, 2000]
        /// The amount chosen when the step opens, where the server offers it.
        public static let preferred: Int64 = 1000

        public var amounts: [Int64]
        public var currency: String
        public var requiredForInference: Bool
        public var hasCredit: Bool
        public var hasPaymentMethod: Bool

        enum CodingKeys: String, CodingKey { case amounts, currency, requiredForInference, hasCredit, hasPaymentMethod }
        public init(amounts: [Int64] = Payment.standard, currency: String = "usd", requiredForInference: Bool = false,
                    hasCredit: Bool = false, hasPaymentMethod: Bool = false) {
            self.amounts = amounts; self.currency = currency; self.requiredForInference = requiredForInference
            self.hasCredit = hasCredit; self.hasPaymentMethod = hasPaymentMethod
        }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let amounts = ((try? c.decodeIfPresent([Lossy<Int64>].self, forKey: .amounts)) ?? []).compactMap(\.value).filter { $0 > 0 }
            self.amounts = amounts.isEmpty ? Self.standard : amounts
            let currency = (try? c.decodeIfPresent(String.self, forKey: .currency))?.lowercased() ?? ""
            self.currency = currency.isEmpty ? "usd" : currency
            requiredForInference = (try? c.decodeIfPresent(Bool.self, forKey: .requiredForInference)) ?? false
            hasCredit = (try? c.decodeIfPresent(Bool.self, forKey: .hasCredit)) ?? false
            hasPaymentMethod = (try? c.decodeIfPresent(Bool.self, forKey: .hasPaymentMethod)) ?? false
        }

        /// The amount chosen when the step opens: $10 where offered, else
        /// the middle one.
        public var initial: Int64 {
            amounts.contains(Self.preferred) ? Self.preferred : amounts[amounts.count / 2]
        }
    }

    /// `own`: one of the person's own computers runs work now.
    public struct Computer: Decodable, Equatable, Sendable {
        public var own: Bool

        // The gate lists only the caller's private computers and team-shared ones.
        // The discovery API additionally checks ownership and personal status.
        var discoveryCandidates: Set<String> = []
        private struct Listed: Decodable {
            var id, access, status: String
            var runsWork: Bool
        }
        enum CodingKeys: String, CodingKey { case own, computers }
        public init(own: Bool = false) { self.own = own }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            own = (try? c.decode(Bool.self, forKey: .own)) ?? false
            guard own, let listed = try? c.decode([Lossy<Listed>].self, forKey: .computers) else { return }
            for case let computer? in listed.map(\.value) where computer.access == "private" && computer.status == "online" && computer.runsWork && !computer.id.isEmpty {
                discoveryCandidates.insert(computer.id)
            }
        }
    }

    /// The stores' pages, where the server names them.
    public struct MobileApp: Decodable, Equatable, Sendable {
        public var appStoreUrl: String?
        public var playStoreUrl: String?
        public init(appStoreUrl: String? = nil, playStoreUrl: String? = nil) { self.appStoreUrl = appStoreUrl; self.playStoreUrl = playStoreUrl }
    }

    /// `registered`: this person has a live push registration from a phone.
    public struct Notifications: Decodable, Equatable, Sendable {
        public var registered: Bool
        /// The person's consent on this server, which is what completes the gate.
        public var consent: NotificationConsent
        enum CodingKeys: String, CodingKey { case registered, consent }
        public init(registered: Bool = false, consent: NotificationConsent = .unasked) { self.registered = registered; self.consent = consent }
        public init(from decoder: Decoder) throws {
            let c = try? decoder.container(keyedBy: CodingKeys.self)
            registered = (try? c?.decodeIfPresent(Bool.self, forKey: .registered)) ?? false
            consent = (try? c?.decodeIfPresent(NotificationConsent.self, forKey: .consent)) ?? .unasked
        }
    }

    public var id: String
    public var scope: Scope
    public var requirement: Requirement
    public var status: Status
    /// The server's: required, and open or not yet able to be told.
    public var blocking: Bool
    /// Whether the person's role lets them complete it.
    public var canComplete: Bool
    public var kind: Kind

    public init(id: String, scope: Scope = .member, requirement: Requirement = .optional, status: Status = .open,
                blocking: Bool? = nil, canComplete: Bool = true, kind: Kind) {
        self.id = id; self.scope = scope; self.requirement = requirement; self.status = status
        self.blocking = blocking ?? (requirement == .required && (status == .open || status == .unavailable))
        self.canComplete = canComplete; self.kind = kind
    }

    enum CodingKeys: String, CodingKey { case id, scope, requirement, status, blocking, canComplete, data }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        blocking = (try? c.decodeIfPresent(Bool.self, forKey: .blocking)) ?? false
        canComplete = (try? c.decodeIfPresent(Bool.self, forKey: .canComplete)) ?? false
        let scope = (try? c.decodeIfPresent(String.self, forKey: .scope)).flatMap { $0.flatMap(Scope.init(rawValue:)) }
        let requirement = (try? c.decodeIfPresent(String.self, forKey: .requirement)).flatMap { $0.flatMap(Requirement.init(rawValue:)) }
        let status = (try? c.decodeIfPresent(String.self, forKey: .status)).flatMap { $0.flatMap(Status.init(rawValue:)) }
        self.scope = scope ?? .server
        self.requirement = requirement ?? (blocking ? .required : .optional)
        self.status = status ?? (blocking ? .open : .unavailable)
        // A gate whose words this app doesn't know, or whose data it can't
        // read, is one it can't show.
        guard scope != nil, requirement != nil, status != nil else { kind = .unknown; return }
        func data<T: Decodable>(_ type: T.Type) -> T? { try? c.decode(T.self, forKey: .data) }
        kind = switch id {
        case "profile": .profile
        case "computer": .computer(data(Computer.self) ?? Computer())
        case "inference": .inference(data(Inference.self) ?? Inference())
        case "plugins": .plugins(data(Plugins.self) ?? Plugins())
        case "teammates": .teammates(data(Teammates.self) ?? Teammates())
        case "mobileApp": .mobileApp(data(MobileApp.self) ?? MobileApp())
        case "notifications": .notifications(data(Notifications.self) ?? Notifications())
        case "paymentMethod": .paymentMethod
        case "payment": .payment(data(Payment.self) ?? Payment())
        default: .unknown
        }
    }

    /// Add a card (`paymentMethod`) or Add credit (`payment`).
    public var isPayment: Bool {
        switch kind {
        case .paymentMethod, .payment: true
        default: false
        }
    }

    /// Still the person's to see to: it blocks them, or it is an optional
    /// step they can take and have neither taken nor skipped.
    public var isPending: Bool {
        blocking || (requirement == .optional && status == .open && canComplete)
    }
}

/// `POST /v0/onboarding/complete` refused: these gates still block.
public struct OnboardingIncomplete: Error, Equatable, Sendable {
    public var blocking: [String]
}

/// `POST /v0/onboarding/complete`'s answer. `landingAgentId`: the person's
/// own Chief of Staff, nil for home. `chiefStarted`: its first prompt was
/// sent; false only when asked to wait (`chiefIntro`), true from a server
/// that doesn't say.
public struct OnboardingCompletion: Equatable, Sendable {
    public var landingAgentId: String?
    public var chiefStarted: Bool

    public init(landingAgentId: String? = nil, chiefStarted: Bool = true) {
        self.landingAgentId = landingAgentId; self.chiefStarted = chiefStarted
    }
}

/// Display names and the computer mark for servers predating handoffs.
/// A session's onboarding response is never cached by server address.
public enum OnboardingCache {
    private static let titlesKey = "happy.cloud.titles.v1"

    /// The server's name as its team sees it (Happy Cloud's display
    /// name), kept when the phone joins or makes it, for the steps to say.
    public static func title(_ server: String) -> String? {
        (UserDefaults.standard.dictionary(forKey: titlesKey) as? [String: String])?[server]
    }

    public static func keepTitle(_ title: String, for server: String) {
        var kept = UserDefaults.standard.dictionary(forKey: titlesKey) as? [String: String] ?? [:]
        guard kept[server] != title else { return }
        kept[server] = title
        UserDefaults.standard.set(kept, forKey: titlesKey)
    }

    private static let walkingKey = "happy.cloud.walking.v1"

    /// The connections whose walk was under way when last seen: launched
    /// into one, home is covered from its first frame until the walk is
    /// over it or the server says nothing is left (`OnboardingFlow.walks`).
    public static func walking(_ connection: String) -> Bool {
        (UserDefaults.standard.stringArray(forKey: walkingKey) ?? []).contains(connection)
    }

    public static func keepWalking(_ walking: Bool, for connection: String) {
        var kept = UserDefaults.standard.stringArray(forKey: walkingKey) ?? []
        guard kept.contains(connection) != walking else { return }
        if walking { kept.append(connection) } else { kept.removeAll { $0 == connection } }
        UserDefaults.standard.set(kept, forKey: walkingKey)
    }
}

extension AgentClient {
    public func onboarding() async throws -> Onboarding {
        try await resolveOnboarding(decode(Onboarding.self, "GET", "/v0/onboarding"))
    }

    /// Only an already open chat can own the walk. Its read also reports this phone's presence.
    private func resolveOnboarding(_ answer: Onboarding) async throws -> Onboarding {
        guard answer.hasOpenChat else { return answer }
        let chat = try await decode(JSONValue.self, "GET", "/v0/onboarding/chat?wait=0")
        if chat["status"]?.stringValue == "completed" {
            return try await decode(Onboarding.self, "GET", "/v0/onboarding")
        }
        var resolved = answer
        resolved.continueOnDesktop = chat["continue_on_desktop"]?.boolValue == true
        return resolved
    }

    /// Skips an optional gate: for the person alone (a member gate) or the
    /// whole team (a server gate). Answers what onboarding is now.
    public func skipOnboardingGate(_ id: String, sessionBinding: String? = nil) async throws -> Onboarding {
        try await resolveOnboarding(decode(Onboarding.self, "POST", "/v0/onboarding/gates/\(Self.escape(id))/skip", json: Self.onboardingBody(sessionBinding)))
    }

    /// The person's consent to notifications on this server, shared by all
    /// their devices (`GET /v0/notifications/consent`).
    public func notificationConsent() async throws -> NotificationConsent {
        try await decode(NotificationConsent.Answer.self, "GET", "/v0/notifications/consent").consent
    }

    /// Records it (`PUT /v0/notifications/consent`): the notifications
    /// card's Turn on mobile notifications grants it, which is the step
    /// done. Each of the person's phones then asks its OS when it next
    /// shows (`NotificationConsent.follow`).
    @discardableResult
    public func setNotificationConsent(_ consent: NotificationConsent) async throws -> NotificationConsent {
        try await decode(NotificationConsent.Answer.self, "PUT", "/v0/notifications/consent", json: .object(["consent": .string(consent.rawValue)])).consent
    }

    /// The onboarding chat's step card the agent waits on, on this server
    /// (`GET /v0/onboarding/chat`): its item and step; nil when it waits on
    /// none (another input, working, or no chat).
    public func awaitedOnboardingStep() async throws -> (item: String, step: String)? {
        let read = try await decode(JSONValue.self, "GET", "/v0/onboarding/chat")
        guard read["continue_on_desktop"]?.boolValue != true, read["status"]?.stringValue == "waiting", let item = read["awaiting"]?.stringValue,
              read["input"]?["kind"]?.stringValue == "step", let step = read["input"]?["step"]?.stringValue else { return nil }
        return (item, step)
    }

    /// Answers the step card `replyTo` from this app (`POST /v0/onboarding/chat/messages {reply_to, step}`): what the
    /// step came to here, `installed` or `skipped`. A hidden item: the card says it. Refused (another card is live,
    /// or the step is another device's) it changes nothing.
    public func answerOnboardingStep(replyTo: String, step: String, outcome: OnboardingStepAnswer) async throws {
        _ = try await decode(JSONValue.self, "POST", "/v0/onboarding/chat/messages", json: .object([
            "reply_to": .string(replyTo), "step": .object(["id": .string(step), "outcome": .string(outcome.rawValue)]),
        ]))
    }

    private static func onboardingBody(_ sessionBinding: String?) -> JSONValue {
        .object(sessionBinding.map { ["sessionBinding": .string($0)] } ?? [:])
    }

    /// Only a grant the relay definitively refused may be cancelled here.
    /// The ID prevents an old response from cancelling a replacement grant.
    public func cancelDesktopHandoff(_ id: String) async throws {
        _ = try await send("POST", "/v0/onboarding/desktop/cancel", json: .object(["handoffId": .string(id)]))
    }

    /// Finishes onboarding, skipping every optional gate still open that the
    /// person can complete. Throws `OnboardingIncomplete` while a gate blocks.
    /// `chiefIntro`: the Chief of Staff's first prompt waits for the intro
    /// page's Start (`startChiefOfStaff`) rather than going now, before a
    /// provider just set up counts. Answers the conversation the person
    /// lands in and whether that prompt went.
    @discardableResult
    public func completeOnboarding(sessionBinding: String? = nil, chiefIntro: Bool = false) async throws -> OnboardingCompletion {
        var fields = sessionBinding.map { ["sessionBinding": JSONValue.string($0)] } ?? [:]
        if chiefIntro { fields["chiefIntro"] = .bool(true) }
        let body = try JSONEncoder().encode(JSONValue.object(fields))
        let response = try await transport.request(method: "POST", path: "/v0/onboarding/complete", credential: token, body: body, headers: [:], category: .query)
        if response.status == 401 { throw AgentClientError.revoked }
        if let refusal = Self.incomplete(response) { throw refusal }
        let answer = try? JSONValue.decode(try Self.checked(response).body)
        let landing = answer?["landOn"]?.stringValue == "chief" ? answer?["landingAgentId"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } : nil
        return OnboardingCompletion(landingAgentId: landing, chiefStarted: answer?["chiefStarted"]?.boolValue ?? true)
    }

    /// Sends the person's Chief of Staff its first prompt: the intro page's
    /// Start. Once only; a repeat sends nothing and answers the same
    /// conversation. Throws `OnboardingIncomplete` while onboarding isn't
    /// finished. Answers the conversation to open.
    public func startChiefOfStaff(sessionBinding: String? = nil) async throws -> String {
        let body = try JSONEncoder().encode(Self.onboardingBody(sessionBinding))
        let response = try await transport.request(method: "POST", path: "/v0/onboarding/chief/start", credential: token, body: body, headers: [:], category: .query)
        if response.status == 401 { throw AgentClientError.revoked }
        if let refusal = Self.incomplete(response) { throw refusal }
        let answer = try JSONValue.decode(try Self.checked(response).body)
        guard let agent = answer["agentId"]?.stringValue, !agent.isEmpty else { throw AgentClientError.invalidResponse }
        return agent
    }

    private static func incomplete(_ response: HTTP1Response) -> OnboardingIncomplete? {
        guard response.status == 409, let body = try? JSONValue.decode(response.body), body["code"]?.stringValue == "onboarding_incomplete" else { return nil }
        return OnboardingIncomplete(blocking: body["blocking"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }
}

/// Whether the person wants notifications on a server: one value per
/// server and member, shared by every device of theirs. Given on any of
/// them (the onboarding chat's notifications card, on a computer too), each
/// phone asks its OS for permission the next time it shows.
/// What a step came to on the app that did it, as the step card's answer.
public enum OnboardingStepAnswer: String, Codable, Equatable, Sendable {
    case installed, skipped
}

public enum NotificationConsent: String, Codable, Equatable, Sendable {
    case granted, declined, unasked

    /// A value this build doesn't know reads as not asked.
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unasked
    }

    /// Its change, as the server publishes it to the person.
    public static let event = "notifications.consent.updated"

    struct Answer: Decodable { var consent: NotificationConsent }
}
