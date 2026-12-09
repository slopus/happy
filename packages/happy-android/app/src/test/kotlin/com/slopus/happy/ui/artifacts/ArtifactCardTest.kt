package com.slopus.happy.ui.artifacts

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.toSize
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.conversation.ConversationRowTags
import com.slopus.happy.ui.conversation.ConversationRowView
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A conversation's artifact card, as iOS's `ChatMediaPlan.card(artifact:)` and desktop's `ArtifactTypeGlyph` draw it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ArtifactCardTest {
    @get:Rule val rule = createComposeRule()

    @Test fun theGlyphFollowsTheType() {
        assertEquals(Ionicon.DocumentTextOutline, artifactCardGlyph("markdown"))
        assertEquals(Ionicon.GlobeOutline, artifactCardGlyph("html"))
        assertEquals(Ionicon.ImageOutline, artifactCardGlyph("image"))
        assertEquals(Ionicon.Images, artifactCardGlyph("image_series"))
        assertEquals(Ionicon.Videocam, artifactCardGlyph("video"))
        assertEquals(Ionicon.DocumentOutline, artifactCardGlyph("document"))
        assertEquals(Ionicon.CubeOutline, artifactCardGlyph("chart"))
    }

    @Test fun aCreationNamesItsKindAChangeItsVersion() {
        val opened = ArrayList<String>()
        rule.setHappyContent {
            val actions = ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) }, onOpenArtifact = { opened += it.artifactId })
            Column {
                ConversationRowView(ConversationRow.Artifact("r1", "a1", "Release notes", "markdown", 1), userMessageBubblePalette(null, false), actions)
                ConversationRowView(ConversationRow.Artifact("r2", "a2", "", "image_series", 3, "latest"), userMessageBubblePalette(null, false), actions)
            }
        }
        rule.onNodeWithText("Markdown").assertExists()
        rule.onNodeWithText("Untitled artifact").assertExists()
        rule.onNodeWithText("Image series · Version 3").assertExists()
        rule.onNodeWithText("Release notes").performClick()
        assertEquals(listOf("a1"), opened)
    }

    /** Steve: an artifact is never drawn under its card, whatever `display` its version asks for; its card, with its picture where it has one, opens it. */
    @Test fun anArtifactIsOnlyEverItsCard() {
        val opened = ArrayList<String>()
        rule.setHappyContent {
            val actions = ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) }, onOpenArtifact = { opened += it.artifactId })
            Column {
                ConversationRowView(ConversationRow.Artifact("r1", "p1", "Voice waveform", "html", 2, "latest"), userMessageBubblePalette(null, false), actions)
                ConversationRowView(ConversationRow.Artifact("r2", "g1", "Stats", "gen_ui", 1, "latest"), userMessageBubblePalette(null, false), actions)
            }
        }
        rule.onNodeWithText("Web page · Version 2").assertExists()
        rule.onNodeWithText("Gen UI").assertExists()
        assertEquals(2, rule.onAllNodesWithTag(ConversationRowTags.ARTIFACT).fetchSemanticsNodes().size)
        // Each holds the lists' 72 × 40 slot from the first frame, a picture or its kind's tile.
        val slots = rule.onAllNodesWithTag(ConversationRowTags.ARTIFACT_SLOT, useUnmergedTree = true).fetchSemanticsNodes()
        assertEquals(2, slots.size)
        slots.forEach { assertEquals(Size(72f * 3, 40f * 3), it.size.toSize()) }
        rule.onNodeWithText("Voice waveform").performClick()
        assertEquals(listOf("p1"), opened)
    }

    @Test fun aCoversBackgroundIsItsColour() {
        assertEquals(Color(0xFF0B0B0F), cssColor("#0b0b0f"))
        assertEquals(Color(0xFFAABBCC), cssColor("#abc"))
        assertEquals(Color(0x80112233), cssColor("#11223380"))
    }
}
