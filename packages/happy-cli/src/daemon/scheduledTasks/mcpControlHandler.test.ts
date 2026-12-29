import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ScheduledTaskConfigSchema, type ScheduledTask } from '@slopus/happy-wire';
import { createScheduledTaskMcpControlHandler, scheduledTaskControlProof } from './mcpControlHandler';

describe('scheduled task MCP control handler', () => {
    const token = 'owner-token';
    const authHeader = 'PawsSchedule ' + scheduledTaskControlProof(token);
    const machineId = 'machine-macmini';
    const sessionId = 'session-cr-review';

    const agySessionId = 'session-antigravity-bot';

    function createHarness(opts?: { recordBindingImpl?: () => boolean }) {
        const storedTasks = new Map<string, ScheduledTask>();
        const putBodies: Array<Record<string, unknown>> = [];
        const recordBinding = vi.fn(opts?.recordBindingImpl ?? (() => true));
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
                putBodies.push(body);
                const nextConversationSessionId = body.resetBinding === true
                    ? null
                    : (body.conversationSessionId !== undefined
                        ? body.conversationSessionId
                        : (prev?.conversationSessionId ?? null));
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
                    bindingVersion: body.resetBinding === true ? (prev?.bindingVersion ?? 0) + 1 : (prev?.bindingVersion ?? 0),
                    conversationSessionId: nextConversationSessionId,
                    explicitConversationBinding: body.resetBinding === true
                        ? false
                        : (body.conversationSessionId !== undefined
                            ? Boolean(body.conversationSessionId)
                            : prev?.explicitConversationBinding),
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
                if (body?.expectedConversationSessionId !== undefined) {
                    if (typeof body.expectedConversationSessionId !== 'string' || body.expectedConversationSessionId.length === 0) {
                        return new Response(JSON.stringify({ error: 'invalid-expected-session' }), { status: 400 });
                    }
                    if (body.expectedConversationSessionId !== task.conversationSessionId) {
                        return new Response(JSON.stringify({ error: 'binding-changed' }), { status: 409 });
                    }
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
            findSession: id => {
                if (id === sessionId) {
                    return {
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
                    };
                }
                if (id === agySessionId) {
                    return {
                        startedBy: 'daemon',
                        pid: 5678,
                        happySessionId: agySessionId,
                        happySessionMetadataFromLocalWebhook: {
                            path: '/work/bot',
                            host: 'macmini',
                            machineId,
                            homeDir: '/Users/jacky',
                            happyHomeDir: '/Users/jacky/.happy',
                            happyLibDir: '/lib',
                            happyToolsDir: '/tools',
                            flavor: 'antigravity',
                        },
                    };
                }
                return undefined;
            },
            recordBinding,
            fetchImpl,
            now: () => 1_800_000_000_000,
        });
        return { handler, recordBinding, storedTasks, putBodies };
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

        // Cross-session update, run-now, and delete on the same machine succeed while preserving original binding
        const crossUpdated = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId: 'different-session',
            args: { taskId: task.taskId, title: '巡检 PR #4674（跨会话更新）' },
        });
        expect(crossUpdated.result.isError).toBeUndefined();
        const crossUpdatedTask = JSON.parse((crossUpdated.result.content[0] as { text: string }).text);
        expect(crossUpdatedTask.title).toBe('巡检 PR #4674（跨会话更新）');
        expect(crossUpdatedTask.boundSessionId).toBe(sessionId);

        const ran = await handler(authHeader, {
            tool: 'run_scheduled_task_now',
            sessionId: 'different-session',
            args: { taskId: task.taskId },
        });
        expect(ran.result.isError).toBeUndefined();
        expect(JSON.parse((ran.result.content[0] as { text: string }).text)).toMatchObject({
            status: 'pending',
            boundSessionId: sessionId,
        });

        const paused = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: task.taskId, enabled: false },
        });
        expect(JSON.parse((paused.result.content[0] as { text: string }).text).enabled).toBe(false);

        const deleted = await handler(authHeader, {
            tool: 'delete_scheduled_task',
            sessionId: 'different-session',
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
        expect(result.result.content[0]).toMatchObject({ text: expect.stringMatching(/Antigravity.*acceptEdits.*yolo/) });
        expect(storedTasks.size).toBe(0);
    });

    it('supports yolo creation and cross-session management on this machine while protecting local-handler, foreign-machine, and webhook secrets', async () => {
        const { handler, storedTasks } = createHarness();
        // Explicit yolo creation is allowed via MCP
        const yoloCreated = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: '每日全自动任务',
                prompt: 'run daily',
                scheduleType: 'daily',
                time: '07:30',
                agent: 'antigravity',
                newChatEachRun: true,
                permissionMode: 'yolo',
            },
        });
        expect(yoloCreated.result.isError).toBeUndefined();
        const yoloCreatedTask = JSON.parse((yoloCreated.result.content[0] as { text: string }).text);
        expect(yoloCreatedTask.permissionMode).toBe('yolo');
        expect(yoloCreatedTask.boundSessionId).toBeNull();

        // Triggering an unbound (newChatEachRun) yolo task from another session succeeds
        const unboundRun = await handler(authHeader, {
            tool: 'run_scheduled_task_now',
            sessionId: 'different-session',
            args: { taskId: yoloCreatedTask.taskId },
        });
        expect(unboundRun.result.isError).toBeUndefined();
        expect(JSON.parse((unboundRun.result.content[0] as { text: string }).text)).toMatchObject({
            status: 'pending',
            boundSessionId: null,
        });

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

        // Same-machine tasks returned with currentSessionOnly=false expose metadata titles (still omitting prompt body)
        const listAll = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId: 'different-session',
            args: { currentSessionOnly: false },
        });
        const listed = JSON.parse((listAll.result.content[0] as { text: string }).text).tasks as Array<{ taskId: string; title: string | null; prompt?: string }>;
        expect(listed.find(t => t.taskId === task.taskId)?.title).toBe('视频链接转卡片');
        expect(listed.find(t => t.taskId === task.taskId)?.prompt).toBeUndefined();

        // Local-handler tasks still cannot be mutated or deleted via MCP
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

        // Existing yolo tasks bound to another session on this machine can be updated, paused, triggered, and deleted via MCP
        const botSessionId = 'bot-visual-creator-session';
        const yoloId = randomUUID();
        storedTasks.set(yoloId, {
            id: yoloId,
            machineId,
            rule: { type: 'daily', time: '08:00', timezone: 'Asia/Shanghai' },
            encryptedConfig: Buffer.from(JSON.stringify({
                title: 'Bot YOLO', prompt: 'old check', directory: '/work/bot', agent: 'antigravity', permissionMode: 'yolo',
            })).toString('base64'),
            enabled: true,
            newChatEachRun: false,
            notificationPolicy: 'important',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: botSessionId,
        });
        const yoloRewrite = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: yoloId, title: 'Bot YOLO 更新', time: '07:30', prompt: 'new full-auto prompt' },
        });
        expect(yoloRewrite.result.isError).toBeUndefined();
        const yoloRewrittenTask = JSON.parse((yoloRewrite.result.content[0] as { text: string }).text);
        expect(yoloRewrittenTask.permissionMode).toBe('yolo');
        expect(yoloRewrittenTask.boundSessionId).toBe(botSessionId);
        expect(yoloRewrittenTask.rule).toMatchObject({ type: 'daily', time: '07:30', timezone: 'Asia/Shanghai' });

        const yoloPause = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: yoloId, enabled: false },
        });
        expect(yoloPause.result.isError).toBeUndefined();
        expect(JSON.parse((yoloPause.result.content[0] as { text: string }).text).enabled).toBe(false);

        const yoloRun = await handler(authHeader, {
            tool: 'run_scheduled_task_now',
            sessionId,
            args: { taskId: yoloId },
        });
        expect(yoloRun.result.isError).toBeUndefined();
        expect(JSON.parse((yoloRun.result.content[0] as { text: string }).text)).toMatchObject({
            status: 'pending',
            boundSessionId: botSessionId,
        });

        const yoloDelete = await handler(authHeader, {
            tool: 'delete_scheduled_task',
            sessionId,
            args: { taskId: yoloId },
        });
        expect(yoloDelete.result.isError).toBeUndefined();
        expect(JSON.parse((yoloDelete.result.content[0] as { text: string }).text).deleted).toBe(true);

        // Cross-machine and undecryptable tasks still fail closed for list decryption, edit, delete, and run-now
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
        const listForeign = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId,
            args: { currentSessionOnly: false, taskId: foreignId },
        });
        expect(JSON.parse((listForeign.result.content[0] as { text: string }).text).tasks[0].title).toBeNull();
        expect((await handler(authHeader, { tool: 'schedule_task', sessionId, args: { taskId: foreignId, enabled: false } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'run_scheduled_task_now', sessionId, args: { taskId: foreignId } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'delete_scheduled_task', sessionId, args: { taskId: foreignId } })).result.isError).toBe(true);

        // Local-handler tasks also fail closed on list decryption, run-now, and delete
        const listLocal = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId,
            args: { taskId: localId },
        });
        expect(JSON.parse((listLocal.result.content[0] as { text: string }).text).tasks[0].title).toBeNull();
        expect((await handler(authHeader, { tool: 'run_scheduled_task_now', sessionId, args: { taskId: localId } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'delete_scheduled_task', sessionId, args: { taskId: localId } })).result.isError).toBe(true);

        // Same-machine undecryptable config fails closed on edit, run-now, and delete
        const corruptId = randomUUID();
        storedTasks.set(corruptId, {
            id: corruptId,
            machineId,
            rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
            encryptedConfig: 'corrupt-not-json',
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
        expect((await handler(authHeader, { tool: 'schedule_task', sessionId, args: { taskId: corruptId, enabled: false } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'run_scheduled_task_now', sessionId, args: { taskId: corruptId } })).result.isError).toBe(true);
        expect((await handler(authHeader, { tool: 'delete_scheduled_task', sessionId, args: { taskId: corruptId } })).result.isError).toBe(true);
    });

    it('preserves cross-session bindings on bindToCurrentSession=false, rejects contradictory binding flags, and defaults create permission to read-only', async () => {
        const { handler, storedTasks } = createHarness();

        // Contradictory flags rejected on create
        const badCreate = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: 'Contradictory',
                prompt: 'run',
                scheduleType: 'daily',
                time: '08:00',
                newChatEachRun: true,
                bindToCurrentSession: true,
            },
        });
        expect(badCreate.result.isError).toBe(true);

        // Omitted permissionMode defaults to read-only on create
        const created = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: {
                title: 'Default Perms',
                prompt: 'check',
                scheduleType: 'daily',
                time: '08:00',
            },
        });
        const createdTask = JSON.parse((created.result.content[0] as { text: string }).text);
        expect(createdTask.permissionMode).toBe('read-only');

        // Explicit taskId in list_scheduled_tasks defaults currentSessionOnly=false for cross-session inspection
        const inspectedById = await handler(authHeader, {
            tool: 'list_scheduled_tasks',
            sessionId: agySessionId,
            args: { taskId: createdTask.taskId },
        });
        const inspectedTasks = JSON.parse((inspectedById.result.content[0] as { text: string }).text).tasks;
        expect(inspectedTasks).toHaveLength(1);
        expect(inspectedTasks[0].title).toBe('Default Perms');

        // Cross-session update with bindToCurrentSession=false does NOT silently detach the bound session
        const crossUpdate = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId: agySessionId,
            args: { taskId: createdTask.taskId, title: 'Still Bound', bindToCurrentSession: false },
        });
        expect(crossUpdate.result.isError).toBeUndefined();
        const afterCross = JSON.parse((crossUpdate.result.content[0] as { text: string }).text);
        expect(afterCross.boundSessionId).toBe(sessionId);
        expect(afterCross.newChatEachRun).toBe(false);

        // Contradictory flags rejected on update
        const badUpdate = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: createdTask.taskId, newChatEachRun: true, bindToCurrentSession: true },
        });
        expect(badUpdate.result.isError).toBe(true);

        // Same-session { bindToCurrentSession: false, newChatEachRun: false } unbinds to dedicated chat
        const toDedicated = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: createdTask.taskId, bindToCurrentSession: false, newChatEachRun: false },
        });
        const dedicatedTask = JSON.parse((toDedicated.result.content[0] as { text: string }).text);
        expect(dedicatedTask.boundSessionId).toBeNull();
        expect(dedicatedTask.newChatEachRun).toBe(false);
        expect(storedTasks.get(createdTask.taskId)?.conversationSessionId).toBeNull();

        // { newChatEachRun: false, bindToCurrentSession: true } rebinds an unbound task to caller session
        const rebound = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: createdTask.taskId, newChatEachRun: false, bindToCurrentSession: true },
        });
        const reboundTask = JSON.parse((rebound.result.content[0] as { text: string }).text);
        expect(reboundTask.boundSessionId).toBe(sessionId);
        expect(reboundTask.newChatEachRun).toBe(false);
    });

    it('resets dedicated binding on agent/directory drift, clears stale provider model settings, validates cross-session Antigravity acceptEdits, and tolerates preserved recordBinding failure', async () => {
        const { handler, storedTasks, putBodies } = createHarness({
            recordBindingImpl: () => {
                throw new Error('non-fatal binding journal failure');
            },
        });

        // Dedicated-chat task (explicitConversationBinding=false) bound to a dedicated session
        const dedicatedId = randomUUID();
        storedTasks.set(dedicatedId, {
            id: dedicatedId,
            machineId,
            rule: { type: 'daily', time: '08:00', timezone: 'Asia/Shanghai' },
            encryptedConfig: Buffer.from(JSON.stringify({
                title: 'Dedicated Codex',
                prompt: 'check',
                directory: '/work/old',
                agent: 'codex',
                permissionMode: 'yolo',
                model: 'gpt-5-codex',
                effort: 'high',
                codexAccountProfileId: 'acct-1',
            })).toString('base64'),
            enabled: true,
            newChatEachRun: false,
            explicitConversationBinding: false,
            notificationPolicy: 'important',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 1,
            conversationSessionId: 'dedicated-session-old',
        });

        const switched = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: dedicatedId, agent: 'antigravity', directory: '/work/new' },
        });
        expect(switched.result.isError).toBeUndefined();
        expect(putBodies.at(-1)?.resetBinding).toBe(true);
        const savedAfterSwitch = storedTasks.get(dedicatedId)!;
        expect(savedAfterSwitch.conversationSessionId).toBeNull();
        expect(savedAfterSwitch.bindingVersion).toBe(2);
        const decodedConfig = JSON.parse(Buffer.from(savedAfterSwitch.encryptedConfig, 'base64').toString('utf8'));
        expect(decodedConfig.agent).toBe('antigravity');
        expect(decodedConfig.directory).toBe('/work/new');
        expect(decodedConfig.model).toBeUndefined();
        expect(decodedConfig.effort).toBeUndefined();
        expect(decodedConfig.codexAccountProfileId).toBeUndefined();

        // Cross-session Antigravity acceptEdits checks:
        // 1) Codex session editing an Antigravity-bound task to acceptEdits must fail
        const agyBoundId = randomUUID();
        storedTasks.set(agyBoundId, {
            id: agyBoundId,
            machineId,
            rule: { type: 'daily', time: '08:00', timezone: 'Asia/Shanghai' },
            encryptedConfig: Buffer.from(JSON.stringify({
                title: 'AGY Bot',
                prompt: 'run',
                directory: '/work/bot',
                agent: 'codex',
                permissionMode: 'yolo',
            })).toString('base64'),
            enabled: true,
            newChatEachRun: false,
            explicitConversationBinding: true,
            notificationPolicy: 'important',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: agySessionId,
        });
        const badCrossPerms = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: agyBoundId, permissionMode: 'acceptEdits' },
        });
        expect(badCrossPerms.result.isError).toBe(true);

        // 2) Preserved cross-session edit succeeds even if recordBinding throws after PUT commits
        const preservedEdit = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId,
            args: { taskId: agyBoundId, title: 'AGY Bot Renamed' },
        });
        expect(preservedEdit.result.isError).toBeUndefined();
        expect(JSON.parse((preservedEdit.result.content[0] as { text: string }).text).title).toBe('AGY Bot Renamed');

        // 3) Antigravity session rebinding an existing acceptEdits task must fail
        const codexEditTaskId = randomUUID();
        storedTasks.set(codexEditTaskId, {
            id: codexEditTaskId,
            machineId,
            rule: { type: 'daily', time: '08:00', timezone: 'Asia/Shanghai' },
            encryptedConfig: Buffer.from(JSON.stringify({
                title: 'Codex Edit Task',
                prompt: 'edit',
                directory: '/work/repo',
                agent: 'codex',
                permissionMode: 'acceptEdits',
            })).toString('base64'),
            enabled: true,
            newChatEachRun: false,
            explicitConversationBinding: true,
            notificationPolicy: 'important',
            version: 0,
            nextAt: 1000,
            createdAt: 1,
            updatedAt: 1,
            activeRunId: null,
            bindingVersion: 0,
            conversationSessionId: sessionId,
        });
        const badRebind = await handler(authHeader, {
            tool: 'schedule_task',
            sessionId: agySessionId,
            args: { taskId: codexEditTaskId, bindToCurrentSession: true },
        });
        expect(badRebind.result.isError).toBe(true);
    });
});
