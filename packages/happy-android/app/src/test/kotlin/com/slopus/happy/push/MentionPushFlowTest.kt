package com.slopus.happy.push

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.firebase.messaging.RemoteMessage
import com.slopus.happy.AppGraph
import com.slopus.happy.HappyApplication
import com.slopus.happy.R
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.conversation.Problem
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.automata.AutomataAppServer
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.shownConversation
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A mention's push from the FCM message on ([HappyMessagingService]), as the relay builds one, to the conversation its
 * tap opens in the whole app, over a server in memory.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MentionPushFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app = ApplicationProvider.getApplicationContext<HappyApplication>()
    private val manager get() = app.getSystemService(NotificationManager::class.java)
    private val server = AutomataAppServer(System.currentTimeMillis())
    private val asked = CopyOnWriteArrayList<String>()
    /** The person may no longer read the conversation. */
    @Volatile private var lost = false
    private val transport = object : Transport by server {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            if (lost && path.startsWith("/v0/agents/${AutomataAppServer.TASK_AGENT}/") || "around=gone" in path) return TransportResponse(404, mapOf("content-type" to "application/json"), """{"error":"Not found.","code":"not_found"}""".toByteArray())
            return server.request(method, path, credential, body, headers, category)
        }
    }
    private val graph = AppGraph(app, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null, cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { transport })
    private var nav: NavHostController? = null
    private lateinit var connection: String

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    private fun signIn() {
        // The service finds the app's graph through the application.
        HappyApplication::class.java.getDeclaredField("graph\$delegate").apply { isAccessible = true }.set(app, lazyOf(graph))
        val me = AutomataAppServer.ME
        runBlocking {
            connection = graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", me),
                AccessToken(jwt(tenantOrigin.value, tag = me), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id
            assertTrue(graph.openSignedIn(connection).await())
        }
        waitFor("the server says which it is") { graph.agentConnections.accounts.value.single().instanceId == AutomataAppServer.INSTANCE }
    }

    private fun show() {
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("its first screen") { nav?.currentBackStackEntry != null }
    }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}, asked ${asked.takeLast(8)}", e)
    }

    private fun process(importance: Int) = shadowOf(app.getSystemService(ActivityManager::class.java)).setProcesses(
        listOf(ActivityManager.RunningAppProcessInfo(app.packageName, android.os.Process.myPid(), arrayOf(app.packageName)).also { it.importance = importance }),
    )

    private fun receive(message: String, user: String = AutomataAppServer.ME) {
        val data = """{"agentId":"${AutomataAppServer.TASK_AGENT}","instanceId":"${AutomataAppServer.INSTANCE}","kind":"happy.cloud.mention.v1","messageId":"$message","notificationId":"relay-$message","taskId":"task-checkout","userId":"$user"}"""
        Robolectric.buildService(HappyMessagingService::class.java).create().get().onMessageReceived(
            RemoteMessage(Bundle().apply {
                putString("google.message_id", "fcm-$message")
                putString("title", "Ada Park mentioned you")
                putString("message", "[You](happy://users/${AutomataAppServer.ME}), can you look?")
                putString("body", data)
                putString("channelId", "humans")
            }),
        )
    }

    private fun shown(): Notification = manager.activeNotifications.single().notification
    private fun tap(notification: Notification) = rule.runOnUiThread { assertTrue(DeepLinks.offer(shadowOf(notification.contentIntent).savedIntent)) }
    private fun route() = nav!!.currentBackStackEntry!!.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
    private fun conversation() = nav?.currentBackStackEntry?.shownConversation()?.state?.value
    private fun depth() = nav!!.currentBackStack.value.count { it.destination.hasRoute<ConversationRoute>() }

    /** Shown whatever the app is doing: nothing on screen yet, behind another app, or in front. */
    @Test
    fun aMentionIsShownWithTheAppClosedBehindAndInFront() {
        signIn()
        for ((message, importance) in listOf(
            "closed" to ActivityManager.RunningAppProcessInfo.IMPORTANCE_CACHED,
            "behind" to ActivityManager.RunningAppProcessInfo.IMPORTANCE_SERVICE,
            "front" to ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND,
        )) {
            graph.setForeground(message == "front")
            process(importance)
            receive(message)
            receive(message)
            assertEquals(message, NotificationChannels.HUMANS, shown().channelId)
            assertEquals("Ada Park mentioned you", shown().extras.getString(Notification.EXTRA_TITLE))
            assertTrue(shown().extras.getCharSequence(Notification.EXTRA_TEXT).toString().let { it.startsWith("@You") && it.endsWith(", can you look?") })
            manager.cancelAll()
        }
    }

    /** From a start with nothing on screen, then on the conversation already open: taken there in place, not piled on top. */
    @Test
    fun aTapOpensTheConversationAtTheMessage() {
        signIn()
        receive("t2")
        tap(shown())
        manager.cancelAll()
        show()
        waitFor("the message") { conversation()?.focus?.messageId == "t2" }
        assertEquals(ConversationRoute(connection, AutomataAppServer.TASK_AGENT, messageId = "t2"), route())
        receive("t1")
        tap(shown())
        waitFor("the other message") { conversation()?.focus?.messageId == "t1" }
        assertEquals(1, depth())
    }

    /** One the server no longer has: the conversation is there as ever, and says the message isn't. */
    @Test
    fun aMessageThatIsGoneStillOpensTheConversation() {
        signIn()
        show()
        receive("gone")
        tap(shown())
        waitFor("it says so") { conversation()?.alert == Problem.MessageUnavailable }
        assertEquals(AutomataAppServer.TASK_AGENT, route()?.agentId)
        assertTrue(conversation()!!.loaded && conversation()!!.rows.isNotEmpty())
        assertEquals(null, conversation()!!.focus)
    }

    /** Access lost since it was shown: the conversation's page says what any other way to it says, with none of its words. */
    @Test
    fun aMentionInAConversationNoLongerReadableShowsNoneOfIt() {
        signIn()
        show()
        receive("t2")
        lost = true
        tap(shown())
        waitFor("its page has asked") { route()?.agentId == AutomataAppServer.TASK_AGENT && asked.any { "/agents/${AutomataAppServer.TASK_AGENT}/" in it } }
        val until = System.currentTimeMillis() + 2_000
        waitFor("the answer") { System.currentTimeMillis() > until }
        assertEquals(1, depth())
        assertTrue(conversation()?.rows.isNullOrEmpty())
        assertEquals(null, conversation()?.focus)
    }

    /** Another member's is never shown, and a tap on one shown before the sign-in went opens nothing. */
    @Test
    fun aMentionWithoutItsSignInOpensNothing() {
        signIn()
        show()
        receive("t2", user = "u2")
        assertEquals(0, manager.activeNotifications.size)
        val left = cloudPushTapIntent(app, CloudPushNotification(AutomataAppServer.INSTANCE, "u2", AutomataAppServer.TASK_AGENT, null, messageId = "t2"))
        rule.runOnUiThread { assertTrue(DeepLinks.offer(left)) }
        waitFor("not connected") { rule.onAllNodes(hasText(app.getString(R.string.happy_link_unknown_title)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(0, depth())
    }
}
