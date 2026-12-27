package com.slopus.happy.ui.content

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import com.slopus.happy.R
import com.slopus.happy.content.ContentKind
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.AgentHomeSpec
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.conversation.NewTabAnimation

/**
 * How a kind of content looks and what shows it: its words, its mark, its row
 * on the New Tab's list, what its empty chat offers, and its page. Every
 * screen asks this instead of naming a kind, so another is one more entry in
 * [look] beside its own [page].
 */
@Immutable
internal class ContentLook(
    /** "Document". */
    val word: Int,
    /** What one without a name is called meanwhile; never sent as its name. */
    val untitled: Int,
    val glyph: Ionicon,
    val tile: RowTile,
    /** Its line on the New Tab's list, and its picture there. */
    val description: Int,
    val animation: NewTabAnimation,
    /** Its empty chat's line and suggestions, for someone who writes and someone who only reads. */
    val writerAsks: ContentAsks,
    val readerAsks: ContentAsks,
    /** Its menu's own entry, and the page that opens. */
    val past: Int,
    val pastRoute: (connectionId: String, agentId: String) -> Any,
    val page: @Composable (ContentPage) -> Unit,
)

@Immutable
internal class ContentAsks(val line: Int, vararg val suggestions: Int)

private val document = ContentLook(
    word = R.string.content_kind_document,
    untitled = R.string.content_untitled_document,
    glyph = Ionicon.DocumentTextOutline,
    tile = RowTile.Blue,
    description = R.string.new_tab_document_description,
    animation = NewTabAnimation.Document,
    writerAsks = ContentAsks(R.string.content_chat_document, R.string.content_ask_document_summary, R.string.content_ask_document_improve, R.string.content_ask_document_continue),
    readerAsks = ContentAsks(R.string.content_chat_document_reader, R.string.content_ask_document_summary, R.string.content_ask_document_points, R.string.content_ask_document_open),
    past = R.string.document_history,
    pastRoute = ::TaskDocumentHistoryRoute,
    page = { DocumentContent(it) },
)

private val todoList = ContentLook(
    word = R.string.content_kind_todo_list,
    untitled = R.string.content_untitled_todo_list,
    glyph = Ionicon.CheckboxOutline,
    tile = RowTile.Green,
    description = R.string.new_tab_todo_list_description,
    animation = NewTabAnimation.TodoList,
    writerAsks = ContentAsks(R.string.content_chat_todo_list, R.string.content_ask_todo_next, R.string.content_ask_todo_tidy, R.string.content_ask_todo_split),
    readerAsks = ContentAsks(R.string.content_chat_todo_list_reader, R.string.content_ask_todo_next, R.string.content_ask_todo_summary, R.string.content_ask_todo_done),
    past = R.string.todo_deleted_todos,
    pastRoute = ::TaskDeletedTodosRoute,
    page = { TodoListTaskContent(it) },
)

internal val ContentKind.look: ContentLook
    get() = when (this) {
        ContentKind.Document -> document
        ContentKind.TodoList -> todoList
    }

/** [title], or what one of this kind without a name is called. */
@Composable
internal fun ContentKind.title(title: String?): String = title?.ifBlank { null } ?: stringResource(look.untitled)

/** A kind's glyph on its tile: the mark of a task with content that has no picture of its own. */
@Composable
internal fun ContentMark(kind: ContentKind, size: Dp, radius: Dp = AgentHomeSpec.tileRadius * (size / AgentHomeSpec.mark)) = TileMark(kind.look.glyph, kind.look.tile, size, radius)

object ContentTags {
    const val SCREEN = "content.screen"
    const val TITLE = "content.title"
    const val LABEL = "content.label"
    const val PICTURE = "content.picture"
    /** The sidebar's button, and the sidebar itself, beside the content or over it. */
    const val SIDEBAR = "content.sidebar"
    const val SIDEBAR_COLUMN = "content.sidebar.column"
    /** A draft's Shared or Private, and a private one's lock. */
    const val PRIVACY = "content.privacy"
    const val LOCK = "content.lock"
    fun privacy(private: Boolean) = "content.privacy.$private"
    const val MORE = "content.more"
    const val EDIT = "content.menu.edit"
    const val LINK = "content.menu.link"
    const val PAST = "content.menu.past"
    const val DETAILS = "content.menu.details"
    /** On a row's or tile's picture, the mark that it is one of this kind. */
    fun mark(kind: ContentKind) = "content.mark.${kind.wire}"
}
