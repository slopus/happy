package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.parseDeepLink
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerChat
import com.slopus.happy.ui.picker.ChatPickerFixtures
import com.slopus.happy.ui.picker.ChatPickerKinds
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** The chats the system's share sheet offers: only the ones given, and gone when they should be. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareTargetsTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val targets = ShareTargets(context)
    private val pictures = AgentPictures("connection-1") { error("offline") }
    private val happy = ChatDestination.Agent(AGENT)
    private val chats = ChatPickerFixtures.content(ChatPickerKinds.MessagingAndAgents).chats.let { it + (happy to it.getValue(ChatDestination.Agent("a-happy")).copy(destination = happy)) }
    private val general = ChatDestination.Channel("c-general")
    private val grace = ChatDestination.Channel("d-grace")

    private fun publish(connection: String, vararg to: ChatDestination) = runBlocking { to.forEach { targets.publish(connection, INSTANCE, chats.getValue(it), pictures) } }

    @Test
    fun aChatSentToIsOfferedByNameForShares() {
        publish("connection-1", general, grace, happy)
        val published = context.getSystemService(ShortcutManager::class.java).dynamicShortcuts
        assertEquals(setOf("general", "Grace Hopper", "Happy"), published.map { it.shortLabel.toString() }.toSet())
        for (shortcut in published) {
            assertEquals(setOf(ShareTargets.CATEGORY), shortcut.categories)
            assertFalse("its ID names nobody", listOf("general", "grace", "happy", "connection").any { it in shortcut.id })
            val opens = shortcut.intent!!
            val link = ShareTargets.opened(opens) ?: parseDeepLink(opens.dataString!!)
            val to = when (shortcut.shortLabel) {
                "general" -> HappyLink.Channel("c-general")
                "Grace Hopper" -> HappyLink.Channel("d-grace")
                else -> HappyLink.Reference(HappyReferenceKind.Agent, AGENT)
            }
            assertEquals("a tap on it opens the chat", DeepLink.Instance(INSTANCE, to), link)
            assertEquals(context.packageName, shortcut.intent!!.component!!.packageName)
        }
    }

    @Test
    fun anotherAccountsAndChatsGoneAreTakenBack() {
        publish("connection-1", general, grace)
        publish("connection-2", happy)
        targets.keepOnly { of, _ -> of == "connection-1" }
        assertEquals(setOf(ShareTargets.idOf("connection-1", general), ShareTargets.idOf("connection-1", grace)), targets.published().map { it.id }.toSet())
        targets.keepOnly { of, id -> of == "connection-1" && id == ShareTargets.idOf("connection-1", grace) }
        assertEquals(listOf(ShareTargets.idOf("connection-1", grace)), targets.published().map { it.id })
        targets.keepOnly { of, _ -> of != null && of == null }
        assertTrue(targets.published().isEmpty())
    }

    @Test
    fun anIdIsOneChatOnOneConnection() {
        assertNotEquals(ShareTargets.idOf("connection-1", general), ShareTargets.idOf("connection-2", general))
        assertNotEquals(ShareTargets.idOf("connection-1", ChatDestination.Channel("x")), ShareTargets.idOf("connection-1", ChatDestination.Agent("x")))
    }

    private companion object {
        const val AGENT = "h4ppy2x7m4p8r1t6w5y0z2ab"
        const val INSTANCE = "k3v9q2x7m4p8r1t6w5y0z2ab"
    }
}
