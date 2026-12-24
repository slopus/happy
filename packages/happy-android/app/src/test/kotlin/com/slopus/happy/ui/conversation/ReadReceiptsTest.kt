package com.slopus.happy.ui.conversation

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.MessageDelivery
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.MessageReads
import com.slopus.happy.conversation.PersonRead
import com.slopus.happy.conversation.ReceiptPolicy
import com.slopus.happy.conversation.ReceiptState
import com.slopus.happy.conversation.Problem
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Read receipts on screen (§5): one tick sent, two grey the agent's, two in the accent once a
 * person read it; who read it as "Read by agent", "Read by Ann · time" and "+N more", and nothing
 * but that receipts are off where they are.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ReadReceiptsTest {
    @get:Rule
    val rule = createComposeRule()

    private val on = ReceiptPolicy(enabled = true, conversation = true, readTimes = true, readTimesDays = 30, sendReceipts = true, canChange = true)
    private val names = mapOf("ann" to "Ann Lee", "bo" to "Bo")

    private fun show(reads: MessageReads) {
        rule.setHappyContent { Column { ReadByLines(reads, { names[it] ?: it }) { at -> "t$at" } } }
        rule.waitForIdle()
    }

    @Test fun theAgentAndEachPersonAreSaidWithTheirTimesThenHowManyMore() {
        show(MessageReads("m1", ReceiptState.People, agent = true, agentAt = 5, people = listOf(PersonRead("ann", 7), PersonRead("bo", null)), peopleCount = 4, more = false, policy = on))
        rule.node(ReceiptTags.AGENT).assertTextEquals("Read by agent · t5")
        val people = rule.onAllNodesWithTag(ReceiptTags.PERSON)
        people.assertCountEquals(2)
        people[0].assertTextEquals("Read by Ann Lee · t7")
        people[1].assertTextEquals("Read by Bo")
        rule.node(ReceiptTags.MORE).assertTextEquals("+2 more")
        rule.onAllNodesWithTag(ReceiptTags.NONE).assertCountEquals(0)
    }

    @Test fun nobodyYetSaysSo() {
        show(MessageReads("m1", ReceiptState.Sent, agent = false, agentAt = null, people = emptyList(), peopleCount = 0, more = false, policy = on))
        rule.node(ReceiptTags.NONE).assertTextEquals("Not read yet")
    }

    @Test fun offHereListsNobody() {
        show(MessageReads("m1", ReceiptState.Sent, agent = true, agentAt = 5, people = listOf(PersonRead("ann", 7)), peopleCount = 1, more = false, policy = on.copy(enabled = false, conversation = false)))
        rule.node(ReceiptTags.OFF).assertTextEquals("Read receipts are off in this conversation")
        rule.onAllNodesWithTag(ReceiptTags.PERSON).assertCountEquals(0)
        rule.onAllNodesWithTag(ReceiptTags.AGENT).assertCountEquals(0)
    }

    private fun user(delivery: Delivery, receipt: ReceiptState?) =
        ConversationRow.User("m:user", "m", "Hi", parseMarkdown("Hi"), emptyList(), delivery, receipt = receipt)

    @Test fun eachStateWearsItsMark() {
        assertEquals(MessageDelivery.Received, deliveryOf(user(Delivery.Pending, null)))
        assertEquals(MessageDelivery.Accepted, deliveryOf(user(Delivery.Sent, null)))
        assertEquals(MessageDelivery.Received, deliveryOf(user(Delivery.Sent, ReceiptState.Sent)))
        assertEquals(MessageDelivery.Accepted, deliveryOf(user(Delivery.Pending, ReceiptState.Agent)))
        assertEquals(MessageDelivery.Read, deliveryOf(user(Delivery.Sent, ReceiptState.People)))
        assertEquals(MessageDelivery.Sending, deliveryOf(user(Delivery.Sending, ReceiptState.People)))
        assertEquals(MessageDelivery.Failed, deliveryOf(user(Delivery.Failed(Problem.Unknown), ReceiptState.People)))
    }
}
