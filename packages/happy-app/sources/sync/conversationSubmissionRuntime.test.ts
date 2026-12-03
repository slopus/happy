import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { SpawnSessionArgs } from '@/hooks/useSpawnSession';
import type { QueueConversationInputRequest } from '@slopus/happy-wire';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

// Keep the App adapter, controller, staging queue and account/tab journal real.
// Only replace device storage and external CAS, encryption and daemon boundaries.
const mocks = vi.hoisted(() => ({
    stores: new Map<string, Map<string, string>>(), held: new Set<string>(), failJournal: false,
    account: { key: 'account-a', scope: 'scope-a', generation: 'generation-a', serverUrl: 'https://synthetic.invalid' },
    credentials: { token: 'synthetic-token-a' }, active: true,
    state: {} as any, listeners: new Set<(state: any) => void>(),
    spawn: vi.fn(), dispatch: vi.fn(), seal: vi.fn(), deliver: vi.fn(), detach: vi.fn(),
    prepareNative: vi.fn(), discardCancelled: vi.fn(), alert: vi.fn(),
}));
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    data: Map<string, string>;
    constructor({ id }: { id: string }) {
        if (!mocks.stores.has(id)) mocks.stores.set(id, new Map());
        this.data = mocks.stores.get(id)!;
    }
    getString(key: string) { return this.data.get(key); }
    set(key: string, value: string) {
        if (key === 'conversation-submission-jobs-v1' && mocks.failJournal) throw new Error('Synthetic journal quota exceeded');
        this.data.set(key, value);
    }
    clearAll() { this.data.clear(); }
} }));
vi.mock('@/auth/accountRuntime', () => ({
    getRuntimeAccountSelection: () => mocks.account,
    getActiveAccountKey: () => mocks.account.key,
    accountStorageId: (id = 'default') => `${id}-account-${mocks.account.scope}`,
    accountRuntimeCurrent: () => mocks.active,
    assertAccountRuntime: () => { if (!mocks.active) throw new Error('Synthetic frozen account'); },
}));
vi.mock('./storage', () => ({ storage: {
    getState: () => mocks.state,
    subscribe: (listener: (state: any) => void) => { mocks.listeners.add(listener); return () => { mocks.listeners.delete(listener); }; },
} }));
vi.mock('./sync', () => ({ sync: {
    getCredentials: () => mocks.credentials,
    refreshConversationSession: async () => true,
    ensureSessionHydrated: async () => true,
    sendMessage: (...args: any[]) => mocks.seal(...args),
    deliverStagedOutbox: (...args: any[]) => mocks.deliver(...args),
    transferDeferredConversationOutbox: (...args: any[]) => mocks.detach(...args),
    discardCancelledConversationOutbox: (...args: any[]) => mocks.discardCancelled(...args),
    discardDeferredStagedOutbox: vi.fn(), discardBlockedStagedOutbox: vi.fn(),
    awaitLocalMessageProjection: vi.fn(), awaitConversationHandoffDelivery: vi.fn(),
} }));
vi.mock('./ops', () => ({
    machineSpawnConversationSession: (...args: any[]) => mocks.spawn(...args),
    machineSpawnNewSession: vi.fn(), machineCancelConversationLaunch: vi.fn(),
    machineQueueConversationInput: (...args: any[]) => mocks.dispatch(...args),
    sessionPrepareConversation: (...args: any[]) => mocks.prepareNative(...args),
    sessionSetPermissionMode: vi.fn(), sessionSteer: vi.fn(),
}));
vi.mock('./conversationSwitch', () => ({
    prepareConversationSwitch: async () => 'root',
    reserveConversationSwitch: async (record: any) => {
        mocks.state.sessions.root.metadata.conversationSwitch = { id: record.requestId, sourceSessionId: record.sourceId };
    },
    claimConversationSwitch: async (record: any) => {
        mocks.state.sessions.root.metadata.conversationSwitch.targetSessionId = record.targetId;
    },
    releaseConversationSwitch: vi.fn(), releaseConversationSwitchReservation: vi.fn(), commitConversationSwitch: vi.fn(),
}));
vi.mock('./sessionContextHandoff', () => ({
    prepareSessionContinuationContext: async () => ({ context: 'Synthetic prior context', sha256: 'a'.repeat(64),
        archive: { snapshot: { items: [], heads: [
            { sessionId: 'source', throughSeq: 7, afterSeq: 0 }, { sessionId: 'root', throughSeq: 4, afterSeq: 0 },
        ] } } }),
    attachSessionContinuationContext: async (id: string) => {
        mocks.state.sessions[id].metadata.portableContext = { id: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) };
    },
    buildPortableContextPreview: vi.fn(), assertPortableContextSourceScope: vi.fn(),
}));
vi.mock('./roleConfigurationHandoff', () => ({ prepareRoleConfigurationSessionMessage: () => null }));
vi.mock('./stagedAttachmentStorage', async () => import('./stagedAttachmentStorage.web'));
vi.mock('./messageMeta', () => ({ resolveMessageModeMeta: () => ({ model: 'draft-default-model' }) }));
vi.mock('@/utils/sessionUtils', () => ({ resolveSessionState: (session: any) => ({ state: session.state, isConnected: true }) }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => true }));
vi.mock('@/components/motionWorkbench/transferMotionReference', () => ({ transferMotionReference: vi.fn() }));
vi.mock('@/hooks/useNavigateToSession', () => ({ useNavigateToSession: () => vi.fn() }));
vi.mock('@/modal', () => ({ Modal: { alert: (...args: any[]) => mocks.alert(...args), confirm: vi.fn() } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '22222222-2222-4222-8222-222222222222' }));
vi.mock('./sessionStartupTrace', () => ({ traceStartup: vi.fn() }));
vi.mock('./sessionStartupTraceRuntime', () => ({ sessionStartupTraceRuntime: { begin: vi.fn(), bindSession: vi.fn(), cancel: vi.fn() } }));

type Runtime = typeof import('./conversationSubmissionRuntime');
const runtimes: Runtime[] = [];
const renderers: Array<{ unmount(): void }> = [];
const machine = { id: 'machine', active: true, activeAt: 1, metadata: { homeDir: '/Users/synthetic', conversationInputDispatch: 1 } } as SpawnSessionArgs['machine'];
function args(): SpawnSessionArgs {
    return { machineId: 'machine', machine, path: '/synthetic', agent: 'codex', worktreeKey: null,
        prompt: 'Synthetic first input', continuationSourceSessionId: 'source', continueInCurrentConversation: true,
        modelMode: 'first-model', effortLevel: 'high', permissionMode: 'yolo' };
}
function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(ok => { resolve = ok; });
    return { promise, resolve };
}
function response(request: QueueConversationInputRequest, status: 'accepted' | 'completed' = 'accepted', revision = 1) {
    return { success: true as const, submission: { ...request.record, localIds: request.localIds,
        status, revision, updatedAt: Date.now(), deliveryConfirmed: status === 'completed' } };
}
function publish() { for (const listener of [...mocks.listeners]) listener(mocks.state); }
function journals() {
    return [...mocks.stores].filter(([, store]) => store.has('conversation-submission-jobs-v1'))
        .map(([namespace, store]) => ({ namespace, raw: store.get('conversation-submission-jobs-v1')! }));
}
async function runtime() {
    const value = await import('./conversationSubmissionRuntime'); runtimes.push(value); return value;
}
async function submit(value: Runtime, input = args()) {
    const staging = await import('./messageStagingQueueRuntime');
    const recovery = await staging.preserveConversationSwitchDraft('source', { prompt: input.prompt, draftText: input.prompt });
    await value.submitConversationSubmission(input, recovery.id);
    return { staging, recovery };
}
function route(value: Runtime) {
    let observed: ReturnType<Runtime['getConversationSubmissions']> = [];
    function Harness() {
        observed = React.useSyncExternalStore(value.subscribeConversationSubmissions, value.getConversationSubmissions);
        return null;
    }
    let renderer!: { unmount(): void };
    act(() => { renderer = TestRenderer.create(React.createElement(Harness)); });
    renderers.push(renderer);
    return { snapshot: () => observed, unmount: () => {
        act(() => renderer.unmount()); renderers.splice(renderers.indexOf(renderer), 1);
    } };
}

beforeEach(() => {
    vi.resetModules(); vi.resetAllMocks(); mocks.stores.clear(); mocks.held.clear(); mocks.listeners.clear();
    mocks.active = true; mocks.failJournal = false;
    mocks.account = { key: 'account-a', scope: 'scope-a', generation: 'generation-a', serverUrl: 'https://synthetic.invalid' };
    mocks.credentials = { token: 'synthetic-token-a' };
    const metadata = { machineId: 'machine', path: '/synthetic', flavor: 'codex' };
    const session = (id: string, extra: any) => ({ id, state: 'completed', metadata: { ...metadata, ...extra },
        agentState: { turnStatus: { status: 'completed', turnId: 'old-turn' } } });
    mocks.state = {
        sessions: { root: session('root', { conversationActiveSessionId: 'source' }),
            source: session('source', { conversationRootSessionId: 'root', continuationOfSessionId: 'root' }),
            target: session('target', { hostPid: 123, conversationRootSessionId: 'root', continuationOfSessionId: 'source' }) },
        machines: { machine }, settings: {}, socketStatus: 'connected', applyPendingMessageSessions: vi.fn(),
        updateSessionPermissionMode: vi.fn(), updateSessionModelMode: vi.fn(), updateSessionEffortLevel: vi.fn(), updateSessionFastMode: vi.fn(),
    };
    mocks.spawn.mockResolvedValue({ type: 'success', sessionId: 'target' });
    mocks.dispatch.mockImplementation(async (_id, request) => request.action === 'read'
        ? { success: false, errorCode: 'not-found' } : response(request));
    mocks.seal.mockImplementation(async (id, _text, options) => {
        if (!options.isCurrent()) throw new Error('Synthetic stale input');
        const sequence = mocks.seal.mock.calls.length;
        return { type: 'queued', sessionId: id, localIds: [`local-${sequence}`], transportEnvelope: `sealed-ciphertext-${sequence}` };
    });
    mocks.deliver.mockResolvedValue(undefined); mocks.detach.mockResolvedValue(undefined);
    vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    vi.stubGlobal('document', {});
    let tab = 'synthetic-tab';
    vi.stubGlobal('window', { sessionStorage: { getItem: () => tab, setItem: (_key: string, value: string) => { tab = value; } } });
    vi.stubGlobal('navigator', { locks: { request: (name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => {
        if (mocks.held.has(name)) return callback(null);
        mocks.held.add(name); return callback({ name });
    } } });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    for (const renderer of renderers.splice(0)) act(() => renderer.unmount());
    for (const value of runtimes.splice(0)) value.clearConversationSubmissions();
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('durable conversation submission through the real App adapter and spawner', () => {
    it('accepts locally before a 20-second spawn and survives source-route replacement', async () => {
        const blocked = deferred<{ type: 'success'; sessionId: string }>();
        mocks.spawn.mockReturnValue(blocked.promise);
        const value = await runtime(); const oldRoute = route(value);
        await act(async () => { await submit(value); });
        await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce());
        const accepted = value.getConversationSubmissions()[0];
        expect(accepted).toMatchObject({ sourceId: 'source', status: 'preparing' });
        expect(JSON.parse(journals()[0].raw)[0]).toMatchObject({ id: accepted.id, recoveryId: accepted.recoveryId });
        expect(mocks.dispatch).not.toHaveBeenCalled(); expect(mocks.seal).not.toHaveBeenCalled();
        oldRoute.unmount(); const nextRoute = route(value);
        expect(nextRoute.snapshot()[0].id).toBe(accepted.id);
        vi.useFakeTimers();
        await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
        expect(value.getPendingConversationSubmission('root')?.id).toBe(accepted.id);
        expect(mocks.dispatch).not.toHaveBeenCalled(); expect(mocks.seal).not.toHaveBeenCalled();
        vi.useRealTimers();
        await act(async () => { blocked.resolve({ type: 'success', sessionId: 'target' }); });
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].status).toBe('accepted'));
        expect(nextRoute.snapshot()[0]).toMatchObject({ id: accepted.id, status: 'accepted' });
        expect(mocks.prepareNative).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
        expect(mocks.seal).toHaveBeenCalledExactlyOnceWith('target', args().prompt, expect.objectContaining({ deferSending: true }));
        expect(mocks.detach).toHaveBeenCalledExactlyOnceWith('target', 'sealed-ciphertext-1');
    });

    it('does not acknowledge a job or start a worker when its local journal cannot commit', async () => {
        const value = await runtime();
        await value.initializeConversationSubmissions(); mocks.failJournal = true;
        await expect(submit(value)).rejects.toThrow('Synthetic journal quota exceeded');
        expect(value.getConversationSubmissions()).toEqual([]);
        expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.seal).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
    });

    it('keeps local acceptance independent of a 20-second daemon preparation and ACK delay', async () => {
        // At this adapter boundary native preparation belongs to the daemon;
        // holding its transport response must never hold the composer receipt.
        const ack = deferred<ReturnType<typeof response>>(); mocks.dispatch.mockReturnValueOnce(ack.promise);
        const value = await runtime(); await submit(value);
        await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledOnce());
        const [, request] = mocks.dispatch.mock.calls[0];
        expect(value.getConversationSubmissions()[0]).toMatchObject({ status: 'unknown', request });
        expect(JSON.parse(journals()[0].raw)[0].request).toEqual(request);
        vi.useFakeTimers(); await vi.advanceTimersByTimeAsync(20_000); vi.useRealTimers();
        expect(value.getConversationSubmissions()[0].status).toBe('unknown');
        expect(mocks.deliver).not.toHaveBeenCalled(); expect(mocks.prepareNative).not.toHaveBeenCalled();
        expect(mocks.detach).not.toHaveBeenCalled();
        ack.resolve(response(request));
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].status).toBe('accepted'));
        expect(mocks.detach).toHaveBeenCalledExactlyOnceWith('target', request.transportEnvelope);
        expect(mocks.dispatch).toHaveBeenCalledOnce();
    });

    it.each(['changed', 'configuration-rejected'])('retains an editable manual recovery after the daemon definitively rejects %s', async errorCode => {
        mocks.dispatch.mockResolvedValueOnce({ success: false, errorCode });
        const value = await runtime(); const { staging, recovery } = await submit(value);
        await vi.waitFor(() => expect(value.getPendingConversationSubmission('root')?.status).toBe('failed'));
        await vi.waitFor(() => expect(staging.messageStagingQueue.copyManualRecovery(recovery.id)).toMatchObject({
            text: args().prompt, status: 'failed', deliveryUncertain: true,
        }));
        expect(value.getConversationSubmissions()[0].request).toMatchObject({
            transportEnvelope: 'sealed-ciphertext-1', localIds: ['local-1'],
        });
        expect(mocks.dispatch).toHaveBeenCalledOnce(); expect(mocks.detach).not.toHaveBeenCalled();
        expect(mocks.deliver).not.toHaveBeenCalled();
    });

    it('rebuilds from disk using the exact saved request, local IDs and ciphertext without spawning or sealing again', async () => {
        mocks.dispatch.mockRejectedValueOnce(new Error('Synthetic ACK loss'));
        const original = await runtime(); await submit(original);
        await vi.waitFor(() => {
            expect(original.getConversationSubmissions()[0]).toMatchObject({ status: 'unknown', request: expect.any(Object) });
            expect(mocks.dispatch).toHaveBeenCalledOnce();
        });
        const stored = JSON.parse(journals()[0].raw)[0];
        expect(stored.request).toMatchObject({ transportEnvelope: 'sealed-ciphertext-1', localIds: ['local-1'],
            configuration: { agent: 'codex', model: 'first-model', effort: 'high', permissionMode: 'yolo' } });
        original.clearConversationSubmissions(); mocks.held.clear(); vi.resetModules();
        const reloaded = await runtime(); await reloaded.initializeConversationSubmissions();
        await vi.waitFor(() => expect(reloaded.getConversationSubmissions()[0].status).toBe('accepted'));
        const enqueues = mocks.dispatch.mock.calls.filter(([, request]) => request.action === 'enqueue');
        expect(enqueues).toHaveLength(2);
        expect(enqueues[0][1]).toEqual(stored.request); expect(enqueues[1][1]).toEqual(stored.request);
        expect(JSON.stringify(enqueues[1][1])).toBe(JSON.stringify(stored.request));
        expect(mocks.dispatch.mock.calls.map(([, request]) => request.action)).toEqual(['enqueue', 'read', 'enqueue']);
        expect(mocks.spawn).toHaveBeenCalledOnce(); expect(mocks.seal).toHaveBeenCalledOnce();
        expect(mocks.deliver).not.toHaveBeenCalled();
        expect(reloaded.getConversationSubmissions()[0]).toMatchObject({ id: stored.id, recoveryId: stored.recoveryId });
    });

    it('reconciles a lost enqueue ACK by reading its saved identity without submitting another input', async () => {
        mocks.dispatch.mockRejectedValueOnce(new Error('Synthetic ACK loss'));
        const original = await runtime(); await submit(original);
        await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledOnce());
        const saved = original.getConversationSubmissions()[0];
        expect(saved.request).toBeDefined();
        original.clearConversationSubmissions(); mocks.held.clear(); vi.resetModules();
        mocks.dispatch.mockImplementation(async (_machine, lookup) => {
            expect(lookup).toEqual({ action: 'read', rootId: saved.rootId, requestId: saved.id });
            return response(saved.request!, 'accepted', 2);
        });
        const reloaded = await runtime(); await reloaded.initializeConversationSubmissions();
        await vi.waitFor(() => expect(reloaded.getConversationSubmissions()[0].status).toBe('accepted'));
        expect(mocks.dispatch.mock.calls.map(([, request]) => request.action)).toEqual(['enqueue', 'read']);
        expect(mocks.spawn).toHaveBeenCalledOnce(); expect(mocks.seal).toHaveBeenCalledOnce();
        expect(mocks.detach).toHaveBeenCalledExactlyOnceWith('target', saved.request!.transportEnvelope);
        expect(mocks.deliver).not.toHaveBeenCalled();
    });

    it('keeps accepted ownership when an explicit reconciliation returns the same daemon revision', async () => {
        const value = await runtime(); await submit(value);
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].status).toBe('accepted'));
        const saved = value.getConversationSubmissions()[0];
        mocks.dispatch.mockResolvedValueOnce(response(saved.request!, 'accepted', saved.remote!.revision));
        await value.resumeConversationSubmissions(saved.id);
        expect(value.getConversationSubmissions()[0].status).toBe('accepted');
        expect(mocks.dispatch.mock.calls.map(([, request]) => request.action)).toEqual(['enqueue', 'read']);
        expect(mocks.spawn).toHaveBeenCalledOnce(); expect(mocks.seal).toHaveBeenCalledOnce();
    });

    it('waits for a missing machine on cold restoration and resumes from its arrival event', async () => {
        const blocked = deferred<{ type: 'success'; sessionId: string }>(); mocks.spawn.mockReturnValueOnce(blocked.promise);
        const original = await runtime(); await submit(original);
        await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce());
        original.clearConversationSubmissions(); mocks.held.clear(); vi.resetModules();
        delete mocks.state.machines.machine;
        mocks.spawn.mockClear();
        const reloaded = await runtime(); await reloaded.initializeConversationSubmissions();
        await vi.waitFor(() => expect(reloaded.getConversationSubmissions()[0].status).toBe('local'));
        expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
        mocks.state.machines.machine = machine; publish();
        await vi.waitFor(() => expect(reloaded.getConversationSubmissions()[0].status).toBe('accepted'));
        expect(mocks.spawn).toHaveBeenCalledOnce(); expect(mocks.dispatch).toHaveBeenCalledOnce();
    });

    it('reinitializes the same JavaScript runtime after clear and credential renewal while fencing an old ACK', async () => {
        const ack = deferred<ReturnType<typeof response>>(); mocks.dispatch.mockReturnValueOnce(ack.promise);
        const value = await runtime(); const { staging } = await submit(value);
        await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledOnce());
        const oldRequest = mocks.dispatch.mock.calls[0][1];
        await staging.clearMessageStagingQueue();
        mocks.credentials = { token: 'synthetic-renewed-credentials' };
        // The old server operation has independently released its reservation.
        delete mocks.state.sessions.root.metadata.conversationSwitch;
        await value.initializeConversationSubmissions();
        expect(value.getConversationSubmissions()).toEqual([]);
        await submit(value, { ...args(), prompt: 'Synthetic renewed-owner input' });
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].status).toBe('accepted'));
        const accepted = value.getConversationSubmissions()[0]; const before = journals();
        expect(accepted.id).not.toBe(oldRequest.record.requestId);
        ack.resolve(response(oldRequest)); await new Promise(resolve => setImmediate(resolve));
        expect(value.getConversationSubmissions()).toEqual([accepted]); expect(journals()).toEqual(before);
        expect(mocks.detach).toHaveBeenCalledTimes(1);
        expect(mocks.detach).toHaveBeenCalledWith('target', accepted.request!.transportEnvelope);
        expect(mocks.spawn).toHaveBeenCalledTimes(2);
    });

    it('retires an exactly cancelled failed job after root release while retaining first and following drafts for a new request', async () => {
        const ack = deferred<any>(); mocks.dispatch.mockReturnValueOnce(ack.promise);
        const value = await runtime(); const { staging, recovery } = await submit(value);
        expect(await value.appendPendingConversationSubmission('root', { prompt: 'Synthetic following input' }, { model: 'following-model' })).toBe(true);
        await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledOnce());
        const request = mocks.dispatch.mock.calls[0][1];
        ack.resolve({ success: false, errorCode: 'changed' });
        await vi.waitFor(() => expect(value.getPendingConversationSubmission('root')?.status).toBe('failed'));
        const followerId = value.getConversationSubmissions()[0].followers[0].recoveryId;
        delete mocks.state.sessions.root.metadata.conversationSwitch;
        await value.retireCancelledConversationSubmission(request.record);
        expect(value.getPendingConversationSubmission('root')).toBeUndefined();
        expect(value.getConversationSubmissions()[0]).toMatchObject({ settled: true, status: 'failed' });
        expect(staging.messageStagingQueue.copyManualRecovery(recovery.id)?.text).toBe(args().prompt);
        expect(staging.messageStagingQueue.copyManualRecovery(followerId)?.text).toBe('Synthetic following input');
        expect(mocks.discardCancelled).toHaveBeenCalledExactlyOnceWith('target', request.transportEnvelope);
        expect(mocks.deliver).not.toHaveBeenCalled();
        await submit(value, { ...args(), prompt: 'Synthetic replacement input' });
        await vi.waitFor(() => expect(value.getPendingConversationSubmission('root')?.status).toBe('accepted'));
        expect(value.getPendingConversationSubmission('root')?.id).not.toBe(request.record.requestId);
        expect(mocks.spawn).toHaveBeenCalledTimes(2);
    });

    it('promotes only its following messages in order with each saved model and permission snapshot', async () => {
        const blocked = deferred<{ type: 'success'; sessionId: string }>(); mocks.spawn.mockReturnValue(blocked.promise);
        const value = await runtime(); const { staging, recovery } = await submit(value);
        const independent = await staging.preserveConversationSwitchDraft('source', { prompt: 'Unrelated manual recovery' });
        const secondMode = { model: 'second-model', effort: 'low', permissionMode: 'default' as const, permissionModeExplicit: true as const };
        const thirdMode = { model: 'third-model', effort: 'ultra', permissionMode: 'yolo' as const, permissionModeExplicit: true as const };
        expect(await value.appendPendingConversationSubmission('root', { prompt: 'Synthetic second input' }, secondMode)).toBe(true);
        expect(await value.appendPendingConversationSubmission('source', { prompt: 'Synthetic third input' }, thirdMode)).toBe(true);
        secondMode.model = 'later-picker-edit'; thirdMode.effort = 'later-picker-edit';
        mocks.state.settings.agentDefaultOverrides = { codex: { modelMode: 'new-default', permissionMode: 'default' } };
        blocked.resolve({ type: 'success', sessionId: 'target' });
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].status).toBe('accepted'));
        expect(mocks.seal).toHaveBeenCalledOnce();
        const job = value.getConversationSubmissions()[0]; const request = job.request!;
        delete mocks.state.sessions.root.metadata.conversationSwitch;
        mocks.state.sessions.root.metadata.conversationActiveSessionId = 'target';
        mocks.state.sessions.target.state = 'running';
        mocks.state.sessions.target.agentState.turnStatus = { status: 'running', turnId: 'first-input-turn' };
        mocks.state.machines.machine = { ...machine, daemonState: { conversationInputDispatches: [response(request, 'completed', 2).submission] } };
        publish();
        await vi.waitFor(() => expect(value.getConversationSubmissions()[0].settled).toBe(true));
        expect(staging.messageStagingQueue.getSnapshot().messages.map(message => message.id)).not.toContain(recovery.id);
        expect(staging.messageStagingQueue.getSnapshot().messages.find(message => message.id === independent.id)?.manualRecovery).toBeDefined();
        expect(mocks.seal).toHaveBeenCalledOnce();
        mocks.state.sessions.target.state = 'completed';
        mocks.state.sessions.target.agentState.turnStatus = { status: 'completed', turnId: 'first-input-turn' };
        staging.messageStagingQueue.refresh();
        await vi.waitFor(() => expect(mocks.deliver).toHaveBeenCalledTimes(1));
        expect(mocks.seal.mock.calls[1]).toEqual(['target', 'Synthetic second input', expect.objectContaining({ modeMeta: {
            model: 'second-model', effort: 'low', permissionMode: 'default', permissionModeExplicit: true,
        } })]);
        expect(mocks.seal).toHaveBeenCalledTimes(2);
        mocks.state.sessions.target.state = 'running';
        mocks.state.sessions.target.agentState.turnStatus = { status: 'running', turnId: 'second-input-turn' };
        staging.messageStagingQueue.refresh();
        await vi.waitFor(() => expect(staging.messageStagingQueue.getSnapshot().barriers.target?.sawRunning).toBe(true));
        mocks.state.sessions.target.state = 'completed';
        mocks.state.sessions.target.agentState.turnStatus = { status: 'completed', turnId: 'second-input-turn' };
        staging.messageStagingQueue.refresh();
        await vi.waitFor(() => expect(mocks.deliver).toHaveBeenCalledTimes(2));
        expect(mocks.seal.mock.calls[2]).toEqual(['target', 'Synthetic third input', expect.objectContaining({ modeMeta: {
            model: 'third-model', effort: 'ultra', permissionMode: 'yolo', permissionModeExplicit: true,
        } })]);
        expect(mocks.seal.mock.calls.map(([, text]) => text)).toEqual([args().prompt, 'Synthetic second input', 'Synthetic third input']);
    });

    it.each(['account', 'credentials'] as const)('prevents the old job from sealing or dispatching after %s replacement', async identity => {
        const blocked = deferred<{ type: 'success'; sessionId: string }>(); mocks.spawn.mockReturnValue(blocked.promise);
        const value = await runtime(); await submit(value);
        await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce());
        const before = journals();
        if (identity === 'account') mocks.account = { ...mocks.account, key: 'account-b', scope: 'scope-b', generation: 'generation-b' };
        else mocks.credentials = { token: 'synthetic-token-b' };
        publish();
        blocked.resolve({ type: 'success', sessionId: 'target' });
        await new Promise(resolve => setImmediate(resolve));
        expect(value.getPendingConversationSubmission('root')).toBeUndefined();
        expect(mocks.seal).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled(); expect(mocks.detach).not.toHaveBeenCalled();
        expect(journals()).toEqual(before);
    });

    it('ignores a daemon ACK arriving after account replacement and invalidates its pre-dispatch guard', async () => {
        const ack = deferred<ReturnType<typeof response>>(); mocks.dispatch.mockReturnValueOnce(ack.promise);
        const value = await runtime(); await submit(value);
        await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledOnce());
        const [, request, current] = mocks.dispatch.mock.calls[0];
        expect(current()).toBe(true);
        const before = journals();
        mocks.account = { ...mocks.account, key: 'account-b', scope: 'scope-b', generation: 'generation-b' };
        // The guard must work even before the next storage event disposes the owner.
        expect(current()).toBe(false);
        ack.resolve(response(request));
        await new Promise(resolve => setImmediate(resolve));
        expect(mocks.detach).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
        expect(value.getPendingConversationSubmission('root')).toBeUndefined();
        expect(journals()).toEqual(before);
    });
});
