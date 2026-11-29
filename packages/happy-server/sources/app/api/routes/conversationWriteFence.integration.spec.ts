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
vi.mock('@/app/events/eventRouter', () => ({ eventRouter: { emitUpdate: vi.fn() }, buildNewMessageUpdate: vi.fn(), buildUpdateSessionUpdate: vi.fn() }));
vi.mock('@/app/monitoring/metrics2', () => ({ getMetricsLabelsFromSocket: () => ({}), sessionAliveEventsCounter: { inc: vi.fn() }, websocketEventsCounter: { inc: vi.fn() } }));
vi.mock('@/app/presence/sessionCache', () => ({ activityCache: {} }));
vi.mock('@/utils/log', () => ({ log: vi.fn() }));
import { v3SessionRoutes } from './v3SessionRoutes';
import { sessionUpdateHandler } from '../socket/sessionUpdateHandler';
import { eventRouter } from '@/app/events/eventRouter';
import { createScheduledTaskStore } from '@/app/scheduledTasks/store';
import { randomUUID } from 'node:crypto';

// Only outbound event transport is mocked. Ownership, migrations, transactions,
// message storage, version CAS, route validation and socket handlers are real.
describe('conversation write fences against migrated PostgreSQL (PGlite)', () => {
    let pg: PGlite;
    let app: Fastify;
    let fixture = 0;
    const setup = async () => {
        const accountId = `fence-owner-${++fixture}`;
        const root = `root-${fixture}`;
        const source = `source-${fixture}`;
        const candidate = `candidate-${fixture}`;
        await state.database.account.create({ data: { id: accountId, publicKey: accountId } });
        for (const id of [root, source, candidate]) await state.database.session.create({ data: { id, accountId, tag: id, metadata: 'opaque-metadata' } });
        return { accountId, root, source, candidate };
    };
    const post = (accountId: string, sessionId: string, messages: object[], headers: Record<string, string | string[]> = {}) => app.inject({ method: 'POST', url: `/v3/sessions/${sessionId}/messages`, headers: { ...headers, 'x-account': accountId }, payload: { messages } });
    // Existing ApiSessionClient.authHeaders/postOutboxBatch shape, including the
    // version used by the retained native worker that exposed HTTP428.
    const nativeHeaders = { 'Content-Type': 'application/json', 'X-Happy-Client': 'cli-coding-session/1.3.19' };
    const enroll = (accountId: string, root: string, members: string[], expectedMetadataVersion = 0, memberVersion = 0) => app.inject({
        method: 'POST', url: `/v3/sessions/${root}/conversation-write-fence`, headers: { 'x-account': accountId },
        payload: { expectedMetadataVersion, members: members.map(sessionId => ({ sessionId, metadataVersion: memberVersion })) },
    });
    const socket = (accountId: string, sessionId?: string) => {
        const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
        sessionUpdateHandler(accountId, { id: 'fence-socket', on: (name: string, handler: any) => handlers.set(name, handler) } as any,
            (sessionId ? { connectionType: 'session-scoped', sessionId } : { connectionType: 'user-scoped' }) as any);
        return async (event: string, payload: object) => {
            let result: any;
            await handlers.get(event)!(payload, (response: unknown) => { result = response; });
            return result;
        };
    };

    beforeAll(async () => {
        pg = new PGlite();
        const directory = resolve('prisma/migrations');
        for (const name of readdirSync(directory).filter(name => /^\d/.test(name)).sort()) await pg.exec(readFileSync(resolve(directory, name, 'migration.sql'), 'utf8'));
        state.database = new PrismaClient({ adapter: new Prisma6PGlite(pg) } as never);
        app = fastify().withTypeProvider<ZodTypeProvider>() as Fastify;
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any, reply: any) => {
            if (!request.headers['x-account']) return reply.code(401).send({ error: 'unauthorized' });
            request.userId = request.headers['x-account'];
        });
        v3SessionRoutes(app);
        await app.ready();
    }, 120_000);
    afterAll(async () => { await app?.close(); await state.database?.$disconnect(); await pg?.close(); });

    it('enrolls the full chain atomically without changing metadata epochs and refuses stale or foreign members', async () => {
        const { accountId, root, source, candidate } = await setup();
        const stale = await enroll(accountId, root, [root, source], 0, 1);
        expect(stale.statusCode).toBe(409);
        // A failed enrollment must not leave even its root protected.
        expect((await post(accountId, root, [{ localId: 'after-failure', content: 'bytes' }])).statusCode).toBe(200);
        const registered = await enroll(accountId, root, [root, source, candidate]);
        expect(registered.statusCode).toBe(200);
        expect(registered.json()).toEqual({ rootSessionId: root, rootMetadataVersion: 0 });
        expect((await state.database.session.findUniqueOrThrow({ where: { id: root } })).metadataVersion).toBe(0);
        const other = await setup();
        expect((await enroll(accountId, root, [root, other.source])).statusCode).toBe(404);
        expect((await enroll(accountId, candidate, [candidate, source])).statusCode).toBe(409);
    });

    it('does not reorder an already enrolled historical chain when enrollment is repeated for a normal send', async () => {
        const { accountId, root, source, candidate } = await setup();
        expect((await enroll(accountId, root, [root, source, candidate])).statusCode).toBe(200);
        const before = new Date('2000-01-01T00:00:00.000Z');
        await state.database.session.updateMany({ where: { accountId }, data: { updatedAt: before } });
        expect((await enroll(accountId, root, [root, source, candidate])).statusCode).toBe(200);
        const rows = await state.database.session.findMany({ where: { accountId } });
        expect(rows.map(row => row.updatedAt)).toEqual([before, before, before]);
    });

    it('accepts the existing owned coding-session HTTP output shape after enrollment without weakening ordinary input fences', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        await socket(accountId)('update-metadata', { sid: root, metadata: 'switch-complete', expectedVersion: 0, fenceProtocolVersion: 1 });
        const batch = ['ready', 'turn-start', 'reply', 'turn-end'].map(event => ({ localId: `session-envelope:${event}`, content: `sealed-native-${event}` }));
        vi.mocked(eventRouter.emitUpdate).mockClear();
        const accepted = await post(accountId, source, batch, nativeHeaders);
        expect(accepted.statusCode).toBe(200);
        expect(accepted.json().messages.map((message: any) => [message.localId, message.seq])).toEqual(batch.map((message, index) => [message.localId, index + 1]));
        expect(eventRouter.emitUpdate).toHaveBeenCalledTimes(1);
        const before = await state.database.session.findUniqueOrThrow({ where: { id: source } });
        const stored = await state.database.sessionMessage.findMany({ where: { sessionId: source }, orderBy: { seq: 'asc' } });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect((await post(accountId, source, batch, nativeHeaders)).json()).toEqual(accepted.json());
        expect((await post(accountId, source, [{ localId: 'ordinary-new', content: 'sealed-input' }])).statusCode).toBe(428);
        expect((await post(accountId, source, [{ localId: 'ordinary-stale', content: 'sealed-input', conversationGuard: { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 } }])).statusCode).toBe(409);
        expect((await post(accountId, source, [{ ...batch[0], content: 'different-native-ciphertext' }], nativeHeaders)).statusCode).toBe(409);
        expect(await state.database.sessionMessage.findMany({ where: { sessionId: source }, orderBy: { seq: 'asc' } })).toEqual(stored);
        expect(await state.database.session.findUniqueOrThrow({ where: { id: source } })).toEqual(before);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it('validates explicit producer guards and returns only existing ACKs when any new producer row is stale', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const guard = { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 };
        const committed = { localId: 'producer-existing', content: 'same-native-ciphertext', conversationGuard: guard };
        const accepted = await post(accountId, source, [committed], nativeHeaders);
        expect(accepted.statusCode).toBe(200);
        await socket(accountId)('update-metadata', { sid: root, metadata: 'new-epoch', expectedVersion: 0, fenceProtocolVersion: 1 });
        const before = await state.database.session.findUniqueOrThrow({ where: { id: source } });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        const mixed = await post(accountId, source, [committed, { localId: 'producer-unguarded-new', content: 'native' }, { localId: 'producer-stale-new', content: 'native', conversationGuard: guard }], nativeHeaders);
        expect(mixed.statusCode).toBe(409);
        expect(mixed.json().messages).toEqual(accepted.json().messages);
        for (const conversationGuard of [{ ...guard, rootSessionId: source, rootMetadataVersion: 1 }, { ...guard, rootMetadataVersion: 1, targetMetadataVersion: 1 }]) {
            expect((await post(accountId, source, [{ localId: 'invalid-explicit-guard', content: 'native', conversationGuard }], nativeHeaders)).statusCode).toBe(409);
        }
        expect((await post(accountId, source, [committed], nativeHeaders)).json()).toEqual(accepted.json());
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect(await state.database.session.findUniqueOrThrow({ where: { id: source } })).toEqual(before);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
        expect((await post(accountId, source, [{ localId: 'fresh-explicit-guard', content: 'native', conversationGuard: { ...guard, rootMetadataVersion: 1 } }], nativeHeaders)).statusCode).toBe(200);
    });

    it('keeps producer authentication and account ownership ahead of any HTTP role exemption', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const messages = [{ localId: 'native-output', content: 'sealed-native-output' }];
        expect((await app.inject({ method: 'POST', url: `/v3/sessions/${source}/messages`, headers: nativeHeaders, payload: { messages } })).statusCode).toBe(401);
        const foreign = await setup();
        expect((await post(foreign.accountId, source, messages, nativeHeaders)).statusCode).toBe(404);
        expect((await post(accountId, foreign.source, messages, nativeHeaders)).statusCode).toBe(404);
        expect(await state.database.sessionMessage.count({ where: { sessionId: { in: [source, foreign.source] } } })).toBe(0);
    });

    it.each(['cli/1.3.19', 'cli-daemon/1.3.19', 'web/1.3.19', 'cli-coding-session', 'cli-coding-session/', 'cli-coding-session/v1.3.19', 'cli-coding-session/01.3.19', 'cli-coding-session/1.3', 'cli-coding-session/1.3.19/extra', 'CLI-coding-session/1.3.19', 'cli-coding-session/1.3.19, web/1.3.19', ['cli-coding-session/1.3.19', 'cli-coding-session/1.3.19']].map(header => ({ header })))('does not exempt a malformed or different producer role header: $header', async ({ header }) => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        expect((await post(accountId, source, [{ localId: 'not-native', content: 'input' }], { 'x-happy-client': header })).statusCode).toBe(428);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(0);
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).seq).toBe(0);
    });

    it.each(['1.3.20-beta.1', '1.3.20+build.7'])('recognizes a valid semver producer release: %s', async (version) => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        expect((await post(accountId, source, [{ localId: 'native-semver', content: 'native-output' }], { 'x-happy-client': `cli-coding-session/${version}` })).statusCode).toBe(200);
    });

    it('requires exact producer ciphertext even on unregistered lanes and within the same batch', async () => {
        const { accountId, source } = await setup();
        const committed = { localId: 'native-standalone', content: 'first-ciphertext' };
        const accepted = await post(accountId, source, [committed], nativeHeaders);
        expect(accepted.statusCode).toBe(200);
        const before = await state.database.session.findUniqueOrThrow({ where: { id: source } });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect((await post(accountId, source, [{ ...committed, content: 'different-ciphertext' }], nativeHeaders)).statusCode).toBe(409);
        expect((await post(accountId, source, [{ localId: 'new-native-collision', content: 'a' }, { localId: 'new-native-collision', content: 'b' }], nativeHeaders)).statusCode).toBe(409);
        expect((await post(accountId, source, [committed], nativeHeaders)).json()).toEqual(accepted.json());
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect(await state.database.session.findUniqueOrThrow({ where: { id: source } })).toEqual(before);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it.each([false, true])('refuses enrollment before changing a scheduled conversation binding and rejects new schedule bindings to enrolled targets (independent=%s)', async (independent) => {
        const { accountId, root, source, candidate } = await setup();
        const machineId = randomUUID();
        await state.database.machine.create({ data: { id: machineId, accountId, metadata: 'encrypted' } });
        const store = createScheduledTaskStore(state.database);
        const taskId = randomUUID();
        await store.save(accountId, { id: taskId, machineId, enabled: false, encryptedConfig: 'opaque-config', newChatEachRun: independent, notificationPolicy: 'important', rule: { type: 'interval', anchor: Date.now() + 60_000, hours: 1, timezone: 'UTC' } }, -1);
        await store.runNow(accountId, taskId, randomUUID());
        const [run] = await store.claim(accountId, machineId);
        await store.report(accountId, taskId, run.id, { claimId: run.claimId!, status: 'claimed', sessionId: source });
        const registered = await enroll(accountId, root, [root, source]);
        expect(registered.statusCode).toBe(409);
        expect(registered.json()).toMatchObject({ error: 'conversation-write-fence-scheduled-task-bound' });
        expect((await post(accountId, source, [{ localId: 'still-legacy', content: 'bytes' }])).statusCode).toBe(200);
        expect((await post(accountId, root, [{ localId: 'root-still-legacy', content: 'bytes' }])).statusCode).toBe(200);
        await store.report(accountId, taskId, run.id, { claimId: run.claimId!, status: 'completed', sessionId: source, turnId: 'existing-turn' });
        expect((await enroll(accountId, root, [root, source])).statusCode).toBe(independent ? 200 : 409);
        expect((await enroll(accountId, candidate, [candidate])).statusCode).toBe(200);
        const nextTaskId = randomUUID();
        await store.save(accountId, { id: nextTaskId, machineId, enabled: false, encryptedConfig: 'opaque', newChatEachRun: true, notificationPolicy: 'important', rule: { type: 'interval', anchor: Date.now() + 60_000, hours: 1, timezone: 'UTC' } }, -1);
        await store.runNow(accountId, nextTaskId, randomUUID());
        const next = (await store.claim(accountId, machineId)).find(value => value.taskId === nextTaskId)!;
        await expect(store.report(accountId, nextTaskId, next.id, { claimId: next.claimId!, status: 'claimed', sessionId: candidate })).rejects.toMatchObject({ code: 'conversation-write-fence-required', status: 428 });
    });

    it('rejects a delayed source POST after root CAS, including guard omission, with zero new rows or events', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const frozen = { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 };
        const update = await socket(accountId)('update-metadata', { sid: root, metadata: 'switch-reserved', expectedVersion: 0, fenceProtocolVersion: 1 });
        expect(update.result).toBe('success');
        vi.mocked(eventRouter.emitUpdate).mockClear();
        const unchanged = await state.database.session.findUniqueOrThrow({ where: { id: source } });
        const delayed = await post(accountId, source, [{ localId: 'queued-before-reserve', content: 'ciphertext', conversationGuard: frozen }]);
        expect(delayed.statusCode).toBe(409);
        expect((await post(accountId, source, [{ localId: 'legacy', content: 'ciphertext' }])).statusCode).toBe(428);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(0);
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).seq).toBe(0);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).updatedAt).toEqual(unchanged.updatedAt);
        expect((await post(accountId, source, [{ localId: 'new-epoch', content: 'ciphertext', conversationGuard: { ...frozen, rootMetadataVersion: 1 } }])).statusCode).toBe(200);
    });

    it('recovers a lost ACK at a stale epoch only for identical bytes and reports existing receipts in a rejected mixed batch', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const committed = { localId: 'committed', content: 'same-ciphertext', conversationGuard: { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 } };
        const accepted = await post(accountId, source, [committed]);
        expect(accepted.statusCode).toBe(200);
        await socket(accountId)('update-metadata', { sid: root, metadata: 'new-root', expectedVersion: 0, fenceProtocolVersion: 1 });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect((await post(accountId, source, [committed])).json()).toEqual(accepted.json());
        expect((await post(accountId, source, [{ ...committed, content: 'different-ciphertext' }])).statusCode).toBe(409);
        const mixed = await post(accountId, source, [committed, { ...committed, localId: 'not-committed' }]);
        expect(mixed.statusCode).toBe(409);
        expect(mixed.json().messages).toEqual(accepted.json().messages);
        expect(mixed.json().notDispatched).not.toBe(true);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it('rejects delayed bytes after clearing a nonroot target even when the root epoch is unchanged', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const frozen = { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 };
        const committed = { localId: 'before-clear', content: 'same-bytes', conversationGuard: frozen };
        expect((await post(accountId, source, [committed])).statusCode).toBe(200);
        expect(await socket(accountId, source)('update-metadata', { sid: source, metadata: 'opaque-clear-boundary', expectedVersion: 0 })).toMatchObject({ result: 'success', version: 1 });
        expect((await state.database.session.findUniqueOrThrow({ where: { id: root } })).metadataVersion).toBe(0);
        expect((await post(accountId, source, [{ ...committed, localId: 'delayed-after-clear' }])).statusCode).toBe(409);
        // A prior committed receipt is still recoverable across the clear.
        expect((await post(accountId, source, [committed])).statusCode).toBe(200);
        expect((await post(accountId, source, [{ ...committed, localId: 'after-clear', conversationGuard: { ...frozen, targetMetadataVersion: 1 } }])).statusCode).toBe(200);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(2);
    });

    it('recovers an existing receipt after root deletion while keeping sticky members closed to new input or rebinding', async () => {
        const { accountId, root, source, candidate } = await setup();
        await enroll(accountId, root, [root, source]);
        const committed = { localId: 'root-deleted-receipt', content: 'same-bytes', conversationGuard: { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 } };
        const accepted = await post(accountId, source, [committed]);
        expect(accepted.statusCode).toBe(200);
        await state.database.session.delete({ where: { id: root } });
        const recovered = await post(accountId, source, [committed]);
        expect(recovered.statusCode).toBe(200);
        expect(recovered.json()).toEqual(accepted.json());
        expect((await post(accountId, source, [{ ...committed, localId: 'new-after-delete' }])).statusCode).toBe(409);
        expect((await post(accountId, source, [{ localId: 'legacy-after-delete', content: 'bytes' }])).statusCode).toBe(428);
        expect((await enroll(accountId, candidate, [candidate, source])).statusCode).toBe(409);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
    });

    it('preserves legacy SDK retries with renewed ciphertext only before enrollment and without guards', async () => {
        const { accountId, root, source } = await setup();
        const accepted = await post(accountId, source, [{ localId: 'legacy-sdk', content: 'first-nonce' }]);
        expect(accepted.statusCode).toBe(200);
        const before = await state.database.session.findUniqueOrThrow({ where: { id: source } });
        const beforeMessage = await state.database.sessionMessage.findFirstOrThrow({ where: { sessionId: source, localId: 'legacy-sdk' } });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        const retry = await post(accountId, source, [{ localId: 'legacy-sdk', content: 'renewed-nonce' }]);
        expect(retry.statusCode).toBe(200);
        expect(retry.json()).toEqual(accepted.json());
        expect(await state.database.sessionMessage.findUniqueOrThrow({ where: { id: beforeMessage.id } })).toEqual(beforeMessage);
        expect(await state.database.session.findUniqueOrThrow({ where: { id: source } })).toMatchObject({ seq: before.seq, updatedAt: before.updatedAt });
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
        const guard = { rootSessionId: source, rootMetadataVersion: 0, targetMetadataVersion: 0 };
        expect((await post(accountId, source, [{ localId: 'legacy-sdk', content: 'renewed-nonce', conversationGuard: guard }])).statusCode).toBe(409);
        // One guarded message makes the complete request strict, including its legacy-looking subset.
        expect((await post(accountId, source, [{ localId: 'legacy-sdk', content: 'renewed-nonce' }, { localId: 'guarded-new', content: 'bytes', conversationGuard: guard }])).statusCode).toBe(409);
        await enroll(accountId, root, [root, source]);
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect((await post(accountId, source, [{ localId: 'legacy-sdk', content: 'renewed-nonce' }])).statusCode).toBe(409);
        expect((await post(accountId, source, [{ localId: 'legacy-sdk', content: 'first-nonce' }])).json()).toEqual(accepted.json());
        expect((await post(accountId, source, [{ localId: 'new-legacy', content: 'bytes' }])).statusCode).toBe(428);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).seq).toBe(before.seq);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it('keeps an entirely committed retry batch strict when only an existing message carries a guard', async () => {
        const { accountId, source } = await setup();
        const accepted = await post(accountId, source, [{ localId: 'legacy-existing', content: 'first' }, { localId: 'guarded-existing', content: 'same' }]);
        expect(accepted.statusCode).toBe(200);
        const before = await state.database.sessionMessage.findMany({ where: { sessionId: source }, orderBy: { seq: 'asc' } });
        vi.mocked(eventRouter.emitUpdate).mockClear();
        const rejected = await post(accountId, source, [{ localId: 'legacy-existing', content: 'renewed-nonce' }, { localId: 'guarded-existing', content: 'same', conversationGuard: { rootSessionId: source, rootMetadataVersion: 0, targetMetadataVersion: 0 } }]);
        expect(rejected.statusCode).toBe(409);
        expect(await state.database.sessionMessage.findMany({ where: { sessionId: source }, orderBy: { seq: 'asc' } })).toEqual(before);
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).seq).toBe(2);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it('preserves first-occurrence legacy batches but rejects different ciphertext within an enrolled batch', async () => {
        const { accountId, root, source } = await setup();
        const legacy = await post(accountId, source, [{ localId: 'legacy-batch', content: 'first' }, { localId: 'legacy-batch', content: 'second' }]);
        expect(legacy.statusCode).toBe(200);
        expect(legacy.json().messages).toHaveLength(1);
        expect((await state.database.sessionMessage.findFirstOrThrow({ where: { sessionId: source, localId: 'legacy-batch' } })).content).toEqual({ t: 'encrypted', c: 'first' });
        // A guard on a later duplicate still makes the request strict.
        expect((await post(accountId, source, [{ localId: 'guarded-collision', content: 'a' }, { localId: 'guarded-collision', content: 'b', conversationGuard: { rootSessionId: source, rootMetadataVersion: 0, targetMetadataVersion: 0 } }])).statusCode).toBe(409);
        await enroll(accountId, root, [root, source]);
        const response = await post(accountId, source, [{ localId: 'collision', content: 'a' }, { localId: 'collision', content: 'b' }]);
        expect(response.statusCode).toBe(409);
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
    });

    it('preserves unguarded account socket legacy receipts while keeping guarded, enrolled and producer retries strict', async () => {
        const { accountId, root, source } = await setup();
        const account = socket(accountId);
        const accepted = await account('message', { sid: source, localId: 'legacy-socket', message: 'first' });
        expect(accepted.result).toBe('success');
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect(await account('message', { sid: source, localId: 'legacy-socket', message: 'second' })).toEqual(accepted);
        const guard = { rootSessionId: source, rootMetadataVersion: 0, targetMetadataVersion: 0 };
        expect(await account('message', { sid: source, localId: 'legacy-socket', message: 'second', conversationGuard: guard })).toMatchObject({ result: 'error', status: 409 });
        expect(await socket(accountId, source)('message', { sid: source, localId: 'legacy-socket', message: 'second' })).toMatchObject({ result: 'error', status: 409 });
        await enroll(accountId, root, [root, source]);
        vi.mocked(eventRouter.emitUpdate).mockClear();
        expect(await account('message', { sid: source, localId: 'legacy-socket', message: 'second' })).toMatchObject({ result: 'error', status: 409 });
        expect(await account('message', { sid: source, localId: 'legacy-socket', message: 'first' })).toEqual(accepted);
        expect(await account('message', { sid: source, localId: 'new-legacy', message: 'bytes' })).toMatchObject({ result: 'error', status: 428 });
        expect(await state.database.sessionMessage.count({ where: { sessionId: source } })).toBe(1);
        expect((await state.database.session.findUniqueOrThrow({ where: { id: source } })).seq).toBe(1);
        expect(eventRouter.emitUpdate).not.toHaveBeenCalled();
    });

    it('keeps enrollment sticky across opaque metadata updates and blocks legacy account metadata writers', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const write = socket(accountId);
        expect(await write('update-metadata', { sid: root, metadata: 'legacy-overwrite', expectedVersion: 0 })).toMatchObject({ result: 'error', message: 'conversation-fence-upgrade-required' });
        expect(await write('update-metadata', { sid: root, metadata: 'opaque-update-with-no-conversation-fields', expectedVersion: 0, fenceProtocolVersion: 1 })).toMatchObject({ result: 'success', version: 1 });
        expect((await post(accountId, source, [{ localId: 'legacy-after-update', content: 'bytes' }])).statusCode).toBe(428);
        expect(await write('update-metadata', { sid: root, metadata: 'stale-cas', expectedVersion: 0, fenceProtocolVersion: 1 })).toMatchObject({ result: 'version-mismatch', version: 1 });
    });

    it('compares the frozen source seq inside root reservation CAS and leaves the root unchanged on an intervening append', async () => {
        const { accountId, root, source } = await setup();
        await enroll(accountId, root, [root, source]);
        const queued = { localId: 'arrived-before-reserve', content: 'bytes', conversationGuard: { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 } };
        expect((await post(accountId, source, [queued])).statusCode).toBe(200);
        const write = socket(accountId);
        expect(await write('update-metadata', { sid: root, metadata: 'must-not-reserve', expectedVersion: 0, fenceProtocolVersion: 1, conversationSource: { sessionId: source, seq: 0 } })).toMatchObject({ result: 'error', message: 'conversation-source-changed' });
        expect((await state.database.session.findUniqueOrThrow({ where: { id: root } })).metadataVersion).toBe(0);
        expect(await write('update-metadata', { sid: root, metadata: 'may-reserve', expectedVersion: 0, fenceProtocolVersion: 1, conversationSource: { sessionId: source, seq: 1 } })).toMatchObject({ result: 'success', version: 1 });
    });

    it('fences account socket writes and restricts native producers to their own session without inspecting encrypted roles', async () => {
        const { accountId, root, source, candidate } = await setup();
        await enroll(accountId, root, [root, source, candidate]);
        await socket(accountId)('update-metadata', { sid: root, metadata: 'reserved', expectedVersion: 0, fenceProtocolVersion: 1 });
        const account = socket(accountId);
        expect(await account('message', { sid: source, localId: 'socket-stale', message: 'bytes', conversationGuard: { rootSessionId: root, rootMetadataVersion: 0, targetMetadataVersion: 0 } })).toMatchObject({ result: 'error', status: 409 });
        expect(await account('message', { sid: source, localId: 'socket-legacy', message: 'bytes' })).toMatchObject({ result: 'error', status: 428 });
        const native = socket(accountId, source);
        expect(await native('message', { sid: candidate, localId: 'wrong-sid', message: 'bytes' })).toMatchObject({ result: 'error', status: 403 });
        expect(await native('update-metadata', { sid: root, metadata: 'wrong-sid', expectedVersion: 1 })).toMatchObject({ result: 'error' });
        await native('message', { sid: source, localId: 'own-output', message: 'opaque-agent-output' });
        expect(await native('update-metadata', { sid: source, metadata: 'own-native-state', expectedVersion: 0 })).toMatchObject({ result: 'success' });
        expect((await state.database.sessionMessage.findMany({ where: { sessionId: { in: [source, candidate] } } })).map(row => row.localId)).toEqual(['own-output']);
    });
});
