package com.slopus.happy.ui.browser

import android.net.Uri
import android.webkit.WebView
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.slopus.happy.ui.browser.BrowserAppMode.Sides
import kotlinx.serialization.json.JsonPrimitive

/** One-way layout information for a Space. Never installs a message listener or a JavaScript interface. */
class SpaceInsets internal constructor(initial: Sides) {
    internal var documentRefused: (Int) -> Unit = {}
    internal var sides = initial
        private set
    private var view: WebView? = null
    private var origin = ""
    private var start: ScriptHandler? = null
    private var sandbox: ScriptHandler? = null

    internal fun layout(next: Sides) {
        if (next == sides) return
        sides = next
        val web = view ?: return
        register(web)
        loaded(web)
    }

    internal fun prepare(web: WebView, url: String) {
        view = web
        origin = Uri.parse(url).let { "${it.scheme}://${it.authority}" }
        web.settings.setSupportZoom(false)
        web.settings.builtInZoomControls = false
        web.settings.setGeolocationEnabled(false)
        web.settings.javaScriptCanOpenWindowsAutomatically = false
        // WebView has no peer-connection setting. Install this before any app script in every frame
        // of this dedicated profile, including opaque sandboxed documents. No native object is exposed.
        sandbox = WebViewCompat.addDocumentStartJavaScript(web, RESTRICT_PEERS, setOf("*"))
        register(web)
    }

    private fun register(web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        start?.remove()
        // A CSP-sandboxed document has an opaque origin. Scope by the dedicated WebView, main frame
        // and exact synthetic location instead. Only numeric lengths cross into this page.
        start = WebViewCompat.addDocumentStartJavaScript(web, script(origin, sides), setOf("*"))
    }

    internal fun loaded(web: WebView) {
        if (view === web) web.evaluateJavascript(script(origin, sides), null)
    }

    internal fun released(web: WebView) {
        if (view !== web) return
        start?.remove()
        start = null
        sandbox?.remove()
        sandbox = null
        view = null
    }

    internal companion object {
        const val RESTRICT_PEERS = """(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
    try { Object.defineProperty(window, name, {value: undefined, writable: false, configurable: false}); } catch (_) {}
  }
})()"""

        private fun length(value: Float) = if (value.isFinite() && value > 0f) value else 0f

        /** At document start the parser may not have created the root yet. The observer runs before paint. */
        fun script(origin: String, sides: Sides): String {
            val (top, right, bottom, left) = sides
            return """(() => {
  if (window !== window.top || location.protocol + '//' + location.host !== ${JsonPrimitive(origin)}) return;
  const next = {top:${length(top)},right:${length(right)},bottom:${length(bottom)},left:${length(left)}};
  const apply = (root) => {
    const previous = window.__happySpaceInsets;
    const changed = previous && Object.keys(next).some(side => previous[side] !== next[side]);
    for (const side of Object.keys(next)) root.style.setProperty('--happy-inset-' + side, next[side] + 'px');
    window.__happySpaceInsets = next;
    if (changed) window.dispatchEvent(new CustomEvent('happy:insetschange', {detail: {...next}}));
  };
  if (document.documentElement) apply(document.documentElement);
  else new MutationObserver((_, watch) => {
    if (!document.documentElement) return;
    watch.disconnect();
    apply(document.documentElement);
  }).observe(document, {childList: true});
})()"""
        }
    }
}
