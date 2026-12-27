package com.slopus.happy.analytics

import com.slopus.happy.analytics.AnalyticsSchema.Field
import com.slopus.happy.analytics.AnalyticsSchema.Rule
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The contract shared with Happy Desktop and happy-ios
 * (`docs/analytics-catalog.json`): every event listed for Android, with
 * exactly its properties and their values, and nothing more, in both the
 * send boundary's [AnalyticsSchema] and the typed [AnalyticsEvent]s.
 */
class AnalyticsCatalogTest {
    @Test fun onboardingArrivalsMatchTheSharedMobileContract() {
        val event = catalog.getValue("events").jsonObject.getValue("onboarding_step_viewed").jsonObject
        val properties = fields(event.getValue("properties").jsonObject)
        assertEquals(properties, AnalyticsSchema.events.getValue("onboarding_step_viewed"))
        assertEquals(Field(Rule.OneOf(WelcomeVariant.entries.map { it.wire }.toSet()), optional = true), properties.getValue("welcome_variant"))
    }

    @Test fun onlyAnAssignedWelcomeHasAVariant() {
        assertEquals(setOf("classic", "qr_first", "auth_first", "auth_menu", "auth_required"), WelcomeVariant.entries.map { it.wire }.toSet())
        for (surface in listOf(OnboardingSurface.FirstLaunch, OnboardingSurface.AddAccount)) {
            val setup = AnalyticsEvent.OnboardingStepViewed(OnboardingStep.Welcome, surface)
            assertTrue("welcome_variant" !in setup.properties)
            for (variant in WelcomeVariant.entries) {
                val entry = if (variant.wire.startsWith("auth_")) OnboardingStep.SignIn else OnboardingStep.Welcome
                val root = setup.copy(step = entry, welcomeVariant = variant)
                assertEquals(variant.wire, root.properties["welcome_variant"])
                for (step in OnboardingStep.entries - entry) {
                    assertTrue("welcome_variant" !in root.copy(step = step).properties)
                }
            }
        }
    }

    @Test fun serverAvatarTagsOnlyInterviewExposureAndCompletion() {
        for (avatar in InterviewAvatar.entries) {
            val exposure = AnalyticsEvent.OnboardingStepViewed(OnboardingStep.Interview, OnboardingSurface.FirstLaunch, avatar = avatar)
            assertEquals("interview", exposure.properties["step"])
            assertEquals(avatar.wire, exposure.properties["interview_avatar"])
            assertEquals(avatar.wire, AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.Home, null, avatar).properties["interview_avatar"])
        }
        assertTrue("interview_avatar" !in AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.Home, null).properties)
    }

    private val catalog = Json.parseToJsonElement(File("../../../docs/analytics-catalog.json").readText()).jsonObject
    private val shared = catalog.getValue("shared_enums").jsonObject

    private fun JsonObject.forAndroid(): Boolean =
        (this["clients"] as? JsonArray)?.let { clients -> clients.any { it.jsonPrimitive.content == "android" } } ?: true

    private fun values(spec: kotlinx.serialization.json.JsonElement): Set<String> = when (spec) {
        is JsonArray -> spec.map { it.jsonPrimitive.content }.toSet()
        else -> shared.getValue(spec.jsonPrimitive.content).jsonArray.map { it.jsonPrimitive.content }.toSet()
    }

    /** A property of the JSON as the schema states it. */
    private fun field(spec: JsonObject): Field {
        val rule = when {
            "enum" in spec -> Rule.OneOf(values(spec.getValue("enum")))
            else -> when (val type = spec.getValue("type").jsonPrimitive.content) {
                "count" -> Rule.Count
                "bool" -> Rule.Bool
                "version" -> Rule.Version
                "os_version" -> Rule.OsVersion
                "class_name" -> Rule.ClassName
                "frame_list" -> Rule.FrameList
                "signal" -> Rule.Signal
                "platform_class" -> Rule.PlatformClass
                "hash" -> Rule.Hash
                "happy_identity" -> Rule.HappyIdentity
                else -> error("unknown type $type")
            }
        }
        fun flag(name: String) = (spec[name] as? JsonPrimitive)?.booleanOrNull == true
        return Field(rule, nullable = flag("nullable"), optional = flag("optional"))
    }

    private fun fields(properties: JsonObject): Map<String, Field> =
        properties.filterValues { it.jsonObject.forAndroid() }.mapValues { (_, spec) -> field(spec.jsonObject) }

    @Test
    fun theCommonPropertiesAreTheCatalogs() {
        assertEquals(fields(catalog.getValue("common").jsonObject), AnalyticsSchema.common)
    }

    @Test
    fun everyAndroidEventAndOnlyThoseHaveTheCatalogsProperties() {
        assertEquals(16, catalog.getValue("version").jsonPrimitive.content.toInt())
        val events = catalog.getValue("events").jsonObject.filterValues { it.jsonObject.forAndroid() }
        assertEquals(events.keys, AnalyticsSchema.events.keys)
        for ((name, event) in events) {
            assertEquals(name, fields(event.jsonObject.getValue("properties").jsonObject), AnalyticsSchema.events.getValue(name))
        }
    }

    @Test
    fun theHashIsTheCatalogsOnEveryTestVector() {
        val vectors = catalog.getValue("identity").jsonObject.getValue("hash").jsonObject.getValue("test_vectors").jsonArray
        assertEquals(true, vectors.size >= 8)
        for (vector in vectors.map { it.jsonObject }) {
            val input = vector.getValue("input").jsonPrimitive.content
            assertEquals(input, vector.getValue("output").jsonPrimitive.content, AnalyticsIdentity.hash(input))
        }
    }

    /** Each account kind's identity as the catalog's `identity` section makes it, from the test vectors' ids. */
    @Test
    fun eachAccountKindsIdentityIsTheCatalogs() {
        val install = "6f9d2c1e-3b4a-4c5d-8e7f-0a1b2c3d4e5f"
        fun props(account: AnalyticsAccount) = AnalyticsIdentity.properties(account, install).also {
            assertEquals(account.toString(), it, AnalyticsSchema.checkCommon(it + device)?.filterKeys(it::containsKey))
        }
        val server = "k3x9q2m7p0a4b8c1d5e6f7g2"
        val user = "m4p8q2r6s0t3v7w1x5y9z2a4"
        val agent = "h7j3k9m2n5p8q1r4s6t0v3w5"
        assertEquals(
            mapOf("happy_identity" to "d57d4ddd717264c9f15936f7363c2967", "account_kind" to "happy_cloud", "connection_hash" to "b80a0513e78e12adeb67c08224c895fd", "member_role" to "member"),
            props(AnalyticsAccount.HappyCloud(server, user, MemberRole.Member)),
        )
        // No profile yet (no user id), roles not read: the install, the server's connection all the same.
        assertEquals(
            mapOf("happy_identity" to install, "account_kind" to "happy_cloud", "connection_hash" to "b80a0513e78e12adeb67c08224c895fd", "member_role" to null),
            props(AnalyticsAccount.HappyCloud(server, null, null)),
        )
        assertEquals(install, props(AnalyticsAccount.HappyCloud(null, user, MemberRole.Owner))["happy_identity"])
        assertEquals(null, props(AnalyticsAccount.HappyCloud(null, user, MemberRole.Owner))["connection_hash"])
        // An id not in its form is unknown, never hashed.
        assertEquals(install, props(AnalyticsAccount.HappyCloud("Acme.happy.cloud", user, null))["happy_identity"])
        assertEquals(
            mapOf("happy_identity" to "5557bc1b55d86ecf107cc178cc656c3d", "account_kind" to "my_computer", "connection_hash" to "ae1a514e954a010911c973b46fc98173", "member_role" to null),
            props(AnalyticsAccount.MyComputer(agent)),
        )
        // An older Happy Agent has no instance id.
        assertEquals(mapOf("happy_identity" to install, "account_kind" to "my_computer", "connection_hash" to null, "member_role" to null), props(AnalyticsAccount.MyComputer(null)))
        assertEquals(mapOf("happy_identity" to "0123456789abcdef", "account_kind" to "happy_relay", "connection_hash" to null, "member_role" to null), props(AnalyticsAccount.HappyRelay("0123456789abcdef")))
        assertEquals(install, props(AnalyticsAccount.HappyRelay("0123456789ABCDEF"))["happy_identity"])
        assertEquals(mapOf("happy_identity" to install, "account_kind" to "team_server", "connection_hash" to null, "member_role" to null), props(AnalyticsAccount.TeamServer))
        assertEquals(mapOf("happy_identity" to install, "account_kind" to "none", "connection_hash" to null, "member_role" to null), props(AnalyticsAccount.None))
        assertEquals(values(JsonPrimitive("account_kind")), AccountKind.entries.map { it.wire }.toSet())
    }

    /** `identity.attribution_fixture`: each case's ids, as this client holds them, make the catalog's four values. */
    @Test
    fun theAttributionFixtureIsTheCatalogs() {
        val cases = catalog.getValue("identity").jsonObject.getValue("attribution_fixture").jsonObject.getValue("cases").jsonArray
        assertTrue(cases.size >= 12)
        for (case in cases) {
            val input = case.jsonObject.getValue("input").jsonObject
            fun id(key: String) = input[key]?.jsonPrimitive?.contentOrNull
            val owner = input["is_owner"]?.jsonPrimitive?.booleanOrNull
            val account = when (val kind = id("account_kind")) {
                "happy_cloud" -> AnalyticsAccount.HappyCloud(id("server_id"), id("user_id"), owner?.let { if (it) MemberRole.Owner else MemberRole.Member })
                "happy_relay" -> AnalyticsAccount.HappyRelay(id("anon_id"))
                "my_computer" -> AnalyticsAccount.MyComputer(id("agent_id"))
                "team_server" -> AnalyticsAccount.TeamServer
                "none" -> AnalyticsAccount.None
                else -> error("account_kind $kind")
            }
            val expected = case.jsonObject.getValue("output").jsonObject.mapValues { it.value.jsonPrimitive.contentOrNull }
            assertEquals(case.jsonObject.getValue("name").jsonPrimitive.content, expected, AnalyticsIdentity.properties(account, id("install_id")!!))
        }
    }

    private val device = mapOf("client" to "android", "app_version" to "1.8.0", "os" to "android", "os_version" to "15", "device_class" to "phone", "flavor" to "standard")

    @Test
    fun theModelFamilyRuleIsTheCatalogs() {
        val rules = catalog.getValue("model_family_rule").jsonObject.getValue("rules").jsonArray.map { rule ->
            rule.jsonArray[0].jsonPrimitive.content to rule.jsonArray[1].jsonPrimitive.content
        }
        assertEquals(rules, ModelFamily.rules.map { (prefix, family) -> prefix to family.wire })
        assertEquals(values(JsonPrimitive("model_family")), ModelFamily.entries.map { it.wire }.toSet())
        assertEquals(ModelFamily.ClaudeOpus, ModelFamily.of("claude:anthropic/claude-opus-5"))
        assertEquals(ModelFamily.ClaudeOpus, ModelFamily.of("anthropic/opus-5"))
        assertEquals(ModelFamily.Gpt, ModelFamily.of("openai/gpt-5.6-sol"))
        assertEquals(ModelFamily.Kimi, ModelFamily.of("openrouter:moonshotai/kimi-k3"))
        assertEquals(ModelFamily.Other, ModelFamily.of("my-team/fine-tune"))
        assertEquals(ModelFamily.Other, ModelFamily.of("opus"))
        assertEquals(ModelFamily.Other, ModelFamily.of(""))
    }

    @Test
    fun aModelIdNeverLeavesAsItIs() {
        val sent = AnalyticsEvent.MessageSent(MessageSource.Chat, null, null, "claude:anthropic/claude-opus-5-20261101", null, null, taskDepth = null, hasAttachment = false, isSteering = false)
        assertEquals("claude_opus", AnalyticsSchema.check(sent.name, sent.properties)?.get("model_family"))
        assertEquals(false, sent.properties.values.any { it.toString().contains("anthropic") })
    }

    /** One of every typed event, every enum value used once somewhere, each passing the schema with every property it names. */
    @Test
    fun everyTypedEventPassesTheSchemaWhole() {
        val samples: List<AnalyticsEvent> = buildList {
            FailureKind.entries.forEach { add(AnalyticsEvent.ChatFailureShown(it, ProviderKind.Claude, isPool = false, ChatTarget.Bot, SessionClient.HappyAgent)) }
            ProviderKind.entries.forEach { add(AnalyticsEvent.ChatFailureShown(FailureKind.Network, it, isPool = true, ChatTarget.Session, SessionClient.Cli)) }
            ChatTarget.entries.forEach { add(AnalyticsEvent.ChatFailureShown(FailureKind.Untyped, null, isPool = false, it, SessionClient.HappyAgent)) }
            ProviderErrorCode.entries.forEach { add(AnalyticsEvent.ChatFailureShown(FailureKind.of("provider_error"), ProviderKind.Codex, isPool = false, ChatTarget.Bot, SessionClient.HappyAgent, it)) }
            FailureAction.entries.forEach { add(AnalyticsEvent.ChatFailureActionClicked(FailureKind.UsageLimit, it)) }
            LinkTransport.entries.forEach { transport ->
                ConnectionCode.entries.forEach { code ->
                    add(AnalyticsEvent.AgentConnectionLost(transport, code, ConnectionOutcome.Recovered, DurationBucket.From10sTo30s))
                }
            }
            ConnectionOutcome.entries.forEach { add(AnalyticsEvent.AgentConnectionLost(LinkTransport.Direct, ConnectionCode.Unknown, it, DurationBucket.Over1h)) }
            DurationBucket.entries.forEach {
                add(AnalyticsEvent.VoiceSessionStopped(it))
                add(AnalyticsEvent.VoiceSessionError(VoiceError.Dropped, it))
            }
            VoiceError.entries.forEach { add(AnalyticsEvent.VoiceSessionError(it, null)) }
            ErrorArea.entries.forEach { area -> ErrorCode.entries.forEach { add(AnalyticsEvent.ErrorShown(area, it)) } }
            CrashProcess.entries.forEach { process -> CrashReason.entries.forEach { add(AnalyticsEvent.AppCrashed(process, it, "1.8.0")) } }
            add(AnalyticsEvent.AppCrashed(CrashProcess.App, CrashReason.Crash, null))
            add(AnalyticsEvent.AppCrashed(CrashProcess.App, CrashReason.Crash, "2026.11.1", CrashSignature("java.lang.IllegalArgumentException", "android.content.ActivityNotFoundException", "g80.a:29 yk6.invoke:1214")))
            add(AnalyticsEvent.AppCrashed(CrashProcess.App, CrashReason.Crash, "2026.11.1", CrashSignature("o3.f", null, null)))
            add(AnalyticsEvent.AppCrashed(CrashProcess.App, CrashReason.NativeCrash, "2026.11.1", signal = 11))
            RnImportError.entries.forEach { add(AnalyticsEvent.RnImportFailed(it)) }
            add(AnalyticsEvent.RnImportFailed(RnImportError.Keystore, "android.security.KeyStoreException", "java.lang.IllegalStateException"))
            PairingMethod.entries.forEach { method ->
                PairingStart.entries.forEach { start ->
                    add(AnalyticsEvent.MobilePairingCompleted(method, start))
                    add(AnalyticsEvent.MobilePairingCancelled(method, start))
                }
            }
            PairingError.entries.forEach { add(AnalyticsEvent.MobilePairingFailed(PairingMethod.Direct, PairingStart.Scan, it)) }
            SignInMethod.entries.forEach { method -> SignInError.entries.forEach { add(AnalyticsEvent.SignInFailed(method, it)) } }
            SignInProvider.entries.forEach { add(AnalyticsEvent.SignInFailed(SignInMethod.HappyCloud, SignInError.Denied, it)) }
            add(AnalyticsEvent.TeamServerSignedIn)
            PurchaseProduct.entries.forEach { product ->
                PaywallStep.entries.forEach { add(AnalyticsEvent.Paywall(it, product)) }
                PurchaseError.entries.forEach { add(AnalyticsEvent.PaywallError(product, it)) }
            }
            add(AnalyticsEvent.AppOpened(isColdStart = true))
            Notifications.entries.forEach { add(AnalyticsEvent.AppOpened(true, AnalyticsEvent.AppOpened.Configuration(notifications = it))) }
            MessageSource.entries.forEach { add(AnalyticsEvent.MessageSent(it, null, null, null, null, null, taskDepth = null, hasAttachment = false, isSteering = false)) }
            ModelFamily.rules.forEach { (prefix, _) -> add(AnalyticsEvent.ConversationCreated("$prefix-9", null, null)) }
            add(AnalyticsEvent.ConversationCreated("my-team/fine-tune", null, null))
            Effort.entries.forEach {
                add(AnalyticsEvent.MessageSent(MessageSource.Chat, ChatTarget.ChiefOfStaff, SessionClient.HappyAgent, "anthropic/opus-5", ProviderKind.Anthropic, it, BotSystemKey.ChiefOfStaff, taskDepth = 0, hasAttachment = true, isSteering = true))
                add(AnalyticsEvent.ConversationCreated("claude:anthropic/opus-5", ProviderKind.Claude, it))
            }
            add(AnalyticsEvent.ConversationCreated(null, null, null))
            add(AnalyticsEvent.BotCreated(null))
            TaskSource.entries.forEach { add(AnalyticsEvent.TaskCreated(it, null)) }
            CreateError.entries.forEach {
                add(AnalyticsEvent.BotCreated(it))
                add(AnalyticsEvent.TaskCreated(TaskSource.Home, it))
                add(AnalyticsEvent.CloudServerCreated(it, DurationBucket.Under10s))
            }
            BotSystemKey.entries.forEach { add(AnalyticsEvent.MessageSent(MessageSource.Chat, ChatTarget.ChiefOfStaff, SessionClient.HappyAgent, null, null, null, it, taskDepth = 0, hasAttachment = false, isSteering = false)) }
            ChatTarget.entries.forEach { add(AnalyticsEvent.MessageSent(MessageSource.Chat, it, SessionClient.HappyAgent, null, null, null, taskDepth = null, hasAttachment = false, isSteering = false)) }
            add(AnalyticsEvent.TeamServerSignedIn)
            OnboardingWay.entries.forEach { way -> StartSurface.entries.forEach { add(AnalyticsEvent.OnboardingWayChosen(way, it)) } }
            SignedInWith.entries.forEach { method ->
                OnboardingSurface.entries.forEach { add(AnalyticsEvent.SignInCompleted(method, isNewAccount = true, it)) }
                add(AnalyticsEvent.SignInCompleted(method, isNewAccount = false, OnboardingSurface.FirstLaunch))
            }
            SignInProvider.entries.forEach { add(AnalyticsEvent.SignInCompleted(SignedInWith.HappyCloud, isNewAccount = null, OnboardingSurface.SignInAgain, it)) }
            OnboardingStep.entries.forEach { step -> OnboardingSurface.entries.forEach { add(AnalyticsEvent.OnboardingStepViewed(step, it)) } }
            WelcomeVariant.entries.forEach { add(AnalyticsEvent.OnboardingStepViewed(it.entryStep, OnboardingSurface.FirstLaunch, welcomeVariant = it)) }
            // v14: the signup chat.
            OnboardingSurface.entries.forEach { surface ->
                ChatPrompt.entries.forEach { prompt ->
                    val asked = AnalyticsEvent.ChatAsked(prompt, 1, ChatTopic.Work, ChatStep.Inference, ChatFocus.Claude, optionCount = 3, isMultiple = true, hasText = false)
                    add(AnalyticsEvent.ChatPromptShown(asked, DurationBucket.Under10s, surface, InterviewAvatar.Happy))
                    if (prompt != ChatPrompt.Complete) ChatHow.entries.forEach {
                        add(AnalyticsEvent.ChatPromptAnswered(asked, it, DurationBucket.Under10s, surface, InterviewAvatar.Founder, ChatAnswer.JustMe, optionIndex = 1, pickedCount = 2, ChatTheme.Dark))
                    }
                    ChatFailedAction.entries.forEach { add(AnalyticsEvent.ChatFailed(it, ErrorCode.Offline, surface, InterviewAvatar.Happy, prompt, ChatStep.Payment)) }
                }
                add(AnalyticsEvent.ChatCompleted(DurationBucket.From2mTo5m, 9, surface, InterviewAvatar.Founder))
            }
            ChatTopic.entries.forEach { add(AnalyticsEvent.ChatPromptShown(AnalyticsEvent.ChatAsked(ChatPrompt.Text, 2, it), null, OnboardingSurface.FirstLaunch)) }
            ChatFocus.entries.forEach { add(AnalyticsEvent.ChatPromptShown(AnalyticsEvent.ChatAsked(ChatPrompt.Step, 2, step = ChatStep.Plugins, focus = it), null, OnboardingSurface.FirstLaunch)) }
            ChatAnswer.entries.forEach { add(AnalyticsEvent.ChatPromptAnswered(AnalyticsEvent.ChatAsked(ChatPrompt.Options, 3), ChatHow.Option, DurationBucket.Under10s, OnboardingSurface.FirstLaunch, answer = it)) }
            ChatTheme.entries.forEach { add(AnalyticsEvent.ChatPromptAnswered(AnalyticsEvent.ChatAsked(ChatPrompt.Theme, 4), ChatHow.Theme, DurationBucket.Under10s, OnboardingSurface.FirstLaunch, theme = it)) }
            ChatStep.entries.forEach { add(AnalyticsEvent.ControlUsed(Place.step(OnboardingStep.Interview), Control.ChatStepStart, surface = OnboardingSurface.FirstLaunch, step = it)) }
            add(AnalyticsEvent.SignInStarted(SignInFlow.HappyCloud, OnboardingSurface.FirstLaunch, SignInProvider.Email))
            add(AnalyticsEvent.SignInCancelled(SignInFlow.TeamServer, OnboardingSurface.SignInAgain))
            add(AnalyticsEvent.PermissionResult(PermissionKind.Camera, granted = false, PermissionSurface.QrScan))
            add(AnalyticsEvent.CloudServerJoinFailed(JoinFailedVia.InviteLink, JoinError.UsedUp))
            DurationBucket.entries.forEach { duration ->
                add(AnalyticsEvent.CloudServerCreated(null, duration))
                add(AnalyticsEvent.CloudRecoveryCompleted(duration))
                AnalyticsEvent.CloudDeliveryChanged.Outcome.entries.forEach { add(AnalyticsEvent.CloudDeliveryChanged(it, duration)) }
            }
            AnalyticsEvent.CloudSyncFailed.Surface.entries.forEach { add(AnalyticsEvent.CloudSyncFailed(it)) }
            CloudJoinVia.entries.forEach { add(AnalyticsEvent.CloudServerJoined(it)) }
            add(AnalyticsEvent.RatingLinkShown)
            add(AnalyticsEvent.RatingLinkClicked)
            add(AnalyticsEvent.CloudWaitlistNoticeShown)
            add(AnalyticsEvent.CloudWaitlistNoticeOpened)
            add(AnalyticsEvent.CloudWaitlistNoticeDismissed)
            OnboardingGateId.entries.forEach { gate ->
                OnboardingPart.entries.forEach { part ->
                    add(AnalyticsEvent.OnboardingGateViewed(gate, part, required = true))
                    add(AnalyticsEvent.OnboardingGateViewed(gate, part, required = false))
                    add(AnalyticsEvent.OnboardingGateCompleted(gate, part, skipped = false, DurationBucket.From30sTo2m, ProviderKind.Claude))
                    add(AnalyticsEvent.OnboardingGateCompleted(gate, part, skipped = true, DurationBucket.Under10s))
                }
                GateBlock.entries.forEach { add(AnalyticsEvent.OnboardingGateBlocked(gate, it)) }
            }
            ProviderKind.entries.forEach { add(AnalyticsEvent.OnboardingGateCompleted(OnboardingGateId.Inference, OnboardingPart.Organization, skipped = false, DurationBucket.Over1h, it)) }
            OnboardingPart.entries.forEach { part ->
                LandsOn.entries.forEach { add(AnalyticsEvent.OnboardingCompleted(part, it, DurationBucket.From2mTo5m)) }
                add(AnalyticsEvent.OnboardingCompleted(part, LandsOn.Home, null))
            }
            InviteMethod.entries.forEach { method ->
                InviteRole.entries.forEach { role -> InviteSurface.entries.forEach { add(AnalyticsEvent.InviteCreated(method, role, it)) } }
            }
            Screen.entries.forEach { add(AnalyticsEvent.ScreenViewed(it)) }
            ConversationKind.entries.forEach { add(AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = it)) }
            ArtifactType.entries.forEach { add(AnalyticsEvent.ScreenViewed(Screen.Artifact, artifactType = it)) }
            AccountKind.entries.forEach { from -> AccountKind.entries.forEach { add(AnalyticsEvent.AccountSwitched(from, it)) } }
            // v11: every place as where a person was, every tracked one as where a control, a change or a leaving was.
            val places = Screen.entries.map { Place.of(it) } + OnboardingStep.entries.map { Place.step(it) } +
                OnboardingGateId.entries.map { Place.gate(it) } + listOf(Place.Other, Place.None)
            places.forEach { previous ->
                add(AnalyticsEvent.ScreenViewed(Screen.Settings, previous = previous))
                add(AnalyticsEvent.OnboardingStepViewed(OnboardingStep.Welcome, OnboardingSurface.FirstLaunch, previous))
                add(AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Profile, OnboardingPart.Person, required = true, previous = previous))
                add(AnalyticsEvent.ControlUsed(Place.of(Screen.Settings), Control.Open, target = previous))
            }
            val tracked = places.filter { it.tracked }
            tracked.forEach { place ->
                add(AnalyticsEvent.ControlUsed(place, Control.Back))
                add(AnalyticsEvent.ConfigStarted(ConfigAction.ProfileSave, ConfigSurface.Settings, place))
            }
            Control.entries.forEach { add(AnalyticsEvent.ControlUsed(Place.step(OnboardingStep.SignIn), it, isOn = true, surface = OnboardingSurface.AddAccount)) }
            ProviderKind.entries.forEach { add(AnalyticsEvent.ControlUsed(Place.gate(OnboardingGateId.Inference), Control.GateInferenceConnect, providerKind = it, gate = OnboardingGateId.Inference)) }
            add(AnalyticsEvent.ControlUsed(Place.of(Screen.SettingsPrivacy), Control.SettingAnalytics, isOn = false))
            ConfigSurface.entries.forEach { surface ->
                ConfigAction.entries.forEach { action ->
                    add(AnalyticsEvent.ConfigStarted(action, surface, Place.of(Screen.ModelProviders), ProviderKind.Claude, OnboardingGateId.Inference))
                    AnalyticsEvent.ConfigEnded.Result.entries.forEach { add(AnalyticsEvent.ConfigEnded(action, surface, Place.of(Screen.ProviderAdd), it, null, DurationBucket.Under10s)) }
                }
            }
            ConfigError.entries.forEach { add(AnalyticsEvent.ConfigEnded(ConfigAction.SecretAdd, ConfigSurface.Onboarding, Place.gate(OnboardingGateId.Plugins), AnalyticsEvent.ConfigEnded.Result.Failed, it, DurationBucket.Over1h, gate = OnboardingGateId.Plugins)) }
            LeftHow.entries.forEach { how ->
                OnboardingStep.entries.forEach { add(AnalyticsEvent.OnboardingLeft(Place.step(it), how, DurationBucket.Under10s, OnboardingSurface.SignInAgain)) }
                OnboardingGateId.entries.forEach { add(AnalyticsEvent.OnboardingLeft(Place.gate(it), how, DurationBucket.From5mTo15m, part = OnboardingPart.Organization, walkEnded = true)) }
            }
        }
        for (event in samples) {
            val checked = AnalyticsSchema.check(event.name, event.properties)
            assertEquals(event.toString(), event.properties, checked?.filterKeys { it in event.properties })
        }
        // Every event the schema knows has a typed event.
        assertEquals(AnalyticsSchema.events.keys, samples.map { it.name }.toSet())
        // The catalog's steps Android doesn't send are named apart from the ones it does.
        assertEquals(emptySet<String>(), OnboardingStep.entries.map { it.wire }.toSet() intersect AnalyticsSchema.stepsNotSent)
    }
}

