package com.slopus.happy.ui.connection

import android.annotation.SuppressLint
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import com.slopus.happy.ui.browser.cloudInviteNavigation
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.analytics.Control
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.WindowDialog
import com.slopus.happy.ui.components.themedWebView
import com.slopus.happy.ui.conversation.ConversationMediaSpec
import com.slopus.happy.ui.theme.HappyTheme

object ChatYouTubeTags {
    const val EMBED = "onboarding-chat-youtube"
    const val THUMBNAIL = "onboarding-chat-youtube-thumbnail"
    const val FULLSCREEN = "onboarding-chat-youtube-fullscreen"
}

/**
 * A YouTube video in the transcript: YouTube's own embedded player ([ChatAttachment.YouTube.embed]) in a web view at
 * its tile's box, a video tile's corners and hairline around it and nothing of ours over it, so its title, channel,
 * red play button and logo are YouTube's as it draws them. Until the page has loaded, YouTube's still
 * ([ChatAttachment.YouTube.thumbnail]) is in the same box, cropped to it, so nothing moves.
 *
 * - Play plays inline; the player's fullscreen button takes it full screen ([WebChromeClient.onShowCustomView]), over
 *   everything on black, and back (or the button again) brings it back.
 * - What the player opens (its logo, its title, a "Watch on YouTube") opens in a Custom Tab, never in the tile.
 * - The player reporting an error (embedding off, the video gone), or a web view this phone can't make, is [onFailed]:
 *   the message then shows the video's link as any link's row.
 */
@Composable
internal fun ChatYouTubeEmbed(video: ChatAttachment.Video, youtube: ChatAttachment.YouTube, onFailed: () -> Unit, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(ConversationMediaSpec.radius)
    val failed by rememberUpdatedState(onFailed)
    var loaded by remember(youtube) { mutableStateOf(false) }
    // Told once a player: it says it plays again after each pause, seek and wait.
    val played = remember(youtube) { booleanArrayOf(false) }
    var fullscreen by remember { mutableStateOf<Pair<View, WebChromeClient.CustomViewCallback>?>(null) }
    val label = video.title ?: "YouTube"
    Box(
        modifier
            .testTag(ChatYouTubeTags.EMBED)
            .clip(shape)
            .background(Color.Black)
            .border(ConversationMediaSpec.outline, colors.divider, shape)
            .semantics { contentDescription = label },
    ) {
        val context = LocalContext.current
        val dark = colors.dark
        val web = remember(youtube) {
            try {
                youTubeWebView(context, dark, youtube, onLoaded = { loaded = true }, onFailed = { failed() }, onPlay = {
                    if (!played[0]) {
                        played[0] = true
                        chatControl(Control.ChatPlayVideo)
                    }
                }, onOpen = { chatControl(Control.ChatOpenLink); openCustomTab(context, it, dark) }) { view, callback ->
                    fullscreen = if (view == null) null else view to callback!!
                }
            } catch (_: Exception) {
                // No WebView on this phone (none installed, or one being updated): the link instead.
                null
            }
        }
        if (web == null) {
            DisposableEffect(Unit) {
                failed()
                onDispose {}
            }
            return@Box
        }
        DisposableEffect(web) { onDispose { web.destroy() } }
        AndroidView(factory = { web }, modifier = Modifier.fillMaxSize().alpha(if (loaded) 1f else 0f))
        if (!loaded) {
            RemoteImage(
                model = youtube.thumbnail,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().testTag(ChatYouTubeTags.THUMBNAIL),
            )
        }
    }
    fullscreen?.let { (view, callback) -> ChatYouTubeFullscreen(view) { callback.onCustomViewHidden() } }
}

/** The player's own fullscreen view, over everything on black; back leaves it, as the player's button does. */
@Composable
private fun ChatYouTubeFullscreen(view: View, onLeave: () -> Unit) {
    WindowDialog(onDismissRequest = onLeave, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onLeave)
        AndroidView(
            factory = { (view.parent as? ViewGroup)?.removeView(view); view },
            modifier = Modifier.fillMaxSize().background(Color.Black).testTag(ChatYouTubeTags.FULLSCREEN),
        )
    }
}

/** How long after its page has loaded the player is shown though it never said it was ready. */
private const val READY_FALLBACK_MS = 2_500L

/** Where the player's page says it comes from: YouTube's embeds want a page's origin to play. */
internal const val YOUTUBE_ORIGIN = "https://happy.engineering"

/**
 * The page that holds YouTube's player: its iframe, exactly the embed's URL with the IFrame API's own `enablejsapi`
 * and `origin`, so the player says when it is ready (its still goes) and when it fails (the link instead).
 */
internal fun youTubePage(youtube: ChatAttachment.YouTube): String {
    val src = youtube.embed + "&enablejsapi=1&origin=" + java.net.URLEncoder.encode(YOUTUBE_ORIGIN, "UTF-8")
    return """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style></head>
<body><iframe id="player" src="$src" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
<script>function onYouTubeIframeAPIReady(){new YT.Player('player',{events:{onReady:function(){HappyYouTube.ready()},onStateChange:function(e){if(e.data===1)HappyYouTube.playing()},onError:function(e){HappyYouTube.failed(String(e.data))}}})}</script>
<script src="https://www.youtube.com/iframe_api"></script></body></html>"""
}

/**
 * A web view holding [youtube]'s player: JavaScript on (the player is a script), media played without a gesture of
 * ours, one window (what the player opens comes to [onOpen]), its fullscreen through [onFullscreen] (null to leave).
 */
@SuppressLint("SetJavaScriptEnabled")
private fun youTubeWebView(
    context: android.content.Context,
    dark: Boolean,
    youtube: ChatAttachment.YouTube,
    onLoaded: () -> Unit,
    onFailed: () -> Unit,
    onPlay: () -> Unit,
    onOpen: (String) -> Unit,
    onFullscreen: (View?, WebChromeClient.CustomViewCallback?) -> Unit,
): WebView = themedWebView(context, Color.Black, dark) {
    settings.javaScriptEnabled = true
    settings.domStorageEnabled = true
    settings.mediaPlaybackRequiresUserGesture = false
    settings.setSupportMultipleWindows(false)
    settings.allowFileAccess = false
    val main = android.os.Handler(android.os.Looper.getMainLooper())
    addJavascriptInterface(
        object {
            @JavascriptInterface fun ready() {
                main.post(onLoaded)
            }

            @JavascriptInterface fun playing() {
                main.post(onPlay)
            }

            @JavascriptInterface fun failed(@Suppress("UNUSED_PARAMETER") code: String) {
                main.post(onFailed)
            }
        },
        "HappyYouTube",
    )
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            // An invite opens its own screen where a tap led there, and is never loaded, in the player's frame either.
            if (cloudInviteNavigation(url) { request.isForMainFrame && (request.hasGesture() || request.isRedirect) }) return true
            // The player's page itself loads; anything it opens in the page's place (its logo, its title) is YouTube's site.
            if (!request.isForMainFrame) return false
            onOpen(url)
            return true
        }

        // The player says when it is ready; where its API never loads, the page a moment after it has.
        override fun onPageFinished(view: WebView, url: String?) {
            main.postDelayed(onLoaded, READY_FALLBACK_MS)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) onFailed()
        }
    }
    webChromeClient = object : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) = onFullscreen(view, callback)

        override fun onHideCustomView() = onFullscreen(null, null)
    }
    loadDataWithBaseURL("$YOUTUBE_ORIGIN/", youTubePage(youtube), "text/html", "utf-8", null)
}
