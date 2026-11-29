/** Account-isolated durable plans/runs in a reserved KV namespace; all mutations are serializable. */
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { allocateUserSeqBatch } from '@/storage/seq';
import { isRetryableTransactionConflict } from '@/storage/transactionConflict';
import { ConversationWriteError, lockConversationRows } from '@/app/session/conversationWriteFence';
import { SCHEDULED_STARTUP_TIMEOUT_MS, SCHEDULED_EXECUTION_TIMEOUT_MS } from './deadlines';
import { SCHEDULED_TASK_PREFIX, SCHEDULED_RUN_AUDIT_LIMIT, TaskWebhookInputSchema, ScheduledTaskInputSchema, ScheduledRunReportSchema, nextScheduledAt, isScheduledRunTerminal,
    type ScheduledTask, type ScheduledTaskInput, type ScheduledRun, type ScheduledRunReport, type ScheduledRunClaim } from '@slopus/happy-wire';

type Tx = Prisma.TransactionClient;
type StoredTask = ScheduledTask & { deleted?: boolean };
type Row = { key: string; value: Uint8Array | null; version: number };
export interface ScheduledTaskChange { accountId: string; task: StoredTask; run?: ScheduledRun }
export class ScheduledTaskError extends Error {
    constructor(public readonly code: string, public readonly status = 409) { super(code); }
}
const webhookKey = (id: string) => `${SCHEDULED_TASK_PREFIX}webhook:${id}`;
const credentialHash = (token: string) => createHash('sha256').update(token).digest('hex');
const taskKey = (id: string) => `${SCHEDULED_TASK_PREFIX}task:${id}`;
const runPrefix = (id: string) => `${SCHEDULED_TASK_PREFIX}run:${id}:`;
const runKey = (taskId: string, id: string) => runPrefix(taskId) + id;
const decode = <T>(row: Row | null): T | null => row?.value ? JSON.parse(new TextDecoder().decode(row.value)) as T : null;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** Switch enrollment must not silently disable a previously bound schedule.
 * Read the same durable task/run identities used by delivery, inside enrollment's
 * serializable transaction. New bindings are gated by report() below. */
export async function assertConversationFenceScheduleCompatible(tx: Tx, accountId: string, sessionIds: Set<string>) {
    const tasks = await tx.userKVStore.findMany({ where: { accountId, key: { startsWith: SCHEDULED_TASK_PREFIX + 'task:' }, value: { not: null } } });
    for (const row of tasks) {
        const task = decode<StoredTask>(row);
        if (!task || task.deleted) continue;
        if (task.conversationSessionId && sessionIds.has(task.conversationSessionId)) throw new ConversationWriteError(409, 'conversation-write-fence-scheduled-task-bound');
        if (!task.activeRunId) continue;
        const run = decode<ScheduledRun>(await tx.userKVStore.findUnique({ where: { accountId_key: { accountId, key: runKey(task.id, task.activeRunId) } } }));
        if (run && !isScheduledRunTerminal(run.status) && [run.sessionId, run.conversationSessionId].some(id => id && sessionIds.has(id))) {
            throw new ConversationWriteError(409, 'conversation-write-fence-scheduled-task-bound');
        }
    }
}

// Keep arbitrary receipt messages out of the longer-lived audit trail.
const auditReasons = new Set([
    'binding-unavailable', 'configuration-invalid', 'delivery-uncertain', 'execution-timeout', 'input-rejected',
    'journal-unavailable', 'local-handler-failed', 'local-handler-interrupted', 'local-handler-not-registered',
    'previous-run-active', 'processor-startup-failed', 'startup-deadline-exceeded', 'task-paused', 'tracking-ended',
]);
function recordRunTransition(previous: ScheduledRun, next: ScheduledRun): ScheduledRun {
    if (previous.status === next.status && previous.reason === next.reason) return next;
    const history = previous.audit ?? [];
    const retained = history.length >= SCHEDULED_RUN_AUDIT_LIMIT
        ? [history[0], ...history.slice(-(SCHEDULED_RUN_AUDIT_LIMIT - 2))]
        : history;
    const event = { at: next.updatedAt, status: next.status, reason: next.reason && auditReasons.has(next.reason) ? next.reason : null };
    return { ...next, audit: [...retained, event] };
}

/** Forget only this active run's dedicated conversation, preserving all history. */
function detachRunConversation(task: StoredTask, run: ScheduledRun): void {
    const sessionId = run.sessionId ?? run.conversationSessionId;
    if (!run.newChatEachRun && task.activeRunId === run.id && task.bindingVersion === run.bindingVersion
        && sessionId && task.conversationSessionId === sessionId) {
        task.conversationSessionId = null;
        task.bindingVersion++;
    }
}

export interface ScheduledMessageCreated { accountId: string; sessionId: string; userSeq: number; message: { id: string; seq: number; localId: string | null; content: { t: 'encrypted'; c: string }; createdAt: Date; updatedAt: Date } }
export function createScheduledTaskStore(database: PrismaClient, options: { now?: () => number; onMessage?: (created: ScheduledMessageCreated) => void } = {}) {
    const now = options.now ?? Date.now;
    const listeners = new Set<(change: ScheduledTaskChange) => void>();
    const emit = (change: ScheduledTaskChange) => { for (const listener of listeners) listener(change); };
    const read = (tx: Tx, accountId: string, key: string) => tx.userKVStore.findUnique({ where: { accountId_key: { accountId, key } } });
    const rows = (tx: Tx, accountId: string, prefix: string) => tx.userKVStore.findMany({ where: { accountId, key: { startsWith: prefix }, value: { not: null } } });
    async function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; ; attempt++) {
            try { return await database.$transaction(fn, { isolationLevel: 'Serializable', timeout: 10000, maxWait: 10000 }); }
            catch (error) {
                if (attempt < 3 && (isRetryableTransactionConflict(error) || error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) continue;
                throw error;
            }
        }
    }
    async function write(tx: Tx, accountId: string, key: string, value: unknown, row: Row | null) {
        if (!row) await tx.userKVStore.create({ data: { accountId, key, value: bytes(value) } });
        else {
            const result = await tx.userKVStore.updateMany({ where: { accountId, key, version: row.version }, data: { value: bytes(value), version: { increment: 1 } } });
            if (result.count !== 1) throw new ScheduledTaskError('version-conflict');
        }
    }
    async function readTask(tx: Tx, accountId: string, id: string) {
        const row = await read(tx, accountId, taskKey(id));
        const task = decode<StoredTask>(row);
        if (!task) throw new ScheduledTaskError('task-not-found', 404);
        return { row: row!, task };
    }
    async function readRun(tx: Tx, accountId: string, taskId: string, id: string) {
        const row = await read(tx, accountId, runKey(taskId, id));
        const run = decode<ScheduledRun>(row);
        if (!run) throw new ScheduledTaskError('run-not-found', 404);
        return { row: row!, run };
    }
    async function prune(tx: Tx, accountId: string, taskId: string) {
        const history = (await rows(tx, accountId, runPrefix(taskId))).map(row => ({ row, run: decode<ScheduledRun>(row)! }))
            .filter(item => isScheduledRunTerminal(item.run.status) && !item.run.webhookInput).sort((a, b) => b.run.createdAt - a.run.createdAt || b.row.key.localeCompare(a.row.key));
        const discarded = history.slice(100).map(item => item.row.key);
        if (discarded.length) await tx.userKVStore.deleteMany({ where: { accountId, key: { in: discarded } } });
    }
    async function createRun(tx: Tx, accountId: string, task: StoredTask, scheduledAt: number, trigger: NonNullable<ScheduledRun['trigger']>): Promise<ScheduledRun> {
        const instant = now();
        const run: ScheduledRun = { id: randomUUID(), taskId: task.id, machineId: task.machineId, scheduledAt, createdAt: instant, updatedAt: instant,
            trigger, audit: [{ at: instant, status: 'pending', reason: null }],
            status: 'pending', executionKind: task.executionKind, encryptedConfig: task.encryptedConfig, newChatEachRun: task.newChatEachRun, bindingVersion: task.bindingVersion,
            notificationPolicy: task.notificationPolicy, claimId: null, sessionId: null, turnId: null,
            startedAt: null, finishedAt: null, reason: null, missedUntil: null, deadlineAt: null,
            conversationSessionId: task.newChatEachRun ? null : task.conversationSessionId, reportSequence: 0 };
        await write(tx, accountId, runKey(task.id, run.id), run, null);
        await prune(tx, accountId, task.id);
        return run;
    }
    async function cancelPending(tx: Tx, accountId: string, task: StoredTask, preserveWebhook = false) {
        if (!task.activeRunId) return;
        const { row, run } = await readRun(tx, accountId, task.id, task.activeRunId);
        if (run.status !== 'pending' || (preserveWebhook && run.webhookInput)) return;
        const instant = now();
        await write(tx, accountId, row.key, recordRunTransition(run, {
            ...run, status: 'cancelled', reason: 'task-paused', finishedAt: instant, updatedAt: instant,
        }), row);
        task.activeRunId = null;
        await prune(tx, accountId, task.id);
    }
    return {
        async webhookStatus(accountId: string, taskId: string): Promise<{ enabled: boolean }> {
            const { task } = await readTask(database, accountId, taskId);
            if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
            const credential = decode<{ enabled: boolean }>(await read(database, accountId, webhookKey(taskId)));
            return { enabled: credential?.enabled ?? false };
        },
        async configureWebhook(accountId: string, taskId: string, enabled: boolean): Promise<{ token?: string }> {
            const token = enabled ? `${Buffer.from(accountId).toString('base64url')}.${randomBytes(32).toString('base64url')}` : undefined;
            const task = await transaction(async tx => {
                const { task } = await readTask(tx, accountId, taskId);
                if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
                const key = webhookKey(taskId);
                await write(tx, accountId, key, { enabled, hash: token ? credentialHash(token) : null }, await read(tx, accountId, key));
                return task;
            });
            emit({ accountId, task });
            return token ? { token } : {};
        },
        async webhookSnapshot(accountId: string, taskId: string) {
            const { task } = await readTask(database, accountId, taskId);
            if (task.deleted) throw new ScheduledTaskError('webhook-unauthorized', 401);
            const runs = (await rows(database, accountId, runPrefix(taskId))).map(row => decode<ScheduledRun>(row)!)
                .filter(run => run.webhookRequestId).map(run => ({ runId: run.id, requestId: run.webhookRequestId!, status: run.status, reason: run.reason, updatedAt: run.updatedAt }));
            return { activeRunId: task.activeRunId, runs };
        },
        async webhookOwner(taskId: string, token: string): Promise<string> {
            const parts = token.match(/^([A-Za-z0-9_-]{2,267})\.([A-Za-z0-9_-]{43})$/);
            if (!parts) throw new ScheduledTaskError('webhook-unauthorized', 401);
            const accountId = Buffer.from(parts[1], 'base64url').toString('utf8');
            if (!accountId || accountId.length > 200 || Buffer.from(accountId).toString('base64url') !== parts[1]) throw new ScheduledTaskError('webhook-unauthorized', 401);
            // The public account hint routes an indexed read; only the random secret authenticates.
            const credential = decode<{ enabled: boolean; hash: string }>(await read(database, accountId, webhookKey(taskId)));
            if (!credential?.enabled || credential.hash !== credentialHash(token)) throw new ScheduledTaskError('webhook-unauthorized', 401);
            const task = decode<StoredTask>(await read(database, accountId, taskKey(taskId)));
            if (!task || task.deleted) throw new ScheduledTaskError('webhook-unauthorized', 401);
            return accountId;
        },
        onChange(listener: (change: ScheduledTaskChange) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        async list(accountId: string): Promise<ScheduledTask[]> {
            return (await rows(database, accountId, SCHEDULED_TASK_PREFIX + 'task:')).map(row => decode<StoredTask>(row)!).filter(task => !task.deleted);
        },
        async restore(): Promise<Array<{ accountId: string; task: StoredTask; run?: ScheduledRun }>> {
            const all = await database.userKVStore.findMany({ where: { key: { startsWith: SCHEDULED_TASK_PREFIX + 'task:' }, value: { not: null } } });
            const result: Array<ScheduledTaskChange> = [];
            for (const row of all) {
                const task = decode<StoredTask>(row)!;
                const active = task.activeRunId ? decode<ScheduledRun>(await read(database, row.accountId, runKey(task.id, task.activeRunId))) : null;
                result.push({ accountId: row.accountId, task, ...(active ? { run: active } : {}) });
            }
            return result;
        },
        async history(accountId: string, taskId: string): Promise<ScheduledRun[]> {
            await readTask(database, accountId, taskId);
            return (await rows(database, accountId, runPrefix(taskId))).map(row => decode<ScheduledRun>(row)!).sort((a, b) => b.createdAt - a.createdAt);
        },
        async save(accountId: string, raw: ScheduledTaskInput, expectedVersion: number, resetBinding = false): Promise<ScheduledTask> {
            const input = ScheduledTaskInputSchema.parse(raw);
            const task = await transaction(async tx => {
                if (!await tx.machine.findFirst({ where: { id: input.machineId, accountId } })) throw new ScheduledTaskError('machine-not-found', 404);
                const row = await read(tx, accountId, taskKey(input.id));
                const previous = decode<StoredTask>(row);
                // Older clients omit this field even when they merely pause a registered program.
                const executionKind = input.executionKind ?? previous?.executionKind;
                if (executionKind === 'local-handler' && !input.newChatEachRun) throw new ScheduledTaskError('local-handler-requires-independent-runs', 400);
                if (row && expectedVersion === -1 && previous && Object.entries(input).every(([key, value]) => JSON.stringify(previous[key as keyof StoredTask]) === JSON.stringify(value))) return previous;
                if ((row?.version ?? -1) !== expectedVersion || previous?.deleted) throw new ScheduledTaskError('version-conflict');
                if (!previous && (await rows(tx, accountId, SCHEDULED_TASK_PREFIX + 'task:')).filter(r => !decode<StoredTask>(r)!.deleted).length >= 100) throw new ScheduledTaskError('task-limit', 429);
                if (previous?.activeRunId && (resetBinding || input.machineId !== previous.machineId)) throw new ScheduledTaskError('task-busy');
                if (previous && input.machineId !== previous.machineId && !resetBinding) throw new ScheduledTaskError('binding-reset-required');
                if (input.rule.type === 'once' && input.rule.at <= now() && (input.enabled || !previous)) throw new ScheduledTaskError('time-must-be-future', 400);
                const next: StoredTask = { ...input, executionKind, version: (row?.version ?? -1) + 1, createdAt: previous?.createdAt ?? now(), updatedAt: now(),
                    nextAt: input.enabled ? nextScheduledAt(input.rule, now()) : null, activeRunId: previous?.activeRunId ?? null,
                    conversationSessionId: resetBinding ? null : previous?.conversationSessionId ?? null,
                    bindingVersion: (previous?.bindingVersion ?? 0) + (resetBinding ? 1 : 0) };
                if (!input.enabled) await cancelPending(tx, accountId, next, true);
                await write(tx, accountId, taskKey(input.id), next, row);
                return next;
            });
            emit({ accountId, task }); return task;
        },
        async remove(accountId: string, id: string, version: number): Promise<void> {
            const task = await transaction(async tx => {
                const { row, task } = await readTask(tx, accountId, id);
                if (row.version !== version) throw new ScheduledTaskError('version-conflict');
                await cancelPending(tx, accountId, task);
                const credentialKey = webhookKey(id);
                await write(tx, accountId, credentialKey, { enabled: false, hash: null }, await read(tx, accountId, credentialKey));
                const next = { ...task, deleted: true, enabled: false, nextAt: null, updatedAt: now(), version: row.version + 1 };
                await write(tx, accountId, row.key, next, row); return next;
            });
            emit({ accountId, task });
        },
        async due(accountId: string, id: string, at: number): Promise<ScheduledRun | null> {
            const change = await transaction(async tx => {
                const { row, task } = await readTask(tx, accountId, id);
                if (task.deleted || !task.enabled || task.nextAt === null || task.nextAt > at) return null;
                const scheduledAt = task.nextAt;
                task.nextAt = nextScheduledAt(task.rule, at); task.enabled = task.nextAt !== null;
                task.version = row.version + 1; task.updatedAt = now();
                let run: ScheduledRun;
                if (task.activeRunId) {
                    const active = await readRun(tx, accountId, id, task.activeRunId);
                    if (active.run.status === 'pending') {
                        run = { ...active.run, missedUntil: at, updatedAt: now() };
                        await write(tx, accountId, active.row.key, run, active.row);
                    } else {
                        const pending = await createRun(tx, accountId, task, scheduledAt, 'schedule');
                        const instant = now();
                        run = recordRunTransition(pending, {
                            ...pending, status: 'skipped', reason: 'previous-run-active', finishedAt: instant, updatedAt: instant,
                        });
                        const added = await read(tx, accountId, runKey(id, run.id));
                        await write(tx, accountId, runKey(id, run.id), run, added);
                        await prune(tx, accountId, id);
                    }
                } else {
                    run = await createRun(tx, accountId, task, scheduledAt, 'schedule');
                    if (at > scheduledAt + 1000) run.missedUntil = at;
                    if (run.missedUntil) await write(tx, accountId, runKey(id, run.id), run, await read(tx, accountId, runKey(id, run.id)));
                    task.activeRunId = run.id;
                }
                await write(tx, accountId, row.key, task, row);
                return { accountId, task, run };
            });
            if (change) emit(change); return change?.run ?? null;
        },
        async runNow(accountId: string, taskId: string, requestId: string, webhook?: { token: string; input: NonNullable<ScheduledRun['webhookInput']> }): Promise<ScheduledRun> {
            if (webhook) webhook = { ...webhook, input: TaskWebhookInputSchema.parse(webhook.input) };
            const change = await transaction(async tx => {
                const { row, task } = await readTask(tx, accountId, taskId);
                if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
                if (webhook) {
                    const credential = decode<{ hash: string; enabled: boolean }>(await read(tx, accountId, webhookKey(taskId)));
                    if (!credential?.enabled || credential.hash !== credentialHash(webhook.token)) throw new ScheduledTaskError('webhook-unauthorized', 401);
                }
                const requestKey = `${SCHEDULED_TASK_PREFIX}${webhook ? 'webhook-request' : 'request'}:${taskId}:${requestId}`;
                const fingerprint = webhook ? createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(webhook.input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))).digest('hex') : null;
                const priorRequest = decode<{ runId: string; fingerprint?: string | null }>(await read(tx, accountId, requestKey));
                if (priorRequest && webhook && priorRequest.fingerprint !== fingerprint) throw new ScheduledTaskError('idempotency-conflict');
                if (priorRequest) return { accountId, task, run: (await readRun(tx, accountId, taskId, priorRequest.runId)).run, changed: false };
                const existing = decode<ScheduledRun>(await read(tx, accountId, runKey(taskId, requestId)));
                if (existing && !webhook) return { accountId, task, run: existing, changed: false };
                if (task.activeRunId) {
                    if (webhook) throw new ScheduledTaskError('task-busy');
                    await write(tx, accountId, requestKey, { runId: task.activeRunId }, null);
                    return { accountId, task, run: (await readRun(tx, accountId, taskId, task.activeRunId)).run, changed: false };
                }
                if (webhook) {
                    const receipts = await rows(tx, accountId, `${SCHEDULED_TASK_PREFIX}webhook-request:${taskId}:`);
                    if (receipts.length >= 1000) throw new ScheduledTaskError('webhook-history-limit', 429);
                    const recent = receipts.map(row => decode<{ createdAt: number }>(row)!)
                        .filter(receipt => receipt.createdAt > now() - 60_000);
                    if (recent.length >= 10) throw new ScheduledTaskError('webhook-rate-limit', 429);
                }
                const run = await createRun(tx, accountId, task, now(), webhook ? 'webhook' : 'manual');
                if (webhook) {
                    run.webhookInput = webhook.input;
                    run.webhookRequestId = requestId;
                    await write(tx, accountId, runKey(taskId, run.id), run, await read(tx, accountId, runKey(taskId, run.id)));
                }
                await write(tx, accountId, requestKey, { runId: run.id, fingerprint, createdAt: now() }, null);
                task.activeRunId = run.id; task.version = row.version + 1; task.updatedAt = now();
                await write(tx, accountId, row.key, task, row);
                return { accountId, task, run, changed: true };
            });
            if (change.changed) emit(change); return change.run;
        },
        async claim(accountId: string, machineId: string, taskWebhookProtocol?: 1, localHandlerProtocol?: 1, maxNewClaims = Number.MAX_SAFE_INTEGER): Promise<ScheduledRunClaim[]> {
            if (!await database.machine.findFirst({ where: { id: machineId, accountId } })) throw new ScheduledTaskError('machine-not-found', 404);
            const changes = await transaction(async tx => {
                const result: Array<ScheduledTaskChange & { deliveryAuthorized: boolean }> = [];
                let granted = 0;
                for (const row of await rows(tx, accountId, SCHEDULED_TASK_PREFIX + 'task:')) {
                    const task = decode<StoredTask>(row)!;
                    if (!task.activeRunId) continue;
                    const active = await readRun(tx, accountId, task.id, task.activeRunId);
                    if (active.run.machineId !== machineId || isScheduledRunTerminal(active.run.status)) continue;
                    // Older daemons strip unknown wire fields; never let them consume event data.
                    if (active.run.webhookInput && taskWebhookProtocol !== 1) continue;
                    if (active.run.executionKind === 'local-handler' && localHandlerProtocol !== 1) continue;
                    const deliveryAuthorized = active.run.status === 'pending';
                    if (deliveryAuthorized) {
                        if (granted >= maxNewClaims) continue;
                        granted++;
                        const instant = now();
                        active.run = recordRunTransition(active.run, {
                            ...active.run, status: 'claimed', claimId: randomUUID(), updatedAt: instant, deadlineAt: instant + SCHEDULED_STARTUP_TIMEOUT_MS,
                        });
                        await write(tx, accountId, active.row.key, active.run, active.row);
                    }
                    result.push({ accountId, task, run: active.run, deliveryAuthorized });
                }
                return result;
            });
            for (const change of changes) if (change.deliveryAuthorized) emit(change);
            return changes.map(change => ({ ...change.run!, deliveryAuthorized: change.deliveryAuthorized }));
        },
        async report(accountId: string, taskId: string, id: string, raw: ScheduledRunReport,
            expectedDeadline?: Pick<ScheduledRun, 'status' | 'updatedAt' | 'deadlineAt'>): Promise<ScheduledRun> {
            const report = ScheduledRunReportSchema.parse(raw);
            const change = await transaction(async tx => {
                const { row: taskRow, task } = await readTask(tx, accountId, taskId);
                const { row, run } = await readRun(tx, accountId, taskId, id);
                if (expectedDeadline && (run.status !== expectedDeadline.status || run.updatedAt !== expectedDeadline.updatedAt || run.deadlineAt !== expectedDeadline.deadlineAt)) return { accountId, task, run, changed: false };
                if (!run.claimId || report.claimId !== run.claimId) throw new ScheduledTaskError('claim-conflict', 403);
                if ((run.sessionId && report.sessionId && report.sessionId !== run.sessionId) || (run.turnId && report.turnId && report.turnId !== run.turnId)) throw new ScheduledTaskError('run-binding-conflict');
                if (isScheduledRunTerminal(run.status)) return { accountId, task, run, changed: false };
                if (run.executionKind === 'local-handler' && report.status === 'running' &&
                    (task.deleted || (run.status === 'claimed' && run.deadlineAt !== null && run.deadlineAt <= now()))) {
                    throw new ScheduledTaskError('start-authorization-expired');
                }
                if (report.sequence !== undefined && report.sequence <= run.reportSequence && report.status !== 'claimed') return { accountId, task, run, changed: false };
                if (run.status === 'uncertain' && !isScheduledRunTerminal(report.status)) return { accountId, task, run, changed: false };
                if (run.status === report.status && (!report.sessionId || run.sessionId === report.sessionId) && (!report.turnId || run.turnId === report.turnId) && (report.reason ?? null) === run.reason) {
                    if (report.sequence !== undefined && report.sequence > run.reportSequence) {
                        run.reportSequence = report.sequence;
                        await write(tx, accountId, row.key, run, row);
                    }
                    return { accountId, task, run, changed: false };
                }
                if (report.sessionId) {
                    if (!await tx.session.findFirst({ where: { id: report.sessionId, accountId } })) throw new ScheduledTaskError('session-not-found', 404);
                    if (report.sessionId !== run.sessionId) {
                        const rows = await lockConversationRows(tx, accountId, [report.sessionId]);
                        if (rows.get(report.sessionId)!.conversationWriteRootSessionId) throw new ScheduledTaskError('conversation-write-fence-required', 428);
                    }
                }
                if (!run.newChatEachRun && report.sessionId && task.bindingVersion === run.bindingVersion) {
                    if (task.conversationSessionId && task.conversationSessionId !== report.sessionId) throw new ScheduledTaskError('run-binding-conflict');
                    if (!task.conversationSessionId) { task.conversationSessionId = report.sessionId; task.version = taskRow.version + 1; await write(tx, accountId, taskRow.key, task, taskRow); taskRow.version++; }
                }
                if (run.executionKind === 'local-handler') {
                    if (report.sessionId || report.turnId || report.status === 'waiting-for-input') throw new ScheduledTaskError('local-handler-binding-invalid', 400);
                } else if (['running', 'waiting-for-input', 'completed'].includes(report.status) && (!report.sessionId || !report.turnId)) throw new ScheduledTaskError('turn-required', 400);
                const processorStartupFailed = report.status === 'failed' && report.reason === 'processor-startup-failed'
                    && run.status === 'claimed' && !run.turnId && !report.turnId && !!run.sessionId && report.sessionId === run.sessionId;
                if (report.reason === 'processor-startup-failed' && !processorStartupFailed) throw new ScheduledTaskError('turn-required', 400);
                if (run.sessionId && ['failed', 'cancelled'].includes(report.status) && !report.turnId && report.reason !== 'input-rejected' && !processorStartupFailed) throw new ScheduledTaskError('turn-required', 400);
                if (report.status === 'claimed' && run.status !== 'claimed') return { accountId, task, run, changed: false };
                const instant = now();
                const next = recordRunTransition(run, { ...run, ...report, sessionId: report.sessionId ?? run.sessionId, turnId: report.turnId ?? run.turnId,
                    reportSequence: report.sequence ?? run.reportSequence,
                    reason: report.reason ?? null, updatedAt: instant, startedAt: run.startedAt ?? (report.status === 'running' ? instant : null),
                    deadlineAt: isScheduledRunTerminal(report.status) ? null : report.status === 'running' && !run.turnId ? instant + SCHEDULED_EXECUTION_TIMEOUT_MS : run.deadlineAt,
                    finishedAt: isScheduledRunTerminal(report.status) ? instant : null });
                await write(tx, accountId, row.key, next, row);
                if (isScheduledRunTerminal(next.status) && task.activeRunId === id) {
                    if (processorStartupFailed) detachRunConversation(task, run);
                    task.activeRunId = null; task.version = taskRow.version + 1; task.updatedAt = now();
                    await write(tx, accountId, taskRow.key, task, taskRow);
                }
                await prune(tx, accountId, taskId);
                return { accountId, task, run: next, changed: true };
            });
            if (change.changed) emit(change); return change.run;
        },
        async deliver(accountId: string, taskId: string, runId: string, input: { claimId: string; content: string; expectedSessionSeq: number }): Promise<void> {
            const created = await transaction(async tx => {
                const { task } = await readTask(tx, accountId, taskId);
                const { run } = await readRun(tx, accountId, taskId, runId);
                if (run.claimId !== input.claimId || !run.sessionId || run.status !== 'claimed' || task.activeRunId !== runId) throw new ScheduledTaskError('delivery-unavailable');
                const conversationRows = await lockConversationRows(tx, accountId, [run.sessionId]);
                const localId = `scheduled:${runId}`;
                const prior = await tx.sessionMessage.findFirst({ where: { sessionId: run.sessionId, localId } });
                if (prior) {
                    const previous = prior.content as { t?: unknown; c?: unknown } | null;
                    if (previous?.t !== 'encrypted' || previous.c !== input.content) throw new ScheduledTaskError('delivery-unavailable');
                    return null;
                }
                if (conversationRows.get(run.sessionId)!.conversationWriteRootSessionId) throw new ScheduledTaskError('conversation-write-fence-required', 428);
                const changed = await tx.session.updateMany({ where: { id: run.sessionId, accountId, seq: input.expectedSessionSeq }, data: { seq: { increment: 1 } } });
                if (changed.count !== 1) throw new ScheduledTaskError('conversation-changed');
                const content = { t: 'encrypted' as const, c: input.content };
                const message = await tx.sessionMessage.create({ data: { sessionId: run.sessionId, seq: input.expectedSessionSeq + 1, localId, content } });
                const [userSeq] = await allocateUserSeqBatch(accountId, 1, tx);
                return { accountId, sessionId: run.sessionId, userSeq, message: { ...message, content } };
            });
            if (created) options.onMessage?.(created);
        },
        async abandon(accountId: string, taskId: string, id: string): Promise<void> {
            const change = await transaction(async tx => {
                const { row: taskRow, task } = await readTask(tx, accountId, taskId);
                const { row, run } = await readRun(tx, accountId, taskId, id);
                if (!['uncertain', 'waiting-for-input'].includes(run.status)) throw new ScheduledTaskError('run-not-blocked');
                const instant = now();
                const ended = recordRunTransition(run, {
                    ...run, status: 'cancelled', reason: 'tracking-ended', updatedAt: instant, finishedAt: instant,
                });
                await write(tx, accountId, row.key, ended, row);
                if (task.activeRunId === id) {
                    detachRunConversation(task, run);
                    task.activeRunId = null; task.version = taskRow.version + 1; task.updatedAt = now();
                    await write(tx, accountId, taskRow.key, task, taskRow);
                }
                await prune(tx, accountId, taskId);
                return { accountId, task, run: ended };
            }); emit(change);
        },
    };
}
