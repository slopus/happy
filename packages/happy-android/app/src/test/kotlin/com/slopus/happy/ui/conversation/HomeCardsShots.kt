package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.runtime.CompositionLocalProvider
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.ui.connection.LocalAgentPictures
import java.io.ByteArrayOutputStream
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HomeCard
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * New work's home cards, collapsed and opened, light and dark, over sample
 * cards. Written only when HAPPY_SHOTS_DIR is set, as `home-cards-*.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeCardsShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val cards = listOf(
        HomeCard("audit", "Audit a dependency before you ship it", "Check one package for license, maintenance and security risk, and say whether to keep it.", HomeCard.Icon.Emoji("🔍"), "Audit the dependency"),
        HomeCard("grinder", "Compare espresso grinders", "A table of the best home grinders under $1,000, with burr size, retention and noise.", HomeCard.Icon.Emoji("☕"), "Build grinder comparison"),
        HomeCard("standup", "Write today's standup", "What changed since yesterday across your projects, in three lines.", HomeCard.Icon.Emoji("📝"), "Draft my standup"),
    )

    /** A card whose icon is an image the server keeps: a transparent PNG and its ThumbHash. */
    private val pictured = HomeCard("brand", "Review the launch page", "Read the new landing page as a first-time visitor and list what confuses you.", HomeCard.Icon.Image(IMAGE, iconHash(), 64, 64), "Review the page")

    private fun show(dark: Boolean, pictures: AgentPictures, cards: List<HomeCard>) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                ConversationScreen(
                    ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice(), bots = false)),
                    ConversationScreenActions(),
                    homeCards = HomeCardsShown(cards),
                )
            }
        }
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun both(dark: Boolean) {
        show(dark, AgentPictures("c1") { iconPng() }, listOf(pictured) + cards)
        // The image is decoded off the main thread, then dissolves in over its ThumbHash.
        // Coil's crossfade reads the system clock, which Robolectric holds still.
        repeat(30) {
            Thread.sleep(100)
            org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(100))
            rule.mainClock.advanceTimeBy(100)
        }
        val suffix = if (dark) "dark" else "light"
        rule.node(HomeCardsTags.STACK).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        save("home-cards-expanded-$suffix")
        // Collapsed again, its picture in from the first frame.
        rule.node(HomeCardsTags.CLOSE).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        save("home-cards-collapsed-$suffix")
    }

    @Test fun light() = both(dark = false)
    @Test fun dark() = both(dark = true)

    /** The image not in yet: its ThumbHash in its place, transparency kept. */
    @Test fun placeholder() {
        show(dark = true, AgentPictures("c1") { kotlinx.coroutines.awaitCancellation() }, listOf(pictured) + cards)
        save("home-cards-placeholder-dark")
    }

    companion object {
        const val IMAGE = "/v0/home-cards/images/0f1e"

        /** A rounded orange tile with a white dot on nothing, 64 px. */
        fun iconBitmap(size: Int = 64): Bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888).also { bitmap ->
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.color = 0xFFFF8A00.toInt()
            canvas.drawRoundRect(RectF(size * 0.1f, size * 0.1f, size * 0.9f, size * 0.9f), size * 0.22f, size * 0.22f, paint)
            paint.color = 0xFFFFFFFF.toInt()
            canvas.drawCircle(size / 2f, size / 2f, size * 0.16f, paint)
        }

        fun iconPng(): ByteArray = ByteArrayOutputStream().also { iconBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()

        /** The ThumbHash the server computes from the image's RGBA, standard base64. */
        fun iconHash(): String {
            val small = iconBitmap(32)
            val pixels = IntArray(32 * 32).also { small.getPixels(it, 0, 32, 0, 0, 32, 32) }
            val rgba = ByteArray(pixels.size * 4)
            pixels.forEachIndexed { i, c ->
                rgba[i * 4] = (c shr 16).toByte(); rgba[i * 4 + 1] = (c shr 8).toByte(); rgba[i * 4 + 2] = c.toByte(); rgba[i * 4 + 3] = (c ushr 24).toByte()
            }
            return java.util.Base64.getEncoder().encodeToString(ThumbHashEncoder.encode(32, 32, rgba))
        }
    }
}
