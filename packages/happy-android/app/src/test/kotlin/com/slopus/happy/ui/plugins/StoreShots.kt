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
import com.slopus.happy.plugins.CurrentSetup
import com.slopus.happy.plugins.EndpointsState
import com.slopus.happy.plugins.GroupState
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginRefusal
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

    /** Every window up, the sheet's over the page's: each draws itself, as a capture of another window's root reads the page's pixels under Robolectric. */
    @Suppress("UNCHECKED_CAST")
    private fun saveScreen(name: String) {
        repeat(6) {
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
            Thread.sleep(100)
        }
        val global = Class.forName("android.view.WindowManagerGlobal")
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }.get(global.getMethod("getInstance").invoke(null)) as List<android.view.View>
        val shown = views.filter { it.isShown && it.width > 0 }
        val page = Bitmap.createBitmap(shown.first().width, shown.first().height, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(page)
        for (view in shown) {
            val at = IntArray(2).also(view::getLocationOnScreen)
            canvas.save()
            canvas.translate(at[0].toFloat(), at[1].toFloat())
            view.draw(canvas)
            canvas.restore()
        }
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun endpoints(name: String, dark: Boolean, state: EndpointsState, current: String? = null, refused: PluginRefusal? = null, open: Boolean = false, active: Boolean = false) {
        val acts = PluginActs()
        val store = PluginsState.Loaded(StoreFixtures.withPrometheus(if (active) InstallationStatus.Active else InstallationStatus.NeedsSetup))
        show(dark) {
            PluginSetupScreen(
                store, "prometheus", "i-prometheus", null, acts, false, {}, { _, _, _ -> }, {}, {}, {},
                setup = SetupFields(state, CurrentSetup(current?.let { mapOf("secret_id" to it) }.orEmpty(), if (active) mapOf("base_path" to "/prometheus") else emptyMap()), "endpoint"),
            )
        }
        rule.node(PluginSetupTags.method("endpoint")).performClick()
        rule.waitForIdle()
        if (open || refused != null) rule.node(PluginActionTags.field("secret_id")).performClick()
        if (refused != null) {
            // Picked, then refused when it was saved.
            rule.waitForIdle()
            rule.node(EndpointPickerTags.option("s-lab")).performClick()
            rule.waitForIdle()
            acts.refusal = refused
        }
        saveScreen("endpoint-$name-" + if (dark) "dark" else "light")
    }

    private val listed = EndpointsState.Loaded(StoreFixtures.endpoints)
    private val offline = PluginRefusal.Said("The tunnel Lab is offline. Start happy-tunnel on its machine, then try again.")
    private val denied = PluginRefusal.Fields(mapOf("secret_id" to "You may not use this endpoint here. Choose another one."))

    @Test fun endpointUnpicked() = endpoints("1-unpicked", false, listed)
    @Test fun endpointUnpickedDark() = endpoints("1-unpicked", true, listed)
    @Test fun endpointList() = endpoints("2-list", false, listed, "s-office", open = true)
    @Test fun endpointListDark() = endpoints("2-list", true, listed, "s-office", open = true)
    @Test fun endpointOnline() = endpoints("3-online", false, listed, "s-office", active = true)
    @Test fun endpointOnlineDark() = endpoints("3-online", true, listed, "s-office", active = true)
    @Test fun endpointDirect() = endpoints("4-direct", false, listed, "s-cloud", active = true)
    @Test fun endpointDirectDark() = endpoints("4-direct", true, listed, "s-cloud", active = true)
    @Test fun endpointRefused() = endpoints("5-offline-refused", false, listed, refused = offline)
    @Test fun endpointRefusedDark() = endpoints("5-offline-refused", true, listed, refused = offline)
    @Test fun endpointFieldError() = endpoints("11-field-error", false, listed, refused = denied)
    @Test fun endpointFieldErrorDark() = endpoints("11-field-error", true, listed, refused = denied)
    @Test fun endpointEmpty() = endpoints("6-empty", false, EndpointsState.Loaded(emptyList()), open = true)
    @Test fun endpointEmptyDark() = endpoints("6-empty", true, EndpointsState.Loaded(emptyList()), open = true)
    @Test fun endpointFailed() = endpoints("7-failed", false, EndpointsState.Failed)
    @Test fun endpointFailedDark() = endpoints("7-failed", true, EndpointsState.Failed)
    @Test fun endpointLoading() = endpoints("8-loading", false, EndpointsState.Loading)
    @Test fun endpointLoadingDark() = endpoints("8-loading", true, EndpointsState.Loading)
    @Test fun endpointSearch() = endpoints("9-search", false, EndpointsState.Loaded(StoreFixtures.manyEndpoints), open = true)
    @Test fun endpointSearchDark() = endpoints("9-search", true, EndpointsState.Loaded(StoreFixtures.manyEndpoints), open = true)
    @Test fun endpointText() = endpoints("10-older-server", false, EndpointsState.Unsupported)
    @Test fun endpointTextDark() = endpoints("10-older-server", true, EndpointsState.Unsupported)

    /** Setting Prometheus up, a public address or a private one: the whole page, and as a phone first shows it. */
    private fun flow(method: String, name: String, dark: Boolean) {
        val groups = mapOf("query" to GroupState.On, "explore" to GroupState.On, "status" to GroupState.On)
        show(dark) {
            PluginSetupScreen(
                PluginsState.Loaded(StoreFixtures.withPrometheus()), "prometheus", "i-prometheus", groups, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {},
                setup = SetupFields(listed),
            )
        }
        rule.node(PluginSetupTags.method(method)).performClick()
        if (method == "endpoint") {
            rule.waitForIdle()
            rule.node(PluginActionTags.field("secret_id")).performClick()
            rule.waitForIdle()
            rule.node(EndpointPickerTags.option("s-office")).performClick()
        }
        saveScreen("flow-$name-" + if (dark) "dark" else "light")
    }

    @Test @Config(qualifiers = WHOLE) fun flowPublic() = flow("url", "public-whole", false)
    @Test @Config(qualifiers = WHOLE) fun flowPublicDark() = flow("url", "public-whole", true)
    @Test @Config(qualifiers = WHOLE) fun flowEndpoint() = flow("endpoint", "endpoint-whole", false)
    @Test @Config(qualifiers = WHOLE) fun flowEndpointDark() = flow("endpoint", "endpoint-whole", true)
    @Test fun flowPublicPhone() = flow("url", "public", false)
    @Test fun flowPublicPhoneDark() = flow("url", "public", true)
    @Test fun flowEndpointPhone() = flow("endpoint", "endpoint", false)
    @Test fun flowEndpointPhoneDark() = flow("endpoint", "endpoint", true)

    private val several = PluginsState.Loaded(StoreFixtures.several())

    private companion object {
        const val WHOLE = "w411dp-h1780dp-xhdpi"
        const val TALL = "w411dp-h2400dp-xhdpi"
    }
}
