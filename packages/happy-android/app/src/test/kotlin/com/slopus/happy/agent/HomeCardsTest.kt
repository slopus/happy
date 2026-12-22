package com.slopus.happy.agent

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The server's home cards (happy-cluster's contract v1): what a card parses
 * to, the store reading them on every connect and on `home_cards.updated`,
 * quietly showing none when a read fails, and a card's start.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class HomeCardsTest {
    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    private val two = json(
        """{"cards":[
            {"id":"audit","title":"Audit a dependency","text":"Check one package","emoji":"🔍","image":null,"action":{"label":"Audit the dependency"}},
            {"id":"pic","title":"Pictured","text":"t","emoji":null,"image":{"url":"/v0/home-cards/images/abc","digest":"abc","mime":"image/png","width":512,"height":256,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"},"action":{"label":"Go"}}
        ]}""",
    )

    private fun card(icon: String) = HomeCard.parse(json("""{"id":"a","title":"T","action":{"label":"L"}$icon}"""))!!

    @Test fun cardsParseAsTheContractHasThem() {
        val cards = HomeCard.parseAll(two)
        assertEquals(listOf("audit", "pic"), cards.map { it.id })
        assertEquals(HomeCard("audit", "Audit a dependency", "Check one package", HomeCard.Icon.Emoji("🔍"), "Audit the dependency"), cards[0])
        assertEquals(HomeCard.Icon.Image("/v0/home-cards/images/abc", "1QcSHQRnh493V4dIh4eXh1h4kJUI", 512, 256), cards[1].icon)
        // The image wins over the emoji; neither, or blank, is none; a missing text is empty.
        assertEquals("/v0/home-cards/images/x", (card(""","emoji":"🔍","image":{"url":"/v0/home-cards/images/x"}""").icon as HomeCard.Icon.Image).path)
        assertNull((card(""","image":{"url":"/v0/home-cards/images/x","thumbhash":""}""").icon as HomeCard.Icon.Image).thumbhash)
        assertNull(card(""","emoji":null,"image":null""").icon)
        assertNull(card(""","emoji":"  """").icon)
        assertEquals("", card("").text)
        // Only a path on this server is an image, never an address elsewhere; the emoji stands instead.
        assertEquals(HomeCard.Icon.Emoji("☕"), card(""","emoji":"☕","image":{"url":"https://example.com/a.png"}""").icon)
        assertNull(card(""","image":{"url":"//example.com/a.png"}""").icon)
        // The old field is no icon.
        assertNull(card(""","icon":"🔍"""").icon)
        // A card missing what it needs is left out.
        assertNull(HomeCard.parse(json("""{"title":"T","action":{"label":"L"}}""")))
        assertNull(HomeCard.parse(json("""{"id":"a","title":" ","action":{"label":"L"}}""")))
        assertNull(HomeCard.parse(json("""{"id":"a","title":"T"}""")))
        assertNull(HomeCard.parse(JsonPrimitive("x")))
        assertEquals(emptyList<HomeCard>(), HomeCard.parseAll(json("{}")))
    }

    @Test fun theStoreReadsOnFollowOnEveryHelloAndOnUpdates() = runTest {
        val events = MutableSharedFlow<AgentEvent>()
        val asked = mutableListOf<String>()
        var answer = two
        val store = HomeCardsStore({ method, path, _ -> asked += "$method $path"; answer }, events, log = {})
        val following = launch { store.follow() }
        runCurrent()
        assertEquals(listOf("GET /v0/home-cards"), asked)
        assertEquals(2, store.cards.value.size)
        answer = json("""{"cards":[]}""")
        events.emit(AgentEvent(null, HomeCardsStore.UPDATED, JsonObject(emptyMap())))
        runCurrent()
        assertEquals(2, asked.size)
        assertEquals(emptyList<HomeCard>(), store.cards.value)
        answer = two
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertEquals(3, asked.size)
        assertEquals(2, store.cards.value.size)
        // Anything else reads nothing.
        events.emit(AgentEvent(null, "task.updated", JsonObject(emptyMap())))
        runCurrent()
        assertEquals(3, asked.size)
        // Stopped (the capability gone), there are none.
        following.cancel()
        runCurrent()
        assertEquals(emptyList<HomeCard>(), store.cards.value)
    }

    @Test fun aFailedReadShowsNoneAndIsOnlyLogged() = runTest {
        val events = MutableSharedFlow<AgentEvent>()
        val logged = mutableListOf<String>()
        var fail = false
        val store = HomeCardsStore({ _, _, _ -> if (fail) throw AgentApiException(500, "internal", "down") else two }, events, log = { logged += it })
        val following = launch { store.follow() }
        runCurrent()
        assertEquals(2, store.cards.value.size)
        fail = true
        events.emit(AgentEvent(null, HomeCardsStore.UPDATED, JsonObject(emptyMap())))
        runCurrent()
        assertEquals(emptyList<HomeCard>(), store.cards.value)
        assertEquals(1, logged.size)
        following.cancel()
    }

    @Test fun aStartAsksForTheCardUnderTheComposersModeAndAnswersItsChat() = runTest {
        var asked: Triple<String, String, JsonObject?>? = null
        val store = HomeCardsStore(
            { method, path, body ->
                asked = Triple(method, path, body)
                json("""{"task":{"id":"t1","agentId":"ag1","name":"Audit a dependency","draft":false},"membership":{"taskId":"t1"},"agentId":"ag1"}""")
            },
            MutableSharedFlow(),
            log = {},
        )
        val mode = json("""{"providerId":"p","modelId":"m","effort":"high","permissionMode":"default"}""")
        val started = store.start("audit dep", mode, "task-1", "device-1")
        assertEquals("ag1", started.agentId)
        assertEquals("t1", started.answer["task"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        val (method, path, body) = asked!!
        assertEquals("POST", method)
        assertEquals("/v0/home-cards/audit%20dep/start", path)
        assertEquals(mode, body!!["mode"])
        assertEquals("task-1", body["id"]!!.jsonPrimitive.content)
        assertEquals("device-1", body["deviceId"]!!.jsonPrimitive.content)
        assertTrue("no device, no deviceId", "deviceId" !in HomeCardsStore.body(mode, "t", null))
    }

    @Test fun aStartWithoutAnAgentFails() = runTest {
        val store = HomeCardsStore({ _, _, _ -> json("""{"task":{"id":"t1"}}""") }, MutableSharedFlow(), log = {})
        val failed = runCatching { store.start("a", JsonObject(emptyMap()), "t") }
        assertTrue(failed.isFailure)
    }
}
