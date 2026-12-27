package com.slopus.happy.push

import android.app.ActivityManager
import android.app.Notification
import androidx.compose.ui.test.hasText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.conversation.Problem
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.automata.AutomataAppServer
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.conversation.ConversationRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A mention's push, to the conversation its tap opens ([CloudPushFlow]). */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MentionPushFlowTest : CloudPushFlow() {
    /** The person may no longer read the conversation. */
    @Volatile private var lost = false

    override suspend fun answer(method: String, path: String, body: ByteArray?) =
        if (lost && path.startsWith("/v0/agents/${AutomataAppServer.TASK_AGENT}/") || "around=gone" in path) missing() else null

    private fun receive(message: String, user: String = AutomataAppServer.ME) = receive(
        message, "Ada Park mentioned you", "[You](happy://users/${AutomataAppServer.ME}), can you look?",
        """{"agentId":"${AutomataAppServer.TASK_AGENT}","instanceId":"${AutomataAppServer.INSTANCE}","kind":"happy.cloud.mention.v1","messageId":"$message","notificationId":"relay-$message","taskId":"task-checkout","userId":"$user"}""",
    )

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

    /** Another login on the same server is open: the one it was sent to opens. */
    @Test
    fun aTapOpensItOnTheConnectionItWasSentTo() {
        signIn()
        val other = signIn("u2")
        show()
        receive("t2")
        assertEquals(other, open())
        tap(shown())
        waitFor("the message, there") { open() == connection && route() == ConversationRoute(connection, AutomataAppServer.TASK_AGENT, messageId = "t2") }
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
