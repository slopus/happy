package com.slopus.happy.ui.genui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUiActions
import com.slopus.happy.genui.GenUiCapabilities
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.GenUiPicture
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.ui.home.copyToClipboard

/**
 * Message content at the normal Gen UI inset, in one card frame whatever its
 * root (a root card keeps its own frame alone). `plugin` opens the plugin's
 * page where the computer reports `capabilities.plugins` and
 * `artifactActionResults`; `billing` opens Billing, or Settings where it
 * isn't offered; `open` an https address in the browser, or a Happy link
 * where the chat opens it.
 *
 * Pictures are the ones the call showed ([pictures], the document's
 * `media/<n>`), read through [loadMedia] from the call's media route.
 *
 * A [recorded] card (`request_secret`'s, [callId] its call) is saved
 * through its call (API.md "Inline cards"): its `cluster_secret` opens the
 * same form an artifact card does where health reports
 * `capabilities.inlineSecretActions`, and a `plugin` element reports its
 * setup there. Every other card's secret actions stay disabled.
 */
@Composable
fun GenUiMessageBlock(
    identity: String,
    document: RenderDocument,
    inline: GenUiInline?,
    modifier: Modifier = Modifier,
    callId: String? = null,
    pictures: Map<String, GenUiPicture> = emptyMap(),
    recorded: Boolean = false,
    ownerOnly: Boolean = false,
    loadMedia: (suspend (MediaRef) -> ByteArray)? = null,
) {
    val context = LocalContext.current
    val hasPlugins = inline?.plugins?.collectAsState()?.value == true
    val card = if (recorded && callId != null && inline != null) GenUiCard.ToolCall(inline.agentId, callId) else null
    val reports = card != null || hasPlugins && document.elements.values.any {
        (it as? Element.Button)?.action is Action.Plugin || (it as? Element.Press)?.action is Action.Plugin
    }
    if (reports) LaunchedEffect(inline) { inline?.actions?.check() }
    val plugins = hasPlugins && inline?.actions?.served == true
    val state = remember(inline, identity, document) { inline?.messageState(identity) ?: GenUiState() }
    val results = if (card != null) rememberGenUiResults(inline?.actions, card, card.agentId) else null
    val secrets = if (card != null) rememberGenUiSecretForm(inline?.secrets, card, state, results, ownerOnly) else null
    val load by rememberUpdatedState(loadMedia)
    val host = remember(context, inline, plugins, card, results, secrets, callId, pictures) {
        GenUiHost(
            supports = { action ->
                when (action) {
                    is Action.ClusterSecret -> secrets != null && GenUiActions.enabled(
                        action, secrets.host, origin = true, GenUiCapabilities(secretActions = secrets.served, plugins = plugins),
                    )
                    is Action.Open -> inline != null && (GenUiMessage.safeHttps(action.url) || GenUiMessage.happyLink(action.url) && inline.opensLink(action.url))
                    else -> GenUiMessage.enables(action, plugins) && (action !is Action.Message && action !is Action.Plugin || inline != null) &&
                        (action !is Action.Billing || inline?.onOpenBilling != null)
                }
            },
            onAction = { key, action ->
                when (action) {
                    is Action.ClusterSecret -> secrets?.takeIf { it.served }?.open(key, action)
                    is Action.Open -> when {
                        GenUiMessage.safeHttps(action.url) -> inline?.onOpenWeb?.invoke(action.url)
                        GenUiMessage.happyLink(action.url) -> inline?.onOpenLink?.invoke(action.url)
                    }
                    is Action.Message -> inline?.onMessage?.invoke(action.text)
                    is Action.Plugin -> if (plugins) inline?.onOpenPlugin?.invoke(action.id, results?.beginPlugin(key, action.id))
                    is Action.Billing -> inline?.onOpenBilling?.invoke()
                    is Action.Copy -> copyToClipboard(context, action.text)
                    else -> Unit
                }
            },
            cached = { null },
            load = { file ->
                val picture = pictures[file]
                val read = load
                if (picture == null || callId == null || read == null) null else runCatching { read(mediaRef(callId, picture)) }.getOrNull()
            },
            key = { file -> pictures[file]?.let { "$callId/${it.index}" } },
            mark = { key -> results?.mark(key) },
            usesLocalSave = { action -> action is Action.ClusterSecret && results?.on != true },
            repeatChoice = { action -> results?.on == true && (action is Action.Plugin || action is Action.ClusterSecret) },
        )
    }
    GenUiView(document, modifier.testTag("genui.message"), host, state, framed = true)
    secrets?.Sheet()
}

/** The call's media item a card's picture is, as the conversation's media store reads it. */
internal fun mediaRef(callId: String, picture: GenUiPicture): MediaRef = MediaRef(
    callId, picture.index,
    MediaItem(
        kind = "image", name = picture.file, mimeType = picture.mimeType,
        width = picture.width?.toDouble(), height = picture.height?.toDouble(), thumbhash = picture.thumbhash, size = picture.size?.toDouble(),
    ),
)
