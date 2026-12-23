package com.slopus.happy.stickers

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Whether the member has stickers to send, as the server says it, live and from the last run (docs/stickers.md §8). */
@OptIn(ExperimentalCoroutinesApi::class)
class StickersStoreTest {
    private val sticker = """{"id":"s","packId":"p","emoji":["🎉"],"description":"Party","image":{"digest":"d1","width":1,"height":1}}"""
    private fun body(available: Boolean, stickers: String = if (available) sticker else "") =
        Json.parseToJsonElement("""{"available":$available,"packs":[{"id":"p","kind":"catalog","title":"Happy","added":true,"version":1,"stickers":[$stickers]}],"recent":[],"serverRecent":[]}""").jsonObject

    private val events = MutableSharedFlow<AgentEvent>()
    private var answer: suspend () -> JsonObject = { body(true) }
    private var disk: Boolean? = null
    private val written = ArrayList<Boolean>()
    private var reads = 0
    private val store = StickersStore(
        { _, _, _ -> reads++; answer() }, events,
        kept = { disk }, keep = { disk = it; written += it }, log = {},
    )

    private suspend fun TestScope.told(type: String) {
        events.emit(AgentEvent(null, type, JsonObject(emptyMap())))
        runCurrent()
    }

    @Test fun anOwnersSwitchIsFollowedLiveBothWays() = runTest {
        backgroundScope.launch { store.follow() }
        runCurrent()
        assertTrue(store.available.value)
        answer = { body(false) }
        told(StickersStore.UPDATED)
        assertFalse(store.available.value)
        assertEquals(emptyList<Sticker>(), store.library.value!!.packs.single().stickers)
        answer = { body(true) }
        told(StickersStore.UPDATED)
        assertTrue(store.available.value)
        assertEquals(listOf("s"), store.library.value!!.packs.single().stickers.map { it.id })
        assertEquals("one read each, with no reconnect", 3, reads)
        assertEquals(listOf(true, false, true), written)
    }

    @Test fun aFailedReadChangesNothing() = runTest {
        backgroundScope.launch { store.follow() }
        runCurrent()
        val before = store.library.value
        for (status in listOf(500, 404)) {
            answer = { throw AgentApiException(status, "code", "down") }
            told(StickersStore.UPDATED)
            assertTrue(store.available.value)
            assertEquals(before, store.library.value)
            assertTrue(store.failed.value)
        }
        answer = { body(false) }
        told(AgentEvent.HELLO)
        answer = { throw AgentApiException(500, "code", "down") }
        told(StickersStore.UPDATED)
        assertFalse("nor brings any back", store.available.value)
        assertEquals(listOf(true, false), written)
    }

    @Test fun untilTheFirstReadItIsAsTheLastRunLeftIt() = runTest {
        disk = true
        val held = CompletableDeferred<JsonObject>()
        answer = { held.await() }
        backgroundScope.launch { store.follow() }
        runCurrent()
        assertTrue(store.available.value)
        assertNull(store.library.value)
        held.complete(body(false))
        runCurrent()
        assertFalse(store.available.value)
        assertEquals(false, disk)
    }

    @Test fun withNothingKeptThereAreNoneUntilTheFirstRead() = runTest {
        val held = CompletableDeferred<JsonObject>()
        answer = { held.await() }
        backgroundScope.launch { store.follow() }
        runCurrent()
        assertFalse(store.available.value)
        held.complete(body(true))
        runCurrent()
        assertTrue(store.available.value)
        assertEquals(true, disk)
    }

    @Test fun aFirstReadThatFailsLeavesWhatWasKept() = runTest {
        disk = true
        answer = { throw AgentApiException(500, "code", "down") }
        backgroundScope.launch { store.follow() }
        runCurrent()
        assertTrue(store.available.value)
        assertEquals(emptyList<Boolean>(), written)
    }

    @Test fun aStickerUsedDoesNotSayThereAreAny() = runTest {
        answer = { body(false, sticker) }
        backgroundScope.launch { store.follow() }
        runCurrent()
        store.used(store.library.value!!.packs.single().stickers.single())
        assertFalse(store.available.value)
    }
}
