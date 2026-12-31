package com.slopus.happy.ui.browser

import android.graphics.Bitmap
import android.os.Looper
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.ArtifactActions
import com.slopus.happy.ui.artifacts.ArtifactScreen
import com.slopus.happy.ui.artifacts.ArtifactUi
import com.slopus.happy.ui.components.ConnectionWaitTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.IOException
import java.time.Duration

/**
 * An artifact's page whose connection fails: never the error page, tried
 * again by itself for as long as it shows, and left alone once it does. The
 * WebView is Robolectric's, which loads nothing: the test says what it would.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ArtifactRetryTest {
    @get:Rule val rule = createComposeRule()

    private val address = "http://a1.happy-artifact.invalid/index.html"
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry.createUnsafe(this)
        override val lifecycle: Lifecycle get() = registry
    }

    private val client = AgentClient(
        object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) =
                TransportResponse(404, body = ByteArray(0))
            override suspend fun close() {}
        },
        "token",
    )

    /** Time passes for the effects (the main looper's) and for Compose alike. */
    private fun pass(millis: Long) {
        // In steps, each saying what state changed: Compose's own teller of it lives only through a process's first test.
        var left = millis
        while (left > 0) {
            Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idle()
            val step = minOf(left, 100)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(step))
            left -= step
        }
        rule.mainClock.advanceTimeBy(millis)
        rule.waitForIdle()
    }

    /** A page under way in a WebView, its retries running. */
    private fun opened(proxies: MutableList<Boolean> = mutableListOf()): BrowserState {
        val state = BrowserState()
        state.persistent = true
        owner.registry.currentState = Lifecycle.State.RESUMED
        rule.setHappyContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                KeepsTrying(state) { proxies += it }
                // As [BrowserView]: the page's proxy opened again brings a new WebView.
                LaunchedEffect(state.reopens) {
                    if (state.reopens == 0) return@LaunchedEffect
                    val view = WebView(ApplicationProvider.getApplicationContext())
                    state.web = view
                    state.load(state.opening()!!, view)
                }
            }
        }
        rule.runOnIdle {
            state.page = BrowserPage(address, BrowserProxy.Scope.Artifact(client, ArtifactSource.Catalog("a1"), 1, BrowserPolicy.Authority.of(address)!!, network = null), "a1")
            val view = WebView(ApplicationProvider.getApplicationContext())
            state.web = view
            state.load(address, view)
        }
        return state
    }

    /** As WebView tells a load that never got an answer: the error, then its own error document. */
    private fun BrowserState.refuse(net: String = "net::ERR_TUNNEL_CONNECTION_FAILED") {
        failed(WebViewClient.ERROR_CONNECT, net, address)
        started(address)
        drawn()
        finished()
    }

    private fun BrowserState.open() {
        started(address)
        drawn()
        finished()
    }

    @Test fun itIsTriedAgainAtThePaceWithoutEndAndOpens() {
        val state = opened()
        assertEquals(1, state.loads)
        val waits = listOf(1_000L, 2_000L, 4_000L, 8_000L) + List(40) { 12_000L }
        for ((index, wait) in waits.withIndex()) {
            rule.runOnIdle { state.refuse(if (index % 2 == 0) "net::ERR_TUNNEL_CONNECTION_FAILED" else "net::ERR_NETWORK_CHANGED") }
            assertTrue(state.awaiting != null)
            assertFalse(state.loading)
            pass(wait - 20)
            assertEquals("not before $wait", index + 1, state.loads)
            pass(40)
            assertEquals("at $wait", index + 2, state.loads)
            assertTrue(state.loading)
            // One at a time: nothing more while it is under way, and the wait stays up through it.
            pass(20_000)
            assertEquals(index + 2, state.loads)
            assertTrue(state.awaiting != null)
        }
        rule.runOnIdle { state.open() }
        assertNull(state.awaiting)
        assertNull(state.problem)
        pass(600_000)
        assertEquals("a page that shows is left alone", waits.size + 1, state.loads)
    }

    @Test fun aTryNobodyAnswersMakesWayForAnother() {
        val state = opened()
        val first = state.web
        pass(3_000)
        assertNull(state.awaiting)
        // Slow, it says so and goes on.
        pass(1_100)
        assertEquals(BrowserProblem.TimedOut, state.awaiting)
        assertTrue(state.loading)
        pass(25_800)
        assertEquals(1, state.loads)
        pass(1_300)
        assertEquals(2, state.loads)
        // Longer each time, so a link that slow gets there: 60 s, then 120.
        pass(58_000)
        assertEquals(2, state.loads)
        pass(4_200)
        assertEquals(3, state.loads)
        pass(118_000)
        assertEquals(3, state.loads)
        pass(6_500)
        assertEquals(4, state.loads)
        // The third in a row starts from nothing.
        assertNotSame(first, state.web)
        // The late words of the ones before end nothing.
        rule.runOnIdle { state.finished() }
        assertTrue(state.awaiting != null)
        rule.runOnIdle { state.open() }
        assertNull(state.awaiting)
        pass(600_000)
        assertEquals(4, state.loads)
    }

    @Test fun failuresInARowOpenThePagesProxyAgainButNeverOnceItHasShown() {
        val state = opened()
        repeat(BrowserState.REBUILD_EVERY - 1) { rule.runOnIdle { state.refuse() }; pass(12_100) }
        assertEquals(0, state.reopens)
        rule.runOnIdle { state.refuse() }
        pass(12_100)
        assertEquals(1, state.reopens)
        rule.runOnIdle { state.open() }
        // A link inside it that fails keeps the page's history and storage.
        repeat(BrowserState.REBUILD_EVERY * 2) { rule.runOnIdle { state.refuse() }; pass(12_100) }
        assertEquals(1, state.reopens)
    }

    @Test fun offScreenNothingIsTriedAndOnReturnAtOnce() {
        val state = opened()
        repeat(6) {
            rule.runOnIdle { state.refuse() }
            pass(12_100)
        }
        rule.runOnIdle { state.refuse() }
        val before = state.loads
        owner.registry.currentState = Lifecycle.State.CREATED
        pass(3_600_000)
        assertEquals(before, state.loads)
        owner.registry.currentState = Lifecycle.State.RESUMED
        pass(BrowserState.SETTLE_MILLIS + 20)
        assertEquals(before + 1, state.loads)
        // Quick again from there.
        rule.runOnIdle { state.refuse() }
        pass(1_020)
        assertEquals(before + 2, state.loads)
    }

    @Test fun aLoadStillWaitingWhenTheScreenGoesOffStartsAnewOnReturn() {
        val state = opened()
        owner.registry.currentState = Lifecycle.State.CREATED
        assertFalse(state.loading)
        // WebView says the dropped load finished: it is no page.
        rule.runOnIdle { state.finished() }
        pass(60_000)
        assertEquals(1, state.loads)
        owner.registry.currentState = Lifecycle.State.RESUMED
        pass(BrowserState.SETTLE_MILLIS + 20)
        assertEquals(2, state.loads)
        assertEquals(address, shadowOf(state.web).lastLoadedUrl)
        rule.runOnIdle { state.open() }
        assertNull(state.awaiting)
    }

    @Test fun theLinksReturnTriesAtOnceEvenInPlaceOfAHungTry() {
        val state = opened()
        rule.runOnIdle { state.linkChanged(BrowserLink.NoNetwork) }
        repeat(5) {
            rule.runOnIdle { state.refuse() }
            pass(12_100)
        }
        val before = state.loads
        assertTrue(state.loading)
        rule.runOnIdle { state.linkChanged(BrowserLink.Online) }
        pass(BrowserState.SETTLE_MILLIS + 20)
        assertEquals(before + 1, state.loads)
        // The dropped one's end isn't this one's.
        rule.runOnIdle { state.finished() }
        assertTrue(state.awaiting != null)
        rule.runOnIdle { state.open() }
        assertNull(state.awaiting)
    }

    @Test fun aPageThatShowsOutlivesItsConnection() {
        val state = opened()
        // Drawn, its pictures still coming.
        rule.runOnIdle { state.started(address); state.drawn() }
        rule.runOnIdle { state.linkChanged(BrowserLink.NoNetwork); state.offline() }
        assertNull(state.awaiting)
        rule.runOnIdle { state.finished(); state.linkChanged(null); state.linkChanged(BrowserLink.Online) }
        owner.registry.currentState = Lifecycle.State.CREATED
        pass(60_000)
        owner.registry.currentState = Lifecycle.State.RESUMED
        pass(60_000)
        assertNull(state.awaiting)
        assertNull(state.problem)
        assertEquals(1, state.loads)
    }

    @Test fun anAnswerEndsTheWaitingOnItsErrorPage() {
        val state = opened()
        rule.runOnIdle { state.refuse() }
        pass(1_020)
        rule.runOnIdle { state.answered(404, null, hasBody = false, reason = null, address = address) }
        assertNull(state.awaiting)
        assertEquals(BrowserProblem.Http(404), state.problem)
        pass(600_000)
        assertEquals(2, state.loads)
        // Try Again is the person's there.
        rule.runOnIdle { state.retry() }
        assertEquals(3, state.loads)
    }

    @Test fun theComputersPassingStatusIsNotThePage() {
        val state = opened()
        for (status in listOf(429, 500, 502, 503, 504)) {
            rule.runOnIdle { state.answered(status, null, hasBody = true, reason = null, address = address); state.started(address); state.finished() }
            assertEquals(BrowserProblem.Http(status), state.awaiting)
            pass(12_100)
        }
        assertEquals(6, state.loads)
        // Its no is the page's own, as before.
        rule.runOnIdle { state.answered(403, null, hasBody = true, reason = null, address = address) }
        assertNull(state.problem)
    }

    @Test fun aStoppedProxyIsSaidToWhatReconnectsIt() {
        val proxies = mutableListOf<Boolean>()
        val state = opened(proxies)
        rule.runOnIdle { state.refuse("net::ERR_PROXY_CONNECTION_FAILED") }
        pass(1_020)
        rule.runOnIdle { state.refuse() }
        pass(2_020)
        assertEquals(listOf(true, false), proxies)
    }

    private fun shot(name: String) {
        val dir = File("build/artifact-screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun waits(name: String, dark: Boolean, status: AgentLinkStatus?, words: String) {
        var asks = 0
        var ui by mutableStateOf<ArtifactUi>(ArtifactUi.Page { asks++; throw IOException("no way through") })
        rule.setHappyContent(dark) { ArtifactScreen("Weekly report", ui, null, "Studio", ArtifactActions(onBack = {}), agentStatus = status) }
        pass(500)
        // A blip is only loading.
        rule.onAllNodesWithTag(ConnectionWaitTags.WORDS, useUnmergedTree = true).assertCountEquals(0)
        repeat(30) {
            pass(4_000)
            rule.onAllNodesWithTag(BrowserTags.ERROR, useUnmergedTree = true).assertCountEquals(0)
            rule.onAllNodesWithTag(BrowserTags.RETRY, useUnmergedTree = true).assertCountEquals(0)
        }
        assertTrue("$asks", asks >= 12)
        rule.node(ConnectionWaitTags.WORDS).assertTextEquals(words)
        shot(name)
        // Reading the artifact itself waits the same way.
        ui = ArtifactUi.Loading
        pass(10_000)
        rule.onAllNodesWithTag(ConnectionWaitTags.WORDS, useUnmergedTree = true).assertCountEquals(0)
        ui = ArtifactUi.Waiting
        pass(4_000)
        rule.node(ConnectionWaitTags.WORDS).assertTextEquals(words)
        shot("$name-reading")
    }

    @Test fun thePageWaitsForTheNetwork() = waits("artifact-waiting-network", dark = false, status = null, words = "Waiting for network…")

    @Test fun thePageConnects() = waits("artifact-connecting", dark = true, status = AgentLinkStatus.Connected, words = "Connecting…")
}
