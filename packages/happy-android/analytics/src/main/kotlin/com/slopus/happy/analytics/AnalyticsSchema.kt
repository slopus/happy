package com.slopus.happy.analytics

/**
 * The send boundary's allowlist (`docs/analytics-catalog.json`, Android's
 * events): what each event may carry and which values each property takes.
 * [check] drops an event this table doesn't list, drops properties it
 * doesn't list, and drops the whole event when a listed one holds anything
 * else, so a mistake in a typed event never sends a value the catalog
 * doesn't allow. `AnalyticsCatalogTest` holds this table to the JSON.
 */
object AnalyticsSchema {
    sealed interface Rule {
        data class OneOf(val values: Set<String>) : Rule
        data object Count : Rule
        data object Bool : Rule
        data object Version : Rule
        data object OsVersion : Rule
        /** A class as the runtime names it: app_crashed's exception and its cause. */
        data object ClassName : Rule
        /** app_crashed's frames: 1 to 5, a space apart, each `class.method:line` (Android's) or `binary+0xoffset` (iOS's). */
        data object FrameList : Rule
        data object Signal : Rule
        /** A platform or JDK class's full name ([platformClass]). */
        data object PlatformClass : Rule
        /** `H(x)` ([AnalyticsIdentity.hash]): 32 lowercase hex. */
        data object Hash : Rule
        /** `happy_identity`: a hash, a relay account's `anonId` or the install id ([AnalyticsIdentity.properties]). */
        data object HappyIdentity : Rule
    }

    data class Field(val rule: Rule, val nullable: Boolean = false, val optional: Boolean = false)

    private inline fun <reified E> oneOf(nullable: Boolean = false, optional: Boolean = false): Field where E : Enum<E>, E : Wire =
        Field(Rule.OneOf(enumValues<E>().map { it.wire }.toSet()), nullable, optional)

    private fun values(vararg wire: String) = Field(Rule.OneOf(wire.toSet()))
    private val bool = Field(Rule.Bool)

    /** On every event; desktop's `arch` is not Android's. */
    val common: Map<String, Field> = mapOf(
        "client" to values("desktop", "ios", "android"),
        "app_version" to Field(Rule.Version),
        "os" to values("mac", "win", "linux", "ios", "android"),
        "os_version" to Field(Rule.OsVersion, nullable = true),
        "device_class" to values("desktop", "phone", "tablet"),
        "agent_location" to Field(Rule.OneOf(setOf("local", "remote", "relay")), nullable = true),
        "agent_os" to Field(Rule.OneOf(setOf("mac", "win", "linux", "other")), nullable = true),
        "happy_agent_version" to Field(Rule.Version, nullable = true),
        "flavor" to values("standard", "nightly", "preview", "development"),
        "happy_identity" to Field(Rule.HappyIdentity),
        "account_kind" to oneOf<AccountKind>(),
        "connection_hash" to Field(Rule.Hash, nullable = true),
        "member_role" to oneOf<MemberRole>(nullable = true),
    )

    private val product = oneOf<PurchaseProduct>()
    private val pairing = mapOf("method" to oneOf<PairingMethod>(), "start" to oneOf<PairingStart>(optional = true))
    private val created = mapOf("result" to values("ok", "failed"), "error_code" to oneOf<CreateError>(optional = true))
    private val model = oneOf<ModelFamily>(nullable = true)
    private val providerKind = oneOf<ProviderKind>(nullable = true)
    private val effort = oneOf<Effort>(nullable = true)
    private val duration = oneOf<DurationBucket>()
    private val gate = oneOf<OnboardingGateId>()
    private val part = oneOf<OnboardingPart>()
    private val provider = oneOf<SignInProvider>(optional = true)
    private val signInAttempt = mapOf("method" to oneOf<SignInFlow>(), "surface" to oneOf<OnboardingSurface>(), "sign_in_provider" to provider)

    /** `onboarding_step_viewed`'s steps Android never shows: desktop's local setup, the walk's end, and iOS's profile. */
    internal val stepsNotSent = setOf("setup", "subscriptions", "get_app", "sandbox", "connect_phone", "notifications", "done", "profile")

    /** The steps a place or `onboarding_left` names: every step but the walk's end, which is never left or stood on. */
    private val placeSteps = OnboardingStep.entries.map { it.wire }.toSet() + setOf("setup", "subscriptions", "get_app", "sandbox", "profile")

    /** `tracked_place`: where controls are recorded, every place but the core screens, `other` and `none`. */
    internal val trackedPlaces: Set<String> = Screen.entries.filterNot { it.core }.map { it.wire }.toSet() +
        placeSteps.map { "step_$it" } + OnboardingGateId.entries.map { "gate_${it.wire}" }

    /** `place`: every screen, step and gate, `other` and `none`. */
    internal val places: Set<String> = Screen.entries.map { it.wire }.toSet() + trackedPlaces + setOf("other", "none")

    private val previous = Field(Rule.OneOf(places), optional = true)
    private val tracked = Field(Rule.OneOf(trackedPlaces))
    private val configCommon = mapOf(
        "action" to oneOf<ConfigAction>(),
        "surface" to oneOf<ConfigSurface>(),
        "screen" to tracked,
        "provider_kind" to oneOf<ProviderKind>(optional = true),
        "gate" to oneOf<OnboardingGateId>(optional = true),
    )

    private val surface = oneOf<OnboardingSurface>()
    private val avatar = oneOf<InterviewAvatar>(optional = true)
    private val optionalCount = Field(Rule.Count, optional = true)
    private val optionalBool = Field(Rule.Bool, optional = true)

    /** What the signup chat's prompt events share: the prompt, as this phone showed it. */
    private val chatAsked = mapOf(
        "topic" to oneOf<ChatTopic>(optional = true),
        "step" to oneOf<ChatStep>(optional = true),
        "focus" to oneOf<ChatFocus>(optional = true),
        "option_count" to optionalCount,
        "prompt_index" to Field(Rule.Count),
        "surface" to surface,
        "interview_avatar" to avatar,
    )

    val events: Map<String, Map<String, Field>> = mapOf(
        "chat_failure_shown" to mapOf(
            "kind" to oneOf<FailureKind>(),
            "provider_kind" to providerKind,
            "target" to oneOf<ChatTarget>(),
            "session_client" to oneOf<SessionClient>(),
            "is_pool" to bool,
            "provider_error_code" to oneOf<ProviderErrorCode>(nullable = true),
        ),
        "chat_failure_action_clicked" to mapOf(
            "kind" to oneOf<FailureKind>(),
            "action" to oneOf<FailureAction>(),
        ),
        "agent_connection_lost" to mapOf(
            "transport" to oneOf<LinkTransport>(),
            "code" to oneOf<ConnectionCode>(),
            "outcome" to oneOf<ConnectionOutcome>(),
            "duration" to oneOf<DurationBucket>(),
            "is_recovery_screen_shown" to bool,
        ),
        "error_shown" to mapOf(
            "area" to oneOf<ErrorArea>(),
            "code" to oneOf<ErrorCode>(),
        ),
        "app_crashed" to mapOf(
            "process" to oneOf<CrashProcess>(),
            "reason" to oneOf<CrashReason>(),
            "crashed_version" to Field(Rule.Version, nullable = true),
            "exception_class" to Field(Rule.ClassName, nullable = true, optional = true),
            "cause_class" to Field(Rule.ClassName, nullable = true, optional = true),
            "crash_frames" to Field(Rule.FrameList, nullable = true, optional = true),
            "signal" to Field(Rule.Signal, nullable = true, optional = true),
        ),
        "rn_import_failed" to mapOf(
            "reason" to oneOf<RnImportError>(),
            "error_class" to Field(Rule.PlatformClass, nullable = true),
            "error_cause_class" to Field(Rule.PlatformClass, nullable = true),
        ),
        "mobile_pairing_completed" to pairing,
        "mobile_pairing_failed" to pairing + ("error_code" to oneOf<PairingError>()),
        "mobile_pairing_cancelled" to pairing,
        "sign_in_failed" to mapOf(
            "method" to oneOf<SignInMethod>(),
            "error_code" to oneOf<SignInError>(),
            "sign_in_provider" to provider,
        ),
        "sign_in_cancelled" to signInAttempt,
        "cloud_server_join_failed" to mapOf("via" to oneOf<JoinFailedVia>(), "error_code" to oneOf<JoinError>()),
        "voice_session_error" to mapOf(
            "error_code" to oneOf<VoiceError>(),
            "duration" to oneOf<DurationBucket>(nullable = true),
        ),
        "paywall_error" to mapOf("product" to product, "error_code" to oneOf<PurchaseError>()),
        "app_opened" to mapOf(
            "notifications" to oneOf<Notifications>(optional = true),
            "is_cold_start" to bool,
        ),
        "message_sent" to mapOf(
            "source" to oneOf<MessageSource>(),
            "target" to oneOf<ChatTarget>(nullable = true),
            "session_client" to oneOf<SessionClient>(nullable = true),
            "model_family" to model,
            "model_provider_kind" to providerKind,
            "effort" to effort,
            "bot_system_key" to oneOf<BotSystemKey>(nullable = true),
            "task_depth" to Field(Rule.Count, nullable = true),
            "has_attachment" to bool,
            "is_steering" to bool,
        ),
        "conversation_created" to mapOf(
            // Desktop's sources and the phone's one.
            "source" to values("workspace", "command_palette", "shortcut", "voice", "home"),
            "model_family" to model,
            "model_provider_kind" to providerKind,
            "effort" to effort,
        ),
        "bot_created" to mapOf("source" to values("sidebar", "voice", "home")) + created,
        "task_created" to mapOf("source" to oneOf<TaskSource>()) + created,
        "team_server_signed_in" to emptyMap(),
        "sign_in_started" to signInAttempt,
        "permission_result" to mapOf(
            "permission" to oneOf<PermissionKind>(),
            "result" to values("granted", "denied"),
            "surface" to oneOf<PermissionSurface>(),
        ),
        "onboarding_way_chosen" to mapOf("way" to oneOf<OnboardingWay>(), "surface" to oneOf<StartSurface>()),
        "sign_in_completed" to mapOf(
            "method" to oneOf<SignedInWith>(),
            "is_new_account" to Field(Rule.Bool, optional = true),
            "surface" to oneOf<OnboardingSurface>(),
            "sign_in_provider" to provider,
        ),
        "onboarding_step_viewed" to mapOf(
            "welcome_variant" to oneOf<WelcomeVariant>(optional = true),
            "interview_avatar" to oneOf<InterviewAvatar>(optional = true),
            "step" to Field(Rule.OneOf(OnboardingStep.entries.map { it.wire }.toSet() + stepsNotSent)),
            "surface" to oneOf<OnboardingSurface>(optional = true),
            "previous_screen" to previous,
        ),
        "onboarding_chat_prompt_shown" to chatAsked + mapOf(
            "prompt" to oneOf<ChatPrompt>(),
            "is_multiple" to optionalBool,
            "has_text" to optionalBool,
            "wait" to oneOf<DurationBucket>(optional = true),
        ),
        "onboarding_chat_prompt_answered" to chatAsked + mapOf(
            "prompt" to values("text", "options", "step", "theme"),
            "how" to oneOf<ChatHow>(),
            "answer" to oneOf<ChatAnswer>(optional = true),
            "option_index" to optionalCount,
            "picked_count" to optionalCount,
            "theme" to oneOf<ChatTheme>(optional = true),
            "duration" to duration,
        ),
        "onboarding_chat_failed" to mapOf(
            "action" to oneOf<ChatFailedAction>(),
            "error_code" to oneOf<ErrorCode>(optional = true),
            "prompt" to oneOf<ChatPrompt>(optional = true),
            "step" to oneOf<ChatStep>(optional = true),
            "surface" to surface,
            "interview_avatar" to avatar,
        ),
        "onboarding_chat_completed" to mapOf(
            "duration" to duration,
            "prompt_count" to Field(Rule.Count),
            "surface" to surface,
            "interview_avatar" to avatar,
        ),
        "cloud_delivery_changed" to mapOf("outcome" to oneOf<AnalyticsEvent.CloudDeliveryChanged.Outcome>(), "duration" to duration),
        "cloud_recovery_completed" to mapOf("duration" to duration),
        "cloud_sync_failed" to mapOf("surface" to oneOf<AnalyticsEvent.CloudSyncFailed.Surface>()),
        "cloud_server_created" to created + ("duration" to duration),
        "cloud_server_joined" to mapOf("via" to oneOf<CloudJoinVia>()),
        "rating_link_shown" to emptyMap(),
        "rating_link_clicked" to emptyMap(),
        "cloud_waitlist_notice_shown" to emptyMap(),
        "cloud_waitlist_notice_opened" to emptyMap(),
        "cloud_waitlist_notice_dismissed" to emptyMap(),
        "onboarding_gate_viewed" to mapOf("gate" to gate, "part" to part, "requirement" to values("required", "optional"), "previous_screen" to previous),
        "onboarding_gate_completed" to mapOf(
            "gate" to gate,
            "part" to part,
            "outcome" to values("done", "skipped"),
            "duration" to duration,
            "provider_kind" to oneOf<ProviderKind>(optional = true),
        ),
        "onboarding_gate_blocked" to mapOf("gate" to gate, "reason" to oneOf<GateBlock>()),
        "onboarding_completed" to mapOf(
            "interview_avatar" to oneOf<InterviewAvatar>(optional = true),
            "part" to oneOf<OnboardingPart>(optional = true),
            "lands_on" to oneOf<LandsOn>(optional = true),
            "duration" to oneOf<DurationBucket>(optional = true),
        ),
        "invite_created" to mapOf("method" to oneOf<InviteMethod>(), "role" to oneOf<InviteRole>(), "surface" to oneOf<InviteSurface>()),
        "screen_viewed" to mapOf(
            "screen" to oneOf<Screen>(),
            "previous_screen" to previous,
            "conversation_kind" to oneOf<ConversationKind>(optional = true),
            "artifact_type" to oneOf<ArtifactType>(optional = true),
        ),
        "control_used" to mapOf(
            "screen" to tracked,
            "control" to oneOf<Control>(),
            "target" to previous,
            "is_on" to Field(Rule.Bool, optional = true),
            "provider_kind" to oneOf<ProviderKind>(optional = true),
            "gate" to oneOf<OnboardingGateId>(optional = true),
            "surface" to oneOf<OnboardingSurface>(optional = true),
            "step" to oneOf<ChatStep>(optional = true),
        ),
        "config_started" to configCommon,
        "config_ended" to configCommon + mapOf(
            "result" to oneOf<AnalyticsEvent.ConfigEnded.Result>(),
            "error_code" to oneOf<ConfigError>(optional = true),
            "duration" to duration,
        ),
        "onboarding_left" to mapOf(
            "step" to Field(Rule.OneOf(placeSteps), optional = true),
            "gate" to oneOf<OnboardingGateId>(optional = true),
            "how" to oneOf<LeftHow>(),
            "duration" to duration,
            "is_walk_ended" to Field(Rule.Bool, optional = true),
            "surface" to oneOf<OnboardingSurface>(optional = true),
            "part" to oneOf<OnboardingPart>(optional = true),
        ),
        "account_switched" to mapOf("from_kind" to oneOf<AccountKind>(), "to_kind" to oneOf<AccountKind>()),
        "voice_session_stopped" to mapOf("duration" to oneOf<DurationBucket>()),
        "paywall_presented" to mapOf("product" to product),
        "paywall_purchased" to mapOf("product" to product),
        "paywall_restored" to mapOf("product" to product),
        "paywall_cancelled" to mapOf("product" to product),
    )

    private val version = Regex("^[0-9]+(\\.[0-9]+){0,3}$")
    private val osVersion = Regex("^[0-9]+(\\.[0-9]+)?$")
    private val className = Regex("^[A-Za-z_$][A-Za-z0-9_$.]{0,127}$")
    private val javaFrame = Regex("^[A-Za-z0-9_$.<>-]{1,128}:[0-9]{1,7}$")
    private val nativeFrame = Regex("^[A-Za-z0-9_.$-]{1,64}\\+0x[0-9a-f]{1,12}$")
    private val hash = Regex("^[0-9a-f]{32}$")
    private val happyIdentity = Regex("^([0-9a-f]{32}|[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$")

    /** Whether [value] is a class name the catalog takes. */
    fun isClassName(value: String): Boolean = className.matches(value)

    /** Whether [value] is one frame of a frame list, either form. */
    fun isFrame(value: String): Boolean = javaFrame.matches(value) || nativeFrame.matches(value)

    /** Whether [value] is a frame list: 1 to [MAX_FRAMES] frames, a single space apart, at most [MAX_FRAMES_LENGTH] characters. */
    fun isFrameList(value: String): Boolean =
        value.length <= MAX_FRAMES_LENGTH && value.split(' ').let { frames -> frames.size in 1..MAX_FRAMES && frames.all(::isFrame) }

    /** The most a frame list may hold, frames and characters. */
    const val MAX_FRAMES = 5
    const val MAX_FRAMES_LENGTH = 400

    private val platformClassName = Regex("^(java|javax|android|kotlin|dalvik)(\\.[A-Za-z_][A-Za-z0-9_$]*)+$")

    /**
     * The name of [type], or of the nearest class it extends that is the
     * platform's or the JDK's: never one of the app's own (or R8's name for
     * one), so nothing but a standard exception type leaves. Null past
     * [PLATFORM_CLASS_MAX] characters.
     */
    fun platformClass(type: Class<*>): String? =
        generateSequence(type) { it.superclass }.map { it.name }.firstOrNull(::isPlatformClass)

    private fun isPlatformClass(name: String) = name.length <= PLATFORM_CLASS_MAX && platformClassName.matches(name)

    const val PLATFORM_CLASS_MAX = 100

    /**
     * [properties] of event [name] as they may go: unknown properties left
     * out; null when the event isn't listed, a required property is
     * missing, or a value isn't allowed. [common] is checked the same way.
     */
    fun check(name: String, properties: Map<String, Any?>): Map<String, Any?>? {
        val fields = events[name] ?: return null
        return checked(fields, properties)
    }

    fun checkCommon(properties: Map<String, Any?>): Map<String, Any?>? = checked(common, properties)

    /** Whether [value] is a version string the catalog takes. */
    fun isVersion(value: String): Boolean = allows(Rule.Version, value)

    /** A version as it may go: numbers only, anything from the first `-` or `+` cut; null when that still isn't one. */
    fun version(value: String?): String? = value?.substringBefore('-')?.substringBefore('+')?.takeIf(::isVersion)

    private fun checked(fields: Map<String, Field>, properties: Map<String, Any?>): Map<String, Any?>? {
        val out = LinkedHashMap<String, Any?>()
        for ((key, field) in fields) {
            if (key !in properties) {
                if (field.optional) continue
                if (field.nullable) {
                    out[key] = null
                    continue
                }
                return null
            }
            val value = properties[key]
            if (value == null) {
                if (!field.nullable) return null
                out[key] = null
                continue
            }
            if (!allows(field.rule, value)) return null
            out[key] = value
        }
        return out
    }

    private fun allows(rule: Rule, value: Any): Boolean = when (rule) {
        is Rule.OneOf -> value is String && value in rule.values
        Rule.Count -> value.asWhole()?.let { it in 0..1_000_000 } == true
        Rule.Bool -> value is Boolean
        Rule.Version -> value is String && value.length <= 32 && version.matches(value)
        Rule.OsVersion -> value is String && osVersion.matches(value)
        Rule.ClassName -> value is String && isClassName(value)
        Rule.FrameList -> value is String && isFrameList(value)
        Rule.Signal -> value.asWhole()?.let { it in 1..64 } == true
        Rule.PlatformClass -> value is String && isPlatformClass(value)
        Rule.Hash -> value is String && hash.matches(value)
        Rule.HappyIdentity -> value is String && happyIdentity.matches(value)
    }

    private fun Any.asWhole(): Long? = when (this) {
        is Int -> toLong()
        is Long -> this
        else -> null
    }
}
