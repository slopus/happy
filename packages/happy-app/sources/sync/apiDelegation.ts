import { stewardAgent, type StewardRoute, type StewardWork, DelegationRequestSchema, DelegationResponseSchema, type DelegationRequest, type DelegationResponse,
    MachineDelegationRolesRequestSchema, MachineDelegationRolesResponseSchema,
    type MachineDelegationRolesRequest, type DelegationRoleCreateInput, type DelegationRolePatch,
    type DelegationRole, type DelegationRoleInput, type DelegatedTask, type DecisionGateAction } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { t } from '@/text';
import { apiSocket } from './apiSocket';
import { storage } from './storage';

type WithoutParent<T> = T extends { parentSessionId: string } ? Omit<T, 'parentSessionId'> : never;
type Start = Extract<DelegationRequest, { action: 'start' }>;
type AppDelegationRequest = WithoutParent<Exclude<DelegationRequest, Start>>
    | WithoutParent<Start & { steward: NonNullable<Start['steward']> }>;
function owner(): string {
    assertAccountRuntime();
    const account = getRuntimeAccountSelection();
    return JSON.stringify([account?.key, account?.generation, account?.serverUrl]);
}

/** Single parent-scoped RPCs. Natural-language dispatch remains a main-agent tool call. */
export async function delegationRequest(sessionId: string, input: AppDelegationRequest): Promise<DelegationResponse> {
    const account = owner();
    const parent = storage.getState().sessions[sessionId];
    const machineId = parent?.metadata?.machineId;
    if (!machineId) throw new Error(t('delegation.missingMachine'));
    // Existing parent-owned results use the backend's inspection-only read,
    // including after worker exit or a lossy older client's metadata write.
    // Every other action still needs the live worker's declared capability.
    const publishedTasks = parent.metadata?.delegationV2?.tasks ?? parent.metadata?.delegatedTasks;
    const canReadPublishedTask = input.action === 'read'
        && parent.metadata?.capabilities?.delegation === undefined
        && (parent.metadata?.delegationV2?.version === 2 || parent.metadata?.delegationProtocol === 1)
        && publishedTasks?.some(task => task.id === input.taskId && task.parentSessionId === sessionId);
    if (parent.metadata?.capabilities?.delegation !== 1 && !canReadPublishedTask) throw new Error(t('delegation.protocolHint'));
    const machine = storage.getState().machines[machineId];
    if (!machine?.active) throw new Error(t('delegation.offline'));
    if (machine.metadata?.delegation !== 1) throw new Error(t('delegation.unsupported'));
    if (input.action === 'start' && (!input.steward || input.intent !== 'explicit'
        || parent.metadata?.capabilities?.delegationRoutes !== 1 || machine.metadata?.delegationGovernance !== 1
        || parent.metadata.path !== input.steward.project)) throw new Error(t('delegation.protocolHint'));
    const assertCurrent = () => {
        if (owner() !== account || storage.getState().sessions[sessionId]?.metadata?.machineId !== machineId) throw new Error(t('delegation.ownerChanged'));
    };
    // Negotiate protocolVersion from machine capabilities so older daemons never receive newer fields.
    if (input.action === 'resolve-gate' && machine.metadata?.delegationGovernance !== 1) {
        throw new Error(t('delegation.protocolHint'));
    }
    const protocolVersion = machine.metadata?.delegationGovernance === 1
        ? 4 as const
        : machine.metadata?.delegationRoles === 1
            ? 2 as const
            : undefined;
    const request = DelegationRequestSchema.parse({ ...input, parentSessionId: sessionId,
        ...(protocolVersion ? { protocolVersion } : {}),
    });
    assertCurrent();
    const raw = await apiSocket.machineRPC<unknown, DelegationRequest>(machineId, 'delegation', request);
    assertCurrent();
    const parsed = DelegationResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error(t('delegation.invalidResponse'));
    const response = parsed.data;
    if (!response.success) throw new Error(response.error || t('delegation.requestFailed'));
    if (response.task && (response.task.parentSessionId !== sessionId || ('taskId' in input && response.task.id !== input.taskId))) throw new Error(t('delegation.invalidResponse'));
    return response;
}
// One proposal ID is also one idempotency key, including after transport timeouts.
export async function dispatchStewardAssignment(input: {
    sessionId: string; logId: string; project: string; work: StewardWork; route: StewardRoute;
    profileId: string | null; title: string; prompt: string; attachParentHistory?: boolean;
}) {
    const { work, route, project, profileId } = input;
    const attachParentHistory = work === 'review' ? (input.attachParentHistory ?? true) : true;
    const result = await delegationRequest(input.sessionId, {
        action: 'start', requestId: input.logId, intent: 'explicit', wait: false,
        steward: { work, project, connection: route.connection, profileId },
        route: { agent: stewardAgent(route.connection), model: route.model, effort: route.effort },
        title: input.title, prompt: input.prompt.trim(), attachParentHistory,
        ...(['frontend', 'backend', 'debug'].includes(work) ? { workspaceIsolation: 'auto' as const } : {}),
    });
    if (!result.task) throw new Error(t('delegation.invalidResponse'));
    return result.task;
}

export async function listDelegationRoles(sessionId: string): Promise<DelegationRole[]> {
    const response = await delegationRequest(sessionId, { action: 'roles-list' });
    if (!response.roles) throw new Error(t('delegation.invalidResponse'));
    return response.roles;
}
export async function saveDelegationRole(sessionId: string, role: DelegationRoleInput): Promise<DelegationRole> {
    const response = await delegationRequest(sessionId, { action: 'roles-save', role });
    const saved = response.role ?? response.roles?.find(item => item.id === role.id);
    if (!saved || saved.id !== role.id) throw new Error(t('delegation.invalidResponse'));
    return saved;
}
export async function deleteDelegationRole(sessionId: string, roleId: string): Promise<DelegationRole[] | undefined> {
    return (await delegationRequest(sessionId, { action: 'roles-delete', roleId })).roles;
}
export async function readDelegatedTask(sessionId: string, taskId: string): Promise<DelegatedTask> {
    const response = await delegationRequest(sessionId, { action: 'read', taskId });
    if (!response.task) throw new Error(t('delegation.invalidResponse'));
    return response.task;
}
export async function cancelDelegatedTask(sessionId: string, taskId: string): Promise<DelegatedTask | undefined> {
    return (await delegationRequest(sessionId, { action: 'cancel', taskId })).task;
}
export async function resolveDelegatedTaskGate(
    sessionId: string,
    taskId: string,
    gateId: string,
    decision: DecisionGateAction,
    note?: string,
): Promise<DelegatedTask> {
    const trimmed = note?.trim();
    const response = await delegationRequest(sessionId, {
        action: 'resolve-gate',
        taskId,
        gateId,
        decision,
        ...(trimmed ? { note: trimmed } : {}),
    });
    if (!response.task) throw new Error(t('delegation.invalidResponse'));
    return response.task;
}

type MachineRolesInput = Exclude<MachineDelegationRolesRequest, { action: 'create' }>
    | { action: 'create'; role: DelegationRoleCreateInput };

/** Machine-owned configuration only. This API neither needs a parent session nor dispatches work. */
export async function machineDelegationRolesRequest(machineId: string, input: MachineRolesInput) {
    const account = owner();
    const assertCurrent = () => {
        if (owner() !== account) throw new Error(t('delegation.roleSettingsOwnerChanged'));
        const machine = storage.getState().machines[machineId];
        if (!machine?.active) throw new Error(t('delegation.offline'));
        if (machine.metadata?.delegationRoles !== 1) throw new Error(t('delegation.rolesProtocolHint'));
    };
    assertCurrent();
    const request = MachineDelegationRolesRequestSchema.parse(input);
    const raw = await apiSocket.machineRPC<unknown, MachineDelegationRolesRequest>(machineId, 'delegation-roles', request, {
        isCurrent: () => { try { assertCurrent(); return true; } catch { return false; } },
    });
    assertCurrent();
    const parsed = MachineDelegationRolesResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error(t('delegation.roleSettingsInvalidResponse'));
    const response = parsed.data;
    if (!response.success) throw new Error(response.error || t('delegation.requestFailed'));
    const roles = response.roles;
    if (!roles || response.task || response.taskId || new Set(roles.map(role => role.id)).size !== roles.length) {
        throw new Error(t('delegation.roleSettingsInvalidResponse'));
    }
    if (request.action === 'create' || request.action === 'update') {
        const role = response.role;
        const expectedId = request.action === 'create' ? request.role.id : request.roleId;
        const expected = request.action === 'create' ? request.role : request.patch;
        if (!role || (expectedId && role.id !== expectedId)
            || !roles.some(item => JSON.stringify(item) === JSON.stringify(role))
            || Object.entries(expected).some(([key, value]) => key !== 'id'
                && role[key as keyof DelegationRole] !== (value === null ? undefined : value))) {
            throw new Error(t('delegation.roleSettingsInvalidResponse'));
        }
    }
    if (request.action === 'delete' && roles.some(role => role.id === request.roleId)) throw new Error(t('delegation.roleSettingsInvalidResponse'));
    return { ...response, roles };
}

export async function listMachineDelegationRoles(machineId: string): Promise<DelegationRole[]> {
    return (await machineDelegationRolesRequest(machineId, { action: 'list' })).roles;
}
export async function createMachineDelegationRole(machineId: string, role: DelegationRoleCreateInput) {
    const response = await machineDelegationRolesRequest(machineId, { action: 'create', role });
    return { role: response.role!, roles: response.roles };
}
export async function updateMachineDelegationRole(machineId: string, roleId: string, patch: DelegationRolePatch) {
    const response = await machineDelegationRolesRequest(machineId, { action: 'update', roleId, patch });
    return { role: response.role!, roles: response.roles };
}
export async function deleteMachineDelegationRole(machineId: string, roleId: string): Promise<DelegationRole[]> {
    return (await machineDelegationRolesRequest(machineId, { action: 'delete', roleId })).roles;
}
