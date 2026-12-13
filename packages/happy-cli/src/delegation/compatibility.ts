import {
    DelegationRoleV1Schema, DelegatedTaskSummaryV1Schema,
    type DelegationRole, type DelegatedTaskSummary, type DelegationResponse,
} from '@slopus/happy-wire';

/** Omit unsupported V2 entries; never manufacture a model code or a saved role ID for old clients. */
export function projectDelegationSnapshotV1(roles: DelegationRole[], tasks: DelegatedTaskSummary[]) {
    return {
        roles: roles.filter(role => role.model !== undefined).map(role => DelegationRoleV1Schema.parse(role)),
        tasks: tasks.filter(task => task.roleId !== undefined && task.model !== undefined).map(task => DelegatedTaskSummaryV1Schema.parse(task)),
    };
}

export function projectDelegationResponseV2(response: DelegationResponse): DelegationResponse {
    if (!response.task) return response;
    const { workspace: _workspace, attachedHistory: _attachedHistory, ...task } = response.task;
    return {
        ...response,
        task: {
            ...task,
            history: task.history.map(({ attachedHistory: _versionHistory, ...version }) => version),
        },
    };
}

export function projectDelegationResponseV1(response: DelegationResponse): DelegationResponse {
    if (response.task && (!response.task.roleId || !response.task.model)) return {
        success: false, taskId: response.taskId,
        error: 'This task requires a client using delegation protocolVersion 2',
    };
    return {
        ...response,
        ...(response.roles ? { roles: projectDelegationSnapshotV1(response.roles, []).roles } : {}),
        ...(response.role && !response.role.model ? { role: undefined } : {}),
        ...(response.task ? {
            task: (() => {
                const { workspace: _workspace, attachedHistory: _attachedHistory, ...task } = response.task;
                return {
                    ...task,
                    history: task.history.map(({ intent: _intent, attachedHistory: _versionHistory, ...version }) => version),
                };
            })(),
        } : {}),
    };
}
