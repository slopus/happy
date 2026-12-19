import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ account: { generation: 'a' }, state: {} as any, rpc: vi.fn(), write: vi.fn(), register: vi.fn(), inspect: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mocks.account }));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC: mocks.rpc } }));
vi.mock('./storage', () => ({ storage: { getState: () => mocks.state } }));
vi.mock('./ops', () => ({ sessionUpdateMetadata: mocks.write }));
vi.mock('./motionWorkbench.web', () => ({ motionWorkbenchRequest: mocks.register }));
vi.mock('./motionAssociationCatalog.web', () => ({ validateMachineFilmAssociation: mocks.inspect }));
vi.mock('@/components/motionWorkbench/motionArtifactLinks.web', () => ({ loadMotionLinks: (metadata: any, path?: string) => (metadata?.motionProjectLinks ?? []).filter((link: any) => !path || path === link.workspaceRoot) }));
import { applyPendingSessionAssociations, changeSessionFilmAssociation, changeSessionGoalAssociation, projectGoalAssociationMetadata, readSessionGoalAssociation } from './sessionAssociations.web';

const target = { kind: 'project' as const, projectPath: '/goals/a', featurePath: '/goals/a', title: 'A', projectTitle: 'A' };
const association = (revision = 1, selected: typeof target | null = target) => ({ sessionId: 's', revision, target: selected, source: selected ? 'manual' as const : 'none' as const,
    suppressAutomatic: !selected, metadataBinding: selected ? { featurePath: selected.featurePath } : null, updatedAt: 1 });
describe('recoverable session associations', () => {
    beforeEach(() => {
        vi.resetAllMocks(); mocks.account = { generation: crypto.randomUUID() };
        mocks.state = { machines: { m: { active: true, metadata: { goalAssociations: 1 } } }, sessions: { s: { metadata: { path: '/workspace', machineId: 'm' }, metadataVersion: 1 } },
            applySessions: vi.fn((sessions: any[]) => { for (const session of sessions) mocks.state.sessions.s = session; }) };
        mocks.write.mockImplementation(async (_id, metadata, version, updater, _retries, assertCurrent) => { assertCurrent(); return { metadata: updater(metadata), version: version + 1 }; });
        mocks.rpc.mockImplementation(async (_machine, method) => ({ success: true, association: association(method === 'goalAssociationRead' ? 0 : 1), ...(method === 'goalAssociationChange' ? { appliedRevision: 1, replayed: false } : {}) }));
    });
    it('repairs metadata from the authoritative journal after an interrupted write', async () => {
        mocks.rpc.mockResolvedValueOnce({ success: true, association: association(3) });
        const result = await readSessionGoalAssociation('s', 'm', '/workspace');
        expect(result.revision).toBe(3);
        expect(mocks.state.sessions.s.metadata).toMatchObject({ goalBoard: { featurePath: '/goals/a' }, goalAssociationRevision: 3, goalAssociationSuppressed: false });
    });
    it('never lets an older projection restore an explicitly removed association', () => {
        const metadata = { path: '/workspace', machineId: 'm', goalAssociationRevision: 4, goalAssociationSuppressed: true } as any;
        expect(projectGoalAssociationMetadata(metadata, association(3))).toBe(metadata);
        expect(projectGoalAssociationMetadata({ ...metadata, goalBoard: { featurePath: '/old' } }, association(5, null))).toMatchObject({ goalBoard: undefined, goalAssociationSuppressed: true, goalAssociationRevision: 5 });
    });
    it('retains the original parent only for an unchanged Goal binding', () => {
        const metadata = { path: '/workspace', machineId: 'm', goalBoard: { featurePath: '/goals/a', parentSessionId: 'parent' } } as any;
        expect(projectGoalAssociationMetadata(metadata, association(1)).goalBoard?.parentSessionId).toBe('parent');
        expect(projectGoalAssociationMetadata({ ...metadata, goalBoard: { featurePath: '/old', parentSessionId: 'parent' } }, association(1)).goalBoard?.parentSessionId).toBeUndefined();
    });
    it('replays the same journal mutation after a failed encrypted write', async () => {
        mocks.write.mockRejectedValueOnce(new Error('metadata offline'));
        await expect(changeSessionGoalAssociation('s', 'm', '/workspace', target)).rejects.toThrow('metadata offline');
        await changeSessionGoalAssociation('s', 'm', '/workspace', target);
        const changes = mocks.rpc.mock.calls.filter(call => call[1] === 'goalAssociationChange');
        expect(changes).toHaveLength(2);
        expect(changes[1][2].requestId).toBe(changes[0][2].requestId);
        expect(changes[1][2].expectedRevision).toBe(changes[0][2].expectedRevision);
        expect(mocks.rpc.mock.calls.filter(call => call[1] === 'goalAssociationRead')).toHaveLength(1);
    });
    it('recovers a revision conflict through a fresh explicit retry', async () => {
        mocks.rpc.mockImplementationOnce(async () => ({ success: true, association: association(0) }))
            .mockImplementationOnce(async () => ({ success: false, code: 'CONFLICT', error: 'changed' }))
            .mockImplementationOnce(async () => ({ success: true, association: association(2) }))
            .mockImplementationOnce(async () => ({ success: true, association: association(3), appliedRevision: 3, replayed: false }));
        await expect(changeSessionGoalAssociation('s', 'm', '/workspace', target)).rejects.toThrow('changed');
        await changeSessionGoalAssociation('s', 'm', '/workspace', target);
        const changes = mocks.rpc.mock.calls.filter(call => call[1] === 'goalAssociationChange');
        expect(changes[1][2].requestId).not.toBe(changes[0][2].requestId);
        expect(changes[1][2].expectedRevision).toBe(2);
    });
    it('drops late replies after an account or workspace change', async () => {
        let resolve!: (value: unknown) => void;
        mocks.rpc.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        const pending = readSessionGoalAssociation('s', 'm', '/workspace');
        const rejected = expect(pending).rejects.toThrow('账号或机器');
        await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
        mocks.account = { generation: 'different-account' }; resolve({ success: true, association: association(2) });
        await rejected;
        expect(mocks.write).not.toHaveBeenCalled();
    });
    it('removes only the chosen film reference without contacting a film engine', async () => {
        mocks.state.sessions.s.metadata.motionProjectLinks = [{ projectId: 'a', projectPath: '/films/a', title: 'A', workspaceRoot: '/workspace', linkedAt: 1 }, { projectId: 'b', projectPath: '/films/b', title: 'B', workspaceRoot: '/workspace', linkedAt: 2 }];
        await changeSessionFilmAssociation('s', 'm', '/workspace', null, 'a');
        expect(mocks.state.sessions.s.metadata.motionProjectLinks).toEqual([{ projectId: 'b', projectPath: '/films/b', title: 'B', workspaceRoot: '/workspace', linkedAt: 2 }]);
        expect(mocks.inspect).not.toHaveBeenCalled(); expect(mocks.register).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled();
    });
    it('keeps runtime auto-detection for an empty home draft and skips already applied films on retry', async () => {
        const film = { projectId: 'a', projectPath: '/films/a', title: 'A' };
        mocks.state.sessions.s.metadata.motionProjectLinks = [{ ...film, workspaceRoot: '/workspace', linkedAt: 1 }];
        await applyPendingSessionAssociations('s', { machineId: 'm', path: '/workspace', associations: { goal: null, films: [film] } });
        expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.register).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
    });
    it('blocks first-send configuration when a saved association has become unavailable', async () => {
        mocks.rpc.mockResolvedValueOnce({ success: true, association: { ...association(2), available: false, unavailableReason: '原关联已不存在' } });
        await expect(applyPendingSessionAssociations('s', { machineId: 'm', path: '/workspace', associations: { goal: target, films: [] } })).rejects.toThrow('原关联已不存在');
        expect(mocks.rpc.mock.calls.every(call => call[1] === 'goalAssociationRead')).toBe(true);
    });
    it('keeps a saved stable task association when the service returns its new canonical location', async () => {
        const original = { ...target, kind: 'task' as const, featurePath: '/goals/a/features/old', taskId: 'GFT-abcd1234' };
        const moved = { ...original, projectPath: '/goals/b', featurePath: '/goals/b/features/moved' };
        mocks.rpc.mockResolvedValueOnce({ success: true, association: { ...association(2), target: moved, metadataBinding: { featurePath: moved.featurePath, taskId: moved.taskId }, available: true } });
        await applyPendingSessionAssociations('s', { machineId: 'm', path: '/workspace', associations: { goal: original, films: [] } });
        expect(mocks.state.sessions.s.metadata.goalBoard.featurePath).toBe(moved.featurePath);
        expect(mocks.rpc.mock.calls.every(call => call[1] === 'goalAssociationRead')).toBe(true);
    });
    it('coalesces concurrent reads for the same session and skips redundant metadata writes when unchanged', async () => {
        let resolve!: (value: unknown) => void;
        mocks.rpc.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        const first = readSessionGoalAssociation('s', 'm', '/workspace');
        const second = readSessionGoalAssociation('s', 'm', '/workspace');
        await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
        resolve({ success: true, association: association(2) });
        const [r1, r2] = await Promise.all([first, second]);
        expect(r1).toEqual(r2);
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
        expect(mocks.write).toHaveBeenCalledTimes(1);

        // Subsequent identical read must not trigger a redundant sessionUpdateMetadata write.
        mocks.rpc.mockResolvedValueOnce({ success: true, association: association(2) });
        await readSessionGoalAssociation('s', 'm', '/workspace');
        expect(mocks.rpc).toHaveBeenCalledTimes(2);
        expect(mocks.write).toHaveBeenCalledTimes(1);
    });
});
