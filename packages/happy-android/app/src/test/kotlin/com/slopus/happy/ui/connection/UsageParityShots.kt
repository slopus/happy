package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationModeTags
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.ModelPickerTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.LocalDate

/**
 * Happy Cloud's grouped accounts, the team's activity on Usage, and the model
 * picker's pools, over the debug fixtures (`UsageParityFixturesActivity`),
 * written only when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UsageParityShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val now = System.currentTimeMillis()

    private fun write(name: String, popup: Boolean = false) {
        rule.waitForIdle()
        val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        if (popup) {
            val node = rule.onNode(isPopup())
            val at = node.fetchSemanticsNode().positionOnScreen - rule.onAllNodes(isRoot()).fetchSemanticsNodes()[0].positionOnScreen
            android.graphics.Canvas(page).drawBitmap(node.captureToImage().asAndroidBitmap(), at.x, at.y, null)
        }
        dir!!.mkdirs()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test @Config(qualifiers = "w411dp-h1400dp-xxhdpi")
    fun accounts() {
        assumeTrue(dir != null)
        rule.setHappyContent {
            CloudProvidersScreen(
                com.slopus.happy.agent.CloudProvidersSource.State.Loaded(UsageParityFixtures.connections),
                canAdd = true, onAdd = {}, onRetry = {}, onBack = {}, usage = UsageParityFixtures.usage(now), now = now,
            )
        }
        write("android-accounts")
    }

    @Test @Config(qualifiers = "w411dp-h1500dp-xxhdpi")
    fun usage() {
        assumeTrue(dir != null)
        rule.setHappyContent { TeamActivityScreen(UsageParityFixtures.activity(LocalDate.now()), onBack = {}) }
        write("android-usage")
    }

    @Test @Config(qualifiers = "w411dp-h891dp-xxhdpi")
    fun picker() {
        assumeTrue(dir != null)
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = UsageParityFixtures.rows, agent = UsageParityFixtures.agent, mode = UsageParityFixtures.mode, catalog = UsageParityFixtures.catalog),
                ConversationScreenActions(),
                usage = UsageParityFixtures.pickerUsage(now),
            )
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        rule.node(ConversationModeTags.MODEL).performClick()
        write("android-picker-models", popup = true)
        rule.node(ModelPickerTags.heading("claude-code")).performClick()
        rule.node(ModelPickerTags.ACCOUNTS).assertExists()
        write("android-picker-accounts", popup = true)
    }
}
