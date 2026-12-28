import { beginAgyConfig, finishAgyConfig } from './agyConfigPending';
import * as warmCacheReview from './sessionWarmCache';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Native update identity has its own tests; these suites do not host Expo modules.
vi.mock('@/sync/nativeUpdate', () => ({ refreshNativeUpdateStatus: vi.fn(async () => ({ status: 'unsupported', available: false })) }));
import type { ApiSessionSnapshot } from './apiTypes';
import { SessionMessageLoadGate } from './sessionMessageLoadGate';
import { SessionMessageRetention } from './sessionMessageRetention';
import { openLocalHistory, subscribeLocalHistoryInvalidation } from './localHistoryStore';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

vi.hoisted(() => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;
    (globalThis as unknown as { expo?: { EventEmitter: unknown } }).expo = {
        EventEmitter: EventTarget,
    };
});

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), updateMetadata: vi.fn(), fetchActive: vi.fn(), fetchPage: vi.fn(), fetchSnapshot: vi.fn(), machineRPC: vi.fn(), enroll: vi.fn() }));
vi.mock('./conversationWriteFence', () => ({ enrollConversationWriteFence: mocks.enroll }));
vi.mock('./apiSessions', async importOriginal => ({
    ...await importOriginal<typeof import('./apiSessions')>(),
    fetchActiveSessionSnapshots: mocks.fetchActive,
    fetchSessionSnapshot: mocks.fetchSnapshot,
    fetchSessionSnapshotPage: mocks.fetchPage,
}));
vi.mock('./apiSocket', () => ({
    apiSocket: {
        onMessage: vi.fn(),
        onReconnected: vi.fn(),
        request: mocks.apiRequest,
        machineRPC: mocks.machineRPC,
        sendAppState: vi.fn(),
    },
    getCurrentAppState: vi.fn(() => 'active'),
    getHappyClientId: vi.fn(() => 'test-client'),
}));
vi.mock('./sessionMetadata', () => ({ updateEncryptedSessionMetadata: mocks.updateMetadata }));
vi.mock('./pushRegistration', () => ({ syncCurrentPushToken: vi.fn() }));
vi.mock('./revenueCat', () => ({ RevenueCat: {}, LogLevel: {}, PaywallResult: {} }));
vi.mock('./uploadMediaFile', () => ({ uploadMediaFile: vi.fn() }));
vi.mock('./uploadAttachmentForSession', () => ({ uploadAttachmentForSession: vi.fn() }));
vi.mock('./apiAttachments', () => ({ requestAttachmentUpload: vi.fn(), uploadEncryptedBlob: vi.fn() }));
vi.mock('@/utils/readFileBytes', () => ({ readFileBytes: vi.fn() }));
vi.mock('@/utils/platform', () => ({ isRunningOnMac: false }));
vi.mock('@/config', () => ({ config: {} }));
vi.mock('@/track', () => ({
    initializeTracking: vi.fn(),
    trackGitHubConnected: vi.fn(),
    trackMessageSent: vi.fn(),
    tracking: null,
    trackPaywallCancelled: vi.fn(),
    trackPaywallError: vi.fn(),
    trackPaywallPresented: vi.fn(),
    trackPaywallPurchased: vi.fn(),
    trackPaywallRestored: vi.fn(),
}));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/realtime/hooks/voiceHooks', () => ({
    voiceHooks: {
        onSessionOffline: vi.fn(),
        onSessionOnline: vi.fn(),
        onPermissionRequested: vi.fn(),
        onMessages: vi.fn(),
        onReady: vi.fn(),
        onSessionFocus: vi.fn(),
    },
}));
vi.mock('react-native', () => ({
    AppState: { currentState: 'active', addEventListener: vi.fn() },
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web },
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('expo-notifications', () => ({}));
vi.mock('expo', () => ({}));
vi.mock('expo-modules-core', () => ({ Platform: { OS: 'web' }, requireNativeModule: () => ({}), requireOptionalNativeModule: () => ({}) }));
vi.mock('@/realtime/RealtimeSession', () => ({ getCurrentRealtimeSessionId: () => null, getVoiceSession: () => null }));
vi.mock('@/components/tools/knownTools', () => ({ isMutableTool: () => false }));
vi.mock('expo-crypto', () => ({ randomUUID: vi.fn(() => 'test-uuid') }));
vi.mock('expo-secure-store', () => ({
    getItemAsync: vi.fn(),
    setItemAsync: vi.fn(),
    deleteItemAsync: vi.fn(),
}));


import { sync } from './sync';
import { storage } from './storage';
import { Encryption } from './encryption/encryption';
import { EncryptionCache } from './encryption/encryptionCache';
import * as sessionFallbackTitle from './sessionFallbackTitle';
import { Platform } from 'react-native';
import { fetchSessionChanges } from './apiSessionChanges';
import { loadSessionWarmCache, saveSessionWarmSnapshots } from './sessionWarmCache';

vi.mock('./apiSessionChanges', () => ({ fetchSessionChanges: vi.fn() }));

const subject = sync as any;
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}
function snapshot(overrides: Partial<ApiSessionSnapshot> = {}): ApiSessionSnapshot {
    return { id: 'writer-session', seq: 2, metadata: 'AA==', metadataVersion: 1,
        agentState: null, agentStateVersion: 0, dataEncryptionKey: null,
        active: false, activeAt: 10, createdAt: 1, updatedAt: 10, ...overrides };
}
function envelope(body: object, seq = 9000, createdAt = 20) {
    return { id: 'synthetic-event', seq, createdAt, body };
}
function encryption() {
    const value = Object.create(Encryption.prototype) as any;
    value.sessionEncryptions = new Map();
    value.sessionBlobKeys = new Map();
    value.cache = new EncryptionCache();
    value.masterBlobKey = new Uint8Array(32);
    value.openEncryption = async () => ({
        decrypt: async () => [{ path: 'synthetic-directory', host: 'synthetic-host', summary: { text: 'synthetic-title', updatedAt: 1 } }],
        encrypt: async () => [new Uint8Array([0])],
    });
    return value as Encryption;
}
beforeEach(() => {
    vi.clearAllMocks();
    mocks.enroll.mockResolvedValue(undefined);
    Object.assign(Platform, { OS: 'web' });
    subject.credentials = { token: 'synthetic-auth' };
    subject.encryption = encryption();
    storage.setState({ sessions: {}, sessionMessages: {}, currentViewingSessionId: null });
    subject.sessionMutationGeneration = 0;
    subject.sessionMutationGenerations.clear();
    subject.sessionDeletionMutationGenerations.clear();
    subject.inFlightSessionRefreshes.clear();
    subject.sessionHydrations?.clear();
    subject.sessionEventCursors?.clear();
    subject.pendingOutbox.clear();
    subject.userActivityWrites.clear();
    subject.continuationContextCleanups.clear();
    subject.localSendPreparations.clear();
    mocks.updateMetadata.mockImplementation(async (_id, metadata, version, _encryption, update, _retries, assertCurrent) => {
        assertCurrent?.();
        return { metadata: update(metadata), version: version + 1 };
    });
    subject.pendingSettings = {};
    subject.pendingSidebarOrganizationBase = null;
    subject.sessionMessageLoadGate = new SessionMessageLoadGate();
    subject.sessionMessageRetention = new SessionMessageRetention(3);
    subject.sessionMessageFrontiers.clear();
    subject.sessionCachedMessageSeqs.clear();
    subject.historyWindows.clear();
    subject.historyWindowLoads.clear();
    subject.localHistory = null;
    subject.nativeHistoryCursor = undefined;
    subject.changesInFlight = null;
    subject.sessionWarmCacheAccountKey = null;
    vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'unsupported' });
    subject.sessionsSync = { awaitQueue: async () => undefined };
    mocks.fetchSnapshot.mockResolvedValue(snapshot());
    mocks.apiRequest.mockResolvedValue({ ok: true, json: async () => ({ messages: [], hasMore: false }) });
    // These writer-composition cases inject authoritative metadata directly into
    // the store. Keep that authority seam stable; the fresh-read cases below
    // restore the real HTTP/decryption path to exercise the conversation gate.
    vi.spyOn(sync, 'refreshConversationSession').mockImplementation(async id => !!storage.getState().sessions[id]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Antigravity send on a stopped session', () => {
    it.each(['archive-text', 'rebind-text', 'rebind-option', 'archive-option', 'legacy-option'])(
        'keeps the answer uncommitted after %s', async scenario => {
            const id = 'writer-session';
            await sync.ensureSessionHydrated(id);
            const session = storage.getState().sessions[id];
            Object.assign(session.metadata!, { flavor: 'antigravity', hostPid: 8919, machineId: 'original-machine',
                antigravitySessionId: scenario === 'legacy-option' ? undefined : '9c7c755b-04df-46ef-9698-aa62d4e848f3' });
            const originalMachines = storage.getState().machines;
            storage.setState({ machines: { 'original-machine': { id: 'original-machine', active: true,
                metadata: { antigravityResume: 1 } } as any } });
            const resume = vi.spyOn(await import('./ops'), 'machineResumeSession').mockResolvedValue({ type: 'success', sessionId: id });
            vi.mocked(sync.refreshConversationSession).mockImplementation(async () => {
                if (resume.mock.calls.length) {
                    if (scenario.startsWith('archive')) session.metadata!.lifecycleState = 'archiveRequested';
                    else session.metadata!.antigravitySessionId = '0ac32ea2-cb71-447a-816b-c6c01670aa19';
                    session.metadataVersion++;
                }
                return true;
            });
            mocks.apiRequest.mockClear();
            try {
                await expect(sync.sendMessage(id, 'answer', scenario.endsWith('option')
                    ? { source: 'option', optionResponseKey: 'wire-block:3' } : { deferSending: true })).rejects.toThrow('unavailable');
                expect(resume).toHaveBeenCalledTimes(scenario === 'legacy-option' ? 0 : 1);
                expect(mocks.apiRequest).not.toHaveBeenCalled();
                expect(subject.pendingOutbox.has(id)).toBe(false);
            } finally { storage.setState({ machines: originalMachines }); }
        });

    it('waits for the original worker before writing to the outbox and refuses a substituted session', async () => {
        const id = 'writer-session';
        await sync.ensureSessionHydrated(id);
        const session = storage.getState().sessions[id];
        Object.assign(session.metadata!, { flavor: 'antigravity', hostPid: 8919, machineId: 'original-machine',
            antigravitySessionId: '9c7c755b-04df-46ef-9698-aa62d4e848f3' });
        const originalMachines = storage.getState().machines;
        storage.setState({ machines: { 'original-machine': { id: 'original-machine', active: true,
            metadata: { antigravityResume: 1 } } as any } });
        const ops = await import('./ops');
        const worker = deferred<{ type: 'success'; sessionId: string }>();
        const resume = vi.spyOn(ops, 'machineResumeSession').mockReturnValueOnce(worker.promise)
            .mockResolvedValueOnce({ type: 'success', sessionId: id });
        try {
            const sending = sync.sendMessage(id, 'answer', { deferSending: true });
            await vi.waitFor(() => expect(resume).toHaveBeenCalledWith(expect.objectContaining({
                sessionId: id, machineId: 'original-machine', agent: 'antigravity', expectedWorkerPid: 8919,
            })));
            expect(subject.pendingOutbox.has(id)).toBe(false);
            worker.resolve({ type: 'success', sessionId: 'different' });
            await expect(sending).rejects.toThrow('id-changed');
            expect(subject.pendingOutbox.has(id)).toBe(false);
            const receipt = await sync.sendMessage(id, 'answer', { deferSending: true });
            expect(receipt.sessionId).toBe(id);
            expect(resume).toHaveBeenCalledTimes(2);
        } finally { storage.setState({ machines: originalMachines }); }
    });
});

describe('independent final conversation authority reads', () => {
    async function linkedSend() {
        await sync.ensureSessionHydrated('writer-session');
        const target = storage.getState().sessions['writer-session'];
        const metadata = { ...target.metadata!, machineId: 'machine', path: '/project', flavor: 'codex' };
        storage.getState().applySessions([
            { ...target, id: 'writer-root', metadata: { ...metadata, conversationActiveSessionId: 'writer-source',
                conversationSwitch: { id: 'switch-request', sourceSessionId: 'writer-source', targetSessionId: 'writer-session' } } },
            { ...target, id: 'writer-source', metadata: { ...metadata, conversationRootSessionId: 'writer-root', continuationOfSessionId: 'writer-root' } },
            { ...target, metadata: { ...metadata, conversationRootSessionId: 'writer-root', continuationOfSessionId: 'writer-source' } },
        ]);
        return () => subject.sendMessageWithContext('writer-session', 'Synthetic independent authority reads', {
            deferSending: true, conversationSwitchRequestId: 'switch-request', modeMeta: { permissionMode: 'yolo', permissionModeExplicit: true },
        }, { session: storage.getState().sessions['writer-session'], settings: storage.getState().settings });
    }
    it('starts both final fresh reads before either completes and commits only after both succeed', async () => {
        const send = await linkedSend(), started = deferred<void>(), root = deferred<boolean>(), target = deferred<boolean>();
        const reads: string[] = [];
        vi.mocked(sync.refreshConversationSession).mockImplementation(id => {
            reads.push(id); started.resolve(); return id === 'writer-root' ? root.promise : target.promise;
        });
        const sending = send(); await started.promise;
        try {
            expect(reads).toEqual(['writer-root', 'writer-session']);
            root.resolve(true); for (let index = 0; index < 8; index++) await Promise.resolve();
            expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        } finally { root.resolve(true); target.resolve(true); await sending; }
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(1); expect(mocks.apiRequest).not.toHaveBeenCalled();
    });
    it.each(['writer-root', 'writer-session'])('rejects the whole sealed input when the final %s read fails', async unavailable => {
        const send = await linkedSend(); const reads: string[] = [];
        vi.mocked(sync.refreshConversationSession).mockImplementation(async id => { reads.push(id); return id !== unavailable; });
        await expect(send()).rejects.toThrow();
        expect(reads).toEqual(['writer-root', 'writer-session']);
        expect(subject.pendingOutbox.has('writer-session')).toBe(false); expect(mocks.apiRequest).not.toHaveBeenCalled();
    });
});

describe('question replies wait for a committed user row', () => {
    const id = 'writer-session';
    const options = { source: 'option', optionResponseKey: 'wire-block:3' } as const;
    const ack = { id: 'server-id', localId: 'option:wire-block:3', seq: 3, createdAt: 123, updatedAt: 123 };
    const accepted = { ok: true, status: 200, json: async () => ({ messages: [ack] }) };
    const stale = { ok: false, status: 409, json: async () => ({ error: 'conversation-write-fence-stale', messages: [] }) };
    const bodies = () => mocks.apiRequest.mock.calls.map(([, init]) => JSON.parse(init.body).messages[0]);
    beforeEach(async () => {
        await sync.ensureSessionHydrated(id);
        mocks.apiRequest.mockClear();
    });

    it.each(['web', 'android'])('on %s does not project, acknowledge or let reconnect post a held option', async platform => {
        Object.assign(Platform, { OS: platform });
        const started = deferred<void>(), release = deferred<void>();
        mocks.apiRequest.mockImplementationOnce(async () => { started.resolve(); await release.promise; return accepted; });
        const advance = vi.fn();
        const enqueue = vi.spyOn(subject, 'enqueueMessages');
        const answer = sync.sendMessage(id, 'A', options).then(advance);
        await started.promise;
        try {
            await subject.flushOutbox(id);
            expect(advance).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
            expect(mocks.updateMetadata).not.toHaveBeenCalled();
            expect(subject.pendingOutbox.has(id)).toBe(false);
            expect(mocks.apiRequest).toHaveBeenCalledOnce();
        } finally { release.resolve(); await answer; }
        expect(advance).toHaveBeenCalledOnce();
    });

    it('refreshes once on explicit zero-write conflict, retaining localId and exact ciphertext', async () => {
        const initial = storage.getState().sessions[id].metadataVersion;
        mocks.apiRequest.mockImplementationOnce(async () => {
            vi.mocked(sync.refreshConversationSession).mockImplementationOnce(async () => {
                storage.getState().sessions[id].metadataVersion++;
                return true;
            });
            return stale;
        }).mockResolvedValueOnce(accepted);
        await sync.sendMessage(id, 'A', options);
        const [first, second] = bodies();
        expect(first.conversationGuard.targetMetadataVersion).toBe(initial);
        expect(second).toEqual({ ...first, conversationGuard: {
            rootSessionId: id, rootMetadataVersion: initial + 1, targetMetadataVersion: initial + 1,
        } });
        expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    });

    it('stops after the second conflict without leaving a queued copy', async () => {
        mocks.apiRequest.mockResolvedValueOnce(stale).mockResolvedValueOnce(stale);
        await expect(sync.sendMessage(id, 'A', options)).rejects.toThrow('conversation-write-fence-stale');
        await subject.flushOutbox(id);
        expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    });

    it('refuses to retry an option after native thread replacement', async () => {
        const target = storage.getState().sessions[id];
        Object.assign(target, { active: true, presence: 'online' });
        Object.assign(target.metadata!, { flavor: 'antigravity', antigravitySessionId: '9c7c755b-04df-46ef-9698-aa62d4e848f3' });
        mocks.apiRequest.mockImplementationOnce(async () => {
            target.metadata!.antigravitySessionId = '0ac32ea2-cb71-447a-816b-c6c01670aa19';
            return stale;
        });
        await expect(sync.sendMessage(id, 'A', options)).rejects.toThrow();
        expect(mocks.apiRequest).toHaveBeenCalledOnce();
    });

    it.each(['archived', 'answered', 'switch', 'worker', 'account'])('refuses to retry a changed destination (%s)', async change => {
        mocks.apiRequest.mockImplementationOnce(async () => {
            const target = storage.getState().sessions[id];
            if (change === 'archived') target.metadata!.lifecycleState = 'archived';
            if (change === 'answered') target.metadata!.messageOptionResponses = { [options.optionResponseKey]: { status: 'dismissed', updatedAt: 3 } };
            if (change === 'switch') target.metadata!.conversationActiveSessionId = 'other';
            if (change === 'worker') target.metadata!.hostPid = 999;
            if (change === 'account') subject.encryption = encryption();
            return stale;
        });
        await expect(sync.sendMessage(id, 'A', options)).rejects.toThrow();
        expect(mocks.apiRequest).toHaveBeenCalledOnce();
    });

    it.each([
        { ...accepted, json: async () => ({ messages: [{ ...ack, localId: 'another' }] }) },
        { ...accepted, json: async () => ({ messages: [] }) },
        { ...stale, json: async () => ({ error: 'message-local-id-conflict', messages: [] }) },
        { ...stale, json: async () => ({ error: 'conversation-write-fence-stale', messages: [ack] }) },
        { ...stale, json: async () => ({ error: 'conversation-write-fence-stale' }) },
    ])('does not treat an ambiguous response as acceptance or refresh its guard %#', async response => {
        mocks.apiRequest.mockResolvedValueOnce(response);
        await expect(sync.sendMessage(id, 'A', options)).rejects.toMatchObject({ deliveryUncertain: true });
        expect(mocks.apiRequest).toHaveBeenCalledOnce();
        expect(subject.pendingOutbox.has(id)).toBe(false);
    });

    it('preserves the server deduplication key across lost ACK and explicit retry, even for edited text', async () => {
        mocks.apiRequest.mockRejectedValueOnce(new Error('lost ACK')).mockResolvedValueOnce(accepted);
        await expect(sync.sendMessage(id, 'A', options)).rejects.toMatchObject({ deliveryUncertain: true });
        expect(mocks.apiRequest).toHaveBeenCalledOnce();
        await sync.sendMessage(id, 'updated answer', options);
        expect(bodies().map(b => b.localId)).toEqual([ack.localId, ack.localId]);
    });
});

describe('real session writer composition', () => {
    it('transfers a sealed deferred first input to the daemon without allowing the normal outbox to POST or erasing its projection', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const cipher = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(cipher, 'encryptRaw').mockImplementation(async value => JSON.stringify(value));
        vi.spyOn(cipher, 'decryptRaw').mockImplementation(async value => JSON.parse(String(value)));
        const receipt = await sync.sendMessage('writer-session', 'durable first input', { deferSending: true });
        expect(await sync.awaitLocalMessageProjection('writer-session', receipt.localIds, receipt)).toBe(true);
        const projected = storage.getState().sessionMessages['writer-session'];
        mocks.apiRequest.mockClear();
        await sync.transferDeferredConversationOutbox('writer-session', receipt.transportEnvelope!);
        await subject.flushOutbox('writer-session');
        expect(mocks.apiRequest).not.toHaveBeenCalled();
        expect(storage.getState().sessionMessages['writer-session']).toBe(projected);
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
    });
    it('retires only a proven cancelled candidate input and prevents its old receipt from resurrecting that optimistic row', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const cipher = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(cipher, 'encryptRaw').mockImplementation(async value => JSON.stringify(value));
        vi.spyOn(cipher, 'decryptRaw').mockImplementation(async value => JSON.parse(String(value)));
        const receipt = await sync.sendMessage('writer-session', 'cancelled input', { deferSending: true });
        expect(await sync.awaitLocalMessageProjection('writer-session', receipt.localIds, receipt)).toBe(true);
        await sync.transferDeferredConversationOutbox('writer-session', receipt.transportEnvelope!);
        await sync.discardCancelledConversationOutbox('writer-session', receipt.transportEnvelope!);
        expect(storage.getState().sessionMessages['writer-session'].messages).toEqual([]);
        expect(await sync.awaitLocalMessageProjection('writer-session', receipt.localIds, receipt)).toBe(false);
        mocks.apiRequest.mockClear(); await subject.flushOutbox('writer-session');
        expect(mocks.apiRequest).not.toHaveBeenCalled();
    });
    it('refuses cancellation cleanup after a first input acquired actual remote delivery evidence', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const cipher = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(cipher, 'encryptRaw').mockImplementation(async value => JSON.stringify(value));
        vi.spyOn(cipher, 'decryptRaw').mockImplementation(async value => JSON.parse(String(value)));
        const receipt = await sync.sendMessage('writer-session', 'delivered input', { deferSending: true });
        expect(await sync.awaitLocalMessageProjection('writer-session', receipt.localIds, receipt)).toBe(true);
        const projected = storage.getState().sessionMessages['writer-session'];
        subject.observedLocalMessageIds.set('writer-session', new Set(receipt.localIds));
        await expect(sync.discardCancelledConversationOutbox('writer-session', receipt.transportEnvelope!)).rejects.toThrow('delivery evidence');
        expect(storage.getState().sessionMessages['writer-session']).toBe(projected);
    });
    it('enrolls an existing converted conversation before an ordinary active-member send and fails closed on migration refusal', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const child = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([
            { ...child, id: 'root', metadata: { ...child.metadata!, conversationActiveSessionId: child.id } },
            { ...child, metadata: { ...child.metadata!, conversationRootSessionId: 'root', continuationOfSessionId: 'root' } },
        ]);
        mocks.enroll.mockRejectedValueOnce(new Error('upgrade-required'));
        await expect(sync.sendMessage(child.id, 'must not bypass lane enrollment')).rejects.toThrow('upgrade-required');
        expect(mocks.enroll).toHaveBeenCalledWith('root', undefined);
        expect(subject.pendingOutbox.size).toBe(0);
    });
    it.each([undefined, 'wrong-request', 'reserved-request'])(
        'admits a reserved candidate only with its matching handoff request (%s)', async requestId => {
            await sync.ensureSessionHydrated('writer-session');
            const candidate = storage.getState().sessions['writer-session'];
            const rootId = 'conversation-root';
            storage.getState().applySessions([
                { ...candidate, id: rootId, metadata: { ...candidate.metadata!, conversationActiveSessionId: rootId,
                    conversationSwitch: { id: 'reserved-request', sourceSessionId: rootId, targetSessionId: candidate.id } } },
                { ...candidate, metadata: { ...candidate.metadata!, conversationRootSessionId: rootId, continuationOfSessionId: rootId } },
            ]);
            vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
            const sending = sync.sendMessage(candidate.id, 'First handoff input', { conversationSwitchRequestId: requestId });
            if (requestId === 'reserved-request') {
                expect((await sending).type).toBe('queued');
                expect(subject.pendingOutbox.get(candidate.id)).toHaveLength(1);
                expect(sync.refreshConversationSession).toHaveBeenCalledWith(rootId);
            } else {
                await expect(sending).rejects.toThrow();
                expect(subject.pendingOutbox.size).toBe(0);
            }
        },
    );

    it('refreshes the committed root when an older client stripped a member hint', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        const metadata = { ...source.metadata!, machineId: 'synthetic-machine' };
        const rootId = 'conversation-root';
        storage.getState().applySessions([
            { ...source, id: rootId, metadata: { ...metadata, conversationActiveSessionId: source.id } },
            { ...source, metadata: { ...metadata, continuationOfSessionId: rootId } },
        ]);
        vi.mocked(sync.refreshConversationSession).mockImplementation(async id => {
            if (id === rootId) {
                const root = storage.getState().sessions[rootId];
                storage.getState().applySessions([{ ...root, metadata: { ...root.metadata!, conversationSwitch: {
                    id: 'another-switch', sourceSessionId: source.id, targetSessionId: 'other-worker',
                } } }]);
            }
            return true;
        });
        const encrypt = vi.spyOn(subject.encryption.getSessionEncryption(source.id), 'encryptRawRecord');
        await expect(sync.sendMessage(source.id, 'Must wait for the other switch')).rejects.toThrow();
        expect(sync.refreshConversationSession).toHaveBeenCalledWith(rootId);
        expect(encrypt).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('does not send to a historical member whose hint was stripped by an older client', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        const metadata = { ...source.metadata!, machineId: 'synthetic-machine' };
        storage.getState().applySessions([
            { ...source, id: 'conversation-root', metadata: { ...metadata, conversationActiveSessionId: 'current-worker' } },
            { ...source, metadata: { ...metadata, continuationOfSessionId: 'conversation-root' } },
            { ...source, id: 'current-worker', metadata: { ...metadata, continuationOfSessionId: source.id,
                conversationRootSessionId: 'conversation-root' } },
        ]);
        const encrypt = vi.spyOn(subject.encryption.getSessionEncryption(source.id), 'encryptRawRecord');
        await expect(sync.sendMessage(source.id, 'Must not reach the old member')).rejects.toThrow();
        expect(sync.refreshConversationSession).toHaveBeenCalledWith('conversation-root');
        expect(encrypt).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('rechecks the inferred root after preparing a stripped member attachment', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        const metadata = { ...source.metadata!, machineId: 'synthetic-machine' };
        const rootId = 'conversation-root';
        storage.getState().applySessions([
            { ...source, id: rootId, metadata: { ...metadata, conversationActiveSessionId: source.id } },
            { ...source, metadata: { ...metadata, continuationOfSessionId: rootId } },
        ]);
        let rootReads = 0;
        vi.mocked(sync.refreshConversationSession).mockImplementation(async id => {
            if (id === rootId && ++rootReads === 2) {
                const root = storage.getState().sessions[rootId];
                storage.getState().applySessions([
                    { ...root, metadata: { ...root.metadata!, conversationActiveSessionId: 'current-worker' } },
                    { ...source, id: 'current-worker', metadata: { ...metadata, continuationOfSessionId: source.id,
                        conversationRootSessionId: rootId } },
                ]);
            }
            return true;
        });
        vi.spyOn(subject, 'uploadAttachmentsForSession').mockResolvedValue({ failed: 0,
            uploaded: [{ ref: 'image-ref', name: 'image.png', size: 1, width: 1, height: 1 }] });
        await expect(sync.sendMessage(source.id, 'Do not send to the old member', {
            attachments: [{ id: 'image', kind: 'image' }] as any,
        })).rejects.toThrow();
        expect(rootReads).toBe(2);
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('refuses a changed conversation owner while an attachment is being prepared', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        vi.spyOn(subject, 'uploadAttachmentsForSession').mockImplementation(async () => {
            storage.getState().applySessions([
                { ...source, metadata: { ...source.metadata!, conversationRootSessionId: 'different-root', continuationOfSessionId: 'different-root' } },
                { ...source, id: 'different-root', metadata: { ...source.metadata!, conversationActiveSessionId: source.id } },
            ]);
            return { failed: 0, uploaded: [{ ref: 'image-ref', name: 'image.png', size: 1, width: 1, height: 1 }] };
        });
        await expect(sync.sendMessage(source.id, 'Prepared for the original chat', {
            attachments: [{ id: 'image', kind: 'image' }] as any,
        })).rejects.toThrow('switched elsewhere');
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('refuses an owner change arriving during the final authority read', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        let reads = 0;
        vi.mocked(sync.refreshConversationSession).mockImplementation(async () => {
            if (++reads === 2) storage.getState().applySessions([
                { ...source, metadata: { ...source.metadata!, conversationRootSessionId: 'different-root', continuationOfSessionId: 'different-root' } },
                { ...source, id: 'different-root', metadata: { ...source.metadata!, conversationActiveSessionId: source.id } },
            ]);
            return true;
        });
        await expect(sync.sendMessage(source.id, 'Prepared for the original chat')).rejects.toThrow('switched elsewhere');
        expect(reads).toBe(2);
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('refreshes an ordinary stale source before sending after another device switches it', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        expect(source.metadata).not.toHaveProperty('conversationActiveSessionId');
        vi.mocked(sync.refreshConversationSession).mockRestore();
        const crypto = subject.encryption.getSessionEncryption('writer-session');
        // Real route hydration decrypts through a detached crypto wrapper.
        crypto.encryptor.decrypt = async () => [{ ...source.metadata!, conversationActiveSessionId: 'new-agent-session' }];
        const encrypt = vi.spyOn(crypto, 'encryptRawRecord');
        mocks.fetchSnapshot.mockResolvedValue(snapshot({ metadataVersion: 2 }));
        mocks.fetchSnapshot.mockClear(); mocks.apiRequest.mockClear();
        await expect(sync.sendMessage('writer-session', 'Must not reach the old agent')).rejects.toThrow('switched elsewhere');
        expect(mocks.fetchSnapshot).toHaveBeenCalledWith(subject.credentials, 'writer-session');
        expect(storage.getState().sessions['writer-session'].metadata?.conversationActiveSessionId).toBe('new-agent-session');
        expect(encrypt).not.toHaveBeenCalled();
        expect(mocks.apiRequest).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('rechecks fresh conversation authority after attachment upload and refuses an old executor', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const source = storage.getState().sessions['writer-session'];
        vi.mocked(sync.refreshConversationSession).mockRestore();
        const crypto = subject.encryption.getSessionEncryption('writer-session');
        crypto.encryptor.decrypt = async (records: Uint8Array[]) => records.map(bytes => ({
            ...source.metadata!, conversationActiveSessionId: bytes[0] === 2 ? 'new-agent-session' : 'writer-session',
        }));
        mocks.fetchSnapshot.mockReset()
            .mockResolvedValueOnce(snapshot({ metadataVersion: 2, metadata: 'AQ==' }))
            .mockResolvedValueOnce(snapshot({ metadataVersion: 3, metadata: 'Ag==' }));
        const uploading = deferred<any>(); const uploadStarted = deferred<void>();
        vi.spyOn(subject, 'uploadAttachmentsForSession').mockImplementation(() => { uploadStarted.resolve(); return uploading.promise; });
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        mocks.apiRequest.mockClear();
        const sending = sync.sendMessage('writer-session', 'Describe this image', { attachments: [{ id: 'image', kind: 'image' }] as any });
        await uploadStarted.promise;
        expect(subject.pendingOutbox.size).toBe(0);
        uploading.resolve({ failed: 0, uploaded: [{ ref: 'image-ref', name: 'image.png', size: 1, width: 1, height: 1 }] });
        await expect(sending).rejects.toThrow('switched elsewhere');
        expect(mocks.fetchSnapshot).toHaveBeenCalledTimes(2);
        expect(mocks.apiRequest).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('refuses a retired Personal send before encryption, outbox admission, or provider recovery', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, flavor: 'personal', codexThreadId: 'misleading-id' } }]);
        const before = JSON.stringify(storage.getState().sessionMessages['writer-session']);
        const recovery = vi.spyOn(subject.sessionSendRecovery, 'ensure');
        const enqueue = vi.spyOn(subject, 'sendMessageWithContext');
        await expect(sync.sendMessage('writer-session', 'must stay local')).rejects.toThrow('personal-agent-retired');
        expect(recovery).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
        expect(JSON.stringify(storage.getState().sessionMessages['writer-session'])).toBe(before);
    });
    it('rejects a historical Codex automatic mode before provider recovery or queue admission without rewriting it', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, flavor: 'codex' } }]);
        storage.getState().updateSessionPermissionMode('writer-session', 'safe-yolo');
        const recovery = vi.spyOn(subject.sessionSendRecovery, 'ensure');
        const enqueue = vi.spyOn(subject, 'sendMessageWithContext');
        await expect(sync.sendMessage('writer-session', 'preserve this draft')).rejects.toThrow();
        expect(recovery).not.toHaveBeenCalled(); expect(enqueue).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
        expect(storage.getState().sessions['writer-session'].permissionMode).toBe('safe-yolo');
    });
    it('holds already-pending Personal outbox bytes without sending or deleting them', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, flavor: 'personal' } }]);
        const pending = [{ localId: 'saved-request', content: 'saved-encrypted-bytes' }];
        subject.pendingOutbox.set('writer-session', pending);
        mocks.apiRequest.mockClear();
        await subject.flushOutbox('writer-session');
        expect(mocks.apiRequest).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.get('writer-session')).toBe(pending);
        expect(pending).toEqual([{ localId: 'saved-request', content: 'saved-encrypted-bytes' }]);
        expect(subject.hasPendingOutboxMessages()).toBe(false);
        subject.failPendingOutboxMessages('timeout');
        expect(subject.pendingOutbox.get('writer-session')).toBe(pending);
        expect(pending).toHaveLength(1);
    });
    it.each([{ thinkingAt: 15, expected: false }, { thinkingAt: 35, expected: true }])(
        'lets persisted completion settle only its own activity (%j)', async ({ thinkingAt, expected }) => {
            await sync.ensureSessionHydrated('writer-session');
            const current = storage.getState().sessions['writer-session'];
            storage.getState().applySessions([{ ...current, thinking: true, thinkingAt }]);
            subject.applySessions([{ ...current, thinking: true, thinkingAt, updatedAt: 40,
                agentStateVersion: 1, agentState: { requests: {}, completedRequests: {},
                    turnStatus: { status: 'completed', updatedAt: 25 } } }]);
            expect(storage.getState().sessions['writer-session'].thinking).toBe(expected);
        });

    it('expires a silent worker even when its timeout carries an older database timestamp', async () => {
        vi.useFakeTimers();
        try {
            const at = Date.now();
            const id = 'writer-session';
            const current = () => storage.getState().sessions[id];
            const beat = (activeAt: number, active = true) =>
                subject.flushActivityUpdates(new Map([[id, { active, activeAt, thinking: active }]]));
            await sync.ensureSessionHydrated(id);
            storage.getState().applySessions([{ ...current(), agentStateVersion: 4, agentState: {
                requests: {}, completedRequests: {}, turnStatus: { status: 'running', updatedAt: at, turnId: 'original' },
            } }]);
            beat(at);
            vi.advanceTimersByTime(90_000);
            beat(at + 90_000);
            beat(at + 70_000, false); // old disconnect cannot cut off a live replacement
            vi.advanceTimersByTime(90_000);
            expect(current().presence).toBe('online');
            // Local changes and an older HTTP header must not renew the heartbeat.
            await subject.writeSessionSnapshots(async () => [snapshot({ active: true,
                activeAt: at + 70_000, updatedAt: at + 180_000, metadataVersion: 2 })]);
            expect(current()).toMatchObject({ activeAt: at + 90_000, thinking: true, metadataVersion: 2 });
            vi.advanceTimersByTime(30_001);
            expect(current()).toMatchObject({ presence: at + 90_000, active: false, thinking: false,
                agentState: { turnStatus: { status: 'running', turnId: 'original' } } });
            beat(at + 90_000);
            expect(current().presence).not.toBe('online');
            beat(Date.now());
            expect(current().presence).toBe('online');
            beat(Date.now(), false);
            expect(current().presence).not.toBe('online');
        } finally { vi.useRealTimers(); }
    });

    it('restores history without letting disk snapshots reconnect or disconnect a worker', async () => {
        const id = 'writer-session';
        const at = Date.now();
        const cached = () => subject.writeSessionSnapshots(async () => ({ cached: [snapshot({ active: true,
            activeAt: at, updatedAt: at })] }));
        await cached();
        expect(storage.getState().sessions[id]).toMatchObject({ active: false, presence: at });
        subject.flushActivityUpdates(new Map([[id, { active: true, activeAt: at + 1, thinking: true }]]));
        await cached();
        expect(storage.getState().sessions[id]).toMatchObject({ active: true, presence: 'online', thinking: true });
        await subject.writeSessionSnapshots(async () => [snapshot({ active: false, activeAt: at + 1, updatedAt: at - 1 })]);
        expect(storage.getState().sessions[id]).toMatchObject({ active: false, presence: at + 1, thinking: false });
        await subject.writeSessionSnapshots(async () => [snapshot({ active: true, activeAt: at + 1, updatedAt: at + 2 })]);
        expect(storage.getState().sessions[id].presence).not.toBe('online');
    });

    it('fences a delayed online response from the disconnected transport and expires on foreground', async () => {
        vi.useFakeTimers();
        try {
            const at = Date.now();
            const id = 'writer-session';
            const response = deferred<ApiSessionSnapshot[]>();
            const write = subject.writeSessionSnapshots(() => response.promise);
            subject.resetPresence();
            response.resolve([snapshot({ active: true, activeAt: at })]);
            await write;
            expect(storage.getState().sessions[id].presence).toBe(at);
            subject.flushActivityUpdates(new Map([[id, { active: true, activeAt: at + 1, thinking: true }]]));
            expect(storage.getState().sessions[id].presence).toBe('online');
            vi.setSystemTime(at + 130_000);
            subject.expireOverduePresence();
            expect(storage.getState().sessions[id].presence).toBe(at + 1);
            expect(subject.presenceDeadlines.has(id)).toBe(false);
        } finally { vi.useRealTimers(); }
    });

    it('rejects stale running activity after completion but permits a later turn', async () => {
        await sync.ensureSessionHydrated('writer-session');
        storage.getState().applySessions([{ ...storage.getState().sessions['writer-session'],
            thinking: false, thinkingAt: 15,
            agentState: { requests: {}, completedRequests: {}, turnStatus: { status: 'completed', updatedAt: 25 } } }]);
        subject.flushActivityUpdates(new Map([['writer-session', { active: true, activeAt: 20, thinking: true }]]));
        expect(storage.getState().sessions['writer-session'].thinking).toBe(false);
        subject.flushActivityUpdates(new Map([['writer-session', { active: true, activeAt: 35, thinking: true }]]));
        expect(storage.getState().sessions['writer-session'].thinking).toBe(true);
        subject.flushActivityUpdates(new Map([['writer-session', { active: true, activeAt: 30, thinking: false }]]));
        expect(storage.getState().sessions['writer-session'].thinking).toBe(true);
    });

    it.each([
        { eventTime: 25, thinkingAt: 15, subagent: undefined, expected: false },
        { eventTime: 15, thinkingAt: 25, subagent: undefined, expected: true },
        { eventTime: 25, thinkingAt: 15, subagent: 'child', expected: true },
    ])('applies canonical turn completion without replaying history (%j)', async ({ eventTime, thinkingAt, subagent, expected }) => {
        await sync.ensureSessionHydrated('writer-session');
        storage.getState().applySessions([{ ...storage.getState().sessions['writer-session'], thinking: true, thinkingAt }]);
        subject.historyWindows.set('writer-session', { isAtLatest: false });
        const crypto = subject.encryption.getSessionEncryption('writer-session') as any;
        crypto.encryptor.decrypt = async () => [{ role: 'session', content: {
            id: 'terminal', time: eventTime, role: 'agent', turn: 'turn-one',
            ...(subagent ? { subagent } : {}), ev: { t: 'turn-end', status: 'completed' },
        } }];
        await subject.handleUpdate(envelope({ t: 'new-message', sid: 'writer-session', message: {
            id: 'terminal-wire', seq: 3, localId: null, createdAt: 40, updatedAt: 40,
            content: { t: 'encrypted', c: 'AA==' },
        } }, 9001, 40));
        expect(storage.getState().sessions['writer-session'].thinking).toBe(expected);
    });

    it('does not restore captured running state when completion decryption finishes late', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const initial = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...initial, thinking: true, thinkingAt: 15 }]);
        const gate = deferred<any[]>();
        const started = deferred<void>();
        const crypto = subject.encryption.getSessionEncryption('writer-session') as any;
        crypto.encryptor.decrypt = async () => { started.resolve(); return gate.promise; };
        const pending = subject.handleUpdate(envelope({ t: 'update-session', id: 'writer-session',
            agentState: { version: 1, value: 'AA==' } }, 9001, 30));
        await started.promise;
        // A newer activity/terminal receipt arrives while the state decrypts.
        storage.getState().applySessions([{ ...storage.getState().sessions['writer-session'],
            thinking: false, thinkingAt: 25 }]);
        gate.resolve([{ requests: {}, completedRequests: {}, turnStatus: { status: 'completed', updatedAt: 25 } }]);
        await pending;
        expect(storage.getState().sessions['writer-session']).toMatchObject({ thinking: false, thinkingAt: 25,
            agentState: { turnStatus: { status: 'completed' } } });
    });

    it('resolves a cached deleted session as not-found and evicts its warm snapshot', async () => {
        subject.sessionWarmCacheAccountKey = 'https://test|deleted-route';
        await sync.ensureSessionHydrated('writer-session');
        saveSessionWarmSnapshots(subject.sessionWarmCacheAccountKey, [snapshot()]);
        mocks.apiRequest.mockResolvedValue({ ok: false, status: 404 });

        expect(await sync.openSession('writer-session')).toBe('not-found');
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
        expect(subject.encryption.getSessionEncryption('writer-session')).toBeNull();
        expect(loadSessionWarmCache(subject.sessionWarmCacheAccountKey).snapshots).toEqual([]);
        expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    });

    it.each([401, 500])('retains a cached session after a transient or authentication error (%s)', async status => {
        await sync.ensureSessionHydrated('writer-session');
        mocks.apiRequest.mockResolvedValue({ ok: false, status });
        await expect(sync.openSession('writer-session')).rejects.toThrow(String(status));
        expect(storage.getState().sessions['writer-session']).toBeDefined();
    });

    it('does not let an abandoned route 404 delete a newer route', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const response = deferred<any>();
        mocks.apiRequest.mockReturnValueOnce(response.promise);
        const old = sync.openSession('writer-session');
        const abandoned = expect(old).rejects.toThrow('Session route abandoned');
        expect(await sync.openSession('writer-session')).toBe('ready');
        response.resolve({ ok: false, status: 404 });
        await abandoned;
        expect(storage.getState().sessions['writer-session']).toBeDefined();
    });

    it('reconciles missed native deletes across pages even when the ordinary list omits old sessions', async () => {
        Object.assign(Platform, { OS: 'android' });
        subject.sessionWarmCacheAccountKey = 'https://test|native-delete';
        await sync.ensureSessionHydrated('writer-session');
        saveSessionWarmSnapshots(subject.sessionWarmCacheAccountKey, [snapshot()]);
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ sessions: [] }) })));
        vi.mocked(fetchSessionChanges)
            .mockResolvedValueOnce({ kind: 'page', changes: [], nextCursor: 'page-1', hasMore: true })
            .mockResolvedValueOnce({ kind: 'page', changes: [{ sessionId: 'writer-session', revision: '2', deleted: true,
                lastMessageSeq: 2, metadataVersion: 1, agentStateVersion: 0 }], nextCursor: 'page-2', hasMore: false });

        await subject.fetchSessions();
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
        expect(loadSessionWarmCache(subject.sessionWarmCacheAccountKey).snapshots).toEqual([]);
        vi.mocked(fetchSessionChanges).mockResolvedValueOnce({ kind: 'page', changes: [], nextCursor: 'page-2', hasMore: false });
        await subject.reconcileHistory();
        expect(vi.mocked(fetchSessionChanges).mock.calls.map(call => call[1])).toEqual([undefined, 'page-1', 'page-2']);
        expect(mocks.apiRequest).not.toHaveBeenCalled();
    });

    it('runs native deletion reconciliation at the deferred interactive opportunity', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        mocks.fetchActive.mockResolvedValue([]);
        mocks.fetchPage.mockResolvedValue({ sessions: [], nextCursor: null, hasNext: false });
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [{
            sessionId: 'writer-session', revision: '2', deleted: true,
            lastMessageSeq: 2, metadataVersion: 1, agentStateVersion: 0,
        }], nextCursor: 'deleted', hasMore: false });
        let idle!: () => void;
        vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; return 1; });
        vi.stubGlobal('cancelIdleCallback', vi.fn());
        await sync.bootstrapSessions();
        const scheduled = sync.sessionRouteBecameInteractive();
        expect(storage.getState().sessions['writer-session']).toBeDefined();
        idle();
        await scheduled;
        await subject.changesInFlight;
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
        expect(subject.nativeHistoryCursor).toBe('deleted');
    });

    it('reconciles native deletions after a failed automatic history page is manually retried', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        mocks.fetchActive.mockResolvedValue([]);
        mocks.fetchPage.mockRejectedValueOnce(new Error('history offline'))
            .mockResolvedValue({ sessions: [], nextCursor: null, hasNext: false });
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [{
            sessionId: 'writer-session', revision: '2', deleted: true,
            lastMessageSeq: 2, metadataVersion: 1, agentStateVersion: 0,
        }], nextCursor: 'retried-delete', hasMore: false });
        let idle!: () => void;
        vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; return 1; });
        vi.stubGlobal('cancelIdleCallback', vi.fn());
        await sync.bootstrapSessions();
        const scheduled = sync.sessionRouteBecameInteractive();
        idle();
        await scheduled;
        expect(storage.getState().sessions['writer-session']).toBeDefined();
        await sync.loadNextSessionHistoryPage();
        await subject.changesInFlight;
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
        expect(subject.nativeHistoryCursor).toBe('retried-delete');
    });

    it('keeps native history absent from a page, and only removes it after a point lookup confirms 404', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [], nextCursor: 'empty', hasMore: false });
        await subject.reconcileHistory();
        expect(storage.getState().sessions['writer-session']).toBeDefined();
        subject.nativeHistoryCursor = undefined;
        mocks.fetchSnapshot.mockResolvedValue(null);
        await subject.reconcileHistory();
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
    });

    it('does not apply an old native reconciliation after switching accounts', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        const page = deferred<any>();
        vi.mocked(fetchSessionChanges).mockReturnValue(page.promise);
        const pending = subject.reconcileHistory();
        subject.encryption = encryption();
        await sync.ensureSessionHydrated('writer-session');
        page.resolve({ kind: 'page', changes: [{ sessionId: 'writer-session', revision: '2', deleted: true,
            lastMessageSeq: 2, metadataVersion: 1, agentStateVersion: 0 }], nextCursor: 'foreign', hasMore: false });
        await pending;
        expect(storage.getState().sessions['writer-session']).toBeDefined();
        expect(subject.nativeHistoryCursor).toBeUndefined();
    });

    it('refreshes an archived native session outside the recent list without removing its history', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        current.encryptor.decrypt = async () => [{ path: 'synthetic-directory', host: 'synthetic-host', lifecycleState: 'archived' }];
        mocks.fetchSnapshot.mockResolvedValue(snapshot({ metadataVersion: 2 }));
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [{ sessionId: 'writer-session', revision: '2', deleted: false,
            lastMessageSeq: 2, metadataVersion: 2, agentStateVersion: 0 }], nextCursor: 'archived', hasMore: false });
        await subject.reconcileHistory();
        expect(storage.getState().sessions['writer-session'].metadata?.lifecycleState).toBe('archived');
        expect(mocks.apiRequest).not.toHaveBeenCalled();
    });

    it('does not advance a native cursor past a failed refresh and replays it on retry', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        subject.nativeHistoryCursor = 'previous';
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [{ sessionId: 'writer-session', revision: '2', deleted: false,
            lastMessageSeq: 2, metadataVersion: 2, agentStateVersion: 0 }], nextCursor: 'next', hasMore: false });
        mocks.fetchSnapshot.mockRejectedValueOnce(new Error('offline'));
        await expect(subject.reconcileHistory()).rejects.toThrow('offline');
        expect(subject.nativeHistoryCursor).toBe('previous');
        mocks.fetchSnapshot.mockResolvedValue(snapshot({ metadataVersion: 2 }));
        await subject.reconcileHistory();
        expect(storage.getState().sessions['writer-session'].metadataVersion).toBe(2);
        expect(subject.nativeHistoryCursor).toBe('next');
    });

    it('replays a reset native cursor without treating absent IDs as deletion', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        subject.nativeHistoryCursor = 'expired';
        vi.mocked(fetchSessionChanges)
            .mockResolvedValueOnce({ kind: 'reset' })
            .mockResolvedValueOnce({ kind: 'page', changes: [], nextCursor: 'reset', hasMore: false });
        await subject.reconcileHistory();
        expect(storage.getState().sessions['writer-session']).toBeDefined();
        expect(vi.mocked(fetchSessionChanges).mock.calls.map(call => call[1])).toEqual(['expired', undefined]);
        expect(subject.nativeHistoryCursor).toBe('reset');
    });

    it('retains the native cursor when a changed snapshot cannot be decrypted', async () => {
        Object.assign(Platform, { OS: 'android' });
        await sync.ensureSessionHydrated('writer-session');
        subject.nativeHistoryCursor = 'previous';
        vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes: [{ sessionId: 'writer-session', revision: '2', deleted: false,
            lastMessageSeq: 2, metadataVersion: 2, agentStateVersion: 0 }], nextCursor: 'next', hasMore: false });
        vi.spyOn(subject.encryption, 'decryptEncryptionKey').mockResolvedValue(null);
        mocks.fetchSnapshot.mockResolvedValue(snapshot({ metadataVersion: 2, dataEncryptionKey: 'unreadable' }));
        await expect(subject.reconcileHistory()).rejects.toThrow('snapshot');
        expect(subject.nativeHistoryCursor).toBe('previous');
        expect(storage.getState().sessions['writer-session'].metadataVersion).toBe(1);
    });

    it('publishes a decrypted page in three bounded store updates and skips the unchanged replay', async () => {
        const rows = Array.from({ length: 25 }, (_, index) => snapshot({ id: `store-batch-${index}` }));
        const publications: number[] = [];
        const unsubscribe = storage.subscribe((state, previous) => {
            if (state.sessionsData === previous.sessionsData) return;
            publications.push(Object.keys(state.sessions).length);
            for (const id of Object.keys(state.sessions)) expect(subject.encryption.getSessionEncryption(id)).not.toBeNull();
        });
        let between = 0;
        const timer = setTimeout(() => { between = Object.keys(storage.getState().sessions).length; }, 0);
        try {
            await subject.writeSessionSnapshots(async () => ({ cached: rows }));
            expect(publications).toEqual([10, 20, 25]);
            expect(between).toBe(10);
            expect(Object.keys(storage.getState().sessions)).toHaveLength(25);
            await subject.writeSessionSnapshots(async () => ({ cached: rows }));
            expect(publications).toEqual([10, 20, 25]);
        } finally { clearTimeout(timer); unsubscribe(); }
    });

    it('restores large local-history archives newest-first with larger tail commit batches while still yielding between 10-row decrypt chunks', async () => {
        globalThis.indexedDB = new IDBFactory();
        globalThis.IDBKeyRange = IDBKeyRange;
        subject.sessionWarmCacheAccountKey = 'large-history-account';
        const seeded = (await openLocalHistory('large-history-account'))!;
        const total = 260;
        // Seed in ascending updatedAt order so sorting newest-first is observable.
        const allRows = Array.from({ length: total }, (_, index) =>
            snapshot({ id: `hist-${String(index).padStart(3, '0')}`, updatedAt: 1000 + index, activeAt: 1000 + index }),
        );
        await seeded.writeSnapshots(allRows);
        seeded.close();

        const publications: number[] = [];
        let firstBatchIds: string[] = [];
        const unsubscribe = storage.subscribe((state, previous) => {
            if (state.sessionsData === previous.sessionsData) return;
            const ids = Object.keys(state.sessions);
            if (publications.length === 0) firstBatchIds = ids;
            publications.push(ids.length);
        });

        try {
            await subject.initializeLocalHistory();
            // Wait for background local-history hydration to complete all 260 rows.
            const deadline = Date.now() + 5000;
            while (Object.keys(storage.getState().sessions).length < total && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 10));
            }
            expect(Object.keys(storage.getState().sessions)).toHaveLength(total);
            // First 50 newest sessions commit in 10-row batches; remaining 210 commit in 200 + 10 = 2 tail batches (total 7 publications instead of 26).
            expect(publications).toEqual([10, 20, 30, 40, 50, 250, 260]);
            // First batch must contain the newest sessions (250..259), not the oldest (000..009).
            expect(firstBatchIds).toContain('hist-259');
            expect(firstBatchIds).not.toContain('hist-000');
        } finally {
            unsubscribe();
            subject.localHistory?.close();
            subject.localHistory = null;
        }
    });

    it('does not publish unchanged foreground snapshots to sidebar subscribers', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const existing = storage.getState().sessions['writer-session'];
        const publish = vi.spyOn(storage.getState(), 'applySessions');
        const sessionsData = storage.getState().sessionsData;
        for (let index = 0; index < 150; index++) subject.applySessions([existing], { replace: false });
        expect(publish).not.toHaveBeenCalled();
        expect(storage.getState().sessionsData).toBe(sessionsData);
        subject.applySessions([], { replace: true });
        expect(publish).toHaveBeenCalledOnce();
        expect(storage.getState().sessions['writer-session']).toBeUndefined();
    });

    it('keeps a historical send stable through ACK and includes its accepted ciphertext after explicit latest navigation', async () => {
        globalThis.indexedDB = new IDBFactory(); globalThis.IDBKeyRange = IDBKeyRange;
        await sync.ensureSessionHydrated('writer-session');
        const sessionEncryption = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(sessionEncryption, 'encryptRawRecord').mockImplementation(async value => JSON.stringify(value));
        vi.spyOn(sessionEncryption, 'createDetached').mockReturnValue({ decryptMessages: async (rows: any[]) => rows.map(row => ({
            ...row, content: JSON.parse(row.content.c),
        })) });
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const history = (await openLocalHistory('server|historical-send'))!; subject.localHistory = history;
        const old = { id: 'old-wire', seq: 1, localId: null, createdAt: 1, updatedAt: 1,
            content: { t: 'encrypted' as const, c: JSON.stringify({ role: 'user', content: { type: 'text', text: 'old reading' } }) } };
        await history.commitPage('writer-session', { direction: 'older', boundary: 2, messages: [old], hasMore: false });
        const lease = subject.sessionMessageLoadGate.enter('writer-session');
        await subject.applyHistoryWindow('writer-session', await history.readWindow('writer-session', { anchorSeq: 1 }), subject.sessionMessageLoadGate.begin(lease));
        const historicalRows = storage.getState().sessionMessages['writer-session'].messages;
        const receipt = await sync.sendMessage('writer-session', 'accepted while reading');
        expect(receipt.type).toBe('queued');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [{ id: 'accepted-wire', seq: 2,
            localId: receipt.localIds[0], createdAt: 2, updatedAt: 2 }] }) });
        await subject.flushOutbox('writer-session');
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        expect(storage.getState().sessions['writer-session'].lastMessageAt).toBe(2);
        expect(storage.getState().sessionMessages['writer-session'].messages).toBe(historicalRows);
        expect(subject.historyWindows.get('writer-session').newestSeq).toBe(1);
        const accepted = (await history.readWindow('writer-session', { anchorSeq: 2 }))?.messages.find(row => row.id === 'accepted-wire');
        expect(accepted).toBeDefined();
        // No certified tail existed in the historical-only archive. A real
        // latest-page response must include the server's accepted record.
        mocks.apiRequest.mockImplementation(async (url: string) => ({ ok: true, json: async () => ({
            messages: url.includes('before_seq=') ? [old, accepted] : [], hasMore: false,
        }) }));
        await sync.jumpToLatestMessages('writer-session');
        expect(storage.getState().sessionMessages['writer-session'].isAtLatest).toBe(true);
        expect(storage.getState().sessionMessages['writer-session'].messages.some(row => row.kind === 'user-text' && row.text === 'accepted while reading')).toBe(true);
        expect(subject.historyWindows.get('writer-session').messages.some((row: any) => row.id === 'accepted-wire')).toBe(true);
        history.close();
    });
    it('queues a historical send without inserting current-turn rows into the reading window', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const enqueue = vi.spyOn(subject, 'enqueueMessages');
        subject.historyWindows.set('writer-session', { messages: [], isAtLatest: false });
        storage.setState({ sessionMessages: { 'writer-session': { messages: [], isAtLatest: false } as any } });
        expect((await sync.sendMessage('writer-session', 'new turn from historical reading')).type).toBe('queued');
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(1);
        expect(enqueue).not.toHaveBeenCalled();
        expect(storage.getState().sessionMessages['writer-session']).toMatchObject({ isAtLatest: false, hasMoreNewer: true });
    });

    it('invalidates native decoded attachments on session deletion even without IndexedDB', async () => {
        await sync.ensureSessionHydrated('writer-session');
        subject.localHistory = null; subject.sessionWarmCacheAccountKey = 'https://test|account';
        const invalidated = vi.fn(); const unsubscribe = subscribeLocalHistoryInvalidation(invalidated);
        sync.removeSessionLocally('writer-session');
        expect(invalidated).toHaveBeenCalledWith({ scope: 'https://test|account', sessionId: 'writer-session', kind: 'session-deleted' });
        unsubscribe();
    });

    it('removes the deleted session from synced List and Tag assignments', async () => {
        vi.spyOn(subject.settingsSync, 'invalidate').mockImplementation(() => undefined);
        const settings = storage.getState().settings;
        storage.setState({
            settings: {
                ...settings,
                sidebarOrganization: {
                    lists: [],
                    tags: [{ id: 'product', name: 'product', color: 'green', createdAt: 1 }],
                    sessions: {
                        'writer-session': { listId: null, tagIds: ['product'] },
                        'kept-session': { listId: null, tagIds: ['product'] },
                    },
                },
            },
        });

        sync.removeSessionLocally('writer-session');

        expect(storage.getState().settings.sidebarOrganization.sessions).toEqual({
            'kept-session': { listId: null, tagIds: ['product'] },
        });
    });

    it('an explicit latest jump waits out an older load, then actually selects latest', async () => {
        const older = deferred<void>(); const history = {}; subject.localHistory = history;
        subject.historyWindowLoads.set('writer-session', older.promise);
        const boundary = vi.spyOn(subject, 'loadHistoryBoundary').mockResolvedValue(undefined);
        const jumping = sync.jumpToLatestMessages('writer-session');
        expect(boundary).not.toHaveBeenCalled();
        subject.historyWindowLoads.delete('writer-session'); older.resolve(); await jumping;
        expect(boundary).toHaveBeenCalledWith('writer-session', 'latest', undefined, false);
        subject.localHistory = null;
    });

    it('does not repeat a latest selection that the awaited load already completed', async () => {
        const pending = deferred<void>(); subject.localHistory = {};
        subject.historyWindowLoads.set('writer-session', pending.promise);
        const boundary = vi.spyOn(subject, 'loadHistoryBoundary').mockResolvedValue(undefined);
        const jumping = sync.jumpToLatestMessages('writer-session');
        subject.historyWindows.set('writer-session', { isAtLatest: true });
        pending.resolve(); await jumping;
        expect(boundary).not.toHaveBeenCalled();
    });

    it('does not start a network request after an awaited archive read loses its account owner', async () => {
        const read = deferred<any>();
        subject.localHistory = { captureSessionFence: () => ({}), isFenceCurrent: () => true, readWindow: () => read.promise };
        const jumping = sync.jumpToLatestMessages('writer-session');
        subject.localHistory = null; read.resolve(null); await jumping;
        expect(mocks.apiRequest).not.toHaveBeenCalled();
    });
    it('confirms missing history only on a successful 404 lookup, not a network failure', async () => {
        mocks.fetchSnapshot.mockResolvedValueOnce(null);
        expect(await sync.checkSessionExists('missing')).toBe(false);
        mocks.fetchSnapshot.mockResolvedValueOnce(snapshot());
        expect(await sync.checkSessionExists('present')).toBe(true);
        mocks.fetchSnapshot.mockRejectedValueOnce(new Error('network'));
        await expect(sync.checkSessionExists('unreachable')).rejects.toThrow('network');
    });

    it('derives the automatic title from displayed user text rather than workspace metadata', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const derive = vi.spyOn(sessionFallbackTitle, 'deriveSessionFallbackTitle');
        await sync.sendMessage('writer-session', 'Short request\n[Workspace file context] sensitive-baseline', { displayText: 'Short request' });
        expect(derive.mock.calls.at(-1)?.[0]).toBe('Short request');
    });

    it('delivers the saved continuation context with the user turn while preserving the displayed prompt', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'deleted-parent', continuationContext: 'Project ORCHID: next fix the parser.' } }]);
        const sessionEncryption = subject.encryption.getSessionEncryption('writer-session');
        const encrypted = vi.spyOn(sessionEncryption, 'encryptRawRecord');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        await sync.sendMessage('writer-session', 'Continue');
        const record = encrypted.mock.calls.at(-1)![0] as any;
        expect(record.content.text).toContain('ORCHID');
        expect(record.content.text).toContain('Continue');
        expect(record.meta.displayText).toBe('Continue');
        expect(record.meta.continuationContextSourceId).toBe('deleted-parent');
        await sync.sendMessage('writer-session', 'Next');
        expect((encrypted.mock.calls.at(-1)![0] as any).content.text).toBe('Next');
    });

    it('encrypts structured annotations without replacing the provider prompt or the older-client display', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const sessionEncryption = subject.encryption.getSessionEncryption('writer-session');
        const encrypted = vi.spyOn(sessionEncryption, 'encryptRawRecord');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const annotationReview = { version: 1 as const, items: [{ id: 'a', messageId: 'source', quote: 'Full original\nSecond line', comment: 'Explain this' }], text: '' };
        await sync.sendMessage('writer-session', 'Full provider annotation prompt', { displayText: 'Readable fallback', annotationReview });
        const record = encrypted.mock.calls.at(-1)![0] as any;
        expect(record.content.text).toBe('Full provider annotation prompt');
        expect(record.meta).toMatchObject({ displayText: 'Readable fallback', annotationReview });
        await sync.sendMessage('writer-session', 'Ordinary request');
        expect((encrypted.mock.calls.at(-1)![0] as any).meta).not.toHaveProperty('annotationReview');
    });

    async function continuationWriter() {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const encryption = subject.encryption.getSessionEncryption('writer-session');
        const encrypted = vi.spyOn(encryption, 'encryptRawRecord');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        return { encryption, encrypted };
    }

    it('keeps queued handoff evidence after the visible history window is discarded', async () => {
        const { encrypted } = await continuationWriter();
        await sync.sendMessage('writer-session', 'Continue');
        storage.setState({ sessionMessages: {} });
        await sync.sendMessage('writer-session', 'Next');
        expect((encrypted.mock.calls.at(-1)![0] as any).content.text).toBe('Next');
    });

    it('finds a persisted handoff outside the latest page after reload without replacing the viewport', async () => {
        const { encryption, encrypted } = await continuationWriter();
        const page = [{ id: 'first', seq: 1, localId: 'sent', createdAt: 1, content: { t: 'encrypted', c: 'AA==' } }];
        mocks.apiRequest.mockResolvedValue({ ok: true, json: async () => ({ messages: page, hasMore: false }) });
        vi.spyOn(encryption, 'createDetached').mockReturnValue({ decryptMessages: async () => [{ ...page[0], content: { role: 'user', content: { type: 'text', text: 'saved' }, meta: { continuationContextSourceId: 'parent' } } }] } as any);
        await sync.sendMessage('writer-session', 'After reload');
        expect((encrypted.mock.calls.at(-1)![0] as any).content.text).toBe('After reload');
        expect(mocks.apiRequest).toHaveBeenCalledWith('/v3/sessions/writer-session/messages?after_seq=0&limit=100');
    });

    it('injects only once when two messages are submitted concurrently', async () => {
        const { encrypted } = await continuationWriter();
        await Promise.all([sync.sendMessage('writer-session', 'First'), sync.sendMessage('writer-session', 'Second')]);
        expect(encrypted.mock.calls.filter(call => (call[0] as any).meta.continuationContextSourceId)).toHaveLength(1);
    });

    it('does not send when durable handoff evidence cannot be read', async () => {
        const { encrypted } = await continuationWriter();
        mocks.apiRequest.mockRejectedValueOnce(new Error('offline'));
        await expect(sync.sendMessage('writer-session', 'Continue')).rejects.toThrow('offline');
        expect(encrypted).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('rechecks durable delivery after cancelling a pending handoff even if its optimistic row remains', async () => {
        const { encrypted } = await continuationWriter();
        await sync.sendMessage('writer-session', 'First');
        subject.failPendingOutboxMessages('Cancelled');
        await sync.sendMessage('writer-session', 'Retry');
        expect((encrypted.mock.calls.at(-1)![0] as any).meta.continuationContextSourceId).toBe('parent');
        expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    });

    it('rejects a dependent send when its queued handoff is cancelled during encryption', async () => {
        const { encrypted } = await continuationWriter();
        await sync.sendMessage('writer-session', 'First');
        const encoded = deferred<string>();
        encrypted.mockReturnValueOnce(encoded.promise);
        const sending = sync.sendMessage('writer-session', 'Next');
        await vi.waitFor(() => expect(encrypted).toHaveBeenCalledTimes(2));
        subject.failPendingOutboxMessages('Cancelled');
        encoded.resolve('AA==');
        await expect(sending).rejects.toThrow('Continuation delivery was cancelled');
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('retains delivery evidence after acknowledgement and viewport eviction', async () => {
        const { encrypted } = await continuationWriter();
        const first = await sync.sendMessage('writer-session', 'First');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: first.localIds.map((localId, index) => ({ id: 'ack-' + index, localId, seq: index + 1, createdAt: 1, updatedAt: 1 })) }) });
        await subject.flushOutbox('writer-session');
        expect(subject.pendingOutbox.size).toBe(0);
        storage.setState({ sessionMessages: {} });
        await sync.sendMessage('writer-session', 'Next');
        expect((encrypted.mock.calls.at(-1)![0] as any).content.text).toBe('Next');
        expect(mocks.apiRequest).toHaveBeenCalledTimes(2); // initial evidence GET and outbox POST
    });

    it('clears continuationContext from session metadata after outbox acknowledgement drains while keeping lineage pointers', async () => {
        await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, summary: { text: 'Keep title', updatedAt: 1 }, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const strippedContexts: Array<Record<string, unknown>> = [];
        mocks.updateMetadata.mockImplementation(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            const next = update(metadata);
            if (metadata.continuationContext !== undefined && next.continuationContext === undefined) strippedContexts.push(next);
            return { version: version + 1, metadata: next };
        });
        const first = await sync.sendMessage('writer-session', 'First');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: first.localIds.map((localId, index) => ({ id: 'ack-' + index, localId, seq: index + 1, createdAt: 1, updatedAt: 1 })) }) });
        await subject.flushOutbox('writer-session');
        await vi.waitFor(() => expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined());
        expect(storage.getState().sessions['writer-session']?.metadata?.continuationOfSessionId).toBe('parent');
        expect(strippedContexts).toHaveLength(1);
    });

    it('defers continuationContext cleanup while another message remains queued so its write fence stays valid', async () => {
        await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, summary: { text: 'Keep title', updatedAt: 1 }, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const strippedContexts: Array<Record<string, unknown>> = [];
        mocks.updateMetadata.mockImplementation(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            const next = update(metadata);
            if (metadata.continuationContext !== undefined && next.continuationContext === undefined) strippedContexts.push(next);
            return { version: version + 1, metadata: next };
        });
        const first = await sync.sendMessage('writer-session', 'First');
        const second = await sync.sendMessage('writer-session', 'Second');
        // Acknowledge only the first message while the second stays queued in the outbox.
        const outbox = subject.pendingOutbox.get('writer-session')!;
        const heldSecond = outbox.pop()!;
        mocks.apiRequest.mockImplementationOnce(async () => {
            outbox.push(heldSecond);
            return { ok: true, json: async () => ({ messages: [{ id: 'ack-0', localId: first.localIds[0], seq: 1, createdAt: 1, updatedAt: 1 }] }) };
        });
        await subject.flushOutbox('writer-session');
        expect(strippedContexts).toHaveLength(0);
        expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBe('Project ORCHID');

        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [{ id: 'ack-1', localId: second.localIds[0], seq: 2, createdAt: 2, updatedAt: 2 }] }) });
        await subject.flushOutbox('writer-session');
        await vi.waitFor(() => expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined());
        expect(strippedContexts).toHaveLength(1);
    });

    it('does not reject a follow-up send if delivered continuationContext is stripped concurrently during encryption', async () => {
        const { encrypted } = await continuationWriter();
        const first = await sync.sendMessage('writer-session', 'First');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: first.localIds.map((localId, index) => ({ id: 'ack-' + index, localId, seq: index + 1, createdAt: 1, updatedAt: 1 })) }) });
        await subject.flushOutbox('writer-session');

        const gate = deferred<string>();
        encrypted.mockReturnValueOnce(gate.promise);
        const sending = sync.sendMessage('writer-session', 'Second');
        await vi.waitFor(() => expect(encrypted).toHaveBeenCalledTimes(2));
        const live = storage.getState().sessions['writer-session'];
        const { continuationContext: _consumed, ...rest } = live.metadata!;
        storage.getState().applySessions([{ ...live, metadata: rest, metadataVersion: live.metadataVersion + 1 }]);
        gate.resolve('AA==');
        await expect(sending).resolves.toMatchObject({ type: 'queued', sessionId: 'writer-session' });
    });

    it('clears persisted continuationContext when a network message page confirms prior delivery, unless a switch is still pending', async () => {
        await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        mocks.updateMetadata.mockImplementation(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            return { version: version + 1, metadata: update(metadata) };
        });
        const persisted = [{ id: 'm1', seq: 1, localId: 'u1', createdAt: 1, content: { role: 'user', content: { type: 'text', text: 'hi' }, meta: { continuationContextSourceId: 'parent' } } }];

        // Hold cleanup while a conversation switch still targets this session.
        storage.getState().applySessions([{ ...current, id: 'root-session', metadata: { ...current.metadata!, conversationSwitch: { id: 'sw-1', sourceSessionId: 'parent', targetSessionId: 'writer-session' } } }]);
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        expect(mocks.updateMetadata).not.toHaveBeenCalled();

        // Once the switch finishes, observing the persisted handoff clears continuationContext.
        storage.getState().applySessions([{ ...storage.getState().sessions['root-session'], metadata: { ...storage.getState().sessions['root-session'].metadata!, conversationSwitch: undefined } }]);
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        await vi.waitFor(() => expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined());
        expect(storage.getState().sessions['writer-session']?.metadata?.continuationOfSessionId).toBe('parent');
    });

    it('awaits an in-flight continuationContext cleanup before sealing deferred send write guards', async () => {
        await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, summary: { text: 'Keep title', updatedAt: 1 }, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const cipher = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(cipher, 'encryptRaw').mockImplementation(async value => JSON.stringify(value));
        const cleanupGate = deferred<{ version: number; metadata: any }>();
        const cleanupStarted = deferred<void>();
        mocks.updateMetadata.mockImplementationOnce(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            cleanupStarted.resolve();
            const next = update(metadata);
            const result = await cleanupGate.promise;
            return { version: result.version, metadata: next };
        });
        const persisted = [{ id: 'm1', seq: 1, localId: 'u1', createdAt: 1, content: { role: 'user', content: { type: 'text', text: 'hi' }, meta: { continuationContextSourceId: 'parent' } } }];
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        await cleanupStarted.promise;

        const sending = sync.sendMessage('writer-session', 'Follow-up', { deferSending: true });
        cleanupGate.resolve({ version: 2, metadata: {} });
        const receipt = await sending;
        expect(receipt.transportEnvelope).toBeDefined();
        const envelopePayload = JSON.parse(receipt.transportEnvelope!);
        expect(envelopePayload.messages[0].conversationGuard.targetMetadataVersion).toBe(2);
        expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined();
    });

    it('blocks opportunistic continuationContext cleanup while a local send is preparing before outbox commit', async () => {
        const { encrypted } = await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, summary: { text: 'Keep title', updatedAt: 1 }, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const gate = deferred<string>();
        encrypted.mockReturnValueOnce(gate.promise);
        const sending = sync.sendMessage('writer-session', 'First');
        await vi.waitFor(() => expect(encrypted).toHaveBeenCalledTimes(1));

        // Outbox is still empty while encryption is in flight; passive cleanup must not run.
        expect(subject.pendingOutbox.size).toBe(0);
        const persisted = [{ id: 'm1', seq: 1, localId: 'u1', createdAt: 1, content: { role: 'user', content: { type: 'text', text: 'hi' }, meta: { continuationContextSourceId: 'parent' } } }];
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        expect(mocks.updateMetadata).not.toHaveBeenCalled();

        gate.resolve('AA==');
        await expect(sending).resolves.toMatchObject({ type: 'queued', sessionId: 'writer-session' });
    });

    it('defers continuationContext cleanup when conversationRootSessionId points to an unhydrated root and fences stale cleanup ownership', async () => {
        await continuationWriter();
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, conversationRootSessionId: 'unhydrated-root', continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const persisted = [{ id: 'm1', seq: 1, localId: 'u1', createdAt: 1, content: { role: 'user', content: { type: 'text', text: 'hi' }, meta: { continuationContextSourceId: 'parent' } } }];
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        expect(mocks.updateMetadata).not.toHaveBeenCalled();

        // Hydrate root without a pending switch, start cleanup #1, then switch accounts before cleanup #1 resolves.
        storage.getState().applySessions([{ ...current, id: 'unhydrated-root', metadata: { ...current.metadata!, conversationActiveSessionId: 'writer-session' } }]);
        const firstGate = deferred<{ version: number; metadata: any }>();
        const firstStarted = deferred<void>();
        mocks.updateMetadata.mockImplementationOnce(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            firstStarted.resolve();
            await firstGate.promise;
            return { version: version + 1, metadata: update(metadata) };
        });
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        await firstStarted.promise;

        const nextOwner = encryption();
        subject.encryption = nextOwner;
        const secondGate = deferred<{ version: number; metadata: any }>();
        const secondStarted = deferred<void>();
        await sync.ensureSessionHydrated('writer-session');
        const rehydrated = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...rehydrated, metadata: { ...rehydrated.metadata!, continuationOfSessionId: 'parent', continuationContext: 'NEXT_ACCOUNT_CTX' } }]);
        mocks.updateMetadata.mockImplementationOnce(async (_sid, metadata, version, _enc, update, _retries, assertCurrent) => {
            assertCurrent?.();
            secondStarted.resolve();
            await secondGate.promise;
            return { version: version + 1, metadata: update(metadata) };
        });
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        await secondStarted.promise;

        // Resolving stale cleanup #1 must neither touch the new account's store nor clear cleanup #2's entry.
        firstGate.resolve({ version: 99, metadata: {} });
        await Promise.resolve();
        await Promise.resolve();
        expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBe('NEXT_ACCOUNT_CTX');
        expect(subject.continuationContextCleanups.get('writer-session')?.owner).toBe(nextOwner);

        secondGate.resolve({ version: 2, metadata: {} });
        await vi.waitFor(() => expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined());
    });

    it('defers root continuationContext cleanup during an outgoing conversationSwitch or when a child outbox guards rootMetadataVersion', async () => {
        await continuationWriter();
        const root = storage.getState().sessions['writer-session'];
        const persisted = [{ id: 'm1', seq: 1, localId: 'u1', createdAt: 1, content: { role: 'user', content: { type: 'text', text: 'hi' }, meta: { continuationContextSourceId: 'parent' } } }];

        // 1. Outgoing conversationSwitch on the root itself blocks cleanup on root.
        storage.getState().applySessions([{
            ...root,
            metadata: {
                ...root.metadata!,
                continuationOfSessionId: 'parent',
                continuationContext: 'ROOT_CTX',
                conversationSwitch: { id: 'sw-out', sourceSessionId: 'writer-session', targetSessionId: 'child-session' },
            },
        }]);
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        expect(mocks.updateMetadata).not.toHaveBeenCalled();

        // 2. After switch commits, a child session with a queued message guarding rootMetadataVersion still blocks cleanup on root.
        storage.getState().applySessions([{
            ...root,
            metadata: {
                ...root.metadata!,
                continuationOfSessionId: 'parent',
                continuationContext: 'ROOT_CTX',
                conversationActiveSessionId: 'child-session',
                conversationSwitch: undefined,
            },
        }]);
        subject.pendingOutbox.set('child-session', [{
            localId: 'child-msg',
            content: 'AA==',
            conversationGuard: { rootSessionId: 'writer-session', rootMetadataVersion: 1, targetMetadataVersion: 1 },
        }]);
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        expect(mocks.updateMetadata).not.toHaveBeenCalled();

        // 3. Once the child outbox drains, cleanup proceeds on root.
        subject.pendingOutbox.delete('child-session');
        subject.observeDeliveredContinuationMessages('writer-session', persisted);
        await vi.waitFor(() => expect(storage.getState().sessions['writer-session']?.metadata?.continuationContext).toBeUndefined());
    });

    it('discards a delivery lookup after the account encryption owner changes', async () => {
        const { encrypted } = await continuationWriter();
        const response = deferred<any>();
        mocks.apiRequest.mockReturnValueOnce(response.promise);
        const sending = sync.sendMessage('writer-session', 'Continue');
        await vi.waitFor(() => expect(mocks.apiRequest).toHaveBeenCalled());
        subject.encryption = encryption();
        response.resolve({ ok: true, json: async () => ({ messages: [], hasMore: false }) });
        await expect(sending).rejects.toThrow('local-message-session-unavailable');
        expect(encrypted).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });

    it('reads subsequent evidence pages without treating a stalled cursor as no prior handoff', async () => {
        const { encryption, encrypted } = await continuationWriter();
        const row = { id: 'event', seq: 7, localId: null, createdAt: 1, content: { t: 'encrypted', c: 'AA==' } };
        mocks.apiRequest.mockResolvedValue({ ok: true, json: async () => ({ messages: [row], hasMore: true }) });
        vi.spyOn(encryption, 'createDetached').mockReturnValue({ decryptMessages: async () => [{ ...row, content: { role: 'agent', content: { type: 'output', data: {} } } }] } as any);
        await expect(sync.sendMessage('writer-session', 'Continue')).rejects.toThrow('pagination stalled');
        expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, '/v3/sessions/writer-session/messages?after_seq=7&limit=100');
        expect(encrypted).not.toHaveBeenCalled();
    });

    it('ignores an outbox acknowledgement that arrives after session deletion', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        await sync.sendMessage('writer-session', 'synthetic-message');
        const response = deferred<any>();
        mocks.apiRequest.mockReturnValue(response.promise);
        const flush = subject.flushOutbox('writer-session');
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9001));
        response.resolve({ ok: true, json: async () => ({ messages: [{ seq: 3 }] }) });
        await flush;
        expect(subject.sessionMessageFrontiers.has('writer-session')).toBe(false);
    });

    it('cannot apply an old full replacement to a new encryption owner', async () => {
        const response = deferred<any>();
        vi.stubGlobal('fetch', vi.fn(() => response.promise));
        const pending = subject.fetchSessions();
        subject.encryption = encryption();
        await sync.ensureSessionHydrated('writer-session');
        response.resolve({ ok: true, json: async () => ({ sessions: [] }) });
        await pending;
        expect(Boolean(storage.getState().sessions['writer-session'])).toBe(true);
        expect(Boolean(subject.encryption.getSessionEncryption('writer-session'))).toBe(true);
    });

    it.each(['snapshot', 'latest'] as const)('can retry a cold route after transient %s failure without a full-list fallback', async source => {
        const legacy = vi.fn(() => { throw new Error('unexpected-full-list-request'); });
        vi.stubGlobal('fetch', legacy);
        if (source === 'snapshot') mocks.fetchSnapshot.mockRejectedValueOnce(new Error('synthetic-network-failure'));
        else mocks.apiRequest.mockRejectedValueOnce(new Error('synthetic-network-failure'));
        const first = sync.openSession('writer-session');
        await expect(first).rejects.toThrow('synthetic-network-failure');
        sync.abandonSessionRoute('writer-session', first);
        const retry = sync.openSession('writer-session');
        expect(await retry).toBe('ready');
        expect(storage.getState().sessionMessages['writer-session'].isLoaded).toBe(true);
        expect(legacy).not.toHaveBeenCalled();
        sync.abandonSessionRoute('writer-session', retry);
    });

    it('does not lose a second queued send when an already in-flight flush acknowledges the first', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const first = await sync.sendMessage('writer-session', 'synthetic-first');
        const response = deferred<any>();
        mocks.apiRequest.mockReturnValue(response.promise);
        const flush = subject.flushOutbox('writer-session');
        await sync.sendMessage('writer-session', 'synthetic-second');
        response.resolve({ ok: true, json: async () => ({ messages: [{ id: 'ack', localId: first.localIds[0], seq: 3, createdAt: 1, updatedAt: 1 }] }) });
        await flush;
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(1);
    });

    it('leaves no partial outbox when text encryption fails after an attachment was prepared', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        let count = 0;
        current.encryptor.encrypt = async () => {
            if (++count > 1) throw new Error('synthetic-encryption-failure');
            return [new Uint8Array([0])];
        };
        vi.spyOn(subject, 'uploadAttachmentsForSession').mockResolvedValue({ failed: 0,
            uploaded: [{ ref: 'synthetic-ref', name: 'synthetic-image', size: 1, width: 1, height: 1 }] });
        await expect(sync.sendMessage('writer-session', 'synthetic-message', { attachments: [{ id: 'a' }] as any })).rejects.toThrow();
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
    });

    it('refuses the complete local queue if the session was deleted during encryption', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const gate = deferred<any>();
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        current.encryptor.encrypt = async () => gate.promise;
        const pending = sync.sendMessage('writer-session', 'synthetic-message');
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9001));
        gate.resolve([new Uint8Array([0])]);
        await expect(pending).rejects.toThrow('local-message-session-unavailable');
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
    });

    it('returns the committed receipt even when render, flush and title helpers fail', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const fail = () => { throw new Error('synthetic-ancillary-failure'); };
        vi.spyOn(subject, 'enqueueMessages').mockImplementation(fail);
        vi.spyOn(subject, 'getSendSync').mockImplementation(fail);
        vi.spyOn(sessionFallbackTitle, 'deriveSessionFallbackTitle').mockImplementation(fail);
        expect((await sync.sendMessage('writer-session', 'synthetic-message')).type).toBe('queued');
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(1);
    });

    it.each(['latest', 'incremental'] as const)('discards detached %s message decryption after deletion', async kind => {
        await sync.ensureSessionHydrated('writer-session');
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        const gate = deferred<any>();
        const started = deferred<void>();
        current.encryptor.decrypt = async () => { started.resolve(); return gate.promise; };
        const operation = subject.sessionMessageLoadGate.begin(subject.sessionMessageLoadGate.enter('writer-session'));
        const messages = [{ id: 'delayed-message', seq: 3, localId: null, createdAt: 20, updatedAt: 20,
            content: { t: 'encrypted', c: 'AA==' } }];
        const pending = kind === 'latest'
            ? subject.applyLatestMessagePage('writer-session', { messages, hasMore: false }, operation)
            : subject.applyFetchedMessages('writer-session', current, messages, operation);
        await started.promise;
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9001));
        gate.resolve([{ role: 'user', content: { type: 'text', text: 'synthetic-message' } }]);
        await pending;
        expect(subject.encryption.cache.getCachedMessage('delayed-message')).toBeNull();
        expect(storage.getState().sessionMessages['writer-session']).toBeUndefined();
    });

    it('rejects a send when its session or encryption is missing instead of acknowledging success', async () => {
        let rejected = false;
        try { await sync.sendMessage('missing-session', 'synthetic-message'); } catch { rejected = true; }
        expect(rejected).toBe(true);
        expect(sync.hasPendingOutboxMessagesForSession('missing-session')).toBe(false);
        await sync.ensureSessionHydrated('writer-session');
        subject.encryption.removeSessionEncryption('writer-session');
        await expect(sync.sendMessage('writer-session', 'synthetic-message')).rejects.toThrow('local-message-session-unavailable');
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
    });

    it('queues all attachments and text atomically and returns a receipt only after the complete local commit', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const upload = vi.spyOn(subject, 'uploadAttachmentsForSession').mockResolvedValue({
            uploaded: [{ ref: 'synthetic-ref', name: 'synthetic-image', size: 1, width: 1, height: 1 }], failed: 1,
        });
        const attachments = [{ id: 'a' }, { id: 'b' }] as any;
        let rejected = false;
        try { await sync.sendMessage('writer-session', 'synthetic-message', { attachments }); } catch { rejected = true; }
        expect(rejected).toBe(true);
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
        upload.mockResolvedValue({ uploaded: [{ ref: 'synthetic-ref', name: 'synthetic-image', size: 1, width: 1, height: 1 }], failed: 0 });
        const receipt = await sync.sendMessage('writer-session', 'synthetic-message', { attachments: attachments.slice(0, 1) });
        expect(receipt).toMatchObject({ type: 'queued', sessionId: 'writer-session' });
        expect(subject.pendingOutbox.get('writer-session').length).toBe(2);
    });
    it.each(['opencode', 'antigravity'] as const)('queues a %s image and its text together instead of rejecting the agent', async flavor => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.setState({ sessions: { ...storage.getState().sessions,
            'writer-session': { ...current, active: true, presence: 'online', metadata: { ...current.metadata!, flavor } },
        } });
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        vi.spyOn(subject, 'uploadAttachmentsForSession').mockResolvedValue({
            uploaded: [{ ref: 'image-ref', name: 'image.png', size: 1, width: 1, height: 1 }], failed: 0,
        });
        const receipt = await sync.sendMessage('writer-session', 'describe this image', {
            attachments: [{ id: 'image', kind: 'image', mimeType: 'image/png' }] as any,
        });
        expect(receipt).toMatchObject({ type: 'queued', sessionId: 'writer-session' });
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(2);
    });

    it('rejects non-image attachments for Antigravity without queuing the turn', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.setState({ sessions: { ...storage.getState().sessions,
            'writer-session': { ...current, active: true, presence: 'online', metadata: { ...current.metadata!, flavor: 'antigravity' } },
        } });
        await expect(sync.sendMessage('writer-session', 'read this pdf', {
            attachments: [{ id: 'doc', kind: 'file', mimeType: 'application/pdf' }] as any,
        })).rejects.toThrow('local-message-attachments-unsupported');
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
    });

    it.each(['active', 'history', 'single', 'event', 'full'] as const)(
    'does not resurrect store or encryption when deletion wins pending %s decryption', async source => {
        const gate = deferred<any>();
        const started = deferred<void>();
        const original = subject.encryption.openEncryption.bind(subject.encryption);
        subject.encryption.openEncryption = async (key: Uint8Array | null) => {
            started.resolve();
            await gate.promise;
            return original(key);
        };
        mocks.fetchActive.mockResolvedValue([snapshot()]);
        mocks.fetchPage.mockResolvedValue({ sessions: [snapshot()], hasNext: false, nextCursor: null });
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ sessions: [snapshot()] }) })));
        const operation = source === 'active' ? subject.fetchActiveSessions()
            : source === 'history' ? subject.hydrateHistoricalSessionPage()
            : source === 'single' ? sync.ensureSessionHydrated('writer-session')
            : source === 'event' ? subject.handleUpdate(envelope({ ...snapshot(), t: 'new-session' }))
            : subject.fetchSessions();
        await started.promise;
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9001));
        gate.resolve(undefined);
        await Promise.allSettled([operation]);
        expect(Boolean(storage.getState().sessions['writer-session'])).toBe(false);
        expect(Boolean(subject.encryption.getSessionEncryption('writer-session'))).toBe(false);
        expect(subject.encryption.sessionBlobKeys.size).toBe(0);
    });

    it('keeps message seq separate from realistic account update seq and accepts fresher HTTP base fields', async () => {
        await sync.ensureSessionHydrated('writer-session');
        await subject.handleUpdate(envelope({ t: 'update-session', id: 'writer-session',
            metadata: { version: 2, value: 'AA==' } }, 9000, 20));
        expect(storage.getState().sessions['writer-session'].seq).toBe(2);
        mocks.fetchActive.mockResolvedValue([snapshot({ seq: 3, updatedAt: 30, active: true,
            activeAt: 30, metadataVersion: 1 })]);
        await subject.fetchActiveSessions();
        expect(storage.getState().sessions['writer-session']).toMatchObject({
            seq: 3, active: true, activeAt: 30, updatedAt: 30, metadataVersion: 2,
        });
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        current.encryptor.decrypt = async () => [{ role: 'user', content: { type: 'text', text: 'synthetic-message' } }];
        await subject.handleUpdate(envelope({ t: 'new-message', sid: 'writer-session', message: {
            id: 'domain-message', seq: 4, localId: null, createdAt: 40, updatedAt: 40, content: { t: 'encrypted', c: 'AA==' },
        } }, 9001, 40));
        expect(storage.getState().sessions['writer-session'].seq).toBe(4);
        expect(storage.getState().sessions['writer-session'].lastMessageAt).toBe(40);
        mocks.fetchActive.mockResolvedValue([snapshot({ updatedAt: 50, activeAt: 50, lastMessageAt: 10 })]);
        await subject.fetchActiveSessions();
        expect(storage.getState().sessions['writer-session'].lastMessageAt).toBe(40);
        // A semantic clock from a stale field-version snapshot must still merge.
        const currentSession = storage.getState().sessions['writer-session'];
        subject.applySessions([{ ...currentSession, updatedAt: 1, metadataVersion: 0, agentStateVersion: 0, lastMessageAt: 60 }]);
        expect(storage.getState().sessions['writer-session'].lastMessageAt).toBe(60);

    });

    it('lets an event already decrypting satisfy an ACK without a duplicate GET', async () => {
        const gate = deferred<any>();
        const started = deferred<void>();
        const original = subject.encryption.openEncryption.bind(subject.encryption);
        subject.encryption.openEncryption = async (key: Uint8Array | null) => {
            started.resolve(); await gate.promise; return original(key);
        };
        const event = subject.handleUpdate(envelope({ ...snapshot(), t: 'new-session' }));
        await started.promise;
        const ack = sync.ensureSessionHydrated('writer-session');
        gate.resolve(undefined);
        await event;
        expect(await ack).toBe(true);
        expect(mocks.fetchSnapshot.mock.calls.length).toBe(0);
    });

    it('continues a cold route after active hydration wins detached encryption preparation', async () => {
        const gate = deferred<any>();
        const started = deferred<void>();
        const original = subject.encryption.openEncryption.bind(subject.encryption);
        let first = true;
        subject.encryption.openEncryption = async (key: Uint8Array | null) => {
            if (first) { first = false; started.resolve(); await gate.promise; }
            return original(key);
        };
        const opening = sync.openSession('writer-session');
        void opening.catch(() => undefined);
        await started.promise;
        mocks.fetchActive.mockResolvedValue([snapshot()]);
        await subject.fetchActiveSessions();
        gate.resolve(undefined);
        expect(await opening).toBe('ready');
        expect(storage.getState().sessionMessages['writer-session'].isLoaded).toBe(true);
        sync.abandonSessionRoute('writer-session', opening);
    });

    it('does not resurrect an update-session whose field decryption finishes after delete', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const gate = deferred<any>();
        const started = deferred<void>();
        const current = subject.encryption.getSessionEncryption('writer-session') as any;
        current.encryptor.decrypt = async () => { started.resolve(); return gate.promise; };
        const pending = subject.handleUpdate(envelope({ t: 'update-session', id: 'writer-session',
            metadata: { version: 9, value: 'AA==' } }, 9001));
        await started.promise;
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9002));
        gate.resolve([{ path: 'synthetic-directory', host: 'synthetic-host' }]);
        await pending;
        expect(Boolean(storage.getState().sessions['writer-session'])).toBe(false);
        expect(Boolean(subject.encryption.getSessionEncryption('writer-session'))).toBe(false);
        expect(subject.encryption.cache.getCachedMetadata('writer-session', 9)).toBeNull();
    });

    it('holds a deletion boundary across overlapping HTTP writers before responses arrive', async () => {
        const first = deferred<ApiSessionSnapshot[]>();
        const second = deferred<ApiSessionSnapshot>();
        mocks.fetchActive.mockReturnValue(first.promise);
        mocks.fetchSnapshot.mockReturnValue(second.promise);
        const active = subject.fetchActiveSessions();
        const single = sync.ensureSessionHydrated('writer-session');
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9001));
        first.resolve([snapshot()]);
        await active;
        await subject.handleUpdate(envelope({ t: 'delete-session', sid: 'writer-session' }, 9002));
        second.resolve(snapshot());
        expect(await single).toBe(false);
        expect(Boolean(subject.encryption.getSessionEncryption('writer-session'))).toBe(false);
        expect(subject.sessionDeletionMutationGenerations.size).toBe(0);
    });
});


describe('confirmed user-send navigation clock', () => {
    it('consumes only same-batch existing ACKs on a stale mixed response and lets later fresh messages pass the blocked prefix', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const first = await sync.sendMessage('writer-session', 'first');
        const second = await sync.sendMessage('writer-session', 'second');
        // This suite normally uses one UUID; give the second transport its own identity.
        const pending = subject.pendingOutbox.get('writer-session');
        pending[1].localId = 'second-local-id';
        mocks.apiRequest.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'conversation-write-fence-stale', messages: [
            { id: 'already-accepted', localId: first.localIds[0], seq: 3, createdAt: 1, updatedAt: 1 },
        ] }) });
        await expect(subject.flushOutbox('writer-session')).rejects.toMatchObject({ deliveryUncertain: true });
        expect(subject.pendingOutbox.get('writer-session')).toMatchObject([{ localId: 'second-local-id', blocked: 'conversation-write-fence-stale' }]);
        expect(sync.hasPendingOutboxMessagesForSession('writer-session')).toBe(false);
        await sync.sendMessage('writer-session', 'new explicit message');
        const fresh = subject.pendingOutbox.get('writer-session')[1];
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [{ id: 'fresh', localId: fresh.localId, seq: 4, createdAt: 2, updatedAt: 2 }] }) });
        await subject.flushOutbox('writer-session');
        const posted = JSON.parse(mocks.apiRequest.mock.calls.at(-1)![1].body).messages;
        expect(posted).toHaveLength(1);
        expect(posted[0].localId).not.toBe('second-local-id');
        expect(subject.pendingOutbox.get('writer-session')).toHaveLength(1);
        void second;
    });
    it('drops only a proven deferred receipt after a persistence failure and does not suppress the next continuation context', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const encryption = subject.encryption.getSessionEncryption('writer-session');
        const encrypted = vi.spyOn(encryption, 'encryptRawRecord');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
        const receipt = await sync.sendMessage('writer-session', 'held draft', { deferSending: true });
        expect(subject.continuationDeliveries.has('writer-session')).toBe(true);
        sync.discardDeferredStagedOutbox(receipt);
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        expect(subject.continuationDeliveries.has('writer-session')).toBe(false);
        await sync.sendMessage('writer-session', 'explicit retry');
        expect((encrypted.mock.calls.at(-1)![0] as any).meta.continuationContextSourceId).toBe('parent');
    });
    it('parks a network-unknown staged delivery so reconnect cannot automatically replay it after manual draft handling', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const encryption = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
        vi.spyOn(encryption, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
        const receipt = await sync.sendMessage('writer-session', 'unknown delivery', { deferSending: true });
        mocks.apiRequest.mockRejectedValueOnce(new Error('network-unknown'));
        await expect(sync.deliverStagedOutbox(receipt.sessionId, receipt.transportEnvelope!)).rejects.toMatchObject({ deliveryUncertain: true });
        expect(sync.hasPendingOutboxMessagesForSession(receipt.sessionId)).toBe(false);
        const calls = mocks.apiRequest.mock.calls.length;
        await sync.discardBlockedStagedOutbox(receipt.sessionId, receipt.transportEnvelope!);
        await subject.flushOutbox(receipt.sessionId);
        expect(mocks.apiRequest).toHaveBeenCalledTimes(calls);
        expect(subject.pendingOutbox.get(receipt.sessionId)[0].blocked).toBe('local-message-delivery-unconfirmed');
    });
    it('reconciles lost POST responses only against complete server history with identical sealed bytes', async () => {
        const sessionId = 'writer-session';
        await sync.ensureSessionHydrated(sessionId);
        const encryption = subject.encryption.getSessionEncryption(sessionId);
        vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
        vi.spyOn(encryption, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
        const receipt = await sync.sendMessage(sessionId, 'side chat', { deferSending: true });
        const transportEnvelope = receipt.transportEnvelope!;
        const staged = { sessionId, transportEnvelope };
        mocks.apiRequest.mockRejectedValueOnce(new Error('lost response'));
        await expect(sync.deliverStagedOutbox(sessionId, transportEnvelope)).rejects.toThrow();
        const calls = mocks.apiRequest.mock.calls.length;
        const payload = JSON.parse(transportEnvelope);
        const original = payload.messages[0];
        const row = { id: 'remote', seq: 2, localId: original.localId, content: { t: 'encrypted', c: original.content } };
        for (const invalid of [{ ...row, seq: 0 }, { ...row, localId: 'other' }, { ...row, content: { t: 'encrypted', c: 'different' } }]) {
            subject.historyWindows.set(sessionId, { messages: [invalid] });
            expect(await sync.confirmStagedFromHistory(staged)).toBe(false);
            expect(sync.confirmStagedFromHistory(staged)).toBeUndefined();
        }
        subject.historyWindows.set(sessionId, { messages: [row] });
        const partial = JSON.stringify({ ...payload, messages: [original, { ...original, localId: 'missing' }] });
        expect(await sync.confirmStagedFromHistory({ sessionId, transportEnvelope: partial })).toBe(false);
        expect(await sync.confirmStagedFromHistory({ sessionId, transportEnvelope: JSON.stringify({ ...payload, sessionId: 'other' }) })).toBe(false);
        expect(subject.pendingOutbox.get(sessionId)).toHaveLength(1);
        expect(await sync.confirmStagedFromHistory(staged)).toBe(true);
        expect(subject.pendingOutbox.has(sessionId)).toBe(false);
        expect(mocks.apiRequest).toHaveBeenCalledTimes(calls);
    });

    it('does not mistake an unknown blocked first context for actual historical-context delivery on an explicit new submission', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const current = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'parent', continuationContext: 'Project ORCHID' } }]);
        const encryption = subject.encryption.getSessionEncryption('writer-session');
        const encrypted = vi.spyOn(encryption, 'encryptRawRecord');
        vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
        vi.spyOn(encryption, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const receipt = await sync.sendMessage('writer-session', 'unknown first context', { deferSending: true });
        mocks.apiRequest.mockRejectedValueOnce(new Error('before-server-acceptance-unknown'));
        await expect(sync.deliverStagedOutbox(receipt.sessionId, receipt.transportEnvelope!)).rejects.toThrow();
        await sync.discardBlockedStagedOutbox(receipt.sessionId, receipt.transportEnvelope!);
        await sync.sendMessage('writer-session', 'new explicit request after reviewing history');
        expect((encrypted.mock.calls.at(-1)![0] as any).meta.continuationContextSourceId).toBe('parent');
        expect((encrypted.mock.calls.at(-1)![0] as any).content.text).toContain('ORCHID');
    });
    it.each(['ready', 'foreign-launch', 'user', 'terminal', 'missing', 'permission'])(
        'requires a verified startup event for an advancing Antigravity side chat (%s)', async scenario => {
            const id = 'writer-session';
            await sync.ensureSessionHydrated(id);
            const session = storage.getState().sessions[id];
            session.seq = 0;
            Object.assign(session.metadata!, { flavor: 'antigravity', sideChat: {
                version: 1, parentSessionId: 'parent', launchRequestId: scenario === 'foreign-launch' ? 'other' : 'launch',
            } });
            const key = subject.encryption.getSessionEncryption(id);
            vi.spyOn(key, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
            vi.spyOn(key, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
            const receipt = await sync.sendMessage(id, 'first', { deferSending: true, localId: 'sidechat-first-turn:launch' });
            vi.spyOn(subject, 'fetchLatestMessagePageRaw').mockResolvedValue({
                hasMore: false, messages: scenario === 'missing' ? [] : [{ seq: 1 }],
            });
            vi.spyOn(key, 'decryptMessage').mockResolvedValue({ id: 'event', localId: 'ready', createdAt: 1,
                content: scenario === 'user' ? { role: 'user', content: { type: 'text', text: 'new question' } }
                    : { role: 'agent', content: { type: 'event', id: 'ready', data: {
                        type: 'ready', ...(scenario === 'terminal' ? { terminal: true } : {}),
                    } } } });
            mocks.apiRequest.mockClear();
            mocks.apiRequest.mockImplementationOnce(async () => {
                session.seq = 1;
                session.metadataVersion++;
                session.metadata!.currentModelCode = 'gemini-4-neon';
                if (scenario === 'permission') session.metadata!.acpPermissionMode = 'default';
                return { ok: false, status: 409, json: async () => ({ error: 'conversation-write-fence-stale', messages: [] }) };
            });
            if (scenario === 'ready') mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [
                { id: 'confirmed', localId: receipt.localIds[0], seq: 2, createdAt: 1, updatedAt: 1 },
            ] }) });
            const delivery = sync.deliverStagedOutbox(id, receipt.transportEnvelope!);
            if (scenario === 'ready') await delivery;
            else await expect(delivery).rejects.toThrow();
            expect(mocks.apiRequest).toHaveBeenCalledTimes(scenario === 'ready' ? 2 : 1);
        });
    it.each(['web', 'android', 'rerouted', 'cleared', 'archived', 'new-turn', 'model', 'second-conflict', 'ambiguous', 'id-conflict', 'missing-refresh',
        'recovered', 'lost-retry', 'same-version', 'cancelled', 'new-thread', 'account', 'partial'])(
        'revalidates a staged first turn only on an explicit empty stale response (%s)', async scenario => {
            const id = 'writer-session';
            Object.assign(Platform, { OS: scenario === 'android' ? 'android' : 'web' });
            await sync.ensureSessionHydrated(id);
            const session = storage.getState().sessions[id];
            const encryption = subject.encryption.getSessionEncryption(id);
            vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
            vi.spyOn(encryption, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
            const receipt = await sync.sendMessage(id, 'question', { deferSending: true, localId: 'sidechat-first-turn:launch' });
            if (scenario === 'recovered') subject.pendingOutbox.delete(id);
            const stale = { ok: false, status: 409, json: async () => ({
                error: scenario === 'id-conflict' ? 'message-local-id-conflict' : 'conversation-write-fence-stale',
                ...(scenario === 'ambiguous' ? {} : { messages: scenario === 'partial' ? [{ localId: 'foreign' }] : [] }),
            }) };
            mocks.apiRequest.mockClear();
            mocks.apiRequest.mockImplementationOnce(async () => {
                vi.mocked(sync.refreshConversationSession).mockImplementationOnce(async () => {
                    if (scenario !== 'same-version') session.metadataVersion++;
                    if (scenario === 'account') session.metadata!.codexAccountProfileId = 'other-account';
                    if (scenario === 'new-thread') session.metadata!.codexThreadId = 'other-thread';
                    if (scenario === 'cancelled') subject.sendAbortControllers.get(id).abort();
                    session.metadata!.summary = { text: 'new title', updatedAt: 2 };
                    if (scenario === 'rerouted') session.metadata!.machineId = 'other';
                    if (scenario === 'cleared') Object.assign(session.metadata!, { portableContextBoundary: { changed: true } });
                    if (scenario === 'archived') session.metadata!.lifecycleState = 'archived';
                    if (scenario === 'new-turn') session.seq++;
                    if (scenario === 'model') session.metadata!.currentModelCode = 'other-model';
                    return scenario !== 'missing-refresh';
                });
                return stale;
            });
            const success = scenario === 'web' || scenario === 'android';
            if (scenario === 'lost-retry') mocks.apiRequest.mockRejectedValueOnce(new Error('lost ACK'));
            if (success || scenario === 'second-conflict') mocks.apiRequest.mockResolvedValueOnce(success
                ? { ok: true, json: async () => ({ messages: [{ id: 'confirmed', localId: receipt.localIds[0], seq: 3, createdAt: 1, updatedAt: 1 }] }) }
                : stale);
            const delivery = sync.deliverStagedOutbox(id, receipt.transportEnvelope!);
            if (success) await delivery;
            else await expect(delivery).rejects.toThrow();
            await subject.flushOutbox(id);
            const posts = mocks.apiRequest.mock.calls.map(([, init]) => JSON.parse(init.body).messages[0]);
            expect(posts).toHaveLength(success || scenario === 'second-conflict' || scenario === 'lost-retry' ? 2 : 1);
            expect(posts[0].localId).toBe('sidechat-first-turn:launch');
            if (posts.length === 2) expect(posts[1]).toEqual({ ...posts[0], conversationGuard: {
                rootSessionId: id, rootMetadataVersion: session.metadataVersion, targetMetadataVersion: session.metadataVersion,
            } });
            expect(subject.pendingOutbox.has(id)).toBe(!success);
        });
    it('persists a session-key-sealed staged transport before allowing its POST and waits to update a fallback title until ACK', async () => {
        await sync.ensureSessionHydrated('writer-session');
        storage.getState().sessions['writer-session'].metadata!.summary = undefined;
        const encryption = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(encryption, 'encryptRaw').mockImplementation(async (value: unknown) => JSON.stringify(value));
        vi.spyOn(encryption, 'decryptRaw').mockImplementation(async (value: unknown) => JSON.parse(String(value)));
        const title = vi.spyOn(sessionFallbackTitle, 'ensureSessionFallbackTitle').mockResolvedValue({ version: 2, metadata: storage.getState().sessions['writer-session'].metadata! });
        const invalidation = vi.fn();
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: invalidation });
        const receipt = await sync.sendMessage('writer-session', 'durable user draft', { deferSending: true });
        expect(receipt.transportEnvelope).toEqual(expect.any(String));
        expect(invalidation).not.toHaveBeenCalled();
        expect(title).not.toHaveBeenCalled();
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: receipt.localIds.map((localId, index) => ({ id: 'server-' + index, localId, seq: index + 1, createdAt: 1, updatedAt: 1 })) }) });
        await sync.deliverStagedOutbox(receipt.sessionId, receipt.transportEnvelope!);
        expect(title).toHaveBeenCalledOnce();
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
    });
    it.each(['web', 'android'])('keeps the original guarded bytes and IDs on %s after a delayed POST gets a routing conflict', async platform => {
        Object.assign(Platform, { OS: platform });
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        storage.getState().sessions['writer-session'].metadataVersion = 6;
        await sync.sendMessage('writer-session', 'held before switching');
        const original = structuredClone(subject.pendingOutbox.get('writer-session'));
        expect(original[0].conversationGuard).toEqual({ rootSessionId: 'writer-session', rootMetadataVersion: 6, targetMetadataVersion: 6 });
        storage.getState().sessions['writer-session'].metadataVersion = 8;
        mocks.apiRequest.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'conversation-write-fence-stale', messages: [] }) });
        await expect(subject.flushOutbox('writer-session')).rejects.toThrow('conversation-write-fence-stale');
        expect(JSON.parse(mocks.apiRequest.mock.calls.at(-1)![1].body).messages).toEqual(original.map(({ localId, content, conversationGuard }: any) => ({ localId, content, conversationGuard })));
        expect(subject.pendingOutbox.get('writer-session')).toEqual(original.map((message: any) => ({ ...message, blocked: 'conversation-write-fence-stale' })));
        expect(subject.hasPendingOutboxMessages()).toBe(false);
    });
    it('blocks stale message metadata until the shared ACP configuration request finishes', async () => {
        await sync.ensureSessionHydrated('writer-session');
        beginAgyConfig('writer-session');
        try {
            await expect(sync.sendMessage('writer-session', 'during config')).rejects.toThrow('Wait for the model configuration');
            expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        } finally { finishAgyConfig('writer-session'); }
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        storage.getState().updateSessionModelMode('writer-session', 'argon');
        storage.getState().updateSessionEffortLevel('writer-session', 'high');
        const session = storage.getState().sessions['writer-session'];
        session.active = true;
        session.metadata = { ...session.metadata!, flavor: 'antigravity', currentModelCode: 'argon', currentThoughtLevelCode: 'high',
            thoughtLevels: [{ code: 'high', value: 'High' }] };
        const crypto = subject.encryption.getSessionEncryption('writer-session');
        const encrypt = vi.spyOn(crypto, 'encryptRawRecord');
        await sync.sendMessage('writer-session', 'after config');
        expect(encrypt.mock.calls.at(-1)?.[0]).toMatchObject({ meta: { model: 'argon', effort: 'high' } });
    });

    it('waits for the exact text ACK, ignoring draft, attachments and Agent activity', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        vi.spyOn(Date, 'now').mockReturnValue(100);
        const crypto = subject.encryption.getSessionEncryption('writer-session');
        const encrypt = vi.spyOn(crypto, 'encryptRawRecord');
        const receipt = await sync.sendMessage('writer-session', 'user text');
        expect(encrypt.mock.calls.at(-1)?.[0]).toMatchObject({ role: 'user', meta: { userSentAt: 100 } });
        expect(storage.getState().sessions['writer-session'].lastUserMessageAt).toBeNull();
        // A batch response for an unrelated attachment does not confirm the text.
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [
            { id: 'attachment', localId: 'other', seq: 3, createdAt: 999, updatedAt: 999 },
            { id: 'text', localId: receipt.localIds.at(-1), seq: 4, createdAt: 1000, updatedAt: 1000 },
        ] }) });
        await subject.flushOutbox('writer-session');
        await subject.userActivityWrites.get('writer-session')?.promise;
        expect(storage.getState().sessions['writer-session']).toMatchObject({ lastUserMessageAt: 100, metadata: { lastUserMessageAt: 100 } });
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        subject.observeSessionActivity('writer-session', 2000, null);
        subject.observeSessionActivity('writer-session', null, 90);
        expect(storage.getState().sessions['writer-session'].lastUserMessageAt).toBe(100);
        expect(mocks.updateMetadata).toHaveBeenCalledTimes(1);
    });

    it('does not retry a delivered message when encrypted metadata persistence fails', async () => {
        await sync.ensureSessionHydrated('writer-session');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        mocks.updateMetadata.mockRejectedValue(new Error('synthetic-metadata-unavailable'));
        const receipt = await sync.sendMessage('writer-session', 'accepted');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [
            { id: 'accepted', localId: receipt.localIds.at(-1), seq: 3, createdAt: 3, updatedAt: 3 },
        ] }) });
        await subject.flushOutbox('writer-session');
        await subject.userActivityWrites.get('writer-session')?.promise;
        expect(subject.pendingOutbox.has('writer-session')).toBe(false);
        expect(storage.getState().sessions['writer-session'].lastUserMessageAt).toBeGreaterThan(0);
        expect(storage.getState().sessions['writer-session'].metadata?.lastUserMessageAt).toBeUndefined();
        mocks.updateMetadata.mockImplementationOnce(async (_id, metadata, version, _encryption, update) => ({ metadata: update(metadata), version: version + 1 }));
        subject.persistSessionUserTime('writer-session');
        await subject.userActivityWrites.get('writer-session')?.promise;
        expect(storage.getState().sessions['writer-session'].metadata?.lastUserMessageAt).toBe(storage.getState().sessions['writer-session'].lastUserMessageAt);
    });

    it('rejects a late clock write from a former account owner', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const pending = deferred<any>();
        mocks.updateMetadata.mockReturnValueOnce(pending.promise);
        subject.observeSessionActivity('writer-session', null, 100);
        const write = subject.userActivityWrites.get('writer-session')?.promise;
        subject.encryption = encryption();
        pending.resolve({ version: 9, metadata: { path: 'former-owner', host: 'former', lastUserMessageAt: 100 } });
        await write;
        expect(storage.getState().sessions['writer-session'].metadata?.path).toBe('synthetic-directory');
    });

    it('keeps a newer metadata version and user clock when an older ACK completes', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const pending = deferred<any>(); mocks.updateMetadata.mockReturnValueOnce(pending.promise);
        subject.observeSessionActivity('writer-session', null, 100);
        const write = subject.userActivityWrites.get('writer-session')?.promise;
        const current = storage.getState().sessions['writer-session'];
        subject.applySessions([{ ...current, metadataVersion: 10, metadata: { ...current.metadata, path: 'new title', lastUserMessageAt: 200 } }]);
        pending.resolve({ version: 2, metadata: { ...current.metadata, path: 'old title', lastUserMessageAt: 100 } });
        await write;
        expect(storage.getState().sessions['writer-session']).toMatchObject({ lastUserMessageAt: 200, metadataVersion: 10, metadata: { path: 'new title' } });
    });
});


it('drains a fourth confirmed user send arriving during the third metadata write', async () => {
    await sync.ensureSessionHydrated('writer-session');
    const gates = Array.from({ length: 4 }, () => deferred<any>());
    for (const gate of gates) mocks.updateMetadata.mockImplementationOnce(async (_id, metadata, version, _encryption, update) => {
        await gate.promise;
        return { metadata: update(metadata), version: version + 1 };
    });
    subject.observeSessionActivity('writer-session', null, 100);
    const write = subject.userActivityWrites.get('writer-session')!.promise;
    for (let index = 0; index < 3; index++) {
        subject.observeSessionActivity('writer-session', null, 200 + index * 100);
        gates[index].resolve(undefined);
        await vi.waitFor(() => expect(mocks.updateMetadata).toHaveBeenCalledTimes(index + 2));
    }
    gates[3].resolve(undefined);
    await write;
    expect(storage.getState().sessions['writer-session']).toMatchObject({ lastUserMessageAt: 400, metadata: { lastUserMessageAt: 400 } });
    expect(subject.userActivityWrites.has('writer-session')).toBe(false);
});

describe('selected composer context reaches the real encrypted writer', () => {
    it('expands selected history before encryption while keeping a clean display prompt', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        await sync.ensureSessionHydrated('writer-session');
        const encrypted = vi.spyOn(subject.encryption.getSessionEncryption('writer-session'), 'encryptRawRecord');
        vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
        const read = vi.spyOn(sync, 'readComposerSessionContext').mockResolvedValue('User: UNIQUE_SELECTED_HISTORY');
        await sync.sendMessage('writer-session', serializeComposerDraft('Use this', [{ kind: 'session', id: 'source', title: 'Earlier discussion' }]));
        expect(read).toHaveBeenCalledWith('source');
        const record = encrypted.mock.calls.at(-1)![0] as any;
        expect(record.content.text).toContain('UNIQUE_SELECTED_HISTORY');
        expect(record.content.text).not.toContain('<paws-context>');
        expect(record.meta.displayText).toBe('@Earlier discussion\nUse this');
    });
    it('does not enqueue or encrypt an ID-only message when its context load fails', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        await sync.ensureSessionHydrated('writer-session');
        const encrypted = vi.spyOn(subject.encryption.getSessionEncryption('writer-session'), 'encryptRawRecord');
        vi.spyOn(sync, 'readComposerSessionContext').mockRejectedValue(new Error('history unavailable'));
        await expect(sync.sendMessage('writer-session', serializeComposerDraft('Use this', [{ kind: 'session', id: 'source', title: 'Earlier discussion' }]))).rejects.toThrow();
        expect(encrypted).not.toHaveBeenCalled();
        expect(subject.pendingOutbox.size).toBe(0);
    });
    it('reads the selected latest wire page without moving the existing visible history', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const sessionEncryption = subject.encryption.getSessionEncryption('writer-session');
        vi.spyOn(sessionEncryption, 'createDetached').mockReturnValue({ decryptMessages: async (rows: any[]) => rows.map(row => ({ ...row, content: { role: 'user', content: { type: 'text', text: 'actual source request' } } })) } as any);
        const visible = { messages: [], isLoaded: true, isAtLatest: false, hasMoreNewer: true } as any;
        storage.setState({ sessionMessages: { 'writer-session': visible } });
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ messages: [{ id: 'source-message', seq: 10, createdAt: 10, localId: null, content: { t: 'encrypted', c: 'fake' } }], hasMore: false }) });
        const excerpt = await sync.readComposerSessionContext('writer-session');
        expect(excerpt).toContain('actual source request');
        expect(storage.getState().sessionMessages['writer-session']).toBe(visible);
        expect(storage.getState().currentViewingSessionId).toBeNull();
    });
    it('quotes only visible text from a native steering event', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const sessionEncryption = subject.encryption.getSessionEncryption('writer-session');
        const hidden = '<!-- happy:system-prompt:start -->\nCanvas review context\nprivate-canvas-id\n<!-- happy:system-prompt:end -->';
        vi.spyOn(sessionEncryption, 'createDetached').mockReturnValue({
            decryptMessages: async (rows: any[]) => rows.map(row => ({ ...row, content: {
                role: 'session', content: { type: 'session', data: {
                    id: row.id, time: row.createdAt, role: 'user', ev: { t: 'text', text: hidden + '\n\nReview this point' },
                } },
            } })),
        } as any);
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({
            messages: [{ id: 'codex-steer:source-message', seq: 10, createdAt: 10, localId: null, content: { t: 'encrypted', c: 'fake' } }],
            hasMore: false,
        }) });
        await expect(sync.readComposerSessionContext('writer-session')).resolves.toBe('User: Review this point');
    });
});


it.each(['unsupported', 'changed'])('batches native reconciliation and services input before completion (%s)', async (mode) => {
    Object.assign(Platform, { OS: 'android' });
    subject.sessionWarmCacheAccountKey = 'review-startup-owner';
    const rows = Array.from({ length: 150 }, (_, index) => snapshot({ id: `startup-${index}` }));
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    let activeRequests = 0;
    let maxActiveRequests = 0;
    mocks.fetchSnapshot.mockImplementation(async (_credentials: unknown, id: string) => {
        activeRequests++;
        maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
        try { await Promise.resolve(); return snapshot({ id, metadataVersion: 2 }); }
        finally { activeRequests--; }
    });
    vi.mocked(fetchSessionChanges).mockResolvedValue(mode === 'unsupported' ? { kind: 'unsupported' } : {
        kind: 'page', nextCursor: 'next', hasMore: false,
        changes: rows.map((row, index) => ({ sessionId: row.id, revision: String(index + 1), deleted: false,
            lastMessageSeq: row.seq, metadataVersion: 2, agentStateVersion: 0 })),
    });
    const persistence = vi.spyOn(warmCacheReview, 'saveSessionWarmSnapshots');
    const parse = JSON.parse;
    let fullCacheParses = 0;
    const parser = vi.spyOn(JSON, 'parse').mockImplementation((value, reviver) => {
        if (typeof value === 'string' && value.includes('"accountId":"review-startup-owner"')) fullCacheParses++;
        return parse(value, reviver);
    });
    let inputHandled = false;
    const timer = setTimeout(() => { inputHandled = true; }, 0);
    try {
        await subject.reconcileNativeHistory(subject.credentials);
        expect(inputHandled).toBe(true);
        expect(mocks.fetchSnapshot).toHaveBeenCalledTimes(150);
        expect(maxActiveRequests).toBeLessThanOrEqual(4);
        expect(persistence.mock.calls.length).toBeLessThanOrEqual(38);
        expect(fullCacheParses).toBeLessThanOrEqual(38);
        expect(Object.values(storage.getState().sessions).every(row => row.metadataVersion === 2)).toBe(true);
        parser.mockRestore();
        expect(loadSessionWarmCache('review-startup-owner').snapshots.every(row => row.metadataVersion === 2)).toBe(true);
        expect(subject.nativeHistoryCursor).toBe(mode === 'changed' ? 'next' : undefined);
    } finally { clearTimeout(timer); parser.mockRestore(); persistence.mockRestore(); }
});


it('keeps healthy native rows progressing past a failed batch and retries without advancing the cursor', async () => {
    Object.assign(Platform, { OS: 'android' });
    const rows = Array.from({ length: 8 }, (_, index) => snapshot({ id: `partial-${index}` }));
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    subject.nativeHistoryCursor = 'previous';
    vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', nextCursor: 'next', hasMore: false,
        changes: rows.map((row, index) => ({ sessionId: row.id, revision: String(index + 1), deleted: false,
            lastMessageSeq: row.seq, metadataVersion: 2, agentStateVersion: 0 })),
    });
    mocks.fetchSnapshot.mockImplementation(async (_credentials, id: string) => {
        if (id === 'partial-0') throw new Error('one unavailable row');
        return snapshot({ id, metadataVersion: 2 });
    });
    await expect(subject.reconcileHistory()).rejects.toThrow('one unavailable row');
    expect(subject.nativeHistoryCursor).toBe('previous');
    expect(rows.slice(1).map(row => storage.getState().sessions[row.id].metadataVersion)).toEqual(Array(7).fill(2));
    mocks.fetchSnapshot.mockImplementation(async (_credentials, id: string) => snapshot({ id, metadataVersion: 2 }));
    await subject.reconcileHistory();
    expect(subject.nativeHistoryCursor).toBe('next');
    expect(storage.getState().sessions['partial-0'].metadataVersion).toBe(2);
});

it('does not resurrect a row deleted while its native batch request is in flight', async () => {
    Object.assign(Platform, { OS: 'android' });
    const rows = Array.from({ length: 4 }, (_, index) => snapshot({ id: `delete-batch-${index}` }));
    subject.sessionWarmCacheAccountKey = 'delete-batch-account';
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    const started = deferred<void>();
    const response = deferred<ApiSessionSnapshot>();
    mocks.fetchSnapshot.mockImplementation(async (_credentials, id: string) => {
        if (id === 'delete-batch-0') { started.resolve(); return response.promise; }
        return snapshot({ id, metadataVersion: 2 });
    });
    const pending = subject.reconcileHistory();
    await started.promise;
    sync.removeSessionLocally('delete-batch-0');
    response.resolve(snapshot({ id: 'delete-batch-0', metadataVersion: 2 }));
    await pending;
    expect(storage.getState().sessions['delete-batch-0']).toBeUndefined();
    expect(loadSessionWarmCache('delete-batch-account').snapshots.some(row => row.id === 'delete-batch-0')).toBe(false);
    expect(storage.getState().sessions['delete-batch-1'].metadataVersion).toBe(2);
});

it('stops native background batches at an account switch during the input turn', async () => {
    Object.assign(Platform, { OS: 'android' });
    const rows = Array.from({ length: 8 }, (_, index) => snapshot({ id: `switch-batch-${index}` }));
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    mocks.fetchSnapshot.mockImplementation(async (_credentials, id: string) => snapshot({ id, metadataVersion: 2 }));
    let switched = false;
    const input = setTimeout(() => {
        switched = true;
        subject.encryption = encryption();
        subject.credentials = { token: 'other-test-account' };
        storage.setState({ sessions: {}, sessionsData: [] });
    }, 0);
    try {
        await subject.reconcileHistory();
        expect(switched).toBe(true);
        expect(mocks.fetchSnapshot).toHaveBeenCalledTimes(4);
        expect(storage.getState().sessions).toEqual({});
        expect(subject.nativeHistoryCursor).toBeUndefined();
    } finally { clearTimeout(input); }
});


it('bounds native requests when an entire reconciliation batch fails', async () => {
    Object.assign(Platform, { OS: 'android' });
    const rows = Array.from({ length: 12 }, (_, index) => snapshot({ id: `offline-batch-${index}` }));
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    subject.nativeHistoryCursor = 'previous';
    mocks.fetchSnapshot.mockRejectedValue(new Error('network unavailable'));
    await expect(subject.reconcileHistory()).rejects.toThrow('network unavailable');
    expect(mocks.fetchSnapshot).toHaveBeenCalledTimes(4);
    expect(subject.nativeHistoryCursor).toBe('previous');
});

describe('complete detached portable source pagination', () => {
    function raw(seq: number, content?: any) {
        return { id: `portable-wire-${seq}`, seq, createdAt: seq, localId: null,
            content: content ?? { role: 'user', content: { type: 'text', text: `source text ${seq}` } } };
    }
    async function reader() {
        await sync.ensureSessionHydrated('writer-session');
        const cipher = subject.encryption.getSessionEncryption('writer-session');
        const decrypt = vi.fn(async (rows: any[]) => rows.map(row => raw(row.seq,
            row.seq === 1 ? { role: 'user', content: { type: 'text', text: 'EARLIEST_GOAL ' + 'x'.repeat(40000) } } : undefined)));
        vi.spyOn(cipher, 'createDetached').mockReturnValue({ decryptMessages: decrypt } as any);
        return decrypt;
    }
    function serveRows(count = 1) {
        mocks.apiRequest.mockImplementation(async (path: string) => {
            const query = new URL(path, 'http://test').searchParams;
            if (query.has('after_seq')) return { ok: true, json: async () => ({ messages: [], hasMore: false }) };
            const before = Number(query.get('before_seq'));
            const end = Math.min(count, before - 1);
            const start = Math.max(1, end - Number(query.get('limit')) + 1);
            const messages = Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => ({
                ...raw(start + index), content: { t: 'encrypted', c: 'AA==' },
            }));
            return { ok: true, json: async () => ({ messages, hasMore: start > 1 }) };
        });
    }
    it('reads past five source pages and 24k without changing the visible UI window', async () => {
        const decrypt = await reader();
        const visible = { marker: 'do not replace', isAtLatest: false } as any;
        storage.setState({ sessionMessages: { 'writer-session': visible } });
        mocks.apiRequest.mockImplementation(async (path: string) => {
            if (path.includes('after_seq=')) return { ok: true, json: async () => ({ messages: [], hasMore: false }) };
            const before = Number(new URL(path, 'http://test').searchParams.get('before_seq'));
            const seq = before > 7 ? 7 : before - 1;
            return { ok: true, json: async () => ({ messages: [{ ...raw(seq), content: { t: 'encrypted', c: 'AA==' } }], hasMore: seq > 1 }) };
        });
        const segment = await sync.readPortableContextSegment('writer-session');
        expect(decrypt).toHaveBeenCalledTimes(7);
        expect(segment.head).toEqual({ sessionId: 'writer-session', afterSeq: 0, throughSeq: 7 });
        expect(segment.items[0].text.length).toBeGreaterThan(40000);
        expect(segment.items[0].text).toContain('EARLIEST_GOAL');
        expect(storage.getState().sessionMessages['writer-session']).toBe(visible);
    });
    it('stops at an explicit clear and never decrypts earlier rows', async () => {
        const decrypt = await reader();
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, portableContextBoundary: {
            id: '6c6a92b2-7397-40ef-8e0e-4900c83f2c16', afterSeq: 4,
        } } }]);
        mocks.apiRequest.mockImplementation(async (path: string) => ({ ok: true, json: async () => path.includes('after_seq=')
            ? { messages: [], hasMore: false } : { messages: [3, 4, 5, 6].map(seq => ({ ...raw(seq), content: { t: 'encrypted', c: 'AA==' } })), hasMore: true } }));
        const segment = await sync.readPortableContextSegment('writer-session');
        expect(decrypt.mock.calls[0][0].map(row => row.seq)).toEqual([5, 6]);
        expect(segment.items.map(item => item.seq)).toEqual([5, 6]);
        expect(segment.head.afterSeq).toBe(4);
    });
    it('pins side chat before refresh, across pages and through upload while the parent keeps writing', async () => {
        const decrypt = await reader();
        const id = 'writer-session';
        const advance = (seq: number) => storage.getState().applySessions([{ ...storage.getState().sessions[id], seq, lastMessageAt: 1000 + seq }]);
        advance(501);
        const throughSeq = storage.getState().sessions[id].seq;
        let latest = throughSeq;
        serveRows(510);
        const serve = mocks.apiRequest.getMockImplementation()!;
        mocks.apiRequest.mockImplementation(async path => {
            advance(++latest);
            return serve(path);
        });
        advance(++latest);
        const segment = await sync.readPortableContextSegment(id, throughSeq);
        expect(segment.head).toEqual({ sessionId: id, afterSeq: 0, throughSeq: 501 });
        expect(segment.items.map(item => item.seq)).toEqual(Array.from({ length: 501 }, (_, i) => i + 1));
        expect(decrypt).toHaveBeenCalledTimes(2);
        expect(mocks.apiRequest.mock.calls[0][0]).toContain('before_seq=502&');
        advance(++latest);
        segment.assertCurrent();
        await segment.verifyCurrent();
        // A later strict read must not adopt the frozen prefix as complete history.
        serveRows(510);
        advance(510);
        expect((await sync.readPortableContextSegment(id)).head.throughSeq).toBe(510);
    });

    it('rechecks the pinned message and rejects a lost or replaced side chat boundary', async () => {
        await reader();
        serveRows(2);
        const segment = await sync.readPortableContextSegment('writer-session', 2);
        serveRows(1);
        await expect(segment.verifyCurrent()).rejects.toThrow('source-changed');
        mocks.apiRequest.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ ...raw(2), id: 'replaced' }], hasMore: false }) });
        await expect(segment.verifyCurrent()).rejects.toThrow('source-changed');
    });

    it('does not reuse stale history or relax identity and clear fences for side chat', async () => {
        await reader();
        const id = 'writer-session';
        serveRows(1);
        await expect(sync.readPortableContextSegment(id, 2)).rejects.toThrow('source-changed');
        serveRows(3);
        const segment = await sync.readPortableContextSegment(id, 2);
        const session = storage.getState().sessions[id];
        storage.getState().applySessions([{ ...session, seq: 3, metadata: { ...session.metadata!,
            portableContextBoundary: { id: '6c6a92b2-7397-40ef-8e0e-4900c83f2c16', afterSeq: 3 } } }]);
        expect(() => segment.assertCurrent()).toThrow('source-changed');
        await expect(sync.readPortableContextSegment(id, 2)).rejects.toThrow('source-changed');
    });

    it('keeps an empty post-clear prefix empty even if new rows arrive immediately', async () => {
        const decrypt = await reader();
        const id = 'writer-session';
        const session = storage.getState().sessions[id];
        storage.getState().applySessions([{ ...session, seq: 3, metadata: { ...session.metadata!,
            portableContextBoundary: { id: '6c6a92b2-7397-40ef-8e0e-4900c83f2c16', afterSeq: 2 } } }]);
        serveRows(3);
        const segment = await sync.readPortableContextSegment(id, 2);
        expect(segment.head).toEqual({ sessionId: id, afterSeq: 2, throughSeq: 2 });
        expect(segment.items).toEqual([]);
        expect(decrypt.mock.calls.flatMap(([rows]) => rows)).toEqual([]);
        await segment.verifyCurrent();
    });

    it('rejects an unavailable anchor check and a change in the parent thread', async () => {
        await reader();
        const id = 'writer-session';
        serveRows(2);
        const segment = await sync.readPortableContextSegment(id, 2);
        mocks.apiRequest.mockResolvedValueOnce({ ok: false, status: 503 });
        await expect(segment.verifyCurrent()).rejects.toThrow('source-changed');
        const session = storage.getState().sessions[id];
        storage.getState().applySessions([{ ...session, seq: 3, metadata: { ...session.metadata!, codexThreadId: 'other-thread' } }]);
        expect(() => segment.assertCurrent()).toThrow('source-changed');
    });

    it('rejects a newer source record after capture instead of silently dropping it', async () => {
        await reader();
        mocks.apiRequest.mockImplementation(async (path: string) => ({ ok: true, json: async () => ({
            messages: [{ ...raw(path.includes('after_seq=') ? 2 : 1), content: { t: 'encrypted', c: 'AA==' } }], hasMore: false,
        }) }));
        await expect(sync.readPortableContextSegment('writer-session')).rejects.toThrow('source-changed');
    });
    it('fences a live source event received after the last tail verification', async () => {
        await reader();
        mocks.apiRequest.mockImplementation(async (path: string) => ({ ok: true, json: async () => ({
            messages: path.includes('after_seq=') ? [] : [{ ...raw(1), content: { t: 'encrypted', c: 'AA==' } }], hasMore: false,
        }) }));
        const segment = await sync.readPortableContextSegment('writer-session');
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, seq: session.seq + 1 }]);
        expect(() => segment.assertCurrent()).toThrow('source-changed');
    });
    it('rejects a stalled source page rather than returning partial history', async () => {
        await reader();
        mocks.apiRequest.mockResolvedValue({ ok: true, json: async () => ({ messages: [], hasMore: true }) });
        await expect(sync.readPortableContextSegment('writer-session')).rejects.toThrow('pagination-stalled');
    });

    it('uses full 500-row detached pages without truncating a 1201-row source or touching the viewport', async () => {
        const decrypt = await reader();
        serveRows(1201);
        const segment = await sync.readPortableContextSegment('writer-session');
        expect(decrypt.mock.calls.map(call => call[0].length)).toEqual([500, 500, 201]);
        expect(segment.items).toHaveLength(1201);
        expect(segment.items.map(item => item.seq)).toEqual(Array.from({ length: 1201 }, (_, index) => index + 1));
        expect(segment.items[0].text).toContain('EARLIEST_GOAL');
        expect(segment.head.throughSeq).toBe(1201);
        const pages = mocks.apiRequest.mock.calls.map(call => call[0]).filter(path => path.includes('before_seq='));
        expect(pages.every(path => path.endsWith('limit=500'))).toBe(true);
    });

    it('reuses only complete verified source data while refreshing authority and protecting it from caller mutation', async () => {
        const decrypt = await reader();
        serveRows();
        const first = await sync.readPortableContextSegment('writer-session');
        first.items[0].text = 'caller-local edit';
        first.head.throughSeq = 999;
        mocks.apiRequest.mockClear();
        vi.mocked(sync.refreshConversationSession).mockClear();
        const second = await sync.readPortableContextSegment('writer-session');
        expect(second.items[0].text).toContain('EARLIEST_GOAL');
        expect(second.head.throughSeq).toBe(1);
        expect(decrypt).toHaveBeenCalledTimes(1);
        expect(sync.refreshConversationSession).toHaveBeenCalledTimes(2);
        expect(mocks.apiRequest.mock.calls.map(call => call[0])).toEqual(['/v3/sessions/writer-session/messages?after_seq=1&limit=1']);
        await first.verifyCurrent();
        expect(mocks.apiRequest.mock.calls.at(-1)![0]).toContain('after_seq=1&');
    });

    it.each(['seq', 'last-message', 'clear', 'native-thread', 'lifecycle', 'deletion-generation', 'session-key', 'blob-key'])(
        'rescans complete history when %s changes', async kind => {
            const decrypt = await reader();
            serveRows();
            await sync.readPortableContextSegment('writer-session');
            const session = storage.getState().sessions['writer-session'];
            if (kind === 'seq') storage.getState().applySessions([{ ...session, seq: session.seq + 1 }]);
            if (kind === 'last-message') storage.getState().applySessions([{ ...session, lastMessageAt: 777 }]);
            if (kind === 'clear') storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!,
                portableContextBoundary: { id: '6c6a92b2-7397-40ef-8e0e-4900c83f2c16', afterSeq: 0 } } }]);
            if (kind === 'native-thread') storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, codexThreadId: 'other-native' } }]);
            if (kind === 'lifecycle') storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, lifecycleState: 'archived' } }]);
            if (kind === 'deletion-generation') subject.sessionDeletionMutationGenerations.set('writer-session', 3);
            if (kind === 'blob-key') subject.encryption.sessionBlobKeys.set('writer-session', new Uint8Array(32));
            if (kind === 'session-key') {
                subject.encryption.removeSessionEncryption('writer-session');
                await subject.encryption.initializeSessions(new Map([['writer-session', null]]));
                vi.spyOn(subject.encryption.getSessionEncryption('writer-session'), 'createDetached').mockReturnValue({ decryptMessages: decrypt } as any);
            }
            await sync.readPortableContextSegment('writer-session');
            expect(decrypt).toHaveBeenCalledTimes(2);
        },
    );

    it('never reuses data across encryption owners even when every session ID and metadata value is the same', async () => {
        const firstDecrypt = await reader();
        serveRows();
        await sync.readPortableContextSegment('writer-session');
        subject.encryption = encryption();
        const secondDecrypt = await reader();
        await sync.readPortableContextSegment('writer-session');
        expect(firstDecrypt).toHaveBeenCalledTimes(1);
        expect(secondDecrypt).toHaveBeenCalledTimes(1);
    });

    it('invalidates a cached segment when its mandatory tail proof finds unseen new rows', async () => {
        const decrypt = await reader();
        serveRows();
        await sync.readPortableContextSegment('writer-session');
        mocks.apiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [raw(2)], hasMore: false }) });
        await expect(sync.readPortableContextSegment('writer-session')).rejects.toThrow('source-changed');
        await sync.readPortableContextSegment('writer-session');
        expect(decrypt).toHaveBeenCalledTimes(2);
    });

    it('does not cache an undecryptable scan or a failed final proof', async () => {
        const decrypt = await reader();
        serveRows();
        decrypt.mockResolvedValueOnce([null] as any);
        await expect(sync.readPortableContextSegment('writer-session')).rejects.toThrow('decryption-failed');
        await sync.readPortableContextSegment('writer-session');
        expect(decrypt).toHaveBeenCalledTimes(2);
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, seq: session.seq + 1 }]);
        const normal = mocks.apiRequest.getMockImplementation()!;
        mocks.apiRequest.mockImplementationOnce(normal).mockResolvedValueOnce({ ok: false, status: 503 });
        await expect(sync.readPortableContextSegment('writer-session')).rejects.toThrow('source-changed');
        await sync.readPortableContextSegment('writer-session');
        expect(decrypt).toHaveBeenCalledTimes(4);
    });

    it('keeps recovered complete tool originals and encrypted attachment keys intact on cache reuse', async () => {
        const decrypt = await reader();
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, machineId: 'machine', flavor: 'codex' } }]);
        const records = [
            { role: 'session', content: { type: 'session', data: { id: 'missing-result', time: 1, role: 'agent', turn: 'root-turn',
                ev: { t: 'tool-call-end', call: 'missing-call' } } } },
            { role: 'session', content: { type: 'session', data: { id: 'image', time: 2, role: 'user',
                ev: { t: 'file', ref: 'sessions/writer-session/attachments/image.png', name: '图🙂.png', size: 32,
                    image: { width: 10, height: 20 } } } } },
        ];
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, records[row.seq - 1])));
        mocks.machineRPC.mockResolvedValue({ success: true, outputText: 'COMPLETE_ORIGINAL🙂'.repeat(5000), isError: false, nextTextOffset: null });
        serveRows(2);
        const first = await sync.readPortableContextSegment('writer-session');
        const second = await sync.readPortableContextSegment('writer-session');
        expect(second.items).toEqual(first.items);
        expect(second.items[0].text).toContain('COMPLETE_ORIGINAL🙂'.repeat(5000));
        expect(second.items[1].attachments?.[0]).toMatchObject({ name: '图🙂.png', encrypted: true });
        expect(second.blobKey).toBe(first.blobKey);
        expect(second.blobKey).toHaveLength(44);
        expect(decrypt).toHaveBeenCalledTimes(1);
        expect(mocks.machineRPC).toHaveBeenCalledTimes(1);
    });

    it('does not cache a known gap whose original native result may become available later', async () => {
        const decrypt = await reader();
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, machineId: 'machine', flavor: 'codex' } }]);
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, { role: 'session', content: { type: 'session', data: {
            id: 'missing-result', time: 1, role: 'agent', turn: 'root-turn', ev: { t: 'tool-call-end', call: 'missing-call' },
        } } })));
        mocks.machineRPC.mockResolvedValueOnce({ success: false }).mockResolvedValue({ success: true,
            outputText: 'late durable original', isError: false, nextTextOffset: null });
        serveRows();
        expect((await sync.readPortableContextSegment('writer-session')).items[0].nativeResultMissing).toBe(true);
        expect((await sync.readPortableContextSegment('writer-session')).items[0].text).toContain('late durable original');
        await sync.readPortableContextSegment('writer-session');
        expect(decrypt).toHaveBeenCalledTimes(2);
        expect(mocks.machineRPC).toHaveBeenCalledTimes(2);
    });

    it('caches non-recoverable antigravity tool-result omissions on repeat scans', async () => {
        const decrypt = await reader();
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, machineId: 'machine', flavor: 'antigravity' } }]);
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, { role: 'session', content: { type: 'session', data: {
            id: 'missing-result', time: 1, role: 'agent', turn: 'root-turn', ev: { t: 'tool-call-end', call: 'missing-call' },
        } } })));
        serveRows();
        const first = await sync.readPortableContextSegment('writer-session');
        const second = await sync.readPortableContextSegment('writer-session');
        expect(first.items[0].nativeResultMissing).toBe(true);
        expect(first.items[0].text).toContain('The older provider did not retain a recoverable original tool result');
        expect(second.items).toEqual(first.items);
        expect(decrypt).toHaveBeenCalledTimes(1);
        expect(mocks.machineRPC).not.toHaveBeenCalled();
    });

    it.each([
        ['codex', 4],
        ['claude', 2],
    ] as const)('recovers multiple missing %s native tool results with bounded concurrency <= %d', async (flavor, cap) => {
        const decrypt = await reader();
        const session = storage.getState().sessions['writer-session'];
        storage.getState().applySessions([{ ...session, metadata: { ...session.metadata!, machineId: 'machine', flavor } }]);
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, { role: 'session', content: { type: 'session', data: {
            id: `missing-${row.seq}`, time: row.seq, role: 'agent', turn: 'root-turn', ev: { t: 'tool-call-end', call: `call-${row.seq}` },
        } } })));
        let active = 0;
        let maxActive = 0;
        mocks.machineRPC.mockImplementation(async (_machine: string, _method: string, params: any) => {
            active++;
            maxActive = Math.max(maxActive, active);
            await new Promise(resolve => setTimeout(resolve, 15));
            active--;
            return { success: true, outputText: `recovered-${params.toolCallId}`, isError: false, nextTextOffset: null };
        });
        serveRows(6);
        const segment = await sync.readPortableContextSegment('writer-session');
        expect(maxActive).toBeGreaterThan(1);
        expect(maxActive).toBeLessThanOrEqual(cap);
        expect(segment.items.map(item => item.text)).toEqual(
            Array.from({ length: 6 }, (_, i) => expect.stringContaining(`recovered-call-${i + 1}`)),
        );
    });

    it('evicts least-recently-read segments by count and rereads them without losing source content', async () => {
        const decrypt = await reader();
        serveRows();
        const base = storage.getState().sessions['writer-session'];
        const cipher = subject.encryption.getSessionEncryption(base.id);
        const key = subject.encryption.getSessionBlobKey(base.id);
        for (let index = 0; index < 33; index++) {
            const id = `source-${index}`;
            storage.getState().applySessions([{ ...base, id }]);
            subject.encryption.sessionEncryptions.set(id, cipher);
            subject.encryption.sessionBlobKeys.set(id, key);
            await sync.readPortableContextSegment(id);
        }
        await sync.readPortableContextSegment('source-32');
        expect(decrypt).toHaveBeenCalledTimes(33);
        expect((await sync.readPortableContextSegment('source-0')).items[0].text).toContain('EARLIEST_GOAL');
        expect(decrypt).toHaveBeenCalledTimes(34);
    });

    it('declines to cache an oversized segment while returning every original character', async () => {
        const decrypt = await reader();
        const text = '大🙂'.repeat(3_000_000);
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, {
            role: 'user', content: { type: 'text', text },
        })));
        serveRows();
        expect((await sync.readPortableContextSegment('writer-session')).items[0].text).toBe(text);
        expect((await sync.readPortableContextSegment('writer-session')).items[0].text).toBe(text);
        expect(decrypt).toHaveBeenCalledTimes(2);
    });

    it('also evicts by cumulative bytes when individual complete segments fit the cache', async () => {
        const decrypt = await reader();
        const text = 'x'.repeat(4_600_000);
        decrypt.mockImplementation(async (rows: any[]) => rows.map(row => raw(row.seq, {
            role: 'user', content: { type: 'text', text },
        })));
        const base = storage.getState().sessions['writer-session'];
        const cipher = subject.encryption.getSessionEncryption(base.id);
        const key = subject.encryption.getSessionBlobKey(base.id);
        for (const id of ['large-a', 'large-b']) {
            storage.getState().applySessions([{ ...base, id }]);
            subject.encryption.sessionEncryptions.set(id, cipher);
            subject.encryption.sessionBlobKeys.set(id, key);
        }
        serveRows();
        expect((await sync.readPortableContextSegment('large-a')).items[0].text.length).toBe(text.length);
        await sync.readPortableContextSegment('large-b');
        await sync.readPortableContextSegment('large-b');
        expect(decrypt).toHaveBeenCalledTimes(2);
        expect((await sync.readPortableContextSegment('large-a')).items[0].text.length).toBe(text.length);
        expect(decrypt).toHaveBeenCalledTimes(3);
    });
});

it('does not resurrect staged pre-clear context while target encryption is in flight', async () => {
    await sync.ensureSessionHydrated('writer-session');
    const current = storage.getState().sessions['writer-session'];
    storage.getState().applySessions([{ ...current, metadata: { ...current.metadata!, continuationOfSessionId: 'older', continuationContext: 'PRE_CLEAR_SECRET' } }]);
    const encrypted = deferred<string>(); const encrypting = deferred<void>();
    vi.spyOn(subject.encryption.getSessionEncryption(current.id), 'encryptRawRecord').mockImplementation(() => {
        encrypting.resolve(); return encrypted.promise;
    });
    vi.spyOn(subject, 'getSendSync').mockReturnValue({ invalidate: () => undefined });
    const sending = sync.sendMessage(current.id, 'Current request');
    await encrypting.promise;
    const live = storage.getState().sessions[current.id];
    const { continuationContext: _context, ...metadata } = live.metadata!;
    storage.getState().applySessions([{ ...live, metadata: { ...metadata, portableContextBoundary: {
        id: '6c6a92b2-7397-40ef-8e0e-4900c83f2c16', afterSeq: 100,
    } } }]);
    encrypted.resolve('old-encrypted-prompt');
    await expect(sending).rejects.toThrow('conversation-context-changed');
    expect(subject.pendingOutbox.size).toBe(0);
});

it('rejects a cancelled switch id before native worker recovery, encryption, or outbox admission', async () => {
    await sync.ensureSessionHydrated('writer-session');
    const recovery = vi.spyOn(subject.sessionSendRecovery, 'ensure');
    const encrypt = vi.spyOn(subject.encryption.getSessionEncryption('writer-session'), 'encryptRawRecord');
    await expect(sync.sendMessage('writer-session', 'stale first input', { conversationSwitchRequestId: 'cancelled-request' })).rejects.toThrow();
    expect(recovery).not.toHaveBeenCalled();
    expect(encrypt).not.toHaveBeenCalled();
    expect(subject.pendingOutbox.size).toBe(0);
});


it('does not resume a cancelled candidate after its Codex grant finishes preparing', async () => {
    await sync.ensureSessionHydrated('writer-session');
    const session = storage.getState().sessions['writer-session'];
    const rootId = 'recovery-root';
    storage.getState().applySessions([
        { ...session, id: rootId, metadata: { ...session.metadata!, machineId: 'machine', conversationActiveSessionId: rootId,
            conversationSwitch: { id: 'switch-id', sourceSessionId: rootId, targetSessionId: session.id } } },
        { ...session, metadata: { ...session.metadata!, machineId: 'machine', flavor: 'codex', conversationRootSessionId: rootId,
            continuationOfSessionId: rootId }, agentState: { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'failed-turn' } } },
    ]);
    const grantReady = deferred<any>(); const grantStarted = deferred<void>();
    const { TokenStorage } = await import('@/auth/tokenStorage');
    vi.spyOn(TokenStorage, 'getCredentials').mockResolvedValue({ token: 'synthetic-auth', secret: 'synthetic-secret' });
    const accounts = await import('./apiCodexAccounts');
    vi.spyOn(accounts, 'createCodexSessionGrant').mockImplementation(async () => { grantStarted.resolve(); return grantReady.promise; });
    vi.spyOn(subject.sessionSendRecovery, 'ensure').mockImplementation(async (...args: unknown[]) => {
        await (args[2] as () => Promise<unknown>)();
    });
    const send = sync.sendMessage(session.id, 'Old pending request', { conversationSwitchRequestId: 'switch-id' });
    await grantStarted.promise;
    const root = storage.getState().sessions[rootId];
    storage.getState().applySessions([{ ...root, metadata: { ...root.metadata!, conversationSwitch: undefined } }]);
    grantReady.resolve({ grant: 'x'.repeat(43), profile: { id: '00000000-0000-4000-8000-000000000001' } });
    await expect(send).rejects.toThrow('local-message-session-unavailable');
    expect(mocks.machineRPC).not.toHaveBeenCalled();
    expect(subject.pendingOutbox.size).toBe(0);
});


it('yields during native tombstone replay and batches cache/store work even for absent sessions', async () => {
    Object.assign(Platform, { OS: 'android' });
    subject.sessionWarmCacheAccountKey = 'tombstone-review';
    const rows = Array.from({ length: 150 }, (_, i) => snapshot({ id: `live-${i}` }));
    await subject.writeSessionSnapshots(async () => rows, { replace: false });
    subject.nativeHistoryCursor = 'before-deletions';
    const changes = Array.from({ length: 500 }, (_, i) => ({ sessionId: `absent-${i}`, revision: String(i + 1),
        deleted: true, lastMessageSeq: 0, metadataVersion: 0, agentStateVersion: 0 }));
    vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes, nextCursor: 'after-deletions', hasMore: false });
    let inputHandled = false;
    const timer = setTimeout(() => { inputHandled = true; }, 0);
    const stringify = vi.spyOn(JSON, 'stringify');
    let notifications = 0;
    const unsubscribe = storage.subscribe(() => { notifications++; });
    try {
        await subject.reconcileNativeHistory(subject.credentials);
        expect(inputHandled).toBe(true);
        expect(stringify.mock.calls.filter(([value]) => (value as any)?.accountId === 'tombstone-review').length).toBeLessThanOrEqual(1);
        expect(notifications).toBeLessThanOrEqual(2);
        expect(Object.keys(storage.getState().sessions)).toHaveLength(150);
    } finally { clearTimeout(timer); unsubscribe(); stringify.mockRestore(); }
});


it('never blocks foreground opening behind a background hydration waiting for that same route', async () => {
    Object.assign(Platform, { OS: 'android' });
    const response = deferred<any>();
    mocks.fetchSnapshot.mockReturnValueOnce(response.promise);
    const background = sync.ensureSessionHydrated('writer-session');
    const owner = sync.beginSessionRoute('writer-session');
    mocks.apiRequest.mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [], hasMore: false }) });
    response.resolve(snapshot());
    const opening = sync.openSession('writer-session', owner);
    void opening.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const result = await Promise.race([opening, new Promise(resolve => { timer = setTimeout(() => resolve('blocked'), 200); })]);
        expect(result).toBe('ready');
    } finally {
        if (timer) clearTimeout(timer);
        sync.leaveSessionRoute(owner); await background; await opening.catch(() => undefined);
    }
});

it.each(['back', 'replacement', 'account-switch'])(
    'preserves deferred native reconnect reconciliation after opening ends (%s)', async mode => {
        Object.assign(Platform, { OS: 'android' });
        subject.initialSessionBootstrapDeferred = false;
        subject.boundedSessionBootstrapDeferred = false;
        subject.historyReconciliationDeferred = false;
        const bootstrap = deferred<void>();
        subject.sessionBootstrapInFlight = bootstrap.promise;
        vi.spyOn(subject, 'requestBoundedSessionBootstrap').mockImplementation(() => undefined);
        const reconcile = vi.spyOn(subject, 'reconcileHistory').mockResolvedValue(undefined);
        const owner = sync.beginSessionRoute('opening-session');
        let replacement: ReturnType<typeof sync.beginSessionRoute> | undefined;
        try {
            await subject.refreshSessionsAfterReconnect();
            expect(subject.historyReconciliationDeferred).toBe(true);
            sync.leaveSessionRoute(owner);
            await Promise.resolve();
            if (mode === 'replacement') replacement = sync.beginSessionRoute('next-session');
            if (mode === 'account-switch') subject.credentials = { token: 'new-account' };
            bootstrap.resolve();
            await new Promise(resolve => setTimeout(resolve, 0));
            if (mode === 'replacement') {
                expect(reconcile).not.toHaveBeenCalled();
                expect(subject.historyReconciliationDeferred).toBe(true);
                sync.leaveSessionRoute(replacement!);
                await new Promise(resolve => setTimeout(resolve, 0));
            }
            expect(reconcile).toHaveBeenCalledTimes(mode === 'account-switch' ? 0 : 1);
        } finally {
            bootstrap.resolve();
            sync.leaveSessionRoute(replacement ?? owner);
            subject.sessionBootstrapInFlight = null;
        }
    },
);

it('bounds tombstone pruning while an older writer overlaps an entire native replay', async () => {
    Object.assign(Platform, { OS: 'android' });
    subject.nativeHistoryCursor = 'before';
    const response = deferred<ApiSessionSnapshot[]>();
    const older = subject.writeSessionSnapshots(() => response.promise);
    const changes = Array.from({ length: 500 }, (_, i) => ({ sessionId: `prune-${i}`, revision: String(i + 1),
        deleted: true, lastMessageSeq: 0, metadataVersion: 0, agentStateVersion: 0 }));
    vi.mocked(fetchSessionChanges).mockResolvedValue({ kind: 'page', changes, nextCursor: 'after', hasMore: false });
    const refreshes = subject.inFlightSessionRefreshes as Set<{ mutationGeneration: number }>;
    const iterations = vi.spyOn(refreshes, Symbol.iterator);
    try {
        await subject.reconcileNativeHistory(subject.credentials);
        expect(iterations.mock.calls.length).toBeLessThanOrEqual(Math.ceil(changes.length / 64) + 2);
    } finally {
        response.resolve([snapshot({ id: 'prune-0' }), snapshot({ id: 'prune-499' })]);
        await older;
        iterations.mockRestore();
    }
    expect(storage.getState().sessions['prune-0']).toBeUndefined();
    expect(storage.getState().sessions['prune-499']).toBeUndefined();
    expect(subject.sessionDeletionMutationGenerations.size).toBe(0);
});

describe('conversation snooze writes', () => {
    it('updates only the stable root and surfaces the active worker’s new approval on the same row', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const root = storage.getState().sessions['writer-session'];
        const metadata = { ...root.metadata!, machineId: 'machine', path: '/project' };
        const active = { ...root, id: 'worker', metadata: { ...metadata, conversationRootSessionId: root.id, continuationOfSessionId: root.id } };
        storage.getState().applySessions([{ ...root, metadata: { ...metadata, conversationActiveSessionId: active.id } }, active]);
        const row = () => storage.getState().sessionListViewData?.find(item => item.type === 'active-sessions')?.sessions[0];
        await sync.setSessionSnooze(root.id, undefined, null);
        expect(row()).toMatchObject({ id: root.id, executionSessionId: active.id, snoozeUntil: null });
        expect(storage.getState().sessions[active.id].metadata?.sessionSnooze).toBeUndefined();
        await sync.acknowledgeSessionSnooze(active.id);
        expect(mocks.updateMetadata).toHaveBeenCalledTimes(1);
        storage.getState().applySessions([{ ...active, agentState: { requests: { req: { tool: 'Bash', arguments: {} } } } }]);
        expect(row()?.snoozeUntil).toBeTypeOf('number');
        await sync.acknowledgeSessionSnooze(active.id);
        expect(row()?.snoozeUntil).toBeUndefined();
        expect(mocks.updateMetadata.mock.calls.map(call => call[0])).toEqual([root.id, root.id]);
    });

    it('does not hide a session on failed save, or let a stale cancellation overwrite a reschedule', async () => {
        await sync.ensureSessionHydrated('writer-session');
        const id = 'writer-session';
        const saved = () => storage.getState().sessions[id].metadata?.sessionSnooze;
        mocks.updateMetadata.mockRejectedValueOnce(new Error('offline'));
        await expect(sync.setSessionSnooze(id, undefined, null)).rejects.toThrow('offline');
        expect(saved()).toBeUndefined();
        await sync.setSessionSnooze(id, undefined, null);
        const old = saved() as { at: number; until: null };
        const later = Date.now() + 60000;
        await sync.setSessionSnooze(id, old, later);
        await expect(sync.setSessionSnooze(id, old, undefined)).rejects.toThrow();
        expect(saved()).toMatchObject({ until: later });
    });
});

it('commits realtime conversation time, verified user time and sequence in one list update', async () => {
    await sync.ensureSessionHydrated('writer-session');
    subject.sessionWarmCacheAccountKey = 'realtime-clocks';
    saveSessionWarmSnapshots('realtime-clocks', [snapshot()]);
    const crypto = subject.encryption.getSessionEncryption('writer-session');
    crypto.encryptor.decrypt = async () => [{
        role: 'user', content: { type: 'text', text: 'synthetic-message' }, meta: { userSentAt: 35 },
    }];
    subject.historyWindows.set('writer-session', { isAtLatest: false });
    const persist = vi.spyOn(subject, 'persistSessionUserTime').mockImplementation(() => undefined);
    const apply = vi.spyOn(subject, 'applySessions');
    try {
        await subject.handleUpdate(envelope({ t: 'new-message', sid: 'writer-session', message: {
            id: 'realtime-clock-wire', seq: 3, localId: null, createdAt: 40, updatedAt: 40,
            content: { t: 'encrypted', c: 'AA==' },
        } }, 9001, 41));
        expect(storage.getState().sessions['writer-session']).toMatchObject({
            seq: 3, lastMessageAt: 40, lastUserMessageAt: 35, updatedAt: 41,
        });
        expect(loadSessionWarmCache('realtime-clocks').snapshots[0]).toMatchObject({
            lastMessageAt: 40, lastUserMessageAt: 35,
        });
        expect(persist).toHaveBeenCalledOnce();
        expect(apply).toHaveBeenCalledOnce();
    } finally {
        apply.mockRestore();
        persist.mockRestore();
    }
});
