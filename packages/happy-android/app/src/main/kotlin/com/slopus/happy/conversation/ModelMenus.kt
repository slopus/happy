package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.plugins.PluginImage

/**
 * Desktop's `happyAgentComposerModelControlProps` as iOS flattens it for a
 * phone (`ModelMenus`, e2238fdc4 and 083c30df4): one section per group the
 * server puts its providers in ([ProviderGroup]), titled with the group's
 * name, its accounts the providers in it, the models its shown account
 * lists, and what is selected. Subscriptions come first, then API keys, then
 * plugins, each in the catalog's order; a provider the server groups under
 * nothing is a section of its own after them. The model chip lists the
 * sections' models, a heading opens its accounts, and the effort chip lists
 * the selected model's efforts, then its speeds when its menu has two or more.
 */
@Immutable
data class ModelMenus(
    val services: List<Service>,
    val selection: Mode,
    /** The selected model, listed or not. */
    val current: ModelChoice?,
    val notice: Notice?,
    /** The selected model's speed menu on its account (`happyAgentMenusDerive`), none while the account is off. */
    val speeds: List<ServiceTierOption> = emptyList(),
) {
    @Immutable
    data class Account(val id: String, val label: String, val models: List<Choice>)

    /** A model on an account; [disabled] when its account is switched off or offers nothing. */
    @Immutable
    data class Choice(val model: ModelChoice, val disabled: Boolean) {
        val id: String get() = model.modelId
    }

    @Immutable
    data class Service(
        val id: String,
        val label: String,
        val accounts: List<Account>,
        /** The account whose models the service lists: the selected one when it is this service's, else the first that is on. */
        val account: String,
        /** A plugin's picture, drawn before the heading's name. */
        val image: PluginImage? = null,
    ) {
        val shown: Account? get() = accounts.firstOrNull { it.id == account } ?: accounts.firstOrNull()
    }

    /** Why the selected account is named although it is not a choice. */
    sealed interface Notice {
        /** It still works; it is only kept out of the lists. */
        data object Hidden : Notice
        /** It is no longer configured on the computer. */
        data class Removed(val name: String) : Notice
        /** It is switched off, so nothing is sent to it. */
        data class Off(val name: String) : Notice
    }

    /** The selected service, and its account. */
    val selectedService: Service? get() = services.firstOrNull { service -> service.accounts.any { it.id == selection.providerId } }
    val selectedAccount: Account? get() = selectedService?.accounts?.firstOrNull { it.id == selection.providerId }

    /** The effort shown: the selection's when its model runs it, else the model's own default. */
    val effort: String?
        get() {
            val current = current ?: return selection.effort
            return if (selection.effort in current.efforts) selection.effort else current.defaultEffort ?: selection.effort
        }

    /** Speed is a choice: the selected model's menu has two speeds or more. */
    val offersSpeed: Boolean get() = speeds.size >= 2

    /** The speed shown checked: the selection's when the menu offers it, else the menu's Regular (`id: null`). */
    val speed: ServiceTierOption?
        get() = speeds.firstOrNull { it.id == selection.serviceTier } ?: speeds.firstOrNull { it.id == null }

    /** Nothing to list and no model to name: "Models not configured". */
    val isEmpty: Boolean get() = services.isEmpty() && current == null

    /** The selection's model is in one of the lists. */
    val listsSelection: Boolean
        get() = services.any { service -> service.shown?.id == selection.providerId && service.shown?.models?.any { it.id == selection.modelId } == true }

    /** `composerModelAccountModel`: the model an account is switched onto, the same one when it offers it, else its first. */
    fun model(on: Account): Choice? =
        on.models.firstOrNull { it.id == selection.modelId && !it.disabled } ?: on.models.firstOrNull { !it.disabled }

    /** `composerModelListedAccounts`: every account the lists name, and the selected one. */
    val listedAccounts: List<String>
        get() = services.flatMap { s -> s.accounts.map { it.id } }.let { if (selection.providerId in it) it else it + selection.providerId }

    companion object {
        fun of(catalog: ModeCatalog, selection: Mode): ModelMenus {
            val services = ArrayList<Service>()
            val groups = ArrayList<ProviderGroup?>()
            var current: ModelChoice? = null
            for (provider in catalog.providers) {
                val choices = provider.models.map { Choice(it, disabled = provider.isDisabled) }
                if (provider.id == selection.providerId) current = choices.firstOrNull { it.id == selection.modelId }?.model
                // A hidden account or model is not offered, though the selection on it stays, and a hidden
                // model the conversation is already on stays in its own list (`happyAgentMenusDerive`). An
                // account with nothing to list is no row at all.
                if (provider.hidden) continue
                val offered = choices.filter { (provider.id == selection.providerId && it.id == selection.modelId) || it.id !in provider.hiddenModels }
                if (offered.isEmpty()) continue
                val account = Account(provider.id, provider.name ?: provider.id, offered)
                // The server's group is the section; a provider in none is its own, called what the server calls it.
                val group = provider.group
                val index = if (group == null) -1 else groups.indexOfFirst { it?.id == group.id }
                if (index < 0) {
                    groups += group
                    services += Service(group?.id ?: provider.id, group?.name ?: account.label, listOf(account), provider.id, group?.image)
                    continue
                }
                val service = services[index]
                services[index] = service.copy(
                    accounts = service.accounts + account,
                    account = when {
                        provider.id == selection.providerId -> provider.id
                        // A switched-off account is listed, but a section opens on one that works.
                        !provider.isDisabled && catalog.provider(service.account)?.isDisabled == true && service.accounts.none { it.id == selection.providerId } -> provider.id
                        else -> service.account
                    },
                )
            }
            // Subscriptions, then API keys, then plugins, then the rest; the catalog's order within each.
            val sorted = services.indices.sortedBy { rank(groups[it]) }.map { services[it] }
            services.clear()
            services += sorted
            // An account removed from the configuration still names its model.
            val selected = catalog.provider(selection.providerId)
            if (current == null) {
                current = catalog.defined[selection.modelId]?.copy(providerId = selection.providerId, efforts = emptyList())
            } else if (selected?.isDisabled != false) {
                current = current.copy(efforts = emptyList())
            }
            // `currentAccount`: gone, switched off, hidden, or an ordinary choice. On but offering nothing says nothing.
            val name = selected?.name ?: selection.providerId
            val notice = when {
                selected == null -> Notice.Removed(name)
                !selected.enabled -> Notice.Off(name)
                selected.hidden -> Notice.Hidden
                else -> null
            }
            val speeds = if (selected?.isDisabled == false) current?.serviceTierOptions.orEmpty() else emptyList()
            return ModelMenus(services, selection, current, notice, speeds)
        }

        private fun rank(group: ProviderGroup?): Int = when (group?.kind) {
            ProviderGroup.SUBSCRIPTION -> 0
            ProviderGroup.API -> 1
            ProviderGroup.PLUGIN -> 2
            else -> 3
        }
    }
}
