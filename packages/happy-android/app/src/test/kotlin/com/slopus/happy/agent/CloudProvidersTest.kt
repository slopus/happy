package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ModeCatalog
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Adding AI providers to a Happy Cloud server (onboarding contract v1), against a fake server. */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudProvidersTest {
    /** Answers by "METHOD path", in turn where a route lists several answers; records each request and its body. */
    private class Server(answers: Map<String, List<Pair<Int, String>>>) : Transport {
        private val queues = answers.mapValues { ArrayDeque(it.value) }.toMutableMap()
        val asked = mutableListOf<Pair<String, JsonObject?>>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path" to body?.let { Json.parseToJsonElement(it.decodeToString()).jsonObject }
            val queue = queues["$method $path"]
            val (status, text) = (if (queue != null && queue.size > 1) queue.removeFirst() else queue?.firstOrNull()) ?: (404 to """{"error":"Not found","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    private val listing = """{"providers":[
        {"id":"operator:openai","name":"Happy (free)","scope":"team","source":"operator","vendors":["openai"],"models":["openai/gpt-6.1-terra"],"enabled":true,"credentialCount":0},
        {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.1-terra"],"credentialCount":2,
         "credentials":[{"id":"k1","vendor":"codex","kind":"oauth","label":"ChatGPT Pro","enabled":true,"state":"ready"},
                        {"id":"k2","vendor":"anthropic","kind":"api_key","label":"Old key","enabled":true,"state":"invalid"}]},
        {"id":"anthropic","name":"Anthropic","scope":"team","source":"tenant","vendors":[],"models":[],"credentialCount":1}]}"""

    private fun operation(status: String, authorization: String = "null", error: String = "null") =
        """{"providerCli":{"id":"codex","operation":{"id":"q1","kind":"sign_in","status":"$status","message":"m","authorization":$authorization,"error":$error}}}"""

    private val device = """{"method":"device","url":"https://auth.openai.com/codex/device","userCode":"ABCD-1234","acceptsCode":false,"expiresAt":1755400600000}"""

    @Test
    fun credentialsKeepOnlyRecognizedErrorKindsAndMillisecondTimes() = runBlocking {
        val keys = """{"providers":[{"id":"openai","credentials":[
            {"id":"a","kind":"api_key","state":"cooling","reason":"usage_limit","coolingUntil":1765000030000},
            {"id":"b","kind":"aws_keys","lastErrorAt":1765000001000,"lastErrorKind":"network"},
            {"id":"c","lastErrorKind":"invalid_response"},
            {"id":"d","lastErrorKind":"transient"},
            {"id":"e","lastErrorKind":"untrusted upstream text","lastErrorAt":1765000001000},
            {"id":"f","lastErrorAt":null}
        ]}]}"""
        val server = Server(mapOf("GET /v0/cloud/providers" to listOf(200 to keys)))
        val credentials = CloudProviders.list(AgentClient(server, "t")).single().credentials
        assertEquals("usage_limit", credentials.first().reason)
        assertEquals(1765000030000L, credentials.first().coolingUntil)
        assertEquals(1765000001000L, credentials[1].lastErrorAt)
        assertEquals(1765000001000L, credentials[4].lastErrorAt)
        assertEquals(null, credentials.last().lastErrorAt)
        assertEquals(
            listOf(null, CloudCredential.ErrorKind.Network, CloudCredential.ErrorKind.InvalidResponse, CloudCredential.ErrorKind.Transient, null, null),
            credentials.map { it.lastErrorKind },
        )
    }

    @Test
    fun connectionsListAsTheServerNamesThem() = runBlocking {
        val connections = CloudProviders.list(AgentClient(Server(mapOf("GET /v0/cloud/providers" to listOf(200 to listing))), "t"))
        assertEquals(listOf("operator:openai", "private", "anthropic"), connections.map { it.id })
        assertTrue(connections[0].included)
        assertTrue(connections[1].private)
        assertTrue(connections[1].credentials[1].needsAttention)
        // No `enabled` yet: a connection with nothing to run is off.
        assertTrue(connections[1].enabled)
        assertFalse(connections[2].enabled)
    }

    @Test
    fun aKeyGoesToItsDestinationAndARefusalSaysWhy() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/cloud/providers/private/credentials" to listOf(201 to """{"providerId":"private","credentialId":"k3","duplicate":false}"""),
                "POST /v0/cloud/providers/openai/credentials" to listOf(422 to """{"error":"The vendor rejected the credential.","code":"credential_check_failed"}"""),
            ),
        )
        val client = AgentClient(server, "t")
        CloudProviders.addCredential(client, CloudProviders.container(CloudDestination.Private, "anthropic"), "anthropic", "api_key", "sk-ant-x")
        assertEquals("""{"vendor":"anthropic","kind":"api_key","secret":"sk-ant-x"}""", server.asked.single().second.toString())
        try {
            CloudProviders.addCredential(client, CloudProviders.container(CloudDestination.Team, "openai"), "openai", "api_key", "sk-x")
            fail()
        } catch (e: CloudProviderException) {
            assertEquals("credential_check_failed", e.kind)
            assertEquals("The vendor rejected the credential.", e.message)
        }
    }

    @Test
    fun whatMayBeAddedIsTheServersWordElseEverything() = runBlocking {
        val said = AgentClient(Server(mapOf("GET /v0/cloud/providers" to listOf(200 to """{"providers":[],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":false,"claudeSignIn":true}}"""))), "t")
        assertEquals(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = false), CloudProviders.capabilities(said))
        val silent = AgentClient(Server(mapOf("GET /v0/cloud/providers" to listOf(200 to listing))), "t")
        assertEquals(CloudCapabilities.Permissive, CloudProviders.capabilities(silent))
    }

    @Test
    fun geminiIsOnOnlyWhereTheServerSaysTrue() = runBlocking {
        fun said(capabilities: String) = AgentClient(Server(mapOf("GET /v0/cloud/providers" to listOf(200 to """{"providers":[]$capabilities}"""))), "t")
        assertTrue(CloudProviders.capabilities(said(""","capabilities":{"apiKeys":true,"geminiApiKey":true}""")).geminiApiKey)
        for (off in listOf(""","capabilities":{"apiKeys":true,"geminiApiKey":false}""", ""","capabilities":{"apiKeys":true}""", ""","capabilities":{"apiKeys":true,"geminiApiKey":null}""", ""","capabilities":null""", "")) {
            val read = CloudProviders.capabilities(said(off))
            assertFalse(off, read.geminiApiKey)
            assertTrue(off, read.apiKeys)
        }
        // Never by the server's flags.
        assertFalse(CloudProviders.capabilities(said(""","featureFlags":{"geminiApiKey":true}""")).geminiApiKey)
        assertEquals(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, geminiApiKey = false), CloudCapabilities.Permissive)
    }

    @Test
    fun theSourceReadsOnlyTheProvidersAndTriesAgainThenOffersEverything() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/cloud/providers" to listOf(
                    500 to """{"error":"internal","code":"internal"}""",
                    200 to """{"providers":[],"capabilities":{"apiKeys":true,"claudeSetupToken":false,"codexSignIn":true}}""",
                ),
            ),
        )
        val client = AgentClient(server, "t")
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val source = CloudProvidersSource({ CloudProviders.read(client) }, kotlinx.coroutines.flow.MutableSharedFlow(), scope)
        runCurrent()
        // The first read failed: nothing said yet, tried again in a second.
        assertEquals(null, source.capabilities.value)
        advanceTimeBy(1_001)
        assertEquals(CloudCapabilities(apiKeys = true, claudeSetupToken = false, codexSignIn = true), source.capabilities.value)
        assertTrue(source.connections.value is CloudProvidersSource.State.Loaded)
        assertEquals(listOf("GET /v0/cloud/providers", "GET /v0/cloud/providers"), server.asked.map { it.first })
        scope.cancel()

        // Never readable: everything the app knows, once the tries are spent.
        val down = Server(mapOf("GET /v0/cloud/providers" to listOf(500 to """{"error":"internal","code":"internal"}""")))
        val failing = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val failed = CloudProvidersSource({ CloudProviders.read(AgentClient(down, "t")) }, kotlinx.coroutines.flow.MutableSharedFlow(), failing)
        advanceTimeBy(7_001)
        assertEquals(CloudCapabilities.Permissive, failed.capabilities.value)
        assertEquals(CloudProvidersSource.State.Failed, failed.connections.value)
        assertEquals(4, down.asked.size)
        failing.cancel()
    }

    @Test
    fun signInsNotMountedYetOfferNone() = runBlocking {
        val client = AgentClient(Server(mapOf("GET /v0/provider-clis" to listOf(501 to """{"error":"machine local","code":"machine_local"}"""))), "t")
        assertEquals(emptySet<String>(), CloudProviders.signIns(client))
        val live = AgentClient(Server(mapOf("GET /v0/provider-clis" to listOf(200 to """{"providerClis":[{"id":"codex"},{"id":"claude"}]}"""))), "t")
        assertEquals(setOf("codex", "claude"), CloudProviders.signIns(live))
    }

    /** A loopback the test calls back itself; [bound] is every port it was asked to listen on. */
    private class Callbacks(private val free: Boolean = true) : LoopbackCallbacks {
        val bound = mutableListOf<CloudLoopback>()
        var listener: Listener? = null
        override suspend fun bind(loopback: CloudLoopback): LoopbackListener? {
            bound += loopback
            return if (free) Listener(loopback.ports.first()).also { listener = it } else null
        }
    }

    private class Listener(override val port: Int) : LoopbackListener {
        val called = kotlinx.coroutines.CompletableDeferred<String>()
        var awaited: String? = null
        var closed = false
        override suspend fun await(state: String): String {
            awaited = state
            return called.await()
        }
        override fun close() {
            closed = true
            called.completeExceptionally(java.io.IOException("closed"))
        }
    }

    private val clis = """{"providerClis":[{"id":"codex","signIn":{"methods":["device","browser"],"loopback":{"host":"127.0.0.1","ports":[1455,1457],"path":"/auth/callback"}}},{"id":"claude"}]}"""
    private val authorize = "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_x&state=st%2Fa1&code_challenge=c"
    private val browser = """{"method":"browser","url":"$authorize","userCode":null,"openedByProgram":false,"acceptsCode":false,"callback":{"url":"http://127.0.0.1:1455/auth/callback"},"expiresAt":1000000}"""
    private val callback = "http://127.0.0.1:1455/auth/callback?code=c0de&state=st%2Fa1"

    @Test
    fun browserSignInIsOfferedOnlyWhereTheServerSaysWhereItComesBack() = runBlocking {
        assertEquals(CloudLoopback(listOf(1455, 1457), "/auth/callback"), CloudProviders.codexLoopback(AgentClient(Server(mapOf("GET /v0/provider-clis" to listOf(200 to clis))), "t")))
        fun with(signIn: String) = CloudLoopback.parse(Json.parseToJsonElement("""{"id":"codex","signIn":$signIn}""").jsonObject)
        // An older server: the device code only, or browser without a loopback.
        assertEquals(null, with("""{"methods":["device"]}"""))
        assertEquals(null, with("""{"methods":["device","browser"]}"""))
        assertEquals(null, with("""{"methods":["device"],"loopback":{"host":"127.0.0.1","ports":[1455],"path":"/auth/callback"}}"""))
        // Never anything but 127.0.0.1.
        assertEquals(null, with("""{"methods":["browser"],"loopback":{"host":"0.0.0.0","ports":[1455],"path":"/auth/callback"}}"""))
        assertEquals(null, with("""{"methods":["browser"],"loopback":{"host":"127.0.0.1","ports":[],"path":"/auth/callback"}}"""))
        assertEquals(null, CloudProviders.codexLoopback(AgentClient(Server(emptyMap()), "t")))
        assertEquals("st/a1", CloudLoopback.stateOf(authorize))
        assertEquals(null, CloudLoopback.stateOf("https://auth.openai.com/oauth/authorize?client_id=x"))
    }

    @Test
    fun chatGptsBrowserSignInListensFirstThenForwardsItsCallbackOnce() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/provider-clis" to listOf(200 to clis),
                "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("waiting", browser)),
                "GET /v0/provider-clis/codex" to listOf(200 to operation("waiting", browser)),
                // The link down once: sent again, as the same mutation.
                "POST /v0/provider-clis/codex/sign-in/callback" to listOf(503 to """{"error":"Unavailable","code":"unavailable"}""", 200 to operation("succeeded")),
            ),
        )
        val callbacks = Callbacks()
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Team, callbacks = callbacks, now = { 0 })
        run.start()
        runCurrent()
        assertEquals(listOf("GET /v0/provider-clis", "POST /v0/provider-clis/codex/sign-in"), server.asked.map { it.first })
        assertEquals(CloudLoopback(listOf(1455, 1457), "/auth/callback"), callbacks.bound.single())
        assertEquals(
            """{"method":"browser","loopbackPort":1455,"target":{"providerId":"codex"}}""",
            JsonObject(server.asked[1].second!! - "mutationId").toString(),
        )
        assertEquals(CloudSignInRun.State.Waiting(authorize, null, browser = true), run.current.value)
        val listener = callbacks.listener!!
        assertEquals("st/a1", listener.awaited)
        listener.called.complete(callback)
        runCurrent()
        advanceTimeBy(1_001)
        val forwarded = server.asked.filter { it.first == "POST /v0/provider-clis/codex/sign-in/callback" }.map { it.second!! }
        assertEquals(2, forwarded.size)
        assertEquals(callback, forwarded[0]["url"].toString().trim('"'))
        assertEquals(forwarded[0], forwarded[1])
        assertEquals(CloudSignInRun.State.Done, run.current.value)
        assertTrue(listener.closed)
        scope.cancel()
    }

    @Test
    fun chatGptKeepsThePortUntilTheSameOperationHasItsBrowserPage() = runTest {
        val server = Server(mapOf(
            "GET /v0/provider-clis" to listOf(200 to clis),
            "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("running")),
            "GET /v0/provider-clis/codex" to listOf(
                200 to operation("waiting", browser).replace("q1", "another"),
                200 to operation("waiting"),
                200 to operation("waiting", browser),
            ),
            "POST /v0/provider-clis/codex/sign-in/callback" to listOf(200 to operation("succeeded")),
        ))
        val callbacks = Callbacks()
        val run = CloudSignInRun(AgentClient(server, "t"), backgroundScope, CloudDestination.Team,
            pollMillis = 100, leaving = backgroundScope, callbacks = callbacks, now = { 0 })
        run.start()
        advanceTimeBy(250)
        val listener = callbacks.listener!!
        assertEquals(CloudSignInRun.State.Starting, run.current.value)
        assertFalse(listener.closed)
        assertEquals(null, listener.awaited)
        advanceTimeBy(260)
        assertEquals(CloudSignInRun.State.Waiting(authorize, null, browser = true), run.current.value)
        assertEquals("st/a1", listener.awaited)
        listener.called.complete(callback)
        runCurrent()
        assertEquals(CloudSignInRun.State.Done, run.current.value)
        assertEquals(1, callbacks.bound.size)
        assertEquals(1, server.asked.count { it.first.endsWith("/callback") })
        assertTrue(server.asked.none { it.first.endsWith("/cancel") })
        assertTrue(listener.closed)
    }

    @Test
    fun aStartupThatNeverReturnsABrowserPageTimesOutAndReleasesThePort() = runTest {
        val server = Server(mapOf(
            "GET /v0/provider-clis" to listOf(200 to clis),
            "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("running")),
            "GET /v0/provider-clis/codex" to listOf(200 to operation("running")),
            "POST /v0/provider-clis/codex/cancel" to listOf(200 to operation("cancelled")),
        ))
        val callbacks = Callbacks()
        val run = CloudSignInRun(AgentClient(server, "t"), backgroundScope, CloudDestination.Team,
            leaving = backgroundScope, callbacks = callbacks)
        run.start()
        advanceTimeBy(3_001)
        assertEquals(CloudSignInRun.State.Starting, run.current.value)
        advanceTimeBy(30_000)
        assertEquals(CloudSignInRun.State.Failed(CloudSignInRun.UNAVAILABLE, null), run.current.value)
        assertTrue(callbacks.listener!!.closed)
        assertEquals(1, server.asked.count { it.first.endsWith("/cancel") })
    }

    @Test
    fun withNoPortFreeOrAnOlderServerChatGptFailsWithoutStarting() = runTest {
        for ((clisAnswer, free) in listOf(clis to false, """{"providerClis":[{"id":"codex","signIn":{"methods":["device"]}}]}""" to true)) {
            val server = Server(mapOf("GET /v0/provider-clis" to listOf(200 to clisAnswer)))
            val callbacks = Callbacks(free)
            val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
            val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Private, callbacks = callbacks)
            assertEquals(CloudSignInRun.State.Idle, run.current.value)
            run.start()
            runCurrent()
            assertEquals(if (free) 0 else 1, callbacks.bound.size)
            // No device code on a phone: nothing is started.
            assertEquals(listOf("GET /v0/provider-clis"), server.asked.map { it.first })
            assertEquals(CloudSignInRun.State.Failed(CloudSignInRun.UNAVAILABLE, null), run.current.value)
            scope.cancel()
        }
        // Without a listener at all, not even the loopback is asked for.
        val server = Server(emptyMap())
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Private)
        run.start()
        runCurrent()
        assertTrue(server.asked.isEmpty())
        assertEquals(CloudSignInRun.State.Failed(CloudSignInRun.UNAVAILABLE, null), run.current.value)
        scope.cancel()
    }

    @Test
    fun aCallbackTheServerRefusesEndsTheSignIn() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/provider-clis" to listOf(200 to clis),
                "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("waiting", browser)),
                "GET /v0/provider-clis/codex" to listOf(200 to operation("waiting", browser)),
                "POST /v0/provider-clis/codex/sign-in/callback" to listOf(400 to """{"error":{"code":"invalid_request","message":"That address isn't from this sign-in."}}"""),
                "POST /v0/provider-clis/codex/cancel" to listOf(200 to operation("cancelled")),
            ),
        )
        val callbacks = Callbacks()
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Team, leaving = scope, callbacks = callbacks, now = { 0 })
        run.start()
        runCurrent()
        callbacks.listener!!.called.complete(callback)
        runCurrent()
        assertEquals(CloudSignInRun.State.Failed("invalid_request", "That address isn't from this sign-in."), run.current.value)
        // Its dialog closed: the button as before.
        run.dismissFailure()
        assertEquals(CloudSignInRun.State.Idle, run.current.value)
        assertTrue(server.asked.any { it.first == "POST /v0/provider-clis/codex/cancel" })
        assertTrue(callbacks.listener!!.closed)
        // Tapped again: a new sign-in, its own listener.
        run.start()
        runCurrent()
        assertTrue(run.current.value is CloudSignInRun.State.Waiting)
        assertEquals(2, callbacks.bound.size)
        scope.cancel()
    }

    @Test
    fun theBrowserClosedWithoutACallbackCancelsIt() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/provider-clis" to listOf(200 to clis),
                "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("waiting", browser)),
                "GET /v0/provider-clis/codex" to listOf(200 to operation("waiting", browser)),
                "POST /v0/provider-clis/codex/sign-in/callback" to listOf(200 to operation("succeeded")),
                "POST /v0/provider-clis/codex/cancel" to listOf(200 to operation("cancelled")),
            ),
        )
        val callbacks = Callbacks()
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Team, leaving = scope, callbacks = callbacks, now = { 0 })
        run.start()
        runCurrent()
        // Back with the callback still on its way: it comes within the grace, and nothing is cancelled.
        run.browserClosed()
        advanceTimeBy(500)
        callbacks.listener!!.called.complete(callback)
        advanceTimeBy(1_100)
        assertEquals(CloudSignInRun.State.Done, run.current.value)
        assertTrue(server.asked.none { it.first.endsWith("/cancel") })
        // Back with none: cancelled on the server, and the button is there again.
        run.start()
        runCurrent()
        run.browserClosed()
        advanceTimeBy(1_501)
        // Nothing said: the button is back as before.
        assertEquals(CloudSignInRun.State.Idle, run.current.value)
        assertTrue(server.asked.any { it.first == "POST /v0/provider-clis/codex/cancel" })
        assertTrue(callbacks.listener!!.closed)
        scope.cancel()
    }

    @Test
    fun theListenerClosesWhenTheAuthorizationExpiresOrThePageIsLeft() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/provider-clis" to listOf(200 to clis),
                "POST /v0/provider-clis/codex/sign-in" to listOf(200 to operation("waiting", browser)),
                "GET /v0/provider-clis/codex" to listOf(200 to operation("waiting", browser)),
                "POST /v0/provider-clis/codex/cancel" to listOf(200 to operation("cancelled")),
            ),
        )
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val leaving = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val expiring = Callbacks()
        // `expiresAt` is 1,000,000: closed a million milliseconds from now.
        val run = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Team, leaving = leaving, callbacks = expiring, now = { 0 })
        run.start()
        runCurrent()
        advanceTimeBy(999_000)
        assertFalse(expiring.listener!!.closed)
        advanceTimeBy(1_001)
        assertTrue(expiring.listener!!.closed)
        run.close()
        val left = Callbacks()
        val again = CloudSignInRun(AgentClient(server, "t"), scope, CloudDestination.Team, leaving = leaving, callbacks = left, now = { 0 })
        again.start()
        runCurrent()
        again.close()
        runCurrent()
        assertTrue(left.listener!!.closed)
        assertTrue(server.asked.any { it.first == "POST /v0/provider-clis/codex/cancel" })
        scope.cancel()
        leaving.cancel()
    }

    @Test
    fun theModelPickerOffersConnectionsAndSendsTheirIds() {
        val config = Json.parseToJsonElement(
            """{"config":{"models":{"openai/gpt-6.1-terra":{"name":"GPT-6.1 Terra","efforts":["low","medium"],"defaultEffort":"medium"}},
               "providers":{"openai":{"type":"openai","models":[{"id":"openai/gpt-6.1-terra"}]}},
               "defaults":{"providerId":"operator:openai","modelId":"openai/gpt-6.1-terra"}}}""",
        ).jsonObject
        val connections = Json.parseToJsonElement(listing).jsonObject["providers"]!!.let { it as kotlinx.serialization.json.JsonArray }.map { CloudConnection.parse(it.jsonObject)!! }
        val catalog = ModeCatalog.withConnections(ModeCatalog.parse(config), connections)
        assertEquals(listOf("operator:openai", "private", "anthropic"), catalog.providers.map { it.id })
        assertEquals("GPT-6.1 Terra", catalog.provider("private")!!.models.single().name)
        assertTrue(catalog.provider("anthropic")!!.isDisabled)
        val picked = catalog.pick(catalog.defaults!!, "private", "openai/gpt-6.1-terra")
        assertEquals("private", picked.providerId)
        assertEquals("medium", picked.effort)
    }

    @Test
    fun pluginProvidersAndGroupsAreReadAndModelsChosenByPut() = runBlocking {
        val group = """{"id":"plugin:acme","name":"Acme","kind":"plugin","image":{"digest":"acme-logo","mime":"image/png","thumbhash":"abc"}}"""
        val acme = """{"id":"acme-inference","name":"Acme","pluginId":"acme","pluginName":"Acme AI",
            "models":[{"id":"acme-inference/acme/rocket-2","name":"Acme Rocket 2","contextWindow":400000},{"id":"acme-inference/acme/turbo","name":"Acme Turbo"}],
            "modelIds":%s,"canManage":true,"image":{"digest":"acme-logo","mime":"image/png","thumbhash":"abc"},"group":$group}"""
        val server = Server(
            mapOf(
                "GET /v0/cloud/providers" to listOf(
                    200 to """{"providers":[{"id":"codex","name":"Team","scope":"team","source":"tenant","vendors":["codex"],"models":["m"],"enabled":true,
                        "group":{"id":"subscription:chatgpt","name":"ChatGPT","kind":"subscription"}}],"pluginProviders":[${acme.format("[]")}]}""",
                ),
                "PUT /v0/cloud/providers/plugins/acme-inference" to listOf(200 to """{"provider":${acme.format("[\"acme-inference/acme/turbo\"]")}}"""),
            ),
        )
        val client = AgentClient(server, "t")
        val list = CloudProviders.read(client)
        assertEquals(com.slopus.happy.conversation.ProviderGroup("subscription:chatgpt", "ChatGPT", "subscription"), list.connections.single().group)
        val provider = list.pluginProviders.single()
        assertFalse(provider.added)
        assertTrue(provider.canManage)
        assertEquals("Acme AI", provider.pluginName)
        assertEquals(listOf("Acme Rocket 2", "Acme Turbo"), provider.models.map { it.name })
        assertEquals("/v0/plugins/images/acme-logo", provider.image?.path)
        assertEquals("/v0/plugins/images/acme-logo", provider.group?.image?.path)
        val saved = CloudProviders.setPluginModels(client, provider.id, listOf("acme-inference/acme/turbo"))
        assertEquals("""{"modelIds":["acme-inference/acme/turbo"]}""", server.asked.last().second.toString())
        assertEquals(listOf("acme-inference/acme/turbo"), saved?.modelIds)
        // An older server sends none.
        val older = Server(mapOf("GET /v0/cloud/providers" to listOf(200 to listing)))
        assertTrue(CloudProviders.read(AgentClient(older, "t")).pluginProviders.isEmpty())
        assertTrue(CloudProviders.changes(AgentEvent(null, "plugins.changed", kotlinx.serialization.json.JsonObject(emptyMap()))))
    }

    @Test
    fun thePickerKeepsThePluginsProvidersBesideTheConnections() {
        val config = Json.parseToJsonElement(
            """{"config":{"models":{"m":{"name":"M"},"p":{"name":"P"}},
               "providers":{
                 "openai":{"type":"openai","models":[{"id":"m"}]},
                 "happy-inference":{"name":"Happy","type":"happy","models":[{"id":"p"}],"group":{"id":"plugin:happy","name":"Happy","kind":"plugin"}}}}}""",
        ).jsonObject
        val connections = Json.parseToJsonElement(listing).jsonObject["providers"]!!.let { it as kotlinx.serialization.json.JsonArray }.map { CloudConnection.parse(it.jsonObject)!! }
        val catalog = ModeCatalog.withConnections(ModeCatalog.parse(config), connections)
        assertEquals(listOf("operator:openai", "private", "anthropic", "happy-inference"), catalog.providers.map { it.id })
        assertEquals("plugin:happy", catalog.provider("happy-inference")!!.group?.id)
    }

    @Test
    fun aGrokKeyGoesToGroksTeamContainer() = runBlocking {
        val server = Server(mapOf("POST /v0/cloud/providers/grok/credentials" to listOf(201 to """{"providerId":"grok","credentialId":"k4"}""")))
        CloudProviders.addCredential(AgentClient(server, "t"), CloudProviders.container(CloudDestination.Team, CloudProviders.GROK), CloudProviders.GROK, "api_key", "xai-x")
        assertEquals("POST /v0/cloud/providers/grok/credentials" to """{"vendor":"grok","kind":"api_key","secret":"xai-x"}""", server.asked.single().let { it.first to it.second.toString() })
    }

    @Test
    fun anEndpointIsSuggestedAnIdAndCheckedAsTheServerWould() {
        assertEquals("acme-vllm", CustomProvider.idFor("Acme vLLM"))
        assertEquals("llm-box", CustomProvider.idFor("  42 LLM box!! "))
        assertEquals("", CustomProvider.idFor("123"))
        assertEquals(32, CustomProvider.idFor("a".repeat(40)).length)
        val good = CustomProvider("Acme vLLM", "acme", "https://llm.example.com/v1", "llama-4-70b, qwen-3 llama-4-70b", "sk-x")
        assertEquals(null, good.problem())
        assertEquals(listOf("llama-4-70b", "qwen-3"), good.modelIds)
        assertEquals(CustomProvider.Problem.Name, good.copy(name = " ").problem())
        assertEquals(CustomProvider.Problem.Id, good.copy(id = "Acme").problem())
        assertEquals(CustomProvider.Problem.Id, good.copy(id = "a").problem())
        assertEquals(CustomProvider.Problem.BaseUrl, good.copy(baseUrl = "http://llm.example.com/v1").problem())
        assertEquals(CustomProvider.Problem.Models, good.copy(models = " , ").problem())
        assertEquals(CustomProvider.Problem.ApiKey, good.copy(apiKey = " ").problem())
    }

    @Test
    fun anEndpointIsDefinedWithItsKeyButNeverOverATakenId() = runBlocking {
        val draft = CustomProvider("Acme vLLM", "acme", " https://llm.example.com/v1 ", "llama-4-70b, qwen-3", "sk-own")
        val server = Server(mapOf("PUT /v0/providers/acme" to listOf(200 to """{"providerId":"acme","type":"openai_compatible"}""")))
        CloudProviders.defineCustom(AgentClient(server, "t"), draft)
        assertEquals(listOf("GET /v0/providers/acme", "PUT /v0/providers/acme"), server.asked.map { it.first })
        val body = server.asked.last().second!!
        assertEquals(
            """{"name":"Acme vLLM","baseUrl":"https://llm.example.com/v1","protocol":"openai_responses","models":[{"id":"llama-4-70b"},{"id":"qwen-3"}],"apiKey":"sk-own"}""",
            JsonObject(body - "mutationId").toString(),
        )
        val taken = Server(mapOf("GET /v0/providers/acme" to listOf(200 to """{"providerId":"acme"}""")))
        try {
            CloudProviders.defineCustom(AgentClient(taken, "t"), draft)
            fail()
        } catch (e: CloudProviderException) {
            assertEquals(CustomProvider.EXISTS, e.kind)
        }
        assertEquals(listOf("GET /v0/providers/acme"), taken.asked.map { it.first })
        val refused = Server(mapOf("PUT /v0/providers/acme" to listOf(400 to """{"error":{"code":"invalid","message":"`baseUrl` must not be a private address."}}""")))
        try {
            CloudProviders.defineCustom(AgentClient(refused, "t"), draft)
            fail()
        } catch (e: CloudProviderException) {
            assertEquals("`baseUrl` must not be a private address.", e.message)
        }
    }

    @Test
    fun pickedModelsGoAsTheEndpointListsThemWithTheirWindows() = runBlocking {
        val draft = CustomProvider(
            "River AI", "river-ai", "https://api.river.ai/v1", "GLM-5.3", "rk-1",
            picked = listOf(EndpointModel("moonshotai/Kimi-K3.1-Pro", 262_144), EndpointModel("GLM-5.3")),
        )
        assertEquals(listOf("GLM-5.3", "moonshotai/Kimi-K3.1-Pro"), draft.modelIds)
        assertEquals(null, CustomProvider("River AI", "river-ai", "https://api.river.ai/v1", "", "rk-1", picked = listOf(EndpointModel("GLM-5.3"))).problem())
        val server = Server(mapOf("PUT /v0/providers/river-ai" to listOf(200 to """{"providerId":"river-ai"}""")))
        CloudProviders.defineCustom(AgentClient(server, "t"), draft)
        val body = server.asked.last().second!!
        assertEquals("""[{"id":"GLM-5.3"},{"id":"moonshotai/Kimi-K3.1-Pro","contextWindow":262144}]""", body["models"].toString())
    }

    @Test
    fun anEndpointsModelsAreReadByTheServerOrItSaysWhyNot() = runBlocking {
        val server = Server(mapOf("POST /v0/providers/models" to listOf(
            200 to """{"ok":true,"models":[{"id":"GLM-5.3"},{"id":"moonshotai/Kimi-K3.1-Pro","contextWindow":262144}]}""",
            200 to """{"ok":false,"error":{"kind":"unauthorized","message":"The endpoint refused the API key (HTTP 401)."}}""",
        )))
        val client = AgentClient(server, "t")
        assertEquals(
            EndpointModelList.Models(listOf(EndpointModel("GLM-5.3"), EndpointModel("moonshotai/Kimi-K3.1-Pro", 262_144))),
            CloudProviders.endpointModels(client, " https://api.river.ai/v1 ", "rk-1"),
        )
        assertEquals("""{"baseUrl":"https://api.river.ai/v1","apiKey":"rk-1"}""", server.asked.last().second.toString())
        assertEquals(
            EndpointModelList.Refused("unauthorized", "The endpoint refused the API key (HTTP 401)."),
            CloudProviders.endpointModels(client, null, null, providerId = "river-ai"),
        )
        assertEquals("""{"providerId":"river-ai"}""", server.asked.last().second.toString())
    }

    @Test
    fun aDestinationNamedServerIsTheServersOwn() {
        // docs/teams.md §10: `server` is the cluster's newer word for `team`.
        assertEquals(CloudDestination.Team, CloudDestination.of("team"))
        assertEquals(CloudDestination.Team, CloudDestination.of("server"))
        assertEquals(CloudDestination.Private, CloudDestination.of("private"))
        assertEquals(null, CloudDestination.of("elsewhere"))
    }
}
