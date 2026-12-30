package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage

/**
 * What a chat is about, where it belongs to something else on the server
 * (its [title] heads the bar): one [line] on what to ask, and a few
 * [suggestions] the person sends as they are, while it is empty. [unnamed],
 * the title is a placeholder.
 */
@Immutable
data class ConversationAbout(val title: String, val line: String, val suggestions: List<String> = emptyList(), val unnamed: Boolean = false)

/** An empty chat [about] something: the ordinary empty chat's art, the line, and its suggestions as buttons; none where the person can't send ([onPick] null). */
@Composable
internal fun ConversationAboutEmpty(about: ConversationAbout, onPick: ((String) -> Unit)?, modifier: Modifier = Modifier) {
    StatePage(
        title = null,
        body = about.line,
        art = StateArt.Ready,
        secondary = if (onPick == null) emptyList() else about.suggestions.map { words -> words to { onPick(words) } },
        tag = ConversationScreenTags.EMPTY,
        modifier = modifier,
    )
}
