import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ sessions: {} as Record<string, any>, read: vi.fn(), verify: vi.fn(),
    account: { generation: 'initial' }, encryption: {}, rpc: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '9efc1c63-e694-44c6-b14e-3b1e6fae0706',
    CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async () => '0'.repeat(64) }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mock.account }));
vi.mock('./storage', () => ({ storage: { getState: () => mock } }));
vi.mock('./sync', () => ({ sync: { readPortableContextSegment: mock.read, get encryption() { return mock.encryption; } } }));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC: mock.rpc, sessionRPC: vi.fn() } }));
vi.mock('./ops', () => ({ sessionUpdateMetadata: vi.fn() }));
import { prepareSessionContinuationContext } from './sessionContextHandoff';

const ids = ['source', 'older-1', 'older-2', 'older-3', 'older-4', 'root'];
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function chain() {
    for (let index = 0; index < ids.length; index++) mock.sessions[ids[index]] = { id: ids[index], seq: 1,
        metadata: { machineId: 'machine', path: '/project', flavor: 'codex',
            ...(index === ids.length - 1 ? { conversationActiveSessionId: 'source' }
                : { conversationRootSessionId: 'root', continuationOfSessionId: ids[index + 1] }) } };
}
function segment(id: string) {
    const source = mock.sessions[id]; const identity = JSON.stringify(source.metadata), seq = source.seq;
    const assertCurrent = () => {
        if (!mock.sessions[id] || JSON.stringify(mock.sessions[id].metadata) !== identity || mock.sessions[id].seq !== seq) throw new Error('portable-context-source-changed');
    };
    return { head: { sessionId: id, afterSeq: source.metadata.portableContextBoundary?.afterSeq ?? 0, throughSeq: 1 },
        items: [{ id: `message-${id}`, sourceSessionId: id, seq: 1, role: 'user' as const, text: `history-${id}` }],
        boundary: source.metadata.portableContextBoundary, assertCurrent, assertIdentityCurrent: assertCurrent,
        verifyCurrent: () => mock.verify(id) };
}
beforeEach(() => {
    vi.useFakeTimers(); mock.sessions = {}; mock.account = { generation: 'initial' }; mock.encryption = {};
    mock.read.mockReset().mockImplementation(async (id: string) => segment(id));
    mock.verify.mockReset().mockResolvedValue(undefined); mock.rpc.mockReset(); chain();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('bounded live-history preparation', () => {
    it('finishes six independent cached-chain reads in two waves while retaining original archive order', async () => {
        let active = 0, maximum = 0, done = false;
        mock.read.mockImplementation(async (id: string) => { maximum = Math.max(maximum, ++active); await wait(1000); active--; return segment(id); });
        const work = prepareSessionContinuationContext('source').then(value => { done = true; return value; });
        await vi.advanceTimersByTimeAsync(2000);
        expect(done).toBe(true); expect(maximum).toBe(4); expect(active).toBe(0);
        const prepared = await work;
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['root', 'older-4', 'older-3', 'older-2', 'older-1', 'source']);
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['history-root', 'history-older-4', 'history-older-3', 'history-older-2', 'history-older-1', 'history-source']);
    });

    it('keeps every fresh segment verification but overlaps six independent segments in two waves', async () => {
        const prepared = await prepareSessionContinuationContext('source'); let active = 0, maximum = 0, done = false;
        mock.verify.mockImplementation(async () => { maximum = Math.max(maximum, ++active); await wait(1000); active--; });
        const work = prepared.verifyCurrent().then(() => { done = true; });
        await vi.advanceTimersByTimeAsync(2000);
        expect(done).toBe(true); expect(maximum).toBe(4); expect(active).toBe(0);
        await work; expect(mock.verify.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
    });

    it('drains started verification reads before rejecting a failed snapshot and never starts the remaining segments', async () => {
        const prepared = await prepareSessionContinuationContext('source'); let active = 0, rejection: unknown;
        mock.verify.mockImplementation(async (id: string) => { active++; try {
            await wait(id === 'source' ? 10 : 1000); if (id === 'source') throw new Error('fresh-history-changed');
        } finally { active--; } });
        const work = prepared.verifyCurrent().catch(error => { rejection = error; });
        await vi.advanceTimersByTimeAsync(50); expect(rejection).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1000); await work;
        expect(rejection).toBeInstanceOf(Error); expect((rejection as Error).message).toBe('fresh-history-changed');
        expect(active).toBe(0); expect(mock.verify).toHaveBeenCalledTimes(4);
    });

    it.each(['account', 'encryption'])('rejects a changed %s owner after started history reads drain without scheduling another owner batch', async boundary => {
        mock.read.mockImplementation(async (id: string) => { await wait(1000); return segment(id); });
        let rejection: unknown;
        const work = prepareSessionContinuationContext('source').catch(error => { rejection = error; });
        await vi.advanceTimersByTimeAsync(100);
        if (boundary === 'account') mock.account = { generation: 'replacement' }; else mock.encryption = {};
        await vi.advanceTimersByTimeAsync(1000);
        expect(rejection).toBeInstanceOf(Error); expect((rejection as Error).message).toContain('owner-changed'); await work;
        expect(mock.read).toHaveBeenCalledTimes(4);
    });

    it('keeps serial predecessor discovery when the cached lineage is incomplete', async () => {
        const missing = mock.sessions['older-2']; delete mock.sessions['older-2'];
        let active = 0, maximum = 0;
        mock.read.mockImplementation(async (id: string) => {
            maximum = Math.max(maximum, ++active); await Promise.resolve();
            if (id === 'older-2') mock.sessions[id] = missing;
            active--; return segment(id);
        });
        const prepared = await prepareSessionContinuationContext('source');
        expect(maximum).toBe(1); expect(mock.read.mock.calls.map(([id]) => id)).toEqual(ids);
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['root', 'older-4', 'older-3', 'older-2', 'older-1', 'source']);
    });

    it('uses the freshly discovered root and predecessor rather than publishing the speculative cached chain', async () => {
        mock.read.mockImplementation(async (id: string) => {
            if (id === 'source') {
                mock.sessions.source.metadata.conversationRootSessionId = 'fresh-root';
                mock.sessions.source.metadata.continuationOfSessionId = 'fresh-root';
                delete mock.sessions.root.metadata.conversationActiveSessionId;
                mock.sessions['fresh-root'] = { id: 'fresh-root', seq: 1, metadata: { machineId: 'machine', path: '/project', flavor: 'codex', conversationActiveSessionId: 'source' } };
            }
            return segment(id);
        });
        const prepared = await prepareSessionContinuationContext('source');
        expect(prepared.archive.snapshot.rootSessionId).toBe('fresh-root');
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['fresh-root', 'source']);
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['history-fresh-root', 'history-source']);
        expect(mock.rpc).not.toHaveBeenCalled();
    });

    it('discards speculative ancestors when fresh source metadata introduces a clear boundary', async () => {
        mock.read.mockImplementation(async (id: string) => {
            if (id === 'source') mock.sessions.source.metadata.portableContextBoundary = { id: 'fresh-clear', afterSeq: 0 };
            return segment(id);
        });
        const prepared = await prepareSessionContinuationContext('source');
        expect(prepared.archive.snapshot.rootSessionId).toBe('root');
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['source']);
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['history-source']);
        await prepared.verifyCurrent(); expect(mock.verify.mock.calls.map(([id]) => id)).toEqual(['source']);
        expect(mock.rpc).not.toHaveBeenCalled();
    });

    it('keeps a fresh cleared source usable when an obsolete speculative ancestor no longer exists', async () => {
        mock.read.mockImplementation(async (id: string) => {
            if (id === 'source') mock.sessions.source.metadata.portableContextBoundary = { id: 'fresh-clear', afterSeq: 0 };
            if (id === 'older-1') throw new Error('obsolete-ancestor-404');
            return segment(id);
        });
        const prepared = await prepareSessionContinuationContext('source');
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['source']);
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['history-source']);
        await prepared.verifyCurrent(); expect(mock.verify.mock.calls.map(([id]) => id)).toEqual(['source']);
    });

    it('ignores a changed obsolete segment after the fresh source selects another root', async () => {
        mock.read.mockImplementation(async (id: string) => {
            if (id === 'source') {
                mock.sessions.source.metadata.conversationRootSessionId = 'fresh-root';
                mock.sessions.source.metadata.continuationOfSessionId = 'fresh-root';
                delete mock.sessions.root.metadata.conversationActiveSessionId;
                mock.sessions['fresh-root'] = { id: 'fresh-root', seq: 1, metadata: { machineId: 'machine', path: '/project', flavor: 'codex', conversationActiveSessionId: 'source' } };
            }
            const result = segment(id);
            if (id === 'root') mock.sessions['older-1'].seq = 2;
            return result;
        });
        const prepared = await prepareSessionContinuationContext('source');
        expect(prepared.archive.snapshot.heads.map(head => head.sessionId)).toEqual(['fresh-root', 'source']);
        expect(prepared.archive.snapshot.items.map(item => item.text)).toEqual(['history-fresh-root', 'history-source']);
        await prepared.verifyCurrent(); expect(mock.verify.mock.calls.map(([id]) => id)).toEqual(['source', 'fresh-root']);
    });

    it('rejects a failed speculative read when the fresh actual chain still needs that segment', async () => {
        mock.read.mockImplementation(async (id: string) => {
            if (id === 'older-1') throw new Error('required-ancestor-404');
            return segment(id);
        });
        await expect(prepareSessionContinuationContext('source')).rejects.toThrow('required-ancestor-404');
        expect(mock.read.mock.calls.filter(([id]) => id === 'older-1')).toHaveLength(1);
        expect(mock.rpc).not.toHaveBeenCalled();
    });

    it('pins only the active side chat segment and still guards its ancestors', async () => {
        const prepared = await prepareSessionContinuationContext('source', { sideChat: { parentSessionId: 'root', throughSeq: 1 } });
        expect(mock.read).toHaveBeenCalledWith('source', 1);
        for (const ancestor of ids.slice(1)) expect(mock.read).toHaveBeenCalledWith(ancestor);
        mock.sessions['older-2'].seq++;
        expect(prepared.assertCurrent).toThrow('source-changed');
    });

    it('guards the parent route even when a clear boundary excludes the root from the archive', async () => {
        mock.sessions.source.metadata.portableContextBoundary = { id: 'fresh-clear', afterSeq: 0 };
        const prepared = await prepareSessionContinuationContext('source', { sideChat: { parentSessionId: 'root', throughSeq: 1 } });
        expect(mock.read).toHaveBeenCalledTimes(1);
        mock.sessions.root.metadata.conversationActiveSessionId = 'replacement';
        expect(prepared.assertCurrent).toThrow('source-changed');
    });

    it('checks all source identities again when the last parallel verification finishes', async () => {
        const prepared = await prepareSessionContinuationContext('source'); let rejection: unknown;
        mock.verify.mockImplementation(async (id: string) => { await wait(id === 'source' ? 10 : 1000); });
        const work = prepared.verifyCurrent().catch(error => { rejection = error; });
        await vi.advanceTimersByTimeAsync(50); mock.sessions.source.seq = 2;
        await vi.advanceTimersByTimeAsync(2000); await work;
        expect(rejection).toBeInstanceOf(Error); expect((rejection as Error).message).toBe('portable-context-source-changed');
    });
});
