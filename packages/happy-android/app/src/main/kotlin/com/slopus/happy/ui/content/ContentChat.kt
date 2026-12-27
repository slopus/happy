package com.slopus.happy.ui.content

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.slopus.happy.content.ContentTask
import com.slopus.happy.ui.conversation.ConversationAbout

/** The words of the conversation beside [content]: its name, live, and what to ask. Someone who only reads it is offered nothing that would change it. */
@Composable
internal fun contentAbout(content: ContentTask): ConversationAbout {
    val asks = content.kind.look.let { if (content.writes) it.writerAsks else it.readerAsks }
    return ConversationAbout(content.kind.title(content.title), stringResource(asks.line), asks.suggestions.map { stringResource(it) }, unnamed = content.title == null)
}
