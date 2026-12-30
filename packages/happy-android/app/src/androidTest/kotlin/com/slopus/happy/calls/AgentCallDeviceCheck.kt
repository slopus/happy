package com.slopus.happy.calls

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.os.Build
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import com.slopus.happy.ui.connection.AgentVoiceSummary
import com.slopus.happy.ui.connection.AgentVoiceScreen
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.HappyApplication
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.ui.calls.AgentCallFrame
import com.slopus.happy.ui.calls.rememberCloudAgentCall
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.messaging.ChannelCall
import com.slopus.happy.ui.messaging.ChannelCallActions
import com.slopus.happy.ui.messaging.ChannelCallPanel
import com.slopus.happy.ui.messaging.ChannelCallTags
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * A disposable emulator. Only HTTP replies and the far end of the media relay are fixtures.
 * Home, the permission, call store, service, microphone, AAC codec, encrypted frames and playout
 * are the app's. Set screenOffSeconds to run a longer screen-off check.
 */
@RunWith(AndroidJUnit4::class)
class AgentCallDeviceCheck {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as HappyApplication
    private val device = UiDevice.getInstance(instrumentation)
    private val dir = File(app.getExternalFilesDir(null), "agent-call").apply { mkdirs() }
    private val timing = CallDeviceTimings()
    private val api = CopyOnWriteArrayList<String>()
    private val heartbeats = CopyOnWriteArrayList<Long>()
    private val notifications get() = app.getSystemService(NotificationManager::class.java).activeNotifications
    private fun notification() = notifications.firstOrNull { it.id == CallNotifications.ONGOING_ID }?.notification
    private fun capture(name: String) {
        SystemClock.sleep(500)
        device.takeScreenshot(File(dir, "$name.png"))
    }
    private fun until(label: String, test: () -> Boolean) {
        val until = SystemClock.elapsedRealtime() + 15_000
        while (SystemClock.elapsedRealtime() < until && !test()) SystemClock.sleep(100)
        assertTrue("$label. Requests $api", test())
    }

    private val http = object : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            check(headers["X-Happy-Client-Id"] == "phone")
            timing.mark("firstHttpRequest")
            api += "$method $path"
            if (path.endsWith("/heartbeat")) {
                timing.mark("firstHeartbeat")
                heartbeats += SystemClock.elapsedRealtime()
                return TransportResponse(204)
            }
            if (path == "/v0/calls/agent") check(body!!.decodeToString().contains("\"sidebarSpaceId\":\"design\""))
            if (path == "/v0/calls/agent") {
                // Resume on the store dispatcher, as a real network reply would.
                kotlinx.coroutines.delay(1)
                val terms = checkNotNull(body).decodeToString()
                check("\"pluginId\":\"elevenlabs_voice\"" in terms && "\"pricePerMinuteMicros\":120000" in terms)
            }
            val status = if (path.endsWith("/leave")) "ended" else "active"
            val now = System.currentTimeMillis()
            val messaging = api.first() == "POST /v0/messaging/channels/team/call"
            val destination = if (messaging) """"channelId":"team","recording":true""" else
                """"kind":"agent","channelId":null,"agentId":"happy","agentTitle":"Happy","recording":false"""
            val participant = if (messaging) """"userId":"grace"""" else
                """"role":"agent","agentId":"happy","agentTitle":"Happy","userId":null"""
            val answer = """{
                "call":{"id":"c",$destination,
                "status":"$status","startedBy":"me","startedAt":$now,"answeredAt":$now,
                "participants":[{"participantId":"q",$participant,"broadcast":"calls/c/q","connected":true},
                {"participantId":"p","role":"user","userId":"me","broadcast":"calls/c/p","connected":true}]},
                "session":{"relay":{"url":"https://media.invalid/","protocols":["moq-transport-18"],"expiresAt":${now + 3600000}},
                "namespace":"calls/c","publish":"calls/c/p","participantId":"p","codecs":{"preferred":"mp4a.40.2","fallback":"opus"},
                "media":{"scheme":"happy-calls-frame-v1","key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}}
            }"""
            return TransportResponse(200, body = answer.toByteArray())
        }
        override suspend fun close() = Unit
    }

    /** No call connection or billing API is present in this settings fixture. */
    @Test fun voiceSettingsShowMemberStatusAndAnExplicitLegacyChoice() {
        val plugin = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)
        val enabled = mutableStateOf(true)
        val preferences = VoicePreferences(app.getSharedPreferences("voice-settings-fixture", 0))
        preferences.set("member", false)
        rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
        rule.setContent {
            HappyTheme {
                val selected by preferences.legacy.collectAsStateWithLifecycle()
                val voice = AgentVoiceConfig(listOf(plugin.copy(enabled = enabled.value)), plugin.takeIf { enabled.value })
                AgentVoiceScreen(AgentVoiceSummary(1_200_000L), voice = voice, legacy = "member" in selected,
                    onLegacy = { preferences.set("member", it) }, onPlugin = {}, onBack = {})
            }
        }
        val toggle = rule.onNodeWithTag("voice-legacy-switch", useUnmergedTree = true)
        toggle.assertIsOff()
        capture("settings-enabled")
        toggle.performClick()
        until("explicit legacy setting persisted") { "member" in preferences.legacy.value }
        toggle.assertIsOn()
        rule.onNodeWithText(app.getString(R.string.calls_voice_legacy_route), useUnmergedTree = true).assertExists()
        capture("settings-legacy")
        toggle.performClick()
        until("plugin default restored") { "member" !in preferences.legacy.value }
        toggle.assertIsOff()
        rule.runOnIdle { enabled.value = false }
        rule.onNodeWithText(app.getString(R.string.calls_voice_unavailable), useUnmergedTree = true).assertExists()
        capture("settings-disabled")
        assertTrue(api.isEmpty())
    }

    @Test fun disabledCloudHomeHasNoVoiceActionWithoutDeliberateLegacyChoice() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val client = AgentClient.lazy(cloud = true) { error("No request is expected") }
        val store = CallsStore(ClusterCalls(client), MutableSharedFlow<AgentEvent>(), scope, me = { "me" }, mediaOpen = { _, _, _ -> error("No media") })
        val plugin = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)
        val disabled = AgentVoiceConfig(listOf(plugin.copy(enabled = false)))
        val optedIn = mutableStateOf(false)
        var legacyTaps = 0
        try {
            val accounts = AccountMenu(listOf(AccountMenuEntry("team", "Studio", agent = true, active = true)))
            val feed = AgentFeed(loaded = true, rows = listOf(
                AgentFeedRow.Section(AgentFeedSection.Tasks),
                AgentFeedRow.Conversation("at1", "Plan the team trip", ConversationKind.Task, 0, seed = "t1", activityAt = System.currentTimeMillis() - 60_000),
                AgentFeedRow.Conversation("at2", "Write release notes", ConversationKind.Task, 0, seed = "t2", activityAt = System.currentTimeMillis() - 600_000),
            ))
            store.availableUpdate(true, AgentVoiceConfig(listOf(plugin), plugin))
            rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
            rule.setContent {
                HappyTheme {
                    val voice = rememberCloudAgentCall(store, CallAgent(null, null), optedIn.value, { legacyTaps++ },
                        busy = { false }, current = { true }, space = { null })
                    AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts,
                        AgentHomeActions({}, {}, {}, {}, {}, {}, projectsAvailable = false, onVoice = voice))
                }
            }
            val button = rule.onNodeWithTag(AgentHomeTags.VOICE, useUnmergedTree = true)
            button.assertExists()
            rule.runOnIdle { store.availableUpdate(true, disabled) }
            button.assertDoesNotExist()
            capture("home-disabled")
            assertEquals(0, legacyTaps)
            rule.runOnIdle { optedIn.value = true }
            button.performClick()
            assertEquals(1, legacyTaps)
            rule.runOnIdle { optedIn.value = false }
            button.assertDoesNotExist()
        } finally {
            store.close()
            scope.cancel()
        }
    }

    @Test fun stalePriceRefreshesOnceThenOnlyANewTapCanPostTheNewRate() {
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, Manifest.permission.RECORD_AUDIO)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val quote = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)
        val updated = quote.copy(pricePerMinuteMicros = 130000)
        val terms = CopyOnWriteArrayList<String>()
        val transport = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                api += "$method $path"
                check(method == "POST" && path == "/v0/calls/agent")
                terms += checkNotNull(body).decodeToString()
                val (status, code) = when (terms.size) {
                    1 -> 409 to "voice_price_changed"
                    2 -> 402 to "voice_payment_required"
                    else -> 403 to "voice_disabled"
                }
                return TransportResponse(status, body = """{"code":"$code","error":"Unavailable"}""".toByteArray())
            }
            override suspend fun close() = Unit
        }
        val client = AgentClient.lazy(cloud = true) { AgentClient.Link(transport, "fixture", clientId = "phone") }
        val store = CallsStore(ClusterCalls(client), MutableSharedFlow<AgentEvent>(), scope, me = { "me" },
            mediaOpen = { _, _, _ -> error("Cannot start charged media") }, refreshVoiceOffer = {
                api += "GET /v0/config (fixture)"
                updated
            })
        try {
            store.availableUpdate(true, AgentVoiceConfig(listOf(quote), quote))
            val accounts = AccountMenu(listOf(AccountMenuEntry("team", "Studio", agent = true, active = true)))
            rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
            rule.setContent {
                HappyTheme {
                    AgentCallFrame(store) {
                        val voice = rememberCloudAgentCall(store, CallAgent(null, null), false, null,
                            busy = { false }, current = { true }, space = { null })
                        AgentHomeScreen("Studio", AgentFeed(loaded = true, rows = emptyList()), AgentLinkStatus.Connected, accounts,
                            AgentHomeActions({}, {}, {}, {}, {}, {}, projectsAvailable = false, onVoice = voice))
                    }
                }
            }
            val call = rule.onNodeWithTag(AgentHomeTags.VOICE, useUnmergedTree = true)
            val price = updated.price(app.resources.configuration.locales[0])
            for ((index, entry) in listOf(
                Triple(CallRefusal.VoiceRate(updated), app.getString(R.string.calls_voice_changed, price), "rate-changed"),
                Triple(CallRefusal.VoicePayment, app.getString(R.string.calls_voice_payment), "refused-credits"),
                Triple(CallRefusal.VoiceDisabled, app.getString(R.string.calls_voice_off), "refused-revoked"),
            ).withIndex()) {
                val (refusal, words, name) = entry
                call.performClick()
                until("show $name") { store.snapshot.value.agentFailure == refusal }
                rule.onNodeWithText(words, useUnmergedTree = true).assertExists()
                capture(name)
                assertTrue(store.snapshot.value.active == null)
                assertEquals(index + 1, terms.size)
                val expected = if (index == 0) quote else updated
                assertTrue(terms.last().contains("\"pricePerMinuteMicros\":${expected.pricePerMinuteMicros}"))
                assertTrue(terms.last().contains("\"pluginId\":\"${expected.pluginId}\""))
                assertEquals(1, api.count { it.startsWith("GET") })
                store.agentFailureDismiss()
            }
            File(dir, "rate-change.txt").writeText("Requests from three manual taps, one simulated config refresh and no retry.\n" + api.joinToString("\n") + "\nPOST rates in micros: 120000, 130000, 130000\n")
        } finally {
            store.close()
            scope.cancel()
        }
    }

    @Test fun homeCallsAndTheOngoingNotificationEndsIt() = callFromHomeOrChannel(channel = false)

    @Test fun aRegularCallHasTheSameControlsAndKeepsItsRecordingBadge() = callFromHomeOrChannel(channel = true)

    private fun callFromHomeOrChannel(channel: Boolean) {
        assumeTrue(Build.VERSION.SDK_INT >= 33)
        val graph = app.graph
        assumeTrue("Use an empty debug emulator", graph.agentConnections.accounts.value.isEmpty() && graph.openAgentId.value == null)
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, Manifest.permission.RECORD_AUDIO)
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, Manifest.permission.POST_NOTIFICATIONS)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val client = AgentClient.lazy(cloud = true) { AgentClient.Link(http, "fixture", clientId = "phone") }
        // A test-only barrier makes the transient connecting state visible for a screenshot.
        val allowAudio = java.util.concurrent.CountDownLatch(if (channel) 0 else 1)
        lateinit var relay: CallDevicePeer
        val store = CallsStore(ClusterCalls(client), MutableSharedFlow<AgentEvent>(), scope, me = { "me" }, mediaOpen = { session, handlers, parent ->
            timing.mark("sessionDecoded")
            check(allowAudio.await(15, java.util.concurrent.TimeUnit.SECONDS))
            CallMedia(session, { data, listener -> CallDevicePeer(data, listener, timing).also { relay = it } }, timing.audio(AndroidCallAudio(app)), handlers, parent)
        })
        val offer = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)
        store.availableUpdate(true, AgentVoiceConfig(listOf(offer), offer))
        val welcome = ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))
        val answering = thread(isDaemon = true) {
            try { while (!welcome.isClosed) welcome.accept().close() } catch (_: java.io.IOException) { }
        }
        val id = try {
            runBlocking { graph.agentConnections.add(AgentConnectionCredentials("127.0.0.1", welcome.localPort, "fixture", "fixture"), "Studio").id }
        } finally {
            welcome.close()
            answering.join(1000)
        }
        try {
            runBlocking { graph.open(id).join() }
            until("open the fixture account") { graph.openAgentId.value == id }
            // A local account's first session init removes its call binding. Finish that first,
            // before substituting this fixture's cloud store for the lifetime of the test.
            checkNotNull(graph.agentSessions.session(id))
            graph.callSystem.follow(id, store, object : CallWords {
                override fun name(userId: String) = error("agent call looked up a person")
                override fun title(channelId: String): String {
                    check(channel && channelId == "team") { "agent call looked up a channel" }
                    return "Team"
                }
                override fun othersBut(channelId: String, userId: String) = error("agent call looked up a DM")
            })
            val now = System.currentTimeMillis()
            val feed = AgentFeed(loaded = true, rows = listOf(
                AgentFeedRow.Section(AgentFeedSection.Tasks),
                AgentFeedRow.Conversation("at1", "Plan the team trip", ConversationKind.Task, 0, seed = "t1", activityAt = now - 60_000),
                AgentFeedRow.Conversation("at2", "Write release notes", ConversationKind.Task, 0, seed = "t2", activityAt = now - 600_000),
            ))
            val accounts = AccountMenu(listOf(AccountMenuEntry(id, "Studio", agent = true, active = true)))
            rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
            rule.setContent {
                HappyTheme {
                    if (channel) {
                        val snapshot by store.snapshot.collectAsStateWithLifecycle()
                        ChannelCallPanel(
                            ChannelCall.of(snapshot, "team"), "me", emptyMap(), false,
                            ChannelCallActions(onLeave = store::leave, onMuted = store::muted, onSpeaker = store::speaker),
                            Modifier.statusBarsPadding(),
                        )
                    } else AgentCallFrame(store) {
                        val voice = rememberCloudAgentCall(store, CallAgent(null, null), false, null,
                            busy = { store.snapshot.value.active != null }, current = { true }, space = { "design" })
                        AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts,
                            AgentHomeActions({}, {}, {}, {}, {}, {}, projectsAvailable = false, onVoice = voice?.let { dial -> { timing.mark("homeButton"); dial() } }))
                    }
                }
            }
            if (channel) {
                timing.mark("humanStart")
                runBlocking { store.start("team") }
            } else {
                capture("home")
                rule.onNodeWithTag(AgentHomeTags.VOICE, useUnmergedTree = true).performClick()
                until("one tap reaches connecting") { store.snapshot.value.active?.phase == CallPhase.Connecting }
                rule.onNodeWithText(app.getString(R.string.calls_connecting), useUnmergedTree = true).assertExists()
                assertEquals(1, api.count { it == "POST /v0/calls/agent" })
                capture("connecting")
                allowAudio.countDown()
            }
            until("call system following the open connection") { graph.callSystem.ongoing.value?.connectionId == id }
            until("foreground call notification") { notification() != null }
            until("both sides of AAC voice") { (store.stats()?.framesReceived ?: 0) > 10 && heartbeats.isNotEmpty() }
            timing.mark("notificationAndAudioObserved")
            val note = checkNotNull(notification())
            assertEquals(Notification.CATEGORY_CALL, note.category)
            val badge = rule.onNodeWithTag(ChannelCallTags.BADGE, useUnmergedTree = true)
            if (channel) {
                badge.assertExists()
            } else {
                assertFalse(note.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains(app.getString(R.string.calls_recorded)))
                badge.assertDoesNotExist()
            }
            val kind = if (channel) "human" else "agent"
            capture("$kind-live")
            rule.onNodeWithTag(ChannelCallTags.MUTE, useUnmergedTree = true).performClick()
            until("mute") { store.snapshot.value.active?.muted == true }
            val speaker = checkNotNull(store.snapshot.value.active).speaker
            rule.onNodeWithTag(ChannelCallTags.SPEAKER, useUnmergedTree = true).performClick()
            until("speaker") { store.snapshot.value.active?.speaker == !speaker && graph.callSystem.ongoing.value?.speaker == !speaker }
            capture("$kind-muted")
            rule.onNodeWithTag(ChannelCallTags.MUTE, useUnmergedTree = true).performClick()
            until("unmute") { store.snapshot.value.active?.muted == false }
            if (channel) {
                rule.onNodeWithTag(ChannelCallTags.LEAVE, useUnmergedTree = true).performClick()
                until("human call ended") { store.snapshot.value.active == null && relay.closed && notification() == null && api.any { it.endsWith("/leave") } }
                assertEquals(1, api.count { it.endsWith("/leave") })
                File(dir, "human-controls.txt").writeText("Recorded badge present. Mute, speaker, unmute and End worked.\n${api.joinToString("\n")}\n")
                return
            }
            device.pressHome()
            val before = checkNotNull(store.stats())
            device.sleep()
            val seconds = InstrumentationRegistry.getArguments().getString("screenOffSeconds")?.toLongOrNull()?.coerceIn(3, 610) ?: 18L
            val samples = File(dir, "screen-off.txt")
            samples.writeText("Start $before\n")
            var after = before
            var elapsed = 0L
            while (elapsed < seconds) {
                val interval = minOf(20L, seconds - elapsed)
                SystemClock.sleep(interval * 1000)
                elapsed += interval
                assertFalse(device.isScreenOn)
                val next = checkNotNull(store.stats())
                val lastPing = SystemClock.elapsedRealtime() - heartbeats.last()
                samples.appendText("${elapsed}s $next heartbeats=${heartbeats.size} lastHeartbeatMsAgo=$lastPing\n")
                assertTrue("$after, $next", next.framesReceived > after.framesReceived && next.framesSent > after.framesSent)
                assertTrue("Heartbeat overdue by ${lastPing}ms", lastPing < 45_000)
                after = next
            }
            if (seconds >= 16) assertTrue(heartbeats.size >= 2)
            val gap = heartbeats.zipWithNext { first, second -> second - first }.maxOrNull() ?: 0L
            assertTrue("Lost heartbeat for ${gap}ms", gap < 45_000)
            val services = device.executeShellCommand("dumpsys activity services ${app.packageName}")
            assertTrue("foreground service absent", "calls.CallService" in services && "isForeground=true" in services)
            assertEquals(1, api.count { it == "POST /v0/calls/agent" })
            device.wakeUp()
            device.executeShellCommand("wm dismiss-keyguard")
            device.openNotification()
            capture("agent-notification")
            val end = checkNotNull(notification()).actions.first { it.actionIntent != null }
            timing.mark("endAction")
            end.actionIntent.send()
            until("released microphone and service") { store.snapshot.value.active == null && relay.closed && notification() == null && api.any { it.endsWith("/leave") } }
            assertEquals(1, api.count { it.endsWith("/leave") })
            timing.mark("endObserved")
            assertTrue(graph.callSystem.ongoing.value == null)
            File(dir, "result.txt").writeText("Screen off for $seconds seconds.\nBefore $before\nAfter $after\nLongest heartbeat gap ${gap}ms.\n${api.joinToString("\n")}\nEnd released call and removed notification.\n")
        } finally {
            allowAudio.countDown()
            timing.save(File(dir, if (channel) "human-timing.json" else "agent-timing.json"))
            if (!device.isScreenOn) device.wakeUp()
            device.pressBack()
            store.close()
            graph.callSystem.unfollow(id)
            scope.cancel()
            runBlocking { graph.agentConnections.remove(id) }
        }
    }
}
