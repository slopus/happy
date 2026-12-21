package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.compose.ui.unit.height
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatImage
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.ConversationMediaTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Onboarding chat v2 on the phone: several options ticked then sent together, an agent item's pictures, recordings,
 * links and files under its words, options with a picture as tiles, and the terms of use over Complete.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatV2Test {
    @get:Rule val rule = createComposeRule()

    private val asked = listOf(ChatItem("a1", ChatRole.Agent, "What will you use Happy for? Pick any.", null, "t"))
    private val uses = ChatInput.Options(
        listOf(ChatOption("a", "Research"), ChatOption("b", "Building software"), ChatOption("c", "Operations")),
        placeholder = "Or say it in your own words",
        multiple = true,
    )

    @Test fun severalAreTickedThenContinueSendsThemInTheOptionsOrder() {
        val sent = mutableListOf<List<String>>()
        val picked = mutableListOf<ChatOption>()
        val state = OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = uses, awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = { picked += it }, onPickAll = { sent += it }, onComplete = {}, onRetry = {}, onBack = {}) }
        // Nothing ticked: Continue is off.
        rule.node(ChatMediaTags.CONTINUE).assertIsNotEnabled()
        rule.node(ChatMediaTags.option("c")).performClick()
        rule.node(ChatMediaTags.option("a")).performClick()
        rule.node(ChatMediaTags.option("b")).performClick()
        // Ticked again: unticked.
        rule.node(ChatMediaTags.option("b")).performClick()
        rule.node(ChatMediaTags.CONTINUE).performClick()
        assertEquals(listOf(listOf("a", "c")), sent)
        // A tap ticks; it never sends one alone.
        assertEquals(emptyList<ChatOption>(), picked)
        // The field still takes words beside them, under the options and Continue.
        val continues = rule.node(ChatMediaTags.CONTINUE).bounds
        val field = rule.node(OnboardingChatTags.FIELD).bounds
        assertTrue("Continue ends over the field", continues.bottom < field.top)
    }

    @Test fun theAnswerOnItsWayReadsAsTheServersItemWill() {
        val labels = listOf("Research", "Operations").joinToString(", ")
        var state by mutableStateOf(OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = uses, awaiting = "a1", steady = true, avatar = ChatAvatar.Happy))
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        state = state.copy(pending = PendingChatMessage("a1", com.slopus.happy.connection.ChatMessage.Options(listOf("a", "c")), labels))
        rule.waitForIdle()
        rule.onNodeWithText("Research, Operations", useUnmergedTree = true).assertExists()
        rule.node(OnboardingChatTags.OPTIONS).assertDoesNotExist()
    }

    @Test fun picturesAndRecordingsFlowUnderTheWordsAndLinksAreRowsUnderThem() {
        val media = ChatMedia(load = { null }, fetch = { null })
        val items = listOf(
            ChatItem(
                "a1", ChatRole.Agent, "Here's a quick look.", null, "t",
                attachments = listOf(
                    ChatAttachment.Image(ChatImage(null, "ab".repeat(32), "image/png", 1024, 768)),
                    ChatAttachment.Video(ChatImage("https://cdn.example.com/tour.mp4", null), "A tour"),
                    ChatAttachment.Link("https://happy.engineering/docs", "How Happy works"),
                    ChatAttachment.Link("https://happy.engineering/guide.pdf", null, file = true),
                ),
            ),
        )
        val state = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, media = media) }
        val words = rule.onNodeWithText("Here's a quick look.", useUnmergedTree = true).bounds
        val tiles = rule.onAllNodesWithTag(ConversationMediaTags.TILE, useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals("the conversation's own tiles, a picture and a recording", 2, tiles.size)
        val attachments = rule.node(ChatMediaTags.ATTACHMENTS).bounds
        assertTrue("under the words", words.bottom < attachments.top)
        // On the agent's side: from its bubbles' leading edge.
        val bubbleStart = words.left - OnboardingChatSpec.paddingHorizontal
        assertDp("the attachments start where the bubble does", bubbleStart, attachments.left)
        // Rows: the title, else the host; and the host under it.
        rule.onNodeWithText("How Happy works", useUnmergedTree = true).assertExists()
        // The file has no title: its host is its title and under it.
        assertEquals(3, rule.onAllNodesWithText("happy.engineering", useUnmergedTree = true).fetchSemanticsNodes().size)
        val rows = rule.onAllNodesWithTag(ChatMediaTags.LINK, useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals(2, rows.size)
        assertTrue("links under the pictures", tiles.maxOf { it.bottom } <= rows.minOf { it.top })
        // A recording's tile opens the viewer on it, the chat's pictures and recordings its pages.
        assertNull(media.viewing)
        assertEquals(listOf(attachmentKey("a1", 0), attachmentKey("a1", 1)), media.entries.map { it.item.key })
        rule.node(ConversationMediaTags.PLAY).performClick()
        rule.waitForIdle()
        assertEquals(1, media.viewing)
    }

    @Test fun optionsWithAPictureAreTilesWithTheirLabelUnderAndATapPicksOne() {
        val faces = ChatInput.Options(
            listOf(
                ChatOption("calm", "Calm", ChatImage(null, "c".repeat(64), "image/png", 512, 512)),
                ChatOption("bright", "Bright", ChatImage(null, "d".repeat(64), "image/png", 512, 512)),
                ChatOption("bold", "Bold", ChatImage("https://cdn.example.com/bold.png", null)),
                ChatOption("again", "Try again"),
            ),
        )
        val picked = mutableListOf<ChatOption>()
        val items = listOf(ChatItem("a1", ChatRole.Agent, "Pick a face for Ada.", null, "t"))
        val state = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = faces, awaiting = "a1", steady = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = { picked += it }, onComplete = {}, onRetry = {}, onBack = {}, media = ChatMedia(load = { null }, fetch = { null })) }
        val tiles = listOf("calm", "bright", "bold").map { rule.node(ChatMediaTags.tile(it)).bounds }
        // Three across, one width, one top.
        tiles.forEach { assertDp("tile width", tiles[0].width, it.width); assertDp("tile top", tiles[0].top, it.top) }
        // The picture is square, the label under it.
        val label = rule.onNodeWithText("Calm", useUnmergedTree = true).bounds
        assertTrue(label.top >= tiles[0].top + tiles[0].width - 1.dp)
        // A plain option stays a row under the tiles.
        val again = rule.node(ChatMediaTags.option("again")).bounds
        assertTrue(again.top > tiles[0].bottom)
        rule.node(ChatMediaTags.tile("bright")).performClick()
        assertEquals(listOf("bright"), picked.map { it.id })
        // No Continue with one to pick.
        rule.node(ChatMediaTags.CONTINUE).assertDoesNotExist()
    }

    @Test fun theTermsOfUseAreOverComplete() {
        val items = listOf(
            ChatItem(
                "a1", ChatRole.Agent, "You're all set.", null, "t",
                attachments = listOf(ChatAttachment.Link("https://happy.engineering/terms", "Terms of use")),
            ),
        )
        val state = OnboardingChatState(items = items, status = ChatStatus.Completable, steady = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        val words = rule.onNodeWithText("You're all set.", useUnmergedTree = true).bounds
        val terms = rule.node(ChatMediaTags.LINK).bounds
        val complete = rule.node(OnboardingChatTags.COMPLETE).bounds
        assertTrue("the terms under the words", words.bottom < terms.top)
        assertTrue("and over Complete", terms.bottom < complete.top)
        rule.onNodeWithText("Terms of use", useUnmergedTree = true).assertExists()
    }

    @Test fun ticksOnTheirWayOutliveTheProcess() {
        val prefs = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getSharedPreferences("v2-pending", 0)
        val answers = PrefsPendingAnswers(prefs)
        val pending = PendingChatMessage("a1", com.slopus.happy.connection.ChatMessage.Options(listOf("a", "c")), "Research, Operations")
        answers.save("srv", pending)
        assertEquals(pending, answers.load("srv"))
    }

    private val tour = ChatAttachment.Video(
        ChatImage("https://www.youtube.com/watch?v=aqz-KE-bpKQ", null), "Big Buck Bunny", ChatAttachment.YouTube("aqz-KE-bpKQ"),
    )

    @Test fun aLoneYouTubeVideoIsItsOwnPlayerAtTheMessagesWidthIn16By9AndNeverOurs() {
        val probed = mutableListOf<Any>()
        val media = ChatMedia(load = { null }, fetch = { null }, probe = { probed += it; null })
        val items = listOf(ChatItem("a1", ChatRole.Agent, "Here's a short film.", null, "t", attachments = listOf(tour)))
        val state = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, media = media) }
        val words = rule.onNodeWithText("Here's a short film.", useUnmergedTree = true).bounds
        val embed = rule.node(ChatYouTubeTags.EMBED).bounds
        // The message's width: from the bubble's leading edge to where a bubble may end, and 16:9.
        val bubbleStart = words.left - OnboardingChatSpec.paddingHorizontal
        assertDp("starts where the bubble does", bubbleStart, embed.left)
        val column = 411.dp.coerceAtMost(OnboardingChatSpec.columnMaxWidth) - OnboardingChatSpec.inset * 2
        val message = minOf(column * OnboardingChatSpec.WIDTH, column - SetupStepCardSpec.face - SetupStepCardSpec.faceGap)
        assertDp("the message's width", message, embed.width)
        // 16:9, its height rounded to a whole dp as every recording's box is ([com.slopus.happy.conversation.MediaFlow.videoBox]).
        assertEquals("16:9", (embed.width * 9f / 16f).value, embed.height.value, 1f)
        // YouTube's still until it has loaded; none of our play circle, length or overlays.
        rule.node(ChatYouTubeTags.THUMBNAIL).assertExists()
        rule.node(ConversationMediaTags.PLAY).assertDoesNotExist()
        rule.node(ConversationMediaTags.DURATION).assertDoesNotExist()
        // Never ours to play: not in the viewer, and nothing of it read for a poster.
        assertEquals(emptyList<ChatViewerEntry>(), media.entries)
        rule.waitForIdle()
        assertEquals(emptyList<Any>(), probed)
    }

    @Test fun aYouTubePlayerThatFailsIsItsLink() {
        val media = ChatMedia(load = { null }, fetch = { null })
        val items = listOf(ChatItem("a1", ChatRole.Agent, "Here's a short film.", null, "t", attachments = listOf(tour)))
        val state = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy)
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, media = media) }
        rule.node(ChatYouTubeTags.EMBED).assertExists()
        rule.runOnIdle { media.youtubeFailed += attachmentKey("a1", 0) }
        rule.waitForIdle()
        rule.node(ChatYouTubeTags.EMBED).assertDoesNotExist()
        rule.node(ChatMediaTags.LINK).assertExists()
        rule.onNodeWithText("Big Buck Bunny", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("youtube.com", useUnmergedTree = true).assertExists()
    }

    @Test fun thePlayersPageIsTheOfficialEmbedWithItsBrandingUntouched() {
        val page = youTubePage(ChatAttachment.YouTube("aqz-KE-bpKQ", 30))
        assertTrue(page.contains("src=\"https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0&start=30&enablejsapi=1&origin=https%3A%2F%2Fhappy.engineering\""))
        assertTrue(page.contains("allowfullscreen"))
        assertFalse(page.contains("modestbranding"))
        assertFalse(page.contains("controls=0"))
    }
}
