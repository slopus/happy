import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import { decodeBase64, decrypt, encodeBase64, encrypt } from '@/api/encryption';
import { createProjectGoalRuntime } from './projectGoalRuntime';
vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const key = new Uint8Array(32).fill(7);
const catalogFingerprint = (pairs: Array<[string, number]>) => createHash('sha256').update(JSON.stringify([...pairs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))).digest('hex');
const encode = (value: unknown) => encodeBase64(encrypt(key, 'legacy', value));
const ready = { role: 'agent', content: { type: 'event', data: { type: 'ready' } } };
const metadata = { host: 'fixture', path: '/archive/feature/tasks/task', machineId: 'machine' };
const row = (id: string, seq: number, meta = metadata) => ({ id, seq, metadata: encode(meta), updatedAt: 1, active: false });
const runtime = () => createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'fixture', machineId: 'machine', legacyKey: key,
    findSession: () => ({ encryption: { encryptionKey: key, encryptionVariant: 'legacy', seq: 0, metadataVersion: 0, agentStateVersion: 0 }, pid: 1, startedBy: 'test' }) });
beforeEach(() => { vi.mocked(axios.get).mockReset(); vi.mocked(axios.post).mockReset(); });
describe('production project relay adapter', () => {
    it('includes old tasks beyond the first 150 sessions and excludes another machine/directory', async () => {
        vi.mocked(axios.get).mockImplementation(async (url, config) => {
            if (String(url).endsWith('/v2/sessions')) return { data: (config?.params as { cursor?: string } | undefined)?.cursor
                ? { sessions: [row('old-task', 1), row('blank-chat', 1), row('wrong-machine', 1, { ...metadata, machineId: 'other' })], hasNext: false }
                : { sessions: Array.from({ length: 200 }, (_, i) => row(`unrelated-${i}`, 0, { ...metadata, path: '/elsewhere' })), hasNext: true, nextCursor: 'cursor_v1_old' } };
            const content = String(url).includes('blank-chat') ? ready : { role: 'user', content: { type: 'text', text: 'Execute' } };
            return { data: { messages: [{ seq: 1, content: { t: 'encrypted', c: encode(content) } }] } };
        });
        const history = await runtime().history('/archive/feature', [{ id: 'task', title: 'Task', directory: metadata.path }]);
        expect(history.map(session => [session.sessionId, session.executed])).toEqual([['old-task', true], ['blank-chat', false]]);
        expect(vi.mocked(axios.get).mock.calls.filter(call => String(call[0]).endsWith('/v2/sessions'))).toHaveLength(2);
    });
    it('explicit Goal bindings isolate sibling Tasks and retain a scope binding without a Task id', async () => {
        vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [
            row('sibling', 0, { ...metadata, goalBoard: { featurePath: '/archive/feature', taskId: 'sibling' } } as any),
            row('global', 0, { ...metadata, goalBoard: { featurePath: '/archive/feature' } } as any),
        ], hasNext: false } });
        expect(await runtime().history('/archive/feature', [{ id: 'task', directory: metadata.path }])).toEqual([]);
        expect((await runtime().history('/archive/feature', [{ id: '', directory: metadata.path }])).map(session => session.sessionId)).toEqual(['global']);
    });
    it('a broken pagination cursor cannot be mistaken for complete history', async () => {
        vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [], hasNext: true, nextCursor: 'same' } });
        await expect(runtime().history('/archive/feature', [])).rejects.toThrow('could not be verified');
        expect(axios.get).toHaveBeenCalledTimes(2);
    });
    it('missing transcript sequences cannot establish an empty discussion', async () => {
        vi.mocked(axios.get).mockImplementation(async url => ({ data: String(url).endsWith('/v2/sessions')
            ? { sessions: [row('partial', 2)], hasNext: false }
            : { messages: [{ seq: 2, content: { t: 'encrypted', c: encode(ready) } }, { seq: 2, content: { t: 'encrypted', c: encode(ready) } }] } }));
        expect((await runtime().history('/archive/feature', [{ id: 'task', directory: metadata.path }]))[0].executed).toBe(true);
    });
    it('submits exactly one encrypted user message carrying a stable relay deduplication ID', async () => {
        vi.mocked(axios.post).mockResolvedValue({ data: { messages: [{ localId: 'goal-first:task' }] } });
        await runtime().send('session', 'Read the real task Prompt', 'goal-first:task');
        expect(axios.post).toHaveBeenCalledTimes(1);
        const [url, body] = vi.mocked(axios.post).mock.calls[0];
        expect(url).toBe('http://relay.test/v3/sessions/session/messages');
        const message = (body as any).messages[0];
        expect(message.localId).toBe('goal-first:task');
        expect(decrypt(key, 'legacy', decodeBase64(message.content))).toMatchObject({ role: 'user', content: { text: 'Read the real task Prompt' }, meta: { sentFrom: 'paws-goal-project' } });
    });
});

it('retains task history across a feature move and observed directory changes', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [
        row('stable', 0, { ...metadata, goalBoard: { featurePath: '/old/feature', taskId: 'GFT-abcdefgh' } } as any),
        row('legacy', 0, { ...metadata, path: '/old/task' }),
    ], hasNext: false } });
    const history = await runtime().history('/new/feature', [{ id: 'GFT-abcdefgh', directory: '/new/task', directories: ['/new/task', '/old/task'] }]);
    expect(history.map(session => [session.sessionId, session.directory])).toEqual([['stable', '/new/task'], ['legacy', '/new/task']]);
});

it('reads aggregate header groups from one catalog without fetching message transcripts', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [
        row('feature-global', 1, { ...metadata, path: '/archive/feature', goalBoard: { featurePath: '/archive/feature' } } as any),
        row('feature-task', 1, { ...metadata, goalBoard: { featurePath: '/archive/feature', taskId: 'task' } } as any),
    ], hasNext: false } });
    const history = await runtime().history('/archive', [
        { id: '', directory: '/archive', featurePath: '/archive' },
        { id: '', directory: '/archive/feature', featurePath: '/archive/feature' },
        { id: 'task', directory: metadata.path, featurePath: '/archive/feature' },
    ], { headersOnly: true });
    expect(history.map(session => session.sessionId)).toEqual(['feature-global', 'feature-task']); expect(axios.get).toHaveBeenCalledTimes(1);
});
it('refuses an exact header total when a session cannot be decrypted', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [{ ...row('inaccessible', 0), metadata: encodeBase64(new Uint8Array(64)) }], hasNext: false } });
    await expect(runtime().history('/archive', [], { headersOnly: true })).rejects.toThrow();
});

it('uses authenticated owner metadata candidates for untracked dataKey sessions without a root or session key', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [
        { id: 'owned-data-key', metadata: 'opaque-data-key-ciphertext', metadataVersion: 7, dataEncryptionKey: 'opaque-wrapped-key', seq: 12, updatedAt: 200, active: true },
        { id: 'other-machine', metadata: 'also-opaque', metadataVersion: 1, seq: 0, updatedAt: 1, active: false },
    ], hasNext: false } });
    const history = await createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'owner-token', machineId: 'machine', findSession: () => undefined })
        .history('/archive/feature', [{ id: '', directory: '/archive/feature', featurePath: '/archive/feature' }], { headersOnly: true,
            catalogFingerprint: catalogFingerprint([['owned-data-key', 7], ['other-machine', 1]]),
            headerCandidates: [{ sessionId: 'owned-data-key', metadataVersion: 7, directory: '/archive/feature', title: 'Owned discussion', featurePath: '/archive/feature' }] });
    expect(history).toMatchObject([{ sessionId: 'owned-data-key', title: 'Owned discussion', updatedAt: 200, active: true, metadata: { machineId: 'machine', path: '/archive/feature' } }]);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.post).not.toHaveBeenCalled();
});
it('rejects unknown candidate IDs and stale metadata rather than trusting client snapshots', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [{ id: 'owned', metadata: 'opaque', metadataVersion: 4, seq: 0, updatedAt: 99, active: false }], hasNext: false } });
    const adapter = createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'owner-token', machineId: 'machine', findSession: () => undefined });
    const candidate = { sessionId: 'foreign', metadataVersion: 4, directory: '/archive/feature', title: 'Unknown' };
    await expect(adapter.history('/archive/feature', [], { headersOnly: true, catalogFingerprint: catalogFingerprint([['owned', 4]]), headerCandidates: [candidate] })).rejects.toThrow('outside the authenticated session catalog');
    await expect(adapter.history('/archive/feature', [], { headersOnly: true, catalogFingerprint: catalogFingerprint([['owned', 4]]), headerCandidates: [{ ...candidate, sessionId: 'owned', metadataVersion: 3 }] })).rejects.toThrow('metadata changed');
    await expect(adapter.history('/archive/feature', [], { headersOnly: true, catalogFingerprint: catalogFingerprint([['owned', 4]]), headerCandidates: [{ ...candidate, sessionId: 'owned' }, { ...candidate, sessionId: 'owned' }] })).rejects.toThrow('identities are duplicated');
});
it('accepts an explicitly empty complete candidate set without decrypting other machines', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [{ id: 'other-machine', metadata: 'opaque', metadataVersion: 1, seq: 0, updatedAt: 1, active: false }], hasNext: false } });
    expect(await createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'owner-token', machineId: 'machine', findSession: () => undefined })
        .history('/archive', [], { headersOnly: true, catalogFingerprint: catalogFingerprint([['other-machine', 1]]), headerCandidates: [] })).toEqual([]);
});

it.each(['created', 'deleted', 'metadata-rebound'])('rejects a cross-snapshot %s catalog rather than silently omitting selected-machine work', async change => {
    const before: Array<[string, number]> = [['owned', 3], ['other', 1]];
    const after = change === 'created' ? [...before, ['new-selected-machine', 1] as [string, number]]
        : change === 'deleted' ? before.slice(0, 1) : [['owned', 4], ['other', 1]] as Array<[string, number]>;
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: after.map(([id, metadataVersion]) => ({ id, metadataVersion, metadata: 'opaque', seq: 0, updatedAt: 100, active: true })), hasNext: false } });
    await expect(createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'owner-token', machineId: 'machine', findSession: () => undefined })
        .history('/archive', [], { headersOnly: true, headerCandidates: [], catalogFingerprint: catalogFingerprint(before) })).rejects.toThrow('Session catalog changed');
});

it('uses one immutable catalog for page and final conversation reads without a second relay read', async () => {
    const raw = { ...row('owned-snapshot', 2), metadataVersion: 4, dataEncryptionKey: null };
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [raw], hasNext: false } });
    const adapter = createProjectGoalRuntime({ serverUrl: 'http://relay.test', token: 'owner-token', machineId: 'machine', findSession: () => undefined });
    const page = await adapter.conversationCatalog!('/archive/feature', {});
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [{ ...raw, metadataVersion: 99, updatedAt: 999 }, { ...raw, id: 'new-session' }], hasNext: false } });
    const result = await adapter.history('/archive/feature', [{ id: 'task', directory: metadata.path }], { headersOnly: true, snapshotId: page.snapshotId,
        catalogFingerprint: page.catalogFingerprint, headerCandidates: [{ sessionId: raw.id, metadataVersion: 4, directory: metadata.path, title: 'Frozen title' }] });
    expect(result.map(item => [item.sessionId, item.updatedAt])).toEqual([['owned-snapshot', 1]]);
    expect(axios.get).toHaveBeenCalledTimes(1);
    await expect(adapter.history('/other', [], { headersOnly: true, snapshotId: page.snapshotId, catalogFingerprint: page.catalogFingerprint, headerCandidates: [] })).rejects.toThrow('another project');
    adapter.disposeConversationCatalog!();
    await expect(adapter.conversationCatalog!('/archive/feature', { snapshotId: page.snapshotId })).rejects.toThrow('disposed');
});


it('releases only the matching catalog snapshot without another account traversal', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [{ ...row('release-owned', 2), metadataVersion: 4, dataEncryptionKey: null }], hasNext: false } });
    const adapter = runtime();
    const owned = await adapter.conversationCatalog!('/archive/feature', {});
    const peer = await adapter.conversationCatalog!('/archive/peer', {});
    expect(await adapter.releaseConversationCatalog!('/archive/peer', owned.snapshotId)).toBe(false);
    expect((await adapter.conversationCatalog!('/archive/feature', { snapshotId: owned.snapshotId })).snapshotId).toBe(owned.snapshotId);
    expect(await adapter.releaseConversationCatalog!('/archive/feature', owned.snapshotId)).toBe(true);
    expect(await adapter.releaseConversationCatalog!('/archive/feature', owned.snapshotId)).toBe(false);
    await expect(adapter.conversationCatalog!('/archive/feature', { snapshotId: owned.snapshotId })).rejects.toThrow(/expired|unavailable/);
    expect((await adapter.conversationCatalog!('/archive/peer', { snapshotId: peer.snapshotId })).snapshotId).toBe(peer.snapshotId);
    expect(axios.get).toHaveBeenCalledTimes(2);
    adapter.disposeConversationCatalog!();
    await expect(Promise.resolve().then(() => adapter.releaseConversationCatalog!('/archive/peer', peer.snapshotId))).rejects.toThrow('disposed');
});

it('uses durable association overrides before stale encrypted header filtering and suppresses unlinked cwd matches', async () => {
    const old = { ...row('rebound', 0, { ...metadata, goalBoard: { featurePath: '/old', taskId: 'GFT-aaaaaaaa' } } as any), metadataVersion: 4 };
    vi.mocked(axios.get).mockResolvedValue({ data: { sessions: [old], hasNext: false } });
    const target = { kind: 'task' as const, projectPath: '/new', featurePath: '/new/feature', taskId: 'GFT-bbbbbbbb', title: 'Task', projectTitle: 'Project' };
    const association = { sessionId: 'rebound', revision: 1, target, source: 'manual' as const, suppressAutomatic: false, metadataBinding: { featurePath: target.featurePath, taskId: target.taskId }, updatedAt: 1 };
    const options = { headersOnly: true as const, headerCandidates: [], catalogFingerprint: catalogFingerprint([['rebound', 4]]), associationOverrides: [association] };
    const result = await runtime().history('/new', [{ id: target.taskId, directory: '/new/task' }], options);
    expect(result.map(x => x.sessionId)).toEqual(['rebound']); expect(result[0].metadata.goalAssociationRevision).toBe(1);
    const removed = await runtime().history('/new', [{ id: target.taskId, directory: metadata.path }], { ...options, associationOverrides: [{ ...association, revision: 2, target: null, metadataBinding: null, suppressAutomatic: true }] });
    expect(removed).toEqual([]);
});

it('coalesces concurrent history catalog scans with view=catalog and caches slim metadata by metadataVersion', async () => {
    let releasePage!: () => void;
    const gate = new Promise<void>((resolve) => { releasePage = resolve; });
    const bloatedMeta = {
        ...metadata,
        name: 'Slim title',
        skills: Array.from({ length: 100 }, (_, i) => ({ name: `skill-${i}`, description: 'x'.repeat(200) })),
        models: Array.from({ length: 20 }, (_, i) => ({ id: `model-${i}`, label: 'y'.repeat(200) })),
    };
    const v1Row = { ...row('cached-session', 0, bloatedMeta as any), metadataVersion: 1 };
    const v2Row = { ...row('cached-session', 0, { ...metadata, name: 'Updated title' } as any), metadataVersion: 2 };

    let version = 1;
    vi.mocked(axios.get).mockImplementation(async () => {
        if (version === 1) await gate;
        return { data: { sessions: [version === 1 ? v1Row : v2Row], hasNext: false } };
    });

    const adapter = runtime();
    const p1 = adapter.history('/archive/feature', [{ id: 'task', directory: metadata.path }], { headersOnly: true });
    const p2 = adapter.history('/archive/feature', [{ id: 'task', directory: metadata.path }], { headersOnly: true });
    const p3 = adapter.history('/archive/feature', [{ id: 'task', directory: metadata.path }], { headersOnly: true });
    releasePage();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    // All three concurrent callers shared one `/v2/sessions?view=catalog` fetch
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(vi.mocked(axios.get).mock.calls[0]?.[1]?.params).toMatchObject({ limit: 200, view: 'catalog' });
    expect(r1[0]?.title).toBe('Slim title');
    expect(r2[0]?.title).toBe('Slim title');
    expect(r3[0]?.title).toBe('Slim title');
    // Heavy skills/models fields are stripped from projected metadata
    expect((r1[0]?.metadata as any).skills).toBeUndefined();
    expect((r1[0]?.metadata as any).models).toBeUndefined();

    // When metadataVersion increments on a subsequent read, cache reflects the new revision immediately
    version = 2;
    const r4 = await adapter.history('/archive/feature', [{ id: 'task', directory: metadata.path }], { headersOnly: true });
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(r4[0]?.title).toBe('Updated title');
});

it('bypasses singleflight for fresh reads, recovers after rejection, and keeps cached metadata immutable across overrides', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const v1Row = { ...row('immutable-session', 0, { ...metadata, goalBoard: { featurePath: '/archive/feature', taskId: 'orig-task' } } as any), metadataVersion: 3 };
    let callCount = 0;
    vi.mocked(axios.get).mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
            await firstGate;
            throw new Error('transient network failure');
        }
        return { data: { sessions: [v1Row], hasNext: false } };
    });

    const adapter = runtime();
    const failing = adapter.history('/archive/feature', [{ id: 'orig-task', directory: metadata.path }], { headersOnly: true });
    // Fresh read must not coalesce onto the blocked/failing in-flight scan
    const freshResult = await adapter.history('/archive/feature', [{ id: 'orig-task', directory: metadata.path }], { headersOnly: true, fresh: true });
    expect(freshResult.map(s => s.sessionId)).toEqual(['immutable-session']);
    expect(callCount).toBe(2);

    releaseFirst();
    await expect(failing).rejects.toThrow('transient network failure');

    // Subsequent non-fresh call recovers cleanly after the previous singleflight rejected
    const recovered = await adapter.history('/archive/feature', [{ id: 'rebound-task', directory: metadata.path }], {
        headersOnly: true,
        associationOverrides: [{
            sessionId: 'immutable-session',
            revision: 1,
            target: { kind: 'task', projectPath: '/archive', featurePath: '/archive/feature', taskId: 'rebound-task', title: 'Rebound', projectTitle: 'Proj' },
            source: 'manual',
            suppressAutomatic: false,
            metadataBinding: { featurePath: '/archive/feature', taskId: 'rebound-task' },
            updatedAt: 1,
        }],
    });
    expect(recovered.map(s => s.sessionId)).toEqual(['immutable-session']);
    expect(recovered[0]?.metadata.goalBoard?.taskId).toBe('rebound-task');

    // Without override, the cached slim metadata still has the original taskId (not mutated)
    const afterOverride = await adapter.history('/archive/feature', [{ id: 'orig-task', directory: metadata.path }], { headersOnly: true });
    expect(afterOverride.map(s => s.sessionId)).toEqual(['immutable-session']);
    expect(afterOverride[0]?.metadata.goalBoard?.taskId).toBe('orig-task');
});
