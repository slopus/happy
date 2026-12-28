package com.slopus.happy.ui.browser

import android.content.Context
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.browser.BrowserNetwork
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

/**
 * The language a page is told. What the script does in a page, on a real
 * WebView, is `BrowserWebViewDeviceTest`'s; Robolectric's has no
 * document-start scripts, so here it is the fallback that is seen.
 */
@RunWith(AndroidJUnit4::class)
class PageLanguageTest {
    private val origin = "http://a1.happy-artifact.invalid"

    private object Nowhere : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) = TransportResponse(404)
        override suspend fun close() {}
    }

    @Test fun theScriptSetsTheAttributeThenTellsTheMainFrameOfItsOwnOrigin() {
        val script = PageLanguage.script(origin, "zh-Hans")
        assertTrue(script.contains("const language = \"zh-Hans\";"))
        assertTrue(script.contains("window !== window.top"))
        assertTrue(script.contains("!== \"$origin\") return;"))
        assertTrue(script.indexOf("root.setAttribute('data-happy-language', language)") in 1 until script.indexOf("new CustomEvent('happy:languagechange', {detail: {language}})"))
        assertFalse("<html lang> is the page's", Regex("""\.lang\b|'lang'""").containsMatchIn(script))
        assertFalse(script.contains("postMessage"))
    }

    @Test fun aRunningPageIsToldOnceOfEachChangeAndNoneOnceItsViewIsGone() {
        val web = WebView(ApplicationProvider.getApplicationContext<Context>())
        val shadow = shadowOf(web)
        val page = PageLanguage("en")
        page.update("de")
        assertNull("no page yet", shadow.lastEvaluatedJavascript)
        page.prepare(web, "$origin/index.html")
        page.loaded(web)
        assertEquals(PageLanguage.script(origin, "de"), shadow.lastEvaluatedJavascript)
        page.update("ja")
        assertEquals(PageLanguage.script(origin, "ja"), shadow.lastEvaluatedJavascript)
        page.released(web)
        page.update("fr")
        page.loaded(web)
        assertEquals(PageLanguage.script(origin, "ja"), shadow.lastEvaluatedJavascript)
    }

    @Test fun onlyBundledPagesHearIt() {
        val client = AgentClient(Nowhere, "token")
        val space = Space("lunchballot0000000000001", "html", "Ballot", "user", "revision", 1, 2)
        val bundle = SpacePage(space, true, 2, space.title, setOf("index.html"))
        assertTrue(BrowserPage.artifact({ BrowserProxy.Scope.Artifact(client, "a", 1, it, network = null) }, "a", "index.html").hearsLanguage)
        assertTrue(BrowserPage.artifact({ BrowserProxy.Scope.Space(client, it, bundle) }, space.id, "index.html").hearsLanguage)
        val live = "https://board.example.com/"
        assertFalse(BrowserPage(live, BrowserProxy.Scope.Live(client, "a", BrowserPolicy.Authority.of(live)!!), "a").hearsLanguage)
        assertFalse(BrowserPage(live, BrowserProxy.Scope.Web(client) { BrowserNetwork.workspace("w") }).hearsLanguage)
    }
}
