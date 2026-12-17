package com.slopus.happy.cloudflow

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every trace of `packages/happy-cloud-flow/vectors/cloud_flow.json` (the
 * Lean model's own output, read from that folder through the test source
 * set, never a copy) replayed against [step]: the 36 named scenarios and
 * the 200 random traces. After each event the effects and the whole flow
 * are compared with the model's, exactly, twice over: as values, and
 * written back as the JSON the model wrote.
 *
 * Servers, names and passes are the vectors' own numbers.
 */
class CloudFlowVectorsTest {
    private val vectors: JsonObject by lazy {
        val stream = checkNotNull(javaClass.classLoader?.getResourceAsStream("cloud_flow.json")) {
            "cloud_flow.json isn't on the test classpath: app/build.gradle.kts adds packages/happy-cloud-flow/vectors as a test resource folder"
        }
        Json.parseToJsonElement(stream.use { it.readBytes().decodeToString() }).jsonObject
    }

    @Test
    fun everyNamedScenarioIsTheModels() {
        val scenarios = vectors.getValue("scenarios").jsonArray
        assertEquals(36, scenarios.size)
        for (scenario in scenarios) {
            val name = scenario.jsonObject.getValue("name").jsonPrimitive.content
            replay(name, scenario.jsonObject.getValue("steps").jsonArray)
        }
    }

    @Test
    fun everyRandomTraceIsTheModels() {
        val traces = vectors.getValue("random").jsonArray
        assertEquals(200, traces.size)
        traces.forEachIndexed { index, trace -> replay("random[$index]", trace.jsonArray) }
    }

    /** The vectors name every screen, event, result and effect the model has, so none goes unreplayed. */
    @Test
    fun theVectorsReachEveryScreenEventResultAndEffect() {
        val screens = mutableSetOf<String>()
        val events = mutableSetOf<String>()
        val results = mutableSetOf<String>()
        val effects = mutableSetOf<String>()
        val traces = vectors.getValue("scenarios").jsonArray.map { it.jsonObject.getValue("steps").jsonArray } + vectors.getValue("random").jsonArray.map { it.jsonArray }
        for (step in traces.flatten()) {
            val event = step.jsonObject.getValue("event").jsonObject
            events += event.getValue("type").jsonPrimitive.content
            event["result"]?.let { results += it.jsonObject.getValue("type").jsonPrimitive.content }
            step.jsonObject.getValue("effects").jsonArray.forEach { effects += it.jsonObject.getValue("type").jsonPrimitive.content }
            screens += step.jsonObject.getValue("flow").jsonObject.getValue("screen").jsonObject.getValue("screen").jsonPrimitive.content
        }
        assertEquals(
            setOf("closed", "signedOut", "loading", "loadFailed", "list", "naming", "creating", "creatingChat", "chatting", "connecting", "entering", "keeping", "failed", "reserved", "banned", "entered"),
            screens,
        )
        assertEquals(
            setOf("opened", "openedKept", "dismissed", "signedIn", "back", "retry", "serverTapped", "createTapped", "submitted", "chatCompleted", "anotherAccount", "sessionEnded", "tick", "answer"),
            events,
        )
        assertEquals(setOf("home", "created", "rejected", "admitted", "ready", "failed", "expired"), results)
        assertEquals(setOf("load", "create", "createChat", "ask", "enter", "keep", "open", "signOut", "close"), effects)
    }

    private fun replay(name: String, steps: JsonArray) {
        assertTrue("$name is empty", steps.isNotEmpty())
        var flow: TestFlow = Flow.start
        steps.forEachIndexed { index, element ->
            val at = "$name, step $index"
            val step = element.jsonObject
            assertEquals("$at: a step is its event, its effects and the flow after", setOf("event", "effects", "flow"), step.keys)
            val event = event(step.getValue("event").jsonObject)
            // What was read is what the model wrote: nothing of the event was dropped on the way in.
            assertEquals("$at: event", step.getValue("event"), json(event))
            val (after, effects) = step(flow, event)
            assertEquals("$at: effects", step.getValue("effects").jsonArray.map { effect(it.jsonObject) }, effects)
            assertEquals("$at: effects, as written", step.getValue("effects"), JsonArray(effects.map(::json)))
            assertEquals("$at: flow", flow(step.getValue("flow").jsonObject), after)
            assertEquals("$at: flow, as written", step.getValue("flow"), json(after))
            flow = after
        }
        // The trace's effects as `run` gathers them, and the flow it ends on.
        val events = steps.map { event(it.jsonObject.getValue("event").jsonObject) }
        val (last, all) = run(Flow.start as TestFlow, events)
        assertEquals("$name: run's flow", flow, last)
        assertEquals("$name: run's effects", steps.map { step -> step.jsonObject.getValue("effects").jsonArray.map { effect(it.jsonObject) } }, all)
    }
}

/** The vectors' flow: servers, names and passes are numbers, and no account travels with a home. */
private typealias TestHome = Home<Int, Nothing?>
private typealias TestScreen = Screen<Int, Int, Nothing?>
private typealias TestFlow = Flow<Int, Int, Nothing?>
private typealias TestEvent = Event<Int, Int, Int, Nothing?>
private typealias TestResult = Result<Int, Int, Nothing?>
private typealias TestEffect = Effect<Int, Int, Int>

private fun JsonObject.only(vararg keys: String): JsonObject {
    assertEquals("keys of $this", keys.toSet(), this.keys)
    return this
}

private fun JsonObject.number(key: String): Int = getValue(key).jsonPrimitive.also { assertTrue("$key of $this is a number", !it.isString) }.int

private fun JsonObject.numberOrNull(key: String): Int? = getValue(key).takeUnless { it is JsonNull }?.let { number(key) }

private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.also { assertTrue("$key of $this is a string", it.isString) }.content

private fun home(json: JsonObject): TestHome {
    json.only("waitlist", "servers", "chat", "chats")
    return Home(
        json.getValue("waitlist").jsonPrimitive.boolean,
        json.getValue("servers").jsonArray.map { it.jsonPrimitive.int },
        null,
        json.getValue("chat").jsonPrimitive.boolean,
        json.getValue("chats").jsonArray.map { it.jsonPrimitive.int },
    )
}

private fun JsonObject.homeOrNull(): TestHome? = getValue("home").takeUnless { it is JsonNull }?.let { home(it.jsonObject) }

private fun problem(name: String): Problem = when (name) {
    "taken" -> Problem.Taken
    "refused" -> Problem.Refused
    "failed" -> Problem.Failed
    else -> error("No problem is $name")
}

private fun access(name: String): Access = when (name) {
    "active" -> Access.Active
    "waitlisted" -> Access.Waitlisted
    "banned" -> Access.Banned
    else -> error("No access is $name")
}

private fun form(name: String): Form = when (name) {
    "reserve" -> Form.Reserve
    "create" -> Form.Create
    else -> error("No form is $name")
}

private fun screen(json: JsonObject): TestScreen {
    val screen: TestScreen = when (val name = json.text("screen")) {
        "closed" -> Screen.Closed.also { json.only("screen") }
        "signedOut" -> Screen.SignedOut.also { json.only("screen") }
        "loading" -> Screen.Loading(json.only("screen", "ticket").number("ticket"))
        "loadFailed" -> Screen.LoadFailed.also { json.only("screen") }
        "list" -> Screen.List(home(json.only("screen", "home", "reload").getValue("home").jsonObject), json.numberOrNull("reload"))
        "naming" -> Screen.Naming(
            home(json.only("screen", "home", "form", "problem").getValue("home").jsonObject),
            json.getValue("problem").takeUnless { it is JsonNull }?.let { problem(json.text("problem")) },
        )
        "creating" -> Screen.Creating(home(json.only("screen", "home", "form", "name", "ticket").getValue("home").jsonObject), json.number("name"), json.number("ticket"))
        "creatingChat" -> Screen.CreatingChat(home(json.only("screen", "home", "ticket").getValue("home").jsonObject), json.number("ticket"))
        "chatting" -> Screen.Chatting(home(json.only("screen", "home", "server").getValue("home").jsonObject), json.number("server"))
        "connecting" -> Screen.Connecting(json.only("screen", "home", "server", "ticket").homeOrNull(), json.number("server"), json.number("ticket"))
        "entering" -> Screen.Entering(json.only("screen", "home", "server", "ticket").homeOrNull(), json.number("server"), json.number("ticket"))
        "keeping" -> Screen.Keeping(json.only("screen", "home", "server", "ticket").homeOrNull(), json.number("server"), json.number("ticket"))
        "failed" -> Screen.Failed(json.only("screen", "home", "server").homeOrNull(), json.number("server"))
        "reserved" -> Screen.Reserved(json.only("screen", "home", "server", "asking").homeOrNull(), json.number("server"), json.numberOrNull("asking"))
        "banned" -> Screen.Banned(json.only("screen", "home", "server").homeOrNull(), json.number("server"))
        "entered" -> Screen.Entered(json.only("screen", "server").number("server"))
        else -> error("No screen is $name")
    }
    // The form is never stored: it is the screen's own, and the vectors say which.
    assertEquals("form of $json", json["form"]?.let { form(it.jsonPrimitive.content) }, screen.form)
    return screen
}

private fun flow(json: JsonObject): TestFlow = Flow(screen(json.only("screen", "next").getValue("screen").jsonObject), json.number("next"))

private fun result(json: JsonObject): TestResult = when (val type = json.text("type")) {
    "home" -> Result.Home(home(json.only("type", "home").getValue("home").jsonObject))
    "created" -> Result.Created(json.only("type", "server").number("server"))
    "rejected" -> Result.Rejected(problem(json.only("type", "problem").text("problem")))
    "admitted" -> Result.Admitted(access(json.only("type", "access", "pass").text("access")), json.number("pass"))
    "ready" -> Result.Ready.also { json.only("type") }
    "failed" -> Result.Failed.also { json.only("type") }
    "expired" -> Result.Expired.also { json.only("type") }
    else -> error("No result is $type")
}

private fun event(json: JsonObject): TestEvent = when (val type = json.text("type")) {
    "opened" -> Event.Opened(json.only("type", "account").getValue("account").jsonPrimitive.boolean)
    "openedKept" -> Event.OpenedKept(json.only("type", "server").number("server"))
    "dismissed" -> Event.Dismissed.also { json.only("type") }
    "signedIn" -> Event.SignedIn.also { json.only("type") }
    "back" -> Event.Back.also { json.only("type") }
    "retry" -> Event.Retry.also { json.only("type") }
    "serverTapped" -> Event.ServerTapped(json.only("type", "server").number("server"))
    "createTapped" -> Event.CreateTapped.also { json.only("type") }
    "submitted" -> Event.Submitted(json.only("type", "name").number("name"))
    "chatCompleted" -> Event.ChatCompleted(json.only("type", "server").number("server"))
    "anotherAccount" -> Event.AnotherAccount.also { json.only("type") }
    "sessionEnded" -> Event.SessionEnded.also { json.only("type") }
    "tick" -> Event.Tick.also { json.only("type") }
    "answer" -> Event.Answer(json.only("type", "ticket", "result").number("ticket"), result(json.getValue("result").jsonObject))
    else -> error("No event is $type")
}

private fun effect(json: JsonObject): TestEffect = when (val type = json.text("type")) {
    "load" -> Effect.Load(json.only("type", "ticket").number("ticket"))
    "create" -> Effect.Create(json.only("type", "name", "ticket").number("name"), json.number("ticket"))
    "createChat" -> Effect.CreateChat(json.only("type", "ticket").number("ticket"))
    "ask" -> Effect.Ask(json.only("type", "server", "ticket").number("server"), json.number("ticket"))
    "enter" -> Effect.Enter(json.only("type", "server", "pass", "ticket").number("server"), json.number("pass"), json.number("ticket"))
    "keep" -> Effect.Keep(json.only("type", "server", "pass", "ticket").number("server"), json.number("pass"), json.number("ticket"))
    "open" -> Effect.Open(json.only("type", "server").number("server"))
    "signOut" -> Effect.SignOut.also { json.only("type") }
    "close" -> Effect.Close.also { json.only("type") }
    else -> error("No effect is $type")
}

// Written back as `packages/happy-cloud-flow/Vectors.lean` writes them.

private fun obj(vararg fields: Pair<String, JsonElement>) = JsonObject(mapOf(*fields))

private fun num(n: Int?): JsonElement = n?.let { JsonPrimitive(it) } ?: JsonNull

private fun json(home: TestHome?): JsonElement =
    home?.let { obj("waitlist" to JsonPrimitive(it.waitlist), "servers" to JsonArray(it.servers.map(::num)), "chat" to JsonPrimitive(it.chat), "chats" to JsonArray(it.chats.map(::num))) } ?: JsonNull

private fun json(problem: Problem?): JsonElement = when (problem) {
    Problem.Taken -> JsonPrimitive("taken")
    Problem.Refused -> JsonPrimitive("refused")
    Problem.Failed -> JsonPrimitive("failed")
    null -> JsonNull
}

private fun json(access: Access): JsonElement = JsonPrimitive(
    when (access) {
        Access.Active -> "active"
        Access.Waitlisted -> "waitlisted"
        Access.Banned -> "banned"
    },
)

private fun json(form: Form?): JsonElement = when (form) {
    Form.Reserve -> JsonPrimitive("reserve")
    Form.Create -> JsonPrimitive("create")
    null -> JsonNull
}

private fun json(screen: TestScreen): JsonElement = when (screen) {
    Screen.Closed -> obj("screen" to JsonPrimitive("closed"))
    Screen.SignedOut -> obj("screen" to JsonPrimitive("signedOut"))
    is Screen.Loading -> obj("screen" to JsonPrimitive("loading"), "ticket" to num(screen.t))
    Screen.LoadFailed -> obj("screen" to JsonPrimitive("loadFailed"))
    is Screen.List -> obj("screen" to JsonPrimitive("list"), "home" to json(screen.home), "reload" to num(screen.reload))
    is Screen.Naming -> obj("screen" to JsonPrimitive("naming"), "home" to json(screen.home), "form" to json(screen.form), "problem" to json(screen.problem))
    is Screen.Creating -> obj("screen" to JsonPrimitive("creating"), "home" to json(screen.home), "form" to json(screen.form), "name" to num(screen.name), "ticket" to num(screen.t))
    is Screen.CreatingChat -> obj("screen" to JsonPrimitive("creatingChat"), "home" to json(screen.home), "ticket" to num(screen.t))
    is Screen.Chatting -> obj("screen" to JsonPrimitive("chatting"), "home" to json(screen.home), "server" to num(screen.server))
    is Screen.Connecting -> obj("screen" to JsonPrimitive("connecting"), "home" to json(screen.home), "server" to num(screen.server), "ticket" to num(screen.t))
    is Screen.Entering -> obj("screen" to JsonPrimitive("entering"), "home" to json(screen.home), "server" to num(screen.server), "ticket" to num(screen.t))
    is Screen.Keeping -> obj("screen" to JsonPrimitive("keeping"), "home" to json(screen.home), "server" to num(screen.server), "ticket" to num(screen.t))
    is Screen.Failed -> obj("screen" to JsonPrimitive("failed"), "home" to json(screen.home), "server" to num(screen.server))
    is Screen.Reserved -> obj("screen" to JsonPrimitive("reserved"), "home" to json(screen.home), "server" to num(screen.server), "asking" to num(screen.asking))
    is Screen.Banned -> obj("screen" to JsonPrimitive("banned"), "home" to json(screen.home), "server" to num(screen.server))
    is Screen.Entered -> obj("screen" to JsonPrimitive("entered"), "server" to num(screen.server))
}

private fun json(flow: TestFlow): JsonElement = obj("screen" to json(flow.screen), "next" to num(flow.next))

private fun json(result: TestResult): JsonElement = when (result) {
    is Result.Home -> obj("type" to JsonPrimitive("home"), "home" to json(result.home))
    is Result.Created -> obj("type" to JsonPrimitive("created"), "server" to num(result.server))
    is Result.Rejected -> obj("type" to JsonPrimitive("rejected"), "problem" to json(result.problem))
    is Result.Admitted -> obj("type" to JsonPrimitive("admitted"), "access" to json(result.access), "pass" to num(result.pass))
    Result.Ready -> obj("type" to JsonPrimitive("ready"))
    Result.Failed -> obj("type" to JsonPrimitive("failed"))
    Result.Expired -> obj("type" to JsonPrimitive("expired"))
}

private fun json(event: TestEvent): JsonElement = when (event) {
    is Event.Opened -> obj("type" to JsonPrimitive("opened"), "account" to JsonPrimitive(event.account))
    is Event.OpenedKept -> obj("type" to JsonPrimitive("openedKept"), "server" to num(event.server))
    Event.Dismissed -> obj("type" to JsonPrimitive("dismissed"))
    Event.SignedIn -> obj("type" to JsonPrimitive("signedIn"))
    Event.Back -> obj("type" to JsonPrimitive("back"))
    Event.Retry -> obj("type" to JsonPrimitive("retry"))
    is Event.ServerTapped -> obj("type" to JsonPrimitive("serverTapped"), "server" to num(event.server))
    Event.CreateTapped -> obj("type" to JsonPrimitive("createTapped"))
    is Event.Submitted -> obj("type" to JsonPrimitive("submitted"), "name" to num(event.name))
    is Event.ChatCompleted -> obj("type" to JsonPrimitive("chatCompleted"), "server" to num(event.server))
    Event.AnotherAccount -> obj("type" to JsonPrimitive("anotherAccount"))
    Event.SessionEnded -> obj("type" to JsonPrimitive("sessionEnded"))
    Event.Tick -> obj("type" to JsonPrimitive("tick"))
    is Event.Answer -> obj("type" to JsonPrimitive("answer"), "ticket" to num(event.t), "result" to json(event.result))
}

private fun json(effect: TestEffect): JsonElement = when (effect) {
    is Effect.Load -> obj("type" to JsonPrimitive("load"), "ticket" to num(effect.t))
    is Effect.Create -> obj("type" to JsonPrimitive("create"), "name" to num(effect.name), "ticket" to num(effect.t))
    is Effect.CreateChat -> obj("type" to JsonPrimitive("createChat"), "ticket" to num(effect.t))
    is Effect.Ask -> obj("type" to JsonPrimitive("ask"), "server" to num(effect.server), "ticket" to num(effect.t))
    is Effect.Enter -> obj("type" to JsonPrimitive("enter"), "server" to num(effect.server), "pass" to num(effect.pass), "ticket" to num(effect.t))
    is Effect.Keep -> obj("type" to JsonPrimitive("keep"), "server" to num(effect.server), "pass" to num(effect.pass), "ticket" to num(effect.t))
    is Effect.Open -> obj("type" to JsonPrimitive("open"), "server" to num(effect.server))
    Effect.SignOut -> obj("type" to JsonPrimitive("signOut"))
    Effect.Close -> obj("type" to JsonPrimitive("close"))
}
