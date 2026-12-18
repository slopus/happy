package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CardSetup
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentsUnavailable
import com.slopus.happy.agent.Promotion
import com.slopus.happy.agent.TopUp
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan.Stance
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** A Happy Cloud server's onboarding gates, read as T09's contract v6 says, and desktop's flow over the ones a phone shows. */
class CloudOnboardingTest {
    private fun parse(text: String) = CloudOnboarding.parse(Json.parseToJsonElement(text).jsonObject)

    private val contract = """{
      "finished": false, "completed": true, "blocking": ["paymentMethod"],
      "owners": [{"userId":"u1","name":"Olga Petrova"}],
      "gates": [
        {"id":"profile","scope":"member","requirement":"required","status":"done","blocking":false,"canComplete":true,"data":{}},
        {"id":"avatar","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
        {"id":"adminBot","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,
         "data":{"botId":"b1","agentId":"a1","name":"Chief of Staff","version":"v1","title":"Name your admin bot","avatar":{"kind":"image","thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j3A","source":"system"},
                 "points":["Changes settings","Connects tools","Builds a system"],"note":"Only owners can talk to it."}},
        {"id":"inference","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"connected":[],"freeModel":true}},
        {"id":"plugins","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,
         "data":{"required":["github"],"plugins":[{"id":"github","name":"GitHub","required":true,"active":false}]}},
        {"id":"teammates","scope":"server","requirement":"optional","status":"skipped","blocking":false,"canComplete":true,"data":{"invited":false,"members":1}},
        {"id":"mobileApp","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,
         "data":{"registered":false,"appStoreUrl":"https://apps.apple.com/x","playStoreUrl":"https://play.google.com/x"}},
        {"id":"paymentMethod","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{"hasPaymentMethod":false,"hasCredit":true}}
      ]
    }"""

    @Test
    fun theContractsGatesReadInTheServersOrder() {
        val onboarding = parse(contract)
        // v5: `finished` decides, not `completed`.
        assertFalse(onboarding.finished)
        assertEquals(listOf("Olga Petrova"), onboarding.owners)
        // The retired avatar and adminBot gates are never steps.
        assertEquals(listOf("profile", "inference", "plugins", "teammates", "mobileApp", "paymentMethod"), onboarding.gates.map { it.id })
        assertEquals(Kind.Inference(emptyList(), freeModel = true), onboarding.gate("inference")!!.kind)
        assertEquals(listOf("github"), (onboarding.gate("plugins")!!.kind as Kind.Plugins).required)
        assertEquals("https://play.google.com/x", (onboarding.gate("mobileApp")!!.kind as Kind.MobileApp).playStoreUrl)
        assertEquals(Kind.PaymentMethod, onboarding.gate("paymentMethod")!!.kind)
        assertEquals(Status.Skipped, onboarding.gate("teammates")!!.status)
        assertEquals(Kind.Computer(), parse("""{"finished":false,"gates":[{"id":"computer","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}}]}""").gates.single().kind)
    }

    @Test
    fun fallbackAServerWithoutGatesHasNoFlow() {
        // Before gates: today's sign-in name step and home, nothing more.
        val legacy = parse("""{"completed":false,"steps":{"profile":{"done":false}}}""")
        assertTrue(legacy.legacy)
        assertTrue(legacy.finished)
        assertNull(OnboardingPlan.of(legacy).current)
    }

    @Test
    fun aServerBeforeFinishedIsReadByCompleted() {
        assertTrue(parse("""{"completed":true,"gates":[]}""").finished)
        assertFalse(parse("""{"completed":false,"gates":[]}""").finished)
    }

    private fun gate(id: String, requirement: Requirement = Requirement.Optional, status: Status = Status.Open, canComplete: Boolean = true, kind: Kind? = null) =
        OnboardingGate(id, Scope.Member, requirement, status, canComplete = canComplete, kind = kind ?: if (id == "profile") Kind.Profile else Kind.Unknown)

    private val inference = Kind.Inference(emptyList(), false)
    private val plugins = Kind.Plugins(emptyList(), emptyList())
    private val teammates = Kind.Teammates(false, 1)
    private val mobileApp = Kind.MobileApp(false, null, null)

    @Test
    fun nothingLatchesAGateMadeRequiredLaterBlocksAgain() {
        val before = parse("""{"finished":true,"gates":[{"id":"teammates","scope":"server","requirement":"optional","status":"skipped","blocking":false,"canComplete":true,"data":{}}]}""")
        assertNull(OnboardingPlan.of(before).current)
        val after = parse("""{"finished":false,"blocking":["teammates"],"gates":[{"id":"teammates","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{"invited":false,"members":1}}]}""")
        assertEquals("teammates", OnboardingPlan.of(after, setOf("teammates")).current?.id)
    }

    private class Server(private val answers: Map<String, Pair<Int, String>>) : Transport {
        val asked = mutableListOf<String>()
        var lastBody: String? = null
        var lastCredential: String? = null
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            lastBody = body?.decodeToString()
            lastCredential = credential
            val (status, text) = answers["$method $path"] ?: (404 to """{"error":"Not found","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    @Test
    fun interviewIsReadFromTheWorkspaceAsItsCreator() = runBlocking {
        val request = "GET /v0/onboarding/interview"
        val server = Server(mapOf(request to (200 to """{"avatar":"happy","items":[
            {"id":"1","role":"agent","text":"Hello","created_at":"2026-01-02T00:00:00Z","option_id":null},
            {"id":"2","role":"user","text":"Solo","created_at":"2026-01-02T00:00:02Z","option_id":"one"}]}""")))
        val (items, avatar) = OnboardingApi.interview(AgentClient(server, "workspace-token"))
        assertEquals(com.slopus.happy.connection.ChatAvatar.Happy, avatar)
        assertEquals(listOf(request), server.asked)
        assertEquals("workspace-token", server.lastCredential)
        assertEquals(listOf("Hello", "Solo"), items.map { it.text })
        assertEquals("one", items.last().optionId)
        assertNull(server.lastBody)
    }

    @Test
    fun skipAndCompleteGoToTheirRoutes() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/onboarding/gates/teammates/skip" to (200 to """{"finished":true,"gates":[]}"""),
                "POST /v0/onboarding/complete" to (409 to """{"code":"onboarding_incomplete","blocking":["paymentMethod"]}"""),
            ),
        )
        val client = AgentClient(server, "t")
        assertTrue(OnboardingApi.skip(client, "teammates").finished)
        try {
            OnboardingApi.complete(client)
            fail()
        } catch (e: OnboardingIncomplete) {
            assertEquals(listOf("paymentMethod"), e.blocking)
        }
        assertEquals(listOf("POST /v0/onboarding/gates/teammates/skip", "POST /v0/onboarding/complete"), server.asked)
    }

    /** Adding a card and buying credit are phone steps (Steve, 2026-12-15 and 2026-12-16), for an owner; only a computer is passed over. */
    @Test
    fun theCardAndTheCreditAreSteps() {
        val owner = parse("""{"finished":false,"gates":[
            {"id":"paymentMethod","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"hasPaymentMethod":false}},
            {"id":"payment","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,
             "data":{"amounts":[500,1000,2000],"currency":"usd","requiredForInference":false,"hasCredit":false,"hasPaymentMethod":false}},
            {"id":"computer","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"own":false}}
        ]}""")
        val plan = OnboardingPlan.of(owner)
        assertEquals("paymentMethod", plan.current?.id)
        assertEquals(listOf("paymentMethod", "payment"), plan.sequence)
        assertEquals(Stance.Act, plan.stance)
        assertTrue(plan.skippable)
        assertTrue(OnboardingPlan.passesOver(owner.gate("computer")!!))
        assertFalse(OnboardingPlan.passesOver(owner.gate("payment")!!))
        assertEquals(Kind.Payment(listOf(500L, 1000L, 2000L), "usd"), owner.gate("payment")!!.kind)
        // Past the card, the top-up is next.
        val next = OnboardingPlan.of(owner, passed = setOf("paymentMethod"))
        assertEquals("payment", next.current?.id)
        assertTrue(next.skippable)
        // A member without payments.manage can't add one: an optional card or top-up is never their step.
        val member = parse("""{"finished":false,"gates":[
            {"id":"paymentMethod","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":false,"data":{}},
            {"id":"payment","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":false,"data":{}}
        ]}""")
        assertNull(OnboardingPlan.of(member).current)
        // Once the server has a card, the step on screen is done and Continue (or the step itself) leaves it.
        val done = parse("""{"finished":true,"gates":[
            {"id":"paymentMethod","scope":"server","requirement":"optional","status":"done","blocking":false,"canComplete":true,"data":{"hasPaymentMethod":true}},
            {"id":"payment","scope":"server","requirement":"optional","status":"done","blocking":false,"canComplete":true,"data":{"hasCredit":true}}
        ]}""")
        assertTrue(OnboardingPlan.of(done, pinned = "paymentMethod").currentDone)
        assertTrue(OnboardingPlan.of(done, pinned = "payment").currentDone)
    }

    /** Payments off on the server: both payment steps are passed over though the server says they can be completed; one that holds the person stays. */
    @Test
    fun paymentsOffPassesOverBothPaymentSteps() {
        val onboarding = parse("""{"finished":false,"gates":[
            {"id":"paymentMethod","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
            {"id":"payment","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
            {"id":"teammates","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}
        ]}""")
        assertTrue(onboarding.asksPayments)
        assertEquals(onboarding, onboarding.withPaymentsOff(false))
        assertEquals(listOf("teammates"), OnboardingPlan.of(onboarding.withPaymentsOff(true)).gates.map { it.id })
        val required = onboarding.copy(gates = onboarding.gates.map { if (it.id == "payment") it.copy(requirement = Requirement.Required, blocking = true) else it })
        assertEquals(listOf("payment", "teammates"), required.withPaymentsOff(true).gates.map { it.id })
        val done = onboarding.copy(gates = onboarding.gates.map { if (it.payment) it.copy(status = Status.Done) else it })
        assertFalse(done.asksPayments)
    }

    /** Required on Happy Inference with no credit: it holds the person, no Skip; the amounts are the server's, read leniently. */
    @Test
    fun aRequiredTopUpHoldsThePersonWithTheServersAmounts() {
        val required = parse("""{"finished":false,"blocking":["payment"],"gates":[
            {"id":"payment","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,
             "data":{"amounts":[500,1000,2000],"currency":"usd","requiredForInference":true,"hasCredit":false,"hasPaymentMethod":true}}
        ]}""")
        val plan = OnboardingPlan.of(required)
        assertEquals("payment", plan.current?.id)
        assertTrue(plan.blocked)
        assertFalse(plan.skippable)
        val payment = plan.current!!.kind as Kind.Payment
        assertEquals(Kind.Payment(listOf(500L, 1000L, 2000L), "usd", requiredForInference = true, hasCredit = false, hasPaymentMethod = true), payment)
        assertEquals(1000L, payment.initial)
        fun read(data: String) = parse("""{"finished":false,"gates":[{"id":"payment","scope":"server","requirement":"optional","status":"open","canComplete":true,"data":$data}]}""")
            .gate("payment")!!.kind as Kind.Payment
        // No amounts, or none readable: the standard three, in dollars.
        assertEquals(Kind.Payment(), read("{}"))
        assertEquals(listOf(500L, 1000L, 2000L), read("""{"amounts":["five",-1,0],"currency":""}""").amounts)
        // Other amounts: the middle one first where $10 isn't offered.
        val euros = read("""{"amounts":[2500,5000,10000],"currency":"EUR"}""")
        assertEquals("eur", euros.currency)
        assertEquals(5000L, euros.initial)
    }

    @Test
    fun theCardBonusIsReadAndAnythingElseIsNone() = runBlocking {
        val path = "GET /v0/promotions/card-bonus"
        val available = Server(mapOf(path to (200 to """{"id":"card-bonus","title":"Card bonus","description":"d","howTo":"h",
            "reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"available","claimedAt":null,"reason":null,"endsAt":null,
            "headline":"$10 to try everything","perks":[{"emoji":"🎨","title":"Image generation","detail":"Nano Banana Pro, Seedream and more"},{"emoji":"🎬"},
            {"emoji":"🌐","title":"External browsers"}]}""")))
        val promotion = Promotion.read(AgentClient(available, "t"), Promotion.CARD_BONUS)!!
        assertEquals(listOf(path), available.asked)
        assertEquals(Promotion.Status.Available, promotion.status)
        assertEquals(Promotion.Reward(Money(1000, "usd"), 30), promotion.reward)
        assertEquals("$10 to try everything", promotion.headline)
        // A perk without a title is left out; one without a detail keeps its title.
        assertEquals(
            listOf(Promotion.Perk("🎨", "Image generation", "Nano Banana Pro, Seedream and more"), Promotion.Perk("🌐", "External browsers", "")),
            promotion.perks,
        )
        assertEquals("$10", promotion.reward.credit.short(java.util.Locale.US))
        assertEquals("$12.50", Money(1250, "usd").short(java.util.Locale.US))
        val claimed = Server(mapOf(path to (200 to """{"id":"card-bonus","reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"claimed","claimedAt":1765800000000}""")))
        val read = Promotion.read(AgentClient(claimed, "t"), Promotion.CARD_BONUS)!!
        assertEquals(1765800000000, read.claimedAt)
        // An older server without the page's words: no headline, no perks.
        assertEquals("", read.headline)
        assertEquals(emptyList<Promotion.Perk>(), read.perks)
        // Switched off, refused, or a status this build doesn't know: no promotion.
        assertNull(Promotion.read(AgentClient(Server(mapOf(path to (404 to """{"code":"promotion_not_found"}"""))), "t"), Promotion.CARD_BONUS))
        assertNull(Promotion.read(AgentClient(Server(mapOf(path to (500 to """{"code":"internal"}"""))), "t"), Promotion.CARD_BONUS))
        assertNull(Promotion.read(AgentClient(Server(mapOf(path to (200 to """{"id":"card-bonus","reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"later"}"""))), "t"), Promotion.CARD_BONUS))
    }

    @Test
    fun addingACardAsksStripesPageForTheApp() = runBlocking {
        val setup = "POST /v0/payments/setup"
        val server = Server(mapOf(setup to (200 to """{"url":"https://checkout.stripe.com/c/pay/x"}"""), "POST /v0/payments/sync" to (200 to "{}")))
        val client = AgentClient(server, "t")
        assertEquals("https://checkout.stripe.com/c/pay/x", CardSetup.start(client))
        assertEquals("""{"returnTo":"app"}""", server.lastBody)
        CardSetup.sync(client)
        assertEquals(listOf(setup, "POST /v0/payments/sync"), server.asked)
        // A server that takes no payments now leaves only Skip for now.
        val off = Server(mapOf(setup to (503 to """{"error":"Payments are unavailable","code":"payments_unavailable"}""")))
        try {
            CardSetup.start(AgentClient(off, "t"))
            fail()
        } catch (_: PaymentsUnavailable) {
        }
    }

    @Test
    fun addingCreditAsksStripesPageForTheAmount() = runBlocking {
        val path = "POST /v0/payments/top-ups"
        val server = Server(mapOf(path to (201 to """{"topUp":{"id":"t1","amount":{"minor":1000,"currency":"usd"},"state":"open"},"url":"https://checkout.stripe.com/c/pay/t"}""")))
        assertEquals("https://checkout.stripe.com/c/pay/t", TopUp.start(AgentClient(server, "t"), Money(1000, "usd"), "visit-1000"))
        assertEquals(listOf(path), server.asked)
        assertEquals("""{"amount":{"minor":1000,"currency":"usd"},"idempotencyKey":"visit-1000","returnTo":"app"}""", server.lastBody)
        // Paid or ended already: no page.
        val paid = Server(mapOf(path to (201 to """{"topUp":{"id":"t1","amount":{"minor":1000,"currency":"usd"},"state":"paid"},"url":null}""")))
        assertNull(TopUp.start(AgentClient(paid, "t"), Money(1000, "usd"), "k"))
        // A server that takes no payments now, as for a card.
        val off = Server(mapOf(path to (503 to """{"error":"Payments are unavailable","code":"payments_unavailable"}""")))
        try {
            TopUp.start(AgentClient(off, "t"), Money(1000, "usd"), "k")
            fail()
        } catch (_: PaymentsUnavailable) {
        }
    }

    @Test
    fun reclaimNamesOnlyTheGrantThePhoneSaw() = runBlocking {
        val path = "POST /v0/onboarding/desktop/cancel"
        val server = Server(mapOf(path to (200 to """{"cancelled":false}""")))
        OnboardingApi.cancelDesktop(AgentClient(server, "t"), "current")
        assertEquals(listOf(path), server.asked)
        assertEquals("""{"handoffId":"current"}""", server.lastBody)
    }

    @Test
    fun completeAnswersWhereTheServerLandsThePerson() = runBlocking {
        // Everyone, owner or member, lands on their own Chief of Staff conversation; `home` goes home.
        val chief = Server(mapOf("POST /v0/onboarding/complete" to (200 to """{"completed":true,"landOn":"chief","landingAgentId":"a-chief"}""")))
        assertEquals("a-chief", OnboardingApi.complete(AgentClient(chief, "t")).agent)
        val home = Server(mapOf("POST /v0/onboarding/complete" to (200 to """{"completed":true,"landOn":"home"}""")))
        assertNull(OnboardingApi.complete(AgentClient(home, "t")).agent)
        // An agent with no `chief` landing is not one to open.
        val other = Server(mapOf("POST /v0/onboarding/complete" to (200 to """{"completed":true,"landOn":"joy","landingAgentId":"a-joy"}""")))
        assertNull(OnboardingApi.complete(AgentClient(other, "t")).agent)
    }

    /**
     * Signed in on the phone alone, with Happy Desktop already signed in to the server (its word,
     * `desktop`), or, from a server that doesn't say, one of the person's own computers running work:
     * no step asks them to set up a desktop. Nothing known of one, it still asks. As iOS's.
     */
    @Test
    fun aPersonWithADesktopIsNeverAskedToSetOneUp() {
        fun read(handoff: String, computer: String = "") = parse(
            """{"finished":false,"desktopHandoff":$handoff,"gates":[
              {"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}$computer]}""",
        )
        val own = """,{"id":"computer","scope":"member","requirement":"optional","status":"done","canComplete":true,"data":{"own":true}}"""
        val none = """,{"id":"computer","scope":"member","requirement":"optional","status":"open","canComplete":true,"data":{"own":false}}"""
        listOf(
            read("""{"state":"none","required":false,"desktop":true}""") to false,
            read("""{"state":"none","required":true,"desktop":true}""") to false,
            read("""{"state":"none","required":false,"desktop":true}""", none) to false,
            read("""{"state":"none","required":false}""", own) to false,
            read("""{"state":"none","required":false,"desktop":false}""", own) to true,
            read("""{"state":"none","required":false,"desktop":null}""", none) to true,
            read("""{"state":"none","required":false}""") to true,
        ).forEach { (onboarding, asks) ->
            assertEquals(onboarding.desktopHandoff.toString(), asks, onboarding.withComputerStep(null).gate(OnboardingGate.CONTINUE_ON_COMPUTER) != null)
        }
        assertEquals(Kind.Computer(own = true), read("""{"state":"none","required":false}""", own).gate("computer")?.kind)
        // Older servers, without the handoff, read the computer gate the same way.
        val older = parse(
            """{"finished":false,"gates":[
              {"id":"inference","scope":"member","requirement":"required","status":"done","canComplete":true},
              {"id":"computer","scope":"member","requirement":"optional","status":"done","canComplete":true,"data":{"own":true}}]}""",
        )
        assertNull(older.withComputerStep(null).gate(OnboardingGate.CONTINUE_ON_COMPUTER))
        assertTrue("a desktop that isn't a boolean is a broken answer", runCatching { read("""{"state":"none","required":false,"desktop":"yes"}""") }.isFailure)
    }

    /**
     * The notification permission already decided on this phone: Turn on notifications is passed
     * over, never shown, unless the gate holds the person; undecided, it stays where the server put it.
     */
    @Test
    fun aDecidedNotificationPermissionPassesTheMobileAppGateOver() {
        fun read(requirement: String, blocking: Boolean) = parse(
            """{"finished":false,"blocking":${if (blocking) "[\"mobileApp\"]" else "[]"},"gates":[
              {"id":"mobileApp","scope":"member","requirement":"$requirement","status":"open","blocking":$blocking,"canComplete":true,"data":{"registered":false}},
              {"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}]}""",
        )
        val optional = read("optional", blocking = false)
        assertEquals(listOf("mobileApp", "teammates"), optional.withNotificationsDecided(false).gates.map { it.id })
        assertEquals(listOf("teammates"), optional.withNotificationsDecided(true).gates.map { it.id })
        assertEquals("teammates", OnboardingPlan.of(optional.withNotificationsDecided(true)).current?.id)
        val required = read("required", blocking = true)
        assertEquals(listOf("mobileApp", "teammates"), required.withNotificationsDecided(true).gates.map { it.id })
    }

}
