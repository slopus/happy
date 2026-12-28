import { isRetiredAgentFlavor } from '@/sync/retiredSessions';
import { assertAccountRuntime } from '@/auth/accountRuntime';
import { beginAgyConfig as beginSessionConfig, finishAgyConfig as finishSessionConfig } from '@/sync/agyConfigPending';
import * as React from 'react';
import type { Session } from '@/sync/storageTypes';
import { storage, useSetting } from '@/sync/storage';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import { sessionSetPermissionMode } from '@/sync/ops';
import { Modal } from '@/modal';
import { t } from '@/text';
import {
    getAgentPermissionModeForTaskLevel,
    getTaskPermissionLevelForAgentMode,
    resolveTaskPermissionAgent,
    normalizeTaskPermissionMode,
    scheduledAntigravityLimit,
    supportsTaskPermissionLevel,
    type TaskPermissionLevel,
} from '@/utils/taskPermissionModes';
import {
    applyTaskPermissionSelection,
    taskPermissionConfirmationStore,
} from '@/utils/taskPermissionConfirmation';

export type SessionTaskPermissionController = {
    online: boolean;
    supported: boolean;
    supportsAutomatic?: boolean;
    fullAccessOnly?: boolean;
    level: TaskPermissionLevel | null;
    currentMode?: string | null;
    unavailableReason: string | null;
    onLevelChange: (level: TaskPermissionLevel) => Promise<boolean>;
};

export function useSessionTaskPermission(
    session: Session,
    online: boolean,
): SessionTaskPermissionController {
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const flavor = session.metadata?.flavor;
    const agent = resolveTaskPermissionAgent(flavor);
    const defaultsFlavor = agent ?? flavor;
    const effectiveDefaults = React.useMemo(
        () => isRetiredAgentFlavor(flavor) ? { permissionMode: 'default' } : resolveAgentDefaultConfig(agentDefaultOverrides, defaultsFlavor),
        [agentDefaultOverrides, defaultsFlavor, flavor],
    );
    const limit = scheduledAntigravityLimit(session.metadata);
    // The old saved 'default' sentinel and a worker reporting ask-on-tool
    // share a spelling. Never translate a live policy into a full-access badge.
    const metadata = session.metadata;
    const enforcedMode = agent === 'antigravity'
        ? metadata?.delegatedReadOnly === true ? 'read-only'
            : metadata?.acpScheduledPermissionMode ?? limit
                ?? (metadata?.capabilities?.acpPermissionPolicy ? metadata.acpPermissionMode : undefined)
        : undefined;
    const currentAgentMode = enforcedMode ?? normalizeTaskPermissionMode(flavor,
        agent === 'antigravity'
            ? session.metadata?.acpPermissionMode ?? effectiveDefaults.permissionMode
            : session.permissionMode ?? session.metadata?.currentOperatingModeCode ?? effectiveDefaults.permissionMode);
    const supported = agent !== null && (agent !== 'antigravity' || !!limit || session.metadata?.capabilities?.acpPermissionPolicy === true || session.metadata?.acpPermissionMode !== undefined);
    const level = !supported || enforcedMode === 'read-only' ? null
        : enforcedMode === 'default' ? 'confirm'
        : getTaskPermissionLevelForAgentMode(flavor, currentAgentMode);
    const unavailableReason = online
        ? (supported ? null : t(agent === 'antigravity' ? 'agentInput.taskPermission.updateCli' : 'agentInput.taskPermission.unsupported'))
        : t('newSession.machineOffline');

    const onLevelChange = React.useCallback(async (nextLevel: TaskPermissionLevel) => {
        if (limit || !online || !agent || !supported) {
            return false;
        }
        const nextAgentMode = getAgentPermissionModeForTaskLevel(flavor, nextLevel);
        if (!nextAgentMode) {
            return false;
        }

        try { return await applyTaskPermissionSelection({
            sessionId: session.id,
            level: nextLevel,
            store: taskPermissionConfirmationStore,
            confirmFullAccess: () => Modal.confirm(
                t('agentInput.taskPermission.riskTitle'),
                t('agentInput.taskPermission.riskMessage'),
                {
                    cancelText: t('common.cancel'),
                    confirmText: t('agentInput.taskPermission.riskConfirm'),
                    destructive: true,
                },
            ),
            apply: async () => {
                if (agent === 'antigravity' || agent === 'codex') {
                    if (!beginSessionConfig(session.id)) throw new Error('Another session configuration change is pending');
                    try {
                        const workerPid = storage.getState().sessions[session.id]?.metadata?.hostPid;
                        if (!await sessionSetPermissionMode(session.id, nextAgentMode)) throw new Error('Permission change was not acknowledged');
                        assertAccountRuntime();
                        const current = storage.getState().sessions[session.id];
                        if (!current?.metadata || resolveTaskPermissionAgent(current.metadata.flavor) !== agent || current.metadata.hostPid !== workerPid) throw new Error('Session worker changed');
                        if (agent === 'antigravity') {
                            storage.getState().applySessions([{ ...current, metadata: { ...current.metadata, acpPermissionMode: nextAgentMode as 'default' | 'bypassPermissions' } }]);
                        }
                    } finally { finishSessionConfig(session.id); }
                }
                storage.getState().updateSessionPermissionMode(session.id, nextAgentMode);
            },
        }); } catch (error) {
            if (agent !== 'antigravity' && agent !== 'codex') throw error;
            Modal.alert(t('common.error'), error instanceof Error ? error.message : String(error));
            return false;
        }
    }, [agent, flavor, limit, online, session.id, supported]);

    return React.useMemo(() => ({
        online,
        supported,
        supportsAutomatic: supportsTaskPermissionLevel(flavor, 'automatic'),
        fullAccessOnly: agent === 'antigravity',
        currentMode: currentAgentMode,
        level,
        unavailableReason,
        onLevelChange,
    }), [agent, currentAgentMode, level, onLevelChange, online, supported, unavailableReason]);
}
