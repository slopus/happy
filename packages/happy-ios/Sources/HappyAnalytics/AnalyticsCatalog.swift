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
    case chatFailureShown(kind: FailureKind, providerKind: ProviderKind?, isPool: Bool, target: ChatTarget, sessionClient: SessionClient)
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
    case onboardingCompleted(part: OnboardingPart, landsOn: LandsOn, duration: DurationBucket?)
    case onboardingWayChosen(way: OnboardingWay, surface: WaySurface)
    case onboardingStepViewed(step: OnboardingStep, surface: OnboardingSurface?)
    case signInCompleted(method: SignInCompletedMethod, isNewAccount: Bool?, surface: OnboardingSurface, provider: SignInProvider? = nil)
    case signInStarted(method: SignInStartMethod, surface: OnboardingSurface, provider: SignInProvider? = nil)
    case permissionResult(permission: Permission, result: PermissionResult, surface: PermissionSurface)
    case cloudServerCreated(result: CreateResult, errorCode: CreateErrorCode?, duration: DurationBucket)
    case cloudServerJoined(via: JoinVia)
    /// Home's notice that a kept waitlisted Happy Cloud server was let in.
    case cloudWaitlistNoticeShown, cloudWaitlistNoticeOpened, cloudWaitlistNoticeDismissed
    case onboardingGateViewed(gate: OnboardingGate, part: OnboardingPart, requirement: GateRequirement)
    case onboardingGateCompleted(gate: OnboardingGate, part: OnboardingPart, outcome: GateOutcome, duration: DurationBucket, providerKind: ProviderKind?)
    case inviteCreated(method: InviteMethod, role: InviteRole, surface: InviteSurface)
    case ratingLinkShown, ratingLinkClicked
    case screenViewed(Screen, conversationKind: ConversationKind? = nil, artifactType: ArtifactType? = nil)
    case accountSwitched(from: AccountKind, to: AccountKind)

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
        }
    }

    public var properties: [String: JSONValue] {
        switch self {
        case .chatFailureShown(let kind, let providerKind, let isPool, let target, let sessionClient):
            ["kind": .word(kind), "provider_kind": .word(providerKind), "is_pool": .bool(isPool), "target": .word(target), "session_client": .word(sessionClient)]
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
        case .onboardingCompleted(let part, let landsOn, let duration):
            ["part": .word(part), "lands_on": .word(landsOn)].merging(duration.map { ["duration": .word($0)] } ?? [:]) { $1 }
        case .onboardingWayChosen(let way, let surface):
            ["way": .word(way), "surface": .word(surface)]
        case .onboardingStepViewed(let step, let surface):
            ["step": .word(step)].merging(surface.map { ["surface": .word($0)] } ?? [:]) { $1 }
        case .signInCompleted(let method, let isNewAccount, let surface, let provider):
            ["method": .word(method), "surface": .word(surface)].merging(isNewAccount.map { ["is_new_account": .bool($0)] } ?? [:]) { $1 }
                .merging(Self.provider(provider, happyCloud: method == .happyCloud)) { $1 }
        case .cloudServerCreated(let result, let errorCode, let duration):
            Self.created(result, errorCode).merging(["duration": .word(duration)]) { $1 }
        case .cloudServerJoined(let via):
            ["via": .word(via)]
        case .onboardingGateViewed(let gate, let part, let requirement):
            ["gate": .word(gate), "part": .word(part), "requirement": .word(requirement)]
        case .onboardingGateCompleted(let gate, let part, let outcome, let duration, let providerKind):
            // The provider set up in the inference gate, and only when it was done there.
            ["gate": .word(gate), "part": .word(part), "outcome": .word(outcome), "duration": .word(duration)]
                .merging(gate == .inference && outcome == .done ? providerKind.map { ["provider_kind": .word($0)] } ?? [:] : [:]) { $1 }
        case .inviteCreated(let method, let role, let surface):
            ["method": .word(method), "role": .word(role), "surface": .word(surface)]
        case .ratingLinkShown, .ratingLinkClicked: [:]
        case .screenViewed(let screen, let conversationKind, let artifactType):
            // Each only on its own screen; an artifact of another type says none.
            ["screen": .word(screen)]
                .merging(screen == .conversation ? conversationKind.map { ["conversation_kind": .word($0)] } ?? [:] : [:]) { $1 }
                .merging(screen == .artifact ? artifactType.map { ["artifact_type": .word($0)] } ?? [:] : [:]) { $1 }
        case .accountSwitched(let from, let to):
            ["from_kind": .word(from), "to_kind": .word(to)]
        }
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
        case contextTooLong = "context_too_long", providerDisabled = "provider_disabled", `internal`, other, untyped

        /// A typed failure's `kind`; `other` for one this build doesn't know,
        /// `untyped` when the daemon sent only words.
        public init(wire: String?) {
            guard let wire else { self = .untyped; return }
            self = FailureKind(rawValue: wire).flatMap { $0 == .untyped || $0 == .other ? nil : $0 } ?? .other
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
        case signIn = "sign_in", email, emailCode = "email_code", servers, createServer = "create_server", waitlist
        case setup, sandbox, subscriptions, getApp = "get_app", connectPhone = "connect_phone", notifications, done
        case qrSignIn = "qr_sign_in", invite, profile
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

    /// The screens `screen_viewed` names; any other sends nothing.
    public enum Screen: String, AnalyticsWord {
        case home, conversation, activity, artifacts, artifact, accountSwitcher = "account_switcher", accountAdd = "account_add"
        case settings, teamMembers = "team_members", teamInvites = "team_invites", teams, computers
        case modelProviders = "model_providers", plugins, handbook, vault
    }
    public enum ConversationKind: String, AnalyticsWord { case chiefOfStaff = "chief_of_staff", bot, task, session }
    public enum ArtifactType: String, AnalyticsWord { case markdown, html, genUI = "gen_ui", image, video, document }
}
