package com.slopus.happy.push

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import com.google.firebase.messaging.RemoteMessage
import com.slopus.happy.AppGraph
import com.slopus.happy.HappyApplication
import com.slopus.happy.OpenAccount
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.automata.AutomataAppServer
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.shownConversation
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A Happy Cloud push from the FCM message on ([HappyMessagingService]), as the relay builds one, to what its tap opens in
 * the whole app, over a server in memory ([AutomataAppServer], with what a test [answer]s itself).
 */
abstract class CloudPushFlow {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    protected val app = ApplicationProvider.getApplicationContext<HappyApplication>()
    protected val manager get() = app.getSystemService(NotificationManager::class.java)
    private val server = AutomataAppServer(System.currentTimeMillis())
    protected val asked = CopyOnWriteArrayList<String>()
    private val transport = object : Transport by server {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            val answer = answer(method, path, body) ?: server.request(method, path, credential, body, headers, category)
            val more = capabilities.ifEmpty { return answer }.joinToString("") { ",\"$it\":true" }
            return if (path == "/v0/health" || path == "/v0/bootstrap/desktop") TransportResponse(answer.status, answer.headers, answer.body.decodeToString().replace("\"shares\":true", "\"shares\":true$more").toByteArray()) else answer
        }
    }
    protected val graph = AppGraph(app, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null, cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { transport })
    protected var nav: NavHostController? = null
    protected lateinit var connection: String

    /** What this test's server has besides [AutomataAppServer]'s `capabilities`. */
    protected open val capabilities: List<String> = emptyList()

    /** What this test's server says to a request; null for what [AutomataAppServer] says. */
    protected open suspend fun answer(method: String, path: String, body: ByteArray?): TransportResponse? = null

    protected fun missing() = TransportResponse(404, mapOf("content-type" to "application/json"), """{"error":"Not found.","code":"not_found"}""".toByteArray())

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    /** Signed in as the server's member, their connection open. */
    protected fun signIn() {
        // The service finds the app's graph through the application.
        HappyApplication::class.java.getDeclaredField("graph\$delegate").apply { isAccessible = true }.set(app, lazyOf(graph))
        connection = signIn(AutomataAppServer.ME)
    }

    /** [member]'s own connection to the same server, now the open one. */
    protected fun signIn(member: String): String {
        val id = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", member),
                AccessToken(jwt(tenantOrigin.value, tag = member), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        waitFor("the server says which it is") { graph.agentConnections.accounts.value.first { it.id == id }.instanceId == AutomataAppServer.INSTANCE }
        return id
    }

    protected fun open() = (graph.openAccount.value as? OpenAccount.Agent)?.id

    protected fun show() {
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("its first screen") { nav?.currentBackStackEntry != null }
    }

    protected fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}, asked ${asked.takeLast(8)}", e)
    }

    protected fun process(importance: Int) = shadowOf(app.getSystemService(ActivityManager::class.java)).setProcesses(
        listOf(ActivityManager.RunningAppProcessInfo(app.packageName, android.os.Process.myPid(), arrayOf(app.packageName)).also { it.importance = importance }),
    )

    /** [data] as the relay sends it: a data-only message, which has no `message` at all where the push's body is empty. */
    protected fun receive(id: String, title: String, message: String?, data: String) =
        Robolectric.buildService(HappyMessagingService::class.java).create().get().onMessageReceived(
            RemoteMessage(Bundle().apply {
                putString("google.message_id", "fcm-$id")
                putString("title", title)
                message?.let { putString("message", it) }
                putString("body", data)
                putString("channelId", "humans")
            }),
        )

    protected fun shown(): Notification = manager.activeNotifications.single().notification
    protected fun tap(notification: Notification) = rule.runOnUiThread { assertTrue(DeepLinks.offer(shadowOf(notification.contentIntent).savedIntent)) }
    protected fun route() = nav!!.currentBackStackEntry!!.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
    protected fun conversation() = nav?.currentBackStackEntry?.shownConversation()?.state?.value
    protected fun depth() = nav!!.currentBackStack.value.count { it.destination.hasRoute<ConversationRoute>() }
}
