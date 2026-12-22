package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentPictures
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
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The chats the system's share sheet offers: only the ones given, and gone when they should be. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class ShareTargetsTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val targets = ShareTargets(context)
    private val pictures = AgentPictures("c1") { error("offline") }
    private val chats = ChatPickerFixtures.content(ChatPickerKinds.MessagingAndAgents).chats
    private val general = ChatDestination.Channel("c-general")
    private val grace = ChatDestination.Channel("d-grace")
    private val happy = ChatDestination.Agent("a-happy")

    private fun publish(connection: String, vararg to: ChatDestination) = runBlocking { to.forEach { targets.publish(connection, INSTANCE, chats.getValue(it), pictures) } }

    @Test
    fun aChatSentToIsOfferedByNameForShares() {
        publish("c1", general, grace, happy)
        val published = context.getSystemService(ShortcutManager::class.java).dynamicShortcuts
        assertEquals(setOf("general", "Grace Hopper", "Happy"), published.map { it.shortLabel.toString() }.toSet())
        for (shortcut in published) {
            assertEquals(setOf(ShareTargets.CATEGORY), shortcut.categories)
            assertFalse("its ID names nobody", listOf("general", "grace", "happy", "c1").any { it in shortcut.id })
            assertEquals(Intent.ACTION_VIEW, shortcut.intent!!.action)
            assertEquals(context.packageName, shortcut.intent!!.component!!.packageName)
        }
    }

    @Test
    fun anotherAccountsAndChatsGoneAreTakenBack() {
        publish("c1", general, grace)
        publish("c2", happy)
        targets.keepOnly { of, _ -> of == "c1" }
        assertEquals(setOf(ShareTargets.idOf("c1", general), ShareTargets.idOf("c1", grace)), targets.published().map { it.id }.toSet())
        targets.keepOnly { of, id -> of == "c1" && id == ShareTargets.idOf("c1", grace) }
        assertEquals(listOf(ShareTargets.idOf("c1", grace)), targets.published().map { it.id })
        targets.keepOnly { of, _ -> of != null && of == null }
        assertTrue(targets.published().isEmpty())
    }

    @Test
    fun anIdIsOneChatOnOneConnection() {
        assertNotEquals(ShareTargets.idOf("c1", general), ShareTargets.idOf("c2", general))
        assertNotEquals(ShareTargets.idOf("c1", ChatDestination.Channel("x")), ShareTargets.idOf("c1", ChatDestination.Agent("x")))
    }

    private companion object {
        const val INSTANCE = "0193a0b2-1111-7222-8333-444455556666"
    }
}
