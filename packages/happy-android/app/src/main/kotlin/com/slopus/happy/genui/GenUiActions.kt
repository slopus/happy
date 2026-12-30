package com.slopus.happy.genui

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** One variable a secret action asks for: its name and a hint, never a value. */
@Immutable
data class SecretVariable(val name: String, val description: String?)

/** What the Happy Agent secret form starts with (SPEC.md "Secret actions"). The person may change all of it. */
@Immutable
data class SecretPrefill(val id: String?, val description: String?, val variables: List<SecretVariable>)

/** The four kinds of a Happy Cloud secret, by their wire `type`. */
enum class ClusterSecretKind(val wire: String) { Endpoint("endpoint"), SshKey("ssh_key"), GitCredential("git_credential"), Environment("environment") }

/**
 * One page a `handbook_apply` action publishes: the draft [seq] its card
 * shows, made against the applied [baseRevision] (null for a page never
 * applied), and what it was reviewed with. A [private] page is its owner's
 * alone; a [security] one also needs the handbook's `security` right.
 */
@Immutable
data class HandbookPage(
    val itemId: String,
    val seq: Long,
    val baseRevision: Long?,
    val title: String,
    val description: String,
    val alwaysInContext: Boolean,
    val private: Boolean,
    val security: Boolean,
)

/** What the reader may do in the team's handbook, as `GET /v0/handbook` answers it in `access`. */
@Immutable
data class HandbookRights(val apply: Boolean, val security: Boolean)

/** Who shows a version: a Happy Agent client, or a Happy Cloud one. Each serves its own secret action. */
enum class GenUiHostKind { HappyAgent, Cluster }

/**
 * What the computer says it runs, in its health's `capabilities`
 * (`artifactSecretActions`, `plugins`), and its `links` flag; one it doesn't report is false.
 */
@Immutable
data class GenUiCapabilities(val secretActions: Boolean = false, val plugins: Boolean = false, val links: Boolean = false)

/**
 * The secret and plugin actions' shapes (render catalog `action`), and which
 * actions a host may enable. A prefill is checked strictly: its objects are
 * closed, so one that tries to carry a value is no action at all.
 */
object GenUiActions {
    /** Secret names: 2–32 characters, a lowercase letter then lowercase letters, digits, `_` or `-`. */
    val SECRET_ID = Regex("[a-z][a-z0-9_-]{1,31}")

    /** Environment variable names. */
    val VARIABLE = Regex("[A-Za-z_][A-Za-z0-9_]*")

    const val MAX_DESCRIPTION = 2000
    const val MAX_VARIABLES = 64

    private val CLUSTER_ID = Regex("[a-z][a-z0-9]{23}")
    private val CLUSTER_KEYS = setOf("type", "id", "name", "description", "owner", "uses", "public")
    private val CLUSTER_USES = mapOf(
        ClusterSecretKind.Endpoint to setOf("egress", "mcp"),
        ClusterSecretKind.SshKey to setOf("ssh"),
        ClusterSecretKind.GitCredential to setOf("git"),
        ClusterSecretKind.Environment to setOf("environment", "mcp"),
    )

    /**
     * Whether [host] enables [action] for a version with or without a live
     * [origin] agent, given what the computer reports in [capabilities]
     * (SPEC.md rule 7, conformance `actions.json`). This is the rule alone; a
     * client also needs the means to run it, such as a conversation to send to.
     */
    fun enabled(action: Action, host: GenUiHostKind, origin: Boolean, capabilities: GenUiCapabilities): Boolean = when (action) {
        is Action.Message -> origin
        is Action.Open, is Action.Copy -> true
        is Action.OpenLink -> capabilities.links
        is Action.Plugin -> capabilities.plugins
        // Only navigates; where Billing isn't offered it opens Settings.
        is Action.Billing -> true
        is Action.Secret -> origin && host == GenUiHostKind.HappyAgent && capabilities.secretActions
        is Action.ClusterSecret -> origin && host == GenUiHostKind.Cluster && capabilities.secretActions
        // Sent to the origin agent's card route; whether this reader may apply it is [mayApply]'s.
        is Action.HandbookApply -> origin
        // Forms live in tool calls only (FORMS.md "Not in this version"); their host runs `submit`.
        is Action.Tool, is Action.Submit, is Action.Unsupported -> false
    }

    /** `secret`'s prefill, or null when it breaks the catalog. */
    internal fun secret(o: JsonObject?): Action.Secret? {
        if (o == null || !o.closed("id", "description", "variables")) return null
        val id = o.optionalString("id") ?: return null
        if (id.value != null && !SECRET_ID.matches(id.value)) return null
        val description = o.optionalString("description")?.takeIf { (it.value?.length ?: 0) <= MAX_DESCRIPTION } ?: return null
        val list = o["variables"] as? JsonArray ?: return null
        if (list.size !in 1..MAX_VARIABLES) return null
        val variables = list.map { item ->
            val v = item as? JsonObject ?: return null
            if (!v.closed("name", "description")) return null
            val name = (v["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { VARIABLE.matches(it) } ?: return null
            val hint = v.optionalString("description")?.takeIf { (it.value?.length ?: 0) <= MAX_DESCRIPTION } ?: return null
            SecretVariable(name, hint.value)
        }
        if (variables.distinctBy { it.name.lowercase() }.size != variables.size) return null
        return Action.Secret(SecretPrefill(id.value, description.value, variables))
    }

    /**
     * `cluster_secret`'s prefill, checked as far as its own keys: a closed
     * object of a known kind with a name, so `material` or any other place
     * for a value makes it no action. Its `public` metadata is the
     * cluster's to check when the form is saved (SPEC.md).
     */
    internal fun clusterSecret(o: JsonObject?): Action.ClusterSecret? {
        if (o == null || !o.keys.all { it in CLUSTER_KEYS }) return null
        val kind = ClusterSecretKind.entries.firstOrNull { it.wire == (o["type"] as? JsonPrimitive)?.takeIf { p -> p.isString }?.content } ?: return null
        val name = (o["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        if (name.length !in 1..100 || name != name.trim() || name.any { it.isISOControl() }) return null
        val id = o.optionalString("id") ?: return null
        if (id.value != null && !CLUSTER_ID.matches(id.value)) return null
        if ((o.optionalString("description") ?: return null).value.orEmpty().length > MAX_DESCRIPTION) return null
        val owner = o.optionalString("owner") ?: return null
        if (owner.value != null && owner.value !in setOf("me", "team", "server")) return null
        o["uses"]?.let { uses ->
            val names = (uses as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null } ?: return null
            val allowed = CLUSTER_USES.getValue(kind)
            if (names.isEmpty() || names.size > allowed.size || names.toSet().size != names.size || !allowed.containsAll(names)) return null
        }
        if (o["public"] != null && o["public"] !is JsonObject) return null
        return Action.ClusterSecret(kind, o)
    }

    /** `plugin`'s target, or null without an id. */
    internal fun plugin(o: JsonObject?): Action.Plugin? {
        val id = (o?.get("id") as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() } ?: return null
        return Action.Plugin(id, (o["installationId"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() })
    }

    /** `billing`, which has no fields: one with any is no action. */
    internal fun billing(o: JsonObject): Action.Billing? = Action.Billing.takeIf { o.closed("type") }

    /**
     * `handbook_apply`'s pages (desktop's `handbookPage`), or null when any is
     * off. A card from a server before reviews names its one page in `handbook`.
     */
    internal fun handbookApply(o: JsonObject): Action.HandbookApply? {
        val legacy = o["handbook"] as? JsonObject
        if (o["pages"] == null && legacy != null) return handbookPage(legacy)?.let { Action.HandbookApply(listOf(it)) }
        val list = o["pages"] as? JsonArray ?: return null
        if (list.isEmpty()) return null
        return Action.HandbookApply(list.map { handbookPage(it as? JsonObject) ?: return null })
    }

    private fun handbookPage(o: JsonObject?): HandbookPage? {
        if (o == null) return null
        val itemId = (o["itemId"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() } ?: return null
        val seq = o.whole("seq")?.takeIf { it > 0 } ?: return null
        val base = if (o["baseRevision"] == null) null else o.whole("baseRevision")?.takeIf { it > 0 } ?: return null
        val title = (o["title"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        val description = (o["description"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        val always = o.flag("alwaysInContext") ?: return null
        val private = if (o["private"] == null) false else o.flag("private") ?: return null
        val security = if (o["security"] == null) false else o.flag("security") ?: return null
        return HandbookPage(itemId, seq, base, title, description, always, private, security)
    }

    /**
     * Whether the reader may approve every one of [pages] (desktop's
     * `handbookMayApply`): a private page is its owner's, the one person its
     * card is shown to; a team page needs `apply`, a security page `security`
     * too. Null until [rights] are read.
     */
    fun mayApply(pages: List<HandbookPage>, rights: HandbookRights?): Boolean? {
        if (pages.all { it.private }) return true
        if (rights == null) return null
        return pages.all { it.private || rights.apply && (!it.security || rights.security) }
    }

    /**
     * [document] without its handbook approval, for a reader who may not apply
     * it: the button or press goes, and so does a box left holding nothing, so
     * no empty footer stays behind.
     */
    fun withoutHandbookApproval(document: RenderDocument): RenderDocument {
        val gone = HashSet<String>()
        for ((key, e) in document.elements) {
            if ((e as? Element.Button)?.action is Action.HandbookApply || (e as? Element.Press)?.action is Action.HandbookApply) gone += key
        }
        if (gone.isEmpty()) return document
        // Emptied boxes go too, outward until one keeps a child.
        while (true) {
            val emptied = document.elements.filter { (key, e) ->
                key !in gone && e is Element.Box && e.children.isNotEmpty() && e.children.all { it in gone }
            }.keys
            if (emptied.isEmpty()) break
            gone += emptied
        }
        val kept = document.elements.filterKeys { it !in gone }.mapValues { (_, e) ->
            when (e) {
                is Element.Box -> e.copy(children = e.children.filter { it !in gone })
                is Element.Grid -> e.copy(children = e.children.filter { it !in gone })
                is Element.Scroll -> e.copy(children = e.children.filter { it !in gone })
                is Element.Press -> e.copy(children = e.children.filter { it !in gone })
                is Element.Switch -> e.copy(compact = e.compact.filter { it !in gone }, regular = e.regular.filter { it !in gone })
                else -> e
            }
        }
        return document.copy(root = document.root?.takeIf { it !in gone }, elements = kept)
    }

    private fun JsonObject.whole(key: String): Long? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toLongOrNull()?.takeIf { it in -MAX_SAFE..MAX_SAFE }

    private fun JsonObject.flag(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

    /** JavaScript's `Number.MAX_SAFE_INTEGER`, desktop's bound on a whole number. */
    private const val MAX_SAFE = 9_007_199_254_740_991L

    private fun JsonObject.closed(vararg allowed: String): Boolean = keys.all { it in allowed }

    /** An absent key, or a string; anything else at [key] is null (not a valid object). */
    private class Optional(val value: String?)

    private fun JsonObject.optionalString(key: String): Optional? = when (val v: JsonElement? = this[key]) {
        null -> Optional(null)
        is JsonPrimitive -> if (v.isString) Optional(v.content) else null
        else -> null
    }
}
