import Foundation
import HappyCore
import HappyWire

/// The events happy-ios may send, as `docs/analytics-catalog.json` lists
/// them for `ios`. Every value is one of the catalog's closed words, a
/// count, a bool or a version the schema checks; nothing here
/// can carry text, an id, a name or an address. `AnalyticsCatalogContractTests`
/// holds these enums to the JSON.
public enum AnalyticsEvent: Equatable, Sendable {
    // MARK: Errors
    case chatFailureShown(kind: FailureKind, providerKind: ProviderKind?, isPool: Bool, target: ChatTarget, sessionClient: SessionClient,
                          providerErrorCode: ProviderErrorCode? = nil)
    case chatFailureActionClicked(kind: FailureKind, action: FailureAction)
    case agentConnectionLost(transport: ConnectionTransport, code: ConnectionCode, outcome: ConnectionOutcome, duration: DurationBucket)
    case errorShown(area: ErrorArea, code: ErrorCode)
    case appCrashed(process: CrashProcess, reason: CrashReason, crashedVersion: String?, signature: CrashSignature? = nil)
    case mobilePairingFailed(method: PairingMethod, start: PairingStart?, errorCode: PairingErrorCode)
    case signInFailed(method: SignInMethod, errorCode: SignInErrorCode, provider: SignInProvider? = nil)
    case voiceSessionError(errorCode: VoiceErrorCode, duration: DurationBucket?)
    case paywallError(product: Product, errorCode: PaywallErrorCode)
    case onboardingGateBlocked(gate: OnboardingGate, reason: GateBlockReason)
    case signInCancelled(method: SignInStartMethod, surface: OnboardingSurface, provider: SignInProvider? = nil)
    case cloudServerJoinFailed(via: JoinFailedVia, errorCode: JoinErrorCode)

    // MARK: Usage
    case appOpened(isColdStart: Bool, config: AppConfig)
    case messageSent(MessageSent)
    case conversationCreated(source: ConversationSource, modelFamily: ModelFamily?, modelProviderKind: ProviderKind?, effort: Effort?)
    case botCreated(source: BotSource, result: CreateResult, errorCode: CreateErrorCode?)
    case taskCreated(source: TaskSource, result: CreateResult, errorCode: CreateErrorCode?)
    case mobilePairingCompleted(method: PairingMethod, start: PairingStart?)
    case mobilePairingCancelled(method: PairingMethod, start: PairingStart?)
    case teamServerSignedIn
    case voiceSessionStopped(duration: DurationBucket)
    case paywallPresented(product: Product)
    case paywallPurchased(product: Product)
    case paywallRestored(product: Product)
    case paywallCancelled(product: Product)
    case onboardingCompleted(part: OnboardingPart, landsOn: LandsOn, duration: DurationBucket?, avatar: InterviewAvatar? = nil)
    case onboardingWayChosen(way: OnboardingWay, surface: WaySurface)
    case onboardingStepViewed(step: OnboardingStep, surface: OnboardingSurface?, previous: Place? = nil, avatar: InterviewAvatar? = nil,
                              welcomeVariant: WelcomeVariant? = nil)
    case signInCompleted(method: SignInCompletedMethod, isNewAccount: Bool?, surface: OnboardingSurface, provider: SignInProvider? = nil)
    case signInStarted(method: SignInStartMethod, surface: OnboardingSurface, provider: SignInProvider? = nil)
    case permissionResult(permission: Permission, result: PermissionResult, surface: PermissionSurface)
    case cloudDeliveryChanged(outcome: Happening.CloudDelivery, duration: DurationBucket)
    case cloudRecoveryCompleted(duration: DurationBucket)
    case cloudSyncFailed(surface: Happening.CloudSurface)
    case cloudServerCreated(result: CreateResult, errorCode: CreateErrorCode?, duration: DurationBucket)
    case cloudServerJoined(via: JoinVia)
    /// Home's notice that a kept waitlisted Happy Cloud server was let in.
    case cloudWaitlistNoticeShown, cloudWaitlistNoticeOpened, cloudWaitlistNoticeDismissed
    case onboardingGateViewed(gate: OnboardingGate, part: OnboardingPart, requirement: GateRequirement, previous: Place? = nil)
    case onboardingGateCompleted(gate: OnboardingGate, part: OnboardingPart, outcome: GateOutcome, duration: DurationBucket, providerKind: ProviderKind?)
    case inviteCreated(method: InviteMethod, role: InviteRole, surface: InviteSurface)
    case ratingLinkShown, ratingLinkClicked
    case screenViewed(Screen, conversationKind: ConversationKind? = nil, artifactType: ArtifactType? = nil, previous: Place? = nil)
    case accountSwitched(from: AccountKind, to: AccountKind)

    // MARK: Onboarding, accounts, Settings and configuration
    case controlUsed(ControlUse)
    case configStarted(ConfigChange)
    case configEnded(ConfigChange, result: ConfigResult, errorCode: ConfigErrorCode?, duration: DurationBucket)
    case onboardingLeft(OnboardingLeft)

    // MARK: Happy Cloud's onboarding chat
    case onboardingChatPromptShown(ChatPromptShown)
    case onboardingChatPromptAnswered(ChatPromptAnswered)
    case onboardingChatFailed(ChatFailed)
    case onboardingChatCompleted(duration: DurationBucket, prompts: Int, surface: OnboardingSurface, avatar: InterviewAvatar?)

    public var name: String {
        switch self {
        case .chatFailureShown: "chat_failure_shown"
        case .chatFailureActionClicked: "chat_failure_action_clicked"
        case .agentConnectionLost: "agent_connection_lost"
        case .errorShown: "error_shown"
        case .appCrashed: "app_crashed"
        case .mobilePairingFailed: "mobile_pairing_failed"
        case .signInFailed: "sign_in_failed"
        case .voiceSessionError: "voice_session_error"
        case .paywallError: "paywall_error"
        case .onboardingGateBlocked: "onboarding_gate_blocked"
        case .signInCancelled: "sign_in_cancelled"
        case .cloudServerJoinFailed: "cloud_server_join_failed"
        case .appOpened: "app_opened"
        case .messageSent: "message_sent"
        case .conversationCreated: "conversation_created"
        case .botCreated: "bot_created"
        case .taskCreated: "task_created"
        case .mobilePairingCompleted: "mobile_pairing_completed"
        case .mobilePairingCancelled: "mobile_pairing_cancelled"
        case .teamServerSignedIn: "team_server_signed_in"
        case .voiceSessionStopped: "voice_session_stopped"
        case .paywallPresented: "paywall_presented"
        case .paywallPurchased: "paywall_purchased"
        case .paywallRestored: "paywall_restored"
        case .paywallCancelled: "paywall_cancelled"
        case .onboardingCompleted: "onboarding_completed"
        case .onboardingWayChosen: "onboarding_way_chosen"
        case .onboardingStepViewed: "onboarding_step_viewed"
        case .signInCompleted: "sign_in_completed"
        case .signInStarted: "sign_in_started"
        case .permissionResult: "permission_result"
        case .cloudDeliveryChanged: "cloud_delivery_changed"
        case .cloudRecoveryCompleted: "cloud_recovery_completed"
        case .cloudSyncFailed: "cloud_sync_failed"
        case .cloudServerCreated: "cloud_server_created"
        case .cloudServerJoined: "cloud_server_joined"
        case .cloudWaitlistNoticeShown: "cloud_waitlist_notice_shown"
        case .cloudWaitlistNoticeOpened: "cloud_waitlist_notice_opened"
        case .cloudWaitlistNoticeDismissed: "cloud_waitlist_notice_dismissed"
        case .onboardingGateViewed: "onboarding_gate_viewed"
        case .onboardingGateCompleted: "onboarding_gate_completed"
        case .inviteCreated: "invite_created"
        case .ratingLinkShown: "rating_link_shown"
        case .ratingLinkClicked: "rating_link_clicked"
        case .screenViewed: "screen_viewed"
        case .accountSwitched: "account_switched"
        case .controlUsed: "control_used"
        case .configStarted: "config_started"
        case .configEnded: "config_ended"
        case .onboardingLeft: "onboarding_left"
        case .onboardingChatPromptShown: "onboarding_chat_prompt_shown"
        case .onboardingChatPromptAnswered: "onboarding_chat_prompt_answered"
        case .onboardingChatFailed: "onboarding_chat_failed"
        case .onboardingChatCompleted: "onboarding_chat_completed"
        }
    }

    public var properties: [String: JSONValue] {
        switch self {
        case .chatFailureShown(let kind, let providerKind, let isPool, let target, let sessionClient, let providerErrorCode):
            ["kind": .word(kind), "provider_kind": .word(providerKind), "is_pool": .bool(isPool), "target": .word(target), "session_client": .word(sessionClient),
             "provider_error_code": .word(providerErrorCode)]
        case .chatFailureActionClicked(let kind, let action):
            ["kind": .word(kind), "action": .word(action)]
        case .agentConnectionLost(let transport, let code, let outcome, let duration):
            // The full-window recovery screen is desktop's; a phone has none.
            ["transport": .word(transport), "code": .word(code), "outcome": .word(outcome), "duration": .word(duration), "is_recovery_screen_shown": .bool(false)]
        case .errorShown(let area, let code):
            ["area": .word(area), "code": .word(code)]
        case .appCrashed(let process, let reason, let crashedVersion, let signature):
            ["process": .word(process), "reason": .word(reason), "crashed_version": AnalyticsSchema.version(crashedVersion).map(JSONValue.string) ?? .null]
                .merging(signature?.properties ?? [:]) { $1 }
        case .mobilePairingFailed(let method, let start, let errorCode):
            Self.pairing(method, start).merging(["error_code": .word(errorCode)]) { $1 }
        case .signInFailed(let method, let errorCode, let provider):
            ["method": .word(method), "error_code": .word(errorCode)].merging(Self.provider(provider, happyCloud: method == .happyCloud)) { $1 }
        case .voiceSessionError(let errorCode, let duration):
            ["error_code": .word(errorCode), "duration": .word(duration)]
        case .paywallError(let product, let errorCode):
            ["product": .word(product), "error_code": .word(errorCode)]
        case .onboardingGateBlocked(let gate, let reason):
            ["gate": .word(gate), "reason": .word(reason)]
        case .signInStarted(let method, let surface, let provider), .signInCancelled(let method, let surface, let provider):
            ["method": .word(method), "surface": .word(surface)].merging(Self.provider(provider, happyCloud: method == .happyCloud)) { $1 }
        case .cloudServerJoinFailed(let via, let errorCode):
            ["via": .word(via), "error_code": .word(errorCode)]
        case .permissionResult(let permission, let result, let surface):
            ["permission": .word(permission), "result": .word(result), "surface": .word(surface)]
        case .appOpened(let isColdStart, let config):
            config.properties.merging(["is_cold_start": .bool(isColdStart)]) { $1 }
        case .messageSent(let message):
            message.properties
        case .conversationCreated(let source, let modelFamily, let modelProviderKind, let effort):
            ["source": .word(source), "model_family": .word(modelFamily), "model_provider_kind": .word(modelProviderKind), "effort": .word(effort)]
        case .botCreated(let source, let result, let errorCode):
            Self.created(result, errorCode).merging(["source": .word(source)]) { $1 }
        case .taskCreated(let source, let result, let errorCode):
            Self.created(result, errorCode).merging(["source": .word(source)]) { $1 }
        case .mobilePairingCompleted(let method, let start), .mobilePairingCancelled(let method, let start):
            Self.pairing(method, start)
        case .voiceSessionStopped(let duration):
            ["duration": .word(duration)]
        case .paywallPresented(let product), .paywallPurchased(let product), .paywallRestored(let product), .paywallCancelled(let product):
            ["product": .word(product)]
        case .teamServerSignedIn, .cloudWaitlistNoticeShown, .cloudWaitlistNoticeOpened, .cloudWaitlistNoticeDismissed:
            [:]
        case .onboardingCompleted(let part, let landsOn, let duration, let avatar):
            ["part": .word(part), "lands_on": .word(landsOn)].merging(duration.map { ["duration": .word($0)] } ?? [:]) { $1 }
                .merging(avatar.map { ["interview_avatar": .string($0.rawValue)] } ?? [:]) { $1 }
        case .onboardingWayChosen(let way, let surface):
            ["way": .word(way), "surface": .word(surface)]
        case .onboardingStepViewed(let step, let surface, let previous, let avatar, let welcomeVariant):
            ["step": .word(step)].merging(surface.map { ["surface": .word($0)] } ?? [:]) { $1 }.merging(Self.previous(previous)) { $1 }
                .merging(avatar.map { ["interview_avatar": .string($0.rawValue)] } ?? [:]) { $1 }
                .merging(Self.welcomeProperties(step, variant: welcomeVariant)) { $1 }
        case .signInCompleted(let method, let isNewAccount, let surface, let provider):
            ["method": .word(method), "surface": .word(surface)].merging(isNewAccount.map { ["is_new_account": .bool($0)] } ?? [:]) { $1 }
                .merging(Self.provider(provider, happyCloud: method == .happyCloud)) { $1 }
        case .cloudDeliveryChanged(let outcome, let duration):
            ["outcome": .word(outcome), "duration": .word(duration)]
        case .cloudRecoveryCompleted(let duration):
            ["duration": .word(duration)]
        case .cloudSyncFailed(let surface):
            ["surface": .word(surface)]
        case .cloudServerCreated(let result, let errorCode, let duration):
            Self.created(result, errorCode).merging(["duration": .word(duration)]) { $1 }
        case .cloudServerJoined(let via):
            ["via": .word(via)]
        case .onboardingGateViewed(let gate, let part, let requirement, let previous):
            ["gate": .word(gate), "part": .word(part), "requirement": .word(requirement)].merging(Self.previous(previous)) { $1 }
        case .onboardingGateCompleted(let gate, let part, let outcome, let duration, let providerKind):
            // The provider set up in the inference gate, and only when it was done there.
            ["gate": .word(gate), "part": .word(part), "outcome": .word(outcome), "duration": .word(duration)]
                .merging(gate == .inference && outcome == .done ? providerKind.map { ["provider_kind": .word($0)] } ?? [:] : [:]) { $1 }
        case .inviteCreated(let method, let role, let surface):
            ["method": .word(method), "role": .word(role), "surface": .word(surface)]
        case .ratingLinkShown, .ratingLinkClicked: [:]
        case .screenViewed(let screen, let conversationKind, let artifactType, let previous):
            // Each only on its own screen; an artifact of another type says none.
            ["screen": .word(screen)]
                .merging(screen == .conversation ? conversationKind.map { ["conversation_kind": .word($0)] } ?? [:] : [:]) { $1 }
                .merging(screen == .artifact ? artifactType.map { ["artifact_type": .word($0)] } ?? [:] : [:]) { $1 }
                .merging(Self.previous(previous)) { $1 }
        case .accountSwitched(let from, let to):
            ["from_kind": .word(from), "to_kind": .word(to)]
        case .controlUsed(let use):
            use.properties
        case .configStarted(let change):
            change.properties
        case .configEnded(let change, let result, let errorCode, let duration):
            // `error_code` only for a failed one.
            change.properties.merging(["result": .word(result), "duration": .word(duration)]) { $1 }
                .merging(result == .failed ? ["error_code": .word(errorCode ?? .unknown)] : [:]) { $1 }
        case .onboardingLeft(let left):
            left.properties
        case .onboardingChatPromptShown(let shown):
            shown.properties
        case .onboardingChatPromptAnswered(let answered):
            answered.properties
        case .onboardingChatFailed(let failed):
            failed.properties
        case .onboardingChatCompleted(let duration, let prompts, let surface, let avatar):
            ["duration": .word(duration), "prompt_count": .count(prompts), "surface": .word(surface)].merging(Self.avatar(avatar)) { $1 }
        }
    }

    /// `interview_avatar`: whose face the chat's agent has, left out when not known.
    fileprivate static func avatar(_ avatar: InterviewAvatar?) -> [String: JSONValue] {
        avatar.map { ["interview_avatar": .string($0.rawValue)] } ?? [:]
    }

    /// `previous_screen`, left out when not known.
    private static func previous(_ place: Place?) -> [String: JSONValue] {
        place.map { ["previous_screen": .word($0)] } ?? [:]
    }

    /// `start` is the phone's own and is left out when unknown.
    private static func pairing(_ method: PairingMethod, _ start: PairingStart?) -> [String: JSONValue] {
        var out: [String: JSONValue] = ["method": .word(method)]
        if let start { out["start"] = .word(start) }
        return out
    }

    /// `sign_in_provider`: Happy Cloud's alone, and left out when unknown.
    private static func provider(_ provider: SignInProvider?, happyCloud: Bool) -> [String: JSONValue] {
        guard happyCloud, let provider else { return [:] }
        return ["sign_in_provider": .word(provider)]
    }

    /// A create's outcome; `error_code` only for a failed one.
    private static func created(_ result: CreateResult, _ errorCode: CreateErrorCode?) -> [String: JSONValue] {
        var out: [String: JSONValue] = ["result": .word(result)]
        if result == .failed { out["error_code"] = .word(errorCode ?? .unknown) }
        return out
    }
}

/// A closed word of the catalog.
public protocol AnalyticsWord: RawRepresentable<String>, CaseIterable, Sendable {}

extension Happening.CloudDelivery: AnalyticsWord {}
extension Happening.CloudSurface: AnalyticsWord {}

extension JSONValue {
    static func word(_ value: some AnalyticsWord) -> JSONValue { .string(value.rawValue) }
    static func word(_ value: (some AnalyticsWord)?) -> JSONValue { value.map { .string($0.rawValue) } ?? .null }
    static func count(_ value: Int) -> JSONValue { .number(Double(min(max(value, 0), AnalyticsSchema.maxCount))) }
}

extension AnalyticsEvent {
    // MARK: Shared words

    public enum ProviderKind: String, AnalyticsWord {
        case claude, codex, grok, bedrock, anthropic, gemini, glm, kimi, openai, other

        /// A provider's `type` as the daemon names it; anything else is `other`.
        public init(type: String?) {
            self = type.flatMap { ProviderKind(rawValue: $0.lowercased()) } ?? .other
        }

        /// A cloud credential's vendor as the server keeps it: Claude's
        /// setup token (`claude-code`) is Claude, ChatGPT's plan Codex.
        public init(vendor: String) {
            self = vendor == "claude-code" ? .claude : .init(type: vendor)
        }
    }

    public enum FailureKind: String, AnalyticsWord {
        case signinMissing = "signin_missing", usageLimit = "usage_limit", noAccountAvailable = "no_account_available"
        case rateLimited = "rate_limited", providerUnavailable = "provider_unavailable", network
        case contextTooLong = "context_too_long", providerDisabled = "provider_disabled", providerError = "provider_error"
        case `internal`, other, untyped

        /// A typed failure's `kind`; `other` for one this build doesn't know,
        /// `untyped` when the daemon sent only words.
        public init(wire: String?) {
            guard let wire else { self = .untyped; return }
            self = FailureKind(rawValue: wire).flatMap { $0 == .untyped || $0 == .other ? nil : $0 } ?? .other
        }
    }

    /// The machine code a provider refused a turn with (`provider_error`).
    public enum ProviderErrorCode: String, AnalyticsWord {
        case modelNotFound = "model_not_found", creditBalanceExhausted = "credit_balance_exhausted", cyberPolicy = "cyber_policy"
        case invalidRequest = "invalid_request", unsupportedEndpoint = "unsupported_endpoint", other

        /// `other` for a code not listed; nil when the provider gave none.
        public init?(wire: String?) {
            guard let wire, !wire.isEmpty else { return nil }
            self = ProviderErrorCode(rawValue: wire) ?? .other
        }
    }

    public enum DurationBucket: String, AnalyticsWord {
        case under10s = "under_10s", from10sTo30s = "10s_to_30s", from30sTo2m = "30s_to_2m", from2mTo5m = "2m_to_5m"
        case from5mTo15m = "5m_to_15m", from15mTo1h = "15m_to_1h", over1h = "over_1h"

        public init(seconds: TimeInterval) {
            self = switch seconds {
            case ..<10: .under10s
            case ..<30: .from10sTo30s
            case ..<120: .from30sTo2m
            case ..<300: .from2mTo5m
            case ..<900: .from5mTo15m
            case ..<3600: .from15mTo1h
            default: .over1h
            }
        }
    }

    public enum ErrorCode: String, AnalyticsWord {
        case offline, timeout, unauthorized, forbidden, notFound = "not_found", conflict, tooLarge = "too_large"
        case rateLimited = "rate_limited", serverError = "server_error", refused, versionMismatch = "version_mismatch"
        case invalidResponse = "invalid_response", unsupported, unknown

        /// An HTTP status's class.
        public init(status: Int) {
            self = switch status {
            case 401: .unauthorized
            case 403: .forbidden
            case 404: .notFound
            case 408: .timeout
            case 409: .conflict
            case 413: .tooLarge
            case 429: .rateLimited
            case 500...599: .serverError
            default: .unknown
            }
        }
    }

    public enum PairingMethod: String, AnalyticsWord {
        case relay, direct
    }

    /// How a create ended; leaving one sends nothing.
    public enum CreateResult: String, AnalyticsWord {
        case ok, failed
    }

    public enum CreateErrorCode: String, AnalyticsWord {
        case refused, offline, unknown
    }

    public enum Effort: String, AnalyticsWord {
        case off, on, minimal, low, medium, high, xhigh, max, ultra, persistent
    }

    /// The catalog's `model_family_rule`: the raw model id is never sent.
    public enum ModelFamily: String, AnalyticsWord {
        case claudeOpus = "claude_opus", claudeSonnet = "claude_sonnet", claudeHaiku = "claude_haiku", claudeFable = "claude_fable"
        case gpt, grok, gemini, glm, kimi, other

        static let rules: [(String, ModelFamily)] = [
            ("anthropic/opus", .claudeOpus), ("anthropic/claude-opus", .claudeOpus),
            ("anthropic/sonnet", .claudeSonnet), ("anthropic/claude-sonnet", .claudeSonnet),
            ("anthropic/haiku", .claudeHaiku), ("anthropic/claude-haiku", .claudeHaiku),
            ("anthropic/fable", .claudeFable), ("openai/gpt", .gpt), ("xai/grok", .grok),
            ("google/gemini", .gemini), ("zai/glm", .glm), ("moonshotai/kimi", .kimi),
        ]

        /// Any `providerId:` prefix stripped, the first rule the id starts
        /// with; anything else, a custom or self-hosted model included, is `other`.
        public init(model id: String) {
            let bare = id.firstIndex(of: ":").map { id[id.index(after: $0)...] } ?? id[...]
            self = Self.rules.first { bare.hasPrefix($0.0) }?.1 ?? .other
        }
    }

    // MARK: Common properties

    public enum AnalyticsClient: String, AnalyticsWord { case desktop, ios, android }
    public enum AnalyticsFlavor: String, AnalyticsWord {
        case standard, nightly, preview, development

        public init(_ variant: AppVariant) {
            self = switch variant {
            case .development: .development
            case .preview: .preview
            case .production: .standard
            }
        }
    }
    public enum AnalyticsOS: String, AnalyticsWord { case mac, win, linux, ios, android }
    public enum AccountKind: String, AnalyticsWord {
        case happyCloud = "happy_cloud", happyRelay = "happy_relay", teamServer = "team_server", myComputer = "my_computer", none
    }
    public enum MemberRole: String, AnalyticsWord { case owner, member }
    public enum DeviceClass: String, AnalyticsWord { case desktop, phone, tablet }
    public enum AgentLocation: String, AnalyticsWord { case local, remote, relay }
    public enum AgentOS: String, AnalyticsWord {
        case mac, win, linux, other

        /// Node's `process.platform`, as agents report it.
        public init(platform: String?) {
            self = switch platform?.lowercased() {
            case "darwin", "macos", "mac": .mac
            case "win32", "windows", "win": .win
            case "linux": .linux
            default: .other
            }
        }
    }

    // MARK: Errors

    public enum ChatTarget: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff", bot, session }
    public enum SessionClient: String, AnalyticsWord { case happyAgent = "happy_agent", cli }

    public enum FailureAction: String, AnalyticsWord {
        case retry, switchModel = "switch_model", newChat = "new_chat", askChief = "ask_chief", signIn = "sign_in"
        case copyCommand = "copy_command", openSettings = "open_settings"
    }

    public enum ConnectionTransport: String, AnalyticsWord { case local, remote, direct, relay }
    public enum ConnectionCode: String, AnalyticsWord {
        case unreachable, timeout, authExpired = "auth_expired", revoked, versionMismatch = "version_mismatch"
        case edgeBlocked = "edge_blocked", serverError = "server_error", unknown
    }
    public enum ConnectionOutcome: String, AnalyticsWord { case recovered, restarted, gaveUp = "gave_up", backgrounded, closed }

    public enum ErrorArea: String, AnalyticsWord {
        case conversationLoad = "conversation_load", messageSend = "message_send", attachmentUpload = "attachment_upload"
        case fileLoad = "file_load", diffLoad = "diff_load", artifactLoad = "artifact_load", browserLoad = "browser_load"
        case terminal, voice, modelList = "model_list", settingsSave = "settings_save"
        case pushSetup = "push_setup", update, uiRender = "ui_render"
    }

    public enum CrashProcess: String, AnalyticsWord { case main, renderer, app, `extension` }
    public enum CrashReason: String, AnalyticsWord {
        case crash, nativeCrash = "native_crash", oom, hang, killed, launchFailed = "launch_failed", integrity, unknown
    }

    public enum PairingStart: String, AnalyticsWord {
        case scan, pasteLink = "paste_link", openedLink = "opened_link"
    }
    public enum PairingErrorCode: String, AnalyticsWord {
        case invalidCode = "invalid_code", expired, rejected, emojiMismatch = "emoji_mismatch", invalidProof = "invalid_proof"
        case invalidResponse = "invalid_response", unavailable, revoked, disabled, updateRequired = "update_required"
        case profileRequired = "profile_required", signInRequired = "sign_in_required", unknown

        public init(_ error: Error) {
            self = switch error as? PairingError {
            case .invalidCode?: .invalidCode
            case .updateRequired?: .updateRequired
            // The shared catalog has no word for a used code: it ran out for this phone.
            case .expired?, .used?: .expired
            case .rejected?: .rejected
            case .invalidProof?: .invalidProof
            case .invalidResponse?: .invalidResponse
            case .unavailable?: .unavailable
            case .revoked?: .revoked
            case .turnedOff?: .disabled
            case nil: .unknown
            }
        }
    }

    public enum SignInMethod: String, AnalyticsWord {
        case relayCreate = "relay_create", relayRestore = "relay_restore", teamServer = "team_server", happyCloud = "happy_cloud"
    }
    public enum SignInErrorCode: String, AnalyticsWord {
        case invalidAddress = "invalid_address", noSignIn = "no_sign_in", edgeBlocked = "edge_blocked", unreachable, denied
        case expired, invalidToken = "invalid_token", rejected, profileRequired = "profile_required", wrongServer = "wrong_server"
        case rateLimited = "rate_limited", serverError = "server_error", invalidResponse = "invalid_response", storageFailed = "storage_failed", unknown
    }

    public enum VoiceErrorCode: String, AnalyticsWord {
        case micDenied = "mic_denied", connectFailed = "connect_failed", dropped, quotaExhausted = "quota_exhausted", unknown
    }

    public enum Product: String, AnalyticsWord { case pro, support, voice, other }
    public enum PaywallErrorCode: String, AnalyticsWord {
        case storeUnavailable = "store_unavailable", paymentInvalid = "payment_invalid", notAllowed = "not_allowed"
        case network, verificationFailed = "verification_failed", nothingToRestore = "nothing_to_restore", pending, unknown
    }

    // MARK: Usage

    public enum MessageSource: String, AnalyticsWord {
        case chat, newSession = "new_session", voice, notificationReply = "notification_reply", share
    }
    public enum BotSystemKey: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff" }
    /// What a message went to: the Chief of Staff by its bot's
    /// `systemKey`, any other bot, or else work.
    public enum MessageTarget: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff", bot, session }

    public struct MessageSent: Equatable, Sendable {
        public var source: MessageSource
        public var target: MessageTarget?
        public var sessionClient: SessionClient?
        public var modelFamily: ModelFamily?
        public var modelProviderKind: ProviderKind?
        public var effort: Effort?
        public var botSystemKey: BotSystemKey?
        public var taskDepth: Int?
        public var hasAttachment: Bool
        /// Sent while the agent was still working.
        public var isSteering: Bool

        public init(source: MessageSource, target: MessageTarget? = nil, sessionClient: SessionClient? = nil, modelFamily: ModelFamily? = nil,
                    modelProviderKind: ProviderKind? = nil, effort: Effort? = nil, botSystemKey: BotSystemKey? = nil,
                    taskDepth: Int? = nil, hasAttachment: Bool, isSteering: Bool = false) {
            self.source = source; self.target = target; self.sessionClient = sessionClient; self.modelFamily = modelFamily
            self.modelProviderKind = modelProviderKind; self.effort = effort; self.botSystemKey = botSystemKey
            self.taskDepth = taskDepth; self.hasAttachment = hasAttachment; self.isSteering = isSteering
        }

        var properties: [String: JSONValue] {
            [
                "source": .word(source), "target": .word(target), "session_client": .word(sessionClient),
                "model_family": .word(modelFamily),
                "model_provider_kind": .word(modelProviderKind), "effort": .word(effort), "bot_system_key": .word(botSystemKey),
                "task_depth": taskDepth.map(JSONValue.count) ?? .null, "has_attachment": .bool(hasAttachment),
                "is_steering": .bool(isSteering),
            ]
        }
    }

    /// Where a new conversation was started; a phone starts them from Home.
    public enum ConversationSource: String, AnalyticsWord {
        case workspace, commandPalette = "command_palette", shortcut, voice, home
    }
    public enum BotSource: String, AnalyticsWord { case sidebar, voice, home }
    /// Where a task was asked for.
    public enum TaskSource: String, AnalyticsWord { case chat, chiefOfStaff = "chief_of_staff", sidebar, home, voice }

    public enum NotificationsState: String, AnalyticsWord { case granted, denied, notAsked = "not_asked" }

    /// What `app_opened` carries besides the cold start; nil leaves it out.
    /// Never a count of anything the phone holds (no aggregates).
    public struct AppConfig: Equatable, Sendable {
        public var notifications: NotificationsState?

        public init(notifications: NotificationsState? = nil) {
            self.notifications = notifications
        }

        var properties: [String: JSONValue] {
            notifications.map { ["notifications": .word($0)] } ?? [:]
        }
    }

    // MARK: Onboarding

    private static func welcomeProperties(_ step: OnboardingStep, variant: WelcomeVariant?) -> [String: JSONValue] {
        guard let variant, step == (variant.signIn == nil ? .welcome : .signIn) else { return [:] }
        return ["welcome_variant": .string(variant.rawValue)]
    }

    /// How the person goes on from Start: `scanCode` is Scan QR code or
    /// Enter link. A phone sends no `team_server` or `self_hosted`: Start's
    /// ⋯ has no way in that is clearly either.
    public enum OnboardingWay: String, AnalyticsWord {
        case happyCloud = "happy_cloud", myComputer = "my_computer", teamServer = "team_server", selfHosted = "self_hosted", scanCode = "scan_code"
    }
    /// An onboarding step, as the catalog lists them for every client. A
    /// phone sends only getting in's: welcome (Start), install_desktop,
    /// pair, server_sign_in, and Happy Cloud's sign_in, email, email_code,
    /// servers, create_server and waitlist; desktop's local setup (setup,
    /// sandbox, subscriptions, get_app) and connect_phone, notifications
    /// and done never.
    public enum OnboardingStep: String, AnalyticsWord {
        case welcome, installDesktop = "install_desktop", pair, serverSignIn = "server_sign_in"
        case signIn = "sign_in", email, emailCode = "email_code", servers, interview, createServer = "create_server", waitlist
        case setup, sandbox, subscriptions, getApp = "get_app", connectPhone = "connect_phone", notifications, done
        case qrSignIn = "qr_sign_in", invite, profile
        case restoreAccount = "restore_account", customServer = "custom_server"

        /// The steps a person can stand on and leave: every one but
        /// desktop's connect_phone, notifications and done, which are never sent.
        public static let placed: [OnboardingStep] = allCases.filter { ![.connectPhone, .notifications, .done].contains($0) }
    }
    /// The way a Happy Cloud sign-in went.
    public enum SignInProvider: String, AnalyticsWord {
        case apple, google, github, email
        /// Happy Desktop's code, scanned by this phone.
        case qrCode = "qr_code"

        public init(_ method: CloudLastSignIn.Method) {
            self = switch method {
            case .apple: .apple
            case .google: .google
            case .github: .github
            case .email: .email
            }
        }
    }
    /// Start with no account on the phone yet, or adding another.
    public enum WaySurface: String, AnalyticsWord { case firstLaunch = "first_launch", addAccount = "add_account" }
    public enum OnboardingSurface: String, AnalyticsWord { case firstLaunch = "first_launch", addAccount = "add_account", signInAgain = "sign_in_again" }
    public enum SignInCompletedMethod: String, AnalyticsWord {
        case happyCloud = "happy_cloud", happyRelayCreate = "happy_relay_create", happyRelayRestore = "happy_relay_restore"
        case teamServer = "team_server", computerCode = "computer_code"
    }
    public enum JoinVia: String, AnalyticsWord { case inviteLink = "invite_link", inviteCode = "invite_code", signIn = "sign_in" }
    /// A failed join's way in: a phone has no typed invite code.
    public enum JoinFailedVia: String, AnalyticsWord { case inviteLink = "invite_link", signIn = "sign_in" }
    public enum JoinErrorCode: String, AnalyticsWord {
        case expired, revoked, usedUp = "used_up", alreadyAccepted = "already_accepted", invalid, emailMismatch = "email_mismatch"
        case unreachable, unknown
    }
    /// The sign-ins a person starts or leaves: Happy Cloud's, a team server's.
    public enum SignInStartMethod: String, AnalyticsWord { case happyCloud = "happy_cloud", teamServer = "team_server" }

    public enum Permission: String, AnalyticsWord { case camera, notifications }
    public enum PermissionResult: String, AnalyticsWord { case granted, denied }
    /// Where iOS asked: the scanner, Happy Cloud onboarding's mobile_app
    /// gate, or anywhere else (Settings included).
    public enum PermissionSurface: String, AnalyticsWord { case qrScan = "qr_scan", onboarding, home }

    /// A server's onboarding gate, by the id `GET /v0/onboarding` gives it.
    public enum OnboardingGate: String, AnalyticsWord {
        case profile, computer, mobileApp = "mobile_app", inference, plugins, teammates
        case paymentMethod = "payment_method", payment, unknown
    }
    /// A gate's `scope`: the person's own (`member`) or the server's.
    public enum OnboardingPart: String, AnalyticsWord { case person, organization }
    public enum GateRequirement: String, AnalyticsWord { case required, optional }
    public enum GateOutcome: String, AnalyticsWord { case done, skipped }
    public enum GateBlockReason: String, AnalyticsWord {
        case waitingOnOwner = "waiting_on_owner", unavailable, updateRequired = "update_required"
    }
    public enum LandsOn: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff", home }

    public enum InviteMethod: String, AnalyticsWord { case link, email }
    public enum InviteRole: String, AnalyticsWord { case member, owner }
    public enum InviteSurface: String, AnalyticsWord { case onboarding, settings }

    // MARK: Screens

    /// The screens, sheets and dialogs `screen_viewed` names; any other
    /// sends nothing. The core ones (home, conversation, activity,
    /// artifacts, artifact, handbook, vault) count once in 5 seconds and
    /// have no tap tracking; every other counts each arrival.
    public enum Screen: String, AnalyticsWord {
        case home, conversation, activity, artifacts
        case artifact, handbook, vault, accountSwitcher = "account_switcher"
        case accountAdd = "account_add", accountRemoveConfirm = "account_remove_confirm", signOutConfirm = "sign_out_confirm", settings
        case settingsSearch = "settings_search", settingsGeneral = "settings_general", settingsAccount = "settings_account", settingsProfile = "settings_profile"
        case settingsAppearance = "settings_appearance", settingsLanguage = "settings_language", settingsAgents = "settings_agents", settingsVoice = "settings_voice"
        case settingsDataStorage = "settings_data_storage", settingsConnection = "settings_connection", settingsPrivacy = "settings_privacy", settingsAbout = "settings_about"
        case settingsChangelog = "settings_changelog", settingsBackup = "settings_backup", settingsNotifications = "settings_notifications", settingsUsage = "settings_usage"
        case settingsSystemMonitor = "settings_system_monitor", settingsBilling = "settings_billing", settingsSecrets = "settings_secrets", settingsSecret = "settings_secret"
        case settingsInstructions = "settings_instructions", settingsSecurityPolicy = "settings_security_policy", settingsPolicies = "settings_policies", settingsSharing = "settings_sharing"
        case settingsTunnels = "settings_tunnels", settingsRepositories = "settings_repositories", settingsMobileAccess = "settings_mobile_access", settingsBrowser = "settings_browser"
        case settingsTerminal = "settings_terminal", settingsTools = "settings_tools", settingsThisComputer = "settings_this_computer", settingsExperimental = "settings_experimental"
        case settingsDeveloper = "settings_developer", settingsSupport = "settings_support", teamMembers = "team_members", teamInvites = "team_invites"
        case settingsAdministration = "settings_administration", settingsDangerZone = "settings_danger_zone", settingsFileTiers = "settings_file_tiers"
        case memberProfile = "member_profile", teams, team, computers
        case computer, machine, modelProviders = "model_providers", providerAccounts = "provider_accounts"
        case providerAccount = "provider_account", plugins, plugin, pluginInstallation = "plugin_installation"
        case botSettings = "bot_settings", channelSettings = "channel_settings", vaultSettings = "vault_settings", connectionDiagnostics = "connection_diagnostics"
        case troubleshoot, providerAdd = "provider_add", providerApiKey = "provider_api_key", providerCustom = "provider_custom"
        case providerSubscription = "provider_subscription", providerSignIn = "provider_sign_in", providerModels = "provider_models", providerRemoveConfirm = "provider_remove_confirm"
        case computerAdd = "computer_add", computerRename = "computer_rename", computerRemoveConfirm = "computer_remove_confirm", pluginInstall = "plugin_install"
        case pluginConfigure = "plugin_configure", pluginRemoveConfirm = "plugin_remove_confirm", inviteCreate = "invite_create", inviteQr = "invite_qr"
        case inviteRevokeConfirm = "invite_revoke_confirm", memberRole = "member_role", memberRemoveConfirm = "member_remove_confirm", teamCreate = "team_create"
        case teamRename = "team_rename", teamAddMember = "team_add_member", teamDeleteConfirm = "team_delete_confirm", serverRename = "server_rename"
        case secretAdd = "secret_add", secretRemoveConfirm = "secret_remove_confirm", profilePhoto = "profile_photo", agentName = "agent_name"
        case agentAvatar = "agent_avatar", paymentMethodAdd = "payment_method_add", creditPurchase = "credit_purchase", spendCap = "spend_cap"
        case pairPhone = "pair_phone", phoneUnpairConfirm = "phone_unpair_confirm", backupKey = "backup_key", tunnelAdd = "tunnel_add"
        case repositoryAdd = "repository_add", enterLink = "enter_link", pairingConfirm = "pairing_confirm", signInBrowser = "sign_in_browser"
        case unlockAccount = "unlock_account", desktopMigration = "desktop_migration"

        /// Core usage: no tap tracking, and the 5-second rule.
        public var isCore: Bool {
            switch self {
            case .home, .conversation, .activity, .artifacts, .artifact, .handbook, .vault: true
            default: false
            }
        }
    }
    public enum ConversationKind: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff", bot, task, session }
    public enum ArtifactType: String, AnalyticsWord { case markdown, html, genUI = "gen_ui", image, video, document }
}

// MARK: Onboarding, accounts, Settings and configuration

extension AnalyticsEvent {
    /// Where a person can be (`place`): a screen, an onboarding step
    /// (`step_<step>`), a server's gate (`gate_<gate>`), `other` for a
    /// screen not listed, `none` before the first arrival this launch.
    public enum Place: Hashable, Sendable, AnalyticsWord {
        case screen(Screen)
        case step(OnboardingStep)
        case gate(OnboardingGate)
        case other
        case none

        public static let allCases: [Place] = Screen.allCases.map(Place.screen) + OnboardingStep.placed.map(Place.step)
            + OnboardingGate.allCases.map(Place.gate) + [.other, .none]

        public init?(rawValue: String) {
            guard let place = Self.allCases.first(where: { $0.rawValue == rawValue }) else { return nil }
            self = place
        }

        public var rawValue: String {
            switch self {
            case .screen(let screen): screen.rawValue
            case .step(let step): "step_" + step.rawValue
            case .gate(let gate): "gate_" + gate.rawValue
            case .other: "other"
            case .none: "none"
            }
        }

        /// Where controls are recorded: everything but the core screens,
        /// `other` and `none` (`tracked_place`).
        public var isTracked: Bool {
            switch self {
            case .screen(let screen): !screen.isCore
            case .step(let step): OnboardingStep.placed.contains(step)
            case .gate: true
            case .other, .none: false
            }
        }
    }

    /// A place controls are recorded on (`tracked_place`).
    public struct TrackedPlace: Hashable, Sendable, AnalyticsWord {
        public let place: Place

        public init?(_ place: Place) {
            guard place.isTracked else { return nil }
            self.place = place
        }

        public init?(rawValue: String) {
            guard let place = Place(rawValue: rawValue) else { return nil }
            self.init(place)
        }

        public var rawValue: String { place.rawValue }
        public static let allCases: [TrackedPlace] = Place.allCases.compactMap(TrackedPlace.init)
    }

    /// One vocabulary of controls shared by every client: a generic word
    /// wherever it means the same, else `<area>.<what>`.
    public enum Control: String, AnalyticsWord {
        case back, close, swipeDismiss = "swipe_dismiss", cancel
        case confirm, `continue`, done, skip
        case retry, `open`, more, help
        case learnMore = "learn_more", copy, share, search
        case refresh, edit, save, remove
        case terms, privacyPolicy = "privacy_policy", setupInstall = "setup.install", setupDetails = "setup.details"
        case sandboxEnable = "sandbox.enable", subscriptionsSignIn = "subscriptions.sign_in", subscriptionsInstall = "subscriptions.install", subscriptionsCheckAgain = "subscriptions.check_again"
        case getAppIos = "get_app.ios", getAppAndroid = "get_app.android", getAppPair = "get_app.pair", welcomeHappyCloud = "welcome.happy_cloud"
        case welcomeMyComputer = "welcome.my_computer", welcomeTeamServer = "welcome.team_server", welcomeSelfHosted = "welcome.self_hosted", welcomeScanCode = "welcome.scan_code"
        case welcomeEnterLink = "welcome.enter_link", welcomeRestoreAccount = "welcome.restore_account", welcomeCustomServer = "welcome.custom_server", welcomeToggle = "welcome.toggle"
        case signInApple = "sign_in.apple", signInGoogle = "sign_in.google", signInGithub = "sign_in.github", signInEmail = "sign_in.email"
        case signInTestAccount = "sign_in.test_account", signInOtherAccount = "sign_in.other_account", signInOpenBrowser = "sign_in.open_browser", emailSendCode = "email.send_code"
        case emailCodeVerify = "email_code.verify", emailCodeResend = "email_code.resend", emailCodeChangeEmail = "email_code.change_email", serversOpen = "servers.open"
        case serversCreate = "servers.create", serversJoinCode = "servers.join_code", serversScan = "servers.scan", serversPasteLink = "servers.paste_link"
        case serversSignOut = "servers.sign_out", createServerCreate = "create_server.create", waitlistCheckAgain = "waitlist.check_again", waitlistSwitchAccount = "waitlist.switch_account"
        case installDesktopCopyLink = "install_desktop.copy_link", installDesktopShareLink = "install_desktop.share_link", installDesktopScan = "install_desktop.scan", installDesktopEnterLink = "install_desktop.enter_link"
        case installDesktopContinueOnPhone = "install_desktop.continue_on_phone", pairScan = "pair.scan", pairEnterLink = "pair.enter_link", pairTorch = "pair.torch"
        case pairCameraSettings = "pair.camera_settings", pairEmojiMatch = "pair.emoji_match", pairEmojiMismatch = "pair.emoji_mismatch", serverSignInContinue = "server_sign_in.continue"
        case serverSignInSignIn = "server_sign_in.sign_in", qrSignInApprove = "qr_sign_in.approve", inviteAccept = "invite.accept", inviteDecline = "invite.decline"
        case inviteSwitchAccount = "invite.switch_account", profileSave = "profile.save", profilePhoto = "profile.photo", restoreAccountScan = "restore_account.scan"
        case restoreAccountEnterKey = "restore_account.enter_key", customServerSave = "custom_server.save", customServerReset = "custom_server.reset", unlockRetry = "unlock.retry"
        case unlockRemove = "unlock.remove", gateContinue = "gate.continue", gateProfileSave = "gate.profile.save", gateProfilePhoto = "gate.profile.photo"
        case gateProfileSkip = "gate.profile.skip", gateComputerAdd = "gate.computer.add", gateComputerCopyCommand = "gate.computer.copy_command", gateComputerSkip = "gate.computer.skip"
        case gateMobileAppDownload = "gate.mobile_app.download", gateMobileAppPair = "gate.mobile_app.pair", gateMobileAppNotifications = "gate.mobile_app.notifications", gateMobileAppSkip = "gate.mobile_app.skip"
        case gateInferenceConnect = "gate.inference.connect", gateInferenceSkip = "gate.inference.skip", gatePluginsInstall = "gate.plugins.install", gatePluginsConfigure = "gate.plugins.configure"
        case gatePluginsSkip = "gate.plugins.skip", gateTeammatesCopyLink = "gate.teammates.copy_link", gateTeammatesSendEmail = "gate.teammates.send_email", gateTeammatesSkip = "gate.teammates.skip"
        case gatePaymentMethodAdd = "gate.payment_method.add", gatePaymentMethodSkip = "gate.payment_method.skip", gatePaymentBuy = "gate.payment.buy", gatePaymentSkip = "gate.payment.skip"
        case gateSignOut = "gate.sign_out", accountSwitch = "account.switch", accountAdd = "account.add", accountRemove = "account.remove"
        case accountSignOut = "account.sign_out", accountSignInAgain = "account.sign_in_again", profileEditName = "profile.edit_name", profileEditPhoto = "profile.edit_photo"
        case agentEditName = "agent.edit_name", agentEditAvatar = "agent.edit_avatar", providerAdd = "provider.add", providerConnect = "provider.connect"
        case providerDisconnect = "provider.disconnect", providerSignIn = "provider.sign_in", providerSignOut = "provider.sign_out", providerModels = "provider.models"
        case providerSetDefault = "provider.set_default", computerAdd = "computer.add", computerCopyCommand = "computer.copy_command", computerRename = "computer.rename"
        case computerRemove = "computer.remove", computerRestart = "computer.restart", computerMonitor = "computer.monitor", pluginInstall = "plugin.install"
        case pluginUninstall = "plugin.uninstall", pluginEnable = "plugin.enable", pluginDisable = "plugin.disable", pluginConfigure = "plugin.configure"
        case pluginAddInstallation = "plugin.add_installation", inviteCreateLink = "invite.create_link", inviteSendEmail = "invite.send_email", inviteCopyLink = "invite.copy_link"
        case inviteShowQr = "invite.show_qr", inviteRevoke = "invite.revoke", memberOpen = "member.open", memberChangeRole = "member.change_role"
        case memberRemove = "member.remove", teamCreate = "team.create", teamRename = "team.rename", teamDelete = "team.delete"
        case teamAddMember = "team.add_member", teamRemoveMember = "team.remove_member", serverRename = "server.rename", secretAdd = "secret.add"
        case secretRemove = "secret.remove", policyEdit = "policy.edit", policySave = "policy.save", phonePair = "phone.pair"
        case phoneUnpair = "phone.unpair", notificationsSystemSettings = "notifications.system_settings", notificationsTest = "notifications.test", billingAddPaymentMethod = "billing.add_payment_method"
        case billingBuyCredit = "billing.buy_credit", billingSpendCap = "billing.spend_cap", backupShowKey = "backup.show_key", backupCopyKey = "backup.copy_key"
        case dataClearCache = "data.clear_cache", connectionDiagnose = "connection.diagnose", tunnelAdd = "tunnel.add", tunnelRemove = "tunnel.remove"
        case repositoryAdd = "repository.add", repositoryRemove = "repository.remove", aboutWhatsNew = "about.whats_new", aboutGithub = "about.github"
        case aboutReportIssue = "about.report_issue", aboutTerms = "about.terms", aboutPrivacy = "about.privacy", aboutEula = "about.eula"
        case settingAnalytics = "setting.analytics", settingNotifications = "setting.notifications", settingNotificationKind = "setting.notification_kind", settingTheme = "setting.theme"
        case settingLanguage = "setting.language", settingAnimatedAvatars = "setting.animated_avatars", settingShimmerLowPower = "setting.shimmer_low_power", settingGroupToolCalls = "setting.group_tool_calls"
        case settingShowThinking = "setting.show_thinking", settingHighlightSubtasks = "setting.highlight_subtasks", settingHideProjects = "setting.hide_projects", settingDictationOpensTask = "setting.dictation_opens_task"
        case settingMultilingualDictation = "setting.multilingual_dictation", settingChatPages = "setting.chat_pages", settingContextRing = "setting.context_ring", settingSubtleSend = "setting.subtle_send"
        case settingVoice = "setting.voice", settingDefaultModel = "setting.default_model", settingDefaultEffort = "setting.default_effort", settingPermissionMode = "setting.permission_mode"
        case settingDefaultComputer = "setting.default_computer", settingSandbox = "setting.sandbox", settingLaunchAtLogin = "setting.launch_at_login", settingAutoUpdate = "setting.auto_update"
        case billingOpenPortal = "billing.open_portal", secretMove = "secret.move", notificationsDeleteToken = "notifications.delete_token"
        case settingUsageLimit = "setting.usage_limit", settingMonochromeAvatars = "setting.monochrome_avatars", settingCompactToolCalls = "setting.compact_tool_calls"
        case settingDiffsSidebar = "setting.diffs_sidebar", settingLineNumbers = "setting.line_numbers", settingHarnessIcon = "setting.harness_icon"
        case settingMessageSound = "setting.message_sound", settingAutoDownload = "setting.auto_download", settingGrouping = "setting.grouping"
        case settingMobileAccess = "setting.mobile_access", settingDirectConnection = "setting.direct_connection", settingExperiment = "setting.experiment"
        case chatComplete = "chat.complete", chatStepStart = "chat.step_start", chatStepCancel = "chat.step_cancel"
        case chatHandoffOpen = "chat.handoff_open", chatImportFound = "chat.import_found", chatOpenLink = "chat.open_link", chatPlayVideo = "chat.play_video"
    }

    /// One change to configuration the person asked for.
    public enum ConfigAction: String, AnalyticsWord {
        case providerConnect = "provider_connect", providerDisconnect = "provider_disconnect", providerSignIn = "provider_sign_in", providerSignOut = "provider_sign_out"
        case providerModelsChange = "provider_models_change", providerDefaultChange = "provider_default_change", computerAdd = "computer_add", computerRename = "computer_rename"
        case computerRemove = "computer_remove", computerRestart = "computer_restart", pluginInstall = "plugin_install", pluginUninstall = "plugin_uninstall"
        case pluginEnable = "plugin_enable", pluginDisable = "plugin_disable", pluginConfigure = "plugin_configure", inviteLinkCreate = "invite_link_create"
        case inviteEmailSend = "invite_email_send", inviteRevoke = "invite_revoke", memberRoleChange = "member_role_change", memberRemove = "member_remove"
        case teamCreate = "team_create", teamRename = "team_rename", teamDelete = "team_delete", teamMemberAdd = "team_member_add"
        case teamMemberRemove = "team_member_remove", accountRemove = "account_remove", accountSignOut = "account_sign_out", phoneUnpair = "phone_unpair"
        case notificationEnable = "notification_enable", notificationDisable = "notification_disable", analyticsEnable = "analytics_enable", profileSave = "profile_save"
        case profilePhotoChange = "profile_photo_change", agentNameChange = "agent_name_change", agentAvatarChange = "agent_avatar_change", serverRename = "server_rename"
        case secretAdd = "secret_add", secretRemove = "secret_remove", policySave = "policy_save", paymentMethodAdd = "payment_method_add"
        case creditPurchase = "credit_purchase", spendCapChange = "spend_cap_change", settingSave = "setting_save", assistantSignIn = "assistant_sign_in"
        case tunnelAdd = "tunnel_add", tunnelRemove = "tunnel_remove", repositoryAdd = "repository_add", repositoryRemove = "repository_remove"
        case accountSwitch = "account_switch", secretMove = "secret_move", pushTokenDelete = "push_token_delete"
        case tunnelRename = "tunnel_rename", tunnelRouteAdd = "tunnel_route_add", tunnelRouteRemove = "tunnel_route_remove"
        case repositoryEdit = "repository_edit", serverDelete = "server_delete", serverLeave = "server_leave"
        case teamPermissionChange = "team_permission_change", billingPortalOpen = "billing_portal_open"
        case backupKeyShow = "backup_key_show", customServerSave = "custom_server_save"
    }

    /// Why a configuration change failed: the shared error codes, and
    /// what only a change can say.
    public enum ConfigErrorCode: String, AnalyticsWord {
        case offline, timeout, unauthorized, forbidden
        case notFound = "not_found", conflict, tooLarge = "too_large", rateLimited = "rate_limited"
        case serverError = "server_error", refused, versionMismatch = "version_mismatch", invalidResponse = "invalid_response"
        case unsupported, invalidInput = "invalid_input", invalidCredential = "invalid_credential", alreadyExists = "already_exists"
        case limitReached = "limit_reached", paymentRequired = "payment_required", systemDenied = "system_denied", storageFailed = "storage_failed"
        case browserFailed = "browser_failed", unknown
    }

    /// Where a change began: a step or gate (or a sheet one opened),
    /// Settings or a configuration page, or anywhere else.
    public enum ConfigSurface: String, AnalyticsWord { case onboarding, settings, other }
    public enum ConfigResult: String, AnalyticsWord { case ok, failed, cancelled }

    /// How a step or gate was left unfinished.
    public enum LeftHow: String, AnalyticsWord {
        case back, close, swipeDismiss = "swipe_dismiss", signedOut = "signed_out", accountSwitched = "account_switched"
    }

    /// `control_used`: `control` on `screen`. `target` only for `open`;
    /// `isOn` only for a `setting.*` switch; `gate` for a gate's control
    /// or a sheet's a gate opened; `surface` on getting-in steps; `step`
    /// for a setup card's control in the onboarding chat, only there.
    public struct ControlUse: Equatable, Sendable {
        public var screen: TrackedPlace
        public var control: Control
        public var target: Place?
        public var isOn: Bool?
        public var providerKind: ProviderKind?
        public var gate: OnboardingGate?
        public var surface: OnboardingSurface?
        public var step: ChatStep?

        public init(screen: TrackedPlace, control: Control, target: Place? = nil, isOn: Bool? = nil, providerKind: ProviderKind? = nil,
                    gate: OnboardingGate? = nil, surface: OnboardingSurface? = nil, step: ChatStep? = nil) {
            self.screen = screen; self.control = control; self.target = target; self.isOn = isOn
            self.providerKind = providerKind; self.gate = gate; self.surface = surface; self.step = step
        }

        var properties: [String: JSONValue] {
            var out: [String: JSONValue] = ["screen": .word(screen), "control": .word(control)]
            if control == .open, let target { out["target"] = .word(target) }
            if control.rawValue.hasPrefix("setting."), let isOn { out["is_on"] = .bool(isOn) }
            if let providerKind { out["provider_kind"] = .word(providerKind) }
            if let gate { out["gate"] = .word(gate) }
            if let surface { out["surface"] = .word(surface) }
            if screen.place == .step(.interview), let step { out["step"] = .word(step) }
            return out
        }
    }

    /// One configuration change, as `config_started` and `config_ended`
    /// both say it. `gate` only from onboarding.
    public struct ConfigChange: Equatable, Sendable {
        public var action: ConfigAction
        public var surface: ConfigSurface
        public var screen: TrackedPlace
        public var providerKind: ProviderKind?
        public var gate: OnboardingGate?

        public init(action: ConfigAction, surface: ConfigSurface, screen: TrackedPlace, providerKind: ProviderKind? = nil, gate: OnboardingGate? = nil) {
            self.action = action; self.surface = surface; self.screen = screen; self.providerKind = providerKind; self.gate = gate
        }

        var properties: [String: JSONValue] {
            var out: [String: JSONValue] = ["action": .word(action), "surface": .word(surface), "screen": .word(screen)]
            if let providerKind { out["provider_kind"] = .word(providerKind) }
            if surface == .onboarding, let gate { out["gate"] = .word(gate) }
            return out
        }
    }

    /// `onboarding_left`: exactly one of a step (with its `surface`) or a
    /// gate (with its `part` and whether the walk ended).
    public struct OnboardingLeft: Equatable, Sendable {
        public enum From: Equatable, Sendable {
            case step(OnboardingStep, surface: OnboardingSurface?)
            case gate(OnboardingGate, part: OnboardingPart, isWalkEnded: Bool)
        }

        public var from: From
        public var how: LeftHow
        public var duration: DurationBucket

        public init(_ from: From, how: LeftHow, duration: DurationBucket) {
            self.from = from; self.how = how; self.duration = duration
        }

        var properties: [String: JSONValue] {
            var out: [String: JSONValue] = ["how": .word(how), "duration": .word(duration)]
            switch from {
            case .step(let step, let surface):
                out["step"] = .word(step)
                if let surface { out["surface"] = .word(surface) }
            case .gate(let gate, let part, let isWalkEnded):
                out["gate"] = .word(gate)
                out["part"] = .word(part)
                out["is_walk_ended"] = .bool(isWalkEnded)
            }
            return out
        }
    }
}

// MARK: Happy Cloud's onboarding chat

extension AnalyticsEvent {
    /// What the chat asks with (`chat_prompt`).
    public enum ChatPrompt: String, AnalyticsWord { case text, options, step, theme, complete }

    /// A setup step's card, by its gate (`chat_step`).
    public enum ChatStep: String, AnalyticsWord {
        case profile, computer, mobileApp = "mobile_app", notifications, inference, plugins, teammates
        case paymentMethod = "payment_method", payment, unknown

        /// By the gate's id as the server writes it; `unknown` for one not listed.
        public init(id: String) {
            self = switch id {
            case "mobileApp": .mobileApp
            case "paymentMethod": .paymentMethod
            default: Self(rawValue: id) ?? .unknown
            }
        }

        /// The gate it is; nil for notifications, which is none of the catalog's.
        public var gate: OnboardingGate? {
            switch self {
            case .profile: .profile
            case .computer: .computer
            case .mobileApp: .mobileApp
            case .notifications: nil
            case .inference: .inference
            case .plugins: .plugins
            case .teammates: .teammates
            case .paymentMethod: .paymentMethod
            case .payment: .payment
            case .unknown: .unknown
            }
        }
    }

    /// What the agent put first on a card (`chat_focus`).
    public enum ChatFocus: String, AnalyticsWord { case github, gitlab, claude, chatgpt }

    /// The fixed subject the server put on a question (`chat_topic`).
    public enum ChatTopic: String, AnalyticsWord {
        case spaceKind = "space_kind", teamSize = "team_size", privateTasks = "private_tasks", work, website, aiAccount = "ai_account"
        case theme, serverName = "server_name", assistantName = "assistant_name", avatarStyle = "avatar_style", avatarPick = "avatar_pick"
        case codeHost = "code_host", heardFrom = "heard_from", other

        public init(wire: String) { self = Self(rawValue: wire) ?? .other }
    }

    /// A tapped option by its ID (`chat_answer`), never its label.
    public enum ChatAnswer: String, AnalyticsWord {
        case justMe = "just_me", shared, team2To99 = "team_2_99", team100To999 = "team_100_999", team1000Plus = "team_1000_plus"
        case yes, no, engineer, founder, productDesign = "product_design", student, hobby, noWebsite = "no_website"
        case claude, chatgpt, github, gitlab, neither, friend, x, search, youtube, community
        case useThis = "use_this", tryAnother = "try_another", changeStyle = "change_style", typeMyOwn = "type_my_own", skip, other, unlisted

        public init(option id: String) { self = Self(rawValue: id) ?? .unlisted }
    }

    public enum ChatTheme: String, AnalyticsWord { case system, light, dark }
    public enum ChatHow: String, AnalyticsWord { case option, options, text, theme, stepDone = "step_done", stepSkipped = "step_skipped" }
    public enum ChatAction: String, AnalyticsWord { case read, answer, complete, connect, agentStalled = "agent_stalled" }

    /// One prompt of the chat, as both its events say it: closed words and
    /// counts alone. `optionCount`, `isMultiple` and `hasText` only for
    /// options; `step` and `focus` only for a card; `topic` for neither a
    /// card nor Complete.
    public struct ChatPromptWords: Equatable, Sendable {
        public var prompt: ChatPrompt
        public var topic: ChatTopic?
        public var step: ChatStep?
        public var focus: ChatFocus?
        public var optionCount: Int?
        public var isMultiple: Bool?
        public var hasText: Bool?

        public init(_ prompt: ChatPrompt, topic: ChatTopic? = nil, step: ChatStep? = nil, focus: ChatFocus? = nil,
                    optionCount: Int? = nil, isMultiple: Bool? = nil, hasText: Bool? = nil) {
            self.prompt = prompt; self.topic = topic; self.step = step; self.focus = focus
            self.optionCount = optionCount; self.isMultiple = isMultiple; self.hasText = hasText
        }

        fileprivate var properties: [String: JSONValue] {
            var out: [String: JSONValue] = ["prompt": .word(prompt)]
            if prompt != .step, prompt != .complete, let topic { out["topic"] = .word(topic) }
            if prompt == .step, let step { out["step"] = .word(step) }
            if prompt == .step, let focus { out["focus"] = .word(focus) }
            if prompt == .options, let optionCount { out["option_count"] = .count(optionCount) }
            return out
        }
    }

    public struct ChatPromptShown: Equatable, Sendable {
        public var words: ChatPromptWords
        public var index: Int
        public var wait: DurationBucket?
        public var surface: OnboardingSurface
        public var avatar: InterviewAvatar?

        public init(_ words: ChatPromptWords, index: Int, wait: DurationBucket? = nil, surface: OnboardingSurface, avatar: InterviewAvatar? = nil) {
            self.words = words; self.index = index; self.wait = wait; self.surface = surface; self.avatar = avatar
        }

        var properties: [String: JSONValue] {
            var out = words.properties
            if words.prompt == .options, let several = words.isMultiple { out["is_multiple"] = .bool(several) }
            if words.prompt == .options, let text = words.hasText { out["has_text"] = .bool(text) }
            out["prompt_index"] = .count(index)
            if let wait { out["wait"] = .word(wait) }
            out["surface"] = .word(surface)
            return out.merging(AnalyticsEvent.avatar(avatar)) { $1 }
        }
    }

    /// How the person answered: a button by its ID and place, how many were
    /// ticked, or a look. Typed words are only `text`.
    public enum ChatReply: Equatable, Sendable {
        case option(ChatAnswer, index: Int?)
        case options(picked: Int)
        case text
        case theme(ChatTheme?)
        case stepDone, stepSkipped

        var how: ChatHow {
            switch self {
            case .option: .option
            case .options: .options
            case .text: .text
            case .theme: .theme
            case .stepDone: .stepDone
            case .stepSkipped: .stepSkipped
            }
        }
    }

    public struct ChatPromptAnswered: Equatable, Sendable {
        public var words: ChatPromptWords
        public var reply: ChatReply
        public var index: Int
        public var duration: DurationBucket
        public var surface: OnboardingSurface
        public var avatar: InterviewAvatar?

        public init(_ words: ChatPromptWords, reply: ChatReply, index: Int, duration: DurationBucket, surface: OnboardingSurface, avatar: InterviewAvatar? = nil) {
            self.words = words; self.reply = reply; self.index = index; self.duration = duration; self.surface = surface; self.avatar = avatar
        }

        var properties: [String: JSONValue] {
            var out = words.properties
            out["how"] = .word(reply.how)
            switch reply {
            case .option(let answer, let at):
                out["answer"] = .word(answer)
                if let at { out["option_index"] = .count(at) }
            case .options(let picked): out["picked_count"] = .count(picked)
            case .theme(let theme): if let theme { out["theme"] = .word(theme) }
            case .text, .stepDone, .stepSkipped: break
            }
            out["prompt_index"] = .count(index)
            out["duration"] = .word(duration)
            out["surface"] = .word(surface)
            return out.merging(AnalyticsEvent.avatar(avatar)) { $1 }
        }
    }

    public struct ChatFailed: Equatable, Sendable {
        public var action: ChatAction
        public var code: ErrorCode?
        public var prompt: ChatPrompt?
        public var step: ChatStep?
        public var surface: OnboardingSurface
        public var avatar: InterviewAvatar?

        public init(_ action: ChatAction, code: ErrorCode?, prompt: ChatPrompt? = nil, step: ChatStep? = nil, surface: OnboardingSurface, avatar: InterviewAvatar? = nil) {
            self.action = action; self.code = code; self.prompt = prompt; self.step = step; self.surface = surface; self.avatar = avatar
        }

        var properties: [String: JSONValue] {
            var out: [String: JSONValue] = ["action": .word(action), "surface": .word(surface)]
            if action != .agentStalled, let code { out["error_code"] = .word(code) }
            if let prompt { out["prompt"] = .word(prompt) }
            if prompt == .step, let step { out["step"] = .word(step) }
            return out.merging(AnalyticsEvent.avatar(avatar)) { $1 }
        }
    }
}
