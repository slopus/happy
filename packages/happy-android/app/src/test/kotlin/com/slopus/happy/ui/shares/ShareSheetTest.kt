package com.slopus.happy.ui.shares

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerChat
import com.slopus.happy.ui.picker.ChatPickerContent
import com.slopus.happy.ui.picker.ChatPickerOrder
import com.slopus.happy.ui.picker.ChatPickerTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The one share sheet: "Share <name>", Copy link and Share, then the same chats whatever Share opened it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ShareSheetTest {
    @get:Rule val rule = createComposeRule()

    private val link = "https://acme.happybases.com/agents/a-bot?as=bot"
    private val general = ChatDestination.Channel("c-general")
    private val task = ChatDestination.Agent("a-task")
    private val chats = ChatPickerContent(
        mapOf(general to ChatPickerChat(general, "general"), task to ChatPickerChat(task, "Fix login crash")),
        ChatPickerOrder(recent = listOf(general, task)),
        settled = true,
    )

    // Every kind of entry point the app has: what it passes is only what it shares.
    private val entries = listOf(
        Shareable(HappyLink.Reference(HappyReferenceKind.Agent, "a-bot"), "Release Bot", HappyShareRole.Bot),
        Shareable(HappyLink.Reference(HappyReferenceKind.Agent, "a-task"), "Fix login crash", HappyShareRole.Task),
        Shareable(HappyLink.Reference(HappyReferenceKind.Agent, "a-sub"), "Write migration", HappyShareRole.Subtask),
        Shareable(HappyLink.Reference(HappyReferenceKind.Surface, "c-general"), "#general"),
        Shareable(HappyLink.Reference(HappyReferenceKind.User, "u-ann"), "Ann Lee"),
        Shareable(HappyLink.Reference(HappyReferenceKind.Artifact, "r-q4"), "Q4 report"),
        Shareable(HappyLink.Space("s-launch"), "Launch dashboard"),
        Shareable(HappyLink.SurfaceFile("v-files", "docs/plan.md"), "plan.md"),
        Shareable(HappyLink.Message(HappyLink.MessagePlace.Channel("c-general"), "m1"), "Message"),
        Shareable(HappyLink.Settings("members"), "Settings"),
    )

    @Test
    fun everyEntryPointListsTheSameChats() {
        val sheet = ShareSheet(null, null, null, fixedLink = { link }, fixedChats = chats)
        rule.setHappyContent { ShareSheetHost(sheet) }
        for (entry in entries) {
            rule.runOnIdle { sheet.open(entry) }
            rule.onNodeWithTag(ShareSheetTags.TITLE, useUnmergedTree = true).assertIsDisplayed()
            rule.onNodeWithText("Share ${entry.title}").assertIsDisplayed()
            rule.onNodeWithTag(ShareSheetTags.COPY, useUnmergedTree = true).assertIsDisplayed()
            rule.onNodeWithTag(ShareSheetTags.SYSTEM, useUnmergedTree = true).assertIsDisplayed()
            rule.onNodeWithTag(ChatPickerTags.chat(general), useUnmergedTree = true).assertIsDisplayed()
            rule.onNodeWithTag(ChatPickerTags.chat(task), useUnmergedTree = true).assertIsDisplayed()
            // The link itself is never shown.
            assertEquals(0, rule.onAllNodesWithText(link, substring = true).fetchSemanticsNodes().size)
            rule.runOnIdle { sheet.shown = null }
        }
    }

    @Test
    fun pickingAChatPutsTheSheetAway() {
        var picked: Pair<Shareable, ChatDestination>? = null
        val sheet = ShareSheet(null, null, null, fixedLink = { link }, fixedChats = chats, fixedPick = { shareable, destination -> picked = shareable to destination })
        rule.setHappyContent { ShareSheetHost(sheet) }
        rule.runOnIdle { sheet.open(entries[0]) }
        rule.onNodeWithTag(ChatPickerTags.chat(task), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(entries[0] to task, picked)
        assertNull(sheet.shown)
    }

    private val forward = com.slopus.happy.messaging.PendingForward.of(com.slopus.happy.messaging.ChannelMessage("m1", "c-general", 1, "u-ann", "Hi"), public = true)

    @Test
    fun forwardIsTheSameSheetUnderItsOwnTitle() {
        var picked: Pair<Shareable, ChatDestination>? = null
        val sheet = ShareSheet(null, null, null, fixedLink = { shareable -> link.takeIf { shareable.link != null } }, fixedChats = chats, fixedPick = { shareable, destination -> picked = shareable to destination })
        rule.setHappyContent { ShareSheetHost(sheet) }
        rule.runOnIdle { sheet.open(Shareable.forward(forward, linked = true)) }
        rule.onNodeWithText("Forward message").assertIsDisplayed()
        rule.onNodeWithTag(ShareSheetTags.COPY, useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag(ShareSheetTags.SYSTEM, useUnmergedTree = true).assertIsDisplayed()
        rule.runOnIdle { sheet.close() }
        // With no link of its own, only the chats.
        val unlinked = Shareable.forward(forward, linked = false)
        rule.runOnIdle { sheet.open(unlinked) }
        rule.onNodeWithTag(ShareSheetTags.COPY, useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("This has no link on this server.").assertDoesNotExist()
        rule.onNodeWithTag(ChatPickerTags.chat(general), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(unlinked to general, picked)
        assertNull(sheet.shown)
    }

    @Test
    fun copyLinkSaysCopied() {
        val sheet = ShareSheet(null, null, null, fixedLink = { link }, fixedChats = chats)
        rule.setHappyContent { ShareSheetHost(sheet) }
        rule.runOnIdle { sheet.open(entries[0]) }
        rule.onNodeWithTag(ShareSheetTags.COPY, useUnmergedTree = true).performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
    }
}
