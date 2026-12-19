package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * One of the server's home suggestion cards (happy-cluster `GET
 * /v0/home-cards`), set in Desktop's server settings. The card's context and
 * its action's prompt stay on the server: the phone only shows it and asks
 * the server to start it ([HomeCardsStore.start]).
 */
@Immutable
data class HomeCard(
    val id: String,
    val title: String,
    val text: String,
    val icon: Icon?,
    /** What the card's button says ("Audit the dependency"). */
    val actionLabel: String,
) {
    /** The card's picture: an emoji (or other short text), or a picture at an https address. */
    @Immutable
    sealed interface Icon {
        data class Emoji(val text: String) : Icon
        data class Image(val url: String) : Icon
    }

    companion object {
        /** Null for a card without an id, a title or its action's label. */
        fun parse(element: JsonElement?): HomeCard? {
            val card = element.obj ?: return null
            val id = card["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val title = card["title"].str?.takeIf { it.isNotBlank() } ?: return null
            val label = card["action"].obj?.get("label").str?.takeIf { it.isNotBlank() } ?: return null
            val icon = card["icon"].str?.trim()?.takeIf { it.isNotEmpty() }?.let {
                if (it.startsWith("https://")) Icon.Image(it) else Icon.Emoji(it)
            }
            return HomeCard(id, title, card["text"].str.orEmpty(), icon, label)
        }

        /** The answer's cards in the server's order, those this build can't show left out. */
        fun parseAll(body: JsonObject): List<HomeCard> = body["cards"].arr.orEmpty().mapNotNull(::parse)
    }
}

/** A card started: the new task's chat to open, and the answer for home to list it at once. */
@Immutable
data class HomeCardStart(val agentId: String, val answer: JsonObject)

/**
 * The server's home cards, followed while health says `capabilities.homeCards`:
 * read on every connect (an app start, a server switch, a reconnect) and on
 * `home_cards.updated`, kept in memory only. A read that fails leaves no
 * cards and is only logged, so home shows nothing rather than a problem.
 */
class HomeCardsStore(
    private val request: suspend (method: String, path: String, body: JsonObject?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val log: (String) -> Unit = { android.util.Log.w(TAG, it) },
) {
    private val cardsState = MutableStateFlow<List<HomeCard>>(emptyList())
    val cards: StateFlow<List<HomeCard>> = cardsState.asStateFlow()
    private val reads = Channel<Unit>(Channel.CONFLATED)

    /** Follows the cards until cancelled; cancelled (the capability gone), there are none. */
    suspend fun follow() = try {
        coroutineScope {
            launch { for (ask in reads) read() }
            events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
                .filter { it.type == AgentEvent.HELLO || it.type == UPDATED }
                .collect { reads.trySend(Unit) }
        }
    } finally {
        cardsState.value = emptyList()
    }

    private suspend fun read() {
        cardsState.value = try {
            HomeCard.parseAll(request("GET", PATH, null))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("Couldn't read the home cards: ${e.javaClass.simpleName} ${e.message.orEmpty()}")
            emptyList()
        }
    }

    /**
     * Starts [card] as a new task (`POST /v0/home-cards/:id/start`) under the
     * composer's [mode]: the server sends the card's context and prompt as
     * its hidden first input. [taskId] makes a retry answer the same task.
     */
    suspend fun start(card: String, mode: JsonObject, taskId: String, deviceId: String? = null): HomeCardStart {
        val answer = request("POST", "$PATH/${AgentClient.escape(card)}/start", body(mode, taskId, deviceId))
        val agentId = answer["agentId"].str ?: answer["task"].obj?.get("agentId").str
            ?: throw IllegalStateException("no agent in the card's start")
        return HomeCardStart(agentId, answer)
    }

    companion object {
        const val PATH = "/v0/home-cards"
        /** Shared, its payload empty: read the cards again. */
        const val UPDATED = "home_cards.updated"
        private const val TAG = "HomeCards"

        fun body(mode: JsonObject, taskId: String, deviceId: String?): JsonObject = buildJsonObject {
            put("mode", mode)
            put("id", taskId)
            deviceId?.let { put("deviceId", it) }
        }
    }
}
