import fastify from 'fastify';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { createTestDatabase } from '@/app/aiServices/testDatabase';
import { createScheduledTaskStore } from '@/app/scheduledTasks/store';
import { sanitizeUrlForLogs } from '@/utils/log';
import type { Fastify } from '@/app/api/types';

vi.mock('@/app/scheduledTasks/service', () => ({ scheduledTaskStore: {}, recoverScheduledTaskDeadlines() {} }));
import { scheduledTaskRoutes } from './scheduledTaskRoutes';

describe('t3code-aligned generic webhooks, queueing, minute schedules, and session binding', () => {
    let context: Awaited<ReturnType<typeof createTestDatabase>>;
    const app = fastify();
    let origin: string;
    let owner: string;
    let machine: string;
    let store: ReturnType<typeof createScheduledTaskStore>;
    let now = 1_800_000_000_000;

    beforeAll(async () => {
        context = await createTestDatabase();
        owner = randomUUID();
        machine = randomUUID();
        await context.database.account.create({ data: { id: owner, publicKey: owner } });
        await context.database.machine.create({ data: { id: machine, accountId: owner, metadata: 'ciphertext' } });
        store = createScheduledTaskStore(context.database, { now: () => now });
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any, reply: any) => {
            if (request.headers.authorization !== 'Bearer owner-test-token') return reply.code(401).send({});
            request.userId = owner;
        });
        scheduledTaskRoutes(app as unknown as Fastify, store);
        origin = await app.listen({ host: '127.0.0.1', port: 0 });
    }, 120000);

    afterAll(async () => {
        await app.close();
        await context.database.$disconnect();
        await context.pg.close();
    });

    it('supports Scenario 1: webhook URL trigger with nested JSON, HMAC verification, filters, FIFO queue promotion, and delivery inspection', async () => {
        const taskId = randomUUID();
        const saved = await store.save(owner, {
            id: taskId,
            machineId: machine,
            rule: { type: 'webhook', timezone: 'Asia/Shanghai' },
            encryptedConfig: 'encrypted-video-card-config',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'important',
        }, -1);
        expect(saved.nextAt).toBeNull();

        // Configure webhook with HMAC signature + payload filter
        const secret = 'video-card-hmac-secret';
        const configRes = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/webhook`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({
                enabled: true,
                signature: { header: 'x-signature-256', encoding: 'hex', prefix: 'sha256=', secret },
                filters: [{ path: 'body.url', op: 'startsWith', value: 'https://www.bilibili.com/' }],
            }),
        });
        expect(configRes.status).toBe(200);
        const configured = await configRes.json() as { enabled: boolean; token: string; hookPath: string; hasSecret: boolean };
        expect(configured.enabled).toBe(true);
        expect(configured.hasSecret).toBe(true);
        // Token-free path by default so server access/error logs never persist reusable secrets
        expect(configured.hookPath).toBe(`/v1/hooks/${taskId}`);
        const bearerAuth = { authorization: `Bearer ${configured.token}` };

        // Updating filters without rotate keeps the existing token working
        const filterUpdate = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/webhook`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({
                enabled: true,
                rotate: false,
                filters: [{ path: 'body.url', op: 'startsWith', value: 'https://www.bilibili.com/' }],
            }),
        });
        expect(filterUpdate.status).toBe(200);
        expect((await filterUpdate.json() as { token?: string }).token).toBeUndefined();

        // P0-1: Legacy token-only endpoint MUST NOT bypass configured HMAC/filters
        const legacyBypass = await fetch(`${origin}/v1/task-webhooks/${taskId}`, {
            method: 'POST',
            headers: { ...bearerAuth, 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: randomUUID(), input: { url: 'https://evil.example' } }),
        });
        expect(legacyBypass.status).toBe(403);

        // P1-4: HEAD probe MUST return 200 with zero side effects (no delivery/run created)
        const headProbe = await fetch(`${origin}${configured.hookPath}`, { method: 'HEAD', headers: bearerAuth });
        expect(headProbe.status).toBe(200);

        const sign = (body: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

        // 1. Bad signature rejected with 401
        const body1 = JSON.stringify({ url: 'https://www.bilibili.com/video/BV1first', meta: { from: 'web' } });
        const badSig = await fetch(`${origin}${configured.hookPath}`, {
            method: 'POST',
            headers: { ...bearerAuth, 'content-type': 'application/json', 'x-signature-256': 'sha256=deadbeef' },
            body: body1,
        });
        expect(badSig.status).toBe(401);

        // 2. Non-matching filter returns 202 filtered and does not queue a run
        now += 1000;
        const nonBili = JSON.stringify({ url: 'https://example.com/not-bili' });
        const filteredRes = await fetch(`${origin}${configured.hookPath}`, {
            method: 'POST',
            headers: { ...bearerAuth, 'content-type': 'application/json', 'x-signature-256': sign(nonBili) },
            body: nonBili,
        });
        expect(filteredRes.status).toBe(202);
        expect(await filteredRes.json()).toMatchObject({ outcome: 'filtered', runId: null });

        // 3. Valid request 1 accepted immediately + idempotency key dedupes replay & rejects conflicting payload
        now += 1000;
        const firstRes = await fetch(`${origin}${configured.hookPath}?source=card-page&token=leakme`, {
            method: 'POST',
            headers: {
                ...bearerAuth,
                'content-type': 'application/json',
                'x-signature-256': sign(body1),
                'x-idempotency-key': 'job-1',
            },
            body: body1,
        });
        expect(firstRes.status).toBe(202);
        const firstAccepted = await firstRes.json() as { deliveryId: string; runId: string; outcome: string };
        expect(firstAccepted.outcome).toBe('accepted');

        now += 1000;
        const duplicateRes = await fetch(`${origin}${configured.hookPath}?source=card-page&token=leakme`, {
            method: 'POST',
            headers: {
                ...bearerAuth,
                'content-type': 'application/json',
                'x-signature-256': sign(body1),
                'x-idempotency-key': 'job-1',
            },
            body: body1,
        });
        expect(duplicateRes.status).toBe(202);
        expect(await duplicateRes.json()).toMatchObject({ outcome: 'duplicate', runId: firstAccepted.runId });

        // 4. Second valid request while first is active gets queued (FIFO) instead of failing with 409!
        now += 1000;
        const body2 = JSON.stringify({ url: 'https://www.bilibili.com/video/BV1second', meta: { from: 'web' } });
        const secondRes = await fetch(`${origin}${configured.hookPath}`, {
            method: 'POST',
            headers: {
                ...bearerAuth,
                'content-type': 'application/json',
                'x-signature-256': sign(body2),
                'x-idempotency-key': 'job-2',
            },
            body: body2,
        });
        expect(secondRes.status).toBe(202);
        const secondQueued = await secondRes.json() as { deliveryId: string; runId: string; outcome: string };
        expect(secondQueued.outcome).toBe('queued');
        expect(secondQueued.runId).not.toBe(firstAccepted.runId);

        const listedBefore = (await store.list(owner)).find(t => t.id === taskId)!;
        expect(listedBefore.webhookEnabled).toBe(true);
        expect(listedBefore.queuedRunCount).toBe(1);
        expect(listedBefore.lastRunStatus).toBe('pending');

        // P0-5: Legacy daemon (only taskWebhookProtocol=1, without genericWebhookProtocol=1) MUST NOT claim generic webhook runs
        const legacyClaims = await store.claim(owner, machine, 1, 1, 1);
        expect(legacyClaims.find(c => c.taskId === taskId)).toBeUndefined();

        // 5. Upgraded daemon (genericWebhookProtocol=1) claims run 1, completes it -> run 2 auto-promotes!
        const [claim1] = await store.claim(owner, machine, 1, 1, 1, 1);
        expect(claim1.id).toBe(firstAccepted.runId);
        expect(claim1.webhookPayload?.bodyText).toContain('BV1first');
        expect(claim1.webhookPayload?.query).toBe('source=card-page&token=[redacted]');

        const sessionId = 'session-' + randomUUID();
        await context.database.session.create({ data: { id: sessionId, accountId: owner, tag: sessionId, metadata: 'enc' } });
        await store.report(owner, taskId, claim1.id, { claimId: claim1.claimId!, status: 'running', sessionId, turnId: 'turn-1', sequence: 1 });
        await store.report(owner, taskId, claim1.id, { claimId: claim1.claimId!, status: 'completed', sessionId, turnId: 'turn-1', sequence: 2 });

        // Run 2 should now be automatically promoted and claimable!
        const [claim2] = await store.claim(owner, machine, 1, 1, 1, 1);
        expect(claim2.id).toBe(secondQueued.runId);
        expect(claim2.webhookPayload?.bodyText).toContain('BV1second');

        const listedAfter = (await store.list(owner)).find(t => t.id === taskId)!;
        expect(listedAfter.queuedRunCount).toBe(0);
        expect(listedAfter.runCount).toBe(1);

        // 6. Inspect webhook delivery summaries + full detail endpoint (sensitive headers/query redacted)
        const delivRes = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/webhook/deliveries`, {
            headers: { authorization: 'Bearer owner-test-token' },
        });
        expect(delivRes.status).toBe(200);
        const { deliveries } = await delivRes.json() as { deliveries: Array<{ id: string; outcome: string; bodyPreview?: string }> };
        expect(deliveries.map(d => d.outcome)).toEqual(['queued', 'duplicate', 'accepted', 'filtered', 'rejected_signature']);
        const detailRes = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/webhook/deliveries/${firstAccepted.deliveryId}`, {
            headers: { authorization: 'Bearer owner-test-token' },
        });
        expect(detailRes.status).toBe(200);
        const { delivery: firstDelivery } = await detailRes.json() as { delivery: { query: string; headers: Record<string, string> } };
        expect(firstDelivery.query).toBe('source=card-page&token=[redacted]');
        expect(firstDelivery.headers['x-signature-256']).toBe('[redacted]');
        expect(firstDelivery.headers['authorization']).toBe('[redacted]');
    });

    it('supports Scenario 2: 5-minute interval, preserves nextAt on non-schedule edit, binds existing session, and delivers across concurrent user messages', async () => {
        const existingSessionId = 'user-cr-session-' + randomUUID();
        await context.database.session.create({ data: { id: existingSessionId, accountId: owner, tag: existingSessionId, metadata: 'enc', seq: 5 } });

        const taskId = randomUUID();
        const anchor = now + 5 * 60_000;
        const created = await store.save(owner, {
            id: taskId,
            machineId: machine,
            rule: { type: 'interval', anchor, minutes: 5, timezone: 'Asia/Shanghai' },
            encryptedConfig: 'enc-v1',
            enabled: true,
            newChatEachRun: false,
            conversationSessionId: existingSessionId,
            notificationPolicy: 'important',
        }, -1);
        expect(created.nextAt).toBe(anchor);
        expect(created.conversationSessionId).toBe(existingSessionId);

        // Advance time by 2 minutes, edit prompt/title without changing schedule -> nextAt MUST stay at original anchor!
        now += 2 * 60_000;
        const edited = await store.save(owner, {
            id: taskId,
            machineId: machine,
            rule: { type: 'interval', anchor, minutes: 5, timezone: 'Asia/Shanghai' },
            encryptedConfig: 'enc-v2',
            enabled: true,
            newChatEachRun: false,
            conversationSessionId: existingSessionId,
            notificationPolicy: 'important',
        }, created.version);
        expect(edited.nextAt).toBe(anchor);
        expect(edited.conversationSessionId).toBe(existingSessionId);

        // Reach anchor (+3 more min -> +5 min total), due fires and nextAt advances by exactly 5 minutes
        now += 3 * 60_000;
        const dueRun = await store.due(owner, taskId, now);
        expect(dueRun).not.toBeNull();
        expect(dueRun!.conversationSessionId).toBe(existingSessionId);
        const taskAfterDue = (await store.list(owner)).find(t => t.id === taskId)!;
        expect(taskAfterDue.nextAt).toBe(anchor + 5 * 60_000);

        // Legacy daemon (without genericWebhookProtocol=1) must not claim explicit-binding runs; upgraded daemon does.
        const legacyClaims = await store.claim(owner, machine, 1, 1);
        expect(legacyClaims.find(r => r.taskId === taskId)).toBeUndefined();

        // Claim and deliver WITHOUT expectedSessionSeq even though user concurrently bumped session.seq from 5 -> 7!
        const claims = await store.claim(owner, machine, 1, 1, Number.MAX_SAFE_INTEGER, 1);
        const claimed = claims.find(r => r.taskId === taskId)!;
        expect(claimed).toBeDefined();
        await store.report(owner, taskId, claimed.id, { claimId: claimed.claimId!, status: 'claimed', sessionId: existingSessionId });
        await context.database.session.update({ where: { id: existingSessionId }, data: { seq: 7 } });
        // Atomic expectedMetadataVersion fence rejects stale metadataVersion (409 conversation-changed, zero message written)
        const staleDeliver = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/runs/${claimed.id}/deliver`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ claimId: claimed.claimId!, content: 'encrypted-5min-prompt', expectedMetadataVersion: 99 }),
        });
        expect(staleDeliver.status).toBe(409);
        expect(await context.database.sessionMessage.findMany({ where: { sessionId: existingSessionId } })).toHaveLength(0);
        // Matching expectedMetadataVersion succeeds even after concurrent seq bump (5 -> 7)
        const currentSession = await context.database.session.findUniqueOrThrow({ where: { id: existingSessionId }, select: { metadataVersion: true } });
        const matchedDeliver = await fetch(`${origin}/v1/scheduled-tasks/${taskId}/runs/${claimed.id}/deliver`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ claimId: claimed.claimId!, content: 'encrypted-5min-prompt', expectedMetadataVersion: currentSession.metadataVersion }),
        });
        expect(matchedDeliver.status).toBe(200);

        const messages = await context.database.sessionMessage.findMany({ where: { sessionId: existingSessionId } });
        expect(messages).toHaveLength(1);
        expect(messages[0].seq).toBe(8);
        expect(messages[0].localId).toBe(`scheduled:${claimed.id}`);

        // Deleting a claimed session mid-flight still lets runner report terminal failed/binding-unavailable (never 404)
        const ephemeralSessionId = 'ephemeral-session-' + randomUUID();
        await context.database.session.create({ data: { id: ephemeralSessionId, accountId: owner, tag: ephemeralSessionId, metadata: 'enc', seq: 0 } });
        const delFailTaskId = randomUUID();
        await store.save(owner, {
            id: delFailTaskId,
            machineId: machine,
            rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
            encryptedConfig: 'enc-delfail',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, -1);
        const delRun = await store.runNow(owner, delFailTaskId, randomUUID());
        const [delClaim] = (await store.claim(owner, machine, 1, 1, 10, 1)).filter(r => r.taskId === delFailTaskId);
        await store.report(owner, delFailTaskId, delRun.id, { claimId: delClaim.claimId!, status: 'claimed', sessionId: ephemeralSessionId });
        await context.database.session.delete({ where: { id: ephemeralSessionId } });
        // Delivering after concurrent session deletion returns 409 conversation-changed (NEVER 500)
        const deliverDeletedRes = await fetch(`${origin}/v1/scheduled-tasks/${delFailTaskId}/runs/${delRun.id}/deliver`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ claimId: delClaim.claimId!, content: 'enc-after-delete', expectedMetadataVersion: 0 }),
        });
        expect(deliverDeletedRes.status).toBe(409);
        const deliverDeletedJson = await deliverDeletedRes.json() as { error: string };
        expect(deliverDeletedJson.error).toBe('conversation-changed');
        // Both uncertain and terminal failed/binding-unavailable reports reusing the deleted recorded sessionId succeed (never 404)
        const uncertainReport = await store.report(owner, delFailTaskId, delRun.id, {
            claimId: delClaim.claimId!,
            status: 'uncertain',
            reason: 'delivery-uncertain',
            sessionId: ephemeralSessionId,
            sequence: 1,
        });
        expect(uncertainReport.status).toBe('uncertain');
        const terminalReport = await store.report(owner, delFailTaskId, delRun.id, {
            claimId: delClaim.claimId!,
            status: 'failed',
            reason: 'binding-unavailable',
            sessionId: ephemeralSessionId,
            sequence: 2,
        });
        expect(terminalReport.status).toBe('failed');
        expect(terminalReport.reason).toBe('binding-unavailable');
    });

    it('enforces P0/P1 security hardening: log redaction, pause/manual-run gates, local-handler isolation, expiry, idempotency conflict, and at-rest secret encryption', async () => {
        // P0-2: Log URL sanitization
        expect(sanitizeUrlForLogs('/v1/hooks/1234/acc.secret-token?token=abc&ok=1'))
            .toBe('/v1/hooks/1234/[REDACTED]?token=[REDACTED]&ok=1');

        // P0-6: local-handler rejects generic webhook ingress
        const localId = randomUUID();
        await store.save(owner, {
            id: localId,
            machineId: machine,
            executionKind: 'local-handler',
            rule: { type: 'interval', anchor: now + 60_000, hours: 1, timezone: 'UTC' },
            encryptedConfig: 'enc-local',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, -1);
        const localCred = await store.configureWebhook(owner, localId, { enabled: true, rotate: true });
        expect(localCred.hookPath).toBeNull();
        const localAttempt = await fetch(`${origin}/v1/hooks/${localId}`, {
            method: 'POST',
            headers: { authorization: `Bearer ${localCred.token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ jobId: 'x' }),
        });
        expect(localAttempt.status).toBe(400);

        // P0-7 + P1-2 + P1-3: webhook-only pause, manual run rejection, secret at rest, idempotency conflict, maxDeliveryAgeMinutes
        const whId = randomUUID();
        const created = await store.save(owner, {
            id: whId,
            machineId: machine,
            rule: { type: 'webhook', timezone: 'UTC' },
            encryptedConfig: 'enc-wh',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, -1);
        const whCred = await store.configureWebhook(owner, whId, {
            enabled: true,
            rotate: true,
            signature: { header: 'x-my-custom-sig', encoding: 'hex', prefix: '', secret: 'top-secret-hmac' },
            maxDeliveryAgeMinutes: 5,
        });
        // Verify HMAC secret is encrypted at rest under wh-v2: and isolated from legacy webhook: (rollback fail-closed)
        const rawCredRow = await context.database.userKVStore.findUnique({
            where: { accountId_key: { accountId: owner, key: `paws:scheduled:v1:wh-v2:${whId}` } },
        });
        const legacyCredRow = await context.database.userKVStore.findUnique({
            where: { accountId_key: { accountId: owner, key: `paws:scheduled:v1:webhook:${whId}` } },
        });
        expect(legacyCredRow).toBeNull();
        const storedText = new TextDecoder().decode(rawCredRow!.value!);
        expect(storedText).not.toContain('top-secret-hmac');
        expect(storedText).toContain('enc:v1:');

        // Manual runNow without webhook payload is rejected for webhook-only tasks
        const manualRes = await fetch(`${origin}/v1/scheduled-tasks/${whId}/run`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: randomUUID() }),
        });
        expect(manualRes.status).toBe(400);

        const signWh = (raw: string) => createHmac('sha256', 'top-secret-hmac').update(raw).digest('hex');
        const payloadA = JSON.stringify({ url: 'https://example.com/a' });
        const payloadB = JSON.stringify({ url: 'https://example.com/b' });
        const ok1 = await fetch(`${origin}/v1/hooks/${whId}`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${whCred.token}`,
                'content-type': 'application/json',
                'x-my-custom-sig': signWh(payloadA),
                'x-idempotency-key': 'idem-key-1',
            },
            body: payloadA,
        });
        expect(ok1.status).toBe(202);
        const ok1Json = await ok1.json() as { deliveryId: string; runId: string };
        // Pending generic webhook runs stay out of activeRunId until v2 claim() validates
        // maxDeliveryAgeMinutes and genericWebhookProtocol=1 (rollback to HEAD fails closed).
        const rawTaskBeforeClaimRow = await context.database.userKVStore.findUnique({
            where: { accountId_key: { accountId: owner, key: `paws:scheduled:v1:task:${whId}` } },
        });
        const rawTaskBeforeClaim = JSON.parse(new TextDecoder().decode(rawTaskBeforeClaimRow!.value!)) as { activeRunId: string | null; pendingGenericRunId?: string | null };
        expect(rawTaskBeforeClaim.activeRunId).toBeNull();
        expect(rawTaskBeforeClaim.pendingGenericRunId).toBe(ok1Json.runId);
        // Public list still projects activeRunId cleanly for UI display.
        const publicPendingTask = (await store.list(owner)).find(t => t.id === whId)!;
        expect(publicPendingTask.activeRunId).toBe(ok1Json.runId);
        expect((publicPendingTask as Record<string, unknown>).pendingGenericRunId).toBeUndefined();
        // Custom signature header is redacted in full delivery detail
        const detail = await store.getWebhookDelivery(owner, whId, ok1Json.deliveryId);
        expect(detail.headers['x-my-custom-sig']).toBe('[redacted]');

        // Same idempotency key with DIFFERENT body returns 409 idempotency-conflict
        const conflict = await fetch(`${origin}/v1/hooks/${whId}`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${whCred.token}`,
                'content-type': 'application/json',
                'x-my-custom-sig': signWh(payloadB),
                'x-idempotency-key': 'idem-key-1',
            },
            body: payloadB,
        });
        expect(conflict.status).toBe(409);

        // Advance clock past maxDeliveryAgeMinutes (5m -> 6m) -> claim expires stale run instead of executing it
        now += 6 * 60_000;
        const expiredClaim = await store.claim(owner, machine, 1, 1, 1, 1);
        expect(expiredClaim.find(r => r.taskId === whId)).toBeUndefined();
        const hist = await store.history(owner, whId);
        expect(hist.find(r => r.id === ok1Json.runId)?.reason).toBe('delivery-expired');

        // Optimistic expectedVersion & expectedConversationSessionId guards on POST /webhook
        const whLatestBeforePause = (await store.list(owner)).find(t => t.id === whId)!;
        const staleWebhookCfg = await fetch(`${origin}/v1/scheduled-tasks/${whId}/webhook`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ rotate: false, filters: [], expectedVersion: whLatestBeforePause.version + 99 }),
        });
        expect(staleWebhookCfg.status).toBe(409);
        const wrongSessionWebhookCfg = await fetch(`${origin}/v1/scheduled-tasks/${whId}/webhook`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ rotate: false, filters: [], expectedVersion: whLatestBeforePause.version, expectedConversationSessionId: 'other-session' }),
        });
        expect(wrongSessionWebhookCfg.status).toBe(409);

        // Pausing webhook-only task blocks subsequent public webhook calls with 409 task-paused
        const latestTask = (await store.list(owner)).find(t => t.id === whId)!;
        await store.save(owner, {
            id: whId,
            machineId: machine,
            rule: { type: 'webhook', timezone: 'UTC' },
            encryptedConfig: 'enc-wh',
            enabled: false,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, latestTask.version);
        const pausedRes = await fetch(`${origin}/v1/hooks/${whId}`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${whCred.token}`,
                'content-type': 'application/json',
                'x-my-custom-sig': signWh(payloadB),
            },
            body: payloadB,
        });
        expect(pausedRes.status).toBe(409);

        // Simulate HEAD-rollback soft-delete leaving pendingGenericRunId behind -> re-upgraded restore() & claim() must never resurrect or authorize deleted tasks
        const deletedWhId = randomUUID();
        await store.save(owner, {
            id: deletedWhId,
            machineId: machine,
            rule: { type: 'webhook', timezone: 'UTC' },
            encryptedConfig: 'enc-del-wh',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, -1);
        const delCred = await store.configureWebhook(owner, deletedWhId, { enabled: true, rotate: true });
        const delHookRes = await fetch(`${origin}/v1/hooks/${deletedWhId}`, {
            method: 'POST',
            headers: { authorization: `Bearer ${delCred.token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ url: 'https://example.com/deleted' }),
        });
        expect(delHookRes.status).toBe(202);
        const delTaskKey = `paws:scheduled:v1:task:${deletedWhId}`;
        const delTaskRow = await context.database.userKVStore.findUnique({
            where: { accountId_key: { accountId: owner, key: delTaskKey } },
        });
        const delStored = JSON.parse(new TextDecoder().decode(delTaskRow!.value!)) as Record<string, unknown>;
        expect(delStored.activeRunId).toBeNull();
        expect(typeof delStored.pendingGenericRunId).toBe('string');
        await context.database.userKVStore.update({
            where: { accountId_key: { accountId: owner, key: delTaskKey } },
            data: { value: new TextEncoder().encode(JSON.stringify({ ...delStored, deleted: true, enabled: false })) },
        });
        const restoredAfterHeadDelete = await store.restore();
        const restoredDeleted = restoredAfterHeadDelete.find(item => item.task.id === deletedWhId);
        expect(restoredDeleted?.run).toBeUndefined();
        const claimedAfterHeadDelete = await store.claim(owner, machine, 1, 1, 10, 1);
        expect(claimedAfterHeadDelete.find(r => r.taskId === deletedWhId)).toBeUndefined();

        // Protocol v1 list (legacy un-upgraded App) omits webhook & minute-interval tasks so strict v1 parsers never crash;
        // protocol=2 returns all tasks including v2 rules.
        const dailyId = randomUUID();
        const dailySaved = await store.save(owner, {
            id: dailyId,
            machineId: machine,
            rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
            encryptedConfig: 'enc-daily',
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
        }, -1);
        // Optimistic expectedVersion guard on POST /run rejects stale versions (prevents concurrent yolo escalation race)
        const staleRunRes = await fetch(`${origin}/v1/scheduled-tasks/${dailyId}/run`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: randomUUID(), expectedVersion: dailySaved.version + 1 }),
        });
        expect(staleRunRes.status).toBe(409);
        const matchedRunRes = await fetch(`${origin}/v1/scheduled-tasks/${dailyId}/run`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: randomUUID(), expectedVersion: dailySaved.version }),
        });
        expect(matchedRunRes.status).toBe(200);
        const v1ListRes = await fetch(`${origin}/v1/scheduled-tasks`, {
            headers: { authorization: 'Bearer owner-test-token' },
        });
        expect(v1ListRes.status).toBe(200);
        const v1List = await v1ListRes.json() as { protocol: number; tasks: Array<{ id: string }> };
        expect(v1List.protocol).toBe(1);
        expect(v1List.tasks.some(t => t.id === dailyId)).toBe(true);
        expect(v1List.tasks.some(t => t.id === whId)).toBe(false);

        const v2ListRes = await fetch(`${origin}/v1/scheduled-tasks?protocol=2`, {
            headers: { authorization: 'Bearer owner-test-token' },
        });
        expect(v2ListRes.status).toBe(200);
        const v2List = await v2ListRes.json() as { protocol: number; tasks: Array<{ id: string }> };
        expect(v2List.protocol).toBe(2);
        expect(v2List.tasks.some(t => t.id === dailyId)).toBe(true);
        expect(v2List.tasks.some(t => t.id === whId)).toBe(true);
        expect(created.id).toBe(whId);
    });
});
