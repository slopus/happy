package com.slopus.happy.ui.content

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.modifiers.TextAutoSizeLayoutScope
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentTask
import com.slopus.happy.shares.ShareWay
import com.slopus.happy.text.errorText
import com.slopus.happy.todos.TodoListState
import com.slopus.happy.ui.artifacts.ArtifactMenuItems
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.chat.rememberCopyText
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.connection.EntityIconMark
import com.slopus.happy.ui.connection.placeholder
import com.slopus.happy.ui.connection.placeholderColor
import com.slopus.happy.ui.connection.rememberTaskIconActions
import com.slopus.happy.ui.conversation.ConversationDetailsRoute
import com.slopus.happy.ui.documents.DocumentScreen
import com.slopus.happy.ui.references.ReferenceOpener
import com.slopus.happy.ui.shares.LocalShareSheet
import com.slopus.happy.ui.shares.Shareable
import com.slopus.happy.ui.shares.rememberShareWay
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.todos.TodoListContent
import com.slopus.happy.ui.todos.rememberTodoActions
import com.slopus.happy.ui.viewers.ViewersRoom
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.viewers.ViewerTarget
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** The bar's picture of a task's content, 28 beside its title. */
object ContentSpec {
    val picture = 28.dp
    val pictureGap = 10.dp
    val lock = 16.dp
    val lockGap = 6.dp
}

/** Where a task's page with content goes from it. */
internal class ContentPlaces(
    val connectionId: String,
    val onBack: () -> Unit,
    val open: (Any) -> Unit,
    /** The app's own links in the content. */
    val opener: ReferenceOpener,
    /** Brings the task's conversation into view at its newest end, where what the content is about to send it shows. */
    val converse: () -> Unit,
)

/** What a kind's page ([ContentLook.page]) is given: whose content it draws, and the bar every kind has. */
internal class ContentPage(
    val session: AgentSession,
    val content: ContentTask,
    val title: String,
    /** The content may take the focus as the page opens: neither its title nor the conversation beside it has it. */
    val takesFocus: Boolean,
    /** What is said under the title in place of the kind's own; null while the person writes. */
    val label: String?,
    /** What the title and others' faces share of the bar. */
    val room: ViewersRoom,
    /** The bar's picture and title, over what the kind says under them. */
    val heading: @Composable (subtitle: String?) -> Unit,
    /** The bar's end, but for who else is on the page; its menu has the kind's own [ArtifactMenuItems] too, where the page has some. */
    val actions: @Composable (own: ArtifactMenuItems?) -> Unit,
    val places: ContentPlaces,
)

/**
 * A task with content: its kind's own page ([ContentLook.page]) under the bar
 * they all have. The bar holds the task's picture and title, both the
 * person's to change where they write ([ContentHeading]), whether a draft is
 * to be shared or private, who else is on it, the button of its sidebar, where
 * its conversation is ([ContentSidebar]), and a menu. Someone who only reads
 * sees "View only" under the title and nothing to edit with; either turns
 * live. Losing it closes the page ([ContentEffects]).
 */
@Composable
internal fun ContentScreen(session: AgentSession, content: ContentTask, fresh: Boolean, places: ContentPlaces, sidebar: ContentSidebar) {
    // Before anything of it is read, so nothing read is ever left behind.
    remember(session, content.agentId, content.kind) { session.contents?.opened(content.agentId, content.kind) }
    val pictures = session.entityAvatarsAvailable.collectAsStateWithLifecycle().value
    val icons = session.entityIconsAvailable.collectAsStateWithLifecycle().value
    val edits = rememberTaskIconActions(session, pictures, icons, away = true)
    val edit: (() -> Unit)? = content.taskId?.takeIf { content.writes && pictures && edits.editable(it) }?.let { taskId ->
        { edits.edit(taskId, content.title.orEmpty()) { size, radius -> ContentMark(content.kind, content.agentId, size, radius) } }
    }
    // Typed over once: coming back to the page doesn't take the title up again.
    var naming by rememberSaveable { mutableStateOf(fresh) }
    val takesFocus = remember { !naming && !sidebar.open }
    val room = remember { ViewersRoom() }
    val page = ContentPage(
        session, content, content.kind.title(content.title), takesFocus,
        label = if (content.writes) null else stringResource(R.string.content_view_only),
        room = room,
        heading = { subtitle -> ContentHeading(content, naming, subtitle, room, onNamed = { naming = false }, onPicture = edit, onTitle = { session.retitle(content, it) }) },
        actions = { own -> ContentActions(session, content, edit, places, sidebar, own) },
        places = places,
    )
    content.kind.look.page(page)
}

/** A document's page: the editor `rich_document` artifacts have, over the task's own routes. */
@Composable
internal fun DocumentContent(page: ContentPage) = DocumentScreen(
    page.session, page.content.agentId, page.title, page.places.onBack,
    menu = { page.actions(null) },
    library = page.session.ownDocuments,
    viewing = ViewerTarget.agent(page.content.agentId),
    editable = page.content.writes,
    room = page.room,
    heading = page.heading,
    label = page.label,
    onGone = { page.session.contents?.refused(page.content.agentId) },
)

/** A todo list's page: the list `todo` artifacts have, over the task's own routes, on the wallpaper the team's chats have. */
@Composable
internal fun TodoListTaskContent(page: ContentPage) {
    val session = page.session
    val id = page.content.agentId
    val todos by remember(session, id) { session.todoLists.states(id) }.collectAsStateWithLifecycle(TodoListState())
    val actions = rememberTodoActions(session, id, page.places.open, session.todoLists) { todo -> TaskTodoRoute(page.places.connectionId, id, todo.id, todo.heading ?: todo.text) }
    PlaceScaffold(page.title, page.places.onBack, tag = ContentTags.SCREEN, heading = { page.heading(page.label) }, actions = {
        ViewersSlot(session, ViewerTarget.agent(id), room = page.room)
        page.actions(null)
    }, wallpaper = true) { TodoListContent(todos, actions, readOnly = !page.content.writes, rings = page.content.writes, underBar = true, takesFocus = page.takesFocus) }
}

/**
 * The bar's picture and title. Where the person writes, a tap on the picture
 * opens Edit name and icon… ([onPicture]) and the title is a field
 * ([TitleField]); a published private one has a lock before it, as its
 * conversation's has, or people once others have it too. [naming] a new one, the field has the keyboard. The
 * title has all the bar's [room], and as others' faces come only its end
 * gives way, or, while it is edited, once it no longer is.
 */
@Composable
internal fun ContentHeading(content: ContentTask, naming: Boolean, subtitle: String?, room: ViewersRoom, onNamed: () -> Unit, onPicture: (() -> Unit)?, onTitle: (String) -> Unit) {
    val colors = HappyTheme.colors
    val editWords = stringResource(R.string.entity_icon_edit)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.padding(end = ContentSpec.pictureGap).size(ContentSpec.picture)
                .then(if (onPicture != null) Modifier.clickable(role = Role.Button, onClickLabel = editWords, onClick = onPicture).semantics { contentDescription = editWords } else Modifier)
                .testTag(ContentTags.PICTURE),
        ) { content.icon?.let { EntityIconMark(it, ContentSpec.picture) } ?: ContentMark(content.kind, content.agentId, ContentSpec.picture) }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(ContentSpec.lockGap)) {
                if (content.shared && !content.draft) com.slopus.happy.ui.shares.SharedGlyph(Modifier.testTag(ContentTags.SHARED))
                else if (content.private && !content.draft) com.slopus.happy.ui.components.Icon(Ionicon.LockClosed, ContentSpec.lock, colors.text, Modifier.testTag(ContentTags.LOCK))
                if (content.writes && content.taskId != null) TitleField(content, naming, room, onNamed, onTitle)
                else ContentTitle(content, room, Modifier.testTag(ContentTags.TITLE))
            }
            if (subtitle != null) {
                Text(subtitle, style = happyTextStyle(fontSize = 12, lineHeight = 16), color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(ContentTags.LABEL))
            }
        }
    }
}

/** The title as words, or in its place what one without a name is called: italic and secondary, as a new thread's is. */
@Composable
private fun ContentTitle(content: ContentTask, room: ViewersRoom, modifier: Modifier = Modifier) {
    val unnamed = content.title == null
    val style = LocalTextStyle.current.placeholder(unnamed)
    // What stands in for a name is made to fit beside a draft's buttons, never cut by them.
    Text(
        content.kind.title(content.title), modifier, placeholderColor(unnamed, HappyTheme.colors.text), style = style, maxLines = 1, overflow = TextOverflow.Ellipsis,
        autoSize = if (unnamed) remember(room, style.fontSize) { SizeWithoutFaces(room, TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = style.fontSize)) } else null,
    )
}

/** The size [size] picks for the room there is with nobody else there, so faces that come cut a title's end and never shrink it. */
private class SizeWithoutFaces(private val room: ViewersRoom, private val size: TextAutoSize) : TextAutoSize {
    override fun TextAutoSizeLayoutScope.getFontSize(constraints: Constraints, text: AnnotatedString): TextUnit {
        val whole = if (constraints.hasBoundedWidth) constraints.copy(maxWidth = constraints.maxWidth + room.width.roundToPx()) else constraints
        return with(size) { getFontSize(whole, text) }
    }

    override fun equals(other: Any?) = other is SizeWithoutFaces && other.room === room && other.size == size
    override fun hashCode() = 31 * room.hashCode() + size.hashCode()
}

/**
 * The title as a field: Done, or leaving it, saves what was typed; nothing
 * typed puts back the one it has, and is never sent. A new name, the one its
 * task is given by itself included, shows at once, also with the cursor in
 * the field, which it leaves there; once the person has typed, theirs stays.
 */
@Composable
private fun TitleField(content: ContentTask, naming: Boolean, room: ViewersRoom, onNamed: () -> Unit, onTitle: (String) -> Unit) {
    val colors = HappyTheme.colors
    val focus = LocalFocusManager.current
    val requester = remember { FocusRequester() }
    var field by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue(content.title.orEmpty())) }
    /** They changed the words since they last left the field. */
    var typed by rememberSaveable { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    val current by rememberUpdatedState(content.title)
    val change by rememberUpdatedState(onTitle)
    val commit = {
        if (typed) {
            typed = false
            val title = ContentTask.title(field.text)
            if (title != null && title != current) {
                field = TextFieldValue(title)
                change(title)
            } else field = TextFieldValue(current.orEmpty())
        }
    }
    LaunchedEffect(content.title) {
        val title = content.title.orEmpty()
        if (!typed && field.text != title) field = TextFieldValue(title, TextRange(title.length))
    }
    LaunchedEffect(naming) {
        if (naming) {
            requester.requestFocus()
            field = field.copy(selection = TextRange(0, field.text.length))
            onNamed()
        }
    }
    // The page closed, or the right to write went, while they typed.
    DisposableEffect(room) { onDispose { commit(); room.held = false } }
    val label = stringResource(R.string.content_title)
    BasicTextField(
        value = field,
        onValueChange = { next ->
            if (next.text.length <= ContentTask.MAX_TITLE) {
                if (next.text != field.text) typed = true
                field = next
            }
        },
        singleLine = true,
        textStyle = LocalTextStyle.current.copy(color = colors.text),
        cursorBrush = SolidColor(colors.text),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        modifier = Modifier.fillMaxWidth().focusRequester(requester)
            .onFocusChanged { state ->
                focused = state.isFocused
                room.held = state.isFocused
                if (!state.isFocused) commit()
            }
            .semantics { contentDescription = label }
            .testTag(ContentTags.TITLE),
        decorationBox = { words ->
            Box(contentAlignment = Alignment.CenterStart) {
                // At rest it reads as a title does, from its start and cut with an ellipsis; a field cuts through a letter.
                val rests = !focused && field.text.isNotEmpty()
                if (field.text.isEmpty()) ContentTitle(content.copy(title = null), room)
                else if (rests) ContentTitle(content.copy(title = field.text), room, Modifier.clearAndSetSemantics {})
                Box(if (rests) Modifier.alpha(0f) else Modifier) { words() }
            }
        },
    )
}

/** The bar's end: a draft's Shared or Private, the sidebar's button, and the menu. */
@Composable
internal fun ContentActions(session: AgentSession, content: ContentTask, onEdit: (() -> Unit)?, places: ContentPlaces, sidebar: ContentSidebar, own: ArtifactMenuItems? = null) {
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    val copy = rememberCopyText()
    val sheet = LocalShareSheet.current
    val link = remember(content.agentId) { HappyLink.Reference(HappyReferenceKind.Agent, content.agentId) }
    val shareable = remember(link, content.title) { Shareable(link, content.title.orEmpty()) }
    val way = rememberShareWay(shareable)
    var failed by remember { mutableStateOf<Alert?>(null) }
    val privates by session.privateTasksAvailable.collectAsStateWithLifecycle()
    /** What was picked, until the task says so. */
    var picked by remember(content.agentId) { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(content.private) { if (picked == content.private) picked = null }
    ContentMenu(
        content = content.copy(private = picked ?: content.private),
        sidebarShown = sidebar.shown,
        onSidebar = { if (sidebar.shown) sidebar.close() else sidebar.open() },
        onPrivate = if (!content.draft || !content.writes || !privates || content.taskId == null) null else { private ->
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            picked = private
            scope.launch {
                try {
                    session.setTaskPrivate(content.taskId, private)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    failed = Alert(resources.getString(R.string.private_task_change_failed), resources.errorText(e), listOf(AlertButton(resources.getString(R.string.common_ok))))
                } finally {
                    picked = null
                }
            }
        },
        onEdit = onEdit,
        // A private document is shared with people alone, where the server does it; anything else copies its link.
        onShare = if (way is ShareWay.People && sheet != null) ({ sheet.open(shareable) }) else null,
        onLink = if (content.private && content.kind == ContentKind.Document) null else ({ copy(sheet?.linkOf(shareable) ?: HappyUrls.format(link)) }),
        onPast = { past -> places.open(past.route(places.connectionId, content.agentId)) },
        onDetails = { places.open(ConversationDetailsRoute(places.connectionId, content.agentId)) },
        own = own,
    )
    failed?.let { HappyAlert(it) { failed = null } }
}

/** [ContentActions] without what they do; [onPrivate], [onEdit] and [onShare] only where they are the person's, and [onLink] null where its link isn't offered. */
@Composable
internal fun ContentMenu(
    content: ContentTask,
    onSidebar: () -> Unit,
    onPrivate: ((Boolean) -> Unit)?,
    onEdit: (() -> Unit)?,
    onLink: (() -> Unit)?,
    onPast: (ContentPast) -> Unit,
    onDetails: () -> Unit,
    sidebarShown: Boolean = false,
    own: ArtifactMenuItems? = null,
    onShare: (() -> Unit)? = null,
) {
    if (onPrivate != null) ContentPrivacy(content.private, onPrivate)
    IconButton(onSidebar, Modifier.testTag(ContentTags.SIDEBAR)) {
        Icon(MaterialSymbols.SidebarEnd, stringResource(if (sidebarShown) R.string.content_sidebar_close else R.string.content_sidebar_open))
    }
    var menu by remember { mutableStateOf(false) }
    Box {
        BarIconButton(Ionicon.EllipsisVertical, stringResource(R.string.conversation_composer_more), { menu = true }, Modifier.testTag(ContentTags.MORE))
        HappyDropdownMenu(menu, onDismissRequest = { menu = false }) {
            @Composable
            fun ColumnScope.entry(words: Int, tag: String, run: () -> Unit) = HappyMenuItem(stringResource(words), onClick = { menu = false; run() }, modifier = Modifier.testTag(tag))
            onEdit?.let { entry(R.string.entity_icon_edit, ContentTags.EDIT, it) }
            onShare?.let { entry(R.string.share_sheet_share, ContentTags.SHARE, it) }
            onLink?.let { entry(R.string.sidebar_layout_copy_link, ContentTags.LINK, it) }
            content.kind.look.past?.let { past -> entry(past.words, ContentTags.PAST) { onPast(past) } }
            own?.invoke(this) { menu = false }
            // Everything else a task has: private for good, archiving, its members and files.
            entry(R.string.conversation_details, ContentTags.DETAILS, onDetails)
        }
    }
}

/** A draft's Shared or Private, as new work's switch says them ([com.slopus.happy.ui.conversation.TaskModeSwitch]) but in one button, for a bar that has a title: people or a lock, and a menu of both. */
@Composable
private fun ContentPrivacy(private: Boolean, onPrivate: (Boolean) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val modes = listOf(Triple(false, R.string.private_task_shared, Ionicon.PeopleOutline), Triple(true, R.string.private_task_toggle, Ionicon.LockClosedOutline))
    val (_, words, glyph) = modes.first { it.first == private }
    Box {
        BarIconButton(glyph, stringResource(words), { menu = true }, Modifier.testTag(ContentTags.PRIVACY))
        HappyDropdownMenu(menu, onDismissRequest = { menu = false }) {
            for ((mode, label, icon) in modes) HappyMenuItem(
                stringResource(label),
                onClick = { menu = false; if (mode != private) onPrivate(mode) },
                leading = { com.slopus.happy.ui.components.Icon(icon, 20.dp, HappyTheme.colors.text) },
                selected = mode == private,
                modifier = Modifier.testTag(ContentTags.privacy(mode)),
            )
        }
    }
}
