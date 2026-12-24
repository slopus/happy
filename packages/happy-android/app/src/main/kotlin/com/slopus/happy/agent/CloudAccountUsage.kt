package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlin.math.roundToInt

/**
 * `GET /v0/account-usage/{connectionId}` (desktop's `happyAgentCloudUsageRead`):
 * a Happy Cloud connection's accounts as their vendors last reported them,
 * in the connection's credential order, and their [pool], the plain mean of
 * the active, metered ones. Shares are 0–100 used.
 */
@Immutable
data class CloudAccountUsage(
    val providerId: String,
    /** The newest reading among the accounts, milliseconds; null before any. */
    val sampledAt: Long? = null,
    /** Null without an active, metered account with a reading. */
    val pool: Pool? = null,
    val accounts: List<Account> = emptyList(),
) {
    /** A plan window: [id] is `weekly`, `fiveHour`, `fableWeekly` or `monthly`. */
    @Immutable
    data class Window(val id: String, val utilization: Double, val resetsAt: Long? = null) {
        /** What is left, 0–100. */
        val left: Int get() = (100 - utilization).coerceIn(0.0, 100.0).roundToInt()
    }

    @Immutable
    data class Pool(val accounts: Int, val utilization: Double, val windows: List<Window>) {
        /** Its tightest window's share left, as the dial in a group's header reads it. */
        val left: Int get() = windows.minOfOrNull { it.left } ?: (100 - utilization).coerceIn(0.0, 100.0).roundToInt()
    }

    /** One credential of the connection, by the ID `/v0/cloud/providers` lists it under. */
    @Immutable
    data class Account(
        val id: String,
        val label: String,
        val vendor: String,
        /** The vendor's plan, such as `max` or `pro`, when it reported one. */
        val plan: String? = null,
        /** False while paused or signed out: it is not counted in the pool. */
        val active: Boolean = false,
        /** False for an API key, or a subscription never read. */
        val metered: Boolean = false,
        val windows: List<Window> = emptyList(),
        val sampledAt: Long? = null,
    ) {
        fun window(id: String): Window? = windows.firstOrNull { it.id == id }
    }

    companion object {
        const val WEEKLY = "weekly"
        const val SESSION = "fiveHour"
        const val FABLE_WEEKLY = "fableWeekly"
        const val MONTHLY = "monthly"

        /** Every window this client knows, as a table lists them: week and session first. */
        val WINDOWS = listOf(WEEKLY, SESSION, FABLE_WEEKLY, MONTHLY)

        /** A summary; one that names no provider is none. A window of a kind not known here is left out. */
        fun parse(json: JsonObject): CloudAccountUsage? {
            val providerId = json["providerId"].str ?: return null
            fun windows(value: kotlinx.serialization.json.JsonElement?) = value.arr.orEmpty().mapNotNull { it.obj }.mapNotNull { w ->
                val id = w["id"].str?.takeIf { it in WINDOWS } ?: return@mapNotNull null
                Window(id, w["utilization"].num ?: return@mapNotNull null, w["resetsAt"].num?.toLong())
            }
            val pool = json["pool"].obj?.let { p ->
                p["utilization"].num?.let { Pool(p["accounts"].num?.toInt() ?: 0, it, windows(p["windows"])) }
            }
            return CloudAccountUsage(
                providerId = providerId,
                sampledAt = json["sampledAt"].num?.toLong(),
                pool = pool,
                accounts = json["accounts"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { a ->
                    val id = a["id"].str ?: return@mapNotNull null
                    Account(
                        id = id,
                        label = a["label"].str ?: id,
                        vendor = a["vendor"].str.orEmpty(),
                        plan = a["plan"].str?.takeIf { it.isNotBlank() },
                        active = a["active"].bool == true,
                        metered = a["metered"].bool == true,
                        windows = windows(a["windows"]),
                        sampledAt = a["sampledAt"].num?.toLong(),
                    )
                },
            )
        }

        suspend fun read(client: AgentClient, connectionId: String): CloudAccountUsage? =
            parse(client.decode<JsonObject>("GET", "/v0/account-usage/${AgentClient.escape(connectionId)}"))

        /**
         * Each listed connection's usage by its ID (desktop's usage store):
         * only those whose accounts the person sees, as the route refuses the
         * rest. One that can't be read is left out and says nothing.
         */
        suspend fun readAll(client: AgentClient, connections: List<CloudConnection>): Map<String, CloudAccountUsage> = coroutineScope {
            connections
                .filter { !it.included && it.credentialsListed && it.credentials.isNotEmpty() }
                .map { connection ->
                    async {
                        try {
                            read(client, connection.id)?.let { connection.id to it }
                        } catch (e: kotlinx.coroutines.CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            null
                        }
                    }
                }
                .mapNotNull { it.await() }
                .toMap()
        }

        private val PLANS = setOf("free", "plus", "pro", "max", "team", "business", "enterprise")
        private val KINDS = setOf("api key", "key", "setup token", "token", "access keys", "aws access keys", "aws keys", "subscription")

        /** What each vendor's labels may start with besides its service's name, longest first. */
        private val SERVICE_WORDS = mapOf(
            CloudProviders.CLAUDE_CODE to listOf("Claude Code", "Claude"),
            CloudProviders.ANTHROPIC to listOf("Anthropic", "Claude"),
            CloudProviders.CODEX to listOf("ChatGPT", "OpenAI", "Codex"),
            CloudProviders.OPENAI to listOf("ChatGPT", "OpenAI"),
            CloudProviders.GROK to listOf("Grok", "xAI"),
        )

        private fun nameless(text: String): Boolean {
            val bare = text.trim().removeSurrounding("(", ")").trim().lowercase()
            return bare.isEmpty() || bare in PLANS || bare in KINDS
        }

        private val SEPARATORS = Regex("^[\\s·:–—-]+")

        /**
         * desktop's `happyAgentCloudAccountName`: an account's own name, its
         * label without the service, plan or kind it repeats. "Claude Code
         * Steve" is "Steve", "ChatGPT pro (ann@x.com)" is "ann@x.com"; null
         * for a label that names nothing more ("Anthropic API key").
         */
        fun accountName(label: String, vendor: String): String? {
            val whole = label.trim()
            if (nameless(whole)) return null
            val word = SERVICE_WORDS[vendor].orEmpty().sortedByDescending { it.length }.firstOrNull { candidate ->
                if (!whole.startsWith(candidate, ignoreCase = true)) return@firstOrNull false
                val next = whole.getOrNull(candidate.length)
                next == null || next == '(' || SEPARATORS.containsMatchIn(next.toString())
            } ?: return whole
            val rest = whole.substring(word.length).replace(SEPARATORS, "")
            // "max (ann@x.com)": what the parentheses hold after a plan is the account.
            Regex("^(?:(\\S+)\\s+)?\\((.+)\\)$").find(rest)?.let { held ->
                val plan = held.groupValues[1]
                val inside = held.groupValues[2]
                if (plan.isEmpty() || plan.lowercase() in PLANS) return if (nameless(inside)) null else inside.trim()
            }
            return if (nameless(rest)) null else rest
        }

        /** A plan as the account's line names it: `max` reads "Max". */
        fun planName(plan: String): String = plan.replaceFirstChar { it.uppercaseChar() }
    }
}
