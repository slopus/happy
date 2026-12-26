package com.slopus.happy.ui.knowledge

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.decode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/**
 * What the Handbook, Memory and policy pages read through, for one connection: its
 * routes ([get]), its events, what the phone kept of them for offline use,
 * the team's people and pictures for faces, and [onNotInstalled], told when
 * a route says the person's feature plugin is gone. A debug fixture passes
 * its own.
 */
@Immutable
class KnowledgeSource(
    val get: suspend (path: String) -> JsonObject,
    val events: SharedFlow<AgentEvent> = MutableSharedFlow(),
    val kept: suspend (key: String) -> JsonObject? = { null },
    val keep: suspend (key: String, value: JsonObject) -> Unit = { _, _ -> },
    val people: StateFlow<Map<String, TeamUser>> = MutableStateFlow(emptyMap()),
    val pictures: AgentPictures? = null,
    val onNotInstalled: (feature: String) -> Unit = {},
) {
    companion object {
        /** [connectionId]'s source, or null once its session is gone. */
        @Composable
        fun remember(graph: AppGraph, connectionId: String): KnowledgeSource? = remember(graph, connectionId) {
            val session = graph.agentSessions.session(connectionId) ?: return@remember null
            KnowledgeSource(
                get = { path -> session.client.decode<JsonObject>("GET", path) },
                events = session.events,
                kept = { key -> withContext(Dispatchers.IO) { session.cachedResource(key) } },
                keep = { key, value -> withContext(Dispatchers.IO) { session.keepResource(key, value) } },
                people = session.people,
                pictures = session.pictures,
                onNotInstalled = { feature -> session.features.note(feature, available = false) },
            )
        }
    }
}

/** Where a page's read stands: on its way, [Ready] (perhaps from what the phone kept, [fresh] false), or failed with nothing to show. */
@Immutable
sealed interface Live<out T> {
    data object Loading : Live<Nothing>
    data class Ready<T>(override val value: T, val fresh: Boolean) : Live<T>
    data class Failed(val error: Throwable) : Live<Nothing> {
        /** The server has no such route, or refuses the reader (`404`, `403`): the page isn't theirs here. */
        val unavailable: Boolean get() = (error as? AgentApiException)?.status.let { it == 403 || it == 404 || it == 501 }
    }

    /** What is shown: the [Ready] value, else null. */
    val value: T? get() = null
}

/**
 * [path] read while the page shows: what the phone kept under [keepAs]
 * first, then the route, again on each connect and a moment after any event
 * [changes] says is about it (several at once make one read). A failed read
 * keeps what was shown; with nothing shown it says why. One [passing] says
 * will mend without an event is tried again every [PASSING_RETRY_MS] while
 * the app is on screen.
 */
@Composable
fun <T : Any> rememberLive(
    source: KnowledgeSource,
    path: String,
    keepAs: String?,
    changes: (AgentEvent) -> Boolean,
    parse: (JsonObject) -> T?,
    /** The feature plugin the route belongs to, whose refusal as not installed is passed on. */
    feature: String? = null,
    passing: (Throwable) -> Boolean = { false },
): State<Live<T>> {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    return produceState<Live<T>>(Live.Loading, source, path) {
        if (keepAs != null) source.kept(keepAs)?.let(parse)?.let { value = Live.Ready(it, fresh = false) }
        /** Reads once; true when it failed in a way that passes. */
        suspend fun read(): Boolean {
            try {
                val answer = source.get(path)
                val parsed = withContext(Dispatchers.Default) { parse(answer) } ?: throw IllegalStateException("Unexpected answer")
                value = Live.Ready(parsed, fresh = true)
                if (keepAs != null) source.keep(keepAs, answer)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (feature != null && com.slopus.happy.agent.Feature.notInstalled(e, feature)) source.onNotInstalled(feature)
                // A page the server no longer has for the reader goes, kept copy and all; anything else keeps what is shown.
                val gone = (e as? AgentApiException)?.status.let { it == 403 || it == 404 }
                if (value !is Live.Ready || gone) value = Live.Failed(e)
                return passing(e)
            }
            return false
        }
        suspend fun readUntilPassed() {
            while (read()) {
                delay(PASSING_RETRY_MS)
                lifecycle.currentStateFlow.first { it.isAtLeast(Lifecycle.State.STARTED) }
            }
        }
        // An event cuts a wait short: it reads at once and starts the wait over.
        val changed = source.events.filter { it.type == AgentEvent.HELLO || changes(it) }.map { EVENT_SETTLE_MS }
        changed.onStart { emit(0L) }.collectLatest { settle ->
            delay(settle)
            readUntilPassed()
        }
    }
}

/** How long after an event the page reads again, so a burst of them makes one read. */
private const val EVENT_SETTLE_MS = 300L

/** How long between two tries of a read whose failure passes by itself. */
internal const val PASSING_RETRY_MS = 15_000L
