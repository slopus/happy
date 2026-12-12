package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable

/**
 * One thing a `configuration` record says changed, as its line reads it:
 * [before] and [after] are names, except for [Field.Permissions] (the
 * modes, `auto` or `full_access`) and [Field.Speed] (the tier's label, a
 * raw tier, or null for the default), which the line words itself. An
 * [Field.Account] without both labels is "Account changed".
 */
@Immutable
data class ConfigurationChange(val field: Field, val before: String?, val after: String?) {
    enum class Field(val key: String) { Model("model"), Account("account"), Provider("provider"), Effort("effort"), Permissions("permissions"), Speed("speed") }
}

/**
 * Desktop's `happyAgentConfigurationChanges`: a record's changes, one per
 * field, in its order. Only the record decides what changed; [catalog]
 * only names it, and a model or account it doesn't list keeps its ID.
 */
object ConfigurationChanges {
    private val EFFORTS = mapOf(
        "none" to "None",
        "minimal" to "Minimal",
        "low" to "Low",
        "medium" to "Medium",
        "high" to "High",
        "xhigh" to "Extra high",
        "max" to "Maximum",
        "ultra" to "Ultra",
        "persistent" to "Persistent",
    )

    fun of(block: Block.Configuration, catalog: ModeCatalog?): List<ConfigurationChange> {
        val before = block.before ?: return emptyList()
        val after = block.after
        val changes = ArrayList<ConfigurationChange>()
        fun model(id: String): ModelChoice? =
            catalog?.let { c -> c.providers.firstNotNullOfOrNull { p -> p.models.firstOrNull { it.modelId == id } } ?: c.defined[id] }
        fun modelName(id: String) = model(id)?.name ?: id
        fun providerName(id: String) = catalog?.provider(id)?.name ?: id
        fun speedName(modelId: String, tier: String?) = model(modelId)?.serviceTierOptions?.firstOrNull { it.id == tier }?.label ?: tier
        val modelChanged = before.modelId != after.modelId
        if (modelChanged) changes += ConfigurationChange(ConfigurationChange.Field.Model, modelName(before.modelId), modelName(after.modelId))
        val sameFamily = before.providerType != null && before.providerType == after.providerType
        val familyChanged = before.providerType != null && after.providerType != null && before.providerType != after.providerType
        val was = before.account
        val now = after.account
        if (sameFamily && was != null && now != null && was.id != now.id) {
            val named = was.label != null && now.label != null
            changes += ConfigurationChange(ConfigurationChange.Field.Account, was.label.takeIf { named }, now.label.takeIf { named })
        } else if (before.providerId != after.providerId && !(modelChanged && familyChanged)) {
            // A known switch between families already says it in the model's line.
            changes += ConfigurationChange(ConfigurationChange.Field.Provider, providerName(before.providerId), providerName(after.providerId))
        }
        if (before.effort != after.effort) {
            changes += ConfigurationChange(ConfigurationChange.Field.Effort, EFFORTS[before.effort] ?: before.effort, EFFORTS[after.effort] ?: after.effort)
        }
        // Retired modes read as Auto, so a change to or from one may say nothing.
        val access = HappyAgentPermission.read(before.permissionMode) to HappyAgentPermission.read(after.permissionMode)
        if (access.first != access.second) changes += ConfigurationChange(ConfigurationChange.Field.Permissions, access.first, access.second)
        if (before.serviceTier != after.serviceTier) {
            changes += ConfigurationChange(ConfigurationChange.Field.Speed, speedName(before.modelId, before.serviceTier), speedName(after.modelId, after.serviceTier))
        }
        return changes
    }
}
