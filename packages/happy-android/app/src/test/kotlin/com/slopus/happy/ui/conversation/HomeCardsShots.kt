package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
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

    private fun show(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) {
            ConversationScreen(
                ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice(), bots = false)),
                ConversationScreenActions(),
                homeCards = HomeCardsShown(cards),
            )
        }
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun both(dark: Boolean) {
        show(dark)
        val suffix = if (dark) "dark" else "light"
        save("home-cards-collapsed-$suffix")
        rule.node(HomeCardsTags.STACK).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        save("home-cards-expanded-$suffix")
    }

    @Test fun light() = both(dark = false)
    @Test fun dark() = both(dark = true)
}
