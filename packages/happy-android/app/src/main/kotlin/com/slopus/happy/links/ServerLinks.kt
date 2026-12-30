package com.slopus.happy.links

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.browser.quietly
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/**
 * Whether a Happy Cloud server's `links` flag is on ([PlaceLink.flagOn]),
 * kept for the next launch, and while it is, the names of the computers the
 * person can see, which its links say.
 */
class ServerLinks(
    config: Flow<JsonObject?>,
    events: SharedFlow<AgentEvent>,
    scope: CoroutineScope,
    read: suspend () -> Map<String, String>,
    kept: suspend () -> Boolean?,
    keep: suspend (Boolean) -> Unit,
) {
    private val flag = MutableStateFlow(false)
    val on: StateFlow<Boolean> = flag.asStateFlow()

    private val names = MutableStateFlow<Map<String, String>?>(null)

    /** The computers' names by ID; null until read. */
    val computers: StateFlow<Map<String, String>?> = names.asStateFlow()

    init {
        scope.launch {
            flag.value = quietly { kept() } == true
            config.filterNotNull().map(PlaceLink::flagOn).distinctUntilChanged().collect { on ->
                if (flag.value == on) return@collect
                flag.value = on
                quietly { keep(on) }
            }
        }
        scope.launch {
            flag.collectLatest { on ->
                names.value = null
                if (!on) return@collectLatest
                events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
                    .filter { it.type == AgentEvent.HELLO || it.type == "compute.nodes.updated" }
                    // A read that fails keeps what was read.
                    .collect { quietly { read() }?.let { names.value = it } }
            }
        }
    }

    companion object {
        const val RESOURCE = "links"
    }
}
