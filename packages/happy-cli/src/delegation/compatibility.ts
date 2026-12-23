import {
    DelegationRoleV1Schema, DelegatedTaskSummaryV1Schema,
    type DelegationRole, type DelegatedTaskSummary, type DelegationResponse,
} from '@slopus/happy-wire';

/** Omit unsupported V2 entries; never manufacture a model code or a saved role ID for old clients. */
export function projectDelegationSnapshotV1(roles: DelegationRole[], tasks: DelegatedTaskSummary[]) {
    return {
        roles: roles.filter(role => role.model !== undefined).map(role => DelegationRoleV1Schema.parse(role)),
        tasks: tasks
            .filter(task => task.roleId !== undefined && task.model !== undefined && task.botId === undefined)
            .map(({ botId: _botId, ...task }) => DelegatedTaskSummaryV1Schema.parse(task)),
    };
}

export function projectDelegationResponseV3(response: DelegationResponse): DelegationResponse {
    const { errorCode: _errorCode, decisionGateId: _gateId, nextAction: _nextAction, bots: _bots, ...rest } = response;
    if (!rest.task) return rest;
    const {
        botId: _botId,
        budget: _budget,
        effectiveMaxVersions: _maxVersions,
        verdict: _verdict,
        diffStats: _diffStats,
        decisionGate: _gate,
        gateHistory: _gateHistory,
        ...task
    } = rest.task;
    return {
        ...rest,
        task: {
            ...task,
            history: task.history.map(({ verdict: _vVerdict, diffStats: _vDiffStats, ...version }) => version),
        },
    };
}

export function projectDelegationResponseV2(response: DelegationResponse): DelegationResponse {
    const v3 = projectDelegationResponseV3(response);
    if (!v3.task) return v3;
    const { workspace: _workspace, attachedHistory: _attachedHistory, ...task } = v3.task;
    return {
        ...v3,
        task: {
            ...task,
            history: task.history.map(({ attachedHistory: _versionHistory, ...version }) => version),
        },
    };
}

export function projectDelegationResponseV1(response: DelegationResponse): DelegationResponse {
    const v3 = projectDelegationResponseV3(response);
    if (v3.task && (!v3.task.roleId || !v3.task.model)) return {
        success: false, taskId: v3.taskId,
        error: 'This task requires a client using delegation protocolVersion 2',
    };
    return {
        ...v3,
        ...(v3.roles ? { roles: projectDelegationSnapshotV1(v3.roles, []).roles } : {}),
        ...(v3.role && !v3.role.model ? { role: undefined } : {}),
        ...(v3.task ? {
            task: (() => {
                const { workspace: _workspace, attachedHistory: _attachedHistory, ...task } = v3.task;
                return {
                    ...task,
                    history: task.history.map(({ intent: _intent, attachedHistory: _versionHistory, ...version }) => version),
                };
            })(),
        } : {}),
    };
}
