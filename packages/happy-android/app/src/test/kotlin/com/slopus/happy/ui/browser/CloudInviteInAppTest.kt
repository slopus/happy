package com.slopus.happy.ui.browser

import android.app.Application
import android.content.Intent
import androidx.compose.material3.Text
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performTouchInput
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.CloudInvite
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.BrowserRoute
import com.slopus.happy.ui.artifacts.browserRoute
import com.slopus.happy.ui.artifacts.openBrowser
import com.slopus.happy.ui.chat.MarkdownTags
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinkEffect
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.CloudInviteRoute
import com.slopus.happy.ui.connection.CloudInvites
import com.slopus.happy.ui.gates.openUrl
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A Happy Cloud invite met inside the app (contract v2 §4): a tap in a
 * chat or in guest content, the link menu's browsers, a page's navigation
 * in the in-app browser, a window a page opens. It goes to its invite
 * screen by the path a link from outside takes, in memory, and to nothing
 * else: no in-app browser route (which is saved with the back stack), no
 * Custom Tab, no other app, no page load.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudInviteInAppTest {
    @get:Rule
    val rule = createComposeRule()

    private val token = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde"
    private val invite = CloudInvite(token)

    /** Both forms, and the web one decorated on its way, as links get. */
    private val forms = listOf(
        "https://acme.happybases.com/join#$token",
        "https://join.happy.engineering/#$token",
        "https://happybases.com/join#$token",
        "happy://cloud/join#$token",
        "https://happybases.com/join?utm_source=chat&fbclid=x#$token",
        "HTTPS://HappyBases.com/join#$token",
    )
    private val app: Application = ApplicationProvider.getApplicationContext()

    @After
    fun tearDown() {
        DeepLinks.pending.value?.let(DeepLinks::consume)
        CloudInvites.take()
    }

    /** The invite is waiting for its screen, as one from outside would be; taken, for the next check. */
    private fun assertOffered(what: String, link: CloudInviteLink = invite) {
        assertEquals(what, DeepLink.CloudServerInvite(link), DeepLinks.pending.value)
        DeepLinks.consume(DeepLinks.pending.value!!)
    }

    private fun assertNothingStarted(what: String) = assertNull(what, shadowOf(app).nextStartedActivity)

    private class Went {
        val browsed = mutableListOf<String>()
        val system = mutableListOf<String>()
        val app = mutableListOf<String>()
    }

    private fun agent(went: Went) = LinkOpener.agent(app, "Studio", dark = false, app = { url -> went.app += url; false }) { went.browsed += it }

    private fun legacy(went: Went) = LinkOpener.legacy(
        app,
        object : UriHandler {
            override fun openUri(uri: String) {
                went.system += uri
            }
        },
        app = { url -> went.app += url; false },
    )

    /** A tap, and the link menu's in-app and outside browsers, on an agent connection and on a Happy account alike. */
    @Test
    fun everyWayALinkOpensTakesAnInviteToItsScreen() {
        for ((mode, make) in listOf<Pair<String, (Went) -> LinkOpener>>("agent" to ::agent, "legacy" to ::legacy)) {
            val went = Went()
            val opener = make(went)
            for (form in forms) {
                val shown = form.replace(token, "…")
                for ((way, open) in listOf<Pair<String, (String) -> Unit>>("tap" to opener::open, "in the app" to opener::openInApp, "outside" to opener::openExternal)) {
                    open(form)
                    assertOffered("$mode, $way: $shown")
                    assertNothingStarted("$mode, $way: $shown")
                }
            }
            // At the invite's address with no usable token: its screen still, to say so, and no browser.
            opener.open("https://happybases.com/join#short")
            assertOffered("$mode: malformed", CloudInviteLink.Malformed)
            opener.openInApp("happy://cloud/join#$token#$token")
            assertOffered("$mode: doubled", CloudInviteLink.Malformed)
            assertEquals("$mode: no browser, no system handler, and the app's own links weren't even asked", emptyList<String>(), went.browsed + went.system + went.app)
            assertNothingStarted(mode)
        }
    }

    /** What isn't an invite opens as any page does: the web host's picker, a server's web app, any other page, in the phone's browser on a tap and the in-app browser when asked. */
    @Test
    fun otherLinksOpenAsBefore() {
        val went = Went()
        val opener = agent(went)
        val others = listOf("https://happybases.com/", "https://acme.happybases.com/#$token", "https://happybases.com/join/#$token", "https://example.com/join#$token")
        others.forEach(opener::open)
        assertEquals(others.toSet(), others.map { shadowOf(app).nextStartedActivity?.dataString }.toSet())
        others.forEach(opener::openInApp)
        assertEquals(others, went.browsed)
        assertNull(DeepLinks.pending.value)
    }

    /** A link in a chat's Markdown, tapped: the whole path from the touch. */
    @Test
    fun aTapOnAnInviteInAChatOpensItsScreenAndNoBrowser() {
        val went = Went()
        val blocks = parseMarkdown("[join our server](https://happybases.com/join#$token) and some more words after it")
        rule.setHappyContent { ProvideLinks(agent(went)) { MarkdownView(blocks) } }
        rule.node(MarkdownTags.TEXT).performTouchInput { click(Offset(30f, 30f)) }
        rule.waitForIdle()
        assertOffered("tapped")
        assertEquals(emptyList<String>(), went.browsed)
        assertNothingStarted("tapped")
    }

    /** The app's other ways out (the phone's browser, a Custom Tab, onboarding's links) take none either. */
    @Test
    fun noOtherAppIsHandedAnInvite() {
        for (form in forms) {
            assertTrue(openOutside(app, form))
            assertOffered("outside")
            openCustomTab(app, form, dark = false)
            assertOffered("custom tab")
            openUrl(app, form)
            assertOffered("onboarding")
        }
        assertNothingStarted("an invite")
        // Anything else still leaves.
        openOutside(app, "https://example.com/")
        val started = shadowOf(app).nextStartedActivity
        assertNotNull(started)
        assertEquals(Intent.ACTION_VIEW, started.action)
        assertEquals("https://example.com/", started.dataString)
    }

    private lateinit var nav: NavHostController

    /**
     * The in-app browser's route is saved with the back stack, so none is
     * ever made for an invite: asked to browse to one, the app shows its
     * invite screen, with the token in its in-memory inbox and in no
     * route's arguments.
     */
    @Test
    fun noBrowserRouteIsMadeForAnInvite() {
        assertEquals(BrowserRoute("c1", "https://example.com/", "a1"), browserRoute("c1", "https://example.com/", "a1"))
        assertNull(DeepLinks.pending.value)
        for (form in forms) {
            assertNull(browserRoute("c1", form, "a1"))
            assertOffered("route")
        }

        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> { Text("home") }
                composable<BrowserRoute> { Text("browser") }
                composable<CloudInviteRoute> { Text("invite") }
            }
            DeepLinkEffect(nav, signedIn = true, cloudInvites = true)
        }
        fun arguments() = nav.currentBackStack.value.joinToString { entry -> entry.arguments?.also { it.keySet() }.toString() }
        // A page is a route, its address in the route's arguments: what an invite's must never be.
        rule.runOnUiThread { nav.openBrowser("c1", "https://example.com/a-page-marker", "a1") }
        rule.waitForIdle()
        assertTrue(nav.currentBackStackEntry?.destination?.hasRoute<BrowserRoute>() == true)
        assertTrue(arguments(), "a-page-marker" in arguments())

        for (form in forms) {
            // From the page that is up, as a link it shows would ask.
            rule.runOnUiThread { nav.openBrowser("c1", form, "a1") }
            rule.waitForIdle()
            assertTrue("at the invite", nav.currentBackStackEntry?.destination?.hasRoute<CloudInviteRoute>() == true)
            assertEquals("one browser page, the one that was up", 1, nav.currentBackStack.value.count { it.destination.hasRoute<BrowserRoute>() })
            assertTrue("the token is in no route", token !in arguments() && "join" !in arguments())
            assertEquals(invite, CloudInvites.take())
            rule.runOnUiThread { nav.popBackStack() }
            rule.waitForIdle()
        }
    }

    /**
     * A page's own navigation to an invite is never loaded, in any frame.
     * Followed by the person in the page itself it opens the invite
     * screen; a frame's or a script's opens nothing. Other addresses are
     * the page's own business.
     */
    @Test
    fun aPageNeverLoadsAnInvite() {
        for (form in forms + "https://happybases.com/join#short" + "https://happybases.com/join") {
            val link = CloudInviteLink.of(form)!!
            assertTrue(cloudInviteNavigation(form) { true })
            assertOffered("followed", link)
            assertTrue("not loaded either", cloudInviteNavigation(form) { false })
            assertNull("and nothing opens", DeepLinks.pending.value)
        }
        for (other in listOf("https://happybases.com/", "https://acme.happybases.com/#$token", "https://example.com/", "about:blank")) {
            assertEquals(false, cloudInviteNavigation(other) { error("not asked") })
        }
        assertNull(DeepLinks.pending.value)
    }

    private val sources = File("src/main/kotlin").walkTopDown().filter { it.extension == "kt" }.toList()

    /** The route is made in one place, the one that makes none for an invite. */
    @Test
    fun theBrowserRouteIsOnlyMadeByItsGuardedMaker() {
        val made = sources.flatMap { file ->
            file.readLines().mapIndexedNotNull { index, line ->
                if (Regex("""\bBrowserRoute\(""").containsMatchIn(line) && "data class BrowserRoute(" !in line) "${file.name}:${index + 1}: ${line.trim()}" else null
            }
        }
        assertEquals(made.joinToString("\n"), 1, made.size)
        assertTrue(made.single(), made.single().startsWith("ArtifactRoutes.kt") && "if (DeepLinks.offerCloudInvite(url)) null else BrowserRoute(" in made.single())
    }

    /** Every page the app shows asks about an invite before it decides anything else about a navigation, and nothing is loaded by address unasked. */
    @Test
    fun everyWebViewAsksAboutAnInviteFirst() {
        var clients = 0
        for (file in sources) {
            val lines = file.readLines()
            lines.forEachIndexed { index, line ->
                if ("override fun shouldOverrideUrlLoading(" !in line) return@forEachIndexed
                // A page that follows no navigation at all (the 3D model viewer) never loads an invite either.
                if (line.trimEnd().endsWith("): Boolean = true")) return@forEachIndexed
                clients++
                // The first thing decided after an in-page address, which has nothing to fetch.
                val body = lines.drop(index + 1).take(6).joinToString("\n")
                assertTrue("${file.name}:${index + 1}\n$body", "cloudInviteNavigation(url)" in body || "DeepLinks.offerCloudInvite(url)" in body)
            }
        }
        assertEquals("the in-app browser, the window a page opens, a widget's page and the onboarding's video", 4, clients)
        val state = sources.single { it.name == "BrowserState.kt" }.readText()
        val load = state.substringAfter("internal fun load(url: String, view: WebView) {").substringBefore("view.loadUrl(url)")
        assertTrue(load, "if (DeepLinks.offerCloudInvite(url)) return" in load)
    }
}
