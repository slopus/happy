import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
const persistedValues = vi.hoisted(() => new Map<string, unknown>());
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    getString(key: string) { return persistedValues.get(key); }
    getNumber(key: string) { return persistedValues.get(key); }
    getBoolean(key: string) { return persistedValues.get(key); }
    set(key: string, value: unknown) { persistedValues.set(key, value); }
    delete(key: string) { persistedValues.delete(key); }
} }));

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
}));

vi.mock('expo-modules-core', () => ({
    Platform: { OS: 'web' },
    requireNativeModule: () => ({}),
    requireOptionalNativeModule: () => ({}),
}));

vi.mock('expo-constants', () => ({
    default: { expoConfig: { extra: {} } },
}));

vi.mock('expo', () => ({}));

vi.mock('expo-secure-store', () => ({
    getItemAsync: vi.fn(),
    setItemAsync: vi.fn(),
    deleteItemAsync: vi.fn(),
}));

vi.mock('./sync', () => ({
    sync: {},
}));

vi.mock('@/modal', () => ({
    Modal: {},
}));

vi.mock('@/realtime/RealtimeSession', () => ({
    getCurrentRealtimeSessionId: () => null,
    getVoiceSession: () => null,
}));

vi.mock('@/components/tools/knownTools', () => ({
    isMutableTool: () => false,
}));

import { storage } from './storage';
import { ActivityUpdateAccumulator } from './reducer/activityUpdateAccumulator';
import { AgentStateSchema, MetadataSchema } from './storageTypes';
import { markSessionRestored } from '@/utils/sessionLifecycle';
import { normalizeRawMessage } from './typesRaw';
import * as persistence from './persistence';

describe('storage session lifecycle', () => {
    it('isolates Personal from active, archived and legacy lists without losing its messages or draft', () => {
        const row = (id: string, flavor: string, archived = false) => ({ id, seq: 1, createdAt: 1, updatedAt: 2,
            active: !archived, activeAt: 2, metadata: { path: '/personal', host: 'test', flavor, ...(archived ? { lifecycleState: 'archived' } : {}) }, metadataVersion: 1,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 });
        storage.getState().applySessions([row('ordinary', 'codex'), row('personal-live', 'personal'), row('personal-old', 'personal', true)]);
        storage.getState().updateSessionDraft('personal-live', 'keep my draft');
        const ids = () => storage.getState().sessionListViewData!.flatMap(item => item.type === 'active-sessions' ? item.sessions.map(row => row.id) : item.type === 'session' ? [item.session.id] : []);
        expect(ids()).toEqual(['ordinary']);
        expect(storage.getState().sessionsData!.filter(item => typeof item !== 'string').map(item => item.id)).toEqual(['ordinary']);
        expect(storage.getState().sessions['personal-live'].draft).toBe('keep my draft');
        const message = normalizeRawMessage('personal-text', null, 30, { role: 'user', content: { type: 'text', text: 'hello' } });
        if (!message) throw new Error('missing fixture');
        storage.getState().applyMessages('personal-live', [message]);
        storage.getState().applySessions([{ ...row('personal-live', 'personal'), seq: 2, updatedAt: 100 }]);
        expect(storage.getState().sessionMessages['personal-live'].messages).toHaveLength(1);
        expect(ids()).toEqual(['ordinary']);
        expect(storage.getState().sessions['personal-live'].draft).toBe('keep my draft');
    });

    it('keeps the parent running when live child completion is projected', () => {
        storage.getState().applySessions([{ id: 'parent', seq: 1, createdAt: 1, updatedAt: 1,
            active: true, activeAt: Date.now(), metadata: null, metadataVersion: 0,
            agentState: null, agentStateVersion: 0, thinking: true, thinkingAt: 15 }]);
        const child = normalizeRawMessage('child-end', null, 25, { role: 'agent', content: { type: 'session', data: {
            id: 'child-end', time: 25, role: 'agent', turn: 'child-turn', subagent: 'child',
            ev: { t: 'turn-end', status: 'completed' },
        } } });
        storage.getState().applyMessages('parent', child ? [child] : []);
        expect(storage.getState().sessions.parent.thinking).toBe(true);
    });

    beforeEach(() => {
        storage.setState({
            sessions: {},
            pendingMessageSessionIds: new Set(),
            sessionsData: null,
            sessionListViewData: null,
            sessionMessages: {},
        });
    });

    it('commits a background reconnect once with the same data and order as sequential delivery', () => {
        const sessions = Array.from({ length: 128 }, (_, i) => ({
            id: 'worker-' + i, seq: 1, createdAt: i + 1, updatedAt: i + 1,
            active: false, activeAt: 10, metadata: { host: 'dev', path: '/repo/' + (i % 5) }, metadataVersion: 1,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0,
        }));
        const replay = (batch: boolean) => {
            storage.setState({ sessions: {}, sessionListViewData: null, sessionsData: null, unreadSessionIds: new Set() });
            storage.getState().applySessions(sessions);
            storage.getState().markSessionUnread('worker-1');
            let commits = 0;
            const unsubscribe = storage.subscribe(() => { commits++; });
            const activity = new ActivityUpdateAccumulator(updates => {
                const state = storage.getState();
                state.applySessions([...updates].map(([id, update]) => ({
                    ...state.sessions[id], active: update.active, activeAt: update.activeAt,
                    thinking: !!update.thinking, thinkingAt: update.activeAt,
                })));
            });
            try {
                sessions.forEach(({ id }, i) => activity.addUpdate({
                    type: 'activity', id, active: true, activeAt: 1000 + i, thinking: i % 7 === 2,
                }, batch));
                activity.flush();
                const { sessions: raw, sessionsData, sessionListViewData, unreadSessionIds } = storage.getState();
                expect(commits).toBe(batch ? 1 : sessions.length);
                return { raw, sessionsData, sessionListViewData, unreadSessionIds };
            } finally {
                activity.reset();
                unsubscribe();
            }
        };
        expect(replay(true)).toStrictEqual(replay(false));
    });

    it('reuses unaffected rows across reordering and preserves unread state through machine updates', () => {
        const row = (id: string) => ({ id, seq: 1, createdAt: 1, updatedAt: 1,
            active: true, activeAt: 10, metadata: null, metadataVersion: 0,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 });
        const list = () => {
            const group = storage.getState().sessionListViewData?.[0];
            if (group?.type !== 'active-sessions') throw new Error('missing group');
            return group;
        };
        storage.getState().applySessions([row('worker-a'), row('worker-b')]);
        storage.getState().markSessionUnread('worker-a');
        const first = list();
        const a = first.sessions.find(session => session.id === 'worker-a');
        expect(a?.hasUnread).toBe(true);
        storage.getState().applySessions([{ ...row('worker-b'), activeAt: 11 }]);
        expect(list()).toBe(first);
        storage.getState().applySessions([{ ...row('worker-b'), activeAt: 12, thinking: true, thinkingAt: 12 }]);
        expect(list().sessions[0]).toMatchObject({ id: 'worker-b', state: 'running' });
        expect(list().sessions[1]).toBe(a);
        const updated = list();
        storage.getState().applyMachines([], true);
        expect(list()).toBe(updated);
        expect(list().sessions[1].hasUnread).toBe(true);
        storage.getState().markSessionRead('worker-a');
        expect(list().sessions[1].hasUnread).toBe(false);
    });

    it('patches only the draft row on boolean changes and keeps unread flags and other row identities', () => {
        const row = (id: string) => ({ id, seq: 0, createdAt: 1, updatedAt: 1,
            active: true, activeAt: 1, metadata: null, metadataVersion: 0,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 });
        storage.getState().applySessions([row('a'), row('b')]);
        const original = storage.getState().sessionListViewData!;
        const group = original.find(item => item.type === 'active-sessions')!;
        if (group.type !== 'active-sessions') throw new Error('missing group');
        group.sessions.forEach(row => { row.hasUnread = true; });
        const other = group.sessions.find(row => row.id === 'b');
        persistence.saveSessionDrafts({ unloaded: 'keep me' });
        storage.getState().updateSessionDraft('a', 'first');
        const updated = storage.getState().sessionListViewData!;
        const nextGroup = updated.find(item => item.type === 'active-sessions')!;
        if (nextGroup.type !== 'active-sessions') throw new Error('missing group');
        expect(nextGroup.sessions.find(row => row.id === 'b')).toBe(other);
        expect(nextGroup.sessions.find(row => row.id === 'a')).toMatchObject({ hasDraft: true, hasUnread: true });
        storage.getState().updateSessionDraft('a', 'second');
        expect(storage.getState().sessionListViewData).toBe(updated);
        expect(persistence.loadSessionDrafts()).toEqual({ a: 'second', unloaded: 'keep me' });
        storage.getState().updateSessionDraft('a', null);
        expect(persistence.loadSessionDrafts()).toEqual({ unloaded: 'keep me' });
    });

    it('persists drafts even when the target session has not loaded', () => {
        storage.getState().updateSessionDraft('unloaded-new', 'pending');
        expect(persistence.loadSessionDrafts()['unloaded-new']).toBe('pending');
    });

    it('restores persisted overrides for later incremental sessions and preserves explicit live clears', async () => {
        persistence.saveSessionDrafts({ 'batch-b': 'saved-draft' });
        persistence.saveSessionPermissionModes({ 'batch-b': 'acceptEdits' });
        persistence.saveSessionModelModes({ 'batch-b': 'saved-model' });
        persistence.saveSessionEffortLevels({ 'batch-b': 'high' });
        persistence.saveSessionFastModes({ 'batch-b': true });
        vi.resetModules();
        const { storage: restored } = await import('./storage');
        const row = (id: string) => ({ id, seq: 0, createdAt: 1, updatedAt: 1,
            active: false, activeAt: 1, metadata: null, metadataVersion: 0,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 });
        restored.getState().applySessions([row('batch-a')]);
        restored.getState().updateSessionDraft('batch-a', 'live-draft');
        restored.getState().applySessions([row('batch-b')]);
        expect(restored.getState().sessions['batch-b']).toMatchObject({
            draft: 'saved-draft', permissionMode: 'acceptEdits', modelMode: 'saved-model', effortLevel: 'high', fastMode: true,
        });
        expect(persistence.loadSessionDrafts()['batch-b']).toBe('saved-draft');
        restored.getState().updateSessionDraft('batch-b', null);
        restored.getState().updateSessionPermissionMode('batch-b', null);
        restored.getState().updateSessionModelMode('batch-b', null);
        restored.getState().updateSessionEffortLevel('batch-b', null);
        restored.getState().resetSessionAgentOverrides('batch-b');
        restored.getState().applySessions([row('batch-b')]);
        expect(restored.getState().sessions['batch-b']).toMatchObject({
            draft: null, permissionMode: null, modelMode: null, effortLevel: null, fastMode: null,
        });
    });

    it('resetting one loaded session preserves unloaded agent overrides', () => {
        persistence.saveSessionPermissionModes({ unloaded: 'acceptEdits' });
        persistence.saveSessionModelModes({ unloaded: 'saved-model' });
        persistence.saveSessionEffortLevels({ unloaded: 'high' });
        persistence.saveSessionFastModes({ unloaded: true });
        storage.getState().applySessions([{ id: 'loaded', seq: 0, createdAt: 1, updatedAt: 1,
            active: false, activeAt: 1, metadata: null, metadataVersion: 0,
            agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 }]);
        storage.getState().resetSessionAgentOverrides('loaded');
        expect(persistence.loadSessionPermissionModes().unloaded).toBe('acceptEdits');
        expect(persistence.loadSessionModelModes().unloaded).toBe('saved-model');
        expect(persistence.loadSessionEffortLevels().unloaded).toBe('high');
        expect(persistence.loadSessionFastModes().unloaded).toBe(true);
    });

    it('clears thinking when a fetched ready event closes the turn', () => {
        storage.getState().applySessions([{
            id: 'session-1',
            seq: 2,
            createdAt: 1,
            updatedAt: 2,
            active: true,
            activeAt: 2,
            metadata: null,
            metadataVersion: 1,
            agentState: {
                turnStatus: { status: 'failed', updatedAt: 2, turnId: 'turn-1' },
            },
            agentStateVersion: 2,
            thinking: true,
            thinkingAt: 2,
            presence: 'online',
        }], { replace: true });

        const result = storage.getState().applyMessages('session-1', [{
            id: 'turn-end-1',
            localId: null,
            createdAt: 3,
            role: 'event',
            content: { type: 'ready' },
            isSidechain: false,
        }]);

        expect(result.hasReadyEvent).toBe(true);
        expect(storage.getState().sessions['session-1']?.thinking).toBe(false);
    });

    it('keeps thinking when a fetched ready event predates the current turn', () => {
        storage.getState().applySessions([{
            id: 'session-1',
            seq: 3,
            createdAt: 1,
            updatedAt: 10,
            active: true,
            activeAt: 10,
            metadata: null,
            metadataVersion: 1,
            agentState: {
                turnStatus: { status: 'running', updatedAt: 10, turnId: 'turn-2' },
            },
            agentStateVersion: 3,
            thinking: true,
            thinkingAt: 10,
            presence: 'online',
        }], { replace: true });

        const result = storage.getState().applyMessages('session-1', [{
            id: 'turn-end-1',
            localId: null,
            createdAt: 3,
            role: 'event',
            content: { type: 'ready' },
            isSidechain: false,
        }]);

        expect(result.hasReadyEvent).toBe(true);
        expect(storage.getState().sessions['session-1']?.thinking).toBe(true);
    });
});

it('preserves application identity across schema parsing, archived projection and resume updates', () => {
    const application = { appId: 'relationship-advisor', bindingId: 'binding-1' };
    const metadata = MetadataSchema.parse({ path: '/same-as-ordinary', host: 'mac', application, lifecycleState: 'archived' });
    expect(metadata.application).toEqual(application);
    const session = { id: 'native-app', seq: 0, createdAt: 1, updatedAt: 1, active: false, activeAt: 1,
        metadata, metadataVersion: 1, agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0 };
    storage.getState().applySessions([session]);
    expect(storage.getState().sessionListViewData).toContainEqual(expect.objectContaining({
        type: 'session', session: expect.objectContaining({ id: 'native-app', application }),
    }));
    storage.getState().applySessions([{ ...session, active: true, metadataVersion: 2,
        metadata: MetadataSchema.parse({ ...metadata, summary: { text: 'Renamed', updatedAt: 2 }, lifecycleState: 'active', hostPid: 123 }) }]);
    const rows = storage.getState().sessionListViewData!.flatMap(item => item.type === 'active-sessions' ? item.sessions : []);
    expect(rows).toContainEqual(expect.objectContaining({ id: 'native-app', application, name: 'Renamed' }));
});

it('moves warm application turns into the actual archive projection, survives reload and preserves followups', () => {
    const metadata = MetadataSchema.parse({ path: '/app', host: 'mac', lifecycleState: 'running', application: { appId: 'advisor', bindingId: 'b' } });
    const completed = AgentStateSchema.parse({ turnStatus: { status: 'completed', turnId: 'one', updatedAt: 10 } });
    const session = { id: 'warm-app', seq: 1, createdAt: 1, updatedAt: 10, active: true, activeAt: Date.now(),
        metadata, metadataVersion: 1, agentState: completed, agentStateVersion: 1, thinking: false, thinkingAt: 0 };
    const archivedRow = () => storage.getState().sessionListViewData?.find(item => item.type === 'session' && item.session.id === session.id);
    const currentRows = () => storage.getState().sessionListViewData?.flatMap(item => item.type === 'active-sessions' ? item.sessions : []) ?? [];
    storage.getState().applySessions([session], { replace: true });
    expect(archivedRow()).toMatchObject({ session: { archived: true, active: true } });
    expect(currentRows()).toHaveLength(0);
    // Reloading the same persisted data retains archive membership, without a browser side effect.
    storage.getState().applySessions([JSON.parse(JSON.stringify(session))], { replace: true });
    expect(archivedRow()).toBeDefined();
    storage.getState().updateSessionDraft(session.id, 'next question');
    expect(archivedRow()).toBeUndefined();
    expect(currentRows()).toEqual([expect.objectContaining({ id: session.id, archived: false, hasDraft: true })]);
    storage.getState().updateSessionDraft(session.id, null);
    expect(archivedRow()).toBeDefined();
    const restored = MetadataSchema.parse(markSessionRestored(metadata, 20, completed.turnStatus));
    storage.getState().applySessions([{ ...session, metadata: restored, metadataVersion: 2 }]);
    expect(archivedRow()).toBeUndefined();
    storage.getState().applySessions([{ ...session, metadata: restored, metadataVersion: 2, agentStateVersion: 2,
        agentState: { turnStatus: { status: 'running', turnId: 'two', updatedAt: 30 } } }]);
    expect(archivedRow()).toBeUndefined();
    storage.getState().applySessions([{ ...session, metadata: restored, metadataVersion: 2, agentStateVersion: 3,
        agentState: { turnStatus: { status: 'completed', turnId: 'two', updatedAt: 40 } } }]);
    expect(archivedRow()).toMatchObject({ session: { archived: true, active: true } });
});

it('rebuilds archive rows when ready arrives after the durable completed outcome', () => {
    const metadata = MetadataSchema.parse({ path: '/app', host: 'mac', application: { appId: 'advisor', bindingId: 'b' } });
    storage.getState().applySessions([{ id: 'ready-later', seq: 1, createdAt: 1, updatedAt: 10, active: true, activeAt: Date.now(),
        metadata, metadataVersion: 1, agentState: { turnStatus: { status: 'completed', turnId: 'one', updatedAt: 10 } },
        agentStateVersion: 1, thinking: true, thinkingAt: 5 }], { replace: true });
    expect(storage.getState().sessionListViewData?.[0]).toMatchObject({ type: 'active-sessions' });
    storage.getState().applyMessages('ready-later', [{ id: 'ready', localId: null, createdAt: 10,
        role: 'event', content: { type: 'ready' }, isSidechain: false }]);
    expect(storage.getState().sessionListViewData).toContainEqual(expect.objectContaining({
        type: 'session', session: expect.objectContaining({ id: 'ready-later', archived: true, active: true }),
    }));
    expect(storage.getState().sessionListViewData?.some(item => item.type === 'active-sessions')).toBe(false);
});

it('keeps locally staged input current across session reloads and delayed hydration', () => {
    const metadata = MetadataSchema.parse({ path: '/app', host: 'mac', application: { appId: 'advisor', bindingId: 'b' } });
    const session = { id: 'pending-app', seq: 1, createdAt: 1, updatedAt: 10, active: false, activeAt: 1,
        metadata, metadataVersion: 1, agentState: AgentStateSchema.parse({ turnStatus: { status: 'completed', turnId: 'one', updatedAt: 10 } }),
        agentStateVersion: 1, thinking: false, thinkingAt: 0 };
    const row = () => storage.getState().sessionListViewData?.flatMap(item => item.type === 'session' ? [item.session]
        : item.type === 'active-sessions' ? item.sessions : []).find(item => item.id === session.id);
    storage.getState().applyPendingMessageSessions(new Set([session.id]));
    storage.getState().applySessions([session], { replace: true });
    expect(row()).toMatchObject({ archived: false });
    storage.getState().applySessions([JSON.parse(JSON.stringify(session))], { replace: true });
    expect(row()).toMatchObject({ archived: false });
    storage.getState().applyPendingMessageSessions(new Set());
    expect(row()).toMatchObject({ archived: true });
    storage.getState().applyPendingMessageSessions(new Set([session.id]));
    expect(row()).toMatchObject({ archived: false });
    const currentState = storage.getState();
    storage.getState().applyPendingMessageSessions(new Set([session.id]));
    expect(storage.getState()).toBe(currentState); // Queue/storage subscriptions must settle without recursion.
    storage.getState().applyPendingMessageSessions(new Set());
});


describe('transport presence freshness', () => {
    it('invalidates cached online presence on disconnect and does not restore it on socket reconnect alone', () => {
        const row = { id: 'transport', seq: 1, createdAt: 1, updatedAt: 2, active: true, activeAt: Date.now(), metadata: { path: '/task', host: 'test' }, metadataVersion: 1, agentState: { turnStatus: { status: 'running' as const, updatedAt: 2 } }, agentStateVersion: 1, thinking: true, thinkingAt: 2 };
        storage.setState({ sessions: {}, unreadSessionIds: new Set(), socketStatus: 'connected' });
        storage.getState().applySessions([row]); expect(storage.getState().sessions.transport.presence).toBe('online');
        storage.getState().setSocketStatus('disconnected'); expect(storage.getState().sessions.transport.presence).toBe(row.activeAt);
        storage.getState().setSocketStatus('connected'); expect(storage.getState().sessions.transport.presence).toBe(row.activeAt);
        expect(storage.getState().sessions.transport.agentState?.turnStatus?.status).toBe('running');
        storage.getState().applySessions([{ ...row, activeAt: Date.now() + 1 }]); expect(storage.getState().sessions.transport.presence).toBe('online');
    });
    it('does not trust cold cached online headers when a new transport starts connecting', () => {
        storage.setState({ sessions: { cold: { id: 'cold', presence: 'online', activeAt: 123, thinking: true, metadata: null, agentState: null } as any }, unreadSessionIds: new Set(), socketStatus: 'disconnected' });
        storage.getState().setSocketStatus('connecting'); expect(storage.getState().sessions.cold.presence).toBe(123);
        storage.getState().setSocketStatus('connected'); expect(storage.getState().sessions.cold.presence).toBe(123);
    });
});


it('bulk deletion preserves unrelated drafts and emits no change for absent IDs', () => {
    persistence.saveSessionDrafts({ keep: 'draft', gone: 'remove' });
    storage.setState({ sessions: {}, sessionMessages: {}, sessionFileCache: {}, unreadSessionIds: new Set() });
    let changes = 0; const off = storage.subscribe(() => { changes++; });
    (storage.getState() as any).deleteSessions(['gone', ...Array.from({ length: 500 }, (_, i) => `absent-${i}`)]);
    expect(persistence.loadSessionDrafts()).toEqual({ keep: 'draft' });
    expect(changes).toBe(0); off();
});
