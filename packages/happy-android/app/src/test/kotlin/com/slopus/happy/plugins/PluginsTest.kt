package com.slopus.happy.plugins

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

/** A Happy Cloud server's plugins (happy-cluster API.md, "Plugins"), against a fake server. */
@OptIn(ExperimentalCoroutinesApi::class)
class PluginsTest {
    /** Answers by "METHOD path", in turn where a route lists several; records each request with its body. */
    private class Server(answers: Map<String, List<Pair<Int, String>>>) : Transport {
        private val queues = answers.mapValues { ArrayDeque(it.value) }.toMutableMap()
        val asked = mutableListOf<String>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += listOfNotNull("$method $path", body?.decodeToString()).joinToString(" ")
            val queue = queues["$method $path"]
            val (status, text) = (if (queue != null && queue.size > 1) queue.removeFirst() else queue?.firstOrNull()) ?: (404 to """{"error":"Not found","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    private val catalog = """{"plugins":[
        {"id":"linear","name":"Linear","description":"Issues.","version":"1.0.0","image":null,"tools":[],"auth":{"required":false,"methods":[]}},
        {"id":"github","name":"GitHub","description":"Repositories and pull requests.","version":"2.1.0",
         "image":{"digest":"sha256:ab","mime":"image/png","thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j2w"},
         "tools":[{"name":"list_repos","summary":"Lists repositories."}],
         "auth":{"required":true,"methods":[
           {"id":"install","label":"Install the GitHub App","type":"oauth","scopes":["repo"]},
           {"id":"token","label":"Personal access token","type":"fields","fields":[{"key":"token","label":"Token","help":"Starts with ghp_.","required":true,"secret":true,"multiline":false}]},
           {"id":"later","label":"Future","type":"passkey"}]}}]}"""

    private val installations = """{"installations":[
        {"id":"i1","plugin":"github","pluginName":"GitHub","ordinal":1,"label":null,"status":"not_configured","reason":null,"authMethod":null,"toolPrefix":"plugin_github_","image":null,"available":true},
        {"id":"i2","plugin":"github","pluginName":"GitHub","ordinal":2,"label":"Acme","status":"not_configured","reason":"method_unavailable","authMethod":"install","toolPrefix":"plugin_github_2_","image":null,"available":true},
        {"id":"i3","plugin":"jira","pluginName":null,"ordinal":1,"label":null,"status":"active","reason":null,"authMethod":"key","toolPrefix":"plugin_jira_","image":null,"available":false}]}"""

    private fun backend(server: Server, canManage: Boolean = true) = ClusterPlugins(AgentClient(server, "t", cloud = true)) { canManage }

    @Test
    fun pluginsMadeOnTheServerReadByTheirInstallationId() = runBlocking {
        val custom = """{"plugins":[],"customPlugins":[
            {"id":"unifi","name":"UniFi","description":"Network.","image":{"digest":"sha256:cd","mime":"image/png","thumbhash":null},"owner":"me","installationId":"ci2","tools":[]},
            {"id":"farm","name":"Farm","description":"Builds.","image":null,"owner":"team","installationId":"ci1","tools":[]},
            {"id":"before","name":"Before","owner":"team"}]}"""
        val snapshot = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to custom), "GET /v0/plugins/installations" to listOf(200 to installations)))).read()!!
        assertEquals(listOf("Farm" to false, "UniFi" to true), snapshot.custom.map { it.name to it.own })
        assertEquals("ci2", snapshot.custom("custom:ci2")!!.installationId)
        assertEquals("/v0/plugins/images/sha256%3Acd", snapshot.custom.last().image!!.path)
        assertNull("its ID may be a catalog plugin's", snapshot.custom("farm"))
    }

    @Test
    fun theCatalogAndInstallationsReadAsTheServerSaysThem() = runBlocking {
        val snapshot = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to catalog), "GET /v0/plugins/installations" to listOf(200 to installations))))
            .read()!!
        assertEquals(listOf("GitHub", "Linear"), snapshot.plugins.map { it.name })
        val github = snapshot.plugin("github")!!
        assertEquals(PluginImage("/v0/plugins/images/sha256%3Aab", "3OcRJYB4d3h/iIeHeEh3eIhw+j2w"), github.image)
        assertEquals(listOf(PluginTool("list_repos", "Lists repositories.")), github.tools)
        // An auth method this app doesn't know is left out.
        assertEquals(
            listOf(
                PluginAuthMethod.OAuth("install", "Install the GitHub App", listOf("repo")),
                PluginAuthMethod.Fields("token", "Personal access token", listOf(PluginField("token", "Token", "Starts with ghp_.", true, true, false))),
            ),
            github.authMethods,
        )
        assertEquals(
            listOf(InstallationStatus.NeedsSetup, InstallationStatus.MethodUnavailable, InstallationStatus.Active),
            snapshot.installations.map { it.status },
        )
        assertEquals(listOf("GitHub", "GitHub", "jira"), snapshot.installations.map { it.name })
        assertEquals(listOf(true, true, false), snapshot.installations.map { it.available })
        assertEquals(listOf("linear"), snapshot.available.map { it.key })
        assertEquals(true, snapshot.canManage)
    }

    @Test
    fun aMemberWhoMayNotReadInstallationsSeesTheCatalogAlone() = runBlocking {
        val server = Server(
            mapOf(
                "GET /v0/plugins" to listOf(200 to catalog),
                "GET /v0/plugins/installations" to listOf(403 to """{"error":"This needs the mcp.manage permission.","code":"forbidden"}"""),
            ),
        )
        val snapshot = backend(server, canManage = false).read()!!
        assertEquals(emptyList<PluginInstallation>(), snapshot.installations)
        assertEquals(false, snapshot.canManage)
        assertEquals(2, snapshot.available.size)
    }

    @Test
    fun theInstallationsListSaysWhoMayManageWhenItCan() = runBlocking {
        val server = Server(
            mapOf("GET /v0/plugins" to listOf(200 to catalog), "GET /v0/plugins/installations" to listOf(200 to """{"installations":[],"canManage":false}""")),
        )
        assertEquals(false, backend(server, canManage = true).read()!!.canManage)
    }

    /**
     * A feature plugin (happy-cluster API.md, "Feature plugins"): listed with
     * `kind: "feature"` and whether the person has it, never more than once,
     * installed and uninstalled through the installation routes; a member
     * who can't read the installations still has their own.
     */
    @Test
    fun aFeaturePluginIsThePersonsOwn() = runBlocking {
        val features = """{"plugins":[
            {"id":"github","kind":"integration","name":"GitHub","tools":[],"auth":{"required":true,"methods":[]}},
            {"id":"pipelines","kind":"feature","installed":true,"name":"Pipelines","version":"1.0.0","tools":[{"name":"run_pipeline","summary":"Starts a run."}],"auth":{"required":false,"methods":[]}}]}"""
        val installation = """{"id":"pipelines","plugin":"pipelines","pluginName":"Pipelines","kind":"feature","ordinal":1,"label":null,"status":"active","reason":null,"authMethod":null,"toolPrefix":"","available":true}"""
        // A manager reads the installation the server lists.
        val manager = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to features), "GET /v0/plugins/installations" to listOf(200 to """{"installations":[$installation],"canManage":true}""")))).read()!!
        val pipelines = manager.plugin("pipelines")!!
        assertTrue(pipelines.feature)
        assertFalse("the person's own: never twice", pipelines.multiInstance)
        assertFalse(pipelines.authRequired)
        assertFalse(manager.plugin("github")!!.feature)
        assertEquals(listOf(PluginInstallation("pipelines", "pipelines", "Pipelines", 1, null, InstallationStatus.Active, null, null, true, feature = true)), manager.installations)
        // A member the installations are refused to: their own still shows, from the catalog's `installed`.
        val member = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to features), "GET /v0/plugins/installations" to listOf(403 to """{"error":"This needs the mcp.manage permission.","code":"forbidden"}"""))), canManage = false).read()!!
        assertEquals(listOf("pipelines"), member.installations.map { it.id })
        assertTrue(member.installations.single().feature)
        assertTrue("anyone installs their own", member.mayInstall(pipelines))
        assertFalse(member.mayInstall(member.plugin("github")!!))
        // Uninstalled: in the catalog alone.
        val refused = listOf(403 to """{"error":"This needs the mcp.manage permission.","code":"forbidden"}""")
        val uninstalled = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to features.replace("\"installed\":true", "\"installed\":false")), "GET /v0/plugins/installations" to refused)), canManage = false).read()!!
        assertEquals(emptyList<PluginInstallation>(), uninstalled.installations)
        assertEquals(listOf("pipelines"), uninstalled.available.filter { it.feature }.map { it.id })
        // Install and uninstall: the installation routes, by the plugin's ID; uninstalling what isn't installed (404) is done.
        val server = Server(
            mapOf(
                "POST /v0/plugins/installations" to listOf(201 to """{"installation":$installation}"""),
                "DELETE /v0/plugins/installations/pipelines" to listOf(200 to """{"deleted":true}""", 404 to """{"error":"Not found.","code":"not_found"}"""),
            ),
        )
        val writes = backend(server, canManage = false)
        assertEquals("pipelines", writes.install(pipelines))
        writes.remove("pipelines")
        writes.remove("pipelines")
        assertEquals(
            listOf("""POST /v0/plugins/installations {"plugin":"pipelines"}""", "DELETE /v0/plugins/installations/pipelines", "DELETE /v0/plugins/installations/pipelines"),
            server.asked,
        )
    }

    /**
     * Whose each installation is and what it is connected to; and, for
     * someone who manages plugins, who else has one of their own.
     */
    @Test
    fun installationsSayWhoseTheyAre() = runBlocking {
        val offered = """{"plugins":[
            {"id":"mcp","name":"Remote MCP","kind":"integration","sharing":"private","auth":{"required":true,"methods":[]}},
            {"id":"github","name":"GitHub","kind":"integration","sharing":"team_only","auth":{"required":true,"methods":[]}}]}"""
        fun listed(canManage: Boolean, members: String) = """{"canManage":$canManage,"memberInstallations":$members,"installations":[
            {"id":"i1","plugin":"mcp","pluginName":"Remote MCP","ordinal":1,"label":null,"status":"active","authMethod":"server","presentation":{"name":"Peec AI MCP"},"ownerUserId":null,"connectedTo":["mcp.peec.ai"],"connectedBy":{"userId":"u1","name":"Ada"},"enabled":false,"available":true},
            {"id":"i2","plugin":"mcp","pluginName":"Remote MCP","ordinal":2,"label":"Peec AI","status":"active","authMethod":"server","presentation":{"name":"AppTweak"},"ownerUserId":"me","enabled":true,"available":true}]}"""
        val members = """[{"plugin":"mcp","userId":"u2","name":"Zoe","status":"not_configured"},{"plugin":"mcp","userId":"u3","name":null,"status":"active"},{"plugin":"mcp","userId":"u1","name":"Ada","status":"active","enabled":false,"label":"Work","presentation":{"name":"Linear"},"connectedTo":["mcp.linear.app"]},{"plugin":"mcp","userId":"u1","name":"Ada","status":"not_configured","label":"Notion"}]"""
        fun read(canManage: Boolean, members: String) = runBlocking {
            backend(Server(mapOf("GET /v0/plugins" to listOf(200 to offered), "GET /v0/plugins/installations" to listOf(200 to listed(canManage, members))))).read()!!
        }
        val manager = read(true, members)
        val (team, mine, others) = manager.groupsOf("mcp")
        assertEquals(listOf("i1"), team.map { it.id })
        assertFalse("switched off", team.single().enabled)
        assertEquals("AppTweak", mine.single().connectedName)
        assertEquals(listOf("mcp.peec.ai"), team.single().connectedTo)
        assertEquals(Connector("u1", "Ada"), team.single().connectedBy)
        assertNull("nobody known", mine.single().connectedBy)
        assertEquals("a group each, by name, the nameless last", listOf("u1", "u2", "u3"), others.map { it.userId })
        assertEquals(
            listOf(
                MemberInstallation("mcp", "u1", "Ada", InstallationStatus.Active, enabled = false, label = "Work", presentedName = "Linear", connectedTo = listOf("mcp.linear.app")),
                MemberInstallation("mcp", "u1", "Ada", InstallationStatus.NeedsSetup, label = "Notion"),
            ),
            others.first().installations,
        )
        assertEquals(6, manager.countOf("mcp"))
        val mcp = manager.plugin("mcp")!!
        val github = manager.plugin("github")!!
        assertTrue(manager.asksWhose(mcp))
        assertFalse("only ever the team's", manager.asksWhose(github))
        assertNull(manager.installsOwn(mcp))
        // A member installs and changes their own alone, and hears of no one else's.
        val member = read(false, "null")
        assertEquals(2, member.countOf("mcp"))
        assertTrue(member.mayInstall(mcp))
        assertFalse(member.mayInstall(github))
        assertFalse("nothing to ask: it can only be theirs", member.asksWhose(mcp))
        assertEquals(true, member.installsOwn(mcp))
        assertFalse(member.mayChange("i1"))
        assertTrue(member.mayChange("i2"))
        // What installing sends: the choice, or nothing for the plugin's own default.
        val server = Server(mapOf("POST /v0/plugins/installations" to listOf(201 to """{"installation":{"id":"i9","plugin":"mcp"}}""")))
        val writes = backend(server)
        writes.install(mcp, true)
        writes.install(mcp, false)
        writes.install(mcp)
        assertEquals(
            listOf("""{"plugin":"mcp","private":true}""", """{"plugin":"mcp","private":false}""", """{"plugin":"mcp"}""").map { "POST /v0/plugins/installations $it" },
            server.asked,
        )
    }

    @Test
    fun aServerWithoutPluginsSaysSo() = runBlocking {
        assertNull(backend(Server(mapOf("GET /v0/plugins" to listOf(501 to """{"error":"No.","code":"unsupported"}""")))).read())
        assertNull(backend(Server(emptyMap())).read())
    }

    @Test
    fun writesSendWhatTheApiAsks() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/plugins/installations" to listOf(201 to """{"installation":{"id":"i9","plugin":"github"}}"""),
                "POST /v0/plugins/installations/i9/configure" to listOf(200 to """{"installation":{"id":"i9","plugin":"github","status":"active"}}"""),
                "POST /v0/plugins/installations/i9/connect" to listOf(200 to """{"authorizeUrl":"https://github.com/apps/happy/installations/new?state=s"}"""),
                "POST /v0/plugins/installations/i9/disconnect" to listOf(200 to """{"installation":{"id":"i9","plugin":"github"},"removed":["s1"]}"""),
                "DELETE /v0/plugins/installations/i9" to listOf(200 to """{"deleted":true,"secretsDeleted":1,"cleanedUpOutside":true}"""),
            ),
        )
        val plugins = backend(server)
        val github = ClusterPlugins.plugin(kotlinx.serialization.json.Json.parseToJsonElement("""{"id":"github"}""") as JsonObject)!!
        assertEquals("i9", plugins.install(github))
        plugins.configure("i9", "token", mapOf("token" to "ghp_x"))
        assertEquals("https://github.com/apps/happy/installations/new?state=s", plugins.connect("i9", "install"))
        plugins.disconnect("i9", "s1")
        plugins.disconnect("i9")
        plugins.remove("i9")
        assertEquals(
            listOf(
                """POST /v0/plugins/installations {"plugin":"github"}""",
                """POST /v0/plugins/installations/i9/configure {"method":"token","values":{"token":"ghp_x"}}""",
                """POST /v0/plugins/installations/i9/connect {"method":"install"}""",
                """POST /v0/plugins/installations/i9/disconnect {"secretId":"s1"}""",
                """POST /v0/plugins/installations/i9/disconnect {}""",
                "DELETE /v0/plugins/installations/i9",
            ),
            server.asked,
        )
    }

    /** Remote MCP: a URL whose server signs people in is saved, and names the sign-in that continues the form. */
    @Test
    fun aServerThatSignsPeopleInGoesOnWithItsSignIn() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/plugins/installations/i1/configure" to listOf(
                    409 to """{"error":"This server signs people in: continue by signing in.","code":"sign_in_required","method":"sign_in"}""",
                    409 to """{"error":"Busy.","code":"conflict","method":"sign_in"}""",
                ),
            ),
        )
        val plugins = backend(server)
        assertEquals("sign_in", plugins.configure("i1", "server", mapOf("url" to "https://mcp.example.com/mcp")))
        // Any other conflict stays a refusal.
        try {
            plugins.configure("i1", "server", emptyMap())
            fail("not refused")
        } catch (e: PluginsException) {
            assertEquals(PluginRefusal.Said("Busy."), e.refusal)
        }
        val method = ClusterPlugins.method(kotlinx.serialization.json.Json.parseToJsonElement("""{"type":"oauth","id":"sign_in","label":"Sign in","scopes":[],"after":"server"}""") as JsonObject)
        assertEquals(PluginAuthMethod.OAuth("sign_in", "Sign in", emptyList(), after = "server"), method)
    }

    @Test
    fun refusalsSayWhyInTypedReasons() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/plugins/installations/i1/configure" to listOf(422 to """{"error":"Some fields were refused.","code":"invalid_fields","fields":{"token":"GitHub didn't accept this token."}}"""),
                "POST /v0/plugins/installations/i1/connect" to listOf(
                    501 to """{"error":"No connect host.","code":"unsupported"}""",
                    200 to """{"authorizeUrl":"http://evil.example/"}""",
                ),
                "POST /v0/plugins/installations" to listOf(403 to """{"error":"This needs the mcp.manage permission.","code":"forbidden"}"""),
                "POST /v0/plugins/installations/i2/configure" to listOf(
                    502 to """{"error":"The tunnel Lab is offline.","code":"provider_unavailable"}""",
                    502 to "<html>Bad gateway</html>",
                ),
                "DELETE /v0/plugins/installations/gone" to listOf(404 to """{"error":"Not found","code":"not_found"}"""),
            ),
        )
        val plugins = backend(server)
        suspend fun refusal(block: suspend () -> Unit): PluginRefusal = try {
            block()
            fail("not refused")
            error("unreachable")
        } catch (e: PluginsException) {
            e.refusal
        }
        assertEquals(PluginRefusal.Fields(mapOf("token" to "GitHub didn't accept this token.")), refusal { plugins.configure("i1", "token", mapOf("token" to "bad")) })
        assertEquals(PluginRefusal.Unsupported, refusal { plugins.connect("i1", "install") })
        // An offline tunnel is said in the server's words; a proxy's own 502 has none worth showing.
        assertEquals(PluginRefusal.Said("The tunnel Lab is offline."), refusal { plugins.configure("i2", "endpoint", mapOf("secret_id" to "s1")) })
        assertEquals(PluginRefusal.Failed, refusal { plugins.configure("i2", "endpoint", mapOf("secret_id" to "s1")) })
        // Only an https page is opened.
        assertEquals(PluginRefusal.Failed, refusal { plugins.connect("i1", "install") })
        val github = ClusterPlugins.plugin(kotlinx.serialization.json.Json.parseToJsonElement("""{"id":"github"}""") as JsonObject)!!
        assertEquals(PluginRefusal.Forbidden, refusal { plugins.install(github) })
        // Removing one already gone is done.
        plugins.remove("gone")
    }

    @Test
    fun availabilityStartsFromWhatWasKeptThenFollowsHealth() = runTest {
        val answers = ArrayDeque(listOf<Boolean?>(false, null))
        val kept = mutableListOf<Boolean>()
        val availability = com.slopus.happy.agent.CapabilityAvailability({ answers.removeFirst() }, { true }, { kept += it }, backgroundScope)
        runCurrent()
        assertEquals("the last start's answer, before health is read", true, availability.available.value)
        // Not advertised: the fallback asks the server, which has none.
        availability.noteHealth(false)
        runCurrent()
        assertEquals(false, availability.available.value)
        // A probe that couldn't tell changes nothing.
        availability.noteHealth(false)
        runCurrent()
        assertEquals(false, availability.available.value)
        availability.noteHealth(true)
        runCurrent()
        assertEquals(true, availability.available.value)
        assertEquals(listOf(false, true), kept)
        assertEquals("the flag needs no probe", 0, answers.size)
    }

    @Test
    fun withoutTheFallbackOnlyTheFlagCounts() = runTest {
        val availability = com.slopus.happy.agent.CapabilityAvailability(null, { null }, {}, backgroundScope)
        availability.noteHealth(false)
        runCurrent()
        assertEquals(false, availability.available.value)
        availability.noteHealth(true)
        assertEquals(true, availability.available.value)
    }

    @Test
    fun theProbeReadsAMissingRouteAsNone() = runBlocking {
        assertEquals(true, PluginsAvailability.probe(AgentClient(Server(mapOf("GET /v0/plugins" to listOf(200 to catalog))), "t")))
        assertEquals(false, PluginsAvailability.probe(AgentClient(Server(emptyMap()), "t")))
        assertEquals(null, PluginsAvailability.probe(AgentClient(Server(mapOf("GET /v0/plugins" to listOf(503 to """{"error":"Busy","code":"unavailable"}"""))), "t")))
    }

    @Test
    fun theSourceReadsAgainOnChangesAndAfterWrites() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/plugins" to listOf(200 to catalog),
                "GET /v0/plugins/installations" to listOf(200 to """{"installations":[]}""", 200 to installations),
                "POST /v0/plugins/installations" to listOf(201 to """{"installation":{"id":"i9","plugin":"linear"}}"""),
            ),
        )
        val events = MutableSharedFlow<AgentEvent>()
        val source = PluginsSource(backend(server), events, backgroundScope)
        assertEquals(PluginsState.Loading, source.state.value)
        runCurrent()
        assertEquals(0, (source.state.value as PluginsState.Loaded).snapshot.installations.size)
        events.emit(AgentEvent("c1", "plugins.changed", JsonObject(mapOf())))
        runCurrent()
        assertEquals(3, (source.state.value as PluginsState.Loaded).snapshot.installations.size)
        events.emit(AgentEvent("c2", "skills.updated", JsonObject(mapOf())))
        runCurrent()
        assertEquals(2, server.asked.count { it == "GET /v0/plugins" })
        val linear = (source.state.value as PluginsState.Loaded).snapshot.plugin("linear")!!
        assertEquals("i9", source.write { install(linear) })
        runCurrent()
        assertEquals(3, server.asked.count { it == "GET /v0/plugins" })
    }

    /** Plugin Store contract: `store`, `install` and default tools' `groups`, as happy-cluster's plugin-store branch types them. */
    @Test
    fun theStorePageAndButtonReadAsTheContractSaysThem() = runBlocking {
        val listing = """{"plugins":[{"id":"github","name":"GitHub","description":"Agent-facing.","version":"1","image":null,"tools":[],
            "auth":{"required":true,"methods":[{"id":"token","label":"Personal token","type":"fields","fields":[]}]},
            "install":{"state":"needsSetup","installationId":"i1"},
            "store":{"tagline":"Code, pull requests and issues","category":{"id":"developer","title":"Developer tools","order":1},
              "publisher":{"name":"Happy","url":"https://happy.engineering","builtIn":true},
              "pricing":{"kind":"ownAccount","note":"Uses your GitHub plan"},"about":"About.",
              "facts":[{"label":"Models","value":"3","detail":null}],
              "previews":[{"platform":"phone","caption":null,"image":{"name":"p.webp","kind":"image","digest":"d1","mime":"image/webp","thumbhash":"","width":780,"height":1688,"poster":null}},
                          {"platform":"desktop","caption":"Wide","image":{"name":"d.webp","kind":"image","digest":"d2","mime":"image/webp","thumbhash":"","width":1600,"height":1000,"poster":null}}],
              "featured":null,
              "toolGroups":[{"id":"pulls","title":"Pull requests","description":"Open and merge.","icon":"git-pull-request-outline",
                "tools":[{"name":"create_pull_request","title":"Open a pull request","description":null},{"name":"merge","title":"Merge","description":null}]}],
              "methods":[{"id":"token","summary":"Paste a token.","recommended":false,"setupGuide":{"markdown":"![Step](t1.webp)",
                "link":{"label":"Open GitHub settings","url":"https://github.com/settings/tokens"},
                "assets":[{"name":"t1.webp","kind":"video","digest":"v1","mime":"video/mp4","thumbhash":"","width":1280,"height":720,
                  "poster":{"name":"t1-poster.webp","kind":"image","digest":"v1p","mime":"image/webp","thumbhash":"","width":1280,"height":720,"poster":null}}]}}]}}]}"""
        val defaults = """{"defaults":{"installationId":"i1","enabled":true,"allTools":false,"tools":[],"givesTools":true,"groups":[{"id":"pulls","state":"partial"}]}}"""
        val server = Server(mapOf(
            "GET /v0/plugins" to listOf(200 to listing),
            "GET /v0/plugins/installations" to listOf(200 to """{"installations":[]}"""),
            "GET /v0/plugins/installations/i1/default-tools" to listOf(200 to defaults),
            "PUT /v0/plugins/installations/i1/default-tools" to listOf(200 to defaults),
        ))
        val backend = backend(server)
        val github = backend.read()!!.plugin("github")!!
        assertEquals(PluginInstall(PluginInstall.State.NeedsSetup, "i1"), github.install)
        val store = github.store!!
        assertEquals("Code, pull requests and issues", store.tagline)
        assertEquals(StoreCategory("developer", "Developer tools", 1), store.category)
        assertEquals(StorePricing(StorePricing.Kind.OwnAccount, "Uses your GitHub plan"), store.pricing)
        assertEquals(listOf(true, false), store.previews.map { it.phone })
        assertEquals("/v0/plugins/images/d1", store.previews[0].image.image.path)
        assertEquals(2, store.actions)
        val guide = store.method("token")!!.setupGuide!!
        assertEquals("https://github.com/settings/tokens", guide.link!!.url)
        assertTrue(guide.asset("t1.webp")!!.video)
        assertEquals("/v0/plugins/images/v1p", guide.asset("t1.webp")!!.poster!!.image.path)
        assertEquals(mapOf("pulls" to GroupState.Partial), backend.toolGroups("i1"))
        backend.setToolGroups("i1", listOf("pulls"))
        assertTrue(server.asked.last(), server.asked.last() == """PUT /v0/plugins/installations/i1/default-tools {"groups":["pulls"]}""")
    }

    /** A plugin without a store page, and an old server without `install`, read as before. */
    @Test
    fun aPluginWithoutAStorePageHasNone() = runBlocking {
        val snapshot = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to catalog), "GET /v0/plugins/installations" to listOf(200 to installations)))).read()!!
        assertNull(snapshot.plugin("github")!!.store)
        assertNull(snapshot.plugin("github")!!.install)
        assertEquals(PluginInstall.State.NeedsSetup, snapshot.installOf(snapshot.plugin("github")!!).state)
    }

    /** A field's `kind` (the endpoint picker's contract): `endpoint` is picked; none, or one this app doesn't know, is typed. */
    @Test
    fun aFieldSaysWhetherItPicksAnEndpoint() = runBlocking {
        fun field(key: String, kind: String) = """{"key":"$key","label":"L","help":"","required":true,"secret":false,"multiline":false$kind}"""
        val listed = """{"plugins":[{"id":"prometheus","name":"Prometheus","auth":{"required":true,"methods":[{"id":"endpoint","label":"Endpoint","type":"fields","fields":[
            ${field("secret_id", ""","kind":"endpoint"""")},${field("base_path", "")},${field("later", ""","kind":"calendar"""")},${field("none", ""","kind":null""")}]}]}},
            {"id":"github","name":"GitHub","auth":{"required":true,"methods":[{"id":"token","type":"fields","fields":[${field("token", "")}]}]}}]}"""
        val snapshot = backend(Server(mapOf("GET /v0/plugins" to listOf(200 to listed), "GET /v0/plugins/installations" to listOf(200 to installations)))).read()!!
        val method = snapshot.plugin("prometheus")!!.authMethods.single() as PluginAuthMethod.Fields
        assertEquals(listOf(PluginFieldKind.Endpoint, PluginFieldKind.Text, PluginFieldKind.Text, PluginFieldKind.Text), method.fields.map { it.kind })
        assertTrue(snapshot.plugin("prometheus")!!.picksEndpoint)
        assertFalse(snapshot.plugin("github")!!.picksEndpoint)
    }

    @Test
    fun endpointsReadAsTheServerListsThem() = runBlocking {
        val options = """{"options":[
            {"secretId":"s1","name":"Office Prometheus","host":"prometheus.tunnel","port":443,"owner":"team","tunnel":{"id":"t1","name":"Office","online":true},"usable":true,"reason":null},
            {"secretId":"s2","name":"Lab","host":"lab.tunnel","port":9090,"owner":"team","tunnel":{"id":"t2","name":"Lab","online":false},"usable":true,"reason":null},
            {"secretId":"s3","name":"Cloud","host":"api.example.com","port":443,"owner":"me","tunnel":null,"usable":false,"reason":"personal"},
            {"secretId":"s4","name":"Wide","host":"*.example.com","port":443,"owner":"team","tunnel":null,"usable":false,"reason":"several_hosts"},
            {"secretId":"s5","name":"Old","host":"old.tunnel","port":443,"owner":"team","tunnel":null,"usable":false,"reason":"tunnel_removed"},
            {"secretId":"s6","name":"Odd","host":"odd.example.com","port":443,"owner":"team","tunnel":null,"usable":false,"reason":"moon_phase"},
            {"name":"No ID"}]}"""
        val server = Server(
            mapOf(
                "GET /v0/plugins/endpoint-options?owner=team" to listOf(200 to options),
                "GET /v0/plugins/endpoint-options?owner=me" to listOf(200 to """{"options":[]}"""),
                "GET /v0/plugins/installations/i1" to listOf(200 to """{"installation":{"id":"i1"},"connections":[],"endpoints":{"secret_id":"s1"},"values":{"base_path":"/prometheus","blank":""}}"""),
                "GET /v0/plugins/installations/i2" to listOf(200 to """{"installation":{"id":"i2"},"connections":[]}"""),
            ),
        )
        val plugins = backend(server)
        assertEquals(
            listOf(
                EndpointOption("s1", "Office Prometheus", "prometheus.tunnel", 443, EndpointTunnel("Office", true), null),
                // Offline, it can still be picked.
                EndpointOption("s2", "Lab", "lab.tunnel", 9090, EndpointTunnel("Lab", false), null),
                EndpointOption("s3", "Cloud", "api.example.com", 443, null, EndpointProblem.Personal),
                EndpointOption("s4", "Wide", "*.example.com", 443, null, EndpointProblem.SeveralHosts),
                EndpointOption("s5", "Old", "old.tunnel", 443, null, EndpointProblem.TunnelRemoved),
                EndpointOption("s6", "Odd", "odd.example.com", 443, null, EndpointProblem.Other),
            ),
            plugins.endpoints(own = false),
        )
        assertEquals(emptyList<EndpointOption>(), plugins.endpoints(own = true))
        assertEquals(CurrentSetup(mapOf("secret_id" to "s1"), mapOf("base_path" to "/prometheus")), plugins.currentSetup("i1"))
        assertEquals("a server that doesn't say", CurrentSetup(), plugins.currentSetup("i2"))
    }

    /** No route is no list, and the field is typed; any other failure is one to try again. */
    @Test
    fun aServerWithoutTheEndpointListFallsBack() = runTest {
        val events = MutableSharedFlow<AgentEvent>()
        val before = PluginsSource(backend(Server(emptyMap())), events, backgroundScope).endpoints(own = false, backgroundScope)
        runCurrent()
        assertEquals(EndpointsState.Unsupported, before.state.value)
        val path = "GET /v0/plugins/endpoint-options?owner=team"
        val down = PluginsSource(backend(Server(mapOf(path to listOf(500 to "{}", 200 to """{"options":[]}""", 500 to "{}")))), events, backgroundScope).endpoints(own = false, backgroundScope)
        runCurrent()
        assertEquals(EndpointsState.Failed, down.state.value)
        down.refresh()
        runCurrent()
        assertEquals(EndpointsState.Loaded(emptyList()), down.state.value)
        down.refresh()
        runCurrent()
        assertEquals("what was read stays", EndpointsState.Loaded(emptyList()), down.state.value)
    }

    @Test
    fun endpointsAreReadAgainWhenSecretsOrTunnelsChange() = runTest {
        val path = "GET /v0/plugins/endpoint-options?owner=me"
        val server = Server(mapOf(path to listOf(200 to """{"options":[]}""")))
        val events = MutableSharedFlow<AgentEvent>()
        PluginsSource(backend(server), events, backgroundScope).endpoints(own = true, backgroundScope)
        runCurrent()
        fun reads() = server.asked.count { it == path }
        assertEquals(1, reads())
        for ((index, type) in listOf("tunnels.changed", "cluster_secrets.changed", "cluster_secret.created", "cluster_secret.removed").withIndex()) {
            events.emit(AgentEvent("c$index", type, JsonObject(mapOf())))
            runCurrent()
            assertEquals(type, index + 2, reads())
        }
        events.emit(AgentEvent("c9", "skills.updated", JsonObject(mapOf())))
        runCurrent()
        assertEquals(5, reads())
    }
}
