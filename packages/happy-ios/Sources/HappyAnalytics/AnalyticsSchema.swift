import Foundation
import HappyCore
import HappyWire

/// The allowlist at the send boundary: every event and property happy-ios
/// may send, and what each value may be, built from the catalog's Swift
/// words so the two cannot drift. `admit` drops anything else, so a value
/// the types let through by mistake still never leaves the phone.
public enum AnalyticsSchema {
    public struct Property: Equatable, Sendable {
        public enum Kind: Equatable, Sendable {
            case words([String])
            case count, bool, version, osVersion
            /// A crash's signature (`CrashSignature`): a signal number, an
            /// exception's class name, its top frames, the app binary's UUID.
            case signal, className, frameList, buildUUID
            /// The account's identity (`AnalyticsIdentity`): `H(x)`, and
            /// that, a relay account's `anonId` or the install id.
            case hash, happyIdentity
        }

        public var kind: Kind
        public var nullable = false
        public var optional = false

        static func words<Word: AnalyticsWord>(_ type: Word.Type, nullable: Bool = false, optional: Bool = false) -> Property {
            Property(kind: .words(Word.allCases.map(\.rawValue)), nullable: nullable, optional: optional)
        }
    }

    public static let maxCount = 1_000_000
    static let maxVersionLength = 32

    typealias E = AnalyticsEvent

    /// On every event. `arch` is desktop's alone.
    public static let common: [String: Property] = [
        "client": .words(E.AnalyticsClient.self),
        "app_version": Property(kind: .version),
        "flavor": .words(E.AnalyticsFlavor.self),
        "os": .words(E.AnalyticsOS.self),
        "os_version": Property(kind: .osVersion, nullable: true),
        "device_class": .words(E.DeviceClass.self),
        "agent_location": .words(E.AgentLocation.self, nullable: true),
        "agent_os": .words(E.AgentOS.self, nullable: true),
        "happy_agent_version": Property(kind: .version, nullable: true),
        "happy_identity": Property(kind: .happyIdentity),
        "account_kind": .words(E.AccountKind.self),
        "connection_hash": Property(kind: .hash, nullable: true),
        "member_role": .words(E.MemberRole.self, nullable: true),
    ]

    /// The catalog's events whose clients include `ios`, by name.
    public static let events: [String: [String: Property]] = {
        let bool = Property(kind: .bool)
        let product: [String: Property] = ["product": .words(E.Product.self)]
        let start = Property.words(E.PairingStart.self, optional: true)
        let created: [String: Property] = ["result": .words(E.CreateResult.self), "error_code": .words(E.CreateErrorCode.self, optional: true)]
        let previous = Property.words(E.Place.self, optional: true)
        let change: [String: Property] = [
            "action": .words(E.ConfigAction.self), "surface": .words(E.ConfigSurface.self), "screen": .words(E.TrackedPlace.self),
            "provider_kind": .words(E.ProviderKind.self, optional: true), "gate": .words(E.OnboardingGate.self, optional: true),
        ]
        let chat: [String: Property] = [
            "surface": .words(E.OnboardingSurface.self),
            "interview_avatar": Property(kind: .words(InterviewAvatar.allCases.map(\.rawValue)), optional: true),
        ]
        let signInBegun: [String: Property] = [
            "method": .words(E.SignInStartMethod.self), "surface": .words(E.OnboardingSurface.self),
            "sign_in_provider": .words(E.SignInProvider.self, optional: true),
        ]
        return [
            // Errors
            "chat_failure_shown": [
                "kind": .words(E.FailureKind.self), "provider_kind": .words(E.ProviderKind.self, nullable: true), "is_pool": bool,
                "target": .words(E.ChatTarget.self), "session_client": .words(E.SessionClient.self),
                "provider_error_code": .words(E.ProviderErrorCode.self, nullable: true),
            ],
            "chat_failure_action_clicked": ["kind": .words(E.FailureKind.self), "action": .words(E.FailureAction.self)],
            "agent_connection_lost": [
                "transport": .words(E.ConnectionTransport.self), "code": .words(E.ConnectionCode.self),
                "outcome": .words(E.ConnectionOutcome.self), "duration": .words(E.DurationBucket.self), "is_recovery_screen_shown": bool,
            ],
            "error_shown": ["area": .words(E.ErrorArea.self), "code": .words(E.ErrorCode.self)],
            "app_crashed": [
                "process": .words(E.CrashProcess.self), "reason": .words(E.CrashReason.self),
                "crashed_version": Property(kind: .version, nullable: true),
                "signal": Property(kind: .signal, nullable: true, optional: true),
                "exception_type": Property(kind: .count, nullable: true, optional: true),
                "exception_code": Property(kind: .count, nullable: true, optional: true),
                "exception_class": Property(kind: .className, nullable: true, optional: true),
                "crash_frames": Property(kind: .frameList, nullable: true, optional: true),
                "binary_id": Property(kind: .buildUUID, nullable: true, optional: true),
            ],
            "mobile_pairing_failed": ["method": .words(E.PairingMethod.self), "start": start, "error_code": .words(E.PairingErrorCode.self)],
            "sign_in_failed": [
                "method": .words(E.SignInMethod.self), "error_code": .words(E.SignInErrorCode.self),
                "sign_in_provider": .words(E.SignInProvider.self, optional: true),
            ],
            "voice_session_error": ["error_code": .words(E.VoiceErrorCode.self), "duration": .words(E.DurationBucket.self, nullable: true)],
            "paywall_error": product.merging(["error_code": .words(E.PaywallErrorCode.self)]) { $1 },
            "onboarding_gate_blocked": ["gate": .words(E.OnboardingGate.self), "reason": .words(E.GateBlockReason.self)],
            "sign_in_cancelled": signInBegun,
            "cloud_server_join_failed": ["via": .words(E.JoinFailedVia.self), "error_code": .words(E.JoinErrorCode.self)],
            // Usage
            "app_opened": [
                "is_cold_start": bool,
                "notifications": .words(E.NotificationsState.self, optional: true),
            ],
            "message_sent": [
                "source": .words(E.MessageSource.self), "target": .words(E.MessageTarget.self, nullable: true),
                "session_client": .words(E.SessionClient.self, nullable: true), "model_family": .words(E.ModelFamily.self, nullable: true),
                "model_provider_kind": .words(E.ProviderKind.self, nullable: true), "effort": .words(E.Effort.self, nullable: true),
                "bot_system_key": .words(E.BotSystemKey.self, nullable: true), "task_depth": Property(kind: .count, nullable: true),
                "has_attachment": bool, "is_steering": bool,
            ],
            "conversation_created": [
                "source": .words(E.ConversationSource.self), "model_family": .words(E.ModelFamily.self, nullable: true),
                "model_provider_kind": .words(E.ProviderKind.self, nullable: true), "effort": .words(E.Effort.self, nullable: true),
            ],
            "bot_created": created.merging(["source": .words(E.BotSource.self)]) { $1 },
            "task_created": created.merging(["source": .words(E.TaskSource.self)]) { $1 },
            "mobile_pairing_completed": ["method": .words(E.PairingMethod.self), "start": start],
            "mobile_pairing_cancelled": ["method": .words(E.PairingMethod.self), "start": start],
            "team_server_signed_in": [:],
            "voice_session_stopped": ["duration": .words(E.DurationBucket.self)],
            "paywall_presented": product,
            "paywall_purchased": product,
            "paywall_restored": product,
            "paywall_cancelled": product,
            "onboarding_completed": [
                "interview_avatar": Property(kind: .words(InterviewAvatar.allCases.map(\.rawValue)), optional: true),
                "part": .words(E.OnboardingPart.self, optional: true), "lands_on": .words(E.LandsOn.self, optional: true),
                "duration": .words(E.DurationBucket.self, optional: true),
            ],
            "onboarding_way_chosen": ["way": .words(E.OnboardingWay.self), "surface": .words(E.WaySurface.self)],
            "onboarding_step_viewed": [
                "interview_avatar": Property(kind: .words(InterviewAvatar.allCases.map(\.rawValue)), optional: true),
                // `WelcomeVariant`'s two; the others are older Android builds'.
                "welcome_variant": Property(kind: .words(["toggle", "computer-first", "account-first-then-computer", "login-first"]), optional: true),
                "step": .words(E.OnboardingStep.self), "surface": .words(E.OnboardingSurface.self, optional: true), "previous_screen": previous,
            ],
            "sign_in_completed": [
                "method": .words(E.SignInCompletedMethod.self), "is_new_account": Property(kind: .bool, nullable: false, optional: true),
                "surface": .words(E.OnboardingSurface.self), "sign_in_provider": .words(E.SignInProvider.self, optional: true),
            ],
            "sign_in_started": signInBegun,
            "permission_result": [
                "permission": .words(E.Permission.self), "result": .words(E.PermissionResult.self), "surface": .words(E.PermissionSurface.self),
            ],
            "cloud_delivery_changed": ["outcome": .words(Happening.CloudDelivery.self), "duration": .words(E.DurationBucket.self)],
            "cloud_recovery_completed": ["duration": .words(E.DurationBucket.self)],
            "cloud_sync_failed": ["surface": .words(Happening.CloudSurface.self)],
            "cloud_server_created": created.merging(["duration": .words(E.DurationBucket.self)]) { $1 },
            "cloud_server_joined": ["via": .words(E.JoinVia.self)],
            "cloud_waitlist_notice_shown": [:],
            "cloud_waitlist_notice_opened": [:],
            "cloud_waitlist_notice_dismissed": [:],
            "onboarding_gate_viewed": [
                "gate": .words(E.OnboardingGate.self), "part": .words(E.OnboardingPart.self), "requirement": .words(E.GateRequirement.self),
                "previous_screen": previous,
            ],
            "onboarding_gate_completed": [
                "gate": .words(E.OnboardingGate.self), "part": .words(E.OnboardingPart.self), "outcome": .words(E.GateOutcome.self),
                "duration": .words(E.DurationBucket.self), "provider_kind": .words(E.ProviderKind.self, optional: true),
            ],
            "invite_created": [
                "method": .words(E.InviteMethod.self), "role": .words(E.InviteRole.self), "surface": .words(E.InviteSurface.self),
            ],
            "rating_link_shown": [:],
            "rating_link_clicked": [:],
            "screen_viewed": [
                "screen": .words(E.Screen.self), "conversation_kind": .words(E.ConversationKind.self, optional: true),
                "artifact_type": .words(E.ArtifactType.self, optional: true), "previous_screen": previous,
            ],
            "account_switched": ["from_kind": .words(E.AccountKind.self), "to_kind": .words(E.AccountKind.self)],
            // Onboarding, accounts, Settings and configuration
            "control_used": [
                "screen": .words(E.TrackedPlace.self), "control": .words(E.Control.self), "target": previous,
                "is_on": Property(kind: .bool, optional: true), "provider_kind": .words(E.ProviderKind.self, optional: true),
                "gate": .words(E.OnboardingGate.self, optional: true), "surface": .words(E.OnboardingSurface.self, optional: true),
                "step": .words(E.ChatStep.self, optional: true),
            ],
            "config_started": change,
            "config_ended": change.merging([
                "result": .words(E.ConfigResult.self), "error_code": .words(E.ConfigErrorCode.self, optional: true),
                "duration": .words(E.DurationBucket.self),
            ]) { $1 },
            "onboarding_left": [
                "step": Property(kind: .words(E.OnboardingStep.placed.map(\.rawValue)), optional: true),
                "gate": .words(E.OnboardingGate.self, optional: true), "how": .words(E.LeftHow.self),
                "duration": .words(E.DurationBucket.self), "is_walk_ended": Property(kind: .bool, optional: true),
                "surface": .words(E.OnboardingSurface.self, optional: true), "part": .words(E.OnboardingPart.self, optional: true),
            ],
            // Happy Cloud's onboarding chat
            "onboarding_chat_prompt_shown": chat.merging([
                "prompt": .words(E.ChatPrompt.self), "topic": .words(E.ChatTopic.self, optional: true),
                "step": .words(E.ChatStep.self, optional: true), "focus": .words(E.ChatFocus.self, optional: true),
                "option_count": Property(kind: .count, optional: true), "is_multiple": Property(kind: .bool, optional: true),
                "has_text": Property(kind: .bool, optional: true), "prompt_index": Property(kind: .count),
                "wait": .words(E.DurationBucket.self, optional: true),
            ]) { $1 },
            "onboarding_chat_prompt_answered": chat.merging([
                // Complete is never answered: it is `onboarding_chat_completed`.
                "prompt": Property(kind: .words(E.ChatPrompt.allCases.filter { $0 != .complete }.map(\.rawValue))), "how": .words(E.ChatHow.self),
                "topic": .words(E.ChatTopic.self, optional: true), "step": .words(E.ChatStep.self, optional: true),
                "focus": .words(E.ChatFocus.self, optional: true), "answer": .words(E.ChatAnswer.self, optional: true),
                "option_index": Property(kind: .count, optional: true), "option_count": Property(kind: .count, optional: true),
                "picked_count": Property(kind: .count, optional: true), "theme": .words(E.ChatTheme.self, optional: true),
                "prompt_index": Property(kind: .count), "duration": .words(E.DurationBucket.self),
            ]) { $1 },
            "onboarding_chat_failed": chat.merging([
                "action": .words(E.ChatAction.self), "error_code": .words(E.ErrorCode.self, optional: true),
                "prompt": .words(E.ChatPrompt.self, optional: true), "step": .words(E.ChatStep.self, optional: true),
            ]) { $1 },
            "onboarding_chat_completed": chat.merging([
                "duration": .words(E.DurationBucket.self), "prompt_count": Property(kind: .count),
            ]) { $1 },
        ]
    }()

    /// The properties to send for `event`: unknown properties dropped; nil
    /// when the event is unknown, or a property it needs is missing or
    /// holds a value the catalog doesn't allow.
    public static func admit(_ event: String, _ properties: [String: JSONValue], common commonValues: [String: JSONValue]) -> [String: JSONValue]? {
        guard let own = events[event],
              let ownValues = admitted(properties, own),
              let commonValues = admitted(commonValues, common) else { return nil }
        return commonValues.merging(ownValues) { _, own in own }
    }

    private static func admitted(_ values: [String: JSONValue], _ schema: [String: Property]) -> [String: JSONValue]? {
        var out: [String: JSONValue] = [:]
        for (name, property) in schema {
            guard let value = values[name] else {
                if property.optional { continue }
                if property.nullable { out[name] = .null; continue }
                return nil
            }
            guard valid(value, property) else { return nil }
            out[name] = value
        }
        return out
    }

    static func valid(_ value: JSONValue, _ property: Property) -> Bool {
        if value == .null { return property.nullable }
        switch (property.kind, value) {
        case (.words(let words), .string(let word)): return words.contains(word)
        case (.count, .number(let number)): return number == number.rounded() && (0...Double(maxCount)).contains(number)
        case (.bool, .bool): return true
        case (.version, .string(let text)): return isVersion(text)
        case (.osVersion, .string(let text)): return text.wholeMatch(of: /[0-9]+(\.[0-9]+)?/) != nil
        case (.signal, .number(let number)): return number == number.rounded() && (1...64).contains(number)
        case (.className, .string(let text)): return CrashSignature.isClassName(text)
        case (.frameList, .string(let text)): return isFrameList(text)
        case (.buildUUID, .string(let text)): return text.wholeMatch(of: /[0-9A-F]{32}/) != nil
        case (.hash, .string(let text)): return text.wholeMatch(of: /[0-9a-f]{32}/) != nil
        case (.happyIdentity, .string(let text)): return isHappyIdentity(text)
        default: return false
        }
    }

    /// `H(x)`, a relay account's `anonId`, or the install id (a lowercase UUID).
    static func isHappyIdentity(_ text: String) -> Bool {
        text.wholeMatch(of: /[0-9a-f]{32}|[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/) != nil
    }

    static let maxFrameListLength = 400

    /// One to five frames, top first, one space between: `binary+0xoffset`
    /// (iOS) or `class.method:line` (Android).
    static func isFrameList(_ text: String) -> Bool {
        let frames = text.split(separator: " ", omittingEmptySubsequences: false)
        return text.count <= maxFrameListLength && (1...CrashSignature.maxFrames).contains(frames.count) && frames.allSatisfy { frame in
            frame.wholeMatch(of: /[A-Za-z0-9_.$\-]{1,64}\+0x[0-9a-f]{1,12}/) != nil
                || frame.wholeMatch(of: /[A-Za-z0-9_$.<>\-]{1,128}:[0-9]{1,7}/) != nil
        }
    }

    static func isVersion(_ text: String) -> Bool {
        text.count <= maxVersionLength && text.wholeMatch(of: /[0-9]+(\.[0-9]+){0,3}/) != nil
    }

    /// `version` with any prerelease or build suffix (from the first `-` or
    /// `+`) cut off, when what is left is numbers only; else nil.
    public static func version(_ version: String?) -> String? {
        guard let version else { return nil }
        let numbers = String(version.prefix { $0 != "-" && $0 != "+" })
        return isVersion(numbers) ? numbers : nil
    }

    /// Major and minor only.
    public static func osVersion(major: Int, minor: Int) -> String { "\(major).\(minor)" }
}
