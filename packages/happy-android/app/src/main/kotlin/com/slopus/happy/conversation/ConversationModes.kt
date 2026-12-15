package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.PluginImage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/** One model a provider offers, as `GET /v0/config` defines it. */
@Immutable
data class ModelChoice(
    val providerId: String,
    val providerName: String,
    val providerType: String?,
    val modelId: String,
    val name: String,
    val efforts: List<String>,
    val defaultEffort: String?,
    val serviceTiers: List<String>,
    /** The speed menu in the daemon's order (`serviceTierOptions`); empty from a daemon that sends none. */
    val serviceTierOptions: List<ServiceTierOption> = emptyList(),
    /** The exact name sent to the endpoint, for a model of a team's own provider (`wire`); null for every other. */
    val wire: String? = null,
) {
    /** [tier] is one of the speeds the menu offers (`null` is Regular when the menu has it). */
    fun offersTier(tier: String?): Boolean = serviceTierOptions.any { it.id == tier }

    /** Its account offers Ultrafast: the full model list marks it with a bolt. */
    val ultrafast: Boolean get() = offersTier(ServiceTierOption.ULTRAFAST)

    /**
     * This model as a Happy Cloud connection serves it ([tiers], the
     * connection's `serviceTiers` for it): Regular, then each tier in the
     * server's order, in the words the server gave them in [labels] or its own.
     */
    fun servedAt(tiers: List<String>, labels: Map<String, String> = emptyMap()): ModelChoice = copy(
        serviceTiers = tiers,
        serviceTierOptions = (listOf<String?>(null) + tiers).distinct().map { id ->
            serviceTierOptions.firstOrNull { it.id == id } ?: ServiceTierOption(id, id?.let(labels::get) ?: ServiceTierOption.label(id))
        },
    )
}

/** One speed (API.md `serviceTierOptions[]`): the id sent as `mode.serviceTier` unchanged (null clears it) and the daemon's own label. */
@Immutable
data class ServiceTierOption(val id: String?, val label: String) {
    companion object {
        const val ULTRAFAST = "ultrafast"

        /** The server's word for a tier it named in no menu (`service_tiers::label`). */
        fun label(id: String?): String = when (id) {
            null -> "Regular"
            "priority" -> "Fast"
            ULTRAFAST -> "Ultrafast"
            else -> id.replaceFirstChar { it.uppercaseChar() }
        }
    }
}

/**
 * One account on the computer (`config.providers`), switched off, hidden or
 * not: its switched-on models in the daemon's order, and those of them kept
 * out of the pickers ([hiddenModels]), which a selection on still works.
 */
@Immutable
data class ModeProvider(
    val id: String,
    val name: String?,
    val type: String,
    val enabled: Boolean,
    val hidden: Boolean,
    val models: List<ModelChoice>,
    val hiddenModels: Set<String> = emptySet(),
    /** The picker's section it is listed under, as the server groups it; none from an older server. */
    val group: ProviderGroup? = null,
) {
    /** Switched off, or on with nothing to offer: its models can't be picked. */
    val isDisabled: Boolean get() = !enabled || models.isEmpty()
}

/**
 * A section of the model picker as the server names it (`group` on `/v0/config`'s
 * providers and on `/v0/cloud/providers`' connections): its [id], the [name]
 * its heading says, its [kind] (`subscription`, `api` or `plugin`), and for a
 * plugin's, the plugin's picture.
 */
@Immutable
data class ProviderGroup(val id: String, val name: String, val kind: String, val image: PluginImage? = null) {
    companion object {
        const val SUBSCRIPTION = "subscription"
        const val API = "api"
        const val PLUGIN = "plugin"

        fun parse(json: JsonElement?): ProviderGroup? {
            val group = json.obj ?: return null
            val id = group["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            return ProviderGroup(id, group["name"].str?.takeIf { it.isNotBlank() } ?: id, group["kind"].str.orEmpty(), ClusterPlugins.image(group["image"]))
        }
    }
}

/**
 * What a message can run with (API.md `GET /v0/config`): [models] is every
 * enabled model of every enabled, shown provider, in the order the daemon
 * lists them; [providers] every account as it is, for the pickers
 * ([ModelMenus]); [defined] every model the computer defines, so a selection
 * on an account since removed still names its model; [defaults] the mode to
 * use when nothing was picked.
 */
@Immutable
data class ModeCatalog(
    val models: List<ModelChoice>,
    val defaults: Mode?,
    /** Each defined model's context window by its id: the model's own, whichever account serves it. */
    val windows: Map<String, ContextWindow> = emptyMap(),
    val providers: List<ModeProvider> = providersOf(models),
    val defined: Map<String, ModelChoice> = emptyMap(),
) {
    fun provider(id: String): ModeProvider? = providers.firstOrNull { it.id == id }

    /** The model as its account lists it, whatever the account's state; else as the computer defines it. */
    fun model(providerId: String, modelId: String): ModelChoice? =
        provider(providerId)?.models?.firstOrNull { it.modelId == modelId }
            ?: models.firstOrNull { it.providerId == providerId && it.modelId == modelId }

    /**
     * `happyAgentSelectionModelUpdate`: [current] on another model, on an
     * account that can serve it. Its effort is [effort] when the model runs
     * it (the current one when the model stays), else the model's own
     * default, never one carried over it may not support; a service tier its
     * speed menu doesn't offer is dropped. Unchanged when the account can't serve it.
     */
    fun pick(current: Mode, providerId: String, modelId: String, effort: String? = current.effort.takeIf { providerId == current.providerId && modelId == current.modelId }): Mode {
        val provider = provider(providerId)?.takeIf { !it.isDisabled }
        val choice = provider?.models?.firstOrNull { it.modelId == modelId } ?: return current
        return current.copy(
            providerId = providerId,
            modelId = modelId,
            effort = effort?.takeIf { it in choice.efforts } ?: choice.defaultEffort ?: choice.efforts.firstOrNull() ?: ModelPreferences.DEFAULT_EFFORT,
            serviceTier = current.serviceTier?.takeIf(choice::offersTier),
        )
    }

    /** The computer can withdraw an effort for one account while a draft is open. */
    fun reconcileEffort(mode: Mode): Mode {
        val choice = model(mode.providerId, mode.modelId) ?: return mode
        if (mode.effort in choice.efforts) return mode
        return mode.copy(effort = choice.defaultEffort ?: choice.efforts.firstOrNull() ?: ModelPreferences.DEFAULT_EFFORT)
    }

    /**
     * `happyAgentSelectionServiceTierReconcile`: [mode] without a speed its
     * account no longer offers (a configuration change took it away), or on
     * an account switched off; the model, effort and access stay.
     */
    fun reconcileTier(mode: Mode): Mode {
        val tier = mode.serviceTier ?: return mode
        val offered = provider(mode.providerId)?.isDisabled != true && model(mode.providerId, mode.modelId)?.offersTier(tier) == true
        return if (offered) mode else mode.copy(serviceTier = null)
    }

    companion object {
        fun parse(config: JsonObject): ModeCatalog {
            val root = config["config"].obj ?: config
            val definitions = root["models"].obj
            // A reference may say its own name, efforts and tiers; the definition says the rest.
            fun choice(providerId: String, providerName: String, type: String?, modelId: String, ref: JsonObject?): ModelChoice {
                val definition = definitions?.get(modelId).obj
                fun field(key: String) = ref?.get(key) ?: definition?.get(key)
                return ModelChoice(
                    providerId = providerId,
                    providerName = providerName,
                    providerType = type,
                    modelId = modelId,
                    name = field("name").str ?: modelId,
                    efforts = field("efforts").strings.orEmpty(),
                    defaultEffort = field("defaultEffort").str,
                    serviceTiers = field("serviceTiers").strings.orEmpty(),
                    // The reference's menu replaces the definition's whole: eligibility is per account.
                    serviceTierOptions = field("serviceTierOptions").arr.orEmpty().mapNotNull { option ->
                        val o = option.obj ?: return@mapNotNull null
                        val id = o["id"]
                        val label = o["label"].str ?: return@mapNotNull null
                        when {
                            id is JsonNull -> ServiceTierOption(null, label)
                            id.str != null -> ServiceTierOption(id.str, label)
                            else -> null
                        }
                    },
                    wire = field("wire").str,
                )
            }
            val providers = root["providers"].obj?.mapNotNull { (providerId, value) ->
                val provider = value.obj ?: return@mapNotNull null
                val type = provider["type"].str
                val name = provider["name"].str?.takeIf { it.isNotBlank() }
                val shownName = name ?: providerName(type ?: providerId)
                val refs = provider["models"].arr.orEmpty().mapNotNull { it.obj }.filter { it["enabled"].bool != false }
                ModeProvider(
                    id = providerId,
                    name = name,
                    type = type ?: providerId,
                    enabled = provider["enabled"].bool != false,
                    hidden = provider["hidden"].bool ?: false,
                    models = refs.mapNotNull { ref -> ref["id"].str?.let { choice(providerId, shownName, type, it, ref) } },
                    hiddenModels = refs.filter { it["hidden"].bool == true }.mapNotNull { it["id"].str }.toSet(),
                    group = ProviderGroup.parse(provider["group"]),
                )
            }.orEmpty()
            val models = providers.filter { it.enabled && !it.hidden }.flatMap { it.models }
            val windows = definitions?.mapNotNull { (id, value) ->
                val definition = value.obj ?: return@mapNotNull null
                val window = ContextWindow(definition["contextWindow"].num?.toLong(), definition["autoCompactWindow"].num?.toLong())
                (id to window).takeIf { window.tokens != null }
            }?.toMap().orEmpty()
            val defined = definitions?.keys?.associateWith { choice("", "", null, it, null) }.orEmpty()
            return ModeCatalog(models, ConversationApi.defaultModeOf(config), windows, providers, defined)
        }

        /** One account per provider [models] name, as a catalog made by hand lists them. */
        fun providersOf(models: List<ModelChoice>): List<ModeProvider> =
            models.groupBy { it.providerId }.map { (id, listed) ->
                ModeProvider(id, listed[0].providerName, listed[0].providerType ?: id, enabled = true, hidden = false, models = listed)
            }

        /**
         * [catalog] on a Happy Cloud server, whose pickers offer connections
         * (onboarding contract §1), not `/v0/config`'s vendors: each of
         * [connections] is an account, under the name the server gives it, whose id goes out as the mode's
         * `providerId` exactly, with the models it lists as the computer
         * defines them. One that can't serve now is listed switched off. Each
         * model's speeds are the connection's own (`serviceTiers`), as
         * eligibility is per account; a server that doesn't send them leaves
         * the model's own menu. The team's own endpoints and the server's
         * plugin providers are not connections: [catalog]'s entries for them
         * follow, under their own ids.
         */
        fun withConnections(catalog: ModeCatalog, connections: List<com.slopus.happy.agent.CloudConnection>): ModeCatalog {
            // The words the configuration gives each tier, wherever it names one.
            val labels = (catalog.defined.values + catalog.providers.flatMap { it.models })
                .flatMap { it.serviceTierOptions }
                .mapNotNull { option -> option.id?.let { it to option.label } }
                .toMap()
            val providers = connections.map { connection ->
                val type = connection.models.firstOrNull()?.substringBefore('/', "")?.takeIf { it.isNotEmpty() } ?: connection.vendors.firstOrNull() ?: connection.id
                ModeProvider(
                    id = connection.id,
                    name = connection.name,
                    type = type,
                    enabled = connection.enabled,
                    hidden = false,
                    group = connection.group,
                    models = connection.models.map { modelId ->
                        val choice = (catalog.defined[modelId] ?: ModelChoice("", "", null, modelId, modelId, emptyList(), null, emptyList()))
                            .copy(providerId = connection.id, providerName = connection.name, providerType = type)
                        connection.serviceTiers?.let { tiers -> choice.servedAt(tiers[modelId].orEmpty(), labels) } ?: choice
                    },
                )
            }
            val ids = providers.map { it.id }.toSet()
            val endpoints = catalog.providers.filter {
                it.id !in ids && (it.group?.kind == ProviderGroup.PLUGIN || (it.type in ENDPOINT_TYPES && !it.id.startsWith("operator:")))
            }
            val all = providers + endpoints
            return catalog.copy(models = all.filter { it.enabled }.flatMap { it.models }, providers = all)
        }

        /** The provider types of an endpoint a team defined itself, which is not a connection. */
        private val ENDPOINT_TYPES = setOf("openai_compatible", "anthropic_compatible")

        /** The service a provider type names ("Claude", "Codex"), titled when unknown. */
        fun providerName(type: String): String = when (type) {
            "bedrock" -> "Bedrock"
            "claude" -> "Claude"
            "codex" -> "Codex"
            "grok" -> "Grok"
            "kimi" -> "Kimi"
            "openai" -> "OpenAI"
            else -> type.split('_', '-').filter { it.isNotEmpty() }.joinToString(" ") { part -> part.replaceFirstChar { it.uppercaseChar() } }
        }
    }
}
