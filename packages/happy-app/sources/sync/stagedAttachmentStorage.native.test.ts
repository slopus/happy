import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentPreview } from './attachmentTypes';
import type { StagingSnapshot } from './messageStagingQueue';

const mock = vi.hoisted(() => ({
    files: new Map<string, Uint8Array>(), directories: new Set<string>(), info: new Map<string, any>(),
    stores: new Map<string, Map<string, string>>(), sequence: 0, failFrom: undefined as string | undefined,
    documentDirectory: 'file:///documents/' as string | null, cacheDirectory: 'file:///cache/' as string | null,
    copy: vi.fn(), remove: vi.fn(), send: vi.fn(), deliver: vi.fn(), steer: vi.fn(), state: {} as any,
    credentials: { token: 'synthetic-native-owner' },
}));
vi.mock('uuid', () => ({ v4: () => `00000000-0000-4000-8000-${String(++mock.sequence).padStart(12, '0')}` }));
vi.mock('expo-file-system/legacy', () => ({
    get documentDirectory() { return mock.documentDirectory; },
    get cacheDirectory() { return mock.cacheDirectory; },
    getInfoAsync: async (uri: string) => mock.info.get(uri) ?? (mock.files.has(uri)
        ? { exists: true, isDirectory: false, size: mock.files.get(uri)!.length, uri }
        : { exists: mock.directories.has(uri), isDirectory: mock.directories.has(uri), uri }),
    makeDirectoryAsync: async (uri: string) => { mock.directories.add(uri); },
    copyAsync: async ({ from, to }: { from: string; to: string }) => {
        mock.copy({ from, to });
        const bytes = mock.files.get(from);
        if (!bytes) throw new Error('Synthetic source is missing');
        mock.files.set(to, bytes.slice());
        if (from === mock.failFrom) throw new Error('Synthetic partial copy failure');
    },
    deleteAsync: async (uri: string) => {
        mock.remove(uri);
        for (const key of mock.files.keys()) if (key === uri || uri.endsWith('/') && key.startsWith(uri)) mock.files.delete(key);
        for (const key of mock.directories) if (key === uri || uri.endsWith('/') && key.startsWith(uri)) mock.directories.delete(key);
    },
}));
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    data: Map<string, string>;
    constructor({ id }: { id: string }) { if (!mock.stores.has(id)) mock.stores.set(id, new Map()); this.data = mock.stores.get(id)!; }
    getString(key: string) { return this.data.get(key); }
    set(key: string, value: string) { this.data.set(key, value); }
    clearAll() { this.data.clear(); }
} }));
vi.mock('@/auth/accountRuntime', () => ({ getActiveAccountKey: () => 'synthetic-account', accountRuntimeCurrent: () => true,
    getRuntimeAccountSelection: () => ({ key: 'synthetic-account', scope: 'synthetic-scope' }), accountStorageId: (id: string) => `${id}-account-synthetic-scope` }));
vi.mock('@/utils/sessionUtils', () => ({ resolveSessionState: (session: any) => ({ state: session.state, isConnected: true }) }));
vi.mock('./roleConfigurationHandoff', () => ({ prepareRoleConfigurationSessionMessage: () => null }));
vi.mock('./storage', () => ({ storage: { getState: () => mock.state } }));
vi.mock('./sync', () => ({ sync: { getCredentials: () => mock.credentials, sendMessage: mock.send,
    deliverStagedOutbox: mock.deliver, discardBlockedStagedOutbox: async () => {}, discardDeferredStagedOutbox: () => {} } }));
vi.mock('./ops', () => ({ sessionSteer: mock.steer }));
vi.mock('./messageMeta', () => ({ resolveMessageModeMeta: () => ({}) }));

const bytes = Uint8Array.from([0, 255, 12, 128, 40, 10]);
function photo(id = 'first', uri = `file:///cache/picker/${id}.png`): AttachmentPreview {
    mock.files.set(uri, bytes.slice());
    return { id, uri, width: 2, height: 3, size: 999, mimeType: 'image/png', name: `${id}.png` };
}
function snapshot(attachments: AttachmentPreview[], manual = true): StagingSnapshot {
    return { messages: [{ id: 'synthetic-attempt', sessionId: 's', text: 'synthetic model context', draftText: '  原样草稿\n',
        modeMeta: {}, status: 'failed', attachments, ...(manual ? { manualRecovery: { kind: 'conversation-switch', rootSessionId: 'synthetic-root' } } : {}) }], barriers: {} };
}
function durableUri(attachment: AttachmentPreview) {
    return [...mock.files.keys()].find(uri => uri.startsWith('file:///documents/') && uri.endsWith(attachment.stagingKey!))!;
}
beforeEach(() => {
    vi.resetModules(); mock.files.clear(); mock.directories.clear(); mock.info.clear(); mock.stores.clear();
    mock.copy.mockClear(); mock.remove.mockClear(); mock.send.mockReset(); mock.deliver.mockReset(); mock.steer.mockReset();
    mock.sequence = 0; mock.failFrom = undefined; mock.documentDirectory = 'file:///documents/'; mock.cacheDirectory = 'file:///cache/';
    mock.state = { sessions: { s: { state: 'completed', metadata: { conversationRootSessionId: 'synthetic-root' }, agentState: {} } },
        settings: {}, socketStatus: 'connected', applyPendingMessageSessions: (ids: Set<string>) => { mock.state.sessions.s.hasPendingLocalMessages = ids.has('s'); } };
    vi.stubGlobal('window', undefined); vi.stubGlobal('document', undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('native staged attachment durable files', () => {
    it('owns a fresh durable copy with measured bytes while leaving original live URI and input metadata unchanged', async () => {
        const storage = await import('./stagedAttachmentStorage');
        const original = photo(), before = structuredClone(original);
        const [saved] = await storage.persistStagedAttachments('account-a', [original]);
        expect(saved.stagingKey).toEqual(expect.any(String)); expect(saved.uri).toBe(original.uri); expect(saved.size).toBe(bytes.length);
        expect(original).toEqual(before); expect(mock.files.get(durableUri(saved))).toEqual(bytes);
        expect(mock.copy).toHaveBeenCalledOnce();
        expect(mock.copy.mock.calls[0][0].to.startsWith('file:///documents/')).toBe(true);
        expect([...mock.files.keys()].filter(uri => uri.startsWith('file:///cache/'))).toEqual([original.uri]);
    });

    it('restores exact durable bytes after module reload and original URI deletion, then GC preserves the returned live file', async () => {
        const first = await import('./stagedAttachmentStorage'), original = photo();
        const saved = await first.persistStagedAttachments('account-a', [original]);
        const durable = durableUri(saved[0]); mock.files.delete(original.uri); vi.resetModules();
        const reloaded = await import('./stagedAttachmentStorage');
        const restored = await reloaded.restoreStagedAttachments('account-a', snapshot(saved));
        const live = restored.snapshot.messages[0].attachments![0];
        expect(live.uri).not.toBe(original.uri); expect(live.uri.startsWith('file:///cache/')).toBe(true);
        expect(mock.files.get(live.uri)).toEqual(bytes); expect(restored.availableBlobUris.has(live.uri)).toBe(true);
        await reloaded.deleteStagedAttachments('account-a', saved);
        expect(mock.files.has(durable)).toBe(false); expect(mock.files.get(live.uri)).toEqual(bytes);
    });

    it('copies content-provider files without fetching or converting their whole buffers to base64', async () => {
        const storage = await import('./stagedAttachmentStorage'), original = photo('provider', 'content://synthetic-provider/document/1');
        const [saved] = await storage.persistStagedAttachments('account-a', [original]);
        expect(saved.uri).toBe(original.uri); expect(mock.files.get(durableUri(saved))).toEqual(bytes);
        expect(mock.copy).toHaveBeenCalledWith({ from: original.uri, to: durableUri(saved) });
    });

    it('uses independent fresh keys on requeue and isolates deletion and clear by exact namespace', async () => {
        const storage = await import('./stagedAttachmentStorage'), original = photo();
        const a = await storage.persistStagedAttachments('account-a', [original]);
        const again = await storage.persistStagedAttachments('account-a', a);
        const b = await storage.persistStagedAttachments('account-ab', [original]);
        expect(new Set([a[0].stagingKey, again[0].stagingKey, b[0].stagingKey]).size).toBe(3);
        const aUri = durableUri(a[0]), againUri = durableUri(again[0]), bUri = durableUri(b[0]);
        const liveA = (await storage.restoreStagedAttachments('account-a', snapshot(a))).snapshot.messages[0].attachments![0].uri;
        const liveB = (await storage.restoreStagedAttachments('account-ab', snapshot(b))).snapshot.messages[0].attachments![0].uri;
        await storage.deleteStagedAttachments('account-a', b);
        expect(mock.files.has(bUri)).toBe(true);
        await storage.deleteStagedAttachments('account-a', a);
        expect(mock.files.has(aUri)).toBe(false); expect(mock.files.has(againUri)).toBe(true); expect(mock.files.has(liveA)).toBe(true);
        await storage.clearStagedAttachments(['account-a']);
        expect(mock.files.has(againUri)).toBe(false); expect(mock.files.has(liveA)).toBe(false);
        expect(mock.files.has(bUri)).toBe(true); expect(mock.files.has(liveB)).toBe(true); expect(mock.files.get(original.uri)).toEqual(bytes);
    });

    it('cleans every new partial copy on failure without deleting pre-existing keys or picker files', async () => {
        const storage = await import('./stagedAttachmentStorage'), retained = photo('retained');
        const saved = await storage.persistStagedAttachments('account-a', [retained]);
        const first = photo('first'), second = photo('second'), before = [...mock.files.keys()].sort();
        mock.failFrom = second.uri;
        await expect(storage.persistStagedAttachments('account-a', [first, second])).rejects.toThrow('Synthetic partial copy failure');
        expect([...mock.files.keys()].sort()).toEqual(before); expect(mock.files.get(durableUri(saved[0]))).toEqual(bytes);
    });

    it.each(['missing', 'directory', 'unmeasurable', 'remote'] as const)('rejects a %s source before any durable admission', async kind => {
        const storage = await import('./stagedAttachmentStorage'), original = photo();
        if (kind === 'missing') mock.files.delete(original.uri);
        if (kind === 'directory') { mock.files.delete(original.uri); mock.directories.add(original.uri); }
        if (kind === 'unmeasurable') mock.info.set(original.uri, { exists: true, isDirectory: false, size: Number.NaN });
        if (kind === 'remote') original.uri = 'https://synthetic.invalid/image.png';
        await expect(storage.persistStagedAttachments('account-a', [original])).rejects.toThrow();
        expect(mock.copy).not.toHaveBeenCalled();
    });

    it('marks only missing owned attachment IDs expired and heals healthy restored IDs without expiring legacy local URIs', async () => {
        const storage = await import('./stagedAttachmentStorage');
        const saved = await storage.persistStagedAttachments('account-a', [photo('healthy'), photo('missing')]);
        mock.files.delete(durableUri(saved[1]));
        const legacy = photo('legacy');
        const initial = snapshot([...saved, legacy]);
        initial.messages[0].attachmentsExpired = true; initial.messages[0].expiredAttachmentIds = ['healthy', 'missing'];
        const result = await storage.restoreStagedAttachments('account-a', initial);
        expect(result.snapshot.messages[0]).toMatchObject({ draftText: initial.messages[0].draftText, attachmentsExpired: true, expiredAttachmentIds: ['missing'] });
        expect(result.availableBlobUris.has(result.snapshot.messages[0].attachments![0].uri)).toBe(true);
        expect(result.snapshot.messages[0].attachments![2]).toMatchObject({ ...legacy, size: bytes.length });
    });

    it.each(['file:///cache/picker/legacy.png', 'content://synthetic-provider/legacy/1'])(
        'checks a healthy legacy URI and exposes only its current live bytes without creating a durable key: %s', async uri => {
        const storage = await import('./stagedAttachmentStorage'), legacy = photo('legacy', uri);
        const result = await storage.restoreStagedAttachments('account-a', snapshot([legacy], false));
        expect(result.availableBlobUris.has(uri)).toBe(true);
        expect(result.snapshot.messages[0].attachments![0]).toMatchObject({ uri, size: bytes.length });
        expect(result.snapshot.messages[0].attachments![0].stagingKey).toBeUndefined();
        expect(result.snapshot.messages[0].attachmentsExpired).toBeUndefined();
        expect(mock.copy).not.toHaveBeenCalled();
    });

    it('marks a deleted legacy native URI missing and prevents its previously queued message from dispatching after reload', async () => {
        const storage = await import('./stagedAttachmentStorage'), legacy = photo('deleted-legacy'); mock.files.delete(legacy.uri);
        const initial = snapshot([legacy], false); initial.messages[0].status = 'queued';
        const result = await storage.restoreStagedAttachments('account-a', initial);
        expect(result.snapshot.messages[0]).toMatchObject({ draftText: initial.messages[0].draftText,
            attachmentsExpired: true, expiredAttachmentIds: ['deleted-legacy'] });
        expect(result.availableBlobUris.has(legacy.uri)).toBe(false);
        const { createMessageStagingQueue } = await import('./messageStagingQueue');
        const send = vi.fn(), steer = vi.fn();
        const queue = createMessageStagingQueue({ load: () => result.snapshot, save: () => {},
            session: () => ({ connected: true, state: 'idle', turnId: 'synthetic-old-turn', supportsSteer: true }), send, steer });
        queue.restore(result.snapshot, result.availableBlobUris); queue.refresh(); await queue.steer(initial.messages[0].id);
        expect(queue.getSnapshot().messages[0].status).toBe('failed');
        expect(send).not.toHaveBeenCalled(); expect(steer).not.toHaveBeenCalled();
    });
});

describe('native file lifetime through real staging runtime', () => {
    it('keeps manual recovery inert and its restored live URI readable through preserve-new then retire-old', async () => {
        const first = await import('./messageStagingQueueRuntime'), original = photo();
        const receipt = await first.preserveConversationSwitchDraft('s', { prompt: 'synthetic model context', draftText: '  exact native draft\n', images: [original] });
        await receipt.failed();
        const old = first.messageStagingQueue.getSnapshot().messages[0], oldDurable = durableUri(old.attachments![0]);
        mock.files.delete(original.uri); vi.resetModules();
        const reloaded = await import('./messageStagingQueueRuntime'); await reloaded.initializeMessageStagingQueue();
        const copied = reloaded.copyConversationSwitchDraftRecovery(receipt.id)!;
        expect(copied).toBeDefined(); expect(copied.message.draftText).toBe('  exact native draft\n');
        const submission = { prompt: 'synthetic explicit retry', images: copied.message.attachments };
        const next = await reloaded.preserveConversationSwitchDraft('s', submission);
        const newMessage = reloaded.messageStagingQueue.getSnapshot().messages.find(message => message.id === next.id)!;
        const newDurable = durableUri(newMessage.attachments![0]);
        expect(newMessage.attachments![0].uri).toBe(submission.images![0].uri);
        await copied.accepted();
        await vi.waitFor(() => expect(mock.files.has(oldDurable)).toBe(false));
        expect(mock.files.get(newDurable)).toEqual(bytes);
        // The spawn receives submission.images, not the queue's attachment
        // objects. Retiring the old durable key must not remove that live URI.
        expect(mock.files.get(submission.images![0].uri)).toEqual(bytes);
        expect(mock.state.sessions.s.hasPendingLocalMessages).toBe(false);
        reloaded.messageStagingQueue.refresh(); await reloaded.messageStagingQueue.steer(next.id);
        expect(mock.send).not.toHaveBeenCalled(); expect(mock.deliver).not.toHaveBeenCalled(); expect(mock.steer).not.toHaveBeenCalled();
    });

    it('leaves an ordinary taken-back restored live URI readable after its durable key is garbage-collected', async () => {
        mock.state.sessions.s.state = 'running';
        const first = await import('./messageStagingQueueRuntime'), original = photo();
        await first.stageSessionMessage('s', 'synthetic editable draft', [original]);
        const staged = first.messageStagingQueue.getSnapshot().messages[0], durable = durableUri(staged.attachments![0]);
        mock.files.delete(original.uri); vi.resetModules();
        const reloaded = await import('./messageStagingQueueRuntime'); await reloaded.initializeMessageStagingQueue();
        const taken = await reloaded.messageStagingQueue.take(staged.id);
        expect(taken?.text).toBe('synthetic editable draft');
        await vi.waitFor(() => expect(mock.files.has(durable)).toBe(false));
        expect(mock.files.get(taken!.attachments![0].uri)).toEqual(bytes); expect(mock.send).not.toHaveBeenCalled();
    });

    it('does not admit a switch draft or mark the source busy when its native copy fails', async () => {
        const runtime = await import('./messageStagingQueueRuntime'), original = photo(); mock.failFrom = original.uri;
        await expect(runtime.preserveConversationSwitchDraft('s', { prompt: 'synthetic failed save', images: [original] })).rejects.toThrow();
        expect(runtime.messageStagingQueue.getSnapshot()).toEqual({ messages: [], barriers: {} });
        expect([...mock.files.keys()]).toEqual([original.uri]);
        expect(mock.state.sessions.s.hasPendingLocalMessages).toBe(false); expect(mock.send).not.toHaveBeenCalled(); expect(mock.deliver).not.toHaveBeenCalled();
    });
});
