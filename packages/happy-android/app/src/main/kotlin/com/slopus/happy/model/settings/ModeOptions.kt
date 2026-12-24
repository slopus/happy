package com.slopus.happy.model.settings

import androidx.compose.runtime.Immutable
import com.slopus.happy.R
import com.slopus.happy.conversation.HappyAgentPermission
import com.slopus.happy.model.CodeOption
import com.slopus.happy.model.ModelEntry
import com.slopus.happy.model.SessionMetadata
import com.slopus.happy.model.isRigV1
import com.slopus.happy.model.rigCurrentModel
import com.slopus.happy.model.rigModels

/**
 * modelModeOptions.ts `ModeOption`: a permission mode, model or effort level
 * as a picker lists it. [sinceCliVersion] is the happy-cli version that
 * first parses the mode; untagged modes go to every CLI. A [disabled] row
 * is listed but cannot be picked. [semanticKind] is a Happy Agent
 * operating mode's `kind`; the provider fields and [defaultThinkingLevel]
 * are a `ModelMode`'s, set for models a Happy Agent session publishes.
 */
@Immutable
data class ModeOption(
    val key: String,
    val name: String,
    val description: String? = null,
    val sinceCliVersion: String? = null,
    val semanticKind: String? = null,
    val disabled: Boolean = false,
    val providerId: String? = null,
    val providerName: String? = null,
    val providerKind: String? = null,
    val defaultThinkingLevel: String? = null,
)

/** modelModeOptions.ts `ModelModeProviderGroup`: [title] null for models with no provider. */
@Immutable
data class ModelProviderGroup(val key: String, val title: String?, val models: List<ModeOption>)

/**
 * modelModeOptions.ts: the hardcoded permission, model and effort catalogs
 * for harnesses that publish none of their own. Mode names are Happy's own
 * untranslated single words; descriptions are agentInput.* strings, read
 * through [translate].
 */
object ModeOptions {
    private fun claudePermissionModes(translate: (Int) -> String) = listOf(
        ModeOption("auto", translate(R.string.mode_name_auto), translate(R.string.agent_input_permission_mode_auto), AgentDefaults.CLI_VERSION_WITH_AUTO),
        ModeOption("acceptEdits", translate(R.string.mode_name_edits), translate(R.string.agent_input_permission_mode_accept_edits)),
        ModeOption("plan", translate(R.string.mode_name_plan), translate(R.string.agent_input_permission_mode_plan)),
        ModeOption("bypassPermissions", "Yolo", translate(R.string.agent_input_permission_mode_bypass_permissions)),
        ModeOption("default", translate(R.string.mode_name_default), translate(R.string.agent_input_permission_mode_default)),
    )

    private fun codexPermissionModes(translate: (Int) -> String) = listOf(
        ModeOption("auto", translate(R.string.mode_name_auto), translate(R.string.agent_input_codex_permission_mode_auto_description), AgentDefaults.CLI_VERSION_WITH_AUTO),
        ModeOption("safe-yolo", translate(R.string.mode_name_workspace), translate(R.string.agent_input_codex_permission_mode_safe_yolo_description)),
        ModeOption("read-only", translate(R.string.mode_name_read), translate(R.string.agent_input_codex_permission_mode_read_only_description)),
        ModeOption("yolo", "Yolo", translate(R.string.agent_input_codex_permission_mode_yolo_description)),
        ModeOption("default", translate(R.string.mode_name_default), translate(R.string.agent_input_codex_permission_mode_default_description)),
    )

    // Only the keys runGemini honours.
    private fun geminiPermissionModes(translate: (Int) -> String) = listOf(
        ModeOption("yolo", "Yolo", translate(R.string.agent_input_gemini_permission_mode_yolo)),
        ModeOption("default", translate(R.string.mode_name_default), translate(R.string.agent_input_gemini_permission_mode_default)),
    )

    // runOpenClaw never reads permissionMode; both rows say so.
    private fun openClawPermissionModes(translate: (Int) -> String) = listOf(
        ModeOption("bypassPermissions", "Yolo", translate(R.string.agent_input_permission_mode_openclaw_inert)),
        ModeOption("default", translate(R.string.mode_name_default), translate(R.string.agent_input_permission_mode_openclaw_inert)),
    )

    // agy's own sandboxed launch default leads, against the shared ranking.
    private fun agyPermissionModes(translate: (Int) -> String) = listOf(
        ModeOption("default", translate(R.string.mode_name_default), translate(R.string.agent_input_permission_mode_agy_default)),
        ModeOption("bypassPermissions", "Yolo", translate(R.string.agent_input_permission_mode_bypass_permissions)),
    )

    /** getHardcodedPermissionModes: Claude's for an unknown flavor. */
    fun permissionModes(flavor: String?, translate: (Int) -> String): List<ModeOption> = when (flavor) {
        "codex" -> codexPermissionModes(translate)
        "gemini" -> geminiPermissionModes(translate)
        "openclaw" -> openClawPermissionModes(translate)
        "agy" -> agyPermissionModes(translate)
        else -> claudePermissionModes(translate)
    }

    // The current generation by full model ID, one row each: every one is 1M-native.
    private fun claudeModelModes(translate: (Int) -> String) = listOf(
        ModeOption("claude-fable-5-2", "Fable 5.2", translate(R.string.model_desc_1m_context), AgentDefaults.CLI_VERSION_WITH_FABLE_5_2),
        ModeOption("claude-fable-5-1", "Fable 5.1"),
        ModeOption("claude-fable-5", "Fable 5"),
        ModeOption("claude-opus-5-6", "Opus 5.6", sinceCliVersion = AgentDefaults.CLI_VERSION_WITH_CLAUDE_5_6),
        ModeOption("claude-opus-5-5", "Opus 5.5"),
        ModeOption("claude-opus-5", "Opus 5"),
        ModeOption("claude-sonnet-5-6", "Sonnet 5.6", sinceCliVersion = AgentDefaults.CLI_VERSION_WITH_CLAUDE_5_6),
        ModeOption("claude-sonnet-5-5", "Sonnet 5.5"),
        ModeOption("claude-haiku-5-5", "Haiku 5.5"),
    )

    /** Claude models that left the list but can still be saved. */
    private val unlistedClaudeModelNames = mapOf("claude-sonnet-5" to "Sonnet 5")

    private fun codexModelModes(translate: (Int) -> String) = listOf(
        ModeOption("gpt-6.2-astra", "GPT-6.2 Astra", translate(R.string.model_desc_most_capable)),
        ModeOption("gpt-6.2-sol", "GPT-6.2 Sol"),
        ModeOption("gpt-6-astra", "GPT-6 Astra"),
        ModeOption("gpt-6.1-sol", "GPT-6.1 Sol"),
        ModeOption("gpt-6.1-terra", "GPT-6.1 Terra"),
        ModeOption("gpt-6-sol", "GPT-6 Sol"),
        ModeOption("gpt-6-luna", "GPT-6 Luna"),
        ModeOption("gpt-5.6-sol", "GPT-5.6 Sol"),
        ModeOption("gpt-5.6-terra", "GPT-5.6 Terra"),
        ModeOption("gpt-5.6-luna", "GPT-5.6 Luna"),
    )

    private fun geminiModelModes(translate: (Int) -> String) = listOf(
        ModeOption("gemini-3.1-pro-preview", "Gemini 3.1 Pro", translate(R.string.model_desc_latest_most_capable)),
        ModeOption("gemini-3-flash-preview", "Gemini 3 Flash", translate(R.string.model_desc_latest_fast)),
        ModeOption("gemini-3.1-flash-lite-preview", "Gemini 3.1 Flash Lite", translate(R.string.model_desc_latest_fastest)),
        ModeOption("gemini-2.5-pro", "Gemini 2.5 Pro", translate(R.string.model_desc_most_capable)),
        ModeOption("gemini-2.5-flash", "Gemini 2.5 Flash", translate(R.string.model_desc_fast_efficient)),
        ModeOption("gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite", translate(R.string.model_desc_fastest)),
    )

    private fun openClawModelModes(translate: (Int) -> String) = listOf(ModeOption("default", translate(R.string.model_default_model)))

    private val agyModelModes = listOf(
        ModeOption("Gemini 4 Neon", "Gemini 4 Neon"),
        ModeOption("Gemini 4 Carbon", "Gemini 4 Carbon"),
        ModeOption("Gemini 4 Argon", "Gemini 4 Argon"),
        ModeOption("Gemini 4 Hydrogen", "Gemini 4 Hydrogen"),
        ModeOption("Orchestrator (Neon)", "Orchestrator (Neon)"),
        ModeOption("Orchestrator (Carbon)", "Orchestrator (Carbon)"),
        ModeOption("Orchestrator (Argon)", "Orchestrator (Argon)"),
        ModeOption("Gemini 3.8 Flash", "Gemini 3.8 Flash"),
        ModeOption("Claude Opus 5.5", "Claude Opus 5.5"),
        ModeOption("Claude Sonnet 5.5", "Claude Sonnet 5.5"),
        ModeOption("GPT-OSS 120B (Medium)", "GPT-OSS 120B (Medium)"),
    )

    /** getHardcodedModelModes: Claude's for an unknown flavor; [translate] words the app's own descriptions. */
    fun modelModes(flavor: String?, translate: (Int) -> String): List<ModeOption> = when (flavor) {
        "codex" -> codexModelModes(translate)
        "gemini" -> geminiModelModes(translate)
        "openclaw" -> openClawModelModes(translate)
        "agy" -> agyModelModes
        else -> claudeModelModes(translate)
    }

    /**
     * includeConfiguredModel: appends the saved model when the list lacks
     * it, so a pick that left the catalog still shows as itself. Codex, agy
     * and Claude only; a saved Claude `[1m]` key maps onto its row first.
     */
    fun includeConfiguredModel(flavor: String?, models: List<ModeOption>, configuredModelKey: String?, translate: (Int) -> String): List<ModeOption> {
        val isClaude = flavor != "rig" && AgentKey.normalize(flavor) == AgentKey.Claude
        val key = AgentDefaults.retireModelMode(flavor, configuredModelKey)
        if ((flavor != "codex" && flavor != "agy" && !isClaude) || key.isNullOrEmpty() || models.any { it.key == key }) {
            return models
        }
        // Claude takes `--model default` (its account default) and its CLI reports it as such.
        if (key == "default") {
            return if (isClaude) models + ModeOption(key, translate(R.string.model_default), translate(R.string.model_desc_claude_default)) else models
        }
        val name = (if (isClaude) unlistedClaudeModelNames[key] else null) ?: key
        return models + ModeOption(key, name, translate(if (flavor == "codex") R.string.model_desc_custom else R.string.model_desc_saved))
    }

    /** Effort levels the app has words for, by key. */
    val EFFORT_NAMES: Map<String, Int> = mapOf(
        "none" to R.string.effort_none,
        "minimal" to R.string.effort_minimal,
        "low" to R.string.effort_low,
        "medium" to R.string.effort_medium,
        "high" to R.string.effort_high,
        "xhigh" to R.string.effort_xhigh,
        "max" to R.string.effort_max,
        "ultra" to R.string.effort_ultra,
        "persistent" to R.string.effort_persistent,
    )

    /** Where a picker names a level otherwise than a change row does: English keeps xHigh and Max. */
    private val EFFORT_PICKER_NAMES: Map<String, Int> = mapOf(
        "xhigh" to R.string.effort_picker_xhigh,
        "max" to R.string.effort_picker_max,
    )

    /** effortDisplayName: a known level in the person's language; any other key capitalised. */
    fun effortDisplayName(key: String, translate: (Int) -> String): String =
        (EFFORT_PICKER_NAMES[key] ?: EFFORT_NAMES[key])?.let(translate) ?: key.replaceFirstChar { it.uppercaseChar() }

    private fun effortLevels(keys: List<String>, translate: (Int) -> String) = keys.map { ModeOption(it, effortDisplayName(it, translate)) }

    // The Agent SDK's EffortLevel union: one scale for every Claude model.
    private val claudeEfforts = listOf("low", "medium", "high", "xhigh", "max")

    private val agyEffortsByModel = mapOf(
        "Gemini 4 Neon" to listOf("low", "medium", "high", "xhigh"),
        "Gemini 4 Carbon" to listOf("low", "medium", "high"),
        "Gemini 4 Argon" to listOf("low", "medium", "high"),
        "Gemini 4 Hydrogen" to listOf("low", "medium", "high", "xhigh"),
        "Gemini 3.8 Flash" to listOf("low", "medium", "high"),
        "Claude Opus 5.5" to listOf("low", "medium", "high"),
        "Claude Sonnet 5.5" to listOf("low", "medium", "high"),
    )

    // What each model publishes in Codex's registry, in its order.
    private val codexEffortsByModel = mapOf(
        "gpt-6.2-astra" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6.2-sol" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6-astra" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6.1-sol" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6.1-terra" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6-sol" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-6-luna" to listOf("low", "medium", "high", "xhigh", "max"),
        "gpt-5.6-sol" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-5.6-terra" to listOf("low", "medium", "high", "xhigh", "max", "ultra"),
        "gpt-5.6-luna" to listOf("low", "medium", "high", "xhigh", "max"),
    )

    // An unknown Codex model gets the set every gpt-5 accepts.
    private val codexEffortsFallback = listOf("low", "medium", "high", "xhigh")

    /** getEffortLevelsForModel without rig metadata: empty when the model has no effort. */
    fun effortLevelsForModel(flavor: String?, modelKey: String?, translate: (Int) -> String): List<ModeOption> = when (flavor) {
        "claude" -> effortLevels(claudeEfforts, translate)
        "codex" -> effortLevels(codexEffortsByModel[modelKey] ?: codexEffortsFallback, translate)
        "agy" -> effortLevels(agyEffortsByModel[modelKey] ?: emptyList(), translate)
        else -> emptyList()
    }

    /**
     * getEffortLevelsForModel: a Happy Agent session's levels for the
     * model (its own, else the session's), otherwise [effortLevelsForModel].
     */
    fun effortLevelsForModel(flavor: String?, modelKey: String?, metadata: SessionMetadata?, translate: (Int) -> String): List<ModeOption> {
        if (metadata.isRigV1()) return rigReasoningLevels(metadata, modelKey).map { ModeOption(it, effortDisplayName(it, translate)) }
        return effortLevelsForModel(flavor, modelKey, translate)
    }

    // rig.ts getRigReasoningLevels; Sync's copy is in sync/RigCapabilities.kt.
    private fun rigReasoningLevels(metadata: SessionMetadata?, modelKey: String?): List<String> {
        val model = metadata.rigModels().find { it.key == modelKey }
        if (model != null && model.thinkingLevels.isNotEmpty()) return model.thinkingLevels
        metadata?.reasoning?.levels?.takeIf { it.isNotEmpty() }?.let { return it }
        return metadata?.thoughtLevels.orEmpty().map { it.code }
    }

    /** mapMetadataOptions */
    fun metadataOptions(options: List<CodeOption>?): List<ModeOption> =
        options.orEmpty().map { ModeOption(it.code, it.value, it.description) }

    private fun metadataModels(models: List<ModelEntry>?): List<ModeOption> =
        models.orEmpty().map { ModeOption(it.code, it.value, it.description) }

    /** filterPermissionModesForCli: the hardcoded lists only; a published catalog matches its own CLI. */
    fun filterPermissionModesForCli(modes: List<ModeOption>, cliVersion: String?): List<ModeOption> =
        modes.filter { com.slopus.happy.model.modeSupportedByCli(it, cliVersion) }

    /** filterModelModesForCli: the hardcoded lists less models the CLI predates; [keeping], a saved pick, stays. */
    fun filterModelModesForCli(models: List<ModeOption>, cliVersion: String?, keeping: String? = null): List<ModeOption> =
        models.filter { it.key == keeping || com.slopus.happy.model.modeSupportedByCli(it, cliVersion) }

    /** modeHacks.ts `hackMode`: OpenCode's doubled "build, build" and "plan/plan" names. */
    fun hackMode(mode: ModeOption): ModeOption {
        val name = mode.name.trim().lowercase()
        val key = mode.key.trim().lowercase()
        return when {
            name == "build, build" || (key == "build" && name == "build") -> mode.copy(name = "Build")
            name == "plan/plan" || (key == "plan" && name == "plan") -> mode.copy(name = "Plan")
            else -> mode
        }
    }

    fun hackModes(modes: List<ModeOption>): List<ModeOption> = modes.map(::hackMode)

    // permissionModeLabels.ts: pick order by a name's first word, lowest first.
    // Home's sortPermissionModes ranks the machine catalog's RigModeOption the same way.
    private val permissionRanks = mapOf(
        "auto" to 10, "edits" to 15, "plan" to 20, "workspace" to 30,
        "read" to 40, "yolo" to 50, "full" to 50, "default" to 100,
    )
    private const val UNRANKED = 90

    private fun firstWord(name: String): String = name.trim().split(Regex("\\s+")).firstOrNull().orEmpty()

    /** getPermissionModeShortLabel: the one word on the composer chip (Home's, by name). */
    fun permissionModeShortLabel(mode: ModeOption?): String? = com.slopus.happy.model.permissionModeShortLabel(mode?.name)

    /** getPermissionModeRank */
    fun permissionModeRank(mode: ModeOption): Int = permissionRanks[firstWord(mode.name).lowercase()] ?: UNRANKED

    /** sortPermissionModes: by rank; unknown words keep the harness's order (the sort is stable). */
    fun sortPermissionModes(modes: List<ModeOption>): List<ModeOption> = modes.sortedBy(::permissionModeRank)

    /**
     * getAvailablePermissionModes. A Happy Agent session lists its own
     * operating modes, ranked, with the current mode first and disabled when
     * the catalog lacks it. Claude, Codex, OpenClaw and agy get their
     * hardcoded lists, less what the session's CLI cannot parse; anything
     * else its metadata's modes, else Claude's.
     */
    fun availablePermissionModes(
        flavor: String?,
        metadata: SessionMetadata?,
        translate: (Int) -> String,
        selectedKey: String? = null,
    ): List<ModeOption> {
        if (metadata.isRigV1()) {
            // An older computer still lists the retired modes, and a session
            // may still be on one: it is Auto, and they are not offered.
            val modes = sortPermissionModes(
                metadata?.operatingModes.orEmpty().filterNot { HappyAgentPermission.isRetired(it.code) }
                    .map { ModeOption(it.code, it.value, it.description, semanticKind = it.kind) },
            )
            val current = (selectedKey ?: metadata?.currentOperatingModeCode ?: metadata?.permissionMode ?: metadata?.session?.permissionMode)
                ?.let(HappyAgentPermission::normalized)
            if (!current.isNullOrEmpty() && modes.none { it.key == current }) {
                return listOf(ModeOption(current, current, translate(R.string.mode_unavailable_in_catalog), disabled = true)) + modes
            }
            return modes
        }
        if (flavor == "claude" || flavor == "codex" || flavor == "openclaw" || flavor == "agy") {
            return hackModes(filterPermissionModesForCli(permissionModes(flavor, translate), metadata?.version))
        }
        val published = metadataOptions(metadata?.operatingModes)
        if (published.isNotEmpty()) return sortPermissionModes(hackModes(published))
        return hackModes(permissionModes(flavor, translate))
    }

    /** rigModelPickerOrder.ts `sortRigModelsForPicker`: Astra first within its provider, groups in wire order. */
    private fun <T> sortRigModelsForPicker(models: List<T>, id: (T) -> String, providerId: (T) -> String): List<T> {
        val isAstra = { model: T -> id(model) == "openai/gpt-6-astra" || id(model) == "gpt-6-astra" }
        return models.groupBy(providerId).values.flatMap { group -> group.filter(isAstra) + group.filterNot(isAstra) }
    }

    /**
     * getAvailableModels. A Happy Agent session lists its published models
     * (Astra first per provider), then its current model and a locally
     * picked `provider:model` key as disabled rows when the catalog lacks
     * them. Otherwise the session metadata's models (Codex gets a `default`
     * row first), else the hardcoded list less what the session's CLI
     * predates, with [selectedKey] kept.
     */
    fun availableModels(
        flavor: String?,
        metadata: SessionMetadata?,
        translate: (Int) -> String,
        selectedKey: String? = null,
    ): List<ModeOption> {
        if (metadata.isRigV1()) {
            val models = sortRigModelsForPicker(metadata.rigModels(), { it.id }, { it.providerId }).map { model ->
                ModeOption(
                    key = model.key,
                    name = model.name,
                    description = model.providerName,
                    providerId = model.providerId,
                    providerName = model.providerName,
                    providerKind = model.providerKind,
                    defaultThinkingLevel = model.defaultThinkingLevel,
                )
            }.toMutableList()
            val current = metadata.rigCurrentModel()
            if (current != null && current.unavailable && models.none { it.key == current.key }) {
                models += ModeOption(
                    key = current.key,
                    name = current.name,
                    description = translate(R.string.model_desc_unavailable).format(current.providerName),
                    disabled = true,
                    providerId = current.providerId,
                    providerName = current.providerName,
                    providerKind = current.providerKind,
                )
            }
            val local = selectedKey ?: metadata?.modelMode
            if (local != null && ':' in local && models.none { it.key == local }) {
                val providerId = local.substringBefore(':')
                models += ModeOption(
                    key = local,
                    name = local.substringAfter(':'),
                    description = translate(R.string.model_desc_unavailable).format(providerId),
                    disabled = true,
                    providerId = providerId,
                    providerName = providerId,
                    providerKind = "custom",
                )
            }
            return models
        }
        val published = metadataModels(metadata?.models)
        if (published.isNotEmpty()) {
            if (flavor == "codex" && published.none { it.key == "default" }) return listOf(ModeOption("default", translate(R.string.model_default_model))) + published
            return published
        }
        val models = filterModelModesForCli(modelModes(flavor, translate), metadata?.version, AgentDefaults.retireModelMode(flavor, selectedKey))
        return includeConfiguredModel(flavor, models, selectedKey, translate)
    }

    /** resolveCurrentOption: the first of [preferredKeys] the list has. */
    fun resolveCurrentOption(options: List<ModeOption>, preferredKeys: List<String?>): ModeOption? {
        for (key in preferredKeys) {
            if (key.isNullOrEmpty()) continue
            options.find { it.key == key }?.let { return it }
        }
        return null
    }

    /** groupModelModesByProvider: provider groups in first-seen order, rows in wire order. */
    fun groupModelsByProvider(models: List<ModeOption>): List<ModelProviderGroup> {
        val groups = LinkedHashMap<String, Pair<String?, MutableList<ModeOption>>>()
        for (model in models) {
            val providerId = model.providerId?.trim()?.takeIf { it.isNotEmpty() }
            val group = groups.getOrPut(providerId ?: "__models__") {
                (model.providerName?.trim()?.takeIf { it.isNotEmpty() } ?: providerId) to mutableListOf()
            }
            group.second += model
        }
        return groups.map { (key, group) -> ModelProviderGroup(key, group.first, group.second) }
    }
}
