import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { portableNativeSourceIdentity, type QueueConversationInputRequest } from '@slopus/happy-wire';
import { encodeBase64, encrypt } from '@/api/encryption';
import { createDaemonConversationSubmissionRuntime, type ConversationSubmissionSnapshot } from './conversationSubmissionRuntime';
import { ConversationSubmissionFailure } from './conversationSubmissionController';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const run of cleanups.splice(0).reverse()) await run(); });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

async function fixture(agent: 'codex' | 'antigravity' = 'codex', variant: 'legacy' | 'dataKey' = 'legacy') {
    const directory = await fs.mkdtemp(join(tmpdir(), 'conversation-dispatch-test-'));
    cleanups.push(() => fs.rm(directory, { recursive: true, force: true }));
    const key = new Uint8Array(32).fill(3);
    const seal = (value: unknown) => encodeBase64(encrypt(key, variant, value));
    const requestId = randomUUID(), contextId = randomUUID();
    const snapshot = (id: string, seq: number): ConversationSubmissionSnapshot => ({ id, seq, active: true, metadataVersion: 1,
        agentState: { claudeThinking: false, turnStatus: { status: 'completed', updatedAt: 1 } }, metadata: {
            path: '/project', machineId: 'machine', host: 'test', homeDir: '/home', happyHomeDir: '/home/.happy',
            happyLibDir: '/runtime', happyToolsDir: '/runtime/tools', flavor: 'codex', hostPid: 12345,
        } });
    const snapshots: Record<string, ConversationSubmissionSnapshot> = {
        root: snapshot('root', 10), source: snapshot('source', 20), target: snapshot('target', 0),
    };
    Object.assign(snapshots.root.metadata, { conversationActiveSessionId: 'source', conversationSwitch: { id: requestId, sourceSessionId: 'source', targetSessionId: 'target' } });
    Object.assign(snapshots.source.metadata, { conversationRootSessionId: 'root', continuationOfSessionId: 'root' });
    Object.assign(snapshots.target.metadata, { flavor: agent, parentSessionId: 'source', continuationOfSessionId: 'source', crossAgentRequestId: requestId,
        conversationRootSessionId: 'root', currentModelCode: 'model', currentThoughtLevelCode: 'high',
        ...(agent === 'codex' ? { currentOperatingModeCode: 'yolo' } : { acpPermissionMode: 'bypassPermissions' }),
        portableContext: { version: 1, id: contextId, sha256: 'a'.repeat(64), rootSessionId: 'root', sourceSessionId: 'source',
            heads: [{ sessionId: 'root', throughSeq: 10, afterSeq: 0 }, { sessionId: 'source', throughSeq: 20, afterSeq: 0 }] } });
    const permissionMode = agent === 'codex' ? 'yolo' : 'bypassPermissions';
    let archiveReceipt = structuredClone(snapshots.target.metadata.portableContext);
    const messages = [
        { localId: 'file-id', content: seal({ role: 'session', content: { type: 'session', data: { id: 'file', time: 1, role: 'user',
            ev: { t: 'file', ref: 'sessions/target/attachments/image.enc', name: 'image.png', size: 3 } } } }),
            conversationGuard: { rootSessionId: 'root', rootMetadataVersion: 1, targetMetadataVersion: 1 } },
        { localId: 'text-id', content: seal({ role: 'user', content: { type: 'text', text: 'SECRET-PRIVATE-INPUT' },
            meta: { permissionMode, permissionModeExplicit: true, model: 'model', effort: 'high', continuationContextSourceId: 'source' } }),
            conversationGuard: { rootSessionId: 'root', rootMetadataVersion: 1, targetMetadataVersion: 1 } },
    ];
    const request: QueueConversationInputRequest = { action: 'enqueue', record: { rootId: 'root', sourceId: 'source', targetId: 'target', requestId },
        configuration: { agent, permissionMode, model: 'model', effort: 'high' }, transportEnvelope: seal({ version: 1, sessionId: 'target', messages }),
        localIds: messages.map(message => message.localId), expectedWorkerPid: 12345, contextId, contextSha256: 'a'.repeat(64),
        ...(agent === 'codex' ? { expectedCodexAccountProfileId: null, expectedCodexMagpieConnection: false } : {}), liveContextSources: [] };
    const freezeLive = (ids = ['source', 'root']) => { request.liveContextSources = ids.map(id => ({ sessionId: id,
        throughSeq: snapshots[id].seq, afterSeq: snapshots[id].metadata.portableContextBoundary?.afterSeq ?? 0,
        identity: portableNativeSourceIdentity(snapshots[id].metadata) })); archiveReceipt = structuredClone(snapshots.target.metadata.portableContext); };
    freezeLive();
    let preparation = deferred<void>();
    let dropNextAck = false;
    let failCommitBeforeApply = false;
    let failCommitAfterApply = false;
    let stripTargetHint = false;
    let partialNextAck = false;
    let stalePostsRemaining = 0;
    let onFenceRejection: (() => void) | undefined;
    const posts: Array<{ headers: Record<string, unknown>; body: any }> = [];
    const stored = new Map<string, { localId: string; content: string; seq: number; id: string }>();
    const server = createServer(async (req, res) => {
        let text = ''; for await (const chunk of req) text += chunk;
        const body = JSON.parse(text); posts.push({ headers: req.headers, body });
        const existing = body.messages.filter((m: any) => stored.has(m.localId)).map((m: any) => stored.get(m.localId)!);
        if (existing.some((old: any) => body.messages.find((m: any) => m.localId === old.localId)?.content !== old.content)) {
            res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'message-local-id-conflict', messages: [] })); return;
        }
        const fresh = body.messages.filter((m: any) => !stored.has(m.localId));
        if (stalePostsRemaining > 0) { stalePostsRemaining--; snapshots.target.metadataVersion++; onFenceRejection?.(); }
        if (fresh.some((m: any) => m.conversationGuard.rootMetadataVersion !== snapshots.root.metadataVersion
            || m.conversationGuard.targetMetadataVersion !== snapshots.target.metadataVersion)) {
            res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'conversation-write-fence-stale', messages: existing })); return;
        }
        for (const message of fresh) stored.set(message.localId, { ...message, seq: stored.size + 1, id: `server-${message.localId}` });
        snapshots.target.agentState!.turnStatus!.status = 'running';
        if (stripTargetHint) { delete snapshots.target.metadata.conversationRootSessionId; snapshots.target.metadataVersion++; }
        if (dropNextAck) { dropNextAck = false; req.socket.destroy(); return; }
        const rows = body.messages.map((message: any) => stored.get(message.localId));
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ messages: partialNextAck ? rows.slice(0, 1) : rows }));
        partialNextAck = false;
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const serverUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const read = vi.fn(async (id: string) => snapshots[id] ? structuredClone(snapshots[id]) : null);
    const callSessionRpc = vi.fn(async (_id, _key, _method, input) => {
        await preparation.promise;
        snapshots.target.metadataVersion++;
        Object.assign(snapshots.target.metadata, { currentModelCode: input.model ?? 'model', currentThoughtLevelCode: input.effort ?? 'high',
            ...(agent === 'codex' ? { currentOperatingModeCode: input.permissionMode } : { acpPermissionMode: input.permissionMode }) });
        return { ready: true, agent, sessionId: 'target', hostPid: 12345, rootSessionId: input.rootSessionId,
            sourceSessionId: input.sourceSessionId, requestId: input.requestId, contextId: input.contextId,
            contextSha256: input.contextSha256, permissionMode: input.permissionMode,
            model: input.model ?? 'model', effort: input.effort ?? 'high' };
    });
    const compareMetadata = vi.fn(async (id, _key, version, metadata, guard) => {
        if (id === 'root' && failCommitBeforeApply) { failCommitBeforeApply = false; throw new Error('SECRET-TRANSPORT-ERROR'); }
        if (snapshots[id].metadataVersion !== version || (guard.conversationSource && snapshots[guard.conversationSource.sessionId].seq !== guard.conversationSource.seq)) throw new Error('version changed');
        snapshots[id].metadata = structuredClone(metadata); snapshots[id].metadataVersion++;
        if (id === 'root' && failCommitAfterApply) { failCommitAfterApply = false; throw new Error('lost ACK'); }
    });
    const publish = vi.fn(async () => {});
    const options = { directory, machineId: 'machine', serverUrl, token: 'private-token', encryptionKey: new Uint8Array(32).fill(9),
        retained: (id: string) => snapshots[id] ? { encryptionKey: key, encryptionVariant: variant } : undefined,
        read, callSessionRpc, compareMetadata, publish,
        verifyArchive: async (target: ConversationSubmissionSnapshot) => {
            if (JSON.stringify(target.metadata.portableContext) !== JSON.stringify(archiveReceipt)) throw new ConversationSubmissionFailure('changed');
        } };
    const create = async () => { const controller = await createDaemonConversationSubmissionRuntime(options); cleanups.push(() => controller.dispose()); return controller; };
    return { request, messages, snapshots, freezeLive, seal, posts, stored, directory, read, callSessionRpc, compareMetadata, publish, create,
        ready: () => preparation.resolve(), renewGate: () => { preparation = deferred<void>(); },
        dropAck: () => { dropNextAck = true; }, failCommit: () => { failCommitBeforeApply = true; },
        loseCommitAck: () => { failCommitAfterApply = true; }, stripHint: () => { stripTargetHint = true; },
        partialAck: () => { partialNextAck = true; },
        rejectGuards: (count = 1, onReject?: () => void) => { stalePostsRemaining = count; onFenceRejection = onReject; },
        loseArchiveReceipt: () => { archiveReceipt = undefined; } };
}

describe('durable conversation input runtime', () => {
    it.each(['codex', 'antigravity'] as const)('ACKs %s before native readiness and posts the original attachment/text bytes with a fresh guard', async agent => {
        const f = await fixture(agent); const queue = await f.create();
        const result = await queue.handle(f.request);
        expect(result).toMatchObject({ success: true, submission: { status: 'accepted', deliveryConfirmed: false } });
        expect(f.posts).toHaveLength(0); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        const [name] = (await fs.readdir(f.directory)).filter(name => name.endsWith('.enc'));
        const bytes = await fs.readFile(join(f.directory, name));
        expect(bytes.includes(Buffer.from('SECRET'))).toBe(false);
        expect(bytes.includes(Buffer.from(f.request.transportEnvelope))).toBe(false);
        f.ready(); await queue.settled();
        expect(f.posts).toHaveLength(1);
        expect(f.posts[0].headers['x-happy-client']).toBeUndefined();
        expect(f.posts[0].body.messages.map((m: any) => [m.localId, m.content])).toEqual(f.messages.map(m => [m.localId, m.content]));
        expect(f.posts[0].body.messages[0].conversationGuard.targetMetadataVersion).toBe(2);
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'completed', deliveryConfirmed: true } });
    });

    it('keeps an ACK independent of 20 seconds of unresolved native preparation', async () => {
        const f = await fixture(); const queue = await f.create();
        const result = await queue.handle(f.request);
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            vi.setSystemTime(Date.now() + 20_000);
            expect(result).toMatchObject({ success: true, submission: { status: 'accepted' } });
            expect(f.posts).toHaveLength(0); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        } finally { vi.useRealTimers(); f.ready(); await queue.settled(); }
    });

    it('accepts the data-key transport variant and never re-encrypts its user messages', async () => {
        const f = await fixture('antigravity', 'dataKey'); const queue = await f.create(); f.ready();
        expect(await queue.handle(f.request)).toMatchObject({ success: true }); await queue.settled();
        expect(f.posts).toHaveLength(1); expect(f.posts[0].body.messages.map((message: any) => message.content)).toEqual(f.messages.map(message => message.content));
    });

    it.each(['codex', 'antigravity'] as const)('preserves %s native model/effort defaults and normalizes its legacy permission value', async agent => {
        const f = await fixture(agent);
        f.request.configuration = { agent, permissionMode: 'default' };
        f.messages[1].content = f.seal({ role: 'user', content: { type: 'text', text: 'native defaults' },
            meta: { permissionMode: 'default', permissionModeExplicit: true, model: null, effort: null } });
        f.request.transportEnvelope = f.seal({ version: 1, sessionId: 'target', messages: f.messages });
        const queue = await f.create(); f.ready();
        expect(await queue.handle(f.request)).toMatchObject({ success: true }); await queue.settled();
        expect(f.posts).toHaveLength(1);
        expect(f.callSessionRpc.mock.calls[0][3]).toMatchObject({ permissionMode: agent === 'antigravity' ? 'bypassPermissions' : 'default' });
        expect(f.callSessionRpc.mock.calls[0][3]).not.toHaveProperty('model');
        expect(f.callSessionRpc.mock.calls[0][3]).not.toHaveProperty('effort');
        expect(f.posts[0].body.messages[1].content).toBe(f.messages[1].content);
    });

    it('does not ACK an intent whose journal fsync fails, and can retry the same input after storage recovers', async () => {
        const f = await fixture(); const queue = await f.create();
        const originalOpen = fs.open.bind(fs);
        const open = vi.spyOn(fs, 'open').mockImplementation((async (...args: any[]) => {
            const file = await (originalOpen as any)(...args);
            if (String(args[0]).endsWith('.tmp')) vi.spyOn(file, 'sync').mockRejectedValue(new Error('private-disk-error'));
            return file;
        }) as any);
        expect(await queue.handle(f.request)).toEqual({ success: false, errorCode: 'storage-unavailable' });
        open.mockRestore(); expect(await fs.readdir(f.directory)).toEqual([]); expect(f.callSessionRpc).not.toHaveBeenCalled();
        f.ready(); expect(await queue.handle(f.request)).toMatchObject({ success: true }); await queue.settled();
        expect(f.posts).toHaveLength(1);
    });

    it('recovers an accepted native preparation after transport loss using the same configuration and user bytes', async () => {
        const f = await fixture(); const queue = await f.create();
        f.callSessionRpc.mockRejectedValueOnce(Object.assign(new Error('SECRET-DISCONNECTED'), { rpcKind: 'transport' }));
        expect(await queue.handle(f.request)).toMatchObject({ success: true }); await queue.settled();
        expect(f.posts).toHaveLength(0); expect(JSON.stringify(f.publish.mock.calls)).not.toContain('SECRET');
        f.ready(); queue.recover(); await queue.settled();
        expect(f.callSessionRpc).toHaveBeenCalledTimes(2);
        expect(f.callSessionRpc.mock.calls[1][3]).toEqual(f.callSessionRpc.mock.calls[0][3]);
        expect(f.posts).toHaveLength(1); expect(f.posts[0].body.messages.map((message: any) => message.content)).toEqual(f.messages.map(message => message.content));
    });

    it.each(['A delegated model preparation is already in progress', 'Timed out waiting for ACP model catalog'])('keeps a transient native error recoverable: %s', async message => {
        const f = await fixture(); const queue = await f.create();
        f.callSessionRpc.mockRejectedValueOnce(Object.assign(new Error(message), { rpcKind: 'handler' }));
        await queue.handle(f.request); await queue.settled();
        expect(f.posts).toHaveLength(0);
        f.ready(); queue.recover(); await queue.settled();
        expect(f.posts).toHaveLength(1); expect(f.callSessionRpc).toHaveBeenCalledTimes(2);
    });

    it('retains a reconnect event that arrives before the old native RPC fails without creating a query loop', async () => {
        const f = await fixture(); const queue = await f.create();
        const gate = deferred<void>();
        f.callSessionRpc.mockImplementationOnce(async () => { await gate.promise; throw Object.assign(new Error('disconnected'), { rpcKind: 'transport' }); });
        await queue.handle(f.request);
        await vi.waitFor(() => expect(f.callSessionRpc).toHaveBeenCalledOnce());
        queue.recover(); f.ready(); gate.resolve(); await queue.settled();
        expect(f.callSessionRpc).toHaveBeenCalledTimes(2); expect(f.posts).toHaveLength(1);
    });

    it.each(['malformed-ack', 'explicit-rejection'] as const)('does not deliver after %s from native preparation', async kind => {
        const f = await fixture(); const queue = await f.create();
        if (kind === 'malformed-ack') f.callSessionRpc.mockResolvedValueOnce({ ready: true } as any);
        else f.callSessionRpc.mockRejectedValueOnce(Object.assign(new Error('SECRET model unsupported'), { rpcKind: 'handler' }));
        await queue.handle(f.request); await queue.settled(); queue.recover(); await queue.settled();
        expect(f.posts).toHaveLength(0); expect(f.callSessionRpc).toHaveBeenCalledOnce();
    });

    it.each(['model', 'effort', 'permissionMode', 'hostPid', 'contextId'] as const)('rejects native configuration acknowledgement with mismatched %s', async field => {
        const f = await fixture(); const queue = await f.create();
        f.callSessionRpc.mockImplementationOnce(async (_id, _key, _method, request) => ({ ready: true, agent: 'codex', sessionId: 'target',
            rootSessionId: 'root', sourceSessionId: 'source', requestId: request.requestId, hostPid: 12345,
            contextId: request.contextId, contextSha256: request.contextSha256, model: 'model', effort: 'high', permissionMode: 'yolo',
            [field]: field === 'hostPid' ? 54321 : field === 'contextId' ? randomUUID() : 'foreign' }));
        await queue.handle(f.request); await queue.settled(); expect(f.posts).toHaveLength(0);
    });

    it('cancels an accepted input while native preparation is pending, including the old candidate cancellation path', async () => {
        const f = await fixture(); const queue = await f.create(); await queue.handle(f.request);
        const cancel = vi.fn(async () => ({ success: true }));
        expect(await queue.protectCandidateCancellation({ rootSessionId: 'root', sourceSessionId: 'source', requestId: f.request.record.requestId }, cancel)).toEqual({ success: true });
        f.ready(); await queue.settled();
        expect(cancel).toHaveBeenCalledOnce(); expect(f.posts).toHaveLength(0);
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'cancelled' } });
    });

    it('recovers a lost POST ACK with identical ciphertext/IDs/guard while the target is busy, without preparing it twice', async () => {
        const f = await fixture(); const first = await f.create(); f.dropAck(); f.ready();
        await first.handle(f.request); await first.settled(); await first.dispose();
        expect(f.stored.size).toBe(2); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        const calls = f.callSessionRpc.mock.calls.length;
        const second = await f.create(); second.recover(); await second.settled();
        expect(f.callSessionRpc).toHaveBeenCalledTimes(calls);
        expect(f.posts).toHaveLength(2); expect(f.posts[1].body).toEqual(f.posts[0].body);
        expect(f.stored.size).toBe(2); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
    });

    it('refreshes one explicitly rejected empty fence once, keeping native readiness and the exact ciphertext/IDs', async () => {
        const f = await fixture(); const queue = await f.create(); f.rejectGuards(); f.ready();
        await queue.handle(f.request); await queue.settled();
        expect(f.posts).toHaveLength(2); expect(f.callSessionRpc).toHaveBeenCalledOnce();
        expect(f.posts[1].body.messages.map((m: any) => [m.localId, m.content])).toEqual(f.posts[0].body.messages.map((m: any) => [m.localId, m.content]));
        expect(f.posts[0].body.messages[0].conversationGuard.targetMetadataVersion).toBe(2);
        expect(f.posts[1].body.messages[0].conversationGuard.targetMetadataVersion).toBe(3);
        expect(f.stored.size).toBe(2);
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'completed', deliveryConfirmed: true } });
    });

    it('delivers Antigravity input once after two successive startup metadata conflicts', async () => {
        const f = await fixture('antigravity', 'dataKey'); const queue = await f.create();
        f.rejectGuards(2); f.ready();
        await queue.handle(f.request); await queue.settled();
        expect(f.callSessionRpc).toHaveBeenCalledOnce();
        expect(f.posts.map(p => p.body.messages[0].conversationGuard.targetMetadataVersion)).toEqual([2, 3, 4]);
        for (const post of f.posts) {
            expect(post.body.messages.map((m: any) => [m.localId, m.content])).toEqual(f.messages.map(m => [m.localId, m.content]));
        }
        expect(f.stored.size).toBe(2);
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
        expect(await queue.handle(f.request)).toMatchObject({ submission: { status: 'completed', deliveryConfirmed: true } });
        expect(f.posts).toHaveLength(3);
    });

    it.each(['busy', 'exhausted', 'lost-ack'] as const)('guards Antigravity recovery after repeated conflicts: %s', async kind => {
        const f = await fixture('antigravity'); const queue = await f.create();
        let conflicts = 0;
        f.rejectGuards(kind === 'exhausted' ? 3 : 2, () => {
            if (++conflicts === 2 && kind === 'busy') f.snapshots.target.agentState!.turnStatus!.status = 'running';
        });
        if (kind === 'lost-ack') f.dropAck();
        f.ready(); await queue.handle(f.request); await queue.settled();
        await queue.dispose();
        const recovered = await f.create(); recovered.recover(); await recovered.settled();
        expect(f.callSessionRpc).toHaveBeenCalledOnce();
        if (kind === 'lost-ack') {
            expect(f.posts).toHaveLength(4);
            expect(f.posts[3].body).toEqual(f.posts[2].body);
            expect(f.stored.size).toBe(2);
            expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
        } else {
            expect(f.posts).toHaveLength(kind === 'busy' ? 2 : 3);
            expect(f.stored.size).toBe(0);
            expect(await recovered.handle(f.request)).toMatchObject({ submission: { status: 'failed', deliveryConfirmed: false } });
        }
    });

    it('stops after a second definitive empty rejection and permits unsent cancellation without a recovery loop', async () => {
        const f = await fixture(); const queue = await f.create(); f.rejectGuards(2); f.ready();
        await queue.handle(f.request); await queue.settled(); queue.recover(); await queue.settled();
        expect(f.posts).toHaveLength(2); expect(f.callSessionRpc).toHaveBeenCalledOnce(); expect(f.stored.size).toBe(0);
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'failed', errorCode: 'changed', deliveryConfirmed: false } });
        expect(await queue.handle({ action: 'cancel', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'cancelled' } });
    });

    it.each(['root-clear', 'source-seq', 'target-busy', 'native-model', 'archive-receipt'] as const)('revalidates %s before retrying a definitely unsent stale guard', async kind => {
        const f = await fixture(); const queue = await f.create();
        f.rejectGuards(1, () => {
            if (kind === 'root-clear') f.snapshots.root.metadata.portableContextBoundary = { id: randomUUID(), afterSeq: 10 };
            if (kind === 'source-seq') f.snapshots.source.seq++;
            if (kind === 'target-busy') f.snapshots.target.agentState!.turnStatus!.status = 'running';
            if (kind === 'native-model') f.snapshots.target.metadata.currentModelCode = 'foreign-model';
            if (kind === 'archive-receipt') f.loseArchiveReceipt();
        });
        f.ready(); await queue.handle(f.request); await queue.settled(); queue.recover(); await queue.settled();
        expect(f.posts).toHaveLength(1); expect(f.stored.size).toBe(0); expect(f.callSessionRpc).toHaveBeenCalledOnce();
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'failed', deliveryConfirmed: false } });
    });

    it('persists the once-only guard budget across a restart while fresh validation is unavailable', async () => {
        const f = await fixture(); const first = await f.create();
        let rejected = false;
        f.rejectGuards(2, () => { if (!rejected) { rejected = true; f.read.mockRejectedValueOnce(new Error('disconnected')); } });
        f.ready(); await first.handle(f.request); await first.settled(); await first.dispose();
        expect(f.posts).toHaveLength(1); expect(f.stored.size).toBe(0);
        const second = await f.create(); second.recover(); await second.settled(); second.recover(); await second.settled();
        expect(f.posts).toHaveLength(2); expect(f.stored.size).toBe(0);
        expect(await second.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'failed', errorCode: 'changed' } });
    });

    it('does not cancel an uncertain POST or discard a partial acknowledgement as fully delivered', async () => {
        const f = await fixture(); const first = await f.create(); f.partialAck(); f.ready();
        await first.handle(f.request); await first.settled();
        expect(await first.handle({ action: 'cancel', rootId: 'root', requestId: f.request.record.requestId })).toEqual({ success: false, errorCode: 'not-cancellable' });
        const cancel = vi.fn(async () => ({ success: true }));
        expect(await first.protectCandidateCancellation({ rootSessionId: 'root', sourceSessionId: 'source', requestId: f.request.record.requestId }, cancel)).toMatchObject({ success: false });
        expect(cancel).not.toHaveBeenCalled(); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        await first.dispose(); const recovered = await f.create(); recovered.recover(); await recovered.settled();
        expect(f.posts).toHaveLength(2); expect(f.posts[1].body).toEqual(f.posts[0].body);
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
    });

    it('recovers only the root CAS after delivery, and repairs the old clock writer stripping the target root hint', async () => {
        const f = await fixture(); const first = await f.create(); f.stripHint(); f.failCommit(); f.ready();
        await first.handle(f.request); await first.settled(); await first.dispose();
        expect(f.posts).toHaveLength(1); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        const prepareCalls = f.callSessionRpc.mock.calls.length;
        const second = await f.create(); second.recover(); await second.settled();
        expect(f.posts).toHaveLength(1); expect(f.callSessionRpc).toHaveBeenCalledTimes(prepareCalls);
        expect(f.snapshots.target.metadata.conversationRootSessionId).toBe('root');
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
    });

    it('reconciles a committed root CAS whose ACK was lost', async () => {
        const f = await fixture(); const queue = await f.create(); f.loseCommitAck(); f.ready();
        await queue.handle(f.request); await queue.settled();
        expect(f.posts).toHaveLength(1);
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'completed' } });
    });

    it.each(['root-clear', 'middle-clear', 'middle-lineage', 'middle-seq'] as const)('rejects a late %s in the live logical history before business delivery', async kind => {
        const f = await fixture();
        f.snapshots.middle = structuredClone(f.snapshots.source); f.snapshots.middle.id = 'middle'; f.snapshots.middle.seq = 15;
        f.snapshots.middle.metadata.continuationOfSessionId = 'root'; f.snapshots.source.metadata.continuationOfSessionId = 'middle';
        f.snapshots.target.metadata.portableContext!.heads.push({ sessionId: 'middle', throughSeq: 15, afterSeq: 0 });
        f.freezeLive(['source', 'middle', 'root']);
        const queue = await f.create(); expect(await queue.handle(f.request)).toMatchObject({ success: true });
        if (kind === 'root-clear') f.snapshots.root.metadata.portableContextBoundary = { id: randomUUID(), afterSeq: 10 };
        if (kind === 'middle-clear') f.snapshots.middle.metadata.portableContextBoundary = { id: randomUUID(), afterSeq: 15 };
        if (kind === 'middle-lineage') f.snapshots.middle.metadata.conversationRootSessionId = 'foreign-root';
        if (kind === 'middle-seq') f.snapshots.middle.seq++;
        f.ready(); await queue.settled();
        expect(f.posts).toHaveLength(0); expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        expect(await queue.handle({ action: 'read', rootId: 'root', requestId: f.request.record.requestId })).toMatchObject({ success: true, submission: { status: 'failed', errorCode: 'changed' } });
    });

    it('keeps independent frozen archive prefixes valid when their live parent later clears', async () => {
        const f = await fixture();
        f.snapshots.root.metadata.continuationOfSessionId = 'independent-parent';
        f.snapshots.target.metadata.portableContext!.heads.push({ sessionId: 'independent-parent', throughSeq: 99, afterSeq: 0 });
        f.freezeLive(); const queue = await f.create(); expect(await queue.handle(f.request)).toMatchObject({ success: true });
        f.snapshots['independent-parent'] = structuredClone(f.snapshots.root);
        f.snapshots['independent-parent'].metadata.portableContextBoundary = { id: randomUUID(), afterSeq: 99 };
        f.ready(); await queue.settled();
        expect(f.posts).toHaveLength(1); expect(f.read.mock.calls.some(([id]) => id === 'independent-parent')).toBe(false);
    });

    it('rejects omitting a live ancestor from both the archive heads and the supplied proof', async () => {
        const f = await fixture();
        f.snapshots.target.metadata.portableContext!.heads = f.snapshots.target.metadata.portableContext!.heads.filter(head => head.sessionId !== 'root');
        f.freezeLive(['source']); const queue = await f.create();
        expect(await queue.handle(f.request)).toMatchObject({ success: false, errorCode: 'changed' });
        expect(f.callSessionRpc).not.toHaveBeenCalled(); expect(f.posts).toHaveLength(0);
    });

    it('rejects a non-root live member that claims its own active child', async () => {
        const f = await fixture(); f.snapshots.source.metadata.conversationActiveSessionId = 'foreign'; f.freezeLive();
        const queue = await f.create(); expect(await queue.handle(f.request)).toMatchObject({ success: false });
        expect(f.posts).toHaveLength(0);
    });

    it('rejects a changed sealed input or incompatible permissions without replacing a durable accepted request', async () => {
        const f = await fixture(); const queue = await f.create(); expect(await queue.handle(f.request)).toMatchObject({ success: true });
        expect(await queue.handle({ ...f.request, configuration: { ...f.request.configuration, effort: 'low' } })).toEqual({ success: false, errorCode: 'identity-mismatch' });
        f.ready(); await queue.settled(); expect(f.posts).toHaveLength(1);
        const g = await fixture(); const second = await g.create();
        expect(await second.handle({ ...g.request, configuration: { ...g.request.configuration, permissionMode: 'read-only' } })).toMatchObject({ success: false, errorCode: 'changed' });
        expect((await fs.readdir(g.directory)).some(name => name.endsWith('.enc'))).toBe(false); expect(g.posts).toHaveLength(0);
    });

    it('clears one-time continuationContext from target metadata after commit while keeping lineage pointers', async () => {
        const f = await fixture('antigravity');
        f.snapshots.target.metadata.continuationContext = 'PORTABLE_PREVIEW_'.repeat(1000);
        const queue = await f.create(); f.ready();
        expect(await queue.handle(f.request)).toMatchObject({ success: true });
        await queue.settled();
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
        expect(f.snapshots.target.metadata.continuationContext).toBeUndefined();
        expect(f.snapshots.target.metadata.continuationOfSessionId).toBe('source');
        expect(f.snapshots.target.metadata.portableContext?.id).toBe(f.request.contextId);
    });

    it('keeps continuationContext when the delivered message had no continuationContextSourceId and survives best-effort cleanup conflicts', async () => {
        const f = await fixture('codex');
        f.snapshots.target.metadata.continuationContext = 'KEEP_ME';
        f.messages[1].content = f.seal({ role: 'user', content: { type: 'text', text: 'plain' },
            meta: { permissionMode: 'yolo', permissionModeExplicit: true, model: 'model', effort: 'high' } });
        f.request.transportEnvelope = f.seal({ version: 1, sessionId: 'target', messages: f.messages });
        const queue = await f.create(); f.ready();
        await queue.handle(f.request); await queue.settled();
        expect(f.snapshots.target.metadata.continuationContext).toBe('KEEP_ME');

        const g = await fixture('antigravity');
        g.snapshots.target.metadata.continuationContext = 'BEST_EFFORT_CLEANUP';
        const originalCompare = g.compareMetadata.getMockImplementation()!;
        g.compareMetadata.mockImplementation(async (id, key, version, metadata, guard) => {
            if (id === 'target' && !('continuationContext' in metadata)) throw new Error('version conflict');
            return originalCompare(id, key, version, metadata, guard);
        });
        const queue2 = await g.create(); g.ready();
        await queue2.handle(g.request); await queue2.settled();
        expect(g.snapshots.root.metadata.conversationActiveSessionId).toBe('target');
        expect(await queue2.handle({ action: 'read', rootId: 'root', requestId: g.request.record.requestId }))
            .toMatchObject({ success: true, submission: { status: 'completed', deliveryConfirmed: true } });
    });

    it('clears continuationContext when recovering an already-committed switch via the committed() branch', async () => {
        const f = await fixture('antigravity');
        f.snapshots.target.metadata.continuationContext = 'RECOVERED_HANDOFF_CONTEXT';
        f.failCommit();
        const first = await f.create(); f.ready();
        await first.handle(f.request); await first.settled(); await first.dispose();
        expect(f.snapshots.root.metadata.conversationActiveSessionId).toBe('source');
        expect(f.snapshots.target.metadata.continuationContext).toBe('RECOVERED_HANDOFF_CONTEXT');

        // Simulate the root switch already committed server-side while target cleanup has not run yet.
        delete f.snapshots.root.metadata.conversationSwitch;
        f.snapshots.root.metadata.conversationActiveSessionId = 'target';
        f.snapshots.root.metadataVersion++;

        const second = await f.create(); second.recover(); await second.settled();
        expect(f.snapshots.target.metadata.continuationContext).toBeUndefined();
        expect(f.snapshots.target.metadata.continuationOfSessionId).toBe('source');
    });
});
