import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
const mocks = vi.hoisted(() => ({ state: {} as any, account: 'a', listeners: new Set<() => void>(), read: vi.fn(), change: vi.fn(), film: vi.fn(), navigate: vi.fn(), alert: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ getRuntimeAccountSelection: () => ({ generation: mocks.account }), accountRuntimeCurrent: () => true }));
vi.mock('@/modal', () => ({ Modal: { alert: mocks.alert } }));
vi.mock('@/sync/storage', async () => {
    const { useSyncExternalStore } = await import('react');
    const storage = Object.assign((selector: (state: any) => any) => useSyncExternalStore(listener => { mocks.listeners.add(listener); return () => { mocks.listeners.delete(listener); }; }, () => selector(mocks.state)), { getState: () => mocks.state });
    return { storage };
});
vi.mock('@/sync/sessionAssociations.web', () => ({ readSessionGoalAssociation: mocks.read, changeSessionGoalAssociation: mocks.change, changeSessionFilmAssociation: mocks.film }));
vi.mock('@/sync/motionAssociationCatalog.web', () => ({ loadMachineFilmAssociations: vi.fn(), validateMachineFilmAssociation: vi.fn() }));
vi.mock('@/components/motionWorkbench/motionArtifactLinks.web', () => ({ loadMotionLinks: () => [] }));
vi.mock('./AssociationMenuSection.web', () => ({ AssociationMenuSection: () => null }));
vi.mock('./GoalAssociationPicker.web', () => ({ GoalAssociationPicker: () => null }));
vi.mock('./FilmAssociationPicker.web', () => ({ FilmAssociationPicker: () => null }));
import { useSessionAssociationControls } from './SessionAssociationControls.web';
const target = (title: string) => ({ kind: 'project' as const, projectPath: `/goals/${title}`, featurePath: `/goals/${title}`, projectTitle: title, title });
const state = (revision: number, title: string | null) => ({ revision, target: title ? target(title) : null });
describe('association metadata event reconciliation', () => {
    let renderer: any, latest: ReturnType<typeof useSessionAssociationControls>, shown: Array<string | null>;
    function Harness({ sessionId = 's' }: { sessionId?: string } = {}) { latest = useSessionAssociationControls({ machineId: 'm', path: '/workspace', sessionId, onOpenGoal: mocks.navigate }); shown.push(latest.goal?.title ?? null); return latest.menuSection; }
    const updateMetadata = async (revision: number, title: string) => {
        await act(async () => {
            mocks.state = { ...mocks.state, sessions: { s: { metadata: { machineId: 'm', path: '/workspace', goalAssociationRevision: revision, goalBoard: { featurePath: `/goals/${title}` } } } } };
            for (const listener of mocks.listeners) listener();
        });
    };
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; vi.resetAllMocks(); shown = []; mocks.listeners.clear(); mocks.account = 'a';
        mocks.state = { machines: { m: { active: true, metadata: { goalAssociations: 1 } } }, sessions: { s: { metadata: { machineId: 'm', path: '/workspace', goalAssociationRevision: 0 } } } };
    });
    afterEach(() => { if (renderer) act(() => renderer.unmount()); renderer = undefined; });
    it('coalesces newer metadata received during a read into one follow-up and never displays the stale reply', async () => {
        let resolve!: (value: unknown) => void;
        mocks.read.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValueOnce(state(2, 'Latest'));
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await updateMetadata(1, 'Intermediate'); await updateMetadata(2, 'Latest');
        expect(mocks.read).toHaveBeenCalledTimes(1);
        await act(async () => resolve(state(0, 'Stale')));
        expect(mocks.read).toHaveBeenCalledTimes(2);
        expect(shown).not.toContain('Stale');
        expect(latest!.goal?.featurePath).toBe(mocks.state.sessions.s.metadata.goalBoard.featurePath);
        expect(latest!.pending).toBe(false);
    });
    it('reconciles a newer remote binding received while a local mutation is pending', async () => {
        mocks.read.mockResolvedValueOnce(state(0, 'Initial')).mockResolvedValueOnce(state(2, 'Latest'));
        let resolve!: (value: unknown) => void;
        mocks.change.mockReturnValueOnce(new Promise(done => { resolve = done; }));
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await act(async () => latest!.menuSection.props.onRemoveGoal());
        await updateMetadata(2, 'Latest');
        expect(mocks.read).toHaveBeenCalledTimes(1);
        await act(async () => resolve(state(1, null)));
        expect(mocks.read).toHaveBeenCalledTimes(2);
        expect(latest!.goal?.title).toBe('Latest');
        expect(latest!.goal?.featurePath).toBe(mocks.state.sessions.s.metadata.goalBoard.featurePath);
    });
    it('does not turn a persistently stale service reply into a polling loop', async () => {
        let resolve!: (value: unknown) => void;
        mocks.read.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(state(0, 'Stale'));
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await updateMetadata(2, 'Latest'); await act(async () => resolve(state(0, 'Stale')));
        expect(mocks.read).toHaveBeenCalledTimes(2);
        expect(latest!.error).toContain('仍在同步'); expect(shown).not.toContain('Stale');
    });
    it('keeps an unavailable historical target editable and removable while disabling its open action', async () => {
        mocks.read.mockResolvedValue({ ...state(0, 'Historical'), available: false, unavailableReason: '原项目已不存在' });
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        expect(latest!.menuSection.props.goal?.title).toBe('Historical');
        expect(latest!.menuSection.props.onOpenGoal).toBeUndefined(); expect(latest!.menuSection.props.error).toBe('原项目已不存在');
        expect(latest!.menuSection.props.onEditGoal).toBeTypeOf('function'); expect(latest!.menuSection.props.onRemoveGoal).toBeTypeOf('function');
    });
    it('freshly resolves a moved stable task before navigating even when its revision is unchanged', async () => {
        const original = { ...target('Original'), kind: 'task' as const, taskId: 'GFT-abcd1234' };
        const moved = { ...original, projectPath: '/goals/new', featurePath: '/goals/new/features/moved' };
        mocks.read.mockResolvedValueOnce({ revision: 0, target: original }).mockResolvedValueOnce({ revision: 0, target: moved, available: true });
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await act(async () => latest!.menuSection.props.onOpenGoal!());
        expect(mocks.read).toHaveBeenCalledTimes(2);
        expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(moved); expect(mocks.alert).not.toHaveBeenCalled();
        expect(latest!.goal?.featurePath).toBe(moved.featurePath);
    });
    it.each(['account', 'machine', 'session'])('does not navigate a late open result after its %s changes', async kind => {
        let resolve!: (value: unknown) => void;
        mocks.read.mockResolvedValueOnce(state(0, 'Original')).mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(state(0, 'New context'));
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await act(async () => latest!.menuSection.props.onOpenGoal!());
        await act(async () => {
            if (kind === 'account') { mocks.account = 'new-account'; renderer.update(<Harness />); }
            else if (kind === 'session') {
                mocks.state = { ...mocks.state, sessions: { ...mocks.state.sessions, other: { metadata: { machineId: 'm', path: '/workspace', goalAssociationRevision: 0 } } } };
                renderer.update(<Harness sessionId="other" />);
            } else {
                mocks.state = { ...mocks.state, machines: { m: { active: false, metadata: { goalAssociations: 1 } } } };
                for (const listener of mocks.listeners) listener();
            }
        });
        await act(async () => resolve(state(0, 'Old owner reply')));
        expect(mocks.navigate).not.toHaveBeenCalled(); expect(mocks.alert).not.toHaveBeenCalled();
    });
    it.each(['unavailable', 'error'])('shows a visible alert instead of navigating when the fresh read is %s', async outcome => {
        mocks.read.mockResolvedValueOnce(state(0, 'Original'));
        if (outcome === 'unavailable') mocks.read.mockResolvedValueOnce({ ...state(0, 'Original'), available: false, unavailableReason: '原目标已不存在' });
        else mocks.read.mockRejectedValueOnce(new Error('执行机器离线'));
        await act(async () => { renderer = TestRenderer.create(<Harness />); });
        await act(async () => latest!.menuSection.props.onOpenGoal!());
        expect(mocks.navigate).not.toHaveBeenCalled();
        expect(mocks.alert).toHaveBeenCalledExactlyOnceWith('无法打开关联', outcome === 'unavailable' ? '原目标已不存在' : '执行机器离线');
    });
});
