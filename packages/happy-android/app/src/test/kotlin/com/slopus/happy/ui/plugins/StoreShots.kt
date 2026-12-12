package com.slopus.happy.ui.plugins

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.plugins.GroupState
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginConfiguration
import kotlinx.serialization.json.Json
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.LocalAgentPictures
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
 * The plugin store for review, written only when HAPPY_SHOTS_DIR is set:
 * the listing, the Image and GitHub pages and GitHub's setup, over
 * [StoreFixtures], on a phone and, for whole pages, on a tall one.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StoreShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val pictures = AgentPictures("shots") { path -> StoreFixtures.picture(path) }
    private val loaded = PluginsState.Loaded(StoreFixtures.snapshot())

    private fun show(dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalAgentPictures provides pictures, content = content) }
    }

    private fun save(name: String) {
        repeat(4) {
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
            Thread.sleep(150)
        }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun listing() {
        show { PluginsScreen(loaded, {}, {}, {}) }
        save("1-listing")
    }

    @Test @Config(qualifiers = TALL) fun listingWhole() {
        show { PluginsScreen(loaded, {}, {}, {}) }
        save("1-listing-whole")
    }

    @Test fun listingDark() {
        show(dark = true) { PluginsScreen(loaded, {}, {}, {}) }
        save("1-listing-dark")
    }

    @Test fun installedTab() {
        show { PluginsScreen(loaded, {}, {}, {}) }
        rule.node(PluginsTags.tab(StoreTab.Installed)).performClick()
        save("2-installed")
    }

    @Test fun imagePage() {
        show { PluginScreen(loaded, "image", {}, {}) }
        save("3-image")
    }

    @Test @Config(qualifiers = TALL) fun imagePageWhole() {
        show { PluginScreen(loaded, "image", {}, {}) }
        save("3-image-whole")
    }

    @Test fun imagePageDark() {
        show(dark = true) { PluginScreen(loaded, "image", {}, {}) }
        save("3-image-dark")
    }

    @Test @Config(qualifiers = TALL) fun githubPageWhole() {
        show { PluginScreen(loaded, "github", {}, {}) }
        rule.node(PluginsTags.group("pulls")).performClick()
        save("4-github-needs-setup-whole")
    }

    @Test fun githubPage() {
        show { PluginScreen(loaded, "github", {}, {}) }
        save("4-github-needs-setup")
    }

    private val groups = mapOf("pulls" to GroupState.On, "issues" to GroupState.On, "actions" to GroupState.On, "code" to GroupState.Off, "releases" to GroupState.Off, "access" to GroupState.Off)

    @Composable
    private fun Setup() = PluginSetupScreen(loaded, "github", "i-github", groups, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {})

    @Test @Config(qualifiers = TALL) fun githubSetupApp() {
        show { Setup() }
        save("5-github-configure-whole")
    }

    @Test fun githubSetupAppPhone() {
        show { Setup() }
        save("5-github-configure")
    }

    @Test @Config(qualifiers = TALL) fun githubSetupToken() {
        show { Setup() }
        rule.node(PluginSetupTags.method("token")).performClick()
        save("6-github-token-guide-whole")
    }

    @Test fun githubSetupTokenDark() {
        show(dark = true) { Setup() }
        rule.node(PluginSetupTags.method("token")).performClick()
        save("6-github-token-guide-dark")
    }

    /** GitHub waiting on its account pick ([StoreFixtures.GITHUB_PICK_SCREEN]) in [status], with the server's [error]. */
    private fun picking(status: InstallationStatus, error: String? = null, screen: String = StoreFixtures.GITHUB_PICK_SCREEN): PluginsState {
        val snapshot = StoreFixtures.snapshot()
        return PluginsState.Loaded(
            snapshot.copy(
                installations = snapshot.installations.map { if (it.id == "i-github") it.copy(status = status, authMethod = "install") else it },
                configurations = mapOf("i-github" to PluginConfiguration(GenUiMessage.document(Json.parseToJsonElement(screen)), error, null)),
            ),
        )
    }

    @Composable
    private fun Finish(state: PluginsState) = PluginConfigurationScreen(state, "i-github", PluginActs(), {}, {}, {})

    @Test fun githubPickInstallation() {
        show { PluginInstallationScreen(picking(InstallationStatus.ConfigurationNeeded), "i-github", emptyList(), PluginActs(), false, { _, _ -> }, { _, _, _ -> }, { _, _ -> }, {}, {}) }
        save("7-github-installation-finish-setup")
    }

    @Test fun githubPick() {
        show { Finish(picking(InstallationStatus.ConfigurationNeeded)) }
        save("8-github-pick")
    }

    @Test fun githubPickDark() {
        show(dark = true) { Finish(picking(InstallationStatus.ConfigurationNeeded)) }
        save("8-github-pick-dark")
    }

    @Test fun githubPickSubmitting() {
        show { Finish(picking(InstallationStatus.Submitting)) }
        save("9-github-pick-submitting")
    }

    @Test fun githubPickRefused() {
        show { Finish(picking(InstallationStatus.ConfigurationNeeded, "GitHub says Happy's app is no longer installed on globex. Install it there again, or pick another.")) }
        save("10-github-pick-refused")
    }

    @Test fun githubPickFailed() {
        show { Finish(picking(InstallationStatus.ConfigurationFailed, "GitHub couldn't be reached. Try again.")) }
        save("11-github-pick-failed")
    }

    @Test fun githubPickCardBare() {
        show { Finish(picking(InstallationStatus.ConfigurationNeeded, screen = StoreFixtures.GITHUB_PICK_CARD_SCREEN)) }
        save("12-github-pick-card-bare")
    }

    @Test @Config(qualifiers = SMALL) fun githubPickSmall() {
        show { Finish(picking(InstallationStatus.ConfigurationNeeded, "GitHub says Happy's app is no longer installed on globex. Install it there again, or pick another.")) }
        save("14-github-pick-small-phone")
    }

    @Test @Config(qualifiers = SMALL) fun githubPickSubmittingSmall() {
        show { Finish(picking(InstallationStatus.Submitting)) }
        save("15-github-pick-submitting-small-phone")
    }

    @Test fun githubSetupPick() {
        show { PluginSetupScreen(picking(InstallationStatus.ConfigurationNeeded), "github", "i-github", groups, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {}) }
        save("13-github-setup-finish-setup")
    }

    private companion object {
        const val TALL = "w411dp-h2400dp-xhdpi"
        /** A small phone: 320 wide, as the smallest Android phones in use. */
        const val SMALL = "w320dp-h640dp-xhdpi"
    }
}
