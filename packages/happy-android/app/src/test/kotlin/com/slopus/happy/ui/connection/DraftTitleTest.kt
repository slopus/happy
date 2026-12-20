package com.slopus.happy.ui.connection

import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A draft without a title of its own shows the "New Tab" placeholder; never once it has one, nor for anything else. */
class DraftTitleTest {
    private fun row(title: String?, draft: Boolean) = AgentFeedRow.Conversation("a", title, ConversationKind.Task, 0, draft = draft)

    @Test fun `only an untitled draft is the placeholder`() {
        assertTrue(row(null, draft = true).untitledDraft)
        assertTrue(row(" ", draft = true).untitledDraft)
        assertFalse(row("Fix the login", draft = true).untitledDraft)
        assertFalse(row(null, draft = false).untitledDraft)
    }

    @Test fun `the placeholder is italic and leaves the line's size alone`() {
        val style = com.slopus.happy.ui.connection.AgentHomeSpec.title
        assertEquals(androidx.compose.ui.text.font.FontStyle.Italic, style.placeholder(true).fontStyle)
        assertEquals(style, style.placeholder(false))
        assertEquals(style.fontSize, style.placeholder(true).fontSize)
        assertEquals(style.lineHeight, style.placeholder(true).lineHeight)
    }
}
