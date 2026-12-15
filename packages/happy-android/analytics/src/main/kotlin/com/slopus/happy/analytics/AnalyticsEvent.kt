package com.slopus.happy.analytics

/**
 * The events this phone may send, typed (`docs/analytics-catalog.json`,
 * the contract shared with Happy Desktop and happy-ios). Every value is a
 * closed set, a count, a bucket or a boolean; nothing a person wrote, no
 * id, name, path, model id or message has a field here. [AnalyticsSchema] checks the
 * same again at the send boundary, and `AnalyticsCatalogTest` checks both
 * against the shared JSON.
 */
sealed interface AnalyticsEvent {
    val name: String

    /** The event's own properties as they are sent: strings, numbers, booleans or null. */
    val properties: Map<String, Any?>

    /** An event with nothing but its name. */
    sealed class Bare(override val name: String) : AnalyticsEvent {
        override val properties get() = emptyMap<String, Any?>()
    }

    // Errors

    data class ChatFailureShown(
        val kind: FailureKind,
        val providerKind: ProviderKind?,
        val isPool: Boolean,
        val target: ChatTarget,
        val sessionClient: SessionClient,
    ) : AnalyticsEvent {
        override val name get() = "chat_failure_shown"
        override val properties get() = mapOf(
            "kind" to kind.wire,
            "provider_kind" to providerKind?.wire,
            "target" to target.wire,
            "session_client" to sessionClient.wire,
            "is_pool" to isPool,
        )
    }

    data class ChatFailureActionClicked(val kind: FailureKind, val action: FailureAction) : AnalyticsEvent {
        override val name get() = "chat_failure_action_clicked"
        override val properties get() = mapOf("kind" to kind.wire, "action" to action.wire)
    }

    data class AgentConnectionLost(
        val transport: LinkTransport,
        val code: ConnectionCode,
        val outcome: ConnectionOutcome,
        val duration: DurationBucket,
    ) : AnalyticsEvent {
        override val name get() = "agent_connection_lost"
        override val properties get() = mapOf(
            "transport" to transport.wire,
            "code" to code.wire,
            "outcome" to outcome.wire,
            "duration" to duration.wire,
            // The phone has no full-window recovery screen; desktop's does.
            "is_recovery_screen_shown" to false,
        )
    }

    data class ErrorShown(val area: ErrorArea, val code: ErrorCode) : AnalyticsEvent {
        override val name get() = "error_shown"
        override val properties get() = mapOf("area" to area.wire, "code" to code.wire)
    }

    /**
     * A process that died ([AppExits]). A JVM crash also carries what its
     * uncaught-exception handler wrote down ([CrashSignature]); a native
     * crash, its signal. Each is left out when there is none.
     */
    data class AppCrashed(
        val process: CrashProcess,
        val reason: CrashReason,
        val crashedVersion: String?,
        val signature: CrashSignature? = null,
        val signal: Int? = null,
    ) : AnalyticsEvent {
        override val name get() = "app_crashed"
        override val properties get() = buildMap {
            put("process", process.wire)
            put("reason", reason.wire)
            put("crashed_version", crashedVersion)
            signature?.let {
                put("exception_class", it.exceptionClass)
                it.causeClass?.let { cause -> put("cause_class", cause) }
                it.frames?.let { frames -> put("crash_frames", frames) }
            }
            signal?.let { put("signal", it) }
        }
    }

    /**
     * The React Native app's account, found on this phone at a start, that
     * couldn't be opened here, at a start where it is the account the person
     * would open: the account stays, and another opens in its place or the
     * unlock screen shows. Or, once, its server couldn't be trusted. Only why, and for a read that threw the platform
     * class of the exception and of its root cause ([AnalyticsSchema.platformClass]);
     * never a message, a trace, the item, its key or its server.
     */
    data class RnImportFailed(val reason: RnImportError, val errorClass: String? = null, val errorCauseClass: String? = null) : AnalyticsEvent {
        override val name get() = "rn_import_failed"
        override val properties get() = mapOf("reason" to reason.wire, "error_class" to errorClass, "error_cause_class" to errorCauseClass)

        companion object {
            /** For [error], after every try; the root cause's class only where it differs. */
            fun of(reason: RnImportError, error: Throwable): RnImportFailed {
                val root = generateSequence(error) { it.cause?.takeIf { cause -> cause !== it } }.take(16).last()
                val errorClass = AnalyticsSchema.platformClass(error.javaClass)
                return RnImportFailed(reason, errorClass, AnalyticsSchema.platformClass(root.javaClass)?.takeIf { it != errorClass })
            }
        }
    }

    /** How a phone pairing ended: linked, failed with a reason, or left. */
    sealed class MobilePairing(override val name: String) : AnalyticsEvent {
        abstract val method: PairingMethod
        abstract val start: PairingStart

        override val properties: Map<String, Any?> get() = mapOf("method" to method.wire, "start" to start.wire)
    }

    data class MobilePairingCompleted(override val method: PairingMethod, override val start: PairingStart) : MobilePairing("mobile_pairing_completed")

    data class MobilePairingCancelled(override val method: PairingMethod, override val start: PairingStart) : MobilePairing("mobile_pairing_cancelled")

    data class MobilePairingFailed(override val method: PairingMethod, override val start: PairingStart, val errorCode: PairingError) :
        MobilePairing("mobile_pairing_failed") {
        override val properties get() = super.properties + ("error_code" to errorCode.wire)
    }

    /** [provider] goes only with Happy Cloud's; null (left out) when the way in isn't one of them. */
    data class SignInFailed(val method: SignInMethod, val errorCode: SignInError, val provider: SignInProvider? = null) : AnalyticsEvent {
        override val name get() = "sign_in_failed"
        override val properties: Map<String, Any?> get() = buildMap {
            put("method", method.wire)
            put("error_code", errorCode.wire)
            if (method == SignInMethod.HappyCloud) provider?.let { put("sign_in_provider", it.wire) }
        }
    }

    /** A sign-in begun ([SignInStarted]) that the person left before it ended: the browser closed with no answer, Google's sheet dismissed, a code's sign-in cancelled. */
    data class SignInCancelled(val method: SignInFlow, val surface: OnboardingSurface, val provider: SignInProvider? = null) : AnalyticsEvent {
        override val name get() = "sign_in_cancelled"
        override val properties: Map<String, Any?> get() = signInAttempt(method, surface, provider)
    }

    /** Adding a Happy Cloud server failed: an invite refused (as it was previewed or accepted) or not accepted, or the server's sign-in after it. */
    data class CloudServerJoinFailed(val via: JoinFailedVia, val errorCode: JoinError) : AnalyticsEvent {
        override val name get() = "cloud_server_join_failed"
        override val properties get() = mapOf("via" to via.wire, "error_code" to errorCode.wire)
    }

    /** A voice session that failed to start ([duration] null) or dropped. */
    data class VoiceSessionError(val errorCode: VoiceError, val duration: DurationBucket?) : AnalyticsEvent {
        override val name get() = "voice_session_error"
        override val properties get() = mapOf("error_code" to errorCode.wire, "duration" to duration?.wire)
    }

    data class PaywallError(val product: PurchaseProduct, val errorCode: PurchaseError) : AnalyticsEvent {
        override val name get() = "paywall_error"
        override val properties get() = mapOf("product" to product.wire, "error_code" to errorCode.wire)
    }

    // Use

    /** A cold start or a return after half an hour, with the phone's setup as it is then; never a count of anything (no aggregates). */
    data class AppOpened(val isColdStart: Boolean, val configuration: Configuration = Configuration()) : AnalyticsEvent {
        /** What is known of the setup; what isn't is left out. */
        data class Configuration(val notifications: Notifications? = null)

        override val name get() = "app_opened"
        override val properties: Map<String, Any?> get() = buildMap {
            put("is_cold_start", isColdStart)
            configuration.notifications?.let { put("notifications", it.wire) }
        }
    }

    data class MessageSent(
        val source: MessageSource,
        val target: ChatTarget?,
        val sessionClient: SessionClient?,
        /** The model id as the computer names it; only its [ModelFamily] is sent. */
        val model: String?,
        val modelProviderKind: ProviderKind?,
        val effort: Effort?,
        /** The bot's own `systemKey`, for the two the catalog names. */
        val botSystemKey: BotSystemKey? = null,
        val taskDepth: Int?,
        val hasAttachment: Boolean,
        /** Sent while the agent was still working. */
        val isSteering: Boolean,
    ) : AnalyticsEvent {
        override val name get() = "message_sent"
        override val properties get() = mapOf(
            "source" to source.wire,
            "target" to target?.wire,
            "session_client" to sessionClient?.wire,
            "model_family" to model?.let { ModelFamily.of(it).wire },
            "model_provider_kind" to modelProviderKind?.wire,
            "effort" to effort?.wire,
            "bot_system_key" to botSystemKey?.wire,
            "task_depth" to taskDepth,
            "has_attachment" to hasAttachment,
            "is_steering" to isSteering,
        )
    }

    /** A new conversation's first message went; the phone starts every one from home. */
    data class ConversationCreated(val model: String?, val modelProviderKind: ProviderKind?, val effort: Effort?) : AnalyticsEvent {
        override val name get() = "conversation_created"
        override val properties get() = mapOf(
            "source" to "home",
            "model_family" to model?.let { ModelFamily.of(it).wire },
            "model_provider_kind" to modelProviderKind?.wire,
            "effort" to effort?.wire,
        )
    }

    /** A bot made from home, as the attempt ended; [errorCode] only when it failed. */
    data class BotCreated(val errorCode: CreateError?) : AnalyticsEvent {
        override val name get() = "bot_created"
        override val properties: Map<String, Any?> get() = buildMap {
            put("source", "home")
            put("result", if (errorCode == null) "ok" else "failed")
            errorCode?.let { put("error_code", it.wire) }
        }
    }

    /** A task made where the person asked for it ([source]), as the attempt ended. */
    data class TaskCreated(val source: TaskSource, val errorCode: CreateError?) : AnalyticsEvent {
        override val name get() = "task_created"
        override val properties: Map<String, Any?> get() = buildMap {
            put("source", source.wire)
            put("result", if (errorCode == null) "ok" else "failed")
            errorCode?.let { put("error_code", it.wire) }
        }
    }

    /** Kept for one release beside `sign_in_completed` (catalog v7). */
    data object TeamServerSignedIn : Bare("team_server_signed_in")

    data class VoiceSessionStopped(val duration: DurationBucket) : AnalyticsEvent {
        override val name get() = "voice_session_stopped"
        override val properties get() = mapOf("duration" to duration.wire)
    }

    // Onboarding and accounts

    /** The person began a sign-in: a provider pressed, an email's code asked for, a team server's page opened. */
    data class SignInStarted(val method: SignInFlow, val surface: OnboardingSurface, val provider: SignInProvider? = null) : AnalyticsEvent {
        override val name get() = "sign_in_started"
        override val properties: Map<String, Any?> get() = signInAttempt(method, surface, provider)
    }

    /** The system's prompt for [permission] answered, from [surface]; once per prompt shown. */
    data class PermissionResult(val permission: PermissionKind, val granted: Boolean, val surface: PermissionSurface) : AnalyticsEvent {
        override val name get() = "permission_result"
        override val properties get() = mapOf(
            "permission" to permission.wire,
            "result" to if (granted) "granted" else "denied",
            "surface" to surface.wire,
        )
    }

    /** The person continued from Start with [way]. */
    data class OnboardingWayChosen(val way: OnboardingWay, val surface: StartSurface) : AnalyticsEvent {
        override val name get() = "onboarding_way_chosen"
        override val properties get() = mapOf("way" to way.wire, "surface" to surface.wire)
    }

    /**
     * A sign-in or a new account worked: the account or connection is kept
     * on the phone. [isNewAccount] null (left out) when it isn't known: a
     * Happy Cloud sign-in after which the app listed no servers. [provider]
     * goes only with Happy Cloud's; null (left out) when the way in isn't
     * one of them (a test account's password).
     */
    data class SignInCompleted(
        val method: SignedInWith,
        val isNewAccount: Boolean?,
        val surface: OnboardingSurface,
        val provider: SignInProvider? = null,
    ) : AnalyticsEvent {
        override val name get() = "sign_in_completed"
        override val properties: Map<String, Any?> get() = buildMap {
            put("method", method.wire)
            isNewAccount?.let { put("is_new_account", it) }
            put("surface", surface.wire)
            if (method == SignedInWith.HappyCloud) provider?.let { put("sign_in_provider", it.wire) }
        }
    }

    /** A getting-in step came to the top of the screen, once per arrival. */
    data class OnboardingStepViewed(val step: OnboardingStep, val surface: OnboardingSurface) : AnalyticsEvent {
        override val name get() = "onboarding_step_viewed"
        override val properties get() = mapOf("step" to step.wire, "surface" to surface.wire)
    }

    /** Making a Happy Cloud server ended; [duration] from the request to its answer. */
    data class CloudServerCreated(val errorCode: CreateError?, val duration: DurationBucket) : AnalyticsEvent {
        override val name get() = "cloud_server_created"
        override val properties: Map<String, Any?> get() = buildMap {
            put("result", if (errorCode == null) "ok" else "failed")
            errorCode?.let { put("error_code", it.wire) }
            put("duration", duration.wire)
        }
    }

    data class CloudServerJoined(val via: CloudJoinVia) : AnalyticsEvent {
        override val name get() = "cloud_server_joined"
        override val properties get() = mapOf("via" to via.wire)
    }

    data object RatingLinkShown : Bare("rating_link_shown")
    data object RatingLinkClicked : Bare("rating_link_clicked")

    data object CloudWaitlistNoticeShown : Bare("cloud_waitlist_notice_shown")
    data object CloudWaitlistNoticeOpened : Bare("cloud_waitlist_notice_opened")
    data object CloudWaitlistNoticeDismissed : Bare("cloud_waitlist_notice_dismissed")

    data class OnboardingGateViewed(val gate: OnboardingGateId, val part: OnboardingPart, val required: Boolean) : AnalyticsEvent {
        override val name get() = "onboarding_gate_viewed"
        override val properties get() = mapOf("gate" to gate.wire, "part" to part.wire, "requirement" to if (required) "required" else "optional")
    }

    /** A gate done or skipped, [duration] since it was last viewed; [providerKind] only for inference's, and never when skipped. */
    data class OnboardingGateCompleted(
        val gate: OnboardingGateId,
        val part: OnboardingPart,
        val skipped: Boolean,
        val duration: DurationBucket,
        val providerKind: ProviderKind? = null,
    ) : AnalyticsEvent {
        override val name get() = "onboarding_gate_completed"
        override val properties: Map<String, Any?> get() = buildMap {
            put("gate", gate.wire)
            put("part", part.wire)
            put("outcome", if (skipped) "skipped" else "done")
            put("duration", duration.wire)
            if (gate == OnboardingGateId.Inference && !skipped) providerKind?.let { put("provider_kind", it.wire) }
        }
    }

    data class OnboardingGateBlocked(val gate: OnboardingGateId, val reason: GateBlock) : AnalyticsEvent {
        override val name get() = "onboarding_gate_blocked"
        override val properties get() = mapOf("gate" to gate.wire, "reason" to reason.wire)
    }

    /** `POST /v0/onboarding/complete` answered 200; [duration] since the walk's first gate, left out when none was shown. */
    data class OnboardingCompleted(val part: OnboardingPart, val landsOn: LandsOn, val duration: DurationBucket?) : AnalyticsEvent {
        override val name get() = "onboarding_completed"
        override val properties: Map<String, Any?> get() = buildMap {
            put("part", part.wire)
            put("lands_on", landsOn.wire)
            duration?.let { put("duration", it.wire) }
        }
    }

    data class InviteCreated(val method: InviteMethod, val role: InviteRole, val surface: InviteSurface) : AnalyticsEvent {
        override val name get() = "invite_created"
        override val properties get() = mapOf("method" to method.wire, "role" to role.wire, "surface" to surface.wire)
    }

    /** A screen came to the top; [conversationKind] only for a conversation, [artifactType] only for an artifact (left out when not listed). */
    data class ScreenViewed(val screen: Screen, val conversationKind: ConversationKind? = null, val artifactType: ArtifactType? = null) : AnalyticsEvent {
        override val name get() = "screen_viewed"
        override val properties: Map<String, Any?> get() = buildMap {
            put("screen", screen.wire)
            if (screen == Screen.Conversation) conversationKind?.let { put("conversation_kind", it.wire) }
            if (screen == Screen.Artifact) artifactType?.let { put("artifact_type", it.wire) }
        }
    }

    /** The person opened another account than the one on screen; the event's own account is [to]'s. */
    data class AccountSwitched(val from: AccountKind, val to: AccountKind) : AnalyticsEvent {
        override val name get() = "account_switched"
        override val properties get() = mapOf("from_kind" to from.wire, "to_kind" to to.wire)
    }

    /** The paywall's steps for [product]: presented, purchased, restored, cancelled. */
    data class Paywall(val step: PaywallStep, val product: PurchaseProduct) : AnalyticsEvent {
        override val name get() = step.event
        override val properties get() = mapOf("product" to product.wire)
    }

}

/** `sign_in_started`'s and `sign_in_cancelled`'s properties: [provider] only with Happy Cloud's. */
private fun signInAttempt(method: SignInFlow, surface: OnboardingSurface, provider: SignInProvider?): Map<String, Any?> = buildMap {
    put("method", method.wire)
    put("surface", surface.wire)
    if (method == SignInFlow.HappyCloud) provider?.let { put("sign_in_provider", it.wire) }
}

/** A value of one of the catalog's closed sets, as it is sent. */
interface Wire {
    val wire: String
}

enum class FailureKind(override val wire: String) : Wire {
    SigninMissing("signin_missing"),
    UsageLimit("usage_limit"),
    NoAccountAvailable("no_account_available"),
    RateLimited("rate_limited"),
    ProviderUnavailable("provider_unavailable"),
    Network("network"),
    ContextTooLong("context_too_long"),
    ProviderDisabled("provider_disabled"),
    Internal("internal"),
    /** A kind this build doesn't know. */
    Other("other"),
    /** An error with no typed failure: an older daemon. */
    Untyped("untyped");

    companion object {
        /** The failure's wire `kind`; null when the message carried no typed failure. */
        fun of(kind: String?): FailureKind = when (kind) {
            null -> Untyped
            else -> entries.firstOrNull { it.wire == kind && it != Other && it != Untyped } ?: Other
        }
    }
}

enum class ProviderKind(override val wire: String) : Wire {
    Claude("claude"), Codex("codex"), Grok("grok"), Bedrock("bedrock"), Anthropic("anthropic"),
    Gemini("gemini"), Glm("glm"), Kimi("kimi"), OpenAi("openai"), Other("other");

    companion object {
        /** A provider's configured `type`; null when there is none. */
        fun of(type: String?): ProviderKind? = type?.takeIf { it.isNotEmpty() }?.let { value -> entries.firstOrNull { it.wire == value } ?: Other }
    }
}

enum class ChatTarget(override val wire: String) : Wire { ChiefOfStaff("chief_of_staff"), Bot("bot"), Session("session") }

/** The bots `message_sent` names by their `systemKey`. */
enum class BotSystemKey(override val wire: String) : Wire {
    ChiefOfStaff("chief_of_staff");

    companion object {
        fun of(systemKey: String?): BotSystemKey? = entries.firstOrNull { it.wire == systemKey }
    }
}

enum class SessionClient(override val wire: String) : Wire { HappyAgent("happy_agent"), Cli("cli") }

enum class FailureAction(override val wire: String) : Wire {
    Retry("retry"), SwitchModel("switch_model"), NewChat("new_chat"), AskChief("ask_chief"),
    SignIn("sign_in"), CopyCommand("copy_command"), OpenSettings("open_settings"),
}

enum class LinkTransport(override val wire: String) : Wire { Local("local"), Remote("remote"), Direct("direct"), Relay("relay") }

enum class ConnectionCode(override val wire: String) : Wire {
    Unreachable("unreachable"), Timeout("timeout"), AuthExpired("auth_expired"), Revoked("revoked"),
    VersionMismatch("version_mismatch"), EdgeBlocked("edge_blocked"), ServerError("server_error"), Unknown("unknown"),
}

enum class ConnectionOutcome(override val wire: String) : Wire {
    Recovered("recovered"), Restarted("restarted"), GaveUp("gave_up"), Backgrounded("backgrounded"), Closed("closed"),
}

enum class DurationBucket(override val wire: String, private val belowMillis: Long) : Wire {
    Under10s("under_10s", 10_000),
    From10sTo30s("10s_to_30s", 30_000),
    From30sTo2m("30s_to_2m", 120_000),
    From2mTo5m("2m_to_5m", 300_000),
    From5mTo15m("5m_to_15m", 900_000),
    From15mTo1h("15m_to_1h", 3_600_000),
    Over1h("over_1h", Long.MAX_VALUE);

    companion object {
        fun of(millis: Long): DurationBucket = entries.first { millis < it.belowMillis }
    }
}

enum class ErrorArea(override val wire: String) : Wire {
    ConversationLoad("conversation_load"), MessageSend("message_send"), AttachmentUpload("attachment_upload"),
    FileLoad("file_load"), DiffLoad("diff_load"), ArtifactLoad("artifact_load"), BrowserLoad("browser_load"),
    Terminal("terminal"), Voice("voice"), ModelList("model_list"), SettingsSave("settings_save"),
    PushSetup("push_setup"), Update("update"), UiRender("ui_render"),
}

enum class ErrorCode(override val wire: String) : Wire {
    Offline("offline"), Timeout("timeout"), Unauthorized("unauthorized"), Forbidden("forbidden"), NotFound("not_found"),
    Conflict("conflict"), TooLarge("too_large"), RateLimited("rate_limited"), ServerError("server_error"), Refused("refused"),
    VersionMismatch("version_mismatch"), InvalidResponse("invalid_response"), Unsupported("unsupported"), Unknown("unknown");

    companion object {
        /** An HTTP status's class. */
        fun ofStatus(status: Int): ErrorCode = when (status) {
            401 -> Unauthorized
            403 -> Forbidden
            404, 410 -> NotFound
            409, 412 -> Conflict
            413 -> TooLarge
            429 -> RateLimited
            408, 504 -> Timeout
            in 500..599 -> ServerError
            in 400..499 -> Refused
            else -> Unknown
        }
    }
}

enum class CrashProcess(override val wire: String) : Wire { Main("main"), Renderer("renderer"), App("app"), Extension("extension") }

enum class CrashReason(override val wire: String) : Wire {
    Crash("crash"), NativeCrash("native_crash"), Oom("oom"), Hang("hang"), Killed("killed"),
    LaunchFailed("launch_failed"), Integrity("integrity"), Unknown("unknown"),
}

/** Why the React Native app's account wasn't carried over ([AnalyticsEvent.RnImportFailed]). */
enum class RnImportError(override val wire: String) : Wire {
    /** No Keystore key for the item (data restored without it): only the secret key brings the account back. */
    KeyMissing("key_missing"),
    KeyInvalidated("key_invalidated"),
    /** The key doesn't open the item. */
    DecryptFailed("decrypt_failed"),
    AuthRequired("auth_required"),
    /** The item isn't expo-secure-store's envelope. */
    MalformedItem("malformed_item"),
    /** The Keystore (or decrypting) failed another way, every try; a retry or later start may open it. */
    Keystore("keystore"),
    /** The item opens, but isn't `{token, secret}` with a 32-byte secret. */
    InvalidCredentials("invalid_credentials"),
    /** Signed in, but the React Native server setting couldn't be read safely: nothing is sent until the person confirms it. Told once. */
    ServerUnconfirmed("server_unconfirmed"),
    /** The accounts couldn't be reconciled at all. */
    Unknown("unknown"),
}

enum class PairingMethod(override val wire: String) : Wire { Relay("relay"), Direct("direct") }

/** How the code reached the phone. */
enum class PairingStart(override val wire: String) : Wire { Scan("scan"), PasteLink("paste_link"), OpenedLink("opened_link") }

enum class PairingError(override val wire: String) : Wire {
    InvalidCode("invalid_code"), Expired("expired"), Rejected("rejected"), EmojiMismatch("emoji_mismatch"),
    InvalidProof("invalid_proof"), InvalidResponse("invalid_response"), Unavailable("unavailable"), Revoked("revoked"),
    Disabled("disabled"), UpdateRequired("update_required"), ProfileRequired("profile_required"),
    SignInRequired("sign_in_required"), Unknown("unknown"),
}

enum class SignInMethod(override val wire: String) : Wire { RelayCreate("relay_create"), RelayRestore("relay_restore"), TeamServer("team_server"), HappyCloud("happy_cloud") }

/** How `sign_in_completed`'s sign-in was made. */
enum class SignedInWith(override val wire: String) : Wire {
    HappyCloud("happy_cloud"), HappyRelayCreate("happy_relay_create"), HappyRelayRestore("happy_relay_restore"),
    TeamServer("team_server"), ComputerCode("computer_code"),
}

/** Where a sign-in began: the first one on this phone, another account added, or one whose session ended signed in again. */
enum class OnboardingSurface(override val wire: String) : Wire { FirstLaunch("first_launch"), AddAccount("add_account"), SignInAgain("sign_in_again") }

/** Start as the first screen, or as Add. */
enum class StartSurface(override val wire: String) : Wire { FirstLaunch("first_launch"), AddAccount("add_account") }

enum class OnboardingWay(override val wire: String) : Wire {
    HappyCloud("happy_cloud"), MyComputer("my_computer"), TeamServer("team_server"), SelfHosted("self_hosted"), ScanCode("scan_code"),
}

/**
 * The getting-in steps Android shows, as `onboarding_step_viewed` names
 * them; desktop's own (its local setup) are [AnalyticsSchema]'s alone.
 */
enum class OnboardingStep(override val wire: String) : Wire {
    Welcome("welcome"), InstallDesktop("install_desktop"), Pair("pair"), ServerSignIn("server_sign_in"),
    SignIn("sign_in"), Email("email"), EmailCode("email_code"), Servers("servers"), CreateServer("create_server"), Waitlist("waitlist"),
    QrSignIn("qr_sign_in"), Invite("invite"),
}

/** How the Happy Cloud account was signed in to: a provider, a code sent by email, or a computer's QR code. */
enum class SignInProvider(override val wire: String) : Wire { Apple("apple"), Google("google"), GitHub("github"), Email("email"), QrCode("qr_code") }

/** The sign-in `sign_in_started` and `sign_in_cancelled` follow: Happy Cloud's account, or a team server's. */
enum class SignInFlow(override val wire: String) : Wire { HappyCloud("happy_cloud"), TeamServer("team_server") }

enum class PermissionKind(override val wire: String) : Wire { Camera("camera"), Notifications("notifications") }

/** Where a permission was asked for: the QR scanner, a Happy Cloud server's onboarding, or home's own ask. */
enum class PermissionSurface(override val wire: String) : Wire { QrScan("qr_scan"), Onboarding("onboarding"), Home("home") }

/** How the Happy Cloud server that couldn't be added was being added. */
enum class JoinFailedVia(override val wire: String) : Wire { InviteLink("invite_link"), SignIn("sign_in") }

enum class JoinError(override val wire: String) : Wire {
    Expired("expired"), Revoked("revoked"), UsedUp("used_up"), AlreadyAccepted("already_accepted"), Invalid("invalid"),
    EmailMismatch("email_mismatch"), Unreachable("unreachable"), Unknown("unknown"),
}

enum class CloudJoinVia(override val wire: String) : Wire { InviteLink("invite_link"), InviteCode("invite_code"), SignIn("sign_in") }

/** A server onboarding gate by its id; one this build doesn't know is [Unknown]. */
enum class OnboardingGateId(override val wire: String, val id: String?) : Wire {
    Profile("profile", "profile"), Computer("computer", "computer"), MobileApp("mobile_app", "mobileApp"),
    Inference("inference", "inference"), Plugins("plugins", "plugins"), Teammates("teammates", "teammates"),
    PaymentMethod("payment_method", "paymentMethod"), Payment("payment", "payment"), Unknown("unknown", null);

    companion object {
        /** The gate's id in `GET /v0/onboarding`. */
        fun of(id: String): OnboardingGateId = entries.firstOrNull { it.id == id } ?: Unknown
    }
}

/** A gate's `scope`: the person's own (member), or the organization's (server). */
enum class OnboardingPart(override val wire: String) : Wire { Person("person"), Organization("organization") }

enum class GateBlock(override val wire: String) : Wire { WaitingOnOwner("waiting_on_owner"), Unavailable("unavailable"), UpdateRequired("update_required") }

enum class LandsOn(override val wire: String) : Wire { ChiefOfStaff("chief_of_staff"), Home("home") }

enum class InviteMethod(override val wire: String) : Wire { Link("link"), Email("email") }

enum class InviteRole(override val wire: String) : Wire { Member("member"), Owner("owner") }

enum class InviteSurface(override val wire: String) : Wire { Onboarding("onboarding"), Settings("settings") }

/** Where a task was asked for. */
enum class TaskSource(override val wire: String) : Wire {
    Chat("chat"), ChiefOfStaff("chief_of_staff"), Sidebar("sidebar"), Home("home"), Voice("voice"),
}

/** The screens `screen_viewed` names; any other sends nothing. */
enum class Screen(override val wire: String) : Wire {
    Home("home"), Conversation("conversation"), Activity("activity"), Artifacts("artifacts"), Artifact("artifact"),
    AccountSwitcher("account_switcher"), AccountAdd("account_add"), Settings("settings"), TeamMembers("team_members"),
    TeamInvites("team_invites"), Teams("teams"), Computers("computers"), ModelProviders("model_providers"),
    Plugins("plugins"), Handbook("handbook"), Vault("vault"),
}

enum class ConversationKind(override val wire: String) : Wire {
    ChiefOfStaff("chief_of_staff"), Bot("bot"), Task("task"), Session("session"),
}

enum class ArtifactType(override val wire: String) : Wire {
    Markdown("markdown"), Html("html"), GenUi("gen_ui"), Image("image"), Video("video"), Document("document");

    companion object {
        /** An artifact's wire `type`; null for one the catalog doesn't list. */
        fun of(type: String?): ArtifactType? = entries.firstOrNull { it.wire == type }
    }
}

/** The catalog's `account_kind`: what kind of account an event belongs to ([AnalyticsAccount]). */
enum class AccountKind(override val wire: String) : Wire {
    HappyCloud("happy_cloud"), HappyRelay("happy_relay"), TeamServer("team_server"), MyComputer("my_computer"), None("none"),
}

/** `member_role`: a Happy Cloud member's, by `GET /v0/permissions`' `owner`. */
enum class MemberRole(override val wire: String) : Wire { Owner("owner"), Member("member") }

enum class SignInError(override val wire: String) : Wire {
    InvalidAddress("invalid_address"), NoSignIn("no_sign_in"), EdgeBlocked("edge_blocked"), Unreachable("unreachable"),
    Denied("denied"), Expired("expired"), InvalidToken("invalid_token"), Rejected("rejected"),
    ProfileRequired("profile_required"), WrongServer("wrong_server"), RateLimited("rate_limited"),
    ServerError("server_error"), InvalidResponse("invalid_response"), StorageFailed("storage_failed"), Unknown("unknown"),
}

enum class VoiceError(override val wire: String) : Wire {
    MicDenied("mic_denied"), ConnectFailed("connect_failed"), Dropped("dropped"), QuotaExhausted("quota_exhausted"), Unknown("unknown"),
}

enum class PurchaseProduct(override val wire: String) : Wire { Pro("pro"), Support("support"), Voice("voice"), Other("other") }

enum class PaywallStep(val event: String) {
    Presented("paywall_presented"), Purchased("paywall_purchased"), Restored("paywall_restored"), Cancelled("paywall_cancelled"),
}

enum class PurchaseError(override val wire: String) : Wire {
    StoreUnavailable("store_unavailable"), PaymentInvalid("payment_invalid"), NotAllowed("not_allowed"),
    Network("network"), VerificationFailed("verification_failed"), NothingToRestore("nothing_to_restore"), Pending("pending"),
    Unknown("unknown"),
}

/** A failed create's reason, as desktop's create events have it. */
enum class CreateError(override val wire: String) : Wire { Refused("refused"), Offline("offline"), Unknown("unknown") }

enum class MessageSource(override val wire: String) : Wire {
    Chat("chat"), NewSession("new_session"), Voice("voice"), NotificationReply("notification_reply"), Share("share"),
}

enum class Effort(override val wire: String) : Wire {
    Off("off"), On("on"), Minimal("minimal"), Low("low"), Medium("medium"), High("high"), XHigh("xhigh"), Max("max"), Ultra("ultra"), Persistent("persistent");

    companion object {
        fun of(value: String?): Effort? = entries.firstOrNull { it.wire == value }
    }
}

enum class Notifications(override val wire: String) : Wire { Granted("granted"), Denied("denied"), NotAsked("not_asked") }

/**
 * The catalog's `model_family_rule`: a model id's family by the first
 * prefix it starts with, a `providerId:` prefix stripped first; anything
 * else, every custom or self-hosted model included, is [Other]. The id
 * itself never leaves the phone.
 */
enum class ModelFamily(override val wire: String) : Wire {
    ClaudeOpus("claude_opus"), ClaudeSonnet("claude_sonnet"), ClaudeHaiku("claude_haiku"), ClaudeFable("claude_fable"),
    Gpt("gpt"), Grok("grok"), Gemini("gemini"), Glm("glm"), Kimi("kimi"), Other("other");

    companion object {
        /** In the catalog's order. */
        val rules: List<Pair<String, ModelFamily>> = listOf(
            "anthropic/opus" to ClaudeOpus,
            "anthropic/claude-opus" to ClaudeOpus,
            "anthropic/sonnet" to ClaudeSonnet,
            "anthropic/claude-sonnet" to ClaudeSonnet,
            "anthropic/haiku" to ClaudeHaiku,
            "anthropic/claude-haiku" to ClaudeHaiku,
            "anthropic/fable" to ClaudeFable,
            "openai/gpt" to Gpt,
            "xai/grok" to Grok,
            "google/gemini" to Gemini,
            "zai/glm" to Glm,
            "moonshotai/kimi" to Kimi,
        )

        fun of(modelId: String): ModelFamily {
            val bare = modelId.substringAfter(':')
            return rules.firstOrNull { (prefix, _) -> bare.startsWith(prefix) }?.second ?: Other
        }
    }
}
