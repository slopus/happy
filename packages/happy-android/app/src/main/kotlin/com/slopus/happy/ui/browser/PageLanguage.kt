package com.slopus.happy.ui.browser

import android.net.Uri
import android.webkit.WebView
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.serialization.json.JsonPrimitive

/**
 * Tells an HTML artifact's or a Space's page the app's language, which the
 * page translates itself into: `data-happy-language` on its root before its
 * first script runs, and `happy:languagechange` on `window` when it changes
 * under the page, with no reload. Never `<html lang>`, which is the page's
 * own. One-way, as [SpaceInsets] is: no message listener or JavaScript
 * interface, and only the page's own origin and main frame.
 *
 * A WebView without document-start scripts hears it once the page is on
 * screen ([loaded]). Its first scripts found no attribute, so that one is
 * told as a change too, and a page that listens draws itself again.
 */
internal class PageLanguage(initial: String) {
    var language = initial
        private set
    private var view: WebView? = null
    private var origin = ""
    private var start: ScriptHandler? = null

    /** The app is in [next] now. */
    fun update(next: String) {
        if (next == language) return
        language = next
        val web = view ?: return
        // The next document starts with it, and the one shown takes it now.
        register(web)
        loaded(web)
    }

    /** [web], new and untouched, is about to load the page at [url]. */
    fun prepare(web: WebView, url: String) {
        view = web
        origin = Uri.parse(url).let { "${it.scheme}://${it.authority}" }
        register(web)
    }

    private fun register(web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        start?.remove()
        start = runCatching { WebViewCompat.addDocumentStartJavaScript(web, script(origin, language), setOf(origin)) }.getOrNull()
    }

    /** A document has started or finished: the script again, which does nothing where the page has the language. */
    fun loaded(web: WebView) {
        if (view === web) web.evaluateJavascript(script(origin, language), null)
    }

    fun released(web: WebView) {
        if (view !== web) return
        start?.remove()
        start = null
        view = null
    }

    companion object {
        const val ATTRIBUTE = "data-happy-language"
        const val CHANGED = "happy:languagechange"

        /**
         * At document start nobody listens yet, so the event of the first
         * set is heard only by a page that was already running. The parser
         * may not have made the root then: the observer runs before the
         * page's first script.
         */
        fun script(origin: String, language: String): String = """(() => {
  if (window !== window.top || location.protocol + '//' + location.host !== ${JsonPrimitive(origin)}) return;
  const language = ${JsonPrimitive(language)};
  const apply = (root) => {
    if (root.getAttribute('$ATTRIBUTE') === language) return;
    root.setAttribute('$ATTRIBUTE', language);
    window.dispatchEvent(new CustomEvent('$CHANGED', {detail: {language}}));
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
