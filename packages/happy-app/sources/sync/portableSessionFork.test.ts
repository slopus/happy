import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
    awaitPendingPortableFork,
    clearPortableForkRuntime,
    consumeCommittedForkArchive,
    getPendingPortableFork,
    resetPortableForkRuntime,
} from './portableForkRuntime';

const m = vi.hoisted(() => ({
    sessions: {} as Record<string, any>,
    sessionMessages: {} as Record<string, any>,
    machines: { machine: { active: true } },
    segments: {} as Record<string, any>, read: vi.fn(), spawn: vi.fn(), update: vi.fn(), rpc: vi.fn(), hydrate: vi.fn(),
    wireSeq: vi.fn(), blockKey: vi.fn(), corruptCommit: false,
    updateSessionPermissionMode: vi.fn(), updateSessionModelMode: vi.fn(), updateSessionEffortLevel: vi.fn(), updateSessionFastMode: vi.fn(),
    applySessions: (rows: any[]) => { for (const row of rows) m.sessions[row.id] = row; },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => '9efc1c63-e694-44c6-b14e-3b1e6fae0706', CryptoDigestAlgorithm: { SHA256: 'SHA256' },
    digestStringAsync: async (_algorithm: string, text: string) => createHash('sha256').update(text).digest('hex') }));
vi.mock('./storage', () => ({ storage: { getState: () => m, subscribe: () => () => {} } }));
vi.mock('./sync', () => ({ sync: { readPortableContextSegment: m.read, getMessageWireSeq: m.wireSeq, getMessageWireBlockKey: m.blockKey } }));
vi.mock('./apiSocket', () => ({ apiSocket: { sessionRPC: m.rpc, machineRPC: vi.fn() } }));
vi.mock('./ops', () => ({ machineSpawnNewSession: m.spawn, sessionUpdateMetadata: m.update }));
vi.mock('./ensureSessionHydratedWithRetry', () => ({ ensureSessionHydratedWithRetry: m.hydrate }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => null }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => true }));

let chunks: string[];
beforeEach(() => {
    vi.clearAllMocks(); chunks = []; m.corruptCommit = false;
    resetPortableForkRuntime();
    m.sessionMessages = {};
    m.sessions = { source: { id: 'source', seq: 5, metadataVersion: 1,
        metadata: { machineId: 'machine', path: '/project', flavor: 'antigravity', hostPid: 100 },
        permissionMode: 'default', modelMode: 'gemini-neon', effortLevel: 'high', fastMode: false } };
    m.segments = { source: { head: { sessionId: 'source', afterSeq: 0, throughSeq: 5 }, items: [
        { id: 'source/1/0', sourceSessionId: 'source', seq: 1, role: 'user', text: 'Remember ORCHID' },
        { id: 'source/2/0', sourceSessionId: 'source', seq: 2, role: 'tool', text: 'Command already completed: exit 0' },
        { id: 'source/3/0', sourceSessionId: 'source', seq: 3, role: 'assistant', text: 'The selected answer' },
        { id: 'source/4/0', sourceSessionId: 'source', seq: 4, role: 'user', text: 'A later question' },
        { id: 'source/5/0', sourceSessionId: 'source', seq: 5, role: 'assistant', text: 'MUST_NOT_LEAK' },
    ], assertCurrent: vi.fn(), assertIdentityCurrent: vi.fn(), verifyCurrent: vi.fn(async () => {}) } };
    m.read.mockImplementation(async id => { if (!m.segments[id]) throw new Error('history-unavailable'); return m.segments[id]; });
    m.wireSeq.mockReturnValue(3); m.blockKey.mockReturnValue('text:0'); m.hydrate.mockResolvedValue(true);
    m.spawn.mockImplementation(async options => {
        m.sessions.target = { id: 'target', seq: 0, metadataVersion: 1,
            metadata: { machineId: 'machine', path: options.directory, flavor: options.agent, hostPid: 200, portableContextProtocol: 1 } };
        return { type: 'success', sessionId: 'target' };
    });
    m.update.mockImplementation(async (_id, metadata, version, change) => ({ metadata: change(metadata), version: version + 1 }));
    m.rpc.mockImplementation(async (_id, method, input) => {
        if (method !== 'portable-context-upload') throw new Error('unexpected RPC');
        if (input.action === 'append') { chunks[input.index] = input.chunk; return { success: true }; }
        const text = chunks.join(''), { snapshot } = JSON.parse(text);
        expect(createHash('sha256').update(text).digest('hex')).toBe(input.sha256);
        return { success: true, descriptor: { version: 1, id: snapshot.id,
            sha256: m.corruptCommit ? 'a'.repeat(64) : input.sha256, rootSessionId: snapshot.rootSessionId,
            sourceSessionId: snapshot.sourceSessionId, heads: snapshot.heads } };
    });
});
const source = { kind: 'antigravity' as const, sessionId: 'source', machineId: 'machine', directory: '/project' };

describe('independent portable session fork', () => {
    it.each(['gemini', 'antigravity'] as const)('freezes complete %s history in a fresh worker without modifying its parent', async kind => {
        m.sessions.source.metadata.flavor = kind;
        const before = structuredClone(m.sessions.source);
        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession({ ...source, kind })).toEqual({ type: 'success', sessionId: 'target' });
        expect(m.spawn).toHaveBeenCalledWith({ machineId: 'machine', directory: '/project', agent: kind, approvedNewDirectoryCreation: false });
        expect(JSON.parse(chunks.join('')).snapshot.items).toHaveLength(5);
        expect(m.sessions.target.metadata).toMatchObject({ portableFork: 1, parentSessionId: 'source', continuationOfSessionId: 'source' });
        expect(m.sessions.target.metadata).not.toHaveProperty('conversationRootSessionId');
        expect(m.sessions.target.metadata).not.toHaveProperty('forkedFromMessageId');
        expect(m.sessions.source).toEqual(before);
        expect(m.update.mock.calls.every(call => call[0] === 'target')).toBe(true);
        expect(m.updateSessionModelMode).toHaveBeenCalledWith('target', 'gemini-neon');
    });
    it('captures history before spawn and crops at the selected real response', async () => {
        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source, { cutAfterMessageId: 'rendered-reply', forkedFromMessageId: 'rendered-reply' })).toEqual({ type: 'success', sessionId: 'target' });
        const snapshot = JSON.parse(chunks.join('')).snapshot;
        expect(snapshot.items.map((item: any) => item.text)).toEqual(['Remember ORCHID', 'Command already completed: exit 0', 'The selected answer']);
        expect(snapshot.heads).toEqual([{ sessionId: 'source', throughSeq: 3, afterSeq: 0 }]);
        expect(m.sessions.target.metadata.forkedFromMessageId).toBe('rendered-reply');
        expect(m.sessions.target.metadata.continuationContext).not.toContain('MUST_NOT_LEAK');
        expect(m.read.mock.invocationCallOrder[0]).toBeLessThan(m.spawn.mock.invocationCallOrder[0]);
    });
    it('rejects a rendered message without authenticated wire provenance before spawning', async () => {
        m.wireSeq.mockReturnValue(null);
        const { forkPortableSession } = await import('./portableSessionFork');
        const result = await forkPortableSession(source, { cutAfterMessageId: 'unacknowledged', forkedFromMessageId: 'unacknowledged' });
        expect(result.type).toBe('error'); expect(m.spawn).not.toHaveBeenCalled(); expect(m.rpc).not.toHaveBeenCalled();
    });
    it('retains a selected user turn from the detached picker without requiring its UI window', async () => {
        m.wireSeq.mockReturnValue(null);
        const { forkPortableSession } = await import('./portableSessionFork');
        expect((await forkPortableSession(source, { cutAfterMessageId: 'seq:1', forkedFromMessageId: 'seq:1' })).type).toBe('success');
        expect(JSON.parse(chunks.join('')).snapshot.items.map((item: any) => item.seq)).toEqual([1, 2, 3]);
    });
    it('rejects a provider identity changed by the fresh source read before spawning', async () => {
        const read = m.read.getMockImplementation()!;
        m.read.mockImplementation(async id => { const result = await read(id); m.sessions.source.metadata.flavor = 'codex'; return result; });
        const { forkPortableSession } = await import('./portableSessionFork');
        expect((await forkPortableSession(source)).type).toBe('error');
        expect(m.spawn).not.toHaveBeenCalled();
    });
    it('retains a known worker and refuses attachment when source guards expire during launch', async () => {
        const spawn = m.spawn.getMockImplementation()!;
        m.spawn.mockImplementation(async options => { const result = await spawn(options);
            m.segments.source.assertCurrent.mockImplementation(() => { throw new Error('portable-context-source-changed'); }); return result; });
        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source)).toMatchObject({ type: 'error', sessionId: 'target' });
        expect(m.spawn).toHaveBeenCalledTimes(1); expect(m.rpc).not.toHaveBeenCalled();
    });
    it('does not spawn when complete source history cannot be captured', async () => {
        m.read.mockRejectedValueOnce(new Error('history-unavailable'));
        const { forkPortableSession } = await import('./portableSessionFork');
        expect((await forkPortableSession(source)).type).toBe('error'); expect(m.spawn).not.toHaveBeenCalled();
    });
    it('returns a known target on failed commit without installing fork metadata or changing the source', async () => {
        m.corruptCommit = true; const before = structuredClone(m.sessions.source);
        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source)).toMatchObject({ type: 'error', sessionId: 'target' });
        expect(m.sessions.target.metadata.portableFork).toBeUndefined();
        expect(m.sessions.target.metadata.continuationOfSessionId).toBeUndefined();
        expect(m.sessions.source).toEqual(before);
    });
    it('does not attach or launch another worker after target hydration fails', async () => {
        m.hydrate.mockResolvedValue(false);
        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source)).toMatchObject({ type: 'error', sessionId: 'target' });
        expect(m.spawn).toHaveBeenCalledTimes(1); expect(m.rpc).not.toHaveBeenCalled();
    });
    it('lists all persisted source questions without depending on the visible UI window', async () => {
        const { listPortableForkPoints } = await import('./portableSessionFork');
        expect(await listPortableForkPoints('source')).toEqual([
            { id: 'seq:1', text: 'Remember ORCHID', timestamp: 0 },
            { id: 'seq:4', text: 'A later question', timestamp: 0 },
        ]);
        expect(m.wireSeq).not.toHaveBeenCalled(); expect(m.spawn).not.toHaveBeenCalled();
    });

    it('instant mode navigates after hydrate with preview messages, commits in background, and seeds one-shot UI handoff', async () => {
        let releaseRead!: () => void;
        const originalRead = m.read.getMockImplementation()!;
        m.read.mockImplementation(async (id: string) => {
            await new Promise<void>(resolve => { releaseRead = resolve; });
            return originalRead(id);
        });
        m.sessionMessages.source = {
            messages: [
                { kind: 'agent-text', id: 'later', localId: null, createdAt: 50, text: 'MUST_NOT_LEAK' },
                { kind: 'agent-text', id: 'rendered-reply', localId: null, createdAt: 30, text: 'The selected answer' },
                { kind: 'user-text', id: 'u1', localId: null, createdAt: 10, text: 'Remember ORCHID' },
            ],
        };
        m.wireSeq.mockImplementation((_sessionId: string, msgId: string) => (
            msgId === 'u1' ? 1 : msgId === 'rendered-reply' ? 3 : msgId === 'later' ? 5 : null
        ));
        m.blockKey.mockReturnValue('text:0');

        const { forkPortableSession } = await import('./portableSessionFork');
        const result = await forkPortableSession(source, {
            cutAfterMessageId: 'rendered-reply',
            forkedFromMessageId: 'rendered-reply',
            instant: true,
        });
        expect(result).toEqual({ type: 'success', sessionId: 'target' });
        // Returned before prepare finished, with inherited modes applied immediately.
        expect(m.updateSessionModelMode).toHaveBeenCalledWith('target', 'gemini-neon');
        const pending = getPendingPortableFork('target');
        expect(pending?.status).toBe('preparing');
        expect(pending?.previewMessages.map(msg => (msg.kind === 'user-text' || msg.kind === 'agent-text') ? msg.text : '')).toEqual([
            'The selected answer',
            'Remember ORCHID',
        ]);

        releaseRead();
        await awaitPendingPortableFork('target');
        expect(getPendingPortableFork('target')).toBeNull();
        expect(m.sessions.target.metadata).toMatchObject({
            portableFork: 1,
            parentSessionId: 'source',
            continuationOfSessionId: 'source',
            forkedFromMessageId: 'rendered-reply',
        });
        const descriptor = m.sessions.target.metadata.portableContext;
        const handedOff = consumeCommittedForkArchive({
            targetSessionId: 'target',
            descriptor,
            sourceSessionId: 'source',
            owner: undefined,
        });
        expect(handedOff?.snapshot.items.map(item => item.text)).toEqual([
            'Remember ORCHID',
            'Command already completed: exit 0',
            'The selected answer',
        ]);
        // Strictly one-shot.
        expect(consumeCommittedForkArchive({
            targetSessionId: 'target',
            descriptor,
            sourceSessionId: 'source',
            owner: undefined,
        })).toBeNull();
    });

    it('instant mode fails closed on background error and retries on the same worker without re-spawning', async () => {
        const originalRead = m.read.getMockImplementation()!;
        m.read.mockRejectedValueOnce(new Error('transient-read-failure')).mockImplementation(originalRead);

        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source, { instant: true })).toEqual({ type: 'success', sessionId: 'target' });
        await expect(awaitPendingPortableFork('target')).rejects.toThrow('transient-read-failure');
        const failed = getPendingPortableFork('target');
        expect(failed?.status).toBe('failed');
        expect(m.sessions.target.metadata.portableFork).toBeUndefined();

        await failed!.retry();
        await awaitPendingPortableFork('target');
        expect(m.spawn).toHaveBeenCalledTimes(1);
        expect(getPendingPortableFork('target')).toBeNull();
        expect(m.sessions.target.metadata.portableFork).toBe(1);
    });

    it('instant mode aborts background attach if target runtime is cleared mid-flight', async () => {
        let releaseRead!: () => void;
        const originalRead = m.read.getMockImplementation()!;
        m.read.mockImplementation(async (id: string) => {
            await new Promise<void>(resolve => { releaseRead = resolve; });
            return originalRead(id);
        });

        const { forkPortableSession } = await import('./portableSessionFork');
        expect(await forkPortableSession(source, { instant: true })).toEqual({ type: 'success', sessionId: 'target' });
        clearPortableForkRuntime('target');
        releaseRead();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(m.rpc).not.toHaveBeenCalled();
        expect(m.sessions.target.metadata.portableFork).toBeUndefined();
    });

    it('instant mode rejects unverified source scope before spawning and collects nested portableContext heads in lineage', async () => {
        const { forkPortableSession } = await import('./portableSessionFork');
        // Unverified legacy message fork source (forkedFromMessageId without portableFork: 1) must fail before spawn.
        m.sessions.source.metadata.parentSessionId = 'old-parent';
        m.sessions.source.metadata.forkedFromMessageId = 'reply';
        expect((await forkPortableSession(source, { instant: true })).type).toBe('error');
        expect(m.spawn).not.toHaveBeenCalled();

        // Valid portable fork source with nested ancestor head collects ancestor in sourceLineageIds.
        m.sessions.source.metadata.portableFork = 1;
        m.sessions.source.metadata.continuationOfSessionId = 'old-parent';
        m.sessions.source.metadata.portableContext = {
            version: 1,
            id: 'snap-parent',
            sha256: 'a'.repeat(64),
            rootSessionId: 'old-ancestor',
            sourceSessionId: 'old-parent',
            heads: [
                { sessionId: 'old-ancestor', afterSeq: 0, throughSeq: 2 },
                { sessionId: 'old-parent', afterSeq: 0, throughSeq: 4 },
            ],
        };
        let releaseRead!: () => void;
        const originalRead = m.read.getMockImplementation()!;
        m.read.mockImplementation(async (id: string) => {
            await new Promise<void>(resolve => { releaseRead = resolve; });
            return originalRead(id);
        });
        expect(await forkPortableSession(source, { instant: true })).toEqual({ type: 'success', sessionId: 'target' });
        const pending = getPendingPortableFork('target');
        expect(pending?.sourceLineageIds).toEqual(expect.arrayContaining(['source', 'old-parent', 'old-ancestor']));
        expect(pending?.lineageIncomplete).toBe(true);
        clearPortableForkRuntime('target');
        releaseRead();
    });
});
afterEach(() => {
    resetPortableForkRuntime();
});
