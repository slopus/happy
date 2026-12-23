package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Message
import com.slopus.happy.references.References
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** An agent chat's mention chips, one of each kind, in the person's bubble and the agent's words; written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MentionChipShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val space = "launchboard0000000000001"
    private val words = "[Plan the launch](happy://agents/at1), [Launch bot](happy://agents/ab1), [Launch page layout](happy://agents/ap1), " +
        "[Standup robot](happy://agents/aa1), [Launch notes](happy://artifacts/a1), [board](happy://spaces/$space), [Launch files](happy://surfaces/s1), " +
        "[ops](happy://channels/c-ops) and [Grace Hopper](happy://users/u-grace); [old-room](happy://channels/c-gone) is gone."

    private val references = References(
        agents = listOf("at1" to "Plan the launch", "ab1" to "Launch bot", "ap1" to "Launch page layout", "aa1" to "Standup robot")
            .associate { (id, name) -> id to References.Entity(name, id) },
        artifacts = mapOf("a1" to References.Artifact.Active("Launch notes", "markdown", 1)),
        channels = mapOf("c-ops" to "ops"),
        spaces = mapOf(space to "Launch board"),
        surfaces = mapOf("s1" to "Launch files"),
        users = mapOf("u-grace" to "Grace Hopper"),
    )

    private fun chat(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val agent = AgentInfo("a1", "w1", null, "Launch", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        val rows = listOf(
            Message("m1", "user", 1, listOf(Block.Text("Mine: $words"))),
            Message("m2", "agent", 2, listOf(Block.Text("Theirs: $words"))),
        ).let { messages ->
            // The builder the screen uses, so the reader's own bubble's chips wear its ink.
            val builder = ConversationRowBuilder().also { it.references = references; it.here = { true }; it.self = { "u-ada" } }
            messages.flatMap { builder.rows(it, "a1", null, false) }
        }.asReversed()
        rule.setHappyContent(dark) {
            ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent), ConversationScreenActions())
        }
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun light() { chat(dark = false); save("conversation-chips") }

    @Test fun dark() { chat(dark = true); save("conversation-chips-dark") }
}
