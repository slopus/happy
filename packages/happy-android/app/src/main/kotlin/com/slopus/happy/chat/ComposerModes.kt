package com.slopus.happy.chat

import androidx.compose.runtime.Immutable
import com.slopus.happy.conversation.HappyAgentPermission
import com.slopus.happy.model.MachineMetadata
import com.slopus.happy.model.SessionMetadata
import com.slopus.happy.model.SessionState
import com.slopus.happy.model.isRig
import com.slopus.happy.model.isRigV1
import com.slopus.happy.model.qualifyRigModelKey
import com.slopus.happy.model.rigComposerMode
import com.slopus.happy.model.rigModels
import com.slopus.happy.model.rigSelectedModel
import com.slopus.happy.model.settings.AgentDefaultOverrides
import com.slopus.happy.model.settings.AgentDefaults
import com.slopus.happy.model.settings.ModeOption
import com.slopus.happy.model.settings.ModeOptions
import com.slopus.happy.sync.AgentModeField
import com.slopus.happy.sync.ComposerMirror
import com.slopus.happy.sync.DEFAULT_AGENT_ACCOUNT

/**
 * useComposerModes.ts `ComposerModes`: what the composer's permission, model
 * and effort chips list and show. The `can*` flags are rig.ts's
 * `isRig*SelectionEnabled`: a Happy Agent session may lock a picker.
 */
@Immutable
data class ComposerModes(
    val availableModes: List<ModeOption> = emptyList(),
    val permissionMode: ModeOption? = null,
    val availableModels: List<ModeOption> = emptyList(),
    val modelMode: ModeOption? = null,
    val availableEffortLevels: List<ModeOption> = emptyList(),
    val effortLevel: ModeOption? = null,
    val canChangePermission: Boolean = false,
    val canChangeModel: Boolean = false,
    val canChangeEffort: Boolean = false,
    /**
     * The harness logins to pick from (`happy account`): the new session's,
     * or a session's between turns ([withSessionAccounts]); empty while it
     * works, or for one a terminal started.
     */
    val availableAccounts: List<ModeOption> = emptyList(),
    /** The login shown beside the model; null for the computer's own with nothing to pick. */
    val account: ModeOption? = null,
) {
    /** Only a choice of several opens a picker. */
    val canChangeAccount: Boolean get() = availableAccounts.size > 1

    companion object {
        val None = ComposerModes()
    }
}

/** rig.ts `isRigModelSelectionEnabled` */
fun SessionMetadata?.rigModelSelectionEnabled(): Boolean =
    !isRigV1() || (this?.session?.modelLocked != true && this?.capabilities?.modelSelection != false)

/** rig.ts `isRigReasoningSelectionEnabled` */
fun SessionMetadata?.rigReasoningSelectionEnabled(): Boolean = !isRigV1() || this?.capabilities?.reasoningSelection != false

/** rig.ts `isRigPermissionSelectionEnabled` */
fun SessionMetadata?.rigPermissionSelectionEnabled(): Boolean = !isRigV1() || this?.capabilities?.permissionModeSelection != false

/**
 * A session's login chip: shown whenever its computer lists more than one
 * login for the session's harness, and open between turns (waiting, or
 * disconnected) of a session the daemon runs. A terminal's session belongs
 * to its terminal; a Happy Agent session has no harness login.
 */
fun ComposerModes.withSessionAccounts(metadata: SessionMetadata?, machine: MachineMetadata?, state: SessionState?): ComposerModes {
    if (metadata == null || metadata.isRig()) return this
    val listed = machine?.agentAccounts?.get(metadata.flavor ?: "claude").orEmpty()
    if (listed.size < 2) return this
    val options = listed.map { ModeOption(it.id, it.label) }
    val currentId = metadata.agentAccountId ?: DEFAULT_AGENT_ACCOUNT
    val current = options.find { it.key == currentId } ?: ModeOption(currentId, metadata.agentAccountLabel ?: currentId)
    val between = state == SessionState.Waiting || state == SessionState.Disconnected
    val switchable = between && metadata.startedBy != "terminal"
    return copy(account = current, availableAccounts = if (switchable) options else emptyList())
}

object ComposerModeResolver {
    /**
     * useComposerModes: each chip's value is the session's own pick
     * ([mirror]) when the list has it, then, for a Happy Agent session,
     * what the agent reports; for any other, the user's agent default and
     * then what the agent reports, except that Claude's code default comes
     * after what its CLI reports ([AgentDefaults.unpickedClaudeModel], the
     * model its messages send). A pick on a retired Claude row shows the row
     * that runs the same model.
     */
    fun resolve(
        metadata: SessionMetadata?,
        mirror: ComposerMirror,
        overrides: AgentDefaultOverrides?,
        translate: (Int) -> String,
    ): ComposerModes {
        val flavor = metadata?.flavor
        val rig = metadata.isRig()
        val defaults = AgentDefaults.resolve(overrides, flavor, metadata?.version)
        val sessionModel = if (rig) mirror.modelMode else AgentDefaults.retireModelMode(flavor, mirror.modelMode)
        // A Claude session with no pick shows the model its messages send.
        val unpickedModel = if (!rig && AgentDefaults.isClaude(flavor)) {
            AgentDefaults.retireModelMode(flavor, AgentDefaults.unpickedClaudeModel(overrides, flavor, metadata?.version, metadata?.currentModelCode))
        } else {
            defaults.modelMode
        }
        val models = ModeOptions.availableModels(flavor, metadata, translate, sessionModel ?: if (rig) null else unpickedModel)
        // A Happy Agent session's retired permission mode is Auto.
        val pickedPermission = if (rig) mirror.permissionMode?.let(HappyAgentPermission::normalized) else mirror.permissionMode
        val modes = ModeOptions.availablePermissionModes(flavor, metadata, translate, pickedPermission)
        val permission = ModeOptions.resolveCurrentOption(
            modes,
            if (rig) {
                listOf(pickedPermission, metadata?.currentOperatingModeCode, metadata?.permissionMode, metadata?.session?.permissionMode)
                    .map { it?.let(HappyAgentPermission::normalized) }
            } else {
                listOf(mirror.permissionMode, defaults.permissionMode, metadata?.currentOperatingModeCode)
            },
        )
        val rigModelKey = metadata.rigSelectedModel()?.let { (provider, id) -> qualifyRigModelKey(provider, id) }
        val model = ModeOptions.resolveCurrentOption(
            models,
            listOf(sessionModel, if (rig) rigModelKey else unpickedModel, if (rig) null else metadata?.currentModelCode),
        )
        val modelKey = model?.key ?: "default"
        val efforts = ModeOptions.effortLevelsForModel(flavor, modelKey, metadata)
        val effort = ModeOptions.resolveCurrentOption(
            efforts,
            listOf(mirror.effortLevel, if (rig) rigReasoningSelection(metadata, modelKey, efforts) else defaults.effortLevel),
        )
        return ComposerModes(
            availableModes = modes,
            permissionMode = permission,
            availableModels = models,
            modelMode = model,
            availableEffortLevels = efforts,
            effortLevel = effort,
            canChangePermission = metadata.rigPermissionSelectionEnabled(),
            canChangeModel = metadata.rigModelSelectionEnabled(),
            canChangeEffort = metadata.rigReasoningSelectionEnabled(),
            // A running session's login is shown, never changed: its transcript lives with it.
            account = metadata?.agentAccountId?.let { ModeOption(it, metadata.agentAccountLabel ?: it) },
        )
    }

    // rig.ts getRigReasoningSelection, against the levels already resolved for the model.
    private fun rigReasoningSelection(metadata: SessionMetadata?, modelKey: String, levels: List<ModeOption>): String? {
        val keys = levels.map { it.key }
        val explicit = metadata.rigComposerMode()?.effort ?: metadata?.reasoning?.current ?: metadata?.currentThoughtLevelCode
        if (explicit != null && explicit in keys) return explicit
        val modelDefault = metadata.rigModels().find { it.key == modelKey }?.defaultThinkingLevel
        return modelDefault?.takeIf { it in keys }
    }

    /**
     * SessionView.tsx's `update*` handlers: only the field picked, except
     * that a model whose levels lack the session's effort pick also resets
     * effort to the model's default (null clears the pick).
     */
    fun patch(field: AgentModeField, option: ModeOption, metadata: SessionMetadata?, mirror: ComposerMirror): Map<AgentModeField, String?> {
        if (field != AgentModeField.MODEL_MODE) return mapOf(field to option.key)
        val effort = mirror.effortLevel ?: return mapOf(field to option.key)
        val levels = ModeOptions.effortLevelsForModel(metadata?.flavor, option.key, metadata)
        if (levels.any { it.key == effort }) return mapOf(field to option.key)
        return mapOf(field to option.key, AgentModeField.EFFORT_LEVEL to option.defaultThinkingLevel)
    }
}
