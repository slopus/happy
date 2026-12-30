package com.slopus.happy.location

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

/**
 * "Share device location": which servers this phone tells its approximate
 * location, each off until turned on. The open one is told once as it is
 * turned on, and once as the app comes to the front if the last was over
 * [STALE_MILLIS] ago; never in the background, never on a timer. Turned
 * off, or the system's permission gone, the server is told to forget it
 * (`DELETE`): kept on disk and asked again until answered. A permission
 * given back turns nothing on.
 */
class LocationSharing(
    private val prefs: SharedPreferences,
    private val location: DeviceLocation,
    private val openId: StateFlow<String?>,
    private val foreground: StateFlow<Boolean>,
    private val client: (String) -> AgentClient?,
    private val deviceId: () -> String,
    /** Tells the server this phone's environment again: it takes a location only from a device it knows. */
    private val report: suspend (AgentClient) -> Unit,
    private val scope: CoroutineScope,
    private val io: CoroutineContext = Dispatchers.IO,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** By connection ID: those [on], and those still to be told to [forget]. */
    data class State(val on: Set<String> = emptySet(), val forget: Set<String> = emptySet())

    private val mutable = MutableStateFlow(State(prefs.getStringSet(ON, null).orEmpty().toSet(), prefs.getStringSet(FORGET, null).orEmpty().toSet()))
    val state: StateFlow<State> = mutable.asStateFlow()

    /** When each server last forgot: only a reading made after it counts there. */
    private val forgotten = ConcurrentHashMap<String, Long>()

    fun allowed(): Boolean = location.allowed()

    fun start() {
        scope.launch { foreground.collect { if (it) check() } }
        scope.launch {
            combine(state, foreground) { state, front -> if (front) state.forget else emptySet() }.distinctUntilChanged().collectLatest { ids ->
                coroutineScope { ids.forEach { id -> launch { retrying { forget(id) } } } }
            }
        }
        scope.launch { due().collectLatest { id -> if (id != null) share(id) } }
    }

    /** The open server while it is to be told: it takes locations, the app is in front, and nothing is left to forget there. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private fun due(): Flow<String?> = openId.flatMapLatest { id ->
        val agent = id?.let(client) ?: return@flatMapLatest flowOf(null)
        combine(agent.conversationFeatures, foreground, state) { features, front, state ->
            id.takeIf { features.userLocation && front && id in state.on && id !in state.forget }
        }
    }.distinctUntilChanged()

    /** On for [connectionId]; false, and nothing changes, without the permission, which the page asks for. */
    fun turnOn(connectionId: String): Boolean {
        if (!location.allowed()) return false
        change(last = connectionId) { it.copy(on = it.on + connectionId) }
        return true
    }

    fun turnOff(connectionId: String) = change { if (connectionId in it.on) State(it.on - connectionId, it.forget + connectionId) else it }

    /** Off everywhere once the system's permission is gone. */
    fun check() {
        if (!location.allowed()) change { State(emptySet(), it.forget + it.on) }
    }

    /** [connectionId] is about to leave this phone, and its way to be asked with it: it forgets now, or not at all. */
    suspend fun beforeRemoval(connectionId: String) {
        turnOff(connectionId)
        if (connectionId !in state.value.forget) return
        try {
            withTimeoutOrNull(FAREWELL_MILLIS) { forget(connectionId) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
        change { it.copy(forget = it.forget - connectionId) }
    }

    /** One reading, sent until the server answers or this is no longer wanted. */
    private suspend fun share(id: String) {
        val last = prefs.getLong(LAST + id, 0)
        if (now() - last in 0 until STALE_MILLIS) return
        val fix = location.current(notBefore = forgotten[id] ?: 0) ?: return
        val agent = client(id) ?: return
        retrying {
            withContext(io) {
                val body = buildJsonObject {
                    put("deviceId", deviceId())
                    put("latitude", fix.latitude)
                    put("longitude", fix.longitude)
                    put("accuracyMeters", fix.accuracyMeters)
                    put("observedAt", fix.observedAt)
                }
                try {
                    agent.send("PUT", PATH, body)
                } catch (e: AgentApiException) {
                    if (e.status != 404) throw e
                    report(agent)
                    agent.send("PUT", PATH, body)
                }
            }
            prefs.edit().putLong(LAST + id, now()).apply()
        }
    }

    private suspend fun forget(id: String) {
        // Signed out there: it is asked once it can be again.
        val agent = client(id) ?: return
        withContext(io) {
            try {
                agent.send("DELETE", "$PATH?deviceId=${AgentClient.escape(deviceId())}")
            } catch (e: AgentApiException) {
                // A server that no longer has the route keeps no location either.
                if (e.status != 404) throw e
            }
        }
        forgotten[id] = now()
        change { it.copy(forget = it.forget - id) }
    }

    /** [ask] until it is answered; a request the server refuses for what it says is not asked again. */
    private suspend fun retrying(ask: suspend () -> Unit) {
        var wait = RETRY_MILLIS
        while (true) {
            try {
                return ask()
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                if (e.status == 400 || e.status == 404) return
            } catch (_: Exception) {
            }
            delay(wait)
            wait = (wait * 2).coerceAtMost(MAX_RETRY_MILLIS)
        }
    }

    /** [last]: whose last report no longer counts, so that the next is due at once. */
    @Synchronized
    private fun change(last: String? = null, to: (State) -> State) {
        val next = to(mutable.value)
        if (next == mutable.value) return
        prefs.edit().putStringSet(ON, next.on).putStringSet(FORGET, next.forget).apply { if (last != null) remove(LAST + last) }.apply()
        mutable.value = next
    }

    companion object {
        const val PREFS_NAME = "location-sharing"
        const val PATH = "/v0/environment/location"
        const val STALE_MILLIS = 15 * 60_000L
        const val RETRY_MILLIS = 5_000L
        const val MAX_RETRY_MILLIS = 5 * 60_000L
        private const val FAREWELL_MILLIS = 3_000L
        private const val ON = "on"
        private const val FORGET = "forget"
        private const val LAST = "last."
    }
}
