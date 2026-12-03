import { describe, expect, it, vi } from 'vitest';
import { composeAssociationDraftKey, createComposeAssociationDraftStore, normalizeAssociationDirectory, sanitizePendingSessionAssociations } from './composeAssociationDraft';
import type { PendingSessionAssociations } from '@/components/associations/types';

const selection: PendingSessionAssociations = {
    goal: { kind: 'task', projectPath: '/goals/paws', featurePath: '/goals/paws/features/association',
        taskId: 'GFT-abcdefgh', title: '关联交互', projectTitle: 'Paws', featureTitle: '项目关联' },
    films: [{ projectId: 'film-1', projectPath: '/films/demo', title: 'Demo' }],
};
function fixture() {
    let saved: string | undefined;
    let current = true;
    const save = vi.fn((value: string) => { saved = value; });
    const deps = { read: () => saved, save, current: () => current };
    const store = createComposeAssociationDraftStore(deps);
    return { store, save, reload: () => createComposeAssociationDraftStore(deps), invalidate: () => { current = false; } };
}

describe('pending new-session associations', () => {
    it('accepts catalogued legacy task identities without rewriting their archives', () => {
        const f = fixture();
        const legacy = { ...selection, goal: { ...selection.goal!, taskId: '1234567890abcdef12345678' } };
        expect(f.store.set(legacy)).toBe(true);
        expect(f.reload().getSnapshot().associations).toEqual(legacy);
        expect(selection.goal!.taskId).toBe('GFT-abcdefgh');
    });
    it('persists local selections across refresh without any session or service dependency', () => {
        const f = fixture();
        expect(f.store.set(selection)).toBe(true);
        expect(f.save).toHaveBeenCalledOnce();
        expect(f.reload().getSnapshot().associations).toEqual(selection);
        expect(f.reload().getSnapshot().associations).not.toBe(selection);
    });

    it('isolates account, machine and actual worktree while normalizing the same directory', () => {
        const key = (account = 'account-A', machineId = 'mac', path = '/work/repo') => composeAssociationDraftKey({ account, machineId, path });
        expect(new Set([key(), key('account-B'), key('account-A', 'other'), key('account-A', 'mac', '/work/repo--feature')]).size).toBe(4);
        expect(key()).toBe(key('account-A', 'mac', '/work/./repo/'));
        expect(key('account-A', 'mac', '/work/other/../repo')).not.toBe(key());
        expect(key('account-A', 'mac', '~')).toBeNull();
        expect(key('account-A', '', '/repo')).toBeNull();
        expect(normalizeAssociationDirectory('C:\\work\\repo\\')).toBe('C:/work/repo');
        expect(composeAssociationDraftKey({ account: 'A', machineId: 'M', path: 'C:\\repo' })).not.toContain('\\');
    });

    it('retains both choices on failure, then clears only the accepted revision', () => {
        const f = fixture(); f.store.set(selection);
        const submitted = f.store.getSnapshot();
        // No acceptance callback is issued on configure or send rejection.
        expect(f.store.getSnapshot().associations).toEqual(selection);
        expect(f.store.clearAccepted(submitted)).toBe(true);
        expect(f.store.getSnapshot().associations).toEqual({ goal: null, films: [] });
        expect(f.reload().getSnapshot().associations).toEqual({ goal: null, films: [] });
    });

    it('preserves newer choices made during first-message configuration or queueing', () => {
        const f = fixture(); f.store.set(selection);
        const submitted = f.store.getSnapshot();
        const newer = { ...selection, films: [{ projectId: 'film-2', projectPath: '/films/next', title: 'Next' }] };
        f.store.set(newer);
        expect(f.store.clearAccepted(submitted)).toBe(false);
        expect(f.store.getSnapshot().associations).toEqual(newer);
        // An A → B → A edit is still a new intent, despite equal final values.
        f.store.set(selection);
        expect(f.store.clearAccepted(submitted)).toBe(false);
    });

    it('rejects stale account completions and accepted cleanup', () => {
        const f = fixture(); f.store.set(selection);
        const submitted = f.store.getSnapshot(); f.invalidate();
        expect(f.store.set({ goal: null, films: [] })).toBe(false);
        expect(f.store.clearAccepted(submitted)).toBe(false);
        expect(f.store.getSnapshot().associations).toEqual(selection);
        expect(f.save).toHaveBeenCalledOnce();
    });

    it('whitelists durable selection data and rejects malformed targets', () => {
        const sanitized = sanitizePendingSessionAssociations({ ...selection,
            secret: 'do not persist', goal: { ...selection.goal!, rpcPayload: 'do not persist' },
            films: [{ ...selection.films[0], credentials: 'do not persist' }] });
        expect(sanitized).toEqual(selection);
        expect(JSON.stringify(sanitized)).not.toContain('do not persist');
        expect(() => sanitizePendingSessionAssociations({ ...selection, goal: { ...selection.goal, taskId: 'wrong' } })).toThrow();
        expect(() => sanitizePendingSessionAssociations({ ...selection, films: [...selection.films, ...selection.films] })).toThrow();
        const corrupt = createComposeAssociationDraftStore({ read: () => '{"version":1,"associations":{"films":[]}}', save: vi.fn(), current: () => true });
        expect(corrupt.getSnapshot().associations).toEqual({ goal: null, films: [] });
    });
});
