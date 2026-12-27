package com.slopus.happy.clienttools

import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import java.util.UUID

/** This phone as a registration names it. [deviceId] is the one sent to `PUT /v0/environment` and on messages. */
class ClientToolsDevice(val deviceId: String, val tablet: Boolean, val name: String, val appVersion: String)

/**
 * What this process is to every server it registers with: its [clientId],
 * the calls it has taken ([ledger]) and what the person always allows. The
 * ID and the ledger are in memory alone, so a new process is a new client
 * and inherits no calls, while an activity made again is the same one.
 */
class ClientToolsProcess(
    val allowances: ClientToolAllowances,
    private val readDevice: () -> ClientToolsDevice,
) {
    val clientId: String = UUID.randomUUID().toString()
    internal val ledger = ClientToolLedger()

    @Volatile private var known: ClientToolsDevice? = null

    /** Read from disk the first time. */
    internal suspend fun device(): ClientToolsDevice = known ?: withContext(Dispatchers.IO) { readDevice() }.also { known = it }
}

/** The calls this process has seen, so none is ever acted on twice, with the answer each was given. */
internal class ClientToolLedger(private val limit: Int = 512) {
    private val calls = object : LinkedHashMap<String, ClientToolOutcome?>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ClientToolOutcome?>): Boolean = size > limit
    }

    /** True the first time [callId] is seen, and never again. */
    @Synchronized fun begin(callId: String): Boolean {
        if (callId in calls) return false
        calls[callId] = null
        return true
    }

    @Synchronized fun answered(callId: String, outcome: ClientToolOutcome) { calls[callId] = outcome }

    @Synchronized fun answer(callId: String): ClientToolOutcome? = calls[callId]
}

/**
 * The tools the person chose Always allow for, per connection (one person
 * on one server) and tool. Kept on this phone alone; it covers only what
 * their own messages start, and Settings takes it back.
 */
class ClientToolAllowances(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(prefs.all.mapNotNull { (key, value) -> (value as? Set<*>)?.let { key to it.filterIsInstance<String>().toSet() } }.toMap())

    /** By connection ID. */
    val allowed: StateFlow<Map<String, Set<String>>> = state.asStateFlow()

    fun allows(connectionId: String, tool: String): Boolean = tool in state.value[connectionId].orEmpty()

    fun allow(connectionId: String, tool: String) = change(connectionId) { it + tool }

    fun revoke(connectionId: String, tool: String) = change(connectionId) { it - tool }

    /** A connection taken off the phone takes its choices with it. */
    fun keepOnly(connectionIds: Set<String>) = (state.value.keys - connectionIds).forEach { gone -> change(gone) { emptySet() } }

    @Synchronized
    private fun change(connectionId: String, to: (Set<String>) -> Set<String>) {
        val next = to(state.value[connectionId].orEmpty())
        prefs.edit().apply { if (next.isEmpty()) remove(connectionId) else putStringSet(connectionId, next) }.apply()
        state.update { if (next.isEmpty()) it - connectionId else it + (connectionId to next) }
    }

    companion object {
        const val PREFS_NAME = "client-tools"
    }
}
