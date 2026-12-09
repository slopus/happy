import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PrismaClient } from '@prisma/client';
import { Prisma6PGlite } from '@/storage/pgliteAdapter';
import fastify from 'fastify';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Fastify } from '../types';

const state = vi.hoisted(() => ({ database: null as unknown as PrismaClient }));
vi.mock('@/storage/db', () => ({ db: new Proxy({}, { get: (_, key) => {
    const value = (state.database as any)[key];
    return typeof value === 'function' ? value.bind(state.database) : value;
} }) }));
vi.mock('@/app/events/eventRouter', () => ({
    eventRouter: { emitUpdate: vi.fn(), emitEphemeral: vi.fn() },
    buildNewSessionUpdate: vi.fn(() => ({ type: 'new-session' })),
    buildUpdateSessionUpdate: vi.fn(() => ({ type: 'update-session' })),
    buildDeleteSessionUpdate: vi.fn(() => ({ type: 'delete-session' })),
    buildSessionActivityEphemeral: vi.fn(),
}));
vi.mock('@/app/monitoring/metrics2', () => ({
    getMetricsLabelsFromSocket: () => ({}),
    sessionAliveEventsCounter: { inc: vi.fn() },
    websocketEventsCounter: { inc: vi.fn() },
}));
vi.mock('@/app/presence/sessionCache', () => ({ activityCache: {} }));
vi.mock('@/storage/files', () => ({ deleteSessionAttachments: vi.fn(async () => {}) }));
vi.mock('@/utils/log', () => ({ log: vi.fn() }));

import { sessionRoutes } from './sessionRoutes';
import { v3SessionRoutes } from './v3SessionRoutes';
import { sessionUpdateHandler } from '../socket/sessionUpdateHandler';

describe('server-side session history dependency registry & delete fence (PGlite)', () => {
    let pg: PGlite;
    let app: Fastify;
    let seq = 0;

    const createAccount = async (prefix: string) => {
        const id = `${prefix}-${++seq}`;
        await state.database.account.create({ data: { id, publicKey: id } });
        return id;
    };
    const createRawSession = async (accountId: string, id: string, metadata = 'opaque-meta', agentState: string | null = 'huge-agent-state') => {
        await state.database.session.create({
            data: { id, accountId, tag: id, metadata, agentState },
        });
    };
    const socket = (accountId: string, sessionId?: string) => {
        const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
        sessionUpdateHandler(
            accountId,
            { id: 'dep-socket', on: (name: string, handler: any) => handlers.set(name, handler) } as any,
            (sessionId ? { connectionType: 'session-scoped', sessionId } : { connectionType: 'user-scoped' }) as any,
        );
        return async (event: string, payload: object) => {
            let result: any;
            await handlers.get(event)!(payload, (response: unknown) => { result = response; });
            return result;
        };
    };

    beforeAll(async () => {
        pg = new PGlite();
        const directory = resolve('prisma/migrations');
        for (const name of readdirSync(directory).filter(name => /^\d/.test(name)).sort()) {
            await pg.exec(readFileSync(resolve(directory, name, 'migration.sql'), 'utf8'));
        }
        state.database = new PrismaClient({ adapter: new Prisma6PGlite(pg) } as never);
        app = fastify().withTypeProvider<ZodTypeProvider>() as Fastify;
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any, reply: any) => {
            if (!request.headers['x-account']) return reply.code(401).send({ error: 'unauthorized' });
            request.userId = request.headers['x-account'];
        });
        sessionRoutes(app);
        v3SessionRoutes(app);
        await app.ready();
    }, 120_000);

    afterAll(async () => {
        await app?.close();
        await state.database?.$disconnect();
        await pg?.close();
    });

    it('blocks direct DELETE until surviving sessions are indexed, then enforces registered dependencies and cascades on dependent delete', async () => {
        const accountId = await createAccount('acct-fence');
        const source = `src-${seq}`;
        const child = `child-${seq}`;
        await createRawSession(accountId, source, 'meta-src', 'secret-agent-state-should-not-leak');
        await createRawSession(accountId, child, 'meta-child', 'secret-agent-state-2');

        const archivedAt = new Date('2020-01-02T03:04:05.000Z');
        await state.database.session.updateMany({ where: { accountId }, data: { updatedAt: archivedAt } });
        const counterBefore = await state.database.sessionChangeCounter.findUniqueOrThrow({ where: { accountId } });

        // Old client or direct DELETE fails closed while surviving sessions are unindexed.
        const blockedStale = await app.inject({
            method: 'DELETE', url: `/v1/sessions/${source}`, headers: { 'x-account': accountId },
        });
        expect(blockedStale.statusCode).toBe(409);
        expect(blockedStale.json()).toEqual({ error: 'dependency-index-stale' });

        // Pending endpoint returns metadata-only rows without agentState or lastMessage.
        const pending = await app.inject({
            method: 'GET', url: '/v3/sessions/dependency-index/pending', headers: { 'x-account': accountId },
        });
        expect(pending.statusCode).toBe(200);
        expect(pending.body).not.toContain('secret-agent-state');
        expect(pending.json()).toMatchObject({
            hasMore: false,
            nextCursor: null,
            sessions: [
                { id: child, metadata: 'meta-child', metadataVersion: 0 },
                { id: source, metadata: 'meta-src', metadataVersion: 0 },
            ],
        });

        // Index with CAS: stale metadataVersion is reported and not indexed.
        const staleIndex = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: { entries: [{ sessionId: child, metadataVersion: 99, dependencies: [] }] },
        });
        expect(staleIndex.statusCode).toBe(200);
        expect(staleIndex.json()).toEqual({ indexedSessionIds: [], staleSessionIds: [child] });

        // Index both sessions (child live_continuation -> source, plus an already-deleted historical source).
        const indexed = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: {
                entries: [
                    { sessionId: source, metadataVersion: 0, dependencies: [] },
                    {
                        sessionId: child,
                        metadataVersion: 0,
                        dependencies: [
                            { sourceSessionId: source, kind: 'live_continuation' },
                            { sourceSessionId: 'already-deleted-historic', kind: 'portable_attachments' },
                        ],
                    },
                ],
            },
        });
        expect(indexed.statusCode).toBe(200);
        expect(indexed.json()).toEqual({ indexedSessionIds: [source, child], staleSessionIds: [] });

        // Indexing never mutates updatedAt or SessionChangeCounter.
        const rowsAfterIndex = await state.database.session.findMany({ where: { accountId }, orderBy: { id: 'asc' } });
        expect(rowsAfterIndex.map(r => r.updatedAt)).toEqual([archivedAt, archivedAt]);
        const counterAfter = await state.database.sessionChangeCounter.findUniqueOrThrow({ where: { accountId } });
        expect(counterAfter.revision).toBe(counterBefore.revision);

        // Preflight reports no pending index and exact surviving dependent.
        const preflight = await app.inject({
            method: 'POST', url: '/v3/sessions/deletion-preflight', headers: { 'x-account': accountId },
            payload: { deletingSessionIds: [source] },
        });
        expect(preflight.statusCode).toBe(200);
        expect(preflight.json()).toEqual({
            hasPendingIndex: false,
            dependents: [{
                dependentSessionId: child,
                sourceSessionId: source,
                kind: 'live_continuation',
                dependentMetadataVersion: 0,
                dependentActive: true,
            }],
        });

        // Direct DELETE of source is rejected by the server fence.
        const blockedDep = await app.inject({
            method: 'DELETE', url: `/v1/sessions/${source}`, headers: { 'x-account': accountId },
        });
        expect(blockedDep.statusCode).toBe(409);
        expect(blockedDep.json()).toEqual({ error: 'session-has-dependents', dependentSessionIds: [child] });

        // Deleting dependent cascades its outgoing edge and unblocks deleting source.
        const deletedChild = await app.inject({
            method: 'DELETE', url: `/v1/sessions/${child}`, headers: { 'x-account': accountId },
        });
        expect(deletedChild.statusCode).toBe(200);
        const deletedSource = await app.inject({
            method: 'DELETE', url: `/v1/sessions/${source}`, headers: { 'x-account': accountId },
        });
        expect(deletedSource.statusCode).toBe(200);
    });

    it('resolves only portable_attachments with CAS and keeps live_continuation/conversation_segment protected', async () => {
        const accountId = await createAccount('acct-resolve');
        const source = `src-${seq}`;
        const portableChild = `pchild-${seq}`;
        const liveChild = `lchild-${seq}`;
        for (const id of [source, portableChild, liveChild]) await createRawSession(accountId, id);

        await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: {
                entries: [
                    { sessionId: source, metadataVersion: 0, dependencies: [] },
                    { sessionId: portableChild, metadataVersion: 0, dependencies: [{ sourceSessionId: source, kind: 'portable_attachments' }] },
                    { sessionId: liveChild, metadataVersion: 0, dependencies: [{ sourceSessionId: source, kind: 'live_continuation' }] },
                ],
            },
        });

        // Wrong metadataVersion fails closed.
        const staleResolve = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index/resolve', headers: { 'x-account': accountId },
            payload: { dependentSessionId: portableChild, expectedMetadataVersion: 1, sourceSessionIds: [source] },
        });
        expect(staleResolve.statusCode).toBe(409);

        // Resolving portable_attachments removes only that edge.
        const okResolve = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index/resolve', headers: { 'x-account': accountId },
            payload: { dependentSessionId: portableChild, expectedMetadataVersion: 0, sourceSessionIds: [source] },
        });
        expect(okResolve.statusCode).toBe(200);
        expect(okResolve.json()).toEqual({ resolvedCount: 1 });

        // Re-submitting the same metadataVersion is idempotent and does not resurrect resolved edges.
        await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: { entries: [{ sessionId: portableChild, metadataVersion: 0, dependencies: [{ sourceSessionId: source, kind: 'portable_attachments' }] }] },
        });

        // Resolve refuses to drop live_continuation.
        const liveResolve = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index/resolve', headers: { 'x-account': accountId },
            payload: { dependentSessionId: liveChild, expectedMetadataVersion: 0, sourceSessionIds: [source] },
        });
        expect(liveResolve.statusCode).toBe(200);
        expect(liveResolve.json()).toEqual({ resolvedCount: 0 });

        // Source is still blocked solely by liveChild.
        const blocked = await app.inject({
            method: 'DELETE', url: `/v1/sessions/${source}`, headers: { 'x-account': accountId },
        });
        expect(blocked.statusCode).toBe(409);
        expect(blocked.json()).toEqual({ error: 'session-has-dependents', dependentSessionIds: [liveChild] });

        // Removing liveChild unblocks deleting source even while portableChild survives.
        expect((await app.inject({ method: 'DELETE', url: `/v1/sessions/${liveChild}`, headers: { 'x-account': accountId } })).statusCode).toBe(200);
        expect((await app.inject({ method: 'DELETE', url: `/v1/sessions/${source}`, headers: { 'x-account': accountId } })).statusCode).toBe(200);
    });

    it('enforces grouped delete-plan-release atomically while preserving external dependents', async () => {
        const accountId = await createAccount('acct-group');
        const root = `root-${seq}`;
        const oldSeg = `old-${seq}`;
        const curSeg = `cur-${seq}`;
        const external = `ext-${seq}`;
        for (const id of [root, oldSeg, curSeg, external]) await createRawSession(accountId, id);

        await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: {
                entries: [
                    { sessionId: root, metadataVersion: 0, dependencies: [{ sourceSessionId: curSeg, kind: 'conversation_segment' }] },
                    { sessionId: oldSeg, metadataVersion: 0, dependencies: [{ sourceSessionId: root, kind: 'conversation_segment' }] },
                    {
                        sessionId: curSeg,
                        metadataVersion: 0,
                        dependencies: [
                            { sourceSessionId: root, kind: 'conversation_segment' },
                            { sourceSessionId: oldSeg, kind: 'conversation_segment' },
                        ],
                    },
                    { sessionId: external, metadataVersion: 0, dependencies: [{ sourceSessionId: oldSeg, kind: 'portable_attachments' }] },
                ],
            },
        });

        // External dependent blocks releasing intra-group dependencies.
        const blockedRelease = await app.inject({
            method: 'POST', url: `/v3/sessions/${root}/delete-plan-release`, headers: { 'x-account': accountId },
            payload: { expectedRootMetadataVersion: 0, sessionIds: [oldSeg, curSeg, root] },
        });
        expect(blockedRelease.statusCode).toBe(409);
        expect(blockedRelease.json()).toEqual({ error: 'session-has-dependents', dependentSessionIds: [external] });

        // Resolve external portable_attachments first, then release intra-group edges.
        await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index/resolve', headers: { 'x-account': accountId },
            payload: { dependentSessionId: external, expectedMetadataVersion: 0, sourceSessionIds: [oldSeg] },
        });
        const released = await app.inject({
            method: 'POST', url: `/v3/sessions/${root}/delete-plan-release`, headers: { 'x-account': accountId },
            payload: { expectedRootMetadataVersion: 0, sessionIds: [oldSeg, curSeg, root] },
        });
        expect(released.statusCode).toBe(200);
        expect(released.json().releasedCount).toBe(4);

        // Exact grouped deletion order [oldSeg, curSeg, root] now succeeds.
        for (const id of [oldSeg, curSeg, root]) {
            const del = await app.inject({ method: 'DELETE', url: `/v1/sessions/${id}`, headers: { 'x-account': accountId } });
            expect(del.statusCode).toBe(200);
        }
    });

    it('keeps index fresh on updated socket/POST writes, catches old-client mutations, and isolates accounts', async () => {
        const accountA = await createAccount('acct-a');
        const accountB = await createAccount('acct-b');

        // POST /v1/sessions with historyDependencies: [] creates an already-indexed session.
        const createdA1 = await app.inject({
            method: 'POST', url: '/v1/sessions', headers: { 'x-account': accountA },
            payload: { tag: `tag-a1-${seq}`, metadata: 'meta-a1', historyDependencies: [] },
        });
        expect(createdA1.statusCode).toBe(200);
        const s1 = createdA1.json().session.id;

        const createdA2 = await app.inject({
            method: 'POST', url: '/v1/sessions', headers: { 'x-account': accountA },
            payload: { tag: `tag-a2-${seq}`, metadata: 'meta-a2', historyDependencies: [] },
        });
        const s2 = createdA2.json().session.id;

        // Pending list is immediately empty for accountA.
        const pending0 = await app.inject({
            method: 'GET', url: '/v3/sessions/dependency-index/pending', headers: { 'x-account': accountA },
        });
        expect(pending0.json()).toEqual({ sessions: [], nextCursor: null, hasMore: false });

        // Account B cannot link to Account A's session.
        const createdB = await app.inject({
            method: 'POST', url: '/v1/sessions', headers: { 'x-account': accountB },
            payload: { tag: `tag-b-${seq}`, metadata: 'meta-b', historyDependencies: [{ sourceSessionId: s1, kind: 'live_continuation' }] },
        });
        expect(createdB.statusCode).toBe(200);
        const preflightA = await app.inject({
            method: 'POST', url: '/v3/sessions/deletion-preflight', headers: { 'x-account': accountA },
            payload: { deletingSessionIds: [s1] },
        });
        expect(preflightA.json()).toEqual({ hasPendingIndex: false, dependents: [] });

        // Socket update-metadata with historyDependencies + requiredDependencySourceIds updates atomically.
        const emitA = socket(accountA);
        const linkRes = await emitA('update-metadata', {
            sid: s2,
            expectedVersion: 0,
            metadata: 'meta-a2-v1',
            fenceProtocolVersion: 1,
            historyDependencies: [{ sourceSessionId: s1, kind: 'live_continuation' }],
            requiredDependencySourceIds: [s1],
        });
        expect(linkRes).toMatchObject({ result: 'success', version: 1 });

        // Still zero pending sessions!
        expect((await app.inject({
            method: 'GET', url: '/v3/sessions/dependency-index/pending', headers: { 'x-account': accountA },
        })).json().sessions).toEqual([]);

        // Deleting s1 is immediately blocked by s2.
        const blocked = await app.inject({ method: 'DELETE', url: `/v1/sessions/${s1}`, headers: { 'x-account': accountA } });
        expect(blocked.statusCode).toBe(409);
        expect(blocked.json()).toEqual({ error: 'session-has-dependents', dependentSessionIds: [s2] });

        // Required source check rejects missing source atomically.
        const missingReq = await emitA('update-metadata', {
            sid: s2,
            expectedVersion: 1,
            metadata: 'meta-a2-v2',
            fenceProtocolVersion: 1,
            historyDependencies: [{ sourceSessionId: 'gone-session', kind: 'live_continuation' }],
            requiredDependencySourceIds: ['gone-session'],
        });
        expect(missingReq).toEqual({ result: 'error', message: 'dependency-source-not-found' });

        // An old client calling update-metadata WITHOUT historyDependencies marks s2 stale.
        const oldEdit = await emitA('update-metadata', {
            sid: s2,
            expectedVersion: 1,
            metadata: 'meta-a2-old-client',
        });
        expect(oldEdit).toMatchObject({ result: 'success', version: 2 });

        // Deleting s1 now returns dependency-index-stale until s2 is re-indexed,
        // whereas deleting s2 itself succeeds (a deleting session's own staleness never self-blocks!).
        const staleOnS1 = await app.inject({ method: 'DELETE', url: `/v1/sessions/${s1}`, headers: { 'x-account': accountA } });
        expect(staleOnS1.statusCode).toBe(409);
        expect(staleOnS1.json()).toEqual({ error: 'dependency-index-stale' });

        const selfDeleteS2 = await app.inject({ method: 'DELETE', url: `/v1/sessions/${s2}`, headers: { 'x-account': accountA } });
        expect(selfDeleteS2.statusCode).toBe(200);
        const nowDeleteS1 = await app.inject({ method: 'DELETE', url: `/v1/sessions/${s1}`, headers: { 'x-account': accountA } });
        expect(nowDeleteS1.statusCode).toBe(200);
    });

    it('enforces byte-budget pagination on /v3/sessions/dependency-index/pending without stalling on oversized rows', async () => {
        const accountId = await createAccount('acct-bytes');
        const bigA = `a-big-${seq}`;
        const bigB = `b-big-${seq}`;
        const smallC = `c-small-${seq}`;
        await createRawSession(accountId, bigA, 'x'.repeat(80_000));
        await createRawSession(accountId, bigB, 'y'.repeat(50_000));
        await createRawSession(accountId, smallC, 'z'.repeat(1_000));

        const seen: string[] = [];
        let cursor: string | undefined;
        let pages = 0;
        for (;;) {
            const res = await app.inject({
                method: 'GET',
                url: '/v3/sessions/dependency-index/pending',
                headers: { 'x-account': accountId },
                query: { maxBytes: '65536', ...(cursor ? { cursor } : {}) },
            });
            expect(res.statusCode).toBe(200);
            const body = res.json();
            pages++;
            expect(body.sessions.length).toBeGreaterThanOrEqual(1);
            for (const row of body.sessions) seen.push(row.id);
            if (!body.hasMore) break;
            cursor = body.nextCursor;
        }
        // bigA (80KB) alone on page 1 despite exceeding 64KB; bigB (50KB) + smallC (1KB) fit on page 2.
        expect(pages).toBe(2);
        expect(seen).toEqual([bigA, bigB, smallC]);
    });

    it('requires indexing all targets in a multi-session preflight so unindexed grouped deletion succeeds without 409', async () => {
        const accountId = await createAccount('acct-unindexed-group');
        const root = `root-${seq}`;
        const oldSeg = `old-${seq}`;
        const curSeg = `cur-${seq}`;
        for (const id of [root, oldSeg, curSeg]) await createRawSession(accountId, id);

        // Multi-session preflight MUST report hasPendingIndex: true even when only the
        // deleting targets themselves are unindexed (single-session preflight excludes itself).
        const multiPreflight = await app.inject({
            method: 'POST', url: '/v3/sessions/deletion-preflight', headers: { 'x-account': accountId },
            payload: { deletingSessionIds: [oldSeg, curSeg, root] },
        });
        expect(multiPreflight.statusCode).toBe(200);
        expect(multiPreflight.json()).toEqual({ hasPendingIndex: true, dependents: [] });

        // Indexing all three targets in one batched call clears pending and unlocks release + sequential DELETE.
        const batchIndex = await app.inject({
            method: 'POST', url: '/v3/sessions/dependency-index', headers: { 'x-account': accountId },
            payload: {
                entries: [
                    { sessionId: root, metadataVersion: 0, dependencies: [{ sourceSessionId: curSeg, kind: 'conversation_segment' }] },
                    { sessionId: oldSeg, metadataVersion: 0, dependencies: [{ sourceSessionId: root, kind: 'conversation_segment' }] },
                    {
                        sessionId: curSeg,
                        metadataVersion: 0,
                        dependencies: [
                            { sourceSessionId: root, kind: 'conversation_segment' },
                            { sourceSessionId: oldSeg, kind: 'conversation_segment' },
                        ],
                    },
                ],
            },
        });
        expect(batchIndex.statusCode).toBe(200);
        expect(batchIndex.json()).toEqual({ indexedSessionIds: [root, oldSeg, curSeg], staleSessionIds: [] });

        const postPreflight = await app.inject({
            method: 'POST', url: '/v3/sessions/deletion-preflight', headers: { 'x-account': accountId },
            payload: { deletingSessionIds: [oldSeg, curSeg, root] },
        });
        expect(postPreflight.json()).toEqual({ hasPendingIndex: false, dependents: [] });

        const released = await app.inject({
            method: 'POST', url: `/v3/sessions/${root}/delete-plan-release`, headers: { 'x-account': accountId },
            payload: { expectedRootMetadataVersion: 0, sessionIds: [oldSeg, curSeg, root] },
        });
        expect(released.statusCode).toBe(200);

        for (const id of [oldSeg, curSeg, root]) {
            const del = await app.inject({ method: 'DELETE', url: `/v1/sessions/${id}`, headers: { 'x-account': accountId } });
            expect(del.statusCode).toBe(200);
        }
    });
});
