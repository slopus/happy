import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const mock = vi.hoisted(() => ({ sessions: {} as Record<string, any>, machines: { machine: {} },
    segments: {} as Record<string, any>, read: vi.fn(), spawn: vi.fn(), update: vi.fn(), send: vi.fn(), hydrate: vi.fn(), rpc: vi.fn(), machineRpc: vi.fn(), request: vi.fn(),
    refreshConversationSession: vi.fn(), isSessionConfirmedDeleted: vi.fn(),
    updateSessionFastMode: vi.fn(), updateSessionPermissionMode: vi.fn(), updateSessionModelMode: vi.fn(), updateSessionEffortLevel: vi.fn(),
    applySessions: (rows: any[]) => { for (const row of rows) mock.sessions[row.id] = row; },
}));
const persisted = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    getString(key: string) { return persisted.get(key); }
    set(key: string, value: string) { persisted.set(key, value); }
    delete(key: string) { persisted.delete(key); }
} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '9efc1c63-e694-44c6-b14e-3b1e6fae0706', CryptoDigestAlgorithm: { SHA256: 'SHA256' },
    digestStringAsync: async (_alg: string, text: string) => (await import('node:crypto')).createHash('sha256').update(text).digest('hex') }));
vi.mock('./storage', () => ({ storage: { getState: () => mock, subscribe: () => () => {} } }));
vi.mock('./sync', () => ({ sync: { sendMessage: mock.send, readPortableContextSegment: mock.read,
    refreshConversationSession: mock.refreshConversationSession, isSessionConfirmedDeleted: mock.isSessionConfirmedDeleted } }));
vi.mock('./apiSocket', () => ({ apiSocket: { sessionRPC: mock.rpc, machineRPC: mock.machineRpc, request: mock.request } }));
vi.mock('./ops', () => ({ machineSpawnNewSession: mock.spawn, sessionUpdateMetadata: mock.update }));
vi.mock('./ensureSessionHydratedWithRetry', () => ({ ensureSessionHydratedWithRetry: mock.hydrate }));
vi.mock('@/auth/accountRuntime', () => ({ accountStorageId: () => 'portable-test-continuation', assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => null }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => true }));
vi.mock('@/utils/sessionUtils', () => ({ getSessionName: () => 'Original task' }));
let sourceCounter = 0;
let archiveText: string[];
beforeEach(() => {
    vi.resetModules(); vi.resetAllMocks(); persisted.clear();
    mock.sessions = {}; mock.segments = {}; archiveText = [];
    mock.refreshConversationSession.mockImplementation(async (id: string) => Boolean(mock.sessions[id]));
    mock.isSessionConfirmedDeleted.mockImplementation(async (id: string) => !mock.sessions[id]);
    mock.read.mockImplementation(async id => {
        if (!mock.segments[id]) throw new Error('portable-context-history-unavailable');
        return mock.segments[id];
    });
    mock.hydrate.mockResolvedValue(true);
    mock.update.mockImplementation(async (_id, meta, version, fn) => ({ metadata: fn(meta), version: version + 1 }));
    mock.rpc.mockImplementation(async (_id, method, input) => {
        expect(method).toBe('portable-context-upload');
        if (input.action === 'append') { archiveText[input.index] = input.chunk; return { success: true }; }
        const text = archiveText.join('');
        const { snapshot } = JSON.parse(text);
        expect(createHash('sha256').update(text).digest('hex')).toBe(input.sha256);
        return { success: true, descriptor: { version: 1, id: snapshot.id, sha256: input.sha256,
            rootSessionId: snapshot.rootSessionId, sourceSessionId: snapshot.sourceSessionId, heads: snapshot.heads } };
    });
});
function source(id = `source-${sourceCounter++}`, text = 'Remember ORCHID and fix its parser') {
    mock.sessions[id] = { id, metadataVersion: 1, metadata: { path: '/project', machineId: 'machine', flavor: 'codex', host: 'host' },
        permissionMode: 'default', modelMode: 'gpt-6-astra', effortLevel: 'medium' };
    mock.segments[id] = { head: { sessionId: id, throughSeq: 1, afterSeq: 0 }, items: [{ id: `${id}/1/0`, sourceSessionId: id, seq: 1, role: 'user', text }],
        assertCurrent: vi.fn(), verifyCurrent: vi.fn(async () => {}) };
    mock.spawn.mockImplementation(async () => {
        mock.sessions.new = { id: 'new', metadataVersion: 1, metadata: { path: '/project', machineId: 'machine', host: 'host',
            portableContextProtocol: 1, codexThreadId: 'fresh-provider-id' } };
        return { type: 'success', sessionId: 'new' };
    });
    return id;
}

describe('complete continuation installation', () => {
    it('confirms real detached history heads despite schema property order', async () => {
        const id = source();
        // readPortableContextSegment constructs heads in this order. The
        // descriptor's wire schema normalizes throughSeq before afterSeq.
        mock.segments[id].head = { sessionId: id, afterSeq: 0, throughSeq: 1 };
        mock.sessions.target = { id: 'target', metadataVersion: 1, metadata: {
            path: '/project', machineId: 'machine', portableContextProtocol: 1,
        } };
        const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
        const prepared = await prepareSessionContinuationContext(id);
        await attachSessionContinuationContext('target', id, prepared);
        expect(mock.sessions.target.metadata.portableContext.heads).toEqual([mock.segments[id].head]);
    });

    it.each([
        ['sessionId', 'other-source'], ['afterSeq', 1], ['throughSeq', 2],
    ])('rejects a changed committed history head %s', async (field, value) => {
        const id = source();
        mock.sessions.target = { id: 'target', metadataVersion: 1, metadata: {
            path: '/project', machineId: 'machine', portableContextProtocol: 1,
        } };
        const originalRpc = mock.rpc.getMockImplementation()!;
        mock.rpc.mockImplementation(async (...args) => {
            const result = await originalRpc(...args);
            if (args[2].action === 'commit') result.descriptor.heads[0][field] = value;
            return result;
        });
        const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
        const prepared = await prepareSessionContinuationContext(id);
        await expect(attachSessionContinuationContext('target', id, prepared)).rejects.toThrow('portable-context-commit-unconfirmed');
        expect(mock.update).not.toHaveBeenCalled();
    });

    it('installs a verified archive without copying source model, permissions or provider identity', async () => {
        const id = source();
        mock.sessions.target = { id: 'target', metadataVersion: 4, metadata: { flavor: 'antigravity', portableContextProtocol: 1,
            machineId: 'machine', path: '/project', host: 'host', currentModelCode: 'gemini-neon', custom: 'keep' } };
        const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
        const prepared = await prepareSessionContinuationContext(id);
        await attachSessionContinuationContext('target', id, prepared);
        expect(mock.sessions.target.metadata).toMatchObject({ flavor: 'antigravity', currentModelCode: 'gemini-neon', custom: 'keep',
            continuationOfSessionId: id, continuationContext: prepared.context, portableContext: { id: prepared.archive.snapshot.id, sha256: prepared.sha256 } });
        expect(mock.sessions.target.metadata).not.toHaveProperty('codexThreadId');
        expect(prepared.context).toContain('ORCHID');
        expect(mock.sessions[id].metadata.continuedBySessionId).toBeUndefined();
        expect(mock.updateSessionModelMode).not.toHaveBeenCalled();
        expect(mock.send).not.toHaveBeenCalled();
    });
    it('uploads every byte of a large source in acknowledged chunks before linking metadata', async () => {
        const text = '中'.repeat(70000) + 'EXACT_TAIL';
        const id = source(undefined, text);
        const { createSessionContinuation } = await import('./sessionContinuation');
        expect(await createSessionContinuation(id)).toBe('new');
        expect(mock.rpc.mock.calls.filter(call => call[2].action === 'append').length).toBeGreaterThan(1);
        expect(JSON.parse(archiveText.join('')).snapshot.items[0].text).toBe(text);
        expect(mock.sessions.new.metadata.continuationContext).not.toContain('EXACT_TAIL');
        expect(mock.sessions.new.metadata.continuationContext).toContain('thread_read');
        expect(mock.sessions.new.metadata.portableContext.sha256).toHaveLength(64);
    });
    it('stops at clear in a non-root source and never loads cleared ancestors', async () => {
        source('root', 'CLEARED_SECRET'); source('current', 'CURRENT_TASK');
        mock.sessions.current.metadata = { ...mock.sessions.current.metadata, continuationOfSessionId: 'root', conversationRootSessionId: 'root' };
        mock.segments.current.boundary = { id: 'clear-id', afterSeq: 0 };
        mock.sessions.current.metadata.portableContextBoundary = mock.segments.current.boundary;
        const prepared = await (await import('./sessionContextHandoff')).prepareSessionContinuationContext('current');
        expect(prepared.archive.snapshot.rootSessionId).toBe('root');
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['current']);
        expect(mock.read).toHaveBeenCalledExactlyOnceWith('current');
        expect(JSON.stringify(prepared.archive)).not.toContain('CLEARED_SECRET');
    });
    it('includes every original segment rather than recursively carrying previous excerpts', async () => {
        source('root', 'EARLY_ORIGINAL'); source('second', 'LATER_ORIGINAL');
        mock.sessions.root.metadata.conversationActiveSessionId = 'second';
        mock.sessions.second.metadata.conversationRootSessionId = 'root';
        mock.sessions.second.metadata.continuationOfSessionId = 'root';
        mock.sessions.second.metadata.continuationContext = 'OBSOLETE_SNIPPET';
        const prepared = await (await import('./sessionContextHandoff')).prepareSessionContinuationContext('second');
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['EARLY_ORIGINAL', 'LATER_ORIGINAL']);
        expect(JSON.stringify(prepared.archive)).not.toContain('OBSOLETE_SNIPPET');
    });
    it('rejects a cycle or machine/path mismatch without constructing partial history', async () => {
        source('root'); source('second');
        mock.sessions.root.metadata.conversationActiveSessionId = 'second';
        mock.sessions.second.metadata.conversationRootSessionId = 'root';
        mock.sessions.second.metadata.continuationOfSessionId = 'root';
        mock.sessions.root.metadata.continuationOfSessionId = 'second';
        const { prepareSessionContinuationContext } = await import('./sessionContextHandoff');
        await expect(prepareSessionContinuationContext('second')).rejects.toThrow('invalid-lineage');
        delete mock.sessions.root.metadata.continuationOfSessionId;
        mock.sessions.root.metadata.path = '/different';
        await expect(prepareSessionContinuationContext('second')).rejects.toThrow('lineage-mismatch');
    });
    it('does not publish a partial upload or an unverified commit digest', async () => {
        const id = source(); await mock.spawn();
        const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
        const prepared = await prepareSessionContinuationContext(id);
        mock.rpc.mockResolvedValueOnce({ success: false });
        await expect(attachSessionContinuationContext('new', id, prepared)).rejects.toThrow('upload-failed');
        expect(mock.update).not.toHaveBeenCalled();
        mock.rpc.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: true, descriptor: {
            version: 1, id: prepared.archive.snapshot.id, sha256: '0'.repeat(64), rootSessionId: id, sourceSessionId: id, heads: prepared.archive.snapshot.heads,
        } });
        await expect(attachSessionContinuationContext('new', id, prepared)).rejects.toThrow('commit-unconfirmed');
        expect(mock.update).not.toHaveBeenCalled();
    });
    it('fails closed when a source changes after preparation and before upload', async () => {
        const id = source(); await mock.spawn();
        const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
        const prepared = await prepareSessionContinuationContext(id);
        mock.segments[id].verifyCurrent.mockRejectedValueOnce(new Error('source changed'));
        await expect(attachSessionContinuationContext('new', id, prepared)).rejects.toThrow('source changed');
        expect(mock.rpc).not.toHaveBeenCalled();
    });
    it('requires a real worker history-tool capability, with no legacy text fallback', async () => {
        vi.useFakeTimers();
        try {
            const id = source(); await mock.spawn(); delete mock.sessions.new.metadata.portableContextProtocol;
            const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
            const installing = attachSessionContinuationContext('new', id, await prepareSessionContinuationContext(id));
            const rejected = expect(installing).rejects.toThrow('worker-upgrade-required');
            await vi.advanceTimersByTimeAsync(20001); await rejected;
            expect(mock.rpc).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
        } finally { vi.useRealTimers(); }
    });
});

describe('ordinary independent continuation lifecycle', () => {
    it('uses a fresh native identity, preserves settings and sends nothing', async () => {
        const id = source();
        expect(await (await import('./sessionContinuation')).createSessionContinuation(id)).toBe('new');
        expect(mock.spawn).toHaveBeenCalledWith({ machineId: 'machine', directory: '/project', agent: 'codex', approvedNewDirectoryCreation: false });
        expect(mock.sessions.new.metadata).toMatchObject({ continuationOfSessionId: id, codexThreadId: 'fresh-provider-id' });
        expect(mock.sessions[id].metadata.continuedBySessionId).toBe('new');
        expect(mock.updateSessionModelMode).toHaveBeenCalledWith('new', 'gpt-6-astra');
        expect(mock.updateSessionPermissionMode).toHaveBeenCalledWith('new', 'default');
        expect(mock.send).not.toHaveBeenCalled();
    });
    it('survives reload after spawn succeeded without spawning twice', async () => {
        const id = source(); mock.hydrate.mockResolvedValue(false);
        await expect((await import('./sessionContinuation')).createSessionContinuation(id)).rejects.toThrow('hydration-failed');
        vi.resetModules(); mock.hydrate.mockResolvedValue(true);
        expect(await (await import('./sessionContinuation')).createSessionContinuation(id)).toBe('new');
        expect(mock.spawn).toHaveBeenCalledTimes(1);
    });
    it('does not create an empty successor when full history is unavailable', async () => {
        const id = source(); delete mock.segments[id];
        await expect((await import('./sessionContinuation')).createSessionContinuation(id)).rejects.toThrow('history-unavailable');
        expect(mock.spawn).not.toHaveBeenCalled();
    });
    it('retains an unknown RPC outcome instead of silently creating another worker', async () => {
        const id = source(); mock.spawn.mockResolvedValue({ type: 'error', errorMessage: 'timeout', outcomeUnknown: true });
        const { createSessionContinuation } = await import('./sessionContinuation');
        await expect(createSessionContinuation(id)).rejects.toThrow('outcome-unknown');
        await expect(createSessionContinuation(id)).rejects.toThrow('outcome-unknown');
        expect(mock.spawn).toHaveBeenCalledTimes(1);
    });
    it('opens an existing successor and rejects retired sources before reading or starting anything', async () => {
        const id = source(); mock.sessions[id].metadata.continuedBySessionId = 'existing';
        const { createSessionContinuation } = await import('./sessionContinuation');
        expect(await createSessionContinuation(id)).toBe('existing');
        mock.sessions[id].metadata.flavor = 'personal';
        await expect(createSessionContinuation(id)).rejects.toThrow('personal-agent-retired');
        expect(mock.spawn).not.toHaveBeenCalled(); expect(mock.read).not.toHaveBeenCalled();
    });
});


it('reuses the frozen inherited archive and never reads parent future messages or its later clear', async () => {
    source('parent', 'ORIGINAL_PARENT_AT_FORK'); source('child', 'CHILD_WORK');
    mock.sessions.child.metadata.continuationOfSessionId = 'parent';
    const prefix = { snapshot: { version: 1, id: '542f508a-1122-446b-9039-b98f8a3f67ea', rootSessionId: 'parent', sourceSessionId: 'parent',
        heads: [{ sessionId: 'parent', throughSeq: 1, afterSeq: 0 }], items: [...mock.segments.parent.items] }, blobKeys: {} };
    const text = JSON.stringify(prefix);
    const descriptor = { version: 1, id: prefix.snapshot.id, sha256: createHash('sha256').update(text).digest('hex'),
        rootSessionId: 'parent', sourceSessionId: 'parent', heads: prefix.snapshot.heads };
    mock.sessions.parent.metadata.portableContextBoundary = { id: 'clear-after-branch', afterSeq: 10 };
    mock.segments.parent.items.push({ id: 'parent/2/0', sourceSessionId: 'parent', seq: 2, role: 'user', text: 'PARENT_FUTURE_MUST_NOT_LEAK' });
    mock.machineRpc.mockImplementation(async (_machine, method, input) => {
        expect(method).toBe('read-conversation-context');
        expect(input.sourceSessionId).toBe('child');
        const end = Math.min(input.textOffset + 77, text.length);
        return { success: true, chunk: text.slice(input.textOffset, end), nextTextOffset: end < text.length ? end : null, descriptor };
    });
    const prepared = await (await import('./sessionContextHandoff')).prepareSessionContinuationContext('child');
    expect(mock.read).toHaveBeenCalledExactlyOnceWith('child');
    expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['ORIGINAL_PARENT_AT_FORK', 'CHILD_WORK']);
    expect(prepared.archive.snapshot.heads[0]).toEqual({ sessionId: 'parent', throughSeq: 1, afterSeq: 0 });
    expect(JSON.stringify(prepared.archive)).not.toContain('PARENT_FUTURE_MUST_NOT_LEAK');
});

it('does not guess the inheritance boundary of an old excerpt-only independent continuation', async () => {
    source('child'); mock.sessions.child.metadata.continuationOfSessionId = 'parent';
    mock.machineRpc.mockResolvedValue({ success: false });
    await expect((await import('./sessionContextHandoff')).prepareSessionContinuationContext('child')).rejects.toThrow('inherited-history-unavailable');
    expect(mock.read).toHaveBeenCalledExactlyOnceWith('child');
});


describe('frozen portable fork identity', () => {
    function frozen() {
        const archive = { snapshot: { version: 1, id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706', rootSessionId: 'parent', sourceSessionId: 'parent',
            heads: [{ sessionId: 'parent', afterSeq: 0, throughSeq: 1 }], items: [
                { id: 'parent/1/0', sourceSessionId: 'parent', seq: 1, role: 'user', text: 'Immutable goal' },
            ] }, blobKeys: {} };
        const text = JSON.stringify(archive);
        const descriptor = { version: 1 as const, id: archive.snapshot.id, rootSessionId: 'parent', sourceSessionId: 'parent',
            sha256: createHash('sha256').update(text).digest('hex'), heads: archive.snapshot.heads };
        mock.machineRpc.mockResolvedValue({ success: true, chunk: text, nextTextOffset: null, descriptor });
        return { archive, descriptor };
    }
    it('accepts only the archive bound to the branch metadata descriptor', async () => {
        const { archive, descriptor } = frozen();
        const { readFrozenPrefix } = await import('./sessionContextHandoff');
        expect(await readFrozenPrefix('machine', 'child', 'parent', () => {}, descriptor)).toEqual(archive);
        expect(mock.machineRpc).toHaveBeenCalledWith('machine', 'read-conversation-context', { sourceSessionId: 'child', textOffset: 0 });
    });
    it.each(['sha256', 'rootSessionId', 'sourceSessionId', 'heads'] as const)('rejects a frozen archive whose %s differs from branch metadata', async field => {
        const { descriptor } = frozen();
        const expected: any = { ...descriptor, [field]: field === 'sha256' ? 'b'.repeat(64)
            : field === 'heads' ? [{ sessionId: 'parent', afterSeq: 0, throughSeq: 2 }] : 'another' };
        const { readFrozenPrefix } = await import('./sessionContextHandoff');
        await expect(readFrozenPrefix('machine', 'child', 'parent', () => {}, expected)).rejects.toThrow('portable-context-invalid-inherited-page');
    });
    it('allows re-export only with a frozen fork whose descriptor proves its exact parent', async () => {
        const { descriptor } = frozen();
        const { assertPortableContextSourceScope } = await import('./portableContextScope');
        const metadata = { parentSessionId: 'parent', continuationOfSessionId: 'parent', forkedFromMessageId: 'reply', portableFork: 1 as const,
            portableContext: descriptor };
        expect(() => assertPortableContextSourceScope(metadata)).not.toThrow();
        expect(() => assertPortableContextSourceScope({ ...metadata, portableFork: undefined })).toThrow('portable-context-fork-boundary-unverified');
        expect(() => assertPortableContextSourceScope({ ...metadata, parentSessionId: 'other' })).toThrow('portable-context-fork-boundary-unverified');
        expect(() => assertPortableContextSourceScope({ ...metadata, portableContext: { ...descriptor, heads: [] } })).toThrow('portable-context-fork-boundary-unverified');
    });
});


it('continues a protected legacy branch after original deletion by copying from its retained owner', async () => {
    source('child', 'CHILD_WORK');
    mock.sessions.child.metadata.continuationOfSessionId = 'deleted-parent';
    const originalRef = 'sessions/deleted-parent/attachments/photo.enc';
    const retainedRef = (owner: string, sourceId: string, ref: string) =>
        `sessions/${owner}/attachments/retained-${createHash('sha256').update(sourceId + String.fromCharCode(0) + ref).digest('hex')}`;
    const childRef = retainedRef('child', 'deleted-parent', originalRef);
    const prefix = { snapshot: { version: 1, id: '542f508a-1122-446b-9039-b98f8a3f67ea', rootSessionId: 'deleted-parent', sourceSessionId: 'deleted-parent',
        heads: [{ sessionId: 'deleted-parent', throughSeq: 1, afterSeq: 0 }], items: [{
            id: 'deleted-parent/1/0', sourceSessionId: 'deleted-parent', seq: 1, role: 'tool', text: 'Original photo', attachments: [{
                id: 'photo', sourceSessionId: 'deleted-parent', ref: originalRef, name: 'photo.png', size: 3, kind: 'image', encrypted: true,
            }],
        }] }, blobKeys: { 'deleted-parent': Buffer.alloc(32, 1).toString('base64') } };
    const originalText = JSON.stringify(prefix);
    const originalHash = createHash('sha256').update(originalText).digest('hex');
    const descriptor = { version: 1, id: prefix.snapshot.id, sha256: originalHash,
        rootSessionId: 'deleted-parent', sourceSessionId: 'deleted-parent', heads: prefix.snapshot.heads };
    mock.sessions.child.metadata.portableContext = descriptor;
    mock.machineRpc.mockResolvedValue({ success: true, chunk: originalText, nextTextOffset: null, descriptor });
    // These model server storage: pre-delete retention copied the bytes to
    // child, then the original session and its attachment disappeared.
    const copies = new Set([childRef]);
    mock.request.mockImplementation(async (url, options) => {
        const owner = /sessions\/([^/]+)\/attachments\/retain$/.exec(url)![1];
        const attachments = JSON.parse(options.body).attachments.map((attachment: any) => {
            const ref = retainedRef(owner, attachment.sourceSessionId, attachment.ref);
            if (!copies.has(ref)) {
                expect(mock.sessions[attachment.sourceSessionId]).toBeDefined();
                expect(copies.has(attachment.ref)).toBe(true);
                copies.add(ref);
            }
            return { ...attachment, retainedRef: ref };
        });
        return new Response(JSON.stringify({ attachments }));
    });
    mock.sessions.target = { id: 'target', metadataVersion: 1, metadata: { path: '/project', machineId: 'machine', portableContextProtocol: 1,
        hostPid: 123, portableContextAttachmentStorage: { version: 1, hostPid: 123 } } };
    const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
    const prepared = await prepareSessionContinuationContext('child');
    expect(prepared.archive.snapshot.items[0].attachments![0].storage).toEqual({ sessionId: 'child', ref: childRef });
    await attachSessionContinuationContext('target', 'child', prepared);
    expect(mock.request).toHaveBeenCalledTimes(2);
    expect(mock.request.mock.calls[0][0]).toBe('/v1/sessions/child/attachments/retain');
    expect(JSON.parse(mock.request.mock.calls[1][1].body).attachments).toEqual([{ sourceSessionId: 'child', ref: childRef }]);
    const installed = JSON.parse(archiveText.join(''));
    expect(installed.snapshot.items[0].attachments[0]).toMatchObject({ sourceSessionId: 'deleted-parent', ref: originalRef,
        storage: { sessionId: 'target', ref: retainedRef('target', 'child', childRef) } });
    expect(installed.blobKeys).toEqual(prefix.blobKeys);
    expect(mock.sessions.child.metadata.portableContext.sha256).toBe(originalHash);
    expect(JSON.stringify(prefix)).toBe(originalText);
    expect(mock.read).toHaveBeenCalledExactlyOnceWith('child');
});

it('degrades permanently deleted pre-retention ancestor attachments while still retaining live attachments', async () => {
    source('child', 'CHILD_WORK');
    mock.sessions.child.metadata.continuationOfSessionId = 'pre-retention-deleted';
    const deadRef = 'sessions/pre-retention-deleted/attachments/old.enc';
    const liveRef = 'sessions/child/attachments/live.enc';
    const retainedRef = (owner: string, sourceId: string, ref: string) =>
        `sessions/${owner}/attachments/retained-${createHash('sha256').update(sourceId + String.fromCharCode(0) + ref).digest('hex')}`;
    mock.segments.child.items.push({
        id: 'child/2/0', sourceSessionId: 'child', seq: 2, role: 'tool', text: 'Live file',
        attachments: [{ id: 'live-att', sourceSessionId: 'child', ref: liveRef, name: 'live.png', size: 4, kind: 'image', encrypted: true }],
    });
    mock.segments.child.head.throughSeq = 2;
    mock.segments.child.blobKey = Buffer.alloc(32, 2).toString('base64');
    const prefix = { snapshot: { version: 1, id: '542f508a-1122-446b-9039-b98f8a3f67ea', rootSessionId: 'pre-retention-deleted', sourceSessionId: 'pre-retention-deleted',
        heads: [{ sessionId: 'pre-retention-deleted', throughSeq: 1, afterSeq: 0 }], items: [{
            id: 'pre-retention-deleted/1/0', sourceSessionId: 'pre-retention-deleted', seq: 1, role: 'tool', text: 'Old photo',
            attachments: [{ id: 'dead-att', sourceSessionId: 'pre-retention-deleted', ref: deadRef, name: 'old.png', size: 3, kind: 'image', encrypted: true }],
        }] }, blobKeys: { 'pre-retention-deleted': Buffer.alloc(32, 1).toString('base64') } };
    const originalText = JSON.stringify(prefix);
    const descriptor = { version: 1, id: prefix.snapshot.id, sha256: createHash('sha256').update(originalText).digest('hex'),
        rootSessionId: 'pre-retention-deleted', sourceSessionId: 'pre-retention-deleted', heads: prefix.snapshot.heads };
    mock.sessions.child.metadata.portableContext = descriptor;
    mock.machineRpc.mockResolvedValue({ success: true, chunk: originalText, nextTextOffset: null, descriptor });
    mock.request.mockImplementation(async (url: string, options?: any) => {
        const owner = /sessions\/([^/]+)\/attachments\/retain$/.exec(url)![1];
        const inputs = JSON.parse(options.body).attachments;
        if (inputs.some((a: any) => a.sourceSessionId === 'pre-retention-deleted')) {
            return new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 });
        }
        return new Response(JSON.stringify({ attachments: inputs.map((a: any) => ({ ...a, retainedRef: retainedRef(owner, a.sourceSessionId, a.ref) })) }));
    });
    mock.sessions.target = { id: 'target', metadataVersion: 1, metadata: { path: '/project', machineId: 'machine', portableContextProtocol: 1,
        hostPid: 123, portableContextAttachmentStorage: { version: 1, hostPid: 123 } } };
    const { prepareSessionContinuationContext, attachSessionContinuationContext } = await import('./sessionContextHandoff');
    const prepared = await prepareSessionContinuationContext('child');
    expect(prepared.archive.snapshot.items[0].attachments![0]).not.toHaveProperty('storage');
    expect(prepared.unavailableLegacyAttachments?.size).toBe(1);
    await attachSessionContinuationContext('target', 'child', prepared);
    const retainCalls = mock.request.mock.calls.filter(call => String(call[0]).includes('/attachments/retain'));
    expect(retainCalls).toHaveLength(2);
    expect(retainCalls[0][0]).toBe('/v1/sessions/child/attachments/retain');
    expect(retainCalls[1][0]).toBe('/v1/sessions/target/attachments/retain');
    expect(JSON.parse(retainCalls[1][1].body).attachments).toEqual([{ sourceSessionId: 'child', ref: liveRef }]);
    const installed = JSON.parse(archiveText.join(''));
    expect(installed.snapshot.items[0].attachments[0]).not.toHaveProperty('storage');
    expect(installed.snapshot.items[2].attachments[0].storage).toEqual({ sessionId: 'target', ref: retainedRef('target', 'child', liveRef) });
});

it('fails closed when root session vanishes or ancestor session is not confirmed 404 during legacy fallback', async () => {
    source('child', 'CHILD_WORK');
    mock.sessions.child.metadata.continuationOfSessionId = 'legacy-parent';
    const prefix = { snapshot: { version: 1, id: '542f508a-1122-446b-9039-b98f8a3f67ea', rootSessionId: 'legacy-parent', sourceSessionId: 'legacy-parent',
        heads: [{ sessionId: 'legacy-parent', throughSeq: 1, afterSeq: 0 }], items: [{
            id: 'legacy-parent/1/0', sourceSessionId: 'legacy-parent', seq: 1, role: 'tool', text: 'Old photo',
            attachments: [{ id: 'a', sourceSessionId: 'legacy-parent', ref: 'sessions/legacy-parent/attachments/old.enc', name: 'old.png', size: 3, kind: 'image', encrypted: true }],
        }] }, blobKeys: { 'legacy-parent': Buffer.alloc(32, 1).toString('base64') } };
    const originalText = JSON.stringify(prefix);
    const descriptor = { version: 1, id: prefix.snapshot.id, sha256: createHash('sha256').update(originalText).digest('hex'),
        rootSessionId: 'legacy-parent', sourceSessionId: 'legacy-parent', heads: prefix.snapshot.heads };
    mock.sessions.child.metadata.portableContext = descriptor;
    mock.machineRpc.mockResolvedValue({ success: true, chunk: originalText, nextTextOffset: null, descriptor });
    // Case 1: root session itself disappeared on server
    mock.refreshConversationSession.mockResolvedValueOnce(false);
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }));
    const { prepareSessionContinuationContext } = await import('./sessionContextHandoff');
    await expect(prepareSessionContinuationContext('child')).rejects.toThrow('portable-context-attachment-retention-failed');
    // Case 2: ancestor session check returns false (e.g. non-API 404 or still alive) or throws (503)
    mock.refreshConversationSession.mockResolvedValueOnce(true);
    mock.isSessionConfirmedDeleted.mockResolvedValueOnce(false);
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }));
    await expect(prepareSessionContinuationContext('child')).rejects.toThrow('portable-context-attachment-retention-failed');
    mock.refreshConversationSession.mockResolvedValueOnce(true);
    mock.isSessionConfirmedDeleted.mockRejectedValueOnce(new Error('http 503'));
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }));
    await expect(prepareSessionContinuationContext('child')).rejects.toThrow('portable-context-attachment-retention-failed');
});

describe('readFrozenPrefix gzip-base64 negotiation', () => {
    it('decodes multi-chunk gzip-base64 responses when supported and rejects inconsistent or unsolicited encoding', async () => {
        const { gzipSync, gunzipSync } = await import('node:zlib');
        const archive = {
            snapshot: {
                version: 1 as const,
                id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706',
                rootSessionId: 'parent',
                sourceSessionId: 'parent',
                heads: [{ sessionId: 'parent', afterSeq: 0, throughSeq: 1 }],
                items: [{ id: 'parent/1/0', sourceSessionId: 'parent', seq: 1, role: 'user' as const, text: 'Compressed history🙂'.repeat(200) }],
            },
            blobKeys: {},
        };
        const raw = JSON.stringify(archive);
        const compressed = gzipSync(raw).toString('base64');
        const descriptor = {
            version: 1 as const,
            id: archive.snapshot.id,
            rootSessionId: 'parent',
            sourceSessionId: 'parent',
            sha256: createHash('sha256').update(raw).digest('hex'),
            heads: archive.snapshot.heads,
        };

        // Unsolicited gzip-base64 on non-gzip runtime must be rejected.
        mock.machineRpc.mockResolvedValueOnce({
            success: true, chunk: compressed, nextTextOffset: null, descriptor, encoding: 'gzip-base64',
        });
        const { readFrozenPrefix: readPlain } = await import('./sessionContextHandoff');
        await expect(readPlain('machine', 'child', 'parent', () => {}, descriptor)).rejects.toThrow('portable-context-invalid-inherited-page');

        // Gzip-capable runtime negotiates acceptEncoding and decodes multi-chunk compressed stream.
        vi.resetModules();
        vi.doMock('./portableContextEncoding', () => ({
            encodePortableContextUpload: async (text: string) => ({ text }),
            canDecodePortableContextGzip: () => true,
            decodePortableContextDownload: async (text: string, encoding?: string) => {
                if (encoding === undefined) return text;
                return gunzipSync(Buffer.from(text, 'base64')).toString('utf8');
            },
        }));
        const split = Math.floor(compressed.length / 2);
        mock.machineRpc.mockImplementation(async (_machine, method, input) => {
            expect(method).toBe('read-conversation-context');
            expect(input.acceptEncoding).toBe('gzip-base64');
            if (input.textOffset === 0) {
                return { success: true, chunk: compressed.slice(0, split), nextTextOffset: split, descriptor, encoding: 'gzip-base64' };
            }
            return { success: true, chunk: compressed.slice(split), nextTextOffset: null, descriptor, encoding: 'gzip-base64' };
        });
        const { readFrozenPrefix: readCompressed } = await import('./sessionContextHandoff');
        expect(await readCompressed('machine', 'child', 'parent', () => {}, descriptor)).toEqual(archive);

        // Old daemon omitting encoding still works transparently.
        mock.machineRpc.mockResolvedValueOnce({ success: true, chunk: raw, nextTextOffset: null, descriptor });
        expect(await readCompressed('machine', 'child', 'parent', () => {}, descriptor)).toEqual(archive);

        // Inconsistent encoding across chunks is rejected.
        mock.machineRpc.mockImplementationOnce(async () => ({
            success: true, chunk: compressed.slice(0, split), nextTextOffset: split, descriptor, encoding: 'gzip-base64',
        })).mockImplementationOnce(async () => ({
            success: true, chunk: compressed.slice(split), nextTextOffset: null, descriptor,
        }));
        await expect(readCompressed('machine', 'child', 'parent', () => {}, descriptor)).rejects.toThrow('portable-context-invalid-inherited-page');

        vi.doUnmock('./portableContextEncoding');
    });

    it('awaits an in-flight instant portable fork before preparing a nested continuation and fails closed on attach failure', async () => {
        const { registerPendingPortableFork, resetPortableForkRuntime } = await import('./portableForkRuntime');
        try {
            source('child', 'CHILD_LIVE');
            let finishAttach!: () => void;
            registerPendingPortableFork({
                targetSessionId: 'child',
                sourceSessionId: 'parent',
                sourceLineageIds: ['parent'],
                agent: 'antigravity',
                previewMessages: [],
                isCurrent: () => true,
                runAttempt: () => new Promise<void>(resolve => { finishAttach = resolve; }),
            });
            const { prepareSessionContinuationContext } = await import('./sessionContextHandoff');
            const pendingPrepare = prepareSessionContinuationContext('child');
            await Promise.resolve();
            expect(mock.read).not.toHaveBeenCalled();
            finishAttach();
            const prepared = await pendingPrepare;
            expect(prepared.archive.snapshot.sourceSessionId).toBe('child');

            // Failed pending fork blocks nested continuation preparation.
            registerPendingPortableFork({
                targetSessionId: 'child',
                sourceSessionId: 'parent',
                sourceLineageIds: ['parent'],
                agent: 'antigravity',
                previewMessages: [],
                isCurrent: () => true,
                runAttempt: async () => { throw new Error('background-attach-failed'); },
            });
            await expect(prepareSessionContinuationContext('child')).rejects.toThrow('background-attach-failed');
        } finally {
            resetPortableForkRuntime();
        }
    });
});
