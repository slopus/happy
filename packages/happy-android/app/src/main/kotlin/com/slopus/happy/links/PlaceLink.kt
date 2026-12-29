package com.slopus.happy.links

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.decode
import com.slopus.happy.browser.BrowserDestinations
import com.slopus.happy.browser.BrowserException
import com.slopus.happy.browser.BrowserNetwork
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.Presentation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * A link a Happy Cloud server keeps or an agent shows (its `links`): a web
 * page, or a page on one computer's own loopback.
 */
@Immutable
sealed interface PlaceLink {
    data class Web(val url: String) : PlaceLink

    /** Opened through that computer (`GET /v0/computers/:id/proxy`) and never on the phone. */
    data class Computer(val computerId: String, val url: String) : PlaceLink {
        /** The address as a person reads it: "localhost:5173/settings". */
        val address: String get() = url.replace(Regex("^http://", RegexOption.IGNORE_CASE), "").replace(Regex("^((?:https://)?[^/?#]+)/$", RegexOption.IGNORE_CASE), "$1")
    }

    /** A type this app doesn't know, or one that can't be read: drawn, never opened. */
    data object Unknown : PlaceLink

    companion object {
        /** Ports the server refuses: the computer's own proxies. */
        private val RESERVED = setOf(3128, 28975)
        private val LOOPBACK = setOf("localhost", "127.0.0.1", "::1")

        fun of(value: JsonElement?): PlaceLink = when (value.obj?.get("type").str) {
            "web" -> url(value)?.takeIf(BrowserPolicy::opensLocally)?.let(::Web) ?: Unknown
            "computer" -> computer(value) ?: Unknown
            else -> Unknown
        }

        /** Null for any other type, or an address that isn't a loopback page's. */
        fun computer(value: JsonElement?): Computer? {
            val link = value.obj?.takeIf { it["type"].str == "computer" } ?: return null
            val url = url(link) ?: return null
            if (BrowserPolicy.Authority.of(url)?.let { it.host in LOOPBACK && it.port !in RESERVED } != true) return null
            return link["computerId"].str?.takeIf { it.isNotEmpty() }?.let { Computer(it, url) }
        }

        /** An http or https address without a user, spaces or control characters. */
        private fun url(value: JsonElement?): String? = value.obj?.get("url").str?.takeIf { url ->
            url.length <= 2048 && url.none { it.isWhitespace() || it.isISOControl() || it == '\\' } &&
                url.substringBefore(':').lowercase() in setOf("http", "https") && BrowserPolicy.Authority.of(url) != null
        }

        /**
         * Whether [config] (`GET /v0/config`'s `config`) turns links on: without
         * it one is drawn as an older app draws it, and opens nothing.
         */
        fun flagOn(config: JsonObject?): Boolean = config?.get("featureFlags").strings?.contains("links") == true
    }
}

/** What `show_link` showed: its title, which an agent wrote, the link, and the computer's name when it was shown. */
@Immutable
data class ShownLink(val title: String, val link: PlaceLink, val computerName: String?) {
    companion object {
        fun of(call: Block.ToolCall): ShownLink? {
            val shown = call.presentation as? Presentation.Link ?: return null
            return if (call.status != "completed") null else ShownLink(shown.title, PlaceLink.of(shown.link), shown.computerName)
        }
    }
}

/** Why a computer link didn't open, as its route said; [code] names it in the page proxy's own refusal. */
enum class ComputerRefusal(val code: String) {
    /** The computer is gone, or not the person's to use. */
    Gone("computer_gone"),
    /** The person may not use it. */
    Forbidden("computer_forbidden"),
    Offline("computer_offline"),
    /** No agent the person can see is on it, and pages open through one. */
    NoAgent("computer_no_agent"),
    /** It changed while the link opened: trying again may do. */
    Changed("computer_changed"),
    ;

    companion object {
        fun of(status: Int, code: String?): ComputerRefusal? = when {
            status == 404 -> Gone
            status == 403 -> Forbidden
            status == 503 && code == "compute_offline" -> Offline
            status == 409 && code == "no_agent_on_computer" -> NoAgent
            status == 409 && (code == "not_joined" || code == "no_compute") || status == 503 && code == "runner_unavailable" -> Changed
            else -> null
        }
    }
}

/** [said]: the server's words for a [ComputerRefusal.Forbidden]. */
class ComputerRefusedException(val refusal: ComputerRefusal, val said: String? = null) : Exception(refusal.code)

/**
 * The way a page on [computerId] opens: its network is asked for on every
 * open, never kept. [agentId]: the conversation the link is in, whose agent
 * may have started the server; then the one it goes through.
 */
class ComputerRoute(private val client: AgentClient, private val computerId: String, @Volatile private var agentId: String?, events: Flow<AgentEvent>) {
    /** A network goes with its agent: one whose agent may have moved to another computer is asked for again. */
    val moved: Flow<AgentEvent> = events.filter {
        it.type == AgentEvent.HELLO || it.type == "agent.updated" && it.data["agentId"].str == agentId && it.data["changes"].obj?.containsKey("compute") == true
    }

    suspend fun network(): BrowserNetwork {
        val (network, through) = client.computerNetwork(computerId, agentId)
        through?.let { agentId = it }
        return network
    }
}

/** The network a page on [computerId] opens through now, and the agent it is of; [agentId] is preferred. */
suspend fun AgentClient.computerNetwork(computerId: String, agentId: String?): Pair<BrowserNetwork, String?> {
    val query = agentId?.let { "?agentId=${AgentClient.escape(it)}" }.orEmpty()
    val answer = try {
        decode<JsonObject>("GET", "/v0/computers/${AgentClient.escape(computerId)}/proxy$query")
    } catch (e: AgentApiException) {
        val refusal = ComputerRefusal.of(e.status, e.code) ?: throw BrowserException(BrowserException.Kind.Upstream, e.status)
        throw ComputerRefusedException(refusal, e.message?.takeIf { it.isNotBlank() })
    }
    val id = answer["networkId"].str?.takeIf(BrowserPolicy::validNetworkId) ?: throw BrowserException(BrowserException.Kind.Unavailable)
    return BrowserNetwork.network(id, BrowserDestinations.of(answer["destinations"].str)) to answer["agentId"].str
}
