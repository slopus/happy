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

    /** GitHub Custom App's pick screen as happy-cluster compiles it (hc-genui): a stack of one tappable row per account. */
    private val pickScreen = """{"genuiRender":1,"compiler":"1.0.0","fallback":"Pick the GitHub organization or account to connect.","root":"stack","elements":{"stack":{"type":"box","props":{"gap":"blocks"},"children":["text","text-2","account-41","account-42","account-43"]},"text":{"type":"text","props":{"spans":[{"text":"Choose what to connect"}],"role":"heading"}},"text-2":{"type":"text","props":{"spans":[{"text":"Pick the GitHub organization or account this installation connects. Install the plugin again to connect another."}],"role":"body"}},"account-41":{"type":"press","props":{"role":"item","action":{"type":"tool","name":"connect_account","input":{"githubInstallationId":41}}},"children":["account-41.1"]},"account-41.1":{"type":"box","props":{"role":"item","direction":"row","gap":"inline","align":"center","leading":"icon"},"children":["account-41.2","account-41.3","account-41.5"]},"account-41.2":{"type":"icon","props":{"name":"users","role":"leading"}},"account-41.3":{"type":"box","props":{"grow":true},"children":["account-41.4"]},"account-41.4":{"type":"text","props":{"role":"item","overflow":"truncate","spans":[{"text":"acme"}]}},"account-41.5":{"type":"icon","props":{"name":"chevron-right","role":"inline","tone":"muted"}},"account-42":{"type":"press","props":{"role":"item","action":{"type":"tool","name":"connect_account","input":{"githubInstallationId":42}}},"children":["account-42.1"]},"account-42.1":{"type":"box","props":{"role":"item","direction":"row","gap":"inline","align":"center","leading":"icon"},"children":["account-42.2","account-42.3","account-42.5"]},"account-42.2":{"type":"icon","props":{"name":"users","role":"leading"}},"account-42.3":{"type":"box","props":{"grow":true},"children":["account-42.4"]},"account-42.4":{"type":"text","props":{"role":"item","overflow":"truncate","spans":[{"text":"globex"}]}},"account-42.5":{"type":"icon","props":{"name":"chevron-right","role":"inline","tone":"muted"}},"account-43":{"type":"press","props":{"role":"item","action":{"type":"tool","name":"connect_account","input":{"githubInstallationId":43}}},"children":["account-43.1"]},"account-43.1":{"type":"box","props":{"role":"item","direction":"row","gap":"inline","align":"center","leading":"icon"},"children":["account-43.2","account-43.3","account-43.5"]},"account-43.2":{"type":"icon","props":{"name":"user","role":"leading"}},"account-43.3":{"type":"box","props":{"grow":true},"children":["account-43.4"]},"account-43.4":{"type":"text","props":{"role":"item","overflow":"truncate","spans":[{"text":"octocat"}]}},"account-43.5":{"type":"icon","props":{"name":"chevron-right","role":"inline","tone":"muted"}}}}"""

    private fun configuring(status: String) =
        """{"id":"i4","plugin":"githubcustom","pluginName":"GitHub Custom App","ordinal":1,"label":null,"status":"$status","reason":null,"authMethod":"install","toolPrefix":"plugin_githubcustom_","image":null,"available":true}"""

    /** happy-cluster's plugin configuration contract: the three new statuses, each configuring installation's `configuration` in the list. */
    @Test
    fun anInstallationWaitingOnItsScreenReadsItFromTheList() = runBlocking {
        fun listedWith(status: String, id: String, configuration: String) = configuring(status).replace("i4", id).removeSuffix("}") + ""","configuration":$configuration}"""
        val listed = """{"installations":[
            ${listedWith("configuration_needed", "i4", """{"screen":$pickScreen,"error":"Pick another account.","submission":{"id":"s0","element":"account-42","userId":"u1","startedAt":1797000000000}}""")},
            ${listedWith("submitting", "i5", """{"screen":$pickScreen,"error":null,"submission":{"id":"s1","element":"account-41","userId":"u1","startedAt":1797000000000}}""")},
            ${listedWith("configuration_failed", "i6", """{"screen":$pickScreen,"error":"GitHub couldn't be reached.","submission":null}""")},
            ${listedWith("active", "i7", "null")}]}"""
        val server = Server(mapOf("GET /v0/plugins" to listOf(200 to catalog), "GET /v0/plugins/installations" to listOf(200 to listed)))
        val snapshot = backend(server).read()!!
        assertEquals(
            listOf(InstallationStatus.ConfigurationNeeded, InstallationStatus.Submitting, InstallationStatus.ConfigurationFailed, InstallationStatus.Active),
            snapshot.installations.map { it.status },
        )
        assertEquals(listOf(true, true, true, false), snapshot.installations.map { it.status.configuring })
        // Read from the list alone: no installation is fetched on its own.
        assertEquals(listOf("GET /v0/plugins", "GET /v0/plugins/installations"), server.asked)
        assertEquals(setOf("i4", "i5", "i6"), snapshot.configurations.keys)
        val needed = snapshot.configurations.getValue("i4")
        assertEquals("Pick another account.", needed.error)
        assertEquals(ConfigurationSubmission("s0", "account-42", "u1", 1797000000000), needed.submission)
        val screen = needed.screen!!
        assertTrue(screen.drawable)
        // The server's pick: one tappable row per account, whose `tool` action the screen submits by key.
        val globex = screen.elements["account-42"] as com.slopus.happy.genui.Element.Press
        assertTrue(globex.action is com.slopus.happy.genui.Action.Tool)
        assertEquals("globex", ((screen.elements.values.filterIsInstance<com.slopus.happy.genui.Element.Text>().map { it.spans.joinToString("") { s -> s.text } }).first { it == "globex" }))
        assertNull(snapshot.configurations.getValue("i5").error)
        assertEquals("GitHub couldn't be reached.", snapshot.configurations.getValue("i6").error)
    }

    @Test
    fun anEmptyConfigurationHasNoScreen() {
        assertNull(ClusterPlugins.configuration(kotlinx.serialization.json.Json.parseToJsonElement("null")))
        assertNull(ClusterPlugins.configuration(kotlinx.serialization.json.Json.parseToJsonElement("""{"screen":null,"error":null,"submission":null}"""))!!.screen)
    }

    @Test
    fun answersAndCancelsSendWhatTheApiAsks() = runBlocking {
        val server = Server(
            mapOf(
                "POST /v0/plugins/installations/i4/configuration" to listOf(
                    202 to """{"installation":${configuring("submitting")}}""",
                    202 to """{"installation":${configuring("submitting")}}""",
                    409 to """{"error":"another answer is being submitted; wait for it to finish","code":"submitting"}""",
                    404 to """{"error":"the screen has no element that submits by that key","code":"no_element"}""",
                ),
                "DELETE /v0/plugins/installations/i4/configuration" to listOf(
                    200 to """{"installation":${configuring("not_configured")}}""",
                    409 to """{"error":"another answer is being submitted; wait for it to finish","code":"submitting"}""",
                ),
            ),
        )
        val plugins = backend(server)
        plugins.submitConfiguration("i4", "s1", "account-42")
        plugins.submitConfiguration("i4", "s2", "account-41", mapOf("note" to "x"))
        // Another answer runs, or none is asked: no refusal, the installation read again says where it stands.
        plugins.submitConfiguration("i4", "s3", "account-41")
        try {
            plugins.submitConfiguration("i4", "s4", "root")
            fail("not refused")
        } catch (e: PluginsException) {
            assertEquals(PluginRefusal.NotFound, e.refusal)
        }
        plugins.cancelConfiguration("i4")
        plugins.cancelConfiguration("i4")
        assertEquals(
            listOf(
                """POST /v0/plugins/installations/i4/configuration {"submissionId":"s1","elementKey":"account-42"}""",
                """POST /v0/plugins/installations/i4/configuration {"submissionId":"s2","elementKey":"account-41","values":{"note":"x"}}""",
                """POST /v0/plugins/installations/i4/configuration {"submissionId":"s3","elementKey":"account-41"}""",
                """POST /v0/plugins/installations/i4/configuration {"submissionId":"s4","elementKey":"root"}""",
                "DELETE /v0/plugins/installations/i4/configuration",
                "DELETE /v0/plugins/installations/i4/configuration",
            ),
            server.asked,
        )
    }

    /** One press is one submission ID: sent again as it was while the server can't be reached, a new one on the next press. */
    @Test
    fun aPressRetriesUnderItsOwnSubmissionId() = runTest {
        val server = Server(
            mapOf(
                "GET /v0/plugins" to listOf(200 to catalog),
                "GET /v0/plugins/installations" to listOf(200 to """{"installations":[]}"""),
                "POST /v0/plugins/installations/i4/configuration" to listOf(
                    503 to """{"error":"Busy","code":"unavailable"}""",
                    502 to """{"error":"Bad gateway","code":"unavailable"}""",
                    202 to """{"installation":${configuring("submitting")}}""",
                ),
            ),
        )
        val source = PluginsSource(backend(server), MutableSharedFlow(), backgroundScope)
        source.submitConfiguration("i4", "account-42")
        source.submitConfiguration("i4", "account-41")
        val ids = server.asked.filter { it.startsWith("POST") }.map { Regex(""""submissionId":"([^"]+)"""").find(it)!!.groupValues[1] }
        assertEquals(4, ids.size)
        assertEquals(1, ids.take(3).toSet().size)
        assertTrue(ids[3] != ids[0])
        assertTrue(ids.all { Regex("[A-Za-z0-9_-]{1,64}").matches(it) })
    }
}
