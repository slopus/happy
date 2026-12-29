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
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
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
    form: GenUiForm? = null,
    loadMedia: (suspend (MediaRef) -> ByteArray)? = null,
) {
    val context = LocalContext.current
    val hasPlugins = inline?.plugins?.collectAsState()?.value == true
    val links = inline?.links?.collectAsState()?.value == true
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
    val forms = rememberFormHost(document, inline, callId, form)
    val host = remember(context, inline, plugins, links, card, results, secrets, callId, pictures, forms) {
        GenUiHost(
            supports = { action ->
                when (action) {
                    is Action.ClusterSecret -> secrets != null && GenUiActions.enabled(
                        action, secrets.host, origin = true, GenUiCapabilities(secretActions = secrets.served, plugins = plugins),
                    )
                    is Action.Open -> inline != null && (GenUiMessage.safeHttps(action.url) || GenUiMessage.happyLink(action.url) && inline.opensLink(action.url))
                    else -> GenUiMessage.enables(action, plugins, links) && (action !is Action.Message && action !is Action.Plugin || inline != null) &&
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
                    is Action.OpenLink -> if (links) inline?.onOpenComputer?.invoke(action.link)
                    is Action.Message -> inline?.onMessage?.invoke(action.text)
                    is Action.Plugin -> if (plugins) inline?.onOpenPlugin?.invoke(action, results?.beginPlugin(key, action))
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
            key = { file -> if (callId == null || load == null) null else pictures[file]?.let { "$callId/${it.index}" } },
            mark = { key -> results?.mark(key) },
            usesLocalSave = { action -> action is Action.ClusterSecret && results?.on != true },
            repeatChoice = { action -> results?.on == true && (action is Action.Plugin || action is Action.ClusterSecret) },
            form = forms,
        )
    }
    val note = if (forms != null) formNote(shownForm(form, state.form), state.form) else null
    if (note == null) {
        GenUiView(document, modifier.testTag("genui.message"), host, state, framed = true)
    } else {
        Column(modifier) {
            GenUiView(document, Modifier.testTag("genui.message"), host, state, framed = true)
            Text(
                note, Modifier.padding(start = GenUiSpec.chatInset, end = GenUiSpec.chatInset, top = 6.dp).testTag(GenUiFormTags.NOTE),
                style = happyTextStyle(13, 18), color = HappyTheme.colors.textSecondary,
            )
        }
    }
    secrets?.Sheet()
}

/**
 * The form of [document] where it is one shown by call [callId] and the
 * call carries its [form]: kept current from the call (sync updates the
 * row), submitted through [inline]'s computer once its health says
 * `capabilities.forms`. Null where the card is no form, or nothing here
 * can send it: its inputs are then read-only and its `submit` disabled.
 */
@Composable
private fun rememberFormHost(document: RenderDocument, inline: GenUiInline?, callId: String?, form: GenUiForm?): GenUiFormHost? {
    val isForm = remember(document) { GenUiForms.isForm(document) }
    if (!isForm || inline == null || callId == null || form == null) return null
    val api = inline.forms
    LaunchedEffect(api) { api.check() }
    val current = rememberUpdatedState(form)
    val couldNotSend = stringResource(com.slopus.happy.R.string.genui_form_send_failed)
    val order = remember(document) { GenUiForms.inputs(document).map { it.second.name } }
    return remember(api, inline.agentId, callId, couldNotSend, order) {
        GenUiFormHost(
            form = { current.value },
            served = { api.served },
            send = { element, values, draft -> api.send(inline.agentId, callId, element, values, draft, order, couldNotSend) },
        )
    }
}

/** The call's media item a card's picture is, as the conversation's media store reads it. */
internal fun mediaRef(callId: String, picture: GenUiPicture): MediaRef = MediaRef(
    callId, picture.index,
    MediaItem(
        kind = "image", name = picture.file, mimeType = picture.mimeType,
        width = picture.width?.toDouble(), height = picture.height?.toDouble(), thumbhash = picture.thumbhash, size = picture.size?.toDouble(),
    ),
)
