import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchStewardAssignment, delegationRequest, listDelegationRoles, readDelegatedTask, resolveDelegatedTaskGate, saveDelegationRole } from './apiDelegation';
import { MachineMetadataSchema, MetadataSchema } from './storageTypes';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
    account: { key: 'account-a', generation: 'generation-a', serverUrl: 'https://example.test' },
    state: { sessions: {} as Record<string, any>, machines: {} as Record<string, any> },
}));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC: mocks.rpc } }));
vi.mock('./storage', () => ({ storage: { getState: () => mocks.state } }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mocks.account }));
vi.mock('@/text', () => ({ t: (key: string) => key }));

const role = { id: 'writer', name: 'Writer', description: 'Write factual documentation', agent: 'antigravity' as const, model: 'exact-model-code', autoDelegate: true };
const summary = { id: 'task-a', parentSessionId: 'parent-a', title: 'Write the README', roleId: role.id, roleName: role.name, agent: role.agent, model: role.model,
    version: 2, status: 'completed' as const, startedAt: 1000, updatedAt: 3000, finishedAt: 3000, resultAvailable: true };
const task = { ...summary, prompt: 'Make the existing draft shorter', history: [{ version: 1, prompt: 'Write a README', status: 'completed' as const, startedAt: 1000, updatedAt: 2000,
    result: { text: 'Version one', truncated: false } }], result: { text: 'Version two', truncated: false } };

beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.account = { key: 'account-a', generation: 'generation-a', serverUrl: 'https://example.test' };
    mocks.state = { sessions: { 'parent-a': { metadata: { machineId: 'machine-a', capabilities: { delegation: 1 } } } }, machines: { 'machine-a': { active: true, metadata: { delegation: 1 } } } };
});

describe('parent-scoped delegation RPC', () => {
    it('lists the daemon roles once and supplies the real parent machine and session', async () => {
        mocks.rpc.mockResolvedValue({ success: true, roles: [{ ...role, createdAt: 1, updatedAt: 2 }] });
        expect(await listDelegationRoles('parent-a')).toMatchObject([{ id: role.id, model: role.model }]);
        expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', { action: 'roles-list', parentSessionId: 'parent-a' });
    });
    it('requests the V2 response only from an upgraded daemon, independently of worker route capability', async () => {
        mocks.state.machines['machine-a'].metadata.delegationRoles = 1;
        mocks.rpc.mockResolvedValue({ success: true, roles: [{ ...role, createdAt: 1, updatedAt: 2 }] });
        await listDelegationRoles('parent-a');
        expect(mocks.rpc).toHaveBeenLastCalledWith('machine-a', 'delegation', { action: 'roles-list', parentSessionId: 'parent-a', protocolVersion: 2 });
        delete mocks.state.machines['machine-a'].metadata.delegationRoles;
        mocks.state.sessions['parent-a'].metadata.capabilities.delegationRoutes = 1;
        await listDelegationRoles('parent-a');
        expect(mocks.rpc).toHaveBeenLastCalledWith('machine-a', 'delegation', { action: 'roles-list', parentSessionId: 'parent-a' });
    });
    it('does not contact an offline or older daemon', async () => {
        mocks.state.machines['machine-a'].active = false;
        await expect(listDelegationRoles('parent-a')).rejects.toThrow('delegation.offline');
        mocks.state.machines['machine-a'].active = true;
        mocks.state.machines['machine-a'].metadata = {};
        await expect(listDelegationRoles('parent-a')).rejects.toThrow('delegation.unsupported');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it('does not contact an upgraded daemon on behalf of an old parent worker', async () => {
        mocks.state.sessions['parent-a'].metadata.capabilities = {};
        await expect(listDelegationRoles('parent-a')).rejects.toThrow('delegation.protocolHint');
        await expect(saveDelegationRole('parent-a', role)).rejects.toThrow('delegation.protocolHint');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it('reads an already published parent-owned result without a live worker capability', async () => {
        mocks.state.sessions['parent-a'] = { active: false, metadata: {
            machineId: 'machine-a', lifecycleState: 'archived', delegationProtocol: 1, delegatedTasks: [summary], capabilities: {},
        } };
        mocks.rpc.mockResolvedValue({ success: true, task });
        expect(await readDelegatedTask('parent-a', task.id)).toEqual(task);
        expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', { action: 'read', parentSessionId: 'parent-a', taskId: task.id });
    });
    it('reads a published temporary/default task from V2 without inventing a role ID or model', async () => {
        const { roleId: _roleId, model: _model, ...nativeTask } = task;
        const { roleId: _summaryRoleId, model: _summaryModel, ...nativeSummary } = summary;
        mocks.state.sessions['parent-a'] = { active: false, metadata: { machineId: 'machine-a', capabilities: {},
            delegationV2: { version: 2, roles: [], tasks: [nativeSummary] } } };
        mocks.state.machines['machine-a'].metadata.delegationRoles = 1;
        mocks.rpc.mockResolvedValue({ success: true, task: nativeTask });
        expect(await readDelegatedTask('parent-a', nativeTask.id)).toEqual(nativeTask);
        expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', { action: 'read', parentSessionId: 'parent-a', taskId: nativeTask.id, protocolVersion: 2 });
    });
    it('treats V2 as authoritative instead of reading a stale V1 task or another parent', async () => {
        for (const tasks of [[], [{ ...summary, parentSessionId: 'other-parent' }]]) {
            mocks.state.sessions['parent-a'].metadata = { machineId: 'machine-a', capabilities: {}, delegationProtocol: 1,
                delegatedTasks: [summary], delegationV2: { version: 2, roles: [], tasks } };
            await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.protocolHint');
        }
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it.each([
        { label: 'an old worker with no published delegation', metadata: {} },
        { label: 'a protocol flag without a published task', metadata: { delegationProtocol: 1, delegatedTasks: [] } },
        { label: 'a task without the published protocol', metadata: { delegatedTasks: [summary] } },
        { label: 'another task ID', metadata: { delegationProtocol: 1, delegatedTasks: [{ ...summary, id: 'task-b' }] } },
        { label: 'a task owned by another parent', metadata: { delegationProtocol: 1, delegatedTasks: [{ ...summary, parentSessionId: 'parent-b' }] } },
        { label: 'an invalid capability value', metadata: { delegationProtocol: 1, delegatedTasks: [summary], capabilities: { delegation: 2 } } },
    ])('refuses the inspection exception for $label', async ({ metadata }) => {
        mocks.state.sessions['parent-a'].metadata = { machineId: 'machine-a', ...metadata };
        await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.protocolHint');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it.each([
        { action: 'roles-list' as const },
        { action: 'roles-save' as const, role },
        { action: 'roles-delete' as const, roleId: role.id },
        { action: 'cancel' as const, taskId: task.id },
    ])('never extends published-task inspection to $action', async input => {
        mocks.state.sessions['parent-a'].metadata = { machineId: 'machine-a', delegationProtocol: 1, delegatedTasks: [summary], capabilities: {} };
        await expect(delegationRequest('parent-a', input)).rejects.toThrow('delegation.protocolHint');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it('still requires an online capable machine for published-task inspection', async () => {
        mocks.state.sessions['parent-a'].metadata = { machineId: 'machine-a', delegationProtocol: 1, delegatedTasks: [summary] };
        mocks.state.machines['machine-a'].active = false;
        await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.offline');
        mocks.state.machines['machine-a'].active = true;
        mocks.state.machines['machine-a'].metadata = {};
        await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.unsupported');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it('rejects a foreign readback even through the published-task inspection exception', async () => {
        mocks.state.sessions['parent-a'].metadata = { machineId: 'machine-a', delegationProtocol: 1, delegatedTasks: [summary] };
        mocks.rpc.mockResolvedValue({ success: true, task: { ...task, parentSessionId: 'parent-b' } });
        await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.invalidResponse');
        mocks.rpc.mockResolvedValue({ success: true, task: { ...task, id: 'task-b' } });
        await expect(readDelegatedTask('parent-a', task.id)).rejects.toThrow('delegation.invalidResponse');
    });
    it('does not report a role saved without a matching durable role acknowledgement', async () => {
        mocks.rpc.mockResolvedValue({ success: true });
        await expect(saveDelegationRole('parent-a', role)).rejects.toThrow('delegation.invalidResponse');
        mocks.rpc.mockResolvedValue({ success: false, error: 'Target model is unavailable' });
        await expect(saveDelegationRole('parent-a', role)).rejects.toThrow('Target model is unavailable');
    });
    it('keeps versioned results and refuses another parent or task record', async () => {
        mocks.rpc.mockResolvedValue({ success: true, task });
        expect((await readDelegatedTask('parent-a', 'task-a')).history[0].version).toBe(1);
        mocks.rpc.mockResolvedValue({ success: true, task: { ...task, parentSessionId: 'parent-b' } });
        await expect(readDelegatedTask('parent-a', 'task-a')).rejects.toThrow('delegation.invalidResponse');
        mocks.rpc.mockResolvedValue({ success: true, task: { ...task, id: 'task-b' } });
        await expect(readDelegatedTask('parent-a', 'task-a')).rejects.toThrow('delegation.invalidResponse');
    });
    it('rejects a late result after account or parent-machine changes', async () => {
        let resolve!: (value: unknown) => void;
        mocks.rpc.mockImplementation(() => new Promise(done => { resolve = done; }));
        const pending = listDelegationRoles('parent-a');
        mocks.account = { ...mocks.account, generation: 'generation-b' };
        resolve({ success: true, roles: [] });
        await expect(pending).rejects.toThrow('delegation.ownerChanged');
        const moved = listDelegationRoles('parent-a');
        mocks.state.sessions['parent-a'].metadata.machineId = 'machine-b';
        resolve({ success: true, roles: [] });
        await expect(moved).rejects.toThrow('delegation.ownerChanged');
    });
    it('does not treat an accepted cancellation request as completed', async () => {
        mocks.rpc.mockResolvedValue({ success: true, task: { ...task, status: 'running', cancelRequested: true } });
        const result = await delegationRequest('parent-a', { action: 'cancel', taskId: 'task-a' });
        expect(result.task).toMatchObject({ status: 'running', cancelRequested: true });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });
});

describe('delegation metadata retention', () => {
    it('retains negotiated capabilities and typed roles/tasks instead of stripping them', () => {
        const metadata = MetadataSchema.parse({ path: '/project', host: 'test-host', delegationProtocol: 1, capabilities: { delegation: 1 },
            delegationRoles: [{ ...role, createdAt: 1, updatedAt: 2 }], delegatedTasks: [summary] });
        expect(metadata.capabilities?.delegation).toBe(1);
        expect(metadata.delegationRoles?.[0].model).toBe(role.model);
        expect(metadata.delegatedTasks?.[0]).toEqual(summary);
        const machine = MachineMetadataSchema.parse({ host: 'test-host', platform: 'darwin', happyCliVersion: '1.0', happyHomeDir: '/app', homeDir: '/home', delegation: 1, delegationGovernance: 1 });
        expect(machine.delegation).toBe(1);
        expect(machine.delegationGovernance).toBe(1);
    });

    it('negotiates protocolVersion 4 and dispatches resolve-gate only on governance-capable daemons', async () => {
        await expect(resolveDelegatedTaskGate('parent-a', 'task-a', 'gate-1', 'accept')).rejects.toThrow('delegation.protocolHint');
        expect(mocks.rpc).not.toHaveBeenCalled();

        mocks.state.machines['machine-a'].metadata.delegationGovernance = 1;
        mocks.rpc.mockResolvedValue({ success: true, task });
        await resolveDelegatedTaskGate('parent-a', 'task-a', 'gate-1', 'grant-revision', '  Fix only P1-1  ');
        expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', {
            action: 'resolve-gate',
            parentSessionId: 'parent-a',
            protocolVersion: 4,
            taskId: 'task-a',
            gateId: 'gate-1',
            decision: 'grant-revision',
            note: 'Fix only P1-1',
        });
    });

    it('retains delegationGovernanceV1 in session metadata without affecting strict delegationV2', () => {
        const metadata = MetadataSchema.parse({
            path: '/project', host: 'test-host', delegationProtocol: 1,
            capabilities: { delegation: 1, delegationRoutes: 1, delegationGovernance: 1 },
            delegationGovernanceV1: {
                version: 1,
                tasks: [{
                    taskId: 'task-a', parentSessionId: 'parent-a', version: 3, maxVersions: 3,
                    maxRevisions: 2, approvedExtraRevisions: 0, severityGate: 'p0-p1-block',
                    awaitingDecision: true, gateId: 'gate-1', gateReason: 'revision-limit-reached',
                    gateHeadline: 'Revision limit reached', recommendedAction: 'accept',
                    verdictCounts: { p0: 0, p1: 1, p2: 0 }, updatedAt: 4000,
                }],
            },
        });
        expect(metadata.delegationGovernanceV1?.tasks[0].awaitingDecision).toBe(true);
    });
});

it('pins the confirmed model, connection, project and effort in one idempotent child request', async () => {
    const assignment = {
        sessionId: 'parent-a', project: '/repo/one', logId: 'suggestion-a', work: 'review' as const, profileId: null,
        title: 'Review', prompt: '  Read only  ', route: { connection: 'codex' as const, model: 'gpt-6.3-astra', effort: 'max' },
    };
    const metadata = mocks.state.sessions['parent-a'].metadata;
    metadata.path = assignment.project;
    await expect(dispatchStewardAssignment(assignment)).rejects.toThrow('delegation.protocolHint');
    metadata.capabilities.delegationRoutes = 1;
    mocks.state.machines['machine-a'].metadata.delegationGovernance = 1;
    await expect(dispatchStewardAssignment({ ...assignment, project: '/repo/two' })).rejects.toThrow('delegation.protocolHint');
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ success: true, task });
    await dispatchStewardAssignment(assignment);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', {
        action: 'start', requestId: 'suggestion-a', parentSessionId: 'parent-a', protocolVersion: 4,
        steward: { project: '/repo/one', work: 'review', connection: 'codex', profileId: null },
        intent: 'explicit', route: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'max' },
        title: 'Review', prompt: 'Read only', attachParentHistory: true, wait: false,
    });

    mocks.rpc.mockClear();
    await dispatchStewardAssignment({ ...assignment, logId: 'suggestion-blind', attachParentHistory: false });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', expect.objectContaining({
        requestId: 'suggestion-blind',
        steward: expect.objectContaining({ work: 'review' }),
        attachParentHistory: false,
    }));

    mocks.rpc.mockClear();
    await dispatchStewardAssignment({ ...assignment, logId: 'suggestion-backend', work: 'backend', attachParentHistory: false });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('machine-a', 'delegation', expect.objectContaining({
        requestId: 'suggestion-backend',
        steward: expect.objectContaining({ work: 'backend' }),
        attachParentHistory: true,
        workspaceIsolation: 'auto',
    }));
});
