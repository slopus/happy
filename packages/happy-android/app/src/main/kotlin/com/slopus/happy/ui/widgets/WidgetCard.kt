package com.slopus.happy.ui.widgets

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onVisibilityChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import com.slopus.happy.R
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.genui.rememberExpandedPlots
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetScript
import com.slopus.happy.widgets.WidgetScripts
import com.slopus.happy.widgets.WidgetsState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * What draws a widget's card needs from its screen (iOS's `WidgetActing`):
 * the server's widgets, live; its pictures' bytes; and where its elements
 * go. A widget acts for nobody, so only `open`, `open_link`, `copy`, `plugin` and
 * `billing` run, and a `widget.tap` its own running script drew; never a
 * form, a message, another tool or a secret.
 */
class WidgetHost(
    /** Null while the server keeps no widgets. */
    val state: StateFlow<WidgetsState?>,
    /** The bytes with a digest, a widget's picture or page, which the server has at a path ([Widget.mediaPath]); null where they can't be read. */
    val load: suspend (path: String, digest: String) -> ByteArray?,
    val onOpenWeb: (String) -> Unit,
    val onOpenLink: (String) -> Boolean = { false },
    val opensLink: (String) -> Boolean = { false },
    val plugins: StateFlow<Boolean> = MutableStateFlow(false),
    val onOpenPlugin: (Action.Plugin) -> Unit = {},
    val onOpenBilling: (() -> Unit)? = null,
    /** Runs widgets' scripts; null draws every widget as its server compiled it. */
    val scripts: WidgetScripts? = null,
    /** Draws widgets' web pages; null shows their titles. */
    val pages: WidgetPages? = null,
    /** Whether the server's links are on, so an `open_link` element runs. */
    val links: StateFlow<Boolean> = MutableStateFlow(false),
    val onOpenComputer: (com.slopus.happy.links.PlaceLink.Computer) -> Unit = {},
)

/** [session]'s [WidgetHost]: its widgets, and their files as they are kept. */
fun widgetHost(
    session: com.slopus.happy.agent.AgentSession,
    onOpenWeb: (String) -> Unit,
    onOpenLink: (String) -> Boolean = { false },
    opensLink: (String) -> Boolean = { false },
    onOpenPlugin: (Action.Plugin) -> Unit = {},
    onOpenBilling: (() -> Unit)? = null,
    onOpenComputer: (com.slopus.happy.links.PlaceLink.Computer) -> Unit = {},
): WidgetHost = WidgetHost(
    state = session.widgets.state,
    load = session.widgetFiles::read,
    onOpenWeb = onOpenWeb,
    onOpenLink = onOpenLink,
    opensLink = opensLink,
    plugins = session.pluginsAvailable,
    onOpenPlugin = onOpenPlugin,
    onOpenBilling = onOpenBilling,
    scripts = session.widgetScripts,
    pages = session.widgetPages,
    links = session.links?.on ?: MutableStateFlow(false),
    onOpenComputer = onOpenComputer,
)

/** The screen's [WidgetHost]: an agent connection's home and conversations provide one. */
val LocalWidgetHost = staticCompositionLocalOf<WidgetHost?> { null }

object WidgetTags {
    const val PAGE = "widgets.page"
    const val CREATE = "widgets.create"
    fun card(id: String) = "widgets.card.$id"
    fun sidebar(id: String) = "widgets.sidebar.$id"
    /** A widget's card on home, standing in the sidebar's layout. */
    fun entry(id: String) = "widgets.entry.$id"
    fun delete(id: String) = "widgets.delete.$id"
    fun section(id: String) = "widgets.section.$id"
    const val REMOVED = "widgets.removed"
    /** A web page of a widget's, running. */
    const val PAGE_VIEW = "widgets.page.view"
}

/**
 * [widget]'s live card, the whole document in one card frame, as wide as
 * it is given ([inset] in from each side): its page, the sidebar and a
 * chat draw it through this. Its pictures are the widget's own, read at
 * their digest. [place] is where it stands, for a card drawn differently there.
 *
 * A widget with a script runs it while the card is on screen, and shows what
 * the script last drew for [place], in the server's card's stead.
 * One that is a script alone is an empty card until then, and says it can't
 * be shown where the script never drew.
 *
 * [spot] names where this card stands among the server's others: a web page
 * in it goes on as it was wherever the same spot draws the widget again.
 */
@Composable
fun WidgetCard(widget: Widget, modifier: Modifier = Modifier, inset: Dp = 0.dp, place: Widget.Place? = null, spot: String = place?.key ?: "page", host: WidgetHost? = LocalWidgetHost.current) {
    val context = LocalContext.current
    val plugins = host?.plugins?.collectAsState()?.value == true
    val links = host?.links?.collectAsState()?.value == true
    // Another version is another document, but the charts opened in it stay open.
    val expanded = rememberExpandedPlots(widget.id)
    val state = remember(widget.id, widget.version, expanded) { GenUiState(expanded) }
    val run = remember(widget.id, widget.version, host?.scripts) { host?.scripts?.of(widget) }
    val drawn = run?.state?.collectAsState()?.value
    var onScreen by remember { mutableStateOf(false) }
    if (run != null && onScreen) LifecycleStartEffect(run) {
        run.show()
        onStopOrDispose { run.hide() }
    }
    val scripted = drawn?.document != null
    val twins = remember(widget.id) { PageTwins() }
    val genUi = remember(widget, host, spot, twins, plugins, links, context, run, scripted) {
        fun opens(url: String) = host != null && (GenUiMessage.safeHttps(url) || GenUiMessage.happyLink(url) && host.opensLink(url))
        fun open(url: String) {
            if (GenUiMessage.safeHttps(url)) host?.onOpenWeb?.invoke(url) else host?.onOpenLink?.invoke(url)
        }
        GenUiHost(
            supports = { action ->
                when (action) {
                    is Action.Open -> opens(action.url)
                    is Action.OpenLink -> links
                    is Action.Copy -> true
                    is Action.Plugin -> host != null && plugins
                    is Action.Billing -> host?.onOpenBilling != null
                    is Action.Tool -> scripted && WidgetScript.handler(action) != null
                    else -> false
                }
            },
            onAction = { _, action ->
                when (action) {
                    is Action.Open -> if (opens(action.url)) open(action.url)
                    is Action.OpenLink -> if (links) host?.onOpenComputer?.invoke(action.link)
                    is Action.Copy -> copyToClipboard(context, action.text)
                    is Action.Plugin -> if (plugins) host?.onOpenPlugin?.invoke(action)
                    is Action.Billing -> host?.onOpenBilling?.invoke()
                    is Action.Tool -> if (scripted) WidgetScript.handler(action)?.let { run?.tap(it) }
                    else -> Unit
                }
            },
            cached = { null },
            load = { file -> widget.mediaPath(file)?.let { path -> host?.load?.invoke(path, widget.digest(file).orEmpty()) } },
            // The same picture wherever it stands: a digest is its bytes'.
            key = { file -> if (host == null) null else widget.digests[file]?.let { "widget/$it" } },
            animated = { file -> widget.pictures[file]?.animated == true },
            page = if (host == null) null else { file, title -> WidgetPage(widget, file, title, host, spot, twins) { url -> if (opens(url)) open(url) } },
        )
    }
    val document = drawn?.document(place) ?: when {
        !widget.codeOnly -> widget.document(place)
        run == null || drawn?.failed == true -> wordsAlone(stringResource(R.string.automaton_widget_unavailable))
        else -> wordsAlone(null)
    }
    val watched = if (run == null) modifier else modifier.onVisibilityChanged(minFractionVisible = 0f) { onScreen = it }
    GenUiView(document, watched.testTag(WidgetTags.card(widget.id)), genUi, state, inset = inset, framed = true)
}

/** A card holding [text] alone, or nothing yet. */
private fun wordsAlone(text: String?) = RenderDocument(text, null, emptyMap(), emptyMap())

/** A presented widget that is gone: a small note named as it was presented. */
@Composable
fun WidgetRemovedNote(name: String, modifier: Modifier = Modifier) {
    Text(
        if (name.isBlank()) stringResource(R.string.widgets_removed_unnamed) else stringResource(R.string.widgets_removed, name),
        style = happyTextStyle(13, 18), color = HappyTheme.colors.textSecondary,
        modifier = modifier.testTag(WidgetTags.REMOVED),
    )
}

/** A widget's name over its card in a chat. */
@Composable
fun PresentedWidget(widget: Widget, spot: String, modifier: Modifier = Modifier, inset: Dp) {
    Column(modifier) {
        Text(
            widget.name, style = happyTextStyle(15, 20), color = HappyTheme.colors.textSecondary,
            modifier = Modifier.padding(start = inset, end = inset, bottom = 6.dp),
        )
        WidgetCard(widget, inset = inset, spot = spot)
    }
}

/**
 * A `gen_ui` card in a chat that may be a presented [widget]: where the
 * server keeps widgets ([LocalWidgetHost]) and it is live, the widget as it
 * is now under its name; gone, the card as it was presented ([snapshot])
 * under a note; otherwise, or while the list is read, the snapshot alone.
 * [key] is the row's, the card's own among the chats'.
 */
@Composable
fun PresentedOrSnapshot(
    widget: com.slopus.happy.conversation.Presentation.PresentedWidget?,
    key: String,
    modifier: Modifier,
    snapshot: @Composable (Modifier) -> Unit,
) {
    val host = LocalWidgetHost.current
    if (widget == null || host == null) return snapshot(modifier)
    val state by host.state.collectAsState()
    when (val shown = com.slopus.happy.widgets.WidgetShown.of(widget.id, state)) {
        is com.slopus.happy.widgets.WidgetShown.Live -> PresentedWidget(shown.widget, "chat/$key", modifier, inset = com.slopus.happy.ui.genui.GenUiSpec.chatInset)
        com.slopus.happy.widgets.WidgetShown.Gone -> Column(modifier) {
            WidgetRemovedNote(widget.name, Modifier.padding(start = com.slopus.happy.ui.genui.GenUiSpec.chatInset, end = com.slopus.happy.ui.genui.GenUiSpec.chatInset, bottom = 6.dp))
            snapshot(Modifier)
        }
        else -> snapshot(modifier)
    }
}
