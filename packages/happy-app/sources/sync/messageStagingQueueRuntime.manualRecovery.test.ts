import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { AttachmentPreview } from './attachmentTypes';
import { projectConversationStagedMessages } from './conversationStagingProjection';

const mocks = vi.hoisted(() => ({
    stores: new Map<string, Map<string, string>>(), held: new Set<string>(), active: true, failQueueSave: false,
    failRemovalOf: undefined as string | undefined,
    account: { key: 'synthetic-account-a', scope: 'synthetic-scope-a', generation: 'synthetic-generation-a', serverUrl: 'https://synthetic.invalid' },
    credentials: { token: 'synthetic-local-test-token-a' },
    send: vi.fn(async (..._args: any[]) => {}), deliver: vi.fn(async (..._args: any[]) => {}), steer: vi.fn(async (..._args: any[]) => {}),
    state: {} as any,
}));
vi.mock('./roleConfigurationHandoff', () => ({ prepareRoleConfigurationSessionMessage: () => null }));
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    data: Map<string, string>;
    constructor({ id }: { id: string }) {
        if (!mocks.stores.has(id)) mocks.stores.set(id, new Map());
        this.data = mocks.stores.get(id)!;
    }
    getString(key: string) { return this.data.get(key); }
    set(key: string, value: string) {
        if (key === 'queue-v1' && mocks.failQueueSave) throw new Error('Synthetic queue quota exceeded');
        if (key === 'queue-v1' && mocks.failRemovalOf
            && !JSON.parse(value).messages.some((message: { id: string }) => message.id === mocks.failRemovalOf)) {
            throw new Error('Synthetic accepted-copy cleanup failed');
        }
        this.data.set(key, value);
    }
    clearAll() { this.data.clear(); }
} }));
vi.mock('@/auth/accountRuntime', () => ({
    getRuntimeAccountSelection: () => mocks.account,
    getActiveAccountKey: () => mocks.account.key,
    accountRuntimeCurrent: () => mocks.active,
    accountStorageId: (id = 'default') => `${id}-account-${mocks.account.scope}`,
}));
vi.mock('@/utils/sessionUtils', () => ({ resolveSessionState: (session: any) => ({ state: session.state, isConnected: true }) }));
vi.mock('./storage', () => ({ storage: { getState: () => mocks.state } }));
vi.mock('./sync', () => ({ sync: {
    getCredentials: () => mocks.credentials,
    sendMessage: (...args: any[]) => mocks.send(...args), deliverStagedOutbox: (...args: any[]) => mocks.deliver(...args),
    discardBlockedStagedOutbox: async () => {}, discardDeferredStagedOutbox: () => {},
} }));
vi.mock('./ops', () => ({ sessionSteer: (...args: any[]) => mocks.steer(...args) }));
vi.mock('./messageMeta', () => ({ resolveMessageModeMeta: () => ({ model: 'synthetic-selected-model' }) }));
vi.mock('./stagedAttachmentStorage', async () => import('./stagedAttachmentStorage.web'));

const urls = new Set<string>();
function image(): AttachmentPreview {
    const uri = URL.createObjectURL(new Blob([Uint8Array.from([0, 255, 17, 128, 42, 10])], { type: 'image/png' }));
    urls.add(uri);
    return { id: 'synthetic-image', uri, width: 2, height: 3, size: 6, mimeType: 'image/png', name: 'synthetic.png',
        canvasReview: { canvasId: 'synthetic-canvas', mark: { id: 'synthetic-mark', number: 1, pageId: 'synthetic-page',
            bounds: { x: 1, y: -2, w: 3, h: 4 }, ids: ['synthetic-shape'] },
        assets: [{ id: 'synthetic-asset', versionId: 'synthetic-version', name: 'Synthetic asset.png' }] } };
}
function submission() {
    return {
        prompt: 'Synthetic model-only context\n  Exact prompt ending  \n', images: [image()],
        draftText: '  原样草稿\nsynthetic second line  \n', displayText: '  Synthetic visible text\n',
        annotations: [{ id: 'synthetic-annotation', revision: 2, messageId: 'synthetic-message', quote: 'synthetic quote', anchorText: 'synthetic quote',
            start: 0, end: 15, comment: 'synthetic comment', context: { before: 'synthetic before', after: 'synthetic after' } }],
        annotationReview: { version: 1 as const, items: [{ id: 'synthetic-annotation', messageId: 'synthetic-message', quote: 'synthetic quote', comment: 'synthetic review' }], text: 'synthetic review text' },
        fileReference: { path: '/synthetic/note.md', hash: 'synthetic-hash', quote: 'synthetic file quote',
            artifact: { workspaceId: 'synthetic-workspace', artifactId: 'synthetic-artifact', expectedRevision: 'synthetic-revision', versionId: 'synthetic-version' } },
    };
}

beforeEach(() => {
    vi.resetModules(); mocks.stores.clear(); mocks.held.clear(); mocks.send.mockReset(); mocks.deliver.mockReset(); mocks.steer.mockReset();
    mocks.active = true; mocks.failQueueSave = false; mocks.failRemovalOf = undefined;
    mocks.account = { key: 'synthetic-account-a', scope: 'synthetic-scope-a', generation: 'synthetic-generation-a', serverUrl: 'https://synthetic.invalid' };
    mocks.credentials = { token: 'synthetic-local-test-token-a' };
    mocks.state = {
        sessions: { s: { state: 'completed', hasPendingLocalMessages: false, metadata: { conversationRootSessionId: 'synthetic-root', capabilities: { codexSteer: true } },
            agentState: { turnStatus: { status: 'completed', turnId: 'synthetic-old-turn' } } } },
        settings: {}, socketStatus: 'connected', applyPendingMessageSessions: (ids: Set<string>) => {
            mocks.state.sessions.s.hasPendingLocalMessages = ids.has('s');
        },
    };
    vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    let tab = 'synthetic-original-tab';
    vi.stubGlobal('document', {});
    vi.stubGlobal('window', { sessionStorage: { getItem: () => tab, setItem: (_key: string, value: string) => { tab = value; } } });
    vi.stubGlobal('navigator', { locks: { request: (name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => {
        if (mocks.held.has(name)) return callback(null);
        mocks.held.add(name); return callback({ name });
    } } });
});
afterEach(() => { for (const uri of urls) URL.revokeObjectURL(uri); urls.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function storedBlobs() {
    return new Promise<{ key: IDBValidKey; blob: Blob }[]>((resolve, reject) => {
        const request = indexedDB.open('paws-staged-attachments-v1', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('attachments');
        request.onsuccess = () => {
            const db = request.result, tx = db.transaction('attachments', 'readonly'), store = tx.objectStore('attachments');
            const keys = store.getAllKeys(), blobs = store.getAll();
            tx.oncomplete = () => { db.close(); resolve(keys.result.map((key, index) => ({ key, blob: blobs.result[index] as Blob }))); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        };
        request.onerror = () => reject(request.error);
    });
}
function persistedQueues() {
    return [...mocks.stores].filter(([, store]) => store.has('queue-v1')).map(([namespace, store]) => ({ namespace, raw: store.get('queue-v1')! }));
}
const settleStale = async (action: () => Promise<unknown>) => { try { await action(); } catch { /* A stale owner may reject or become inert; it must never mutate either account. */ } };

describe('durable manual switch recovery in the real Web staging runtime', () => {
    it('reloads exact draft/context and real Blob bytes without replaying or marking the idle source busy', async () => {
        const first = await import('./messageStagingQueueRuntime');
        const original = submission();
        const receipt = await first.preserveConversationSwitchDraft('s', original);
        expect(receipt).toEqual(expect.objectContaining({ accepted: expect.any(Function), failed: expect.any(Function) }));
        const admitted = first.messageStagingQueue.getSnapshot().messages[0];
        expect(admitted).toMatchObject({ text: original.prompt, draftText: original.draftText, displayText: original.displayText,
            annotations: original.annotations, annotationReview: original.annotationReview, fileReference: original.fileReference,
            status: 'sending', deliveryUncertain: true, manualRecovery: { kind: 'conversation-switch', rootSessionId: 'synthetic-root' } });
        expect(first.messageStagingQueue.getSnapshot().barriers).toEqual({});
        expect(mocks.state.sessions.s).toMatchObject({ state: 'completed', hasPendingLocalMessages: false });
        expect(await storedBlobs()).toHaveLength(1);
        URL.revokeObjectURL(original.images[0].uri);
        mocks.held.clear(); vi.resetModules();
        const reloaded = await import('./messageStagingQueueRuntime');
        await reloaded.initializeMessageStagingQueue();
        const restored = reloaded.messageStagingQueue.getSnapshot().messages[0];
        expect(restored).toMatchObject({ text: original.prompt, draftText: original.draftText, displayText: original.displayText,
            annotations: original.annotations, annotationReview: original.annotationReview, fileReference: original.fileReference,
            status: 'failed', deliveryUncertain: true, manualRecovery: admitted.manualRecovery });
        expect(restored.attachmentsExpired).not.toBe(true);
        expect(restored.attachments![0].canvasReview).toEqual(original.images[0].canvasReview);
        expect(new Uint8Array(await (await fetch(restored.attachments![0].uri)).arrayBuffer())).toEqual(Uint8Array.from([0, 255, 17, 128, 42, 10]));
        reloaded.messageStagingQueue.refresh(); await reloaded.messageStagingQueue.steer(restored.id);
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled(); expect(mocks.steer).not.toHaveBeenCalled();
        expect(mocks.state.sessions.s.hasPendingLocalMessages).toBe(false);
        expect(reloaded.messageStagingQueue.getSnapshot().barriers).toEqual({});
    });

    it('captures all mutable submission context before awaiting attachment persistence', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        await runtime.initializeMessageStagingQueue();
        const original = submission(), expected = structuredClone(original), realFetch = globalThis.fetch;
        const response = await realFetch(original.images[0].uri);
        let release!: (value: Response) => void, started!: () => void;
        const arrived = new Promise<void>(resolve => { started = resolve; });
        vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
            if (input === expected.images[0].uri) { started(); return new Promise<Response>(resolve => { release = resolve; }); }
            return realFetch(input, init);
        });
        const preserving = runtime.preserveConversationSwitchDraft('s', original);
        await arrived;
        original.prompt = 'mutated prompt'; original.draftText = 'mutated draft'; original.displayText = 'mutated display';
        original.annotations[0].comment = 'mutated annotation'; original.annotations[0].context.before = 'mutated context';
        original.annotationReview.items[0].comment = 'mutated review'; original.annotationReview.text = 'mutated review text';
        original.fileReference.artifact.expectedRevision = 'mutated revision'; original.fileReference.quote = 'mutated file quote';
        original.images[0].name = 'mutated.png'; original.images[0].canvasReview!.mark.bounds.x = 999;
        original.images[0].canvasReview!.mark.ids.push('mutated-shape'); original.images[0].canvasReview!.assets[0].name = 'mutated asset';
        expect(runtime.messageStagingQueue.getSnapshot().messages).toEqual([]);
        release(response); await preserving;
        expect(runtime.messageStagingQueue.getSnapshot().messages[0]).toMatchObject({ text: expected.prompt, draftText: expected.draftText,
            displayText: expected.displayText, annotations: expected.annotations, annotationReview: expected.annotationReview, fileReference: expected.fileReference,
            attachments: [expect.objectContaining({ name: expected.images[0].name, canvasReview: expected.images[0].canvasReview })] });
    });

    it('clears only the accepted attempt while retaining an independent failed attempt and its Blob', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        const winner = await runtime.preserveConversationSwitchDraft('s', submission());
        const loserInput = submission(); loserInput.prompt = 'synthetic second attempt'; loserInput.draftText = 'synthetic recover only me';
        const loser = await runtime.preserveConversationSwitchDraft('s', loserInput);
        const [first, second] = runtime.messageStagingQueue.getSnapshot().messages;
        expect(first.id).not.toBe(second.id);
        expect(first.attachments![0].stagingKey).not.toBe(second.attachments![0].stagingKey);
        await winner.accepted(); await loser.failed();
        expect(runtime.messageStagingQueue.getSnapshot().messages).toEqual([expect.objectContaining({ id: second.id, draftText: loserInput.draftText, status: 'failed', deliveryUncertain: true })]);
        await vi.waitFor(async () => expect(await storedBlobs()).toHaveLength(1));
        const [remaining] = await storedBlobs();
        expect((remaining.key as string[])[1]).toBe(second.attachments![0].stagingKey);
        expect(new Uint8Array(await remaining.blob.arrayBuffer())).toEqual(Uint8Array.from([0, 255, 17, 128, 42, 10]));
        await winner.accepted();
        expect(runtime.messageStagingQueue.getSnapshot().messages[0].id).toBe(second.id);
        expect(mocks.state.sessions.s.hasPendingLocalMessages).toBe(false);
        expect(mocks.send).not.toHaveBeenCalled();
    });

    it('cannot let an old-account receipt clean either account namespace after another account initializes', async () => {
        const first = await import('./messageStagingQueueRuntime');
        const oldReceipt = await first.preserveConversationSwitchDraft('s', submission());
        const oldQueue = persistedQueues()[0];
        mocks.account = { key: 'synthetic-account-b', scope: 'synthetic-scope-b', generation: 'synthetic-generation-b', serverUrl: 'https://synthetic.invalid' };
        mocks.credentials = { token: 'synthetic-local-test-token-b' };
        vi.resetModules();
        const second = await import('./messageStagingQueueRuntime');
        const next = submission(); next.prompt = 'synthetic other account';
        await second.preserveConversationSwitchDraft('s', next);
        const before = persistedQueues();
        expect(before).toHaveLength(2);
        expect(before.find(item => item.namespace === oldQueue.namespace)?.raw).toBe(oldQueue.raw);
        await settleStale(() => oldReceipt.accepted()); await settleStale(() => oldReceipt.failed());
        expect(persistedQueues()).toEqual(before);
        expect(await storedBlobs()).toHaveLength(2);
        expect(second.messageStagingQueue.getSnapshot().messages).toEqual([expect.objectContaining({ text: next.prompt })]);
    });

    it.each(['credentials', 'account-key'] as const)('makes a receipt inert after %s changes even when its namespace stays the same', async identity => {
        const runtime = await import('./messageStagingQueueRuntime');
        const receipt = await runtime.preserveConversationSwitchDraft('s', submission());
        const before = persistedQueues();
        if (identity === 'credentials') mocks.credentials = { token: 'synthetic-replacement-credentials' };
        else mocks.account = { ...mocks.account, key: 'synthetic-replacement-account-key' };
        await settleStale(() => receipt.accepted()); await settleStale(() => receipt.failed());
        expect(persistedQueues()).toEqual(before);
        expect(await storedBlobs()).toHaveLength(1);
        expect(runtime.messageStagingQueue.getSnapshot().messages).toHaveLength(1);
    });

    it('does not let a pre-clear receipt restore or retire newer drafts in the same runtime', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        const oldReceipt = await runtime.preserveConversationSwitchDraft('s', submission());
        await runtime.clearMessageStagingQueue();
        const next = submission(); next.prompt = 'synthetic post-clear draft';
        await runtime.preserveConversationSwitchDraft('s', next);
        const before = persistedQueues();
        await settleStale(() => oldReceipt.accepted()); await settleStale(() => oldReceipt.failed());
        expect(persistedQueues()).toEqual(before);
        expect(runtime.messageStagingQueue.getSnapshot().messages).toEqual([expect.objectContaining({ text: next.prompt })]);
        expect(await storedBlobs()).toHaveLength(1);
    });

    it('rejects before durable admission when Blob storage fails, preserving the caller selection', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        await runtime.initializeMessageStagingQueue();
        const original = submission();
        vi.stubGlobal('indexedDB', undefined);
        await expect(runtime.preserveConversationSwitchDraft('s', original)).rejects.toThrow();
        expect(runtime.messageStagingQueue.getSnapshot().messages).toEqual([]);
        expect(original.images[0]).not.toHaveProperty('stagingKey');
        expect(new Uint8Array(await (await fetch(original.images[0].uri)).arrayBuffer())).toEqual(Uint8Array.from([0, 255, 17, 128, 42, 10]));
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
        expect(mocks.state.sessions.s.hasPendingLocalMessages).toBe(false);
    });

    it('rejects a failed private queue save without disturbing an earlier durable recovery', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        const retained = await runtime.preserveConversationSwitchDraft('s', submission());
        const before = persistedQueues();
        const retainedKey = runtime.messageStagingQueue.getSnapshot().messages[0].attachments![0].stagingKey;
        mocks.failQueueSave = true;
        await expect(runtime.preserveConversationSwitchDraft('s', submission())).rejects.toThrow('Synthetic queue quota exceeded');
        expect(runtime.messageStagingQueue.getSnapshot().messages).toHaveLength(1);
        expect(persistedQueues()).toEqual(before);
        // The new write may have reached durable storage before reporting a
        // failure. Its bytes must not be deleted based on an uncertain flush.
        const retainedBlob = (await storedBlobs()).find(row => (row.key as string[])[1] === retainedKey);
        expect(retainedBlob).toBeDefined();
        expect(new Uint8Array(await retainedBlob!.blob.arrayBuffer())).toEqual(Uint8Array.from([0, 255, 17, 128, 42, 10]));
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
        mocks.failQueueSave = false; await retained.failed();
    });

    it('copies a failed draft without deleting its durable Blob and retires only that backup after a new durable submission', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        const original = submission();
        const first = await runtime.preserveConversationSwitchDraft('s', original);
        await first.failed();
        const before = persistedQueues();
        const copied = runtime.copyConversationSwitchDraftRecovery(first.id);
        expect(copied).toBeDefined();
        expect(copied).not.toHaveProperty('then');
        expect(copied!.message).toMatchObject({ draftText: original.draftText, annotations: original.annotations,
            annotationReview: original.annotationReview, fileReference: original.fileReference });
        expect(persistedQueues()).toEqual(before);
        expect(await runtime.messageStagingQueue.take(first.id)).toBeUndefined();
        expect(await storedBlobs()).toHaveLength(1);
        const selected = copied!.message.attachments![0];
        expect(new Uint8Array(await (await fetch(selected.uri)).arrayBuffer())).toEqual(Uint8Array.from([0, 255, 17, 128, 42, 10]));
        copied!.message.draftText = 'synthetic editor change';
        copied!.message.attachments![0].canvasReview!.mark.bounds.x = 777;
        expect(runtime.messageStagingQueue.getSnapshot().messages[0].draftText).toBe(original.draftText);
        expect(runtime.messageStagingQueue.getSnapshot().messages[0].attachments![0].canvasReview!.mark.bounds.x).toBe(1);

        // A later explicit submission first owns a fresh durable copy. Only
        // that receipt boundary may retire the backup copied into the editor.
        const nextInput = submission(); nextInput.prompt = 'synthetic durable next submission';
        const next = await runtime.preserveConversationSwitchDraft('s', nextInput);
        const nextKey = runtime.messageStagingQueue.getSnapshot().messages.find(message => message.id === next.id)!.attachments![0].stagingKey;
        await expect(copied!.accepted()).resolves.toBe(true);
        expect(runtime.messageStagingQueue.getSnapshot().messages.map(message => message.id)).toEqual([next.id]);
        await vi.waitFor(async () => expect(await storedBlobs()).toHaveLength(1));
        expect(((await storedBlobs())[0].key as string[])[1]).toBe(nextKey);
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
    });

    it.each(['retry-cleanup', 'reload'] as const)('does not turn accepted cleanup failure into business retry and keeps independent entries intact: %s', async recovery => {
        const runtime = await import('./messageStagingQueueRuntime');
        const winner = await runtime.preserveConversationSwitchDraft('s', submission());
        const otherInput = submission(); otherInput.draftText = 'synthetic independent original';
        const other = await runtime.preserveConversationSwitchDraft('s', otherInput);
        await other.failed();
        const otherKey = runtime.messageStagingQueue.getSnapshot().messages.find(message => message.id === other.id)!.attachments![0].stagingKey;
        mocks.failRemovalOf = winner.id;
        await expect(winner.accepted()).resolves.toBe(true);
        await expect(winner.failed()).resolves.toBeUndefined();
        const accepted = runtime.messageStagingQueue.getSnapshot().messages.find(message => message.id === winner.id)!;
        expect(accepted.manualRecovery?.accepted).toBe(true);
        expect(JSON.parse(persistedQueues()[0].raw).messages.find((message: { id: string }) => message.id === winner.id).manualRecovery.accepted).toBe(true);
        expect(projectConversationStagedMessages(runtime.messageStagingQueue.getSnapshot().messages, 's', ['synthetic-root']).map(message => message.id)).toEqual([other.id]);
        expect(runtime.copyConversationSwitchDraftRecovery(winner.id)).toBeUndefined();
        expect(await runtime.messageStagingQueue.take(winner.id)).toBeUndefined();
        expect(await storedBlobs()).toHaveLength(2);
        mocks.failRemovalOf = undefined;
        if (recovery === 'retry-cleanup') {
            await expect(winner.accepted()).resolves.toBe(true);
            expect(runtime.messageStagingQueue.getSnapshot().messages.map(message => message.id)).toEqual([other.id]);
            await vi.waitFor(async () => expect(await storedBlobs()).toHaveLength(1));
            expect(((await storedBlobs())[0].key as string[])[1]).toBe(otherKey);
        } else {
            mocks.held.clear(); vi.resetModules();
            const reloaded = await import('./messageStagingQueueRuntime');
            await reloaded.initializeMessageStagingQueue();
            const restored = reloaded.messageStagingQueue.getSnapshot().messages.find(message => message.id === winner.id)!;
            expect(restored.manualRecovery?.accepted).toBe(true);
            expect(reloaded.copyConversationSwitchDraftRecovery(winner.id)).toBeUndefined();
            expect(await reloaded.messageStagingQueue.take(winner.id)).toBeUndefined();
            expect(projectConversationStagedMessages(reloaded.messageStagingQueue.getSnapshot().messages, 's', ['synthetic-root']).map(message => message.id)).toEqual([other.id]);
            reloaded.messageStagingQueue.refresh();
            expect(await storedBlobs()).toHaveLength(2);
        }
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled(); expect(mocks.steer).not.toHaveBeenCalled();
        expect(mocks.state.sessions.s.hasPendingLocalMessages).toBe(false);
    });

    it('keeps an observed ACK inert when its marker write fails without throwing a business retry or accepting a late failure', async () => {
        const runtime = await import('./messageStagingQueueRuntime');
        const receipt = await runtime.preserveConversationSwitchDraft('s', submission());
        const before = persistedQueues();
        mocks.failQueueSave = true;
        await expect(receipt.accepted()).resolves.toBe(true);
        await expect(receipt.failed()).resolves.toBeUndefined();
        expect(persistedQueues()).toEqual(before);
        expect(runtime.messageStagingQueue.getSnapshot().messages[0].manualRecovery?.accepted).toBe(true);
        expect(runtime.copyConversationSwitchDraftRecovery(receipt.id)).toBeUndefined();
        expect(projectConversationStagedMessages(runtime.messageStagingQueue.getSnapshot().messages, 's', ['synthetic-root'])).toEqual([]);
        expect(await storedBlobs()).toHaveLength(1);
        mocks.failQueueSave = false;
        await expect(receipt.accepted()).resolves.toBe(true);
        expect(runtime.messageStagingQueue.getSnapshot().messages).toEqual([]);
        await vi.waitFor(async () => expect(await storedBlobs()).toHaveLength(0));
        expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled(); expect(mocks.steer).not.toHaveBeenCalled();
    });
});
