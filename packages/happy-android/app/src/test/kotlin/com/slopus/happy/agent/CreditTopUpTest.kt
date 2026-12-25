package com.slopus.happy.agent

import com.slopus.happy.agent.CreditTopUp.Step
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Add credit from a conversation, against happy-cluster's payments routes: which step comes first, and that only the server's word is a payment. */
class CreditTopUpTest {
    private val added = mutableListOf<Long>()
    private fun visit(server: FakePayments, saved: List<String> = emptyList()) = CreditTopUp(ClusterCredit(AgentClient(server, "t")), saved) { added += it }
    private val ten = Money(1000, "usd")

    @Test fun `a team with a card goes straight to the top-up, whatever the bonus`() = runTest {
        val topUp = visit(FakePayments(card = true, bonus = "available"))
        assertEquals(Step.Loading, topUp.state.value.step)
        topUp.load()
        assertEquals(Step.Credit, topUp.state.value.step)
    }

    @Test fun `a team with no card is offered one first only while the bonus is available`() = runTest {
        for ((bonus, step) in listOf("available" to Step.Card, "claimed" to Step.Credit, "notEligible" to Step.Credit, null to Step.Credit)) {
            val topUp = visit(FakePayments(card = false, bonus = bonus))
            topUp.load()
            assertEquals("bonus $bonus", step, topUp.state.value.step)
        }
        // A server that takes no payments now takes no card either.
        val off = visit(FakePayments(card = false, bonus = "available").apply { enabled = false })
        off.load()
        assertEquals(Step.Credit, off.state.value.step)
    }

    @Test fun `the card can be passed by, and a card added moves on with its bonus once granted`() = runTest {
        val skipped = visit(FakePayments(card = false, bonus = "available"))
        skipped.load()
        skipped.skipCard()
        assertEquals(Step.Credit, skipped.state.value.step)
        assertFalse(skipped.cardAdded)

        val server = FakePayments(card = false, bonus = "available")
        val topUp = visit(server)
        topUp.load()
        topUp.checkCard()
        assertEquals("no card yet", Step.Card, topUp.state.value.step)
        assertNull(topUp.state.value.bonus)
        server.addCard()
        topUp.checkCard()
        assertEquals(Step.Credit, topUp.state.value.step)
        assertEquals(ten, topUp.state.value.bonus)
        assertEquals(listOf(FakePayments.OPENED), added)
        assertFalse(topUp.state.value.paid)
    }

    @Test fun `a card without the grant promises nothing`() = runTest {
        val server = FakePayments(card = false, bonus = "available")
        val topUp = visit(server)
        topUp.load()
        server.card = true
        topUp.checkCard()
        assertEquals(Step.Credit, topUp.state.value.step)
        assertNull(topUp.state.value.bonus)
        assertTrue(added.isEmpty())
    }

    @Test fun `paid only once the server says so`() = runTest {
        val server = FakePayments()
        val topUp = visit(server)
        topUp.load()
        assertEquals("https://checkout.stripe.com/t1", topUp.start(ten))
        // Credit from anywhere else isn't this payment.
        server.available = 3
        topUp.check()
        assertFalse(topUp.state.value.paid)
        assertFalse("back without paying is no pending payment", topUp.state.value.pending)
        assertTrue(added.isEmpty())
        server.pay()
        topUp.check()
        assertTrue(topUp.state.value.paid)
        assertEquals(listOf(FakePayments.OPENED), added)
    }

    @Test fun `a payment Stripe took and the server hasn't heard of is pending, then paid`() = runTest {
        val server = FakePayments()
        val topUp = visit(server)
        topUp.load()
        topUp.start(ten)
        topUp.check(said = true)
        assertTrue(topUp.state.value.pending)
        assertFalse(topUp.state.value.paid)
        assertTrue(added.isEmpty())
        server.pay()
        topUp.check(event = true)
        assertTrue(topUp.state.value.paid)
        assertFalse(topUp.state.value.pending)
    }

    @Test fun `a payment that failed says so, and the next try is a top-up of its own`() = runTest {
        val server = FakePayments()
        val topUp = visit(server)
        topUp.load()
        topUp.start(ten)
        topUp.check(said = true)
        server.tops.single().state = "ended"
        topUp.check(event = true)
        assertTrue(topUp.state.value.ended)
        assertFalse(topUp.state.value.pending)
        assertFalse(topUp.state.value.paid)
        assertEquals("https://checkout.stripe.com/t2", topUp.start(ten))
        assertNotEquals(server.tops[0].key, server.tops[1].key)
        assertFalse(topUp.state.value.ended)
    }

    @Test fun `asking again for an amount answers the same top-up, and any opened here counts`() = runTest {
        val server = FakePayments()
        val topUp = visit(server)
        topUp.load()
        assertEquals(topUp.start(ten), topUp.start(ten))
        assertEquals(1, server.tops.size)
        topUp.start(Money(2000, "usd"))
        // The first page's payment comes in after the second was opened.
        server.pay(0)
        topUp.check()
        assertTrue(topUp.state.value.paid)
    }

    @Test fun `a visit brought back after its process died still knows its top-up`() = runTest {
        val server = FakePayments()
        val first = visit(server)
        first.load()
        first.start(ten)
        server.pay()
        val back = visit(server, first.saved())
        back.load()
        back.check()
        assertTrue(back.state.value.paid)
    }

    @Test fun `refused, out of reach and payments off are told apart`() = runTest {
        val refused = visit(FakePayments().apply { refusal = 403 to "forbidden" })
        refused.load()
        assertEquals(Step.Refused, refused.state.value.step)
        val failed = visit(FakePayments().apply { refusal = 500 to "internal" })
        failed.load()
        assertEquals(Step.Failed, failed.state.value.step)
        val server = FakePayments()
        val off = visit(server)
        off.load()
        server.refusal = 503 to "payments_unavailable"
        assertThrows(PaymentsUnavailable::class.java) { kotlinx.coroutines.runBlocking { off.start(ten) } }
        assertEquals(Step.Credit, off.state.value.step)
        assertFalse(off.state.value.paid)
    }
}
