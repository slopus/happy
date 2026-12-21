package com.slopus.happy.agent

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * What a look at one of the person's own computers found to sign AI in with
 * (`/v0/computers/{id}/inference-discovery`; happy-desktop's
 * happyAgentInferenceDiscovery.ts): each sign-in or key by its service and
 * plan, never its secret. The look is the computer's, and so is an import:
 * the phone only asks for them, so nothing secret passes through it. A
 * search keeps nothing on the server; only an import does.
 */
data class InferenceDiscovery(
    val computerId: String,
    val status: Status,
    val mode: Mode?,
    val items: List<Item>,
    /** For whom the reader may import: the team's connections (`providers.manage`), their own (`providers.own`). */
    val team: Boolean = true,
    val personal: Boolean = true,
) {
    enum class Status(val wire: String) { None("none"), Waiting("waiting"), Running("running"), Done("done"), Failed("failed") }

    enum class Mode(val wire: String) { Search("search"), Import("import") }

    data class Item(
        val id: String,
        /** As the runner names its vendor: `claude-code`, `codex`, `openai`, … */
        val provider: String,
        /** Its service's name, such as "Claude" or "ChatGPT". */
        val service: String,
        /** `api_key`, `oauth_token`, `oauth`, `aws_keys`. */
        val kind: String,
        /** A subscription's plan, such as `max`, where its vendor's files say. */
        val plan: String?,
        val result: Result,
    ) {
        /** A sign-in to a plan, not a key. */
        val subscription: Boolean get() = kind == "oauth" || kind == "oauth_token"
    }

    sealed interface Result {
        data object Checking : Result
        /** Found and not yet imported (`available`, or `works` once checked). */
        data object Available : Result
        /** The reader keeps it already. */
        data object Duplicate : Result
        data object Imported : Result
        data class Failed(val message: String?) : Result
        data object Unsupported : Result
    }

    /** Still changing by itself: read again soon. */
    val moving: Boolean get() = status == Status.Waiting || status == Status.Running || items.any { it.result == Result.Checking }

    /** Where an import goes: the team's where the reader may, else their own. */
    val scope: String get() = if (team || !personal) "team" else "personal"

    /**
     * [answer] of an import over this search: the import names only what it took, so the search's other findings
     * stay, each taken one with what became of it.
     */
    fun merge(answer: InferenceDiscovery): InferenceDiscovery {
        if (answer.mode != Mode.Import || items.isEmpty()) return answer
        val taken = answer.items.associateBy { it.id }
        return answer.copy(items = items.map { taken[it.id] ?: it } + answer.items.filter { item -> items.none { it.id == item.id } })
    }

    companion object {
        /** The server's hint that a look changed, `{computerId}`, to its owner. */
        const val EVENT = "computers.inference_discovery.updated"

        private fun path(computerId: String) = "/v0/computers/${AgentClient.escape(computerId)}/inference-discovery"

        fun parse(json: JsonObject, computerId: String): InferenceDiscovery {
            val scopes = json["scopes"].obj
            return InferenceDiscovery(
                computerId = json["computerId"].str ?: computerId,
                status = Status.entries.firstOrNull { it.wire == json["status"].str } ?: Status.None,
                mode = Mode.entries.firstOrNull { it.wire == json["mode"].str },
                items = json["items"].arr.orEmpty().mapNotNull { it.obj?.let(::item) },
                team = scopes?.get("team").bool != false,
                personal = scopes?.get("personal").bool != false,
            )
        }

        private fun item(json: JsonObject): Item? {
            val id = json["id"].str?.takeIf(String::isNotEmpty) ?: return null
            val outcome = json["result"].obj
            val result = when (outcome?.get("kind").str) {
                "checking" -> Result.Checking
                "available", "works" -> Result.Available
                "duplicate" -> Result.Duplicate
                "imported" -> Result.Imported
                "failed" -> Result.Failed(outcome?.get("message").str?.takeIf(String::isNotBlank))
                "unsupported" -> Result.Unsupported
                else -> return null
            }
            val provider = json["provider"].str.orEmpty()
            return Item(id, provider, json["providerName"].str?.takeIf(String::isNotBlank) ?: provider, json["kind"].str.orEmpty(), json["plan"].str?.takeIf(String::isNotBlank), result)
        }

        /** The last look at [computerId]; `status` none when none was asked. Not one of the person's own: [AgentApiException] 404. */
        suspend fun read(client: AgentClient, computerId: String): InferenceDiscovery =
            parse(client.decode<JsonObject>("GET", path(computerId)), computerId)

        /** Looks at [computerId] now: the computer reads its own files, and nothing is kept. */
        suspend fun search(client: AgentClient, computerId: String, onboarding: Boolean = false, automatic: Boolean = false): InferenceDiscovery {
            // Only searches requested by the onboarding chat report their outcomes to its model.
            val route = path(computerId) + when {
                onboarding && automatic -> "?onboarding=true&automatic=true"
                onboarding -> "?onboarding=true"
                else -> ""
            }
            return parse(client.decode<JsonObject>("POST", route, buildJsonObject {}), computerId)
        }

        /** Imports [itemId] for [scope] (`team` or `personal`): the computer hands it to the server, which checks and keeps it. */
        suspend fun import(client: AgentClient, computerId: String, itemId: String, scope: String): InferenceDiscovery =
            parse(
                client.decode<JsonObject>(
                    "POST", path(computerId),
                    buildJsonObject { putJsonArray("import") { addJsonObject { put("itemId", itemId); put("scope", scope) } } },
                ),
                computerId,
            )
    }
}
