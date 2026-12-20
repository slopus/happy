package com.slopus.happy.ui.knowledge

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.navigation.compose.rememberNavController
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.Surface
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.memory.Memory
import com.slopus.happy.ui.memory.MemoryPage
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.AgentHomeList
import com.slopus.happy.ui.connection.LocalTeamPageOpener
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.page
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.vaults.FilesRoute
import com.slopus.happy.ui.vaults.FilesScreen
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * Debug builds only: the Handbook, Memory and Files pages over a team in
 * memory ([KnowledgeFixtures]), reached from a home card with their three
 * place rows. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.knowledge.KnowledgeFixturesActivity`;
 * `--es knowledge.open handbook|page|draft|memory|table|entity|files` opens one at once
 * (`page` the pending Releasing page, `draft` a page never applied, `entity` a person).
 * `--ez knowledge.offline true` answers every read with an error, so the pages say why;
 * `--ez knowledge.memoryOff true` refuses memory as a plugin not installed.
 */
class KnowledgeFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureHomeRoute

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val open = intent.getStringExtra("knowledge.open")
        val offline = intent.getBooleanExtra("knowledge.offline", false)
        val memoryOff = intent.getBooleanExtra("knowledge.memoryOff", false)
        setContent {
            HappyTheme {
                val nav = rememberNavController()
                val events = remember { MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16) }
                val source = remember {
                    KnowledgeSource(
                        get = { path ->
                            if (offline) throw java.io.IOException("offline")
                            if (memoryOff && path.startsWith("/v0/memory")) throw AgentApiException(403, "feature_not_installed", "Memory isn't installed.")
                            KnowledgeFixtures.answer(path) ?: throw AgentApiException(404, "not_found", "No such page.")
                        },
                        events = events,
                        people = MutableStateFlow(KnowledgeFixtures.people),
                    )
                }
                LaunchedEffect(Unit) { events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
                val start: Any = when (open) {
                    "handbook" -> HandbookRoute(FIXTURE)
                    "page" -> HandbookPageRoute(FIXTURE, "hb-release", "Releasing & deploying")
                    "draft" -> HandbookPageRoute(FIXTURE, "hb-draft", "On-call")
                    "memory" -> MemoryRoute(FIXTURE)
                    "table" -> MemoryTableRoute
                    "entity" -> MemoryEntityRoute(FIXTURE, "e-ana", "Ana Ruiz")
                    "files" -> FilesRoute(FIXTURE)
                    else -> FixtureHomeRoute
                }
                ProvideWindowLayout {
                    RetainedNavHost(nav, start, rememberNavMotion(), modifier = Modifier.backdrop(nav)) {
                        page<FixtureHomeRoute> {
                            CompositionLocalProvider(
                                LocalTeamPageOpener provides { row ->
                                    when (row) {
                                        AgentFeedRow.Handbook -> nav.navigate(HandbookRoute(FIXTURE))
                                        AgentFeedRow.Memory -> nav.navigate(MemoryRoute(FIXTURE))
                                        AgentFeedRow.Files -> nav.navigate(FilesRoute(FIXTURE))
                                        else -> Unit
                                    }
                                },
                            ) {
                                Screen(header = { StackHeader("Acme", onBack = ::finish) }) { // i18n-ignore: a fixture's team name
                                    AgentHomeList(
                                        items = listOf(
                                            AgentHomeItem.Gap(AgentFeedSection.Places, first = true),
                                            AgentHomeItem.Row(AgentFeedRow.Artifacts, first = true, last = false),
                                            AgentHomeItem.Row(AgentFeedRow.Handbook, first = false, last = false),
                                            AgentHomeItem.Row(AgentFeedRow.Memory, first = false, last = false),
                                            AgentHomeItem.Row(AgentFeedRow.Files, first = false, last = true),
                                        ),
                                        state = rememberLazyListState(),
                                        onOpen = {},
                                        contentPadding = PaddingValues(),
                                    )
                                }
                            }
                        }
                        page<MemoryTableRoute> {
                            MemoryPage(source, onBack = ::finish, onOpen = { nav.navigate(MemoryEntityRoute(FIXTURE, it.id, it.label)) }, initialView = com.slopus.happy.ui.memory.MemoryView.Table)
                        }
                        knowledgeRoutes(nav) { source }
                        page<FilesRoute> {
                            FilesScreen(KnowledgeFixtures.vaults, onBack = { if (!nav.popBackStack()) finish() }, onOpen = {})
                        }
                    }
                }
            }
        }
    }

    @Serializable private data object MemoryTableRoute

    private companion object {
        const val FIXTURE = "fixture"
    }
}

/** A small team's handbook, memory and vaults, as the server would answer them. */
object KnowledgeFixtures {
    private const val DAY = 86_400_000L
    private val now = System.currentTimeMillis()

    val people = mapOf(
        "u-steve" to TeamUser("u-steve", "Steve"),
        "u-kirill" to TeamUser("u-kirill", "Kirill"),
        "u-dana" to TeamUser("u-dana", "Dana"),
    )

    val vaults = listOf(
        Surface("v-files", SurfaceType.VAULT, "files"),
        Surface("v-design", SurfaceType.VAULT, "Design assets"),
        Surface("v-finance", SurfaceType.VAULT, "Finance", access = VaultAccess.Read),
        Surface("v-legal", SurfaceType.VAULT, "Legal", access = VaultAccess.None),
        Surface("v-policy", SurfaceType.VAULT, "Policy", policyVault = true),
    )

    fun answer(path: String): JsonObject? {
        val (route, query) = path.split('?', limit = 2).let { it[0] to it.getOrNull(1) }
        return when {
            route == "/v0/handbook" -> handbook()
            route.startsWith("/v0/handbook/") -> handbookPage(route.removePrefix("/v0/handbook/"), query)
            route == Memory.GRAPH -> graph()
            route.startsWith("/v0/memory/entities/") -> entity(route.removePrefix("/v0/memory/entities/"))
            else -> null
        }
    }

    // The handbook.

    private class Page(
        val id: String, val folder: String?, val title: String, val description: String,
        val always: Boolean = false, val security: Boolean = false, val private: Boolean = false,
        val pendingUsers: List<String> = emptyList(), val pendingAgents: List<String> = emptyList(), val applied: Boolean = true,
    )

    private val folders = listOf(
        Triple("f-eng", null, "Engineering"),
        Triple("f-ship", null, "Releasing"),
        Triple("f-mobile", "f-ship", "Mobile"),
        Triple("f-private", null, "Private"),
    )

    private val pages = listOf(
        Page("hb-core", null, "Core rules", "Don’t open PRs or issues unless a human explicitly asks.", always = true), // i18n-ignore: fixture data
        Page("hb-customers", null, "Customers in memory", "Everything we learn about a customer goes into the server’s memory.", always = true), // i18n-ignore: fixture data
        Page("hb-users", null, "Talking to Users", "Where users reach us, and how agents read those conversations."), // i18n-ignore: fixture data
        Page("hb-macs", "f-eng", "Computers: Macs only for iOS, core for Rust", "Which computer to use for which work, and cleaning up after.", always = true), // i18n-ignore: fixture data
        Page("hb-policies", "f-eng", "Policies in Happy Cluster", "The engine denies by default; read before adding a permission check.", security = true), // i18n-ignore: fixture data
        Page("hb-release", "f-ship", "Releasing & deploying", "Our products in priority order and how each is released.", pendingUsers = listOf("u-kirill", "u-steve"), pendingAgents = listOf("a-release")), // i18n-ignore: fixture data
        Page("hb-mobile", "f-mobile", "Releasing Happy iOS & Android", "Secrets, Macs, build numbers, store uploads and verification."), // i18n-ignore: fixture data
        Page("hb-draft", "f-ship", "On-call", "Who answers alerts, and how.", pendingUsers = listOf("u-dana"), applied = false), // i18n-ignore: fixture data
        Page("hb-mine", "f-private", "My review checklist", "What I look at before approving a change.", private = true), // i18n-ignore: fixture data
    )

    private fun pageJson(p: Page) = buildJsonObject {
        put("id", p.id)
        put("folderId", p.folder)
        put("title", p.title)
        put("description", p.description)
        put("alwaysInContext", p.always)
        put("security", p.security)
        put("order", "a${pages.indexOf(p)}")
        put("private", p.private)
        put("updatedAt", now - DAY)
        put("draftSeq", 12)
        put("pending", p.pendingUsers.isNotEmpty() || p.pendingAgents.isNotEmpty())
        putJsonArray("pendingUserIds") { p.pendingUsers.forEach { add(JsonPrimitive(it)) } }
        putJsonArray("pendingAgentIds") { p.pendingAgents.forEach { add(JsonPrimitive(it)) } }
        if (p.applied) putJsonObject("applied") { put("revision", 3); put("seq", 10) } else put("applied", null as String?)
    }

    private fun handbook() = buildJsonObject {
        putJsonArray("folders") {
            folders.forEachIndexed { i, (id, parent, name) ->
                add(buildJsonObject { put("id", id); put("parentId", parent); put("name", name); put("order", "a$i"); put("private", id == "f-private") })
            }
        }
        putJsonArray("items") { pages.forEach { add(pageJson(it)) } }
    }

    private fun handbookPage(id: String, query: String?): JsonObject? {
        val page = pages.firstOrNull { it.id == id } ?: return null
        val markdown = if (!page.applied && query == null) null else """
            |## Before you start
            |
            |- Release from a local `main` that is exactly `origin/main`, with a clean tree.
            |- Read the **release** skill in full before any native build or store upload.
            |- Each store build number is the store's highest for that app, plus one.
            |
            |## Steps
            |
            |1. Check the version and build numbers.
            |2. Build the signed iOS archive and the Android bundle on a Mac.
            |3. Upload with the App Store Connect and Google Play plugins, then watch processing.
            |
            |> Production needs a person's approval. Say what the release lacks from `main`, and get a yes.
            |
            || Product | Ships by |
            ||---|---|
            || Desktop | Electron auto-update |
            || iOS | TestFlight, then the App Store |
            || Android | Play's internal track, then production |
        """.trimMargin()
        return buildJsonObject {
            put("item", pageJson(page))
            put("markdown", markdown)
            put("revision", if (page.applied) 3 else null)
            put("seq", 10)
        }
    }

    // The memory.

    private class E(val id: String, val name: String, val classId: String?, val base: String? = null, val disabled: Boolean = false)

    private val classes = listOf(
        Triple("class:person", "Person", listOf("crm:email" to "text", "org:works_at" to "entity", "core:role" to "text", "crm:profile_url" to "text")),
        Triple("class:company", "Company", listOf("crm:domain" to "text", "crm:industry" to "text", "crm:team_size_estimate" to "number")),
        Triple("class:consumer", "Consumer", listOf("crm:email" to "text", "crm:registered_at" to "timestamp", "crm:fit" to "text", "crm:member_of" to "entity")),
        Triple("class:customerserver", "CustomerServer", listOf("crm:server_id" to "text", "crm:access" to "text", "crm:member_count" to "number", "crm:creator" to "entity")),
        Triple("class:decision", "Decision", listOf("core:description" to "text", "core:owner" to "entity", "core:status" to "text")),
        Triple("class:user", "User", emptyList()),
        Triple("class:repository", "Repository", listOf("core:url" to "text")),
        Triple("class:session", "Session", listOf("core:status" to "text", "core:repository" to "entity")),
    )

    private val entities: List<E> by lazy {
        val out = ArrayList<E>()
        classes.forEach { (id, name, _) -> out += E(id, name, null, base = "class") }
        val people = listOf("Ana Ruiz", "Ben Okafor", "Chen Wei", "Dana Kim", "Eli Novak", "Fatima Zahra", "Gus Lindqvist", "Hana Sato", "Ivan Petrov", "Jo Mensah")
        people.forEachIndexed { i, n -> out += E(if (i == 0) "e-ana" else "e-p$i", n, "class:person") }
        listOf("Acme Robotics", "Northwind", "Globex", "Initech", "Umbrella Labs").forEachIndexed { i, n -> out += E("e-c$i", n, "class:company") }
        listOf("ana@acme.dev", "ben@northwind.io", "chen@globex.com", "jo@gmail.com", "hana@initech.jp", "spam@bulk.biz").forEachIndexed { i, n -> out += E("e-k$i", n, "class:consumer", disabled = i == 5) }
        listOf("acme-prod", "northwind", "globex-eng", "initech").forEachIndexed { i, n -> out += E("e-s$i", n, "class:customerserver") }
        listOf("Ship Android at parity with iOS", "Default-deny policies", "Macs only for mobile work", "Memory as a feature plugin").forEachIndexed { i, n -> out += E("e-d$i", n, "class:decision") }
        listOf("Steve", "Kirill", "Dana").forEachIndexed { i, n -> out += E("user:u$i", n, "class:user", base = "user") }
        listOf("happy", "happy-cluster", "happy-desktop").forEachIndexed { i, n -> out += E("repository:r$i", n, "class:repository", base = "repository") }
        (0 until 14).forEach { i -> out += E("session:s$i", listOf("Android tabs", "iOS tabs", "Desktop tabs", "Release 2026.12", "Memory canvas", "CRM research", "Fix login", "Policy review", "Widgets", "Sidebar layout", "Vault uploads", "Handbook editor", "Onboarding", "Voice")[i], "class:session", base = "session") }
        out
    }

    private class A(val s: String, val p: String, val v: JsonElement? = null, val o: String? = null, val retracted: Boolean = false, val evidence: String? = null)

    private val assertions: List<A> by lazy {
        val out = ArrayList<A>()
        val e = entities
        for (entity in e) {
            out += A(entity.id, Memory.NAME, JsonPrimitive(entity.name))
            entity.classId?.let { out += A(entity.id, Memory.CLASS, o = it) }
        }
        val persons = e.filter { it.classId == "class:person" }
        persons.forEachIndexed { i, p ->
            out += A(p.id, "crm:email", JsonPrimitive(p.name.substringBefore(' ').lowercase() + "@" + listOf("acme.dev", "northwind.io", "globex.com", "initech.jp", "umbrella.bio")[i % 5]))
            out += A(p.id, "org:works_at", o = "e-c${i % 5}")
            out += A(p.id, "core:role", JsonPrimitive(listOf("CTO", "Engineer", "Designer", "Founder", "PM")[i % 5]), evidence = "LinkedIn profile") // i18n-ignore: fixture data
            if (i % 3 == 0) out += A(p.id, "crm:profile_url", JsonPrimitive("https://github.com/${p.name.substringBefore(' ').lowercase()}"))
        }
        out += A("e-ana", "core:role", JsonPrimitive("Head of Engineering"), retracted = true, evidence = "Their site, 2026-10") // i18n-ignore: fixture data
        listOf("acme.dev" to "Robotics", "northwind.io" to "Logistics", "globex.com" to "Energy", "initech.jp" to "Software", "umbrella.bio" to "Biotech").forEachIndexed { i, (d, ind) ->
            out += A("e-c$i", "crm:domain", JsonPrimitive(d)); out += A("e-c$i", "crm:industry", JsonPrimitive(ind)); out += A("e-c$i", "crm:team_size_estimate", JsonPrimitive(listOf(40, 220, 1200, 85, 15)[i]))
        }
        e.filter { it.classId == "class:consumer" }.forEachIndexed { i, k ->
            out += A(k.id, "crm:email", JsonPrimitive(k.name)); out += A(k.id, "crm:registered_at", JsonPrimitive(now - (i + 2) * DAY * 9))
            out += A(k.id, "crm:fit", JsonPrimitive(listOf("high", "medium", "high", "low", "medium", "spam")[i]))
            if (i < 4) out += A(k.id, "crm:member_of", o = "e-s$i")
            if (i < 5) out += A(k.id, "core:parent", o = persons[i].id)
        }
        (0 until 4).forEach { i ->
            out += A("e-s$i", "crm:server_id", JsonPrimitive("0193-${1000 + i}")); out += A("e-s$i", "crm:access", JsonPrimitive(if (i == 3) "waitlisted" else "active"))
            out += A("e-s$i", "crm:member_count", JsonPrimitive(listOf(12, 4, 31, 2)[i])); out += A("e-s$i", "crm:creator", o = "e-k$i")
        }
        (0 until 4).forEach { i ->
            out += A("e-d$i", "core:description", JsonPrimitive(listOf("iOS and Android ship the same pages.", "Nothing is allowed unless a policy allows it.", "Use Mac minis for iOS and Android only.", "Memory routes answer 403 when it isn't installed.")[i])) // i18n-ignore: fixture data
            out += A("e-d$i", "core:owner", o = "user:u${i % 3}"); out += A("e-d$i", "core:status", JsonPrimitive("decided"))
        }
        (0 until 14).forEach { i ->
            out += A("session:s$i", "core:status", JsonPrimitive(if (i % 4 == 0) "archived" else "active")); out += A("session:s$i", "core:repository", o = "repository:r${i % 3}")
            out += A("session:s$i", "core:owner", o = "user:u${i % 3}")
        }
        (0 until 3).forEach { i -> out += A("repository:r$i", "core:url", JsonPrimitive("https://github.com/slopus/" + listOf("happy", "happy-cluster", "happy-desktop")[i])) }
        out += A("e-d3", "core:origin", o = "session:s4"); out += A("e-k0", "core:origin", o = "session:s5"); out += A("e-k1", "core:origin", o = "session:s5")
        out
    }

    private val predicateNames = mapOf(
        Memory.NAME to "core/name", Memory.CLASS to "core/class", "core:role" to "core/role", "core:description" to "core/description", "core:owner" to "core/owner",
        "core:status" to "core/status", "core:url" to "core/url", "core:repository" to "core/repository", "core:origin" to "core/origin", "core:parent" to "core/parent",
        "crm:email" to "crm/email", "org:works_at" to "org/works_at", "crm:profile_url" to "crm/profile_url", "crm:domain" to "crm/domain", "crm:industry" to "crm/industry",
        "crm:team_size_estimate" to "crm/team_size_estimate", "crm:registered_at" to "crm/registered_at", "crm:fit" to "crm/fit", "crm:member_of" to "crm/member_of",
        "crm:server_id" to "crm/server_id", "crm:access" to "crm/access", "crm:member_count" to "crm/member_count", "crm:creator" to "crm/creator",
    )
    private val predicateTypes = classes.flatMap { it.third }.toMap() + mapOf(Memory.NAME to "text", Memory.CLASS to "entity", "core:origin" to "entity", "core:parent" to "entity")

    private fun entityJson(e: E) = buildJsonObject {
        put("id", e.id)
        put("baseType", e.base)
        put("name", e.name)
        putJsonArray("classes") {
            if (e.classId != null) add(JsonPrimitive(e.classId)) else if (e.base == "class") add(JsonPrimitive("class:class"))
        }
        putJsonArray("types") {
            val type = e.classId?.let { id -> classes.firstOrNull { it.first == id }?.second }
            if (type != null) add(JsonPrimitive(type)) else if (e.base == "class") add(JsonPrimitive("Class"))
        }
        put("createdAt", now - 30 * DAY)
        put("updatedAt", now - (entities.indexOf(e) % 9) * DAY)
        put("disabled", e.disabled)
    }

    private fun assertionJson(a: A, i: Int) = buildJsonObject {
        put("id", "a$i")
        put("subjectId", a.s)
        put("predicateId", a.p)
        a.v?.let { put("value", it) }
        a.o?.let { put("objectId", it) }
        putJsonObject("source") { put("kind", "agent"); put("id", "a-crm") }
        put("evidence", a.evidence)
        put("assertedAt", now - (i % 20) * DAY - 3 * DAY)
        put("retractedAt", if (a.retracted) now - DAY else null)
    }

    private fun predicateJson(id: String) = buildJsonObject {
        put("id", id); put("name", predicateNames[id] ?: id); put("valueType", predicateTypes[id] ?: "text"); put("cardinality", "one"); put("description", ""); put("builtIn", id.startsWith("core:"))
    }

    private fun graph() = buildJsonObject {
        putJsonArray("entities") { entities.forEach { add(entityJson(it)) } }
        putJsonArray("classes") {
            classes.forEach { (id, name, fields) ->
                add(buildJsonObject {
                    put("id", id); put("name", name); put("description", if (id == "class:person") "A person outside the team we know of: a customer, a contact, a candidate." else ""); put("builtIn", id == "class:user" || id == "class:repository" || id == "class:session"); put("disabled", false) // i18n-ignore: fixture data
                    putJsonArray("fields") {
                        fields.forEach { (p, t) -> add(buildJsonObject { put("predicateId", p); put("name", predicateNames[p] ?: p); put("valueType", t); put("cardinality", "one"); put("required", false); put("description", "") }) }
                    }
                })
            }
        }
        putJsonArray("predicates") { predicateNames.keys.forEach { add(predicateJson(it)) } }
        putJsonArray("assertions") { assertions.forEachIndexed { i, a -> if (!a.retracted) add(assertionJson(a, i)) } }
        putJsonArray("linkFields") {}
        put("truncated", false)
    }

    private fun entity(id: String): JsonObject? {
        val entity = entities.firstOrNull { it.id == id } ?: return null
        val own = assertions.withIndex().filter { it.value.s == id }
        val incoming = assertions.withIndex().filter { it.value.o == id && it.value.p != Memory.CLASS }
        val related = (own.mapNotNull { it.value.o } + incoming.map { it.value.s } + listOfNotNull(entity.classId)).toSet()
        return buildJsonObject {
            put("entity", entityJson(entity))
            putJsonArray("assertions") { own.forEach { (i, a) -> add(assertionJson(a, i)) } }
            putJsonArray("incoming") { incoming.forEach { (i, a) -> add(assertionJson(a, i)) } }
            putJsonArray("related") { entities.filter { it.id in related }.forEach { add(entityJson(it)) } }
            putJsonArray("predicates") { (own.map { it.value.p } + incoming.map { it.value.p }).toSet().forEach { add(predicateJson(it)) } }
            putJsonArray("linkFields") {}
            put("ui", card(entity, own.map { it.value }.filter { !it.retracted && it.p != Memory.NAME && it.p != Memory.CLASS }))
        }
    }

    /** The card as the server lays it out: a title, then the fields as label and value pairs. */
    private fun card(entity: E, fields: List<A>): JsonObject {
        val elements = LinkedHashMap<String, JsonElement>()
        fun text(key: String, words: String, role: String) {
            elements[key] = buildJsonObject { put("type", "text"); putJsonObject("props") { putJsonArray("spans") { add(buildJsonObject { put("text", words) }) }; put("role", role) } }
        }
        val rows = ArrayList<String>()
        fields.forEachIndexed { i, a ->
            val value = a.o?.let { o -> entities.firstOrNull { it.id == o }?.name } ?: (a.v as? JsonPrimitive)?.content.orEmpty()
            text("f$i.label", (predicateNames[a.p] ?: a.p).substringAfter('/').replace('_', ' ').replaceFirstChar { it.uppercase() }, "label")
            text("f$i.value", value, "body")
            elements["f$i"] = buildJsonObject {
                put("type", "box"); putJsonObject("props") { put("direction", "row"); put("gap", "inline"); put("justify", "between"); put("align", "baseline") }
                putJsonArray("children") { add(JsonPrimitive("f$i.label")); add(JsonPrimitive("f$i.value")) }
            }
            rows += "f$i"
        }
        text("title", entity.name, "title")
        text("subtitle", classes.firstOrNull { it.first == entity.classId }?.second ?: "Class", "subtitle")
        elements["heading"] = buildJsonObject { put("type", "box"); putJsonObject("props") { put("role", "header"); put("gap", "tight") }; putJsonArray("children") { add(JsonPrimitive("title")); add(JsonPrimitive("subtitle")) } }
        elements["fields"] = buildJsonObject { put("type", "box"); putJsonObject("props") { put("gap", "items"); put("divide", "inset") }; put("children", JsonArray(rows.map(::JsonPrimitive))) }
        elements["card"] = buildJsonObject { put("type", "box"); putJsonObject("props") { put("role", "card"); put("gap", "blocks") }; putJsonArray("children") { add(JsonPrimitive("heading")); add(JsonPrimitive("fields")) } }
        // Parents before their children, as the compiler writes them: the renderer keeps each element's first parent.
        val ordered = LinkedHashMap<String, JsonElement>()
        for (key in listOf("card", "heading", "title", "subtitle", "fields")) ordered[key] = elements.getValue(key)
        for (row in rows) for (key in listOf(row, "$row.label", "$row.value")) ordered[key] = elements.getValue(key)
        return buildJsonObject {
            put("genuiRender", 1); put("compiler", "1.0.0"); put("fallback", entity.name); put("root", "card")
            put("elements", JsonObject(ordered))
        }
    }
}
