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
import com.slopus.happy.plugins.GroupState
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

    @Test @Config(qualifiers = TALL) fun severalWhole() {
        show { PluginScreen(several, "mcp", {}, {}, people = StoreFixtures.people) }
        save("7-several-whole")
    }

    @Test fun severalDark() {
        show(dark = true) { PluginScreen(several, "mcp", {}, {}, people = StoreFixtures.people) }
        save("7-several-dark")
    }

    @Test fun severalListing() {
        show { PluginsScreen(several, {}, {}, {}) }
        save("7-several-listing")
    }

    @Test fun whose() {
        show { com.slopus.happy.ui.components.HappyAlert(whoseAlert(several.snapshot.plugin("mcp")!!) {}, onDismiss = {}) }
        save("8-whose")
    }

    private val several = PluginsState.Loaded(StoreFixtures.several())

    private companion object {
        const val TALL = "w411dp-h2400dp-xhdpi"
    }
}
