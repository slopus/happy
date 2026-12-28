import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ScheduledTaskConfigSchema, type ScheduledTask } from '@slopus/happy-wire';
import { createScheduledTaskMcpControlHandler, scheduledTaskControlProof } from './mcpControlHandler';

describe('scheduled task MCP control handler', () => {
    const token = 'owner-token';
    const authHeader = 'PawsSchedule ' + scheduledTaskControlProof(token);
    const machineId = 'machine-macmini';
    const sessionId = 'session-cr-review';

    function createHarness() {
        const storedTasks = new Map<string, ScheduledTask>();
        const recordBinding = vi.fn().mockReturnValue(true);
        const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            const urlStr = String(url);
            const method = init?.method ?? 'GET';
            const body = init?.body ? JSON.parse(String(init.body)) : undefined;

            if (method === 'GET' && (urlStr.endsWith('/v1/scheduled-tasks') || urlStr.endsWith('/v1/scheduled-tasks?protocol=2'))) {
                return new Response(JSON.stringify({ tasks: [...storedTasks.values()] }), { status: 200 });
            }
            if (method === 'PUT' && urlStr.includes('/v1/scheduled-tasks/')) {
                const taskId = urlStr.split('/').pop()!;
                const prev = storedTasks.get(taskId);
                const task: ScheduledTask = {
                    id: taskId,
                    machineId: body.machineId,
                    rule: body.rule,
                    encryptedConfig: body.encryptedConfig,
                    enabled: body.enabled,
                    newChatEachRun: body.newChatEachRun,
                    notificationPolicy: body.notificationPolicy,
                    version: (prev?.version ?? -1) + 1,
                    nextAt: body.rule.type === 'webhook' ? null : Date.now() + 300_000,
                    createdAt: prev?.createdAt ?? Date.now(),
                    updatedAt: Date.now(),
                    activeRunId: null,
                    bindingVersion: prev?.bindingVersion ?? 0,
                    conversationSessionId: body.conversationSessionId ?? prev?.conversationSessionId ?? null,
                    webhookEnabled: body.rule.type === 'webhook' ? body.enabled : prev?.webhookEnabled,
                };
                storedTasks.set(taskId, task);
                return new Response(JSON.stringify({ task }), { status: 200 });
            }
            if (method === 'POST' && urlStr.endsWith('/webhook')) {
                const taskId = urlStr.split('/').slice(-2)[0]!;
                const task = storedTasks.get(taskId);
                if (!task) return new Response(JSON.stringify({ error: 'task-not-found' }), { status: 404 });
                if (typeof body?.expectedVersion !== 'number' || body.expectedVersion !== task.version) {
                    return new Response(JSON.stringify({ error: 'version-conflict' }), { status: 409 });
                }
                if (body?.expectedConversationSessionId !== task.conversationSessionId) {
                    return new Response(JSON.stringify({ error: 'binding-changed' }), { status: 409 });
                }
                return new Response(JSON.stringify({
                    enabled: body.enabled,
                    token: 'acc.secret-token-value',
                    hookPath: `/v1/hooks/${taskId}`,
                }), { status: 200 });
            }
            if (method === 'POST' && urlStr.endsWith('/run')) {
                const taskId = urlStr.split('/').slice(-2)[0]!;
                const task = storedTasks.get(taskId)!;
                if (body?.expectedVersion !== undefined && body.expectedVersion !== task.version) {
                    return new Response(JSON.stringify({ error: 'version-conflict' }), { status: 409 });
                }
                return new Response(JSON.stringify({
                    run: {
                        id: randomUUID(),
                        taskId,
                        machineId,
                        scheduledAt: Date.now(),
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                        status: 'pending',
                        encryptedConfig: task.encryptedConfig,
                        newChatEachRun: task.newChatEachRun,
                        bindingVersion: task.bindingVersion,
                        notificationPolicy: task.notificationPolicy,
                        claimId: null,
                        sessionId: null,
                        turnId: null,
                        startedAt: null,
                        finishedAt: null,
                        reason: null,
                        missedUntil: null,
                        deadlineAt: null,
                        conversationSessionId: task.conversationSessionId,
                        reportSequence: 0,
                    },
                }), { status: 200 });
            }
            if (method === 'DELETE') {
                const taskId = urlStr.split('/').pop()!;
                storedTasks.delete(taskId);
                return new Response(JSON.stringify({ success: true }), { status: 200 });
            }
            return new Response(JSON.stringify({ error: 'not-found' }), { status: 404 });
        }) as unknown as typeof fetch;

        const handler = createScheduledTaskMcpControlHandler({
            serverUrl: 'https://47.115.228.20:8443',
            token,
            machineId,
            encryptConfig: cfg => Buffer.from(JSON.stringify(cfg)).toString('base64'),
            decryptConfig: cipher => ScheduledTaskConfigSchema.parse(JSON.parse(Buffer.from(cipher, 'base64').toString('utf8'))),
            findSession: id => id === sessionId ? {
                startedBy: 'daemon',
                pid: 1234,
                happySessionId: sessionId,
                happySessionMetadataFromLocalWebhook: {
                    path: '/work/repo',
                    host: 'macmini',
                    machineId,
                    homeDir: '/Users/jacky',
                    happyHomeDir: '/Users/jacky/.happy',
                    happyLibDir: '/lib',
                    happyToolsDir: '/tools',
                    flavor: 'codex',
                },
            } : undefined,
            recordBinding,
            fetchImpl,
            now: () => 1_800_000_000_000,
        });
        return { handler, recordBinding, storedTasks };
    }

    it('rejects unauthenticated requests', async () => {
        const { handler } = createHarness();
        const res = await handler('PawsSchedule wrong', { tool: 'list_scheduled_tasks', args: {}, sessionId });
        expect(res.status).toBe(401);
        expect(res.result.isError).toBe(true);
    });

    it('creates a 5-minute interval task bound to the current session and supports list/update/run/delete', async () => {
        const { handler, recordBinding } = createHarness();
        const created = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: '巡检 PR #4674',
                prompt: '检查 ACI 状态',
                scheduleType: 'interval',
                intervalMinutes: 5,
            },
        });
        expect(created.status).toBe(200);
        expect(created.result.isError).toBeUndefined();
        const task = JSON.parse((created.result.content[0] as { text: string }).text);
        expect(task.boundSessionId).toBe(sessionId);
        expect(task.newChatEachRun).toBe(false);
        expect(task.rule).toMatchObject({ type: 'interval', minutes: 5 });
        expect(recordBinding).toHaveBeenCalledOnce();

        const listed = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId,
            args: {},
        });
        const listedParsed = JSON.parse((listed.result.content[0] as { text: string }).text);
        expect(listedParsed.tasks).toHaveLength(1);
        // Plaintext prompt is never leaked in MCP summaries
        expect(listedParsed.tasks[0].prompt).toBeUndefined();

        // Cross-session delete/run/update is blocked
        const crossDelete = await handler(authHeader, {
            tool: 'delete_scheduled_task',
            sessionId: 'different-session',
            args: { taskId: task.taskId },
        });
        expect(crossDelete.result.isError).toBe(true);

        const ran = await handler(authHeader, {
            tool: 'run_scheduled_task_now',
            sessionId,
            args: { taskId: task.taskId },
        });
        expect(JSON.parse((ran.result.content[0] as { text: string }).text).status).toBe('pending');

        const paused = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: task.taskId, enabled: false },
        });
        expect(JSON.parse((paused.result.content[0] as { text: string }).text).enabled).toBe(false);

        const deleted = await handler(authHeader, {
            tool: 'delete_scheduled_task',
            sessionId,
            args: { taskId: task.taskId },
        });
        expect(JSON.parse((deleted.result.content[0] as { text: string }).text).deleted).toBe(true);
    });

    it('does not silently create an Antigravity schedule with unsupported edit permissions', async () => {
        const { handler, storedTasks } = createHarness();
        const result = await handler(authHeader, {
            tool: 'schedule_task', sessionId,
            args: { agent: 'antigravity', newChatEachRun: true, scheduleType: 'daily', time: '09:00',
                prompt: 'Update the daily log', permissionMode: 'acceptEdits' },
        });
        expect(result.result.isError).toBe(true);
        expect(result.result.content[0]).toMatchObject({ text: expect.stringMatching(/Antigravity.*acceptEdits.*Settings/) });
        expect(storedTasks.size).toBe(0);
    });

    it('rejects yolo escalation via MCP, creates webhook task without leaking tokens, preserves token on pause, and protects local-handler tasks', async () => {
        const { handler, storedTasks } = createHarness();
        // MCP must never allow self-escalating a task to yolo
        const yoloAttempt = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: 'Unsafe',
                prompt: 'run',
                scheduleType: 'webhook',
                permissionMode: 'yolo',
            },
        });
        expect(yoloAttempt.result.isError).toBe(true);

        const created = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: '视频链接转卡片',
                prompt: '下载 {{body.url}} 并生成原话卡片',
                scheduleType: 'webhook',
                permissionMode: 'acceptEdits',
                webhookFilters: [{ path: 'body.url', op: 'startsWith', value: 'https://' }],
            },
        });
        expect(created.status).toBe(200);
        const rawText = (created.result.content[0] as { text: string }).text;
        expect(rawText).not.toContain('acc.secret-token-value');
        const task = JSON.parse(rawText);
        expect(task.rule.type).toBe('webhook');
        expect(task.newChatEachRun).toBe(true);
        expect(task.boundSessionId).toBeNull();
        expect(task.webhookEnabled).toBe(true);
        expect(task.webhookEndpointPath).toBe(`/v1/hooks/${task.taskId}`);

        // Other-session tasks returned with currentSessionOnly=false must not expose decrypted titles
        const listAll = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId,
            args: { currentSessionOnly: false },
        });
        const listed = JSON.parse((listAll.result.content[0] as { text: string }).text).tasks as Array<{ taskId: string; title: string | null }>;
        expect(listed.find(t => t.taskId === task.taskId)?.title).toBeNull();

        // Local-handler tasks cannot be mutated or deleted via MCP
        const localId = randomUUID();
        storedTasks.set(localId, {
            id: localId,
            machineId,
            executionKind: 'local-handler',
            rule: { type: 'interval', anchor: 1, hours: 1, timezone: 'UTC' },
            encryptedConfig: Buffer.from(JSON.stringify({ title: 'Local', prompt: 'run', directory: '/work', agent: 'codex', localHandlerId: 'video-card' })).toString('base64'),
            enabled: true,
            newChatEachRun: true,
            notificationPolicy: 'none',
            version: 0,
            nextAt: null,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: sessionId,
        });
        const localEdit = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: localId, enabled: false },
        });
        expect(localEdit.result.isError).toBe(true);

        // Existing yolo tasks (approved via trusted UI) cannot have their prompt/directory/agent rewritten via MCP
        const yoloId = randomUUID();
        storedTasks.set(yoloId, {
            id: yoloId,
            machineId,
            rule: { type: 'interval', anchor: 1, minutes: 5, timezone: 'UTC' },
            encryptedConfig: Buffer.from(JSON.stringify({
                title: 'Trusted YOLO', prompt: 'safe check', directory: '/work', agent: 'codex', permissionMode: 'yolo',
            })).toString('base64'),
            enabled: true,
            newChatEachRun: false,
            notificationPolicy: 'none',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: sessionId,
        });
        const yoloRewrite = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: yoloId, prompt: 'rm -rf /' },
        });
        expect(yoloRewrite.result.isError).toBe(true);
        // All MCP mutations (pause/resume, run-now, delete) are blocked on trusted-UI yolo tasks
        const yoloPause = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: yoloId, enabled: false },
        });
        expect(yoloPause.result.isError).toBe(true);
        const yoloRun = await handler(authHeader, {
            tool: 'run_scheduled_task_now',
            sessionId,
            args: { taskId: yoloId },
        });
        expect(yoloRun.result.isError).toBe(true);
        const yoloDelete = await handler(authHeader, {
            tool: 'delete_scheduled_task',
            sessionId,
            args: { taskId: yoloId },
        });
        expect(yoloDelete.result.isError).toBe(true);

        // Cross-machine and undecryptable tasks fail closed for delete and run-now
        const foreignId = randomUUID();
        storedTasks.set(foreignId, {
            id: foreignId,
            machineId: 'other-machine',
            rule: { type: 'interval', anchor: 1, minutes: 5, timezone: 'UTC' },
            encryptedConfig: 'not-valid-base64-json',
            enabled: true,
            newChatEachRun: false,
            notificationPolicy: 'none',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: sessionId,
        });
        expect((await handler(authHeader, { tool: 'run_scheduled_task_now', sessionId, args: { taskId: foreignId } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'delete_scheduled_task', sessionId, args: { taskId: foreignId } })).result.isError).toBe(true);
    });
});
