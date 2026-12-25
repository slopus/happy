package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.FailureReason
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.conversation.SpentCredits.Access
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The card of a turn that failed because the team's Happy credits ran out: who can pay, who is told whom to ask, and Retry always there. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SpentCreditsCardTest {
    @get:Rule val rule = createComposeRule()
    private val asked = mutableListOf<String>()
    private val spent = ConversationRow.Failure("f1:failure", "f1", FailureReason.CreditsSpent, retryable = true, resolved = false, kind = "usage_limit", createdAt = 1_000)

    private fun show(row: ConversationRow.Failure = spent, access: Access? = Access.Allowed, addedAt: Long = 0, capped: Boolean = false) = rule.setHappyContent {
        val actions = ConversationRowActions(
            legacy = MessageCallbacks(), onRetryFailure = { asked += "retry $it" }, loadMedia = { ByteArray(0) },
            credits = access?.let { SpentCredits(it, addedAt, capped) { asked += "add" } },
        )
        Column { ConversationRowView(row, userMessageBubblePalette(null, false), actions) }
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun noAddCredit() = rule.onNodeWithTag(ConversationRowTags.FAILURE_ADD_CREDIT).assertDoesNotExist()

    @Test fun whoeverMayPayAddsCreditAndCanStillRetry() {
        show()
        rule.onNodeWithText("Your team’s Happy credits have run out. Add credit to keep going.").assertIsDisplayed()
        rule.onNodeWithText("Add credit").assertIsDisplayed()
        val add = rule.node(ConversationRowTags.FAILURE_ADD_CREDIT).bounds
        val retry = rule.node(ConversationRowTags.FAILURE_RETRY).bounds
        assertTrue("side by side", retry.left >= add.right && retry.top < add.bottom)
        rule.onNodeWithTag(ConversationRowTags.FAILURE_ADD_CREDIT).performClick()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        assertEquals(listOf("add", "retry f1"), asked)
        shot("card-owner")
    }

    @Test fun aMemberIsToldToAskAnOwner() {
        show(access = Access.Denied)
        rule.onNodeWithText("Your team’s Happy credits have run out. Ask a server owner to add credit.").assertIsDisplayed()
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        assertEquals(listOf("retry f1"), asked)
        shot("card-member")
    }

    /** Until the server says who may pay, nobody gets the button and nobody is told they can't. */
    @Test fun beforeThePermissionsAreKnownThereIsOnlyRetry() {
        show(access = Access.Unknown)
        rule.onNodeWithText("Your team’s Happy credits have run out. Add credit to keep going.").assertIsDisplayed()
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).assertIsDisplayed()
    }

    @Test fun creditAddedSinceMakesRetryTheButton() {
        show(addedAt = 2_000)
        rule.onNodeWithText("Credit was added. Retry to keep going.").assertIsDisplayed()
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        assertEquals(listOf("retry f1"), asked)
        shot("card-credit-added")
    }

    /** Credit wouldn't help: not even just after some was added. */
    @Test fun aReachedCapOffersNoCreditAndKeepsRetry() {
        show(capped = true, addedAt = 2_000)
        rule.onNodeWithText("The team has reached its monthly spending cap. An owner can raise it in Happy Desktop.").assertIsDisplayed()
        rule.onNodeWithText("run out", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Credit was added", substring = true).assertDoesNotExist()
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        assertEquals(listOf("retry f1"), asked)
        shot("card-capped")
    }

    @Test fun anOrdinaryUsageLimitKnowsNoCap() {
        show(spent.copy(reason = FailureReason.UsageLimit("Claude")), capped = true)
        rule.onNodeWithText("Claude usage limit reached.").assertIsDisplayed()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).assertIsDisplayed()
    }

    @Test fun theNewestUnresolvedSpentFailureIsTheOneFollowed() {
        val later = spent.copy(messageId = "f2", createdAt = 2_000)
        assertEquals("f2", spentFailure(listOf(spent, later)))
        assertEquals("f1", spentFailure(listOf(spent, later.copy(resolved = true))))
        assertEquals(null, spentFailure(listOf(spent.copy(reason = FailureReason.UsageLimit("Claude")))))
    }

    /** Out again after that credit: the newer failure asks for more. */
    @Test fun aFailureAfterTheCreditAsksAgain() {
        show(spent.copy(createdAt = 3_000), addedAt = 2_000)
        rule.onNodeWithTag(ConversationRowTags.FAILURE_ADD_CREDIT).assertIsDisplayed()
    }

    @Test fun anOrdinaryUsageLimitIsAsItWas() {
        show(spent.copy(reason = FailureReason.UsageLimit("Claude")), addedAt = 2_000)
        rule.onNodeWithText("Claude usage limit reached.").assertIsDisplayed()
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).assertIsDisplayed()
        shot("card-usage-limit")
    }

    @Test fun aRetriedCardOffersNothing() {
        show(spent.copy(resolved = true))
        noAddCredit()
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).assertDoesNotExist()
    }

    @Test fun whoMayPayFollowsPaymentsManage() {
        assertEquals(Access.Allowed, Access.of(ServerPermissions(gated = true, granted = setOf(Permission.PAYMENTS_MANAGE))))
        assertEquals(Access.Denied, Access.of(ServerPermissions(gated = true, granted = setOf(Permission.CONTENT_WRITE))))
        assertEquals(Access.Unknown, Access.of(ServerPermissions.Unknown))
        assertEquals(Access.Allowed, Access.of(ServerPermissions.Ungated))
    }
}
