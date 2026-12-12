package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.RequestCategory
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** The durable part of an open_preview result. Its launch link is single-use. */
@Immutable
@ConsistentCopyVisibility
data class DevPreview private constructor(val id: String, val port: Int, private val origin: String) {
    enum class Problem { Offline, Upgrade, NoComputer, Unavailable }

    /** Mint a link only on a tap. Hand it straight to the browser, never to navigation or saved state. */
    suspend fun open(request: AgentRequest, current: () -> Boolean, browse: (String) -> Unit): Problem? {
        suspend fun active(): Boolean {
            currentCoroutineContext().ensureActive()
            return current()
        }
        suspend fun ask(method: String, path: String) = ConversationApi.decode(request(method, path, null, RequestCategory.Query))
        val path = "/v0/previews/$id"
        if (!active()) return null
        val status = ask("GET", "$path/status")
        if (!active()) return null
        if (status["previewId"].str != id) return Problem.Unavailable
        when (status["status"].str) {
            "node_offline" -> return Problem.Offline
            "node_upgrade_required" -> return Problem.Upgrade
            "no_compute" -> return Problem.NoComputer
            "ready" -> Unit
            else -> return Problem.Unavailable
        }
        val launch = ask("POST", "$path/launch")
        if (!active()) return null
        if (launch["id"].str != id || launch["url"].str != origin) return Problem.Unavailable
        val token = launch["launchToken"].str?.takeIf(TOKEN::matches) ?: return Problem.Unavailable
        browse("${origin}_happy/launch#$token")
        return null
    }

    companion object {
        private const val TOOL = "open_preview"
        private val UUID = Regex("[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}")
        private val ORIGIN = Regex("""https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.happy\.glass/""")
        private val TOKEN = Regex("[A-Za-z0-9_-]{43}")
        private val KEPT = setOf("type", "previewId", "agentId", "port", "url")

        /** History, live messages and the whole-call detail all enter here before caching or rendering. */
        internal fun safeResult(name: String, result: JsonElement?): JsonElement? {
            if (name != TOOL && result.obj?.get("type").str != "preview") return result
            return result.obj?.let { JsonObject(it.filterKeys(KEPT::contains)) }
        }

        fun of(call: Block.ToolCall, agentId: String): DevPreview? {
            if (call.name != TOOL || call.status != "completed") return null
            val result = call.result.obj ?: return null
            if (result["type"].str != "preview" || result["agentId"].str != agentId) return null
            val id = result["previewId"].str?.takeIf(UUID::matches) ?: return null
            val origin = result["url"].str?.takeIf(ORIGIN::matches) ?: return null
            val port = result["port"].num ?: return null
            if (port.toInt() !in 1..65535 || port != port.toInt().toDouble()) return null
            return DevPreview(id, port.toInt(), origin)
        }
    }
}
