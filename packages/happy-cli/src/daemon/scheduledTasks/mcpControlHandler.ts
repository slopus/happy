/** Daemon-side local handler for scheduled-task MCP tools (owns machine encryption & session bindings). */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
    ScheduleRuleSchema,
    ScheduledRunSchema,
    ScheduledTaskAgentSchema,
    ScheduledTaskConfigSchema,
    ScheduledTaskSchema,
    type ScheduleRule,
    type ScheduledTask,
    type ScheduledTaskAgent,
    type ScheduledTaskConfig,
} from '@slopus/happy-wire';
import type { TrackedSession } from '@/daemon/types';
import {
    DeleteScheduledTaskMcpInputSchema,
    ListScheduledTasksMcpInputSchema,
    RunScheduledTaskNowMcpInputSchema,
    ScheduleTaskMcpInputSchema,
    ScheduledTaskMcpLocalRequestSchema,
    scheduledTaskToolError,
    type ScheduleTaskMcpInput,
    type ScheduledTaskMcpLocalRequest,
} from './mcpTools';

export function scheduledTaskControlProof(token: string): string {
    return createHmac('sha256', token).update('paws-scheduled-tasks-mcp-v1').digest('hex');
}

export interface ScheduledTaskMcpDaemonDeps {
    serverUrl: string;
    token: string;
    machineId: string;
    encryptConfig: (config: ScheduledTaskConfig) => string;
    decryptConfig: (ciphertext: string) => unknown;
    findSession: (sessionId: string) => TrackedSession | undefined;
    recordBinding?: (taskId: string, bindingVersion: number, sessionId: string, config: ScheduledTaskConfig) => boolean;
    fetchImpl?: typeof fetch;
    now?: () => number;
}

function buildScheduleRule(input: ScheduleTaskMcpInput, existingRule: ScheduleRule | undefined, nowMs: number): ScheduleRule {
    const timezone = input.timezone
        ?? existingRule?.timezone
        ?? Intl.DateTimeFormat().resolvedOptions().timeZone
        ?? 'UTC';
    const type = input.scheduleType ?? existingRule?.type;
    if (!type) throw new Error('scheduleType is required when creating a task.');

    if (type === 'webhook') {
        return ScheduleRuleSchema.parse({ type: 'webhook', timezone });
    }
    if (type === 'interval') {
        const minutes = input.intervalMinutes
            ?? (existingRule?.type === 'interval'
                ? ('minutes' in existingRule ? existingRule.minutes : existingRule.hours * 60)
                : undefined);
        if (!minutes) throw new Error('intervalMinutes is required for interval schedules.');
        const keepAnchor = existingRule?.type === 'interval'
            && (('minutes' in existingRule ? existingRule.minutes : existingRule.hours * 60) === minutes)
            && existingRule.timezone === timezone;
        const anchor = keepAnchor ? existingRule.anchor : nowMs + minutes * 60_000;
        return ScheduleRuleSchema.parse({ type: 'interval', anchor, minutes, timezone });
    }
    if (type === 'daily') {
        const time = input.time ?? (existingRule?.type === 'daily' ? existingRule.time : undefined);
        if (!time) throw new Error('time (HH:mm) is required for daily schedules.');
        return ScheduleRuleSchema.parse({ type: 'daily', time, timezone });
    }
    if (type === 'weekly') {
        const time = input.time ?? (existingRule?.type === 'weekly' ? existingRule.time : undefined);
        const weekdays = input.weekdays ?? (existingRule?.type === 'weekly' ? existingRule.weekdays : undefined);
        if (!time || !weekdays?.length) throw new Error('time (HH:mm) and weekdays (0..6) are required for weekly schedules.');
        return ScheduleRuleSchema.parse({ type: 'weekly', time, weekdays, timezone });
    }
    // once
    const at = input.runAt
        ? Date.parse(input.runAt)
        : (existingRule?.type === 'once' ? existingRule.at : Number.NaN);
    if (!Number.isFinite(at)) throw new Error('runAt must be a valid ISO-8601 date-time with offset (e.g. 2026-12-11T17:00:00+08:00).');
    return ScheduleRuleSchema.parse({ type: 'once', at, timezone });
}

function resolveSessionAgent(session: TrackedSession | undefined, requested?: ScheduledTaskAgent): ScheduledTaskAgent {
    const flavor = session?.happySessionMetadataFromLocalWebhook?.flavor;
    if (requested) return requested;
    if (flavor !== undefined) {
        const parsed = ScheduledTaskAgentSchema.safeParse(flavor);
        if (!parsed.success) {
            throw new Error(`Session flavor "${String(flavor)}" is not supported for scheduled tasks (only codex, claude, and antigravity are supported).`);
        }
        return parsed.data;
    }
    return 'codex';
}

export function createScheduledTaskMcpControlHandler(deps: ScheduledTaskMcpDaemonDeps) {
    const expected = Buffer.from('PawsSchedule ' + scheduledTaskControlProof(deps.token));
    const fetchFn = deps.fetchImpl ?? fetch;
    const now = deps.now ?? Date.now;
    const base = deps.serverUrl.replace(/\/+$/, '');

    async function api(path: string, method = 'GET', body?: unknown): Promise<any> {
        const response = await fetchFn(`${base}/v1/scheduled-tasks${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${deps.token}`,
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(15_000),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            const msg = typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`;
            throw new Error(`Scheduled task server request failed (${msg})`);
        }
        return data;
    }

    function decryptTaskConfig(task: ScheduledTask): ScheduledTaskConfig | null {
        try {
            const raw = deps.decryptConfig(task.encryptedConfig);
            const parsed = ScheduledTaskConfigSchema.safeParse(raw);
            return parsed.success ? parsed.data : null;
        } catch {
            return null;
        }
    }

    function summarize(task: ScheduledTask, config: ScheduledTaskConfig | null) {
        return {
            taskId: task.id,
            title: config?.title ?? null,
            // Intentionally omit full decrypted prompt body from MCP summaries to avoid cross-task secret exposure.
            directory: config?.directory ?? null,
            agent: config?.agent ?? null,
            permissionMode: config?.permissionMode ?? null,
            machineId: task.machineId,
            enabled: task.enabled,
            rule: task.rule,
            nextAt: task.nextAt ? new Date(task.nextAt).toISOString() : null,
            newChatEachRun: task.newChatEachRun,
            silentWhenNoop: Boolean(config?.silentWhenNoop),
            boundSessionId: task.conversationSessionId,
            activeRunId: task.activeRunId,
            lastRunStatus: task.lastRunStatus ?? null,
            lastRunAt: task.lastRunAt ? new Date(task.lastRunAt).toISOString() : null,
            lastRunError: task.lastRunError ?? null,
            runCount: task.runCount ?? 0,
            webhookEnabled: Boolean(task.webhookEnabled),
            queuedRunCount: task.queuedRunCount ?? 0,
        };
    }

    function assertMachineTaskManageable(existing: ScheduledTask, action: string): ScheduledTaskConfig {
        if (existing.executionKind === 'local-handler') {
            throw new Error(`Registered local-program tasks cannot be ${action} via MCP. Manage them in Scheduled Tasks settings.`);
        }
        if (existing.machineId !== deps.machineId) {
            throw new Error(`Scheduled tasks belonging to another machine cannot be ${action} via MCP. Manage them in Paws Scheduled Tasks settings.`);
        }
        const existingCfg = decryptTaskConfig(existing);
        if (!existingCfg) {
            throw new Error(`Could not verify scheduled task configuration; manage this task in Paws Scheduled Tasks settings.`);
        }
        return existingCfg;
    }

    async function execute(req: ScheduledTaskMcpLocalRequest): Promise<CallToolResult> {
        if (req.tool === 'list_scheduled_tasks') {
            const args = ListScheduledTasksMcpInputSchema.parse(req.args);
            const currentSessionOnly = args.currentSessionOnly ?? !args.taskId;
            const raw = await api('?protocol=2');
            const tasks = ScheduledTaskSchema.array().parse(raw.tasks);
            const filtered = tasks.filter(task =>
                (!args.taskId || task.id === args.taskId)
                && (!currentSessionOnly || task.conversationSessionId === req.sessionId),
            );
            // Decrypt metadata-only summaries (prompts are still omitted by summarize()) for manageable tasks on this machine.
            const items = filtered.map(task => summarize(
                task,
                task.machineId === deps.machineId && task.executionKind !== 'local-handler'
                    ? decryptTaskConfig(task)
                    : null,
            ));
            return { content: [{ type: 'text', text: JSON.stringify({ tasks: items }, null, 2) }] };
        }

        if (req.tool === 'delete_scheduled_task') {
            const args = DeleteScheduledTaskMcpInputSchema.parse(req.args);
            const raw = await api('?protocol=2');
            const tasks = ScheduledTaskSchema.array().parse(raw.tasks);
            const existing = tasks.find(t => t.id === args.taskId);
            if (!existing) throw new Error(`Scheduled task not found: ${args.taskId}`);
            assertMachineTaskManageable(existing, 'deleted');
            await api(`/${existing.id}`, 'DELETE', { expectedVersion: existing.version });
            return { content: [{ type: 'text', text: JSON.stringify({ taskId: existing.id, deleted: true }) }] };
        }

        if (req.tool === 'run_scheduled_task_now') {
            const args = RunScheduledTaskNowMcpInputSchema.parse(req.args);
            const raw = await api('?protocol=2');
            const tasks = ScheduledTaskSchema.array().parse(raw.tasks);
            const existing = tasks.find(t => t.id === args.taskId);
            if (!existing) throw new Error(`Scheduled task not found: ${args.taskId}`);
            assertMachineTaskManageable(existing, 'triggered');
            if (existing.rule.type === 'webhook') {
                throw new Error('Webhook tasks run when their webhook URL receives an HTTP request.');
            }
            const res = await api(`/${existing.id}/run`, 'POST', {
                requestId: randomUUID(),
                ...(existing.conversationSessionId ? { expectedConversationSessionId: existing.conversationSessionId } : {}),
                expectedVersion: existing.version,
            });
            const run = ScheduledRunSchema.parse(res.run);
            return {
                content: [{
                    type: 'text',
                    text: JSON.stringify({
                        taskId: existing.id,
                        runId: run.id,
                        status: run.status,
                        boundSessionId: existing.conversationSessionId,
                    }, null, 2),
                }],
            };
        }

        // schedule_task (create or update)
        const args = ScheduleTaskMcpInputSchema.parse(req.args);
        const session = deps.findSession(req.sessionId);
        const sessionMeta = session?.happySessionMetadataFromLocalWebhook;
        const allTasks = ScheduledTaskSchema.array().parse((await api('?protocol=2')).tasks);
        const existing = args.taskId ? allTasks.find(t => t.id === args.taskId) : undefined;
        if (args.taskId && !existing) throw new Error(`Scheduled task not found: ${args.taskId}`);
        const existingConfig = existing ? assertMachineTaskManageable(existing, 'modified') : null;

        const prompt = args.prompt ?? existingConfig?.prompt;
        if (!prompt) throw new Error('prompt is required when creating a scheduled task.');

        const derivedTitle = (prompt.split('\n')[0]?.trim() ?? '').slice(0, 80) || 'Scheduled task';
        const title = args.title ?? existingConfig?.title ?? derivedTitle;
        const directory = args.directory ?? existingConfig?.directory ?? req.directory ?? sessionMeta?.path;
        if (!directory) throw new Error('directory is required when no active session directory is available.');

        const agent = args.agent ?? existingConfig?.agent ?? resolveSessionAgent(session, req.agent);
        const rule = buildScheduleRule(args, existing?.rule, now());
        const isWebhook = rule.type === 'webhook';

        if (args.newChatEachRun === true && args.bindToCurrentSession === true) {
            throw new Error('Cannot set both newChatEachRun=true and bindToCurrentSession=true.');
        }

        let newChatEachRun: boolean;
        let conversationSessionId: string | null | undefined;
        if (existing) {
            if (args.newChatEachRun === true) {
                newChatEachRun = true;
                conversationSessionId = null;
            } else if (args.bindToCurrentSession === true) {
                newChatEachRun = false;
                conversationSessionId = req.sessionId;
            } else if (args.bindToCurrentSession === false && existing.conversationSessionId === req.sessionId) {
                // Only unbind when the task is currently bound to this session; never silently detach another session's task.
                newChatEachRun = args.newChatEachRun === false ? false : true;
                conversationSessionId = null;
            } else if (args.newChatEachRun === false) {
                newChatEachRun = false;
                conversationSessionId = undefined;
            } else {
                // Omit conversationSessionId on ordinary edits (including cross-session bindToCurrentSession=false)
                // so the server preserves dedicated vs explicit binding semantics.
                newChatEachRun = existing.newChatEachRun;
                conversationSessionId = undefined;
            }
        } else {
            const bind = args.bindToCurrentSession ?? (args.newChatEachRun === true ? false : !isWebhook);
            newChatEachRun = args.newChatEachRun ?? !bind;
            conversationSessionId = !newChatEachRun && bind ? req.sessionId : null;
        }

        if (conversationSessionId === req.sessionId) {
            if (!session) {
                throw new Error('Cannot bind to the current session because this daemon is not tracking its local encryption key.');
            }
            if (sessionMeta?.application) {
                throw new Error('Application-bound sessions cannot be bound to scheduled tasks.');
            }
            if (!ScheduledTaskAgentSchema.safeParse(sessionMeta?.flavor).success) {
                throw new Error(`Cannot bind scheduled task to unsupported or unknown session flavor "${String(sessionMeta?.flavor ?? 'unknown')}".`);
            }
        }

        const shouldResetDedicatedBinding = Boolean(
            existing
            && existingConfig
            && !existing.explicitConversationBinding
            && !newChatEachRun
            && conversationSessionId === undefined
            && existing.conversationSessionId
            && (agent !== existingConfig.agent || directory !== existingConfig.directory),
        );

        // This tier cannot run unattended on Antigravity. Reject it before
        // saving instead of promising edits and delivering an approval prompt.
        // Existing tasks must still be pausable without changing their policy.
        const permissionMode = args.permissionMode ?? existingConfig?.permissionMode ?? 'read-only';
        const boundId = shouldResetDedicatedBinding
            ? null
            : (conversationSessionId === undefined ? existing?.conversationSessionId : conversationSessionId);
        const boundSession = boundId ? deps.findSession(boundId) : undefined;
        const executionAgent = boundSession?.happySessionMetadataFromLocalWebhook?.flavor ?? agent;
        if (permissionMode === 'acceptEdits' && (agent === 'antigravity' || executionAgent === 'antigravity')
            && (!existing || args.permissionMode !== undefined || args.agent !== undefined || conversationSessionId !== undefined)) {
            throw new Error('Antigravity does not support acceptEdits. Use yolo for unattended full access, default for interactive approvals, or read-only for inspection.');
        }

        const agentChanged = Boolean(existing && existingConfig && agent !== existingConfig.agent);
        const silentWhenNoop = args.silentWhenNoop ?? existingConfig?.silentWhenNoop;
        const config = ScheduledTaskConfigSchema.parse({
            title,
            prompt,
            directory,
            agent,
            permissionMode,
            ...(existing
                ? (!agentChanged && existingConfig?.model ? { model: existingConfig.model } : {})
                : (req.model ? { model: req.model } : {})),
            ...(!agentChanged && existingConfig?.effort ? { effort: existingConfig.effort } : {}),
            ...(!agentChanged && existingConfig?.codexAccountProfileId ? { codexAccountProfileId: existingConfig.codexAccountProfileId } : {}),
            ...(silentWhenNoop ? { silentWhenNoop: true } : {}),
        });

        const taskId = existing?.id ?? randomUUID();
        const encryptedConfig = deps.encryptConfig(config);
        const enabled = args.enabled ?? existing?.enabled ?? true;

        const savedRes = await api(`/${taskId}`, 'PUT', {
            id: taskId,
            machineId: deps.machineId,
            rule,
            encryptedConfig,
            enabled,
            newChatEachRun,
            notificationPolicy: existing?.notificationPolicy ?? 'important',
            ...(conversationSessionId !== undefined ? { conversationSessionId } : {}),
            ...(shouldResetDedicatedBinding ? { resetBinding: true } : {}),
            expectedVersion: existing?.version ?? -1,
        });
        const savedTask = ScheduledTaskSchema.parse(savedRes.task);

        if (savedTask.conversationSessionId && !savedTask.newChatEachRun) {
            if (conversationSessionId === undefined) {
                try {
                    deps.recordBinding?.(savedTask.id, savedTask.bindingVersion, savedTask.conversationSessionId, config);
                } catch {
                    // Preserved cross-session bindings already committed on server; runner resolves persisted metadata on execution.
                }
            } else {
                deps.recordBinding?.(savedTask.id, savedTask.bindingVersion, savedTask.conversationSessionId, config);
            }
        }

        let webhookEndpointPath: string | undefined;
        let finalWebhookEnabled = savedTask.webhookEnabled;
        if (isWebhook) {
            // Initialize webhook credentials only on brand-new creation or conversion from a non-webhook rule;
            // never silently re-enable a webhook that the user explicitly disabled in Settings when resuming a task.
            const convertingToWebhook = Boolean(existing && existing.rule.type !== 'webhook');
            const needsInitialization = enabled && (!existing || (convertingToWebhook && !existing.webhookEnabled));
            const shouldConfigureWebhook = needsInitialization || args.webhookFilters !== undefined;
            if (shouldConfigureWebhook) {
                const webhookRes = await api(`/${savedTask.id}/webhook`, 'POST', {
                    ...(needsInitialization ? { enabled: true } : {}),
                    rotate: false,
                    ...(args.webhookFilters !== undefined ? { filters: args.webhookFilters } : {}),
                    expectedVersion: savedTask.version,
                    expectedConversationSessionId: savedTask.conversationSessionId,
                });
                finalWebhookEnabled = Boolean(webhookRes?.enabled ?? existing?.webhookEnabled ?? false);
                if (typeof webhookRes?.hookPath === 'string') {
                    webhookEndpointPath = webhookRes.hookPath;
                } else {
                    webhookEndpointPath = `/v1/hooks/${savedTask.id}`;
                }
            } else {
                webhookEndpointPath = `/v1/hooks/${savedTask.id}`;
            }
        }

        // Never place one-time webhook bearer tokens into LLM chat transcripts; direct the user to Paws Settings UI.
        const summary = {
            ...summarize({ ...savedTask, webhookEnabled: finalWebhookEnabled }, config),
            ...(webhookEndpointPath ? {
                webhookEndpointPath,
                webhookCredentialNote: 'Webhook bearer credentials are managed in Paws Scheduled Tasks settings (rotate or copy from the trusted UI).',
            } : {}),
        };
        return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }

    return async (authorization: string | undefined, body: unknown) => {
        const measured = Buffer.from(authorization ?? '');
        if (measured.length !== expected.length || !timingSafeEqual(measured, expected)) {
            return { status: 401, result: scheduledTaskToolError(new Error('Scheduled task control authentication failed')) };
        }
        try {
            const parsed = ScheduledTaskMcpLocalRequestSchema.parse(body);
            return { status: 200, result: await execute(parsed) };
        } catch (error) {
            return { status: 200, result: scheduledTaskToolError(error) };
        }
    };
}
