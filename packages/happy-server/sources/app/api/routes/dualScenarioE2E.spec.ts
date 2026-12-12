import { createHmac, randomUUID } from 'node:crypto';
import fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScheduledTaskConfigSchema, scheduledTaskPrompt } from '@slopus/happy-wire';
import { createTestDatabase } from '@/app/aiServices/testDatabase';
import { createScheduledTaskStore } from '@/app/scheduledTasks/store';
import type { Fastify } from '@/app/api/types';

vi.mock('@/app/scheduledTasks/service', () => ({ scheduledTaskStore: {}, recoverScheduledTaskDeadlines() {} }));
import { scheduledTaskRoutes } from './scheduledTaskRoutes';

// Simulated client-side E2E encryption envelope (proves server only sees opaque ciphertext)
function fakeEncrypt(value: unknown): string {
    return `e2e:${Buffer.from(JSON.stringify(value), 'utf8').toString('base64')}`;
}
function fakeDecrypt(ciphertext: string): unknown {
    if (!ciphertext.startsWith('e2e:')) throw new Error('expected e2e ciphertext');
    return JSON.parse(Buffer.from(ciphertext.slice(4), 'base64').toString('utf8'));
}

/**
 * Isolated real-Postgres (PGlite) + real-Fastify HTTP loopback E2E verification
 * covering the two core user scenarios end to end:
 *  - Scenario 1: External HTTP webhook -> HMAC + filter + idempotency + FIFO queue ->
 *    local E2E decryption & {{body.url}} template rendering -> delivery audit log.
 *  - Scenario 2: Every-5-minutes recurring task bound to an existing conversation ->
 *    non-schedule edit preserves nextAt -> concurrent user chat advances session.seq
 *    without 409 delivery deadlock -> task summary updates.
 */
describe('Dual-Scenario Real Postgres + HTTP Loopback E2E', () => {
    let context: Awaited<ReturnType<typeof createTestDatabase>>;
    const app = fastify();
    let baseUrl: string;
    let owner: string;
    let machineId: string;
    let existingSessionId: string;
    let store: ReturnType<typeof createScheduledTaskStore>;
    let clock = Date.parse('2026-12-11T10:00:00Z');
    let authHeaders: Record<string, string>;

    beforeAll(async () => {
        context = await createTestDatabase();
        owner = randomUUID();
        machineId = randomUUID();
        existingSessionId = randomUUID();
        await context.database.account.create({ data: { id: owner, publicKey: owner } });
        await context.database.machine.create({ data: { id: machineId, accountId: owner, metadata: 'ciphertext' } });
        await context.database.session.create({
            data: {
                id: existingSessionId,
                accountId: owner,
                tag: 'cr-4674',
                metadata: 'ciphertext',
                seq: 5,
            },
        });
        await context.database.session.create({
            data: { id: 'session-card-1', accountId: owner, tag: 'card-1', metadata: 'ciphertext', seq: 0 },
        });
        await context.database.session.create({
            data: { id: 'session-card-2', accountId: owner, tag: 'card-2', metadata: 'ciphertext', seq: 0 },
        });
        store = createScheduledTaskStore(context.database, { now: () => clock });
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any, reply: any) => {
            if (request.headers.authorization !== 'Bearer user-jwt') {
                return reply.code(401).send({ error: 'unauthorized' });
            }
            request.userId = owner;
        });
        scheduledTaskRoutes(app as unknown as Fastify, store);
        baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
        authHeaders = {
            Authorization: 'Bearer user-jwt',
            'Content-Type': 'application/json',
        };
    }, 120000);

    afterAll(async () => {
        await app.close();
        await context.database.$disconnect();
        await context.pg.close();
    });

    it('Scenario 1: external HTTP webhook triggers local video-card extraction with HMAC, filters, FIFO queue & local template rendering', async () => {
        const t0 = Date.parse('2026-12-11T10:00:00Z');
        clock = t0;
        const taskId = randomUUID();

        // 1. User creates webhook task in Paws (config is E2E encrypted on client)
        const config = ScheduledTaskConfigSchema.parse({
            title: '大麦哥视频卡片提取',
            prompt: '请自动提取视频链接 {{body.url}} 的核心要点，并输出一张精美知识卡片。',
            directory: '/Users/jacky/video-card-studio',
            agent: 'claude',
            permissionMode: 'yolo',
        });
        const createRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                id: taskId,
                machineId,
                rule: { type: 'webhook', timezone: 'Asia/Shanghai' },
                encryptedConfig: fakeEncrypt(config),
                enabled: true,
                newChatEachRun: true,
                notificationPolicy: 'important',
                expectedVersion: -1,
            }),
        });
        expect(createRes.status).toBe(200);

        // 2. Enable generic webhook with HMAC-SHA256 + payload filter
        const secret = 'damai-video-card-secret';
        const webhookRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/webhook`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                enabled: true,
                rotate: true,
                signature: {
                    header: 'x-paws-signature',
                    prefix: 'sha256=',
                    encoding: 'hex',
                    secret,
                },
                filters: [
                    { path: 'body.action', op: 'equals', value: 'generate_card' },
                ],
            }),
        });
        expect(webhookRes.status).toBe(200);
        const webhookBody = await webhookRes.json() as { enabled: boolean; token: string; hookPath: string };
        expect(webhookBody.enabled).toBe(true);
        expect(webhookBody.token).toBeTruthy();
        // Token-free default path + Authorization: Bearer header
        expect(webhookBody.hookPath).toBe(`/v1/hooks/${taskId}`);
        const hookUrl = `${baseUrl}${webhookBody.hookPath}`;
        const hookAuth = { Authorization: `Bearer ${webhookBody.token}` };
        const sign = (raw: string) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

        // 3a. Invalid HMAC signature -> 401 rejected_signature
        const badSigRes = await fetch(hookUrl, {
            method: 'POST',
            headers: { ...hookAuth, 'Content-Type': 'application/json', 'x-paws-signature': 'sha256=deadbeef' },
            body: JSON.stringify({ action: 'generate_card', url: 'https://evil.example/video' }),
        });
        expect(badSigRes.status).toBe(401);

        // 3b. Valid HMAC but filter mismatch -> 202 filtered (no run)
        clock = t0 + 1000;
        const pingPayload = JSON.stringify({ action: 'ping' });
        const filteredRes = await fetch(hookUrl, {
            method: 'POST',
            headers: { ...hookAuth, 'Content-Type': 'application/json', 'x-paws-signature': sign(pingPayload) },
            body: pingPayload,
        });
        expect(filteredRes.status).toBe(202);
        const filteredJson = await filteredRes.json() as { outcome: string; runId: string | null };
        expect(filteredJson.outcome).toBe('filtered');
        expect(filteredJson.runId).toBeNull();

        // 3c. Valid webhook #1 (Bilibili video link) -> 202 accepted
        clock = t0 + 2000;
        const video1Payload = JSON.stringify({ action: 'generate_card', url: 'https://www.bilibili.com/video/BV1xx411c7mD' });
        const video1Res = await fetch(hookUrl, {
            method: 'POST',
            headers: {
                ...hookAuth,
                'Content-Type': 'application/json',
                'x-paws-signature': sign(video1Payload),
                'x-idempotency-key': 'video-req-1',
            },
            body: video1Payload,
        });
        expect(video1Res.status).toBe(202);
        const video1Json = await video1Res.json() as { outcome: string; runId: string };
        expect(video1Json.outcome).toBe('accepted');
        expect(video1Json.runId).toBeTruthy();

        // 3d. Duplicate idempotency key -> 202 duplicate returning same runId
        clock = t0 + 3000;
        const dupRes = await fetch(hookUrl, {
            method: 'POST',
            headers: {
                ...hookAuth,
                'Content-Type': 'application/json',
                'x-paws-signature': sign(video1Payload),
                'x-idempotency-key': 'video-req-1',
            },
            body: video1Payload,
        });
        expect(dupRes.status).toBe(202);
        const dupJson = await dupRes.json() as { outcome: string; runId: string };
        expect(dupJson.outcome).toBe('duplicate');
        expect(dupJson.runId).toBe(video1Json.runId);

        // 3e. Second webhook arrives while #1 is active -> 202 queued
        clock = t0 + 4000;
        const video2Payload = JSON.stringify({ action: 'generate_card', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
        const video2Res = await fetch(hookUrl, {
            method: 'POST',
            headers: {
                ...hookAuth,
                'Content-Type': 'application/json',
                'x-paws-signature': sign(video2Payload),
                'x-idempotency-key': 'video-req-2',
            },
            body: video2Payload,
        });
        expect(video2Res.status).toBe(202);
        const video2Json = await video2Res.json() as { outcome: string; runId: string };
        expect(video2Json.outcome).toBe('queued');
        expect(video2Json.runId).not.toBe(video1Json.runId);

        // 4. Local daemon claims run #1 (with genericWebhookProtocol: 1), decrypts config locally, renders {{body.url}} safely
        const claim1Res = await fetch(`${baseUrl}/v1/scheduled-tasks/machines/${machineId}/claim`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ taskWebhookProtocol: 1, genericWebhookProtocol: 1 }),
        });
        expect(claim1Res.status).toBe(200);
        const { runs: claimed1 } = await claim1Res.json() as { runs: any[] };
        const run1 = claimed1.find(r => r.taskId === taskId);
        expect(run1?.id).toBe(video1Json.runId);
        const decrypted1 = ScheduledTaskConfigSchema.parse(fakeDecrypt(run1.encryptedConfig));
        const renderedPrompt1 = scheduledTaskPrompt(decrypted1, undefined, run1.webhookPayload, 'frame1');
        expect(renderedPrompt1).toContain('<webhook-data-frame1>');
        expect(renderedPrompt1).toContain('https://www.bilibili.com/video/BV1xx411c7mD');
        expect(renderedPrompt1).not.toContain('{{body.url}}');

        // 5. Daemon runs & completes run #1 -> server auto-promotes queued run #2
        const running1Res = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run1.id}/report`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run1.claimId,
                status: 'running',
                sessionId: 'session-card-1',
                turnId: 'turn-card-1',
                sequence: 1,
            }),
        });
        expect(running1Res.status).toBe(200);
        const complete1Res = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run1.id}/report`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run1.claimId,
                status: 'completed',
                sessionId: 'session-card-1',
                turnId: 'turn-card-1',
                sequence: 2,
            }),
        });
        expect(complete1Res.status).toBe(200);

        // 6. Daemon claims promoted run #2 and verifies YouTube URL rendered locally
        const claim2Res = await fetch(`${baseUrl}/v1/scheduled-tasks/machines/${machineId}/claim`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ taskWebhookProtocol: 1, genericWebhookProtocol: 1 }),
        });
        expect(claim2Res.status).toBe(200);
        const { runs: claimed2 } = await claim2Res.json() as { runs: any[] };
        const run2 = claimed2.find(r => r.taskId === taskId);
        expect(run2?.id).toBe(video2Json.runId);
        const renderedPrompt2 = scheduledTaskPrompt(decrypted1, undefined, run2.webhookPayload, 'frame2');
        expect(renderedPrompt2).toContain('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

        const complete2Res = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run2.id}/report`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run2.claimId,
                status: 'completed',
                sessionId: 'session-card-2',
                turnId: 'turn-card-2',
                sequence: 1,
            }),
        });
        expect(complete2Res.status).toBe(200);

        // 7. Verify delivery log audit trail + hydrated task summary
        const deliveriesRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/webhook/deliveries`, { headers: authHeaders });
        expect(deliveriesRes.status).toBe(200);
        const { deliveries } = await deliveriesRes.json() as { deliveries: Array<{ outcome: string }> };
        expect(deliveries.map(d => d.outcome)).toEqual(['queued', 'duplicate', 'accepted', 'filtered', 'rejected_signature']);

        const listRes = await fetch(`${baseUrl}/v1/scheduled-tasks?protocol=2`, { headers: authHeaders });
        const { tasks } = await listRes.json() as { tasks: any[] };
        const saved = tasks.find(item => item.id === taskId);
        expect(saved.runCount).toBe(2);
        expect(saved.lastRunStatus).toBe('completed');
        expect(saved.lastRunSessionId).toBe('session-card-2');
        expect(saved.queuedRunCount).toBe(0);
        expect(saved.webhookEnabled).toBe(true);
    });

    it('Scenario 2: every-5-minutes task bound to existing session preserves nextAt on edits and delivers safely alongside user chat', async () => {
        const t0 = Date.parse('2026-12-11T11:00:00Z');
        clock = t0;
        const taskId = randomUUID();

        // 1. Create 5-minute interval task bound to existing conversation existingSessionId
        const rule = { type: 'interval' as const, minutes: 5, anchor: t0 + 300_000, timezone: 'Asia/Shanghai' };
        const config = ScheduledTaskConfigSchema.parse({
            title: '监控 kop-next #4674 ACI',
            prompt: '检查 PR #4674 ACI 状态并汇报异常',
            directory: '/Users/jacky/kop-next',
            agent: 'claude',
            permissionMode: 'yolo',
        });
        const createRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                id: taskId,
                machineId,
                rule,
                encryptedConfig: fakeEncrypt(config),
                enabled: true,
                newChatEachRun: false,
                conversationSessionId: existingSessionId,
                notificationPolicy: 'important',
                expectedVersion: -1,
            }),
        });
        expect(createRes.status).toBe(200);
        const { task: created } = await createRes.json() as { task: any };
        expect(created.nextAt).toBe(t0 + 300_000);
        expect(created.conversationSessionId).toBe(existingSessionId);

        // 2. Edit prompt 2 minutes later WITHOUT changing schedule -> nextAt MUST stay preserved
        clock = t0 + 120_000;
        const editRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                id: taskId,
                machineId,
                rule,
                encryptedConfig: fakeEncrypt({ ...config, prompt: '检查 PR #4674 ACI 状态，失败时自动重试最多 5 次' }),
                enabled: true,
                newChatEachRun: false,
                notificationPolicy: 'important',
                expectedVersion: created.version,
            }),
        });
        expect(editRes.status).toBe(200);
        const { task: edited } = await editRes.json() as { task: any };
        expect(edited.nextAt).toBe(t0 + 300_000);
        expect(edited.conversationSessionId).toBe(existingSessionId);

        // 3. Advance clock to 5m boundary -> scheduler materializes due run
        clock = t0 + 300_000;
        const materialized = await store.due(owner, taskId, t0 + 300_000);
        expect(materialized).toBeTruthy();

        // Legacy daemons without genericWebhookProtocol=1 must not claim explicit-binding runs.
        const legacyClaimRes = await fetch(`${baseUrl}/v1/scheduled-tasks/machines/${machineId}/claim`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ taskWebhookProtocol: 1 }),
        });
        expect(legacyClaimRes.status).toBe(200);
        const legacyRuns = (await legacyClaimRes.json() as { runs: any[] }).runs;
        expect(legacyRuns.find(r => r.taskId === taskId)).toBeUndefined();

        const claimRes = await fetch(`${baseUrl}/v1/scheduled-tasks/machines/${machineId}/claim`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ taskWebhookProtocol: 1, genericWebhookProtocol: 1 }),
        });
        expect(claimRes.status).toBe(200);
        const { runs } = await claimRes.json() as { runs: any[] };
        const run = runs.find(r => r.taskId === taskId);
        expect(run).toBeTruthy();
        expect(run.conversationSessionId).toBe(existingSessionId);

        // 4. Daemon binds claimed run to existingSessionId, while concurrent user messages advance session.seq in Postgres from 5 -> 8
        const bindRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run.id}/report`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run.claimId,
                status: 'claimed',
                sessionId: existingSessionId,
                sequence: 1,
            }),
        });
        expect(bindRes.status).toBe(200);
        await context.database.session.update({ where: { id: existingSessionId }, data: { seq: 8 } });

        // 5. Daemon delivers scheduled message WITHOUT expectedSessionSeq (but WITH atomic expectedMetadataVersion):
        // omitting expectedMetadataVersion on a v2 explicit-binding run is rejected with 400; passing it succeeds with 200 even after seq 5 -> 8!
        const missingMetaVerRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run.id}/deliver`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run.claimId,
                content: fakeEncrypt({ role: 'user', content: { type: 'text', text: 'scheduled run' } }),
            }),
        });
        expect(missingMetaVerRes.status).toBe(400);

        const sessionMeta = await context.database.session.findUniqueOrThrow({ where: { id: existingSessionId }, select: { metadataVersion: true } });
        const deliverRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run.id}/deliver`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run.claimId,
                content: fakeEncrypt({ role: 'user', content: { type: 'text', text: 'scheduled run' } }),
                expectedMetadataVersion: sessionMeta.metadataVersion,
            }),
        });
        expect(deliverRes.status).toBe(200);

        // Idempotent retry delivers cleanly without duplicating message
        const retryDeliverRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run.id}/deliver`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run.claimId,
                content: fakeEncrypt({ role: 'user', content: { type: 'text', text: 'scheduled run' } }),
                expectedMetadataVersion: sessionMeta.metadataVersion,
            }),
        });
        expect(retryDeliverRes.status).toBe(200);
        const persistedMessages = await context.database.sessionMessage.findMany({ where: { sessionId: existingSessionId } });
        expect(persistedMessages).toHaveLength(1);

        // 6. Report running -> completion & verify hydrated task metadata and next 5-minute occurrence
        const completeRes = await fetch(`${baseUrl}/v1/scheduled-tasks/${taskId}/runs/${run.id}/report`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                claimId: run.claimId,
                status: 'completed',
                sessionId: existingSessionId,
                turnId: 'turn-aci-check-1',
                sequence: 2,
            }),
        });
        expect(completeRes.status).toBe(200);

        const listRes = await fetch(`${baseUrl}/v1/scheduled-tasks?protocol=2`, { headers: authHeaders });
        const { tasks } = await listRes.json() as { tasks: any[] };
        const updated = tasks.find(item => item.id === taskId);
        expect(updated.lastRunStatus).toBe('completed');
        expect(updated.lastRunSessionId).toBe(existingSessionId);
        expect(updated.runCount).toBe(1);
        expect(updated.nextAt).toBe(t0 + 600_000);
    });
});
