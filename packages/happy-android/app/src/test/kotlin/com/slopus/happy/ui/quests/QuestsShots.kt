package com.slopus.happy.ui.quests

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.quests.Quest
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentDrawer
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The Quests page in each of its states, and its entry in the drawer, written only when HAPPY_SHOTS_DIR is set, as `quests-*.png`. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuestsShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val quests = listOf(
        "Launch the mobile beta" to "sam", "Cut build times in half" to "bo", "Move every customer to the new billing plans before the end of the quarter" to "cy",
        "Answer support within an hour" to "sam", "" to "bo",
    ).mapIndexed { index, (name, owner) -> Quest("quest-$index", name, ownerUserId = owner) }

    private fun shoot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { ProvideWindowLayout(Modifier.fillMaxSize().background(HappyTheme.colors.surface)) { content() } }
        repeat(10) {
            Thread.sleep(50)
            rule.mainClock.advanceTimeBy(200)
        }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "quests-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun page(name: String, state: QuestsState, dark: Boolean = false) = shoot(name, dark) {
        QuestsScreen(state, {}, {}, {}, owner = { mapOf("sam" to "Sam Lee", "bo" to "Bo Hall", "cy" to "Cy Park")[it.ownerUserId] }, editable = { it.ownerUserId == "sam" })
    }

    @Test fun listLight() = page("list-light", QuestsState.Listed(quests))
    @Test fun listDark() = page("list-dark", QuestsState.Listed(quests), dark = true)
    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun listTablet() = page("list-tablet", QuestsState.Listed(quests))
    @Test @Config(qualifiers = "de-w411dp-h891dp-xxhdpi") fun emptyGerman() = page("empty-german", QuestsState.Listed(emptyList()))
    @Test fun empty() = page("empty-light", QuestsState.Listed(emptyList()))
    @Test fun failed() = page("failed-light", QuestsState.Failed)
    @Test fun loading() {
        rule.mainClock.autoAdvance = false
        page("loading-light", QuestsState.Loading)
    }

    @Test fun drawer() = shoot("drawer-light") {
        val rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places), AgentFeedRow.Inbox(2), AgentFeedRow.Artifacts, AgentFeedRow.Automations, AgentFeedRow.Plugins,
            AgentFeedRow.Widgets, AgentFeedRow.Quests, AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files,
        )
        AgentDrawer(
            name = "Acme", accounts = AccountMenu(listOf(AccountMenuEntry("c1", "Acme", agent = true, active = true))),
            items = AgentDrawerItems.of(AgentFeed(loaded = true, rows = rows, quests = true)), selected = MainPanelKey.QUESTS,
            onSwitchAccount = {}, onConnect = {}, onHome = {}, onPlace = {}, onSettings = {},
        )
    }
}
