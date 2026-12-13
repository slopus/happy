package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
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
 * A computer paired just now whose own setup isn't done
 * ([com.slopus.happy.connection.AgentConnection.awaitsSetup]): home waits
 * only on its explicit "not completed", asks again, and opens by itself
 * once it says done. Anything else ends the wait for good, the phone never
 * completes the setup itself, and a connection kept any other way never
 * waits.
 */
@RunWith(AndroidJUnit4::class)
class SetupWaitTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent()
    private val cacheDir = File(context.cacheDir, "setup-wait-test")
    private val open = MutableStateFlow<String?>(null)
    private val foreground = MutableStateFlow(true)
    private lateinit var connections: AgentConnections
    /** The phone's keys, the same after a restart. */
    private val keys = SoftwareKeys()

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

    private fun bootstrap(onboarding: JsonElement?) = JsonObject(Wire.bootstrap() + if (onboarding == null) emptyMap() else mapOf("onboarding" to onboarding))

    private fun completed(value: JsonElement) = buildJsonObject { put("completed", value) }

    /** A connection as [com.slopus.happy.connection.PairingFlow] keeps it ([fresh]), or as anything else does. */
    private suspend fun keep(fresh: Boolean = true): String =
        connections.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac", fresh = fresh).id.also { agent.calls.clear(); open.value = it }

    /** The connection's session, connected: its bootstrap read. */
    private suspend fun connect(id: String, transport: Transport = agent, from: AgentConnections = connections): AgentSession {
        val session = AgentSessions(from, scope, cacheDir, open, foreground, makeTransport = { transport }).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually { session.status.value == AgentLinkStatus.Connected }
        return session
    }

    private fun awaits(id: String, from: AgentConnections = connections) = from.accounts.value.single { it.id == id }.awaitsSetup

    private suspend fun eventually(check: () -> Boolean) = withTimeout(10_000) { while (!check()) kotlinx.coroutines.delay(20) }

    private fun asked() = agent.calls.count { it == "GET /v0/onboarding" }

    @Test
    fun anExplicitNotCompletedWaitsAndCompletedOpens() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(false)))
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(false))
        val id = keep()
        val session = connect(id)
        eventually { session.setupCompleted.value == false }
        assertTrue(awaits(id))
        // The bootstrap said it: nothing more was asked to learn it.
        assertEquals(0, asked())

        // Asked again while the page shows: still being set up.
        session.checkSetup()
        assertEquals(1, asked())
        assertEquals(false, session.setupCompleted.value)
        assertTrue(awaits(id))

        // Done on the computer: the wait ends for good, and home opens.
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(true))
        session.checkSetup()
        assertEquals(true, session.setupCompleted.value)
        assertFalse(awaits(id))
        // Nothing is asked once it is over, whatever the computer would say.
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(false))
        session.checkSetup()
        assertEquals(2, asked())
        assertFalse(awaits(id))
        // The phone only ever reads it: it never completes a computer's setup.
        assertTrue(agent.calls.none { it.startsWith("POST /v0/onboarding") })
    }

    @Test
    fun aComputerAlreadySetUpOpensAtOnce() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(true)))
        val id = keep()
        val session = connect(id)
        eventually { !awaits(id) }
        assertEquals(true, session.setupCompleted.value)
        assertEquals(0, asked())
    }

    /** An older computer: nothing in its bootstrap and no route. It is asked once, outright, and never waited for. */
    @Test
    fun aComputerThatSaysNothingIsNotWaitedFor() = runBlocking {
        val id = keep()
        connect(id)
        eventually { !awaits(id) }
        assertEquals(1, asked())
    }

    /** A bootstrap that says nothing is not the last word: the route's explicit "not completed" still waits. */
    @Test
    fun aBootstrapWithoutItAsksTheRoute() = runBlocking {
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(false))
        val id = keep()
        val session = connect(id)
        eventually { session.setupCompleted.value == false }
        assertTrue(awaits(id))
    }

    /** Only a JSON false waits: null, a string, a number or an answer without the flag never hold the person. */
    private fun endsTheWait(value: JsonElement?) = runBlocking {
        val answer = if (value == null) JsonObject(emptyMap()) else completed(value)
        agent.bootstrap = bootstrap(answer)
        agent.resources["/v0/onboarding"] = answer
        val id = keep()
        connect(id)
        eventually { !awaits(id) }
    }

    @Test fun aNullFlagEndsTheWait() = endsTheWait(JsonNull)
    @Test fun aStringFlagEndsTheWait() = endsTheWait(JsonPrimitive("false"))
    @Test fun aNumberFlagEndsTheWait() = endsTheWait(JsonPrimitive(0))
    @Test fun anAnswerWithoutTheFlagEndsTheWait() = endsTheWait(null)

    /** A computer that can't be asked just now (the network, a failing answer) is neither done nor without setup: the wait stands, and it is asked again. */
    @Test
    fun aFailedAskKeepsWaiting() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(false)))
        var failure: (() -> TransportResponse)? = null
        val flaky = object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path == "/v0/onboarding") failure?.let { return it() }
                return agent.request(method, path, credential, body, headers, category)
            }
        }
        val id = keep()
        val session = connect(id, flaky)
        eventually { session.setupCompleted.value == false }
        failure = { throw java.io.IOException("unreachable") }
        session.checkSetup()
        failure = { TransportResponse(503, body = "{\"code\":\"unavailable\"}".toByteArray()) }
        session.checkSetup()
        failure = { TransportResponse(200, body = "not json".toByteArray()) }
        session.checkSetup()
        assertEquals(false, session.setupCompleted.value)
        assertTrue(awaits(id))
        // Reached again, with the route gone (a downgrade): nothing to wait for.
        failure = null
        session.checkSetup()
        assertFalse(awaits(id))
    }

    /** A connection this phone kept any other way never waits, even on a computer that says it isn't set up, and is never asked. */
    @Test
    fun aConnectionNotPairedJustNowNeverWaits() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(false)))
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(false))
        val id = keep(fresh = false)
        val session = connect(id)
        session.checkSetup()
        assertFalse(awaits(id))
        assertNull(session.setupCompleted.value)
        assertEquals(0, asked())
    }

    /** The wait is kept with the connection: after a restart the same computer still waits, and still opens when it says done. */
    @Test
    fun theWaitSurvivesARestart() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(false)))
        val id = keep()
        val restarted = connections()
        assertTrue(awaits(id, restarted))
        val session = connect(id, from = restarted)
        eventually { session.setupCompleted.value == false }
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(true))
        session.checkSetup()
        assertFalse(awaits(id, restarted))
        assertFalse(awaits(id, connections()))
    }

    /** Open anyway ends the wait for good: a computer that goes on saying it isn't set up doesn't bring it back. */
    @Test
    fun openAnywayEndsTheWaitForGood() = runBlocking {
        agent.bootstrap = bootstrap(completed(JsonPrimitive(false)))
        agent.resources["/v0/onboarding"] = completed(JsonPrimitive(false))
        val id = keep()
        val session = connect(id)
        eventually { session.setupCompleted.value == false }
        session.openWithoutSetup()
        assertFalse(awaits(id))
        session.checkSetup()
        assertFalse(awaits(id))
        assertFalse(awaits(id, connections()))
    }
}
