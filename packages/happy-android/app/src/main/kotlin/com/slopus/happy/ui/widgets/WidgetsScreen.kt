package com.slopus.happy.ui.widgets

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.conversation.openChiefOfStaff
import com.slopus.happy.ui.conversation.rememberWidgetHost
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.widgets.Widget
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** The Widgets page; [focus] a widget to bring into view (a sidebar card's tap). */
@Serializable data class WidgetsRoute(val connectionId: String, val focus: String? = null)

/** Sizes of the Widgets page (iOS's `WidgetsPageLayout.Metrics`). */
object WidgetsSpec {
    val side = 16.dp
    val padding = 16.dp
    val glyph = 28.dp
    val glyphGap = 12.dp
    val placeholderRadius = 14.dp
    val sectionGap = 28.dp
    val headGap = 8.dp
    val actionsHeight = 44.dp
    val buttonGap = 20.dp
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val detail = happyTextStyle(fontSize = 14, lineHeight = 19)
    val createTitle = happyTextStyle(fontSize = 16, lineHeight = 21, weight = FontWeight.SemiBold)
    val action = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
}

/** The Widgets page. AgentConnectionRoutes registers it with the agent's other places. */
fun NavGraphBuilder.widgetRoutes(graph: AppGraph, nav: NavHostController) {
    page<WidgetsRoute> { entry -> WidgetsPage(graph, nav, entry.toRoute()) }
}

@Composable
private fun WidgetsPage(graph: AppGraph, nav: NavHostController, route: WidgetsRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        WidgetsScreen(emptyList(), null, { false }, onBack = { nav.popBackStack() })
        return
    }
    val state by session.widgets.state.collectAsStateWithLifecycle()
    val layoutOn by session.sidebarLayoutAvailable.collectAsStateWithLifecycle()
    val layout by session.sidebarLayout.state.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val me = session.catalog.collectAsStateWithLifecycle().value.userId
    val scope = rememberCoroutineScope()
    var alert by remember { mutableStateOf<Alert?>(null) }
    val deleteFailed = stringResource(R.string.widgets_delete_failed)
    val host = rememberWidgetHost(session, nav, route.connectionId, onOpenLink = { false }, opensLink = { false })
    val chief by session.chiefOfStaffName.collectAsStateWithLifecycle()
    androidx.compose.runtime.CompositionLocalProvider(LocalWidgetHost provides host) {
        WidgetsScreen(
            widgets = state?.widgets.orEmpty(),
            // The sidebar's buttons only where the server lays the sidebar out.
            space = if (layoutOn && layout.loaded) layout.space else null,
            canDelete = { widget -> !permissions.gated || widget.deletableBy(me, permissions.owner) },
            focus = route.focus,
            onBack = { nav.popBackStack() },
            onCreate = if (permissions.canWrite) ({ nav.openChiefOfStaff(route.connectionId, Widget.ASK) }) else null,
            chiefName = chief,
            // Into the shown space's first list widget, a new one where it has none.
            onAddToSidebar = { widget -> session.sidebarLayout.pin(Widget.item(widget.id), SidebarWidgetKind.List) },
            onRemoveFromSidebar = { widget -> session.sidebarLayout.remove(Widget.item(widget.id)) },
            onDelete = { widget ->
                scope.launch {
                    runCatching { session.widgets.delete(widget.id) }.onFailure { e ->
                        alert = Alert(deleteFailed, e.message, listOf(AlertButton("OK")))
                    }
                }
            },
        )
    }
    alert?.let { HappyAlert(it) { alert = null } }
}

/**
 * Desktop's Widgets page: "Create a widget" first, which opens the
 * person's Chief of Staff with "Create a widget that shows " typed in,
 * unsent, and names it as the server calls it ([chiefName]; the generic
 * words until known); then every widget newest updated first, each its name, its
 * description and its live card, with Add to sidebar or Remove from
 * sidebar where the server lays the sidebar out ([space], the shown one)
 * and Delete where [canDelete]. Empty, the placeholder alone.
 */
@Composable
fun WidgetsScreen(
    widgets: List<Widget>,
    space: SidebarSpace?,
    canDelete: (Widget) -> Boolean,
    onBack: () -> Unit,
    focus: String? = null,
    onCreate: (() -> Unit)? = null,
    chiefName: String? = null,
    onAddToSidebar: (Widget) -> Unit = {},
    onRemoveFromSidebar: (Widget) -> Unit = {},
    onDelete: (Widget) -> Unit = {},
) {
    val list = rememberLazyListState()
    var confirming by remember { mutableStateOf<Widget?>(null) }
    var focused by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(focus, widgets) {
        if (focused || focus == null) return@LaunchedEffect
        val index = widgets.indexOfFirst { it.id == focus }
        if (index >= 0) {
            focused = true
            list.scrollToItem(index + 1)
        }
    }
    Screen(header = { StackHeader(stringResource(R.string.widgets_title), onBack) }) {
        LazyColumn(
            Modifier.testTag(WidgetTags.PAGE),
            state = list,
            contentPadding = PaddingValues(top = 16.dp, bottom = 32.dp),
        ) {
            item(key = "create") { CreatePlaceholder(onCreate, chiefName ?: stringResource(R.string.conversation_chief_of_staff)) }
            items(widgets, key = { it.id }) { widget ->
                WidgetSection(
                    widget,
                    sidebar = space?.places(Widget.item(widget.id)),
                    deletable = canDelete(widget),
                    onToggleSidebar = { placed -> if (placed) onRemoveFromSidebar(widget) else onAddToSidebar(widget) },
                    onDelete = { confirming = widget },
                )
            }
        }
    }
    confirming?.let { widget ->
        HappyAlert(
            Alert(
                stringResource(R.string.widgets_delete_confirm, widget.name),
                stringResource(R.string.widgets_delete_body),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.widgets_delete), destructive = true) { onDelete(widget) },
                ),
            ),
        ) { confirming = null }
    }
}

/** "Create a widget": a quiet card, its glyph beside its title and what it does, asking [chief]. */
@Composable
private fun CreatePlaceholder(onCreate: (() -> Unit)?, chief: String) {
    val colors = HappyTheme.colors
    Box(Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = WidgetsSpec.side)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(WidgetsSpec.placeholderRadius))
                .background(colors.surfaceHigh)
                .then(if (onCreate != null) Modifier.clickable(role = Role.Button, onClick = onCreate) else Modifier)
                .padding(WidgetsSpec.padding)
                .testTag(WidgetTags.CREATE),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.AddCircleOutline, WidgetsSpec.glyph, if (onCreate != null) colors.textLink else colors.textSecondary)
            Spacer(Modifier.width(WidgetsSpec.glyphGap))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.widgets_create), style = WidgetsSpec.createTitle, color = colors.text)
                Text(stringResource(R.string.widgets_create_body, chief), style = WidgetsSpec.detail, color = colors.textSecondary)
            }
        }
    }
}

/** One widget: its name, its description, its live card, and its buttons under it. */
@Composable
private fun WidgetSection(widget: Widget, sidebar: Boolean?, deletable: Boolean, onToggleSidebar: (placed: Boolean) -> Unit, onDelete: () -> Unit) {
    val colors = HappyTheme.colors
    Column(
        Modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(start = WidgetsSpec.side, end = WidgetsSpec.side, top = WidgetsSpec.sectionGap)
            .testTag(WidgetTags.section(widget.id)),
    ) {
        Text(widget.name, style = WidgetsSpec.title, color = colors.text)
        if (widget.description.isNotBlank()) Text(widget.description, style = WidgetsSpec.detail, color = colors.textSecondary, modifier = Modifier.padding(top = 2.dp))
        Spacer(Modifier.heightIn(min = WidgetsSpec.headGap))
        WidgetCard(widget)
        if (sidebar != null || deletable) {
            Row(Modifier.heightIn(min = WidgetsSpec.actionsHeight).padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(WidgetsSpec.buttonGap), verticalAlignment = Alignment.CenterVertically) {
                if (sidebar != null) {
                    ActionText(
                        stringResource(if (sidebar) R.string.widgets_remove_from_sidebar else R.string.widgets_add_to_sidebar),
                        colors.textLink, WidgetTags.sidebar(widget.id),
                    ) { onToggleSidebar(sidebar) }
                }
                if (deletable) ActionText(stringResource(R.string.widgets_delete), colors.deleteAction, WidgetTags.delete(widget.id), onDelete)
            }
        }
    }
}

@Composable
private fun ActionText(text: String, color: androidx.compose.ui.graphics.Color, tag: String, onClick: () -> Unit) {
    Text(
        text, style = WidgetsSpec.action, color = color,
        modifier = Modifier
            .heightIn(min = WidgetsSpec.actionsHeight)
            .clip(RoundedCornerShape(8.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 12.dp)
            .testTag(tag),
    )
}
