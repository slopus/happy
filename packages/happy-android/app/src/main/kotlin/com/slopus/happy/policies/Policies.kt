package com.slopus.happy.policies

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.isNullOrAbsent
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/** Who changed a policy: the member, and the agent when one did it for them. */
@Immutable
data class PolicyAuthor(val userId: String?, val agentId: String?)

/**
 * One of a Happy Cloud server's policies (happy-cluster API.md, "Policies").
 * To this app it is a category, a description and an opaque [document]:
 * only the server knows what the document means, so it is shown as it came
 * and never read, modelled or evaluated here.
 */
@Immutable
data class Policy(
    val id: String,
    /** What it is about, by the server's ID; [PolicyCategories] names it. */
    val category: String,
    val description: String,
    /** Everything that decides, untouched; null from a server that doesn't send it, or for one it can't read. */
    val document: JsonObject?,
    /** The marks a row wears: `mode` and `enabled`, beside the document. */
    val denies: Boolean,
    val enabled: Boolean,
    val updatedBy: PolicyAuthor?,
    val updatedAt: Long?,
    /** Why the server ignores it, in its words; null for one that counts. */
    val ignored: String?,
) {
    companion object {
        fun of(json: JsonObject, ignored: Boolean = false): Policy? = Policy(
            id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null,
            category = json["category"].str ?: json["targets"].obj?.get("kind").str.orEmpty(),
            description = json["description"].str.orEmpty(),
            document = json["document"].obj,
            denies = json["mode"].str == "deny",
            enabled = json["enabled"].bool != false,
            updatedBy = json["updatedBy"].obj?.let { PolicyAuthor(it["userId"].str, it["agentId"].str) },
            updatedAt = json["updatedAt"].long,
            ignored = if (ignored) json["reason"].str.orEmpty() else null,
        )
    }
}

/** One category's policies under its name; no [label] for policies that say no category. */
@Immutable
data class PolicyGroup(val category: String, val label: String?, val policies: List<Policy>)

/** `GET /v0/policies`: the policies that count, in the server's order, and those it ignores. */
@Immutable
data class PolicyList(val policies: List<Policy>, val ignored: List<Policy>) {
    fun find(id: String): Policy? = policies.firstOrNull { it.id == id } ?: ignored.firstOrNull { it.id == id }

    /** By category, in the server's order; then the categories it doesn't name, each under its own ID. */
    fun groups(categories: PolicyCategories?): List<PolicyGroup> {
        val by = policies.groupBy { it.category }
        val known = categories?.labels.orEmpty().keys
        return (known.filter { it in by } + by.keys.filter { it !in known }).map { PolicyGroup(it, categories.label(it), by.getValue(it)) }
    }

    companion object {
        const val PATH = "/v0/policies"

        /** Those that apply to one plugin installation, as a server without `applicable` answers it. */
        fun ofInstallation(id: String) = "$PATH?kind=plugin&id=${AgentClient.escape(id)}"

        fun of(json: JsonObject): PolicyList? = PolicyList(
            policies = json["policies"].arr?.mapNotNull { it.obj?.let(Policy::of) } ?: return null,
            ignored = json["ignored"].arr.orEmpty().mapNotNull { element -> element.obj?.let { Policy.of(it, ignored = true) } },
        )
    }
}

/** `GET /v0/policies/schema`: the categories' names, in the server's order. */
@Immutable
data class PolicyCategories(
    val labels: Map<String, String>,
    /**
     * Whether the server keeps policies as documents, told by the `example`
     * each category then has. The same servers answer what applies to a plugin.
     */
    val documents: Boolean,
) {
    companion object {
        const val PATH = "/v0/policies/schema"

        fun of(json: JsonObject): PolicyCategories? {
            val kinds = json["kinds"].arr?.mapNotNull { it.obj } ?: return null
            return PolicyCategories(
                labels = kinds.mapNotNull { kind ->
                    val id = kind["kind"].str ?: return@mapNotNull null
                    id to (kind["label"].str?.takeIf { it.isNotBlank() } ?: id)
                }.toMap(),
                documents = kinds.any { !it["example"].isNullOrAbsent },
            )
        }
    }
}

/** [category]'s name: the server's, else its own ID; null when there is none. */
fun PolicyCategories?.label(category: String): String? = this?.labels?.get(category) ?: category.takeIf { it.isNotEmpty() }

/** One of an installation's tools, by its own name; [toolClass] is the server's word (`read`, `safe`, `destructive`, `paid`). */
@Immutable
data class PolicyTool(val name: String, val toolClass: String?)

/** A policy that may decide about the subject. */
@Immutable
data class ApplicablePolicy(
    val policy: Policy,
    /** `allow`, `deny` or `on_use` (its code decides when the tool is used); any other is not told apart. */
    val effect: String,
    /** Whether it is about the reader's agents. */
    val appliesToYou: Boolean,
)

/** What the server says happens when one of the reader's agents ([label]) calls the tool. */
@Immutable
data class PolicyOutcome(val id: String, val label: String, val status: String, val message: String?)

/** `GET /v0/policies/applicable`: what applies to one plugin installation, or to one of its tools. All of it is the server's word. */
@Immutable
data class ApplicablePolicies(
    val label: String?,
    val toolClass: String?,
    val tools: List<PolicyTool>,
    val policies: List<ApplicablePolicy>,
    val outcomes: List<PolicyOutcome>,
) {
    companion object {
        const val ON_USE = "on_use"

        fun path(installationId: String, tool: String? = null): String =
            "/v0/policies/applicable?kind=plugin&id=${AgentClient.escape(installationId)}" + tool?.let { "&tool=${AgentClient.escape(it)}" }.orEmpty()

        /** The plugin can't list its tools at the moment, which passes; not that it has no such tool. */
        fun toolsUnavailable(error: Throwable): Boolean = error is AgentApiException && error.status == 502 && error.code == "provider_unavailable"

        fun of(json: JsonObject): ApplicablePolicies? {
            val subject = json["subject"].obj
            return ApplicablePolicies(
                label = subject?.get("label").str?.takeIf { it.isNotBlank() },
                toolClass = subject?.get("toolClass").str,
                tools = json["tools"].arr.orEmpty().mapNotNull { element ->
                    val tool = element.obj ?: return@mapNotNull null
                    PolicyTool(tool["name"].str ?: return@mapNotNull null, tool["class"].str)
                },
                policies = json["policies"].arr?.mapNotNull { element ->
                    val entry = element.obj ?: return@mapNotNull null
                    ApplicablePolicy(
                        policy = entry["policy"].obj?.let(Policy::of) ?: return@mapNotNull null,
                        effect = entry["effect"].str.orEmpty(),
                        appliesToYou = entry["appliesToYou"].bool != false,
                    )
                } ?: return null,
                outcomes = json["outcomes"].arr.orEmpty().mapNotNull { element ->
                    val outcome = element.obj ?: return@mapNotNull null
                    val id = outcome["id"].str ?: return@mapNotNull null
                    PolicyOutcome(id, outcome["label"].str?.takeIf { it.isNotBlank() } ?: id, outcome["status"].str.orEmpty(), outcome["message"].str?.takeIf { it.isNotBlank() })
                },
            )
        }
    }
}

/** What the policy pages read again on. */
object PolicyChanges {
    fun policies(event: AgentEvent): Boolean = event.type == "policies.changed"

    /** What applies to a plugin also turns on the installation, its tools and the reader's teams. */
    fun applicable(event: AgentEvent): Boolean = policies(event) || event.type == "plugins.changed" ||
        event.type.startsWith("team.") || event.type.startsWith("role.") || event.type == "member.updated"
}
