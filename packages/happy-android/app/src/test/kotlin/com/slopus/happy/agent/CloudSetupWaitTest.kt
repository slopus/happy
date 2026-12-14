package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.onboarding.CloudOnboardingMarks
import com.slopus.happy.onboarding.ComputerStepMark
import com.slopus.happy.onboarding.Event
import com.slopus.happy.onboarding.Screen
import com.slopus.happy.onboarding.Top
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * A Happy Cloud server a computer was just signed in to from this phone
 * ([AgentSession.awaitComputerSetup], the desktop code's Approve): its home
 * waits for the computer while the server says this person's onboarding is
 * unfinished, follows the server live, and opens by itself once it is
 * finished. The waiting phone never completes the onboarding or skips a
 * step, a sign-in made on the phone never waits, and Continue on this
 * phone gives the phone's own onboarding back.
 */
@RunWith(AndroidJUnit4::class)
class CloudSetupWaitTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP) as JsonObject)
    private val cacheDir = File(context.cacheDir, "cloud-setup-wait-test")
    private val open = MutableStateFlow<String?>(null)
    private val foreground = MutableStateFlow(true)
    private val keys = SoftwareKeys()
    private val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
    private lateinit var connections: AgentConnections

    private fun connections() = AgentConnections(
        ExpoSecureStore(context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE), keys, keychainService = AgentConnections.KEYCHAIN_SERVICE),
        context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE),
        makeTransport = { agent },
    )

    @Before
    fun setUp() {
        cacheDir.deleteRecursively()
        context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        connections = connections()
    }

    @After
    fun tearDown() = scope.cancel()

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject

    private fun gate(id: String, status: String = "open", requirement: String = "optional") =
        """{"id":"$id","scope":"member","requirement":"$requirement","status":"$status","blocking":${requirement == "required" && status == "open"},"canComplete":true,"data":{}}"""

    /** What the server says of this person's onboarding. */
    private fun says(finished: Boolean, vararg gates: String = arrayOf(gate("profile", if (finished) "done" else "open"))) {
        agent.resources["/v0/onboarding"] = json("""{"finished":$finished,"gates":[${gates.joinToString(",")}]}""")
    }

    /** The phone signed in to the server, as any sign-in keeps it. */
    private suspend fun signIn(): String {
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        return connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id.also { agent.calls.clear(); open.value = it }
    }

    private suspend fun connect(id: String, from: AgentConnections = connections): AgentSession {
        val session = AgentSessions(from, scope, cacheDir, open, foreground, makeTransport = { agent }).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually { session.status.value == AgentLinkStatus.Connected }
        return session
    }

    private fun awaits(id: String, from: AgentConnections = connections) = from.accounts.value.single { it.id == id }.awaitsSetup

    private suspend fun eventually(check: () -> Boolean) = withTimeout(10_000) { while (!check()) delay(20) }

    /** Everything the phone did to the server's onboarding but read it. */
    private fun changed() = agent.calls.filter { it.contains("/v0/onboarding") && it != "GET /v0/onboarding" }

    @Test fun cachesAndAWaitFollowOneLoginAcrossRestartButNeverAnotherLoginOrServer() = runBlocking {
        val prefs = context.getSharedPreferences("scoped-walk", Context.MODE_PRIVATE)
        val marks = CloudOnboardingMarks(prefs)
        val first = signIn()
        val original = connections.accounts.value.single()
        val snapshot = json("""{"finished":false,"gates":[${gate("profile")}]}""")
        marks.keepOnboarding(original.onboardingKey, snapshot)
        marks.computerSkipped(original.onboardingKey)
        connections.update(first) { it.copy(awaitsSetup = true) }
        val fresh = connections().accounts.value.single()
        assertEquals(original.onboardingKey, fresh.onboardingKey)
        assertEquals(ComputerStepMark.Skipped, marks.computerStep(fresh.onboardingKey))
        assertTrue(fresh.awaitsSetup)

        for ((server, member) in listOf(origin to "someone-else", AgentOrigin.parse("https://beta.happy-clusters.com") to Wire.USER)) {
            val other = connections.addServer(server, OAuthCredential("jwt", "happy", "${server.value}/refresh", "other", server.value, userId = member),
                AccessToken("other", null), fallbackName = "other")
            assertFalse(other.id == first)
            assertFalse(other.awaitsSetup)
            assertNull(marks.onboarding(other.onboardingKey))
            assertNull(marks.computerStep(other.onboardingKey))
            assertTrue(awaits(first))
        }
        assertEquals(first, signIn())
        val next = connections.accounts.value.single { it.id == first }
        assertFalse(next.awaitsSetup)
        assertNull(marks.computerStep(next.onboardingKey))
        assertNull(marks.onboarding(next.onboardingKey))
        marks.keepOnboarding(next.onboardingKey, snapshot)
        marks.computerSignedIn(next.onboardingKey)
        val handoff = json("""{"gates":[],"desktopHandoff":{"state":"waiting","required":true,"handoffId":"private-grant"}}""")
        marks.keepOnboarding(next.onboardingKey, handoff)
        assertNull(marks.computerStep(next.onboardingKey))
        assertNull(marks.onboarding(next.onboardingKey))
        assertFalse(prefs.all.toString().contains("private-grant"))
        assertTrue(runCatching { CloudOnboardingMarks(prefs).keepOnboarding(next.onboardingKey, snapshot) }.isFailure)
    }

    @Test
    fun anUnfinishedServerWaitsAndFollowsTheServerUntilItIsFinished() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        eventually { session.onboarding!!.answered.value != null }
        assertFalse(awaits(id))

        session.awaitComputerSetup()
        assertTrue(awaits(id))
        // It has already said so: waiting at once, not "connecting".
        assertEquals(false, session.setupCompleted.value)

        // Asked again while the page shows: still under way on the computer.
        session.checkSetup()
        assertTrue(awaits(id))
        assertEquals(false, session.setupCompleted.value)

        // The computer finishes it, and the server says so in its events: home opens with nothing asked of the person.
        says(finished = true)
        agent.frames.send(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap())))
        eventually { !awaits(id) }
        assertEquals(true, session.setupCompleted.value)
        assertEquals(emptyList<String>(), changed())
    }

    /** A session whose server has answered nothing of its onboarding yet (it can't be read): asked for, and nothing of the phone's kept. */
    private suspend fun unanswered(): Pair<String, AgentSession> {
        val id = signIn()
        val session = connect(id)
        session.checkSetup()
        assertNull(session.onboarding!!.answered.value)
        return id to session
    }

    /** Approved before the server has answered anything here: connecting until it does, then its word decides. */
    @Test
    fun beforeTheServerAnswersItOnlySaysItIsConnecting() = runBlocking {
        val (id, session) = unanswered()
        session.awaitComputerSetup()
        assertTrue(awaits(id))
        assertNull(session.setupCompleted.value)
        says(finished = false)
        agent.frames.send(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap())))
        eventually { session.setupCompleted.value == false }
        assertTrue(awaits(id))
    }

    @Test
    fun aServerAlreadyFinishedDoesNotWait() = runBlocking {
        says(finished = true)
        val id = signIn()
        val session = connect(id)
        eventually { session.onboarding!!.answered.value != null }
        session.awaitComputerSetup()
        assertFalse(awaits(id))
    }

    /** One that turns out finished on its first answer opens at once. */
    @Test
    fun aServerThatAnswersFinishedOpensAtOnce() = runBlocking {
        val (id, session) = unanswered()
        session.awaitComputerSetup()
        assertTrue(awaits(id))
        says(finished = true)
        agent.frames.send(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap())))
        eventually { !awaits(id) }
        assertEquals(true, session.setupCompleted.value)
        assertEquals(emptyList<String>(), changed())
    }

    /** A server from before gates has no onboarding to wait for. */
    @Test
    fun aServerWithoutGatesIsNotWaitedFor() = runBlocking {
        val (id, session) = unanswered()
        session.awaitComputerSetup()
        assertTrue(awaits(id))
        agent.resources["/v0/onboarding"] = json("""{"completed":false}""")
        session.checkSetup()
        assertFalse(awaits(id))
    }

    /**
     * The waiting phone completes nothing: with only a computer's steps left
     * the flow would complete quietly over home, and with a walk's last
     * step left it would complete as the walk ends. Neither is sent while
     * the computer's setup is waited for.
     */
    @Test
    fun theWaitingPhoneNeverCompletesTheOnboarding() = runBlocking {
        says(finished = false, gate("computer", requirement = "required"))
        val id = signIn()
        val session = connect(id)
        val driver = session.onboarding!!
        eventually { driver.answered.value != null }
        session.awaitComputerSetup()
        // Home on top, as if the walk were attached: the quiet completion's moment.
        driver.send(Event.Opened())
        driver.send(Event.Shown(Top.Home))
        session.checkSetup()
        delay(300)
        assertEquals(emptyList<String>(), changed())
        assertTrue(awaits(id))

        // A walk on its last step, left: the flow finishes, and still nothing is posted.
        says(finished = false, gate("profile"))
        session.checkSetup()
        eventually { driver.flow.value.screen == Screen.Walking }
        says(finished = false, gate("profile", "done"))
        session.checkSetup()
        driver.send(Event.Leave("profile"))
        eventually { driver.flow.value.screen == Screen.Away }
        assertEquals(emptyList<String>(), changed())
        assertTrue(awaits(id))
    }

    /** A walk the phone had begun before the computer was signed in is put away once the computer finishes, with nothing posted: home opens. */
    @Test
    fun aWalkBegunHereIsPutAwayOnceTheComputerFinishes() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        val driver = session.onboarding!!
        eventually { driver.answered.value != null }
        driver.send(Event.Opened())
        driver.send(Event.Shown(Top.Home))
        eventually { driver.flow.value.screen == Screen.Walking }
        session.awaitComputerSetup()
        says(finished = true)
        session.checkSetup()
        assertFalse(awaits(id))
        assertEquals(Screen.Away, driver.flow.value.screen)
        assertNull(driver.flow.value.pinned)
        assertEquals(emptyList<String>(), changed())
    }

    /** Continue on this phone ends the wait for good; the phone's own onboarding is the flow's again, completion and all. */
    @Test
    fun continueOnThisPhoneGivesThePhonesOnboardingBack() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        val driver = session.onboarding!!
        eventually { driver.answered.value != null }
        session.awaitComputerSetup()
        session.openWithoutSetup()
        assertFalse(awaits(id))
        // Still unfinished on the server: that no longer brings the wait back.
        session.checkSetup()
        assertFalse(awaits(id))
        assertFalse(awaits(id, connections()))
        // The walk over home, as any sign-in's, and its end is the phone's to send again.
        driver.send(Event.Opened())
        driver.send(Event.Shown(Top.Home))
        eventually { driver.flow.value.screen == Screen.Walking }
        assertEquals("profile", driver.flow.value.pinned)
        says(finished = false, gate("profile", "done"))
        driver.check()
        driver.send(Event.Leave("profile"))
        eventually { "POST /v0/onboarding/complete" in agent.calls }
    }

    /** A read that fails is neither finished nor abandoned: the wait stands and it is read again. */
    @Test
    fun aFailedReadKeepsWaiting() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        eventually { session.onboarding!!.answered.value != null }
        session.awaitComputerSetup()
        agent.resources.remove("/v0/onboarding")
        session.checkSetup()
        assertTrue(awaits(id))
        assertEquals(false, session.setupCompleted.value)
        says(finished = true)
        session.checkSetup()
        assertFalse(awaits(id))
    }

    /** Kept with the connection, so a relaunch waits too, and what ends it is kept as well. */
    @Test
    fun theWaitIsKeptWithTheConnection() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        session.awaitComputerSetup()
        assertTrue(awaits(id, connections()))
        says(finished = true)
        session.checkSetup()
        assertFalse(awaits(id, connections()))
    }

    /** Only the desktop code's Approve asks for the wait: a sign-in on the phone never does, and signing in again there ends one. */
    @Test
    fun aSignInOnThePhoneNeverWaits() = runBlocking {
        says(finished = false)
        val id = signIn()
        val session = connect(id)
        eventually { session.onboarding!!.answered.value != null }
        session.checkSetup()
        assertFalse(awaits(id))
        session.awaitComputerSetup()
        assertTrue(awaits(id))
        assertEquals(id, signIn())
        assertFalse(awaits(id))
    }

    /** A paired computer is not a Happy Cloud server: nothing of this is its. */
    @Test
    fun aPairedComputerIsNotAskedToWaitThisWay() = runBlocking {
        val local = FakeAgent()
        val paired = AgentConnections(
            ExpoSecureStore(context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE), keys, keychainService = AgentConnections.KEYCHAIN_SERVICE),
            context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE),
            makeTransport = { local },
        )
        val id = paired.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac").id
        val session = AgentSessions(paired, scope, cacheDir, open, foreground, makeTransport = { local }).session(id)!!
        assertNull(session.onboarding)
        session.awaitComputerSetup()
        assertFalse(paired.accounts.value.single().awaitsSetup)
    }

    @Test
    fun aFreshAuthoritativeWaitCanBeReclaimedAndARefusedCancelOnlyRefreshes() = runBlocking {
        agent.resources["/v0/onboarding"] = json("""{"finished":true,"desktopHandoff":{"state":"waiting","required":false,"handoffId":"current"},"gates":[]}""")
        val id = signIn()
        val session = connect(id)
        // A restart or lost grant response needs no local marker to enter the wait.
        eventually { awaits(id) }
        assertTrue(awaits(id, connections()))
        val path = "/v0/onboarding/desktop/cancel"
        agent.resources[path] = json("""{"cancelled":false}""")
        agent.calls.clear()
        session.openWithoutSetup()
        eventually { "GET /v0/onboarding" in agent.calls }
        assertEquals(listOf("POST $path"), changed())
        assertTrue(awaits(id))
        agent.resources[path] = json("""{"cancelled":true}""")
        agent.resources["/v0/onboarding"] = json("""{"finished":false,"desktopHandoff":{"state":"none","required":true},"gates":[${gate("inference", requirement = "required")}] }""")
        session.openWithoutSetup()
        eventually { !awaits(id) }
        assertFalse(awaits(id, connections()))
        assertEquals(listOf("POST $path", "POST $path"), changed())
        val driver = session.onboarding!!
        driver.send(Event.Shown(Top.Home))
        assertEquals("inference", driver.flow.value.pinned)
    }
}
