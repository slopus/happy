package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentClient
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
        assertEquals(Kind.Computer, parse("""{"finished":false,"gates":[{"id":"computer","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}}]}""").gates.single().kind)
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

    /**
     * Desktop's walk: the profile leads it, prefilled though done; then
     * each gate still open in the server's order; a phone passes adding a
     * computer and payment over, never showing or waiting on them.
     */
    @Test
    fun theFlowWalksTheGatesInOrderPassingWhatIsDoneOnAComputer() {
        val onboarding = CloudOnboarding(
            false,
            gates = listOf(
                gate("profile", Requirement.Required, Status.Done),
                gate("inference", kind = inference),
                gate("computer", Requirement.Required, kind = Kind.Computer),
                gate("plugins", kind = plugins),
                gate("teammates", kind = teammates),
                gate("mobileApp", kind = mobileApp),
                gate("paymentMethod", Requirement.Required, kind = Kind.PaymentMethod),
                gate("payment", kind = Kind.Payment),
            ),
        )
        val passed = mutableSetOf<String>()
        var plan = OnboardingPlan.of(onboarding, passed)
        assertEquals(listOf("profile", "inference", "plugins", "teammates", "mobileApp"), plan.sequence)
        assertFalse("a required computer or payment never holds a phone", plan.blocked)
        for ((step, previous) in listOf("profile" to null, "inference" to "profile", "plugins" to "inference", "teammates" to "plugins", "mobileApp" to "teammates")) {
            plan = OnboardingPlan.of(onboarding, passed)
            assertEquals(step, plan.current?.id)
            assertEquals(previous, plan.previous)
            assertEquals(Stance.Act, plan.stance)
            passed += step
        }
        assertNull("nothing left: the finish", OnboardingPlan.of(onboarding, passed).current)
        assertEquals(1f / 5f, OnboardingPlan.of(onboarding).progress, 0.0001f)
    }

    /** The gate on screen stays after it turns done, until the person leaves it; Back pins the one before, which shows whether or not it is done. */
    @Test
    fun theGateOnScreenStaysUntilLeftAndBackReturnsToTheOneBefore() {
        val done = CloudOnboarding(
            false,
            gates = listOf(
                gate("profile", Requirement.Required, Status.Done),
                gate("inference", Requirement.Optional, Status.Done, kind = inference),
                gate("teammates", kind = teammates),
            ),
        )
        val pinned = OnboardingPlan.of(done, setOf("profile"), pinned = "inference")
        assertEquals("inference", pinned.current?.id)
        assertTrue("Continue leaves it", pinned.currentDone)
        assertFalse(pinned.skippable)
        assertEquals("profile", pinned.previous)
        assertEquals("unpinned, a done gate is passed", "teammates", OnboardingPlan.of(done, setOf("profile")).current?.id)
        assertEquals("profile", OnboardingPlan.of(done, setOf("profile", "teammates"), pinned = "profile").current?.id)
        assertTrue(OnboardingPlan.of(done, setOf("profile")).skippable)
    }

    /** A server that says nothing is left shows nothing new, the profile included; a gate that blocks shows though it was passed. */
    @Test
    fun theServersWordDecidesWhatIsLeft() {
        val profile = gate("profile", Requirement.Required, Status.Done)
        assertNull(OnboardingPlan.of(CloudOnboarding(true, gates = listOf(profile))).current)
        assertEquals("the gate on screen stays", "profile", OnboardingPlan.of(CloudOnboarding(true, gates = listOf(profile)), pinned = "profile").current?.id)
        val blocking = gate("profile", Requirement.Required, Status.Open)
        assertEquals("profile", OnboardingPlan.of(CloudOnboarding(false, gates = listOf(blocking)), setOf("profile")).current?.id)
        assertTrue(OnboardingPlan.of(CloudOnboarding(false, gates = listOf(blocking))).blocked)
    }

    @Test
    fun optionalGatesThePersonCantActOnAreNeverSteps() {
        val onboarding = CloudOnboarding(
            false,
            gates = listOf(
                gate("profile", Requirement.Required, Status.Done),
                gate("teammates", canComplete = false, kind = teammates),
                gate("inference", Requirement.Optional, Status.Unavailable, kind = inference),
                gate("survey"),
                gate("mobileApp", kind = mobileApp),
            ),
        )
        assertEquals("the team's step a member can't take isn't a step", listOf("profile", "mobileApp"), OnboardingPlan.of(onboarding).sequence)
        assertEquals("mobileApp", OnboardingPlan.of(onboarding, setOf("profile")).current?.id)
    }

    /**
     * What holds the person, said as desktop says it: a gate this app
     * can't show asks for an update; one someone else must see to waits on
     * an admin; one the server can't tell yet is almost ready.
     */
    @Test
    fun whatAGateThatHoldsThePersonSays() {
        val unknown = OnboardingGate("billing2", requirement = Requirement.Required, canComplete = true, kind = Kind.Unknown)
        val theirs = OnboardingGate("plugins", Scope.Server, Requirement.Required, canComplete = false, kind = plugins)
        val unavailable = OnboardingGate("mobileApp", requirement = Requirement.Required, status = Status.Unavailable, canComplete = true, kind = mobileApp)
        val profile = gate("profile", Requirement.Required, Status.Done)
        assertEquals(Stance.Update, OnboardingPlan.of(CloudOnboarding(false, gates = listOf(profile, unknown)), setOf("profile")).stance)
        assertEquals(Stance.WaitForAdmin, OnboardingPlan.of(CloudOnboarding(false, gates = listOf(profile, theirs)), setOf("profile")).stance)
        assertEquals(Stance.Unavailable, OnboardingPlan.of(CloudOnboarding(false, gates = listOf(profile, unavailable)), setOf("profile")).stance)
        // Words this app doesn't know make a known gate unshowable too.
        val strange = parse("""{"finished":false,"gates":[{"id":"plugins","scope":"member","requirement":"required","status":"pending","blocking":true,"canComplete":true}]}""")
        assertEquals(Kind.Unknown, strange.gates.single().kind)
        assertEquals(Stance.Update, OnboardingPlan.of(strange).stance)
        assertEquals(listOf("Olga"), parse("""{"finished":false,"owners":[{"name":" Olga "},{"name":null}],"gates":[]}""").owners)
    }

    @Test
    fun nothingLatchesAGateMadeRequiredLaterBlocksAgain() {
        val before = parse("""{"finished":true,"gates":[{"id":"teammates","scope":"server","requirement":"optional","status":"skipped","blocking":false,"canComplete":true,"data":{}}]}""")
        assertNull(OnboardingPlan.of(before).current)
        val after = parse("""{"finished":false,"blocking":["teammates"],"gates":[{"id":"teammates","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{"invited":false,"members":1}}]}""")
        assertEquals("teammates", OnboardingPlan.of(after, setOf("teammates")).current?.id)
    }

    private class Server(private val answers: Map<String, Pair<Int, String>>) : Transport {
        val asked = mutableListOf<String>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            val (status, text) = answers["$method $path"] ?: (404 to """{"error":"Not found","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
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
}
