package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.ui.content.title
import com.slopus.happy.ui.theme.HappyTheme

/**
 * A draft with no title of its own yet is called "New Tab", the button's
 * words, as a placeholder: italic, in the secondary colour, and never
 * stored as its title. Once it has one (its first message, or what it
 * became) that shows, upright, in the same box: italic keeps the line's
 * metrics, so nothing moves. A task with content that has no name yet is
 * called what its kind is without one ("Untitled document"), in the same way.
 */
internal fun untitledDraft(draft: Boolean, title: String?): Boolean = draft && title.isNullOrBlank()

internal val AgentFeedRow.Conversation.untitledDraft: Boolean get() = untitledDraft(draft || content != null, title)

/** [title], or the draft's placeholder, or [untitled] for any other without one. */
@Composable
internal fun draftTitle(draft: Boolean, title: String?, untitled: String = stringResource(R.string.session_new_chat)): String =
    if (untitledDraft(draft, title)) stringResource(R.string.agent_search_new_task) else title?.takeIf { it.isNotBlank() } ?: untitled

@Composable
internal fun AgentFeedRow.Conversation.shownTitle(untitled: String = stringResource(R.string.session_new_chat)): String =
    content?.title(title) ?: draftTitle(draft, title, untitled)

/** [style] in italic for the placeholder. */
internal fun TextStyle.placeholder(on: Boolean): TextStyle = if (on) copy(fontStyle = FontStyle.Italic) else this

/** [color], or the secondary colour for the placeholder. */
@Composable
internal fun placeholderColor(on: Boolean, color: Color): Color = if (on) HappyTheme.colors.textSecondary else color
