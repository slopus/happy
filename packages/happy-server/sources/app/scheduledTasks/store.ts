/** Account-isolated durable plans/runs in a reserved KV namespace; all mutations are serializable. */
import { randomUUID, randomBytes } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { allocateUserSeqBatch } from '@/storage/seq';
import { isRetryableTransactionConflict } from '@/storage/transactionConflict';
import { ConversationWriteError, lockConversationRows } from '@/app/session/conversationWriteFence';
import { SCHEDULED_STARTUP_TIMEOUT_MS, SCHEDULED_BOUND_STARTUP_TIMEOUT_MS, SCHEDULED_EXECUTION_TIMEOUT_MS } from './deadlines';
import { decryptWebhookSecret, encryptWebhookSecret, sha256Hex, sha256HexBytes, timingSafeStringEquals, verifyWebhookHmacSignature } from './webhookCrypto';
import {
    SCHEDULED_TASK_PREFIX,
    SCHEDULED_RUN_AUDIT_LIMIT,
    MAX_WEBHOOK_FILTERS,
    MAX_WEBHOOK_QUEUED_RUNS,
    MAX_WEBHOOK_PAYLOAD_BODY_BYTES,
    TaskWebhookInputSchema,
    ScheduledTaskInputSchema,
    ScheduledRunReportSchema,
    ScheduledTaskWebhookSignatureSchema,
    ScheduledTaskWebhookFilterSchema,
    ScheduledTaskWebhookPayloadSchema,
    nextScheduledAt,
    isSameScheduleRule,
    isScheduledRunTerminal,
    redactWebhookHeaders,
    redactWebhookQuery,
    sanitizeWebhookPayload,
    findFailedWebhookFilter,
    describeFailedWebhookFilter,
    type ScheduledTask,
    type ScheduledTaskInput,
    type ScheduledRun,
    type ScheduledRunReport,
    type ScheduledRunClaim,
    type ScheduledTaskWebhookSignature,
    type ScheduledTaskWebhookFilter,
    type ScheduledTaskWebhookDelivery,
    type ScheduledTaskWebhookDeliverySummary,
    type ScheduledTaskWebhookDeliveryOutcome,
    type ScheduledTaskWebhookStatus,
} from '@slopus/happy-wire';

type Tx = Prisma.TransactionClient;
type StoredTask = ScheduledTask & { deleted?: boolean; queuedRunIds?: string[]; pendingGenericRunId?: string | null };
type StoredWebhookCredential = {
    enabled: boolean;
    hash: string | null;
    signature?: ScheduledTaskWebhookSignature | null;
    secret?: string | null;
    filters?: ScheduledTaskWebhookFilter[];
    maxDeliveryAgeMinutes?: number | null;
};
type Row = { key: string; value: Uint8Array | null; version: number };
export interface ScheduledTaskChange { accountId: string; task: StoredTask; run?: ScheduledRun; auditOnly?: boolean }
export class ScheduledTaskError extends Error {
    constructor(public readonly code: string, public readonly status = 409) { super(code); }
}

const WEBHOOK_DELIVERY_RETENTION = 50;
const WEBHOOK_DELIVERY_BODY_LIMIT = MAX_WEBHOOK_PAYLOAD_BODY_BYTES;
const WEBHOOK_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const WEBHOOK_IDEMPOTENCY_RETENTION = 2000;
const webhookKey = (id: string) => `${SCHEDULED_TASK_PREFIX}webhook:${id}`;
const webhookV2Key = (id: string) => `${SCHEDULED_TASK_PREFIX}wh-v2:${id}`;
const webhookDeliveryPrefix = (taskId: string) => `${SCHEDULED_TASK_PREFIX}wh-deliv:${taskId}:`;
const webhookDeliveryKey = (taskId: string, deliveryId: string) => webhookDeliveryPrefix(taskId) + deliveryId;
const webhookIdempotencyPrefix = (taskId: string) => `${SCHEDULED_TASK_PREFIX}wh-idem:${taskId}:`;
const webhookIdempotencyKey = (taskId: string, keyHash: string) => webhookIdempotencyPrefix(taskId) + keyHash;
const webhookRateKey = (taskId: string) => `${SCHEDULED_TASK_PREFIX}wh-rate:${taskId}`;
const taskKey = (id: string) => `${SCHEDULED_TASK_PREFIX}task:${id}`;
const runPrefix = (id: string) => `${SCHEDULED_TASK_PREFIX}run:${id}:`;
const runKey = (taskId: string, id: string) => runPrefix(taskId) + id;
const decode = <T>(row: Row | null): T | null => row?.value ? JSON.parse(new TextDecoder().decode(row.value)) as T : null;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

export interface ConfigureWebhookOptions {
    enabled?: boolean;
    rotate?: boolean;
    signature?: (ScheduledTaskWebhookSignature & { secret?: string }) | null;
    filters?: ScheduledTaskWebhookFilter[];
    maxDeliveryAgeMinutes?: number | null;
    expectedVersion?: number;
    expectedConversationSessionId?: string | null;
}

export interface GenericWebhookTriggerInput {
    taskId: string;
    token: string;
    method: string;
    path: string;
    query: string;
    headers: Record<string, string>;
    rawBody: Buffer;
    idempotencyKey?: string;
}

export type GenericWebhookTriggerResult =
    | { ok: true; deliveryId: string; runId: string | null; status: string; outcome: 'accepted' | 'queued' | 'duplicate' | 'filtered'; reason?: string }
    | { ok: false; status: number; error: string; deliveryId?: string; outcome: ScheduledTaskWebhookDeliveryOutcome };

/** Switch enrollment must not silently disable a previously bound schedule.
 * Read the same durable task/run identities used by delivery, inside enrollment's
 * serializable transaction. New bindings are gated by report() below. */
export async function assertConversationFenceScheduleCompatible(tx: Tx, accountId: string, sessionIds: Set<string>) {
    const tasks = await tx.userKVStore.findMany({ where: { accountId, key: { startsWith: SCHEDULED_TASK_PREFIX + 'task:' }, value: { not: null } } });
    for (const row of tasks) {
        const task = decode<StoredTask>(row);
        if (!task || task.deleted) continue;
        if (task.conversationSessionId && sessionIds.has(task.conversationSessionId)) throw new ConversationWriteError(409, 'conversation-write-fence-scheduled-task-bound');
        const effectiveActiveId = task.activeRunId ?? task.pendingGenericRunId ?? null;
        if (!effectiveActiveId) continue;
        const run = decode<ScheduledRun>(await tx.userKVStore.findUnique({ where: { accountId_key: { accountId, key: runKey(task.id, effectiveActiveId) } } }));
        if (run && !isScheduledRunTerminal(run.status) && [run.sessionId, run.conversationSessionId].some(id => id && sessionIds.has(id))) {
            throw new ConversationWriteError(409, 'conversation-write-fence-scheduled-task-bound');
        }
    }
}

// Keep arbitrary receipt messages out of the longer-lived audit trail.
const auditReasons = new Set([
    'binding-unavailable', 'configuration-invalid', 'delivery-expired', 'delivery-uncertain', 'execution-timeout', 'input-rejected',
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

/** Forget only an auto-created dedicated conversation; preserve explicit user-bound conversations. */
function detachRunConversation(task: StoredTask, run: ScheduledRun): void {
    if (task.explicitConversationBinding) return;
    const sessionId = run.sessionId ?? run.conversationSessionId;
    if (!run.newChatEachRun && task.activeRunId === run.id && task.bindingVersion === run.bindingVersion
        && sessionId && task.conversationSessionId === sessionId) {
        task.conversationSessionId = null;
        task.bindingVersion++;
    }
}

function toPublicTask(task: StoredTask): ScheduledTask {
    const { deleted: _deleted, queuedRunIds, pendingGenericRunId, ...rest } = task;
    return {
        ...rest,
        activeRunId: rest.activeRunId ?? pendingGenericRunId ?? null,
        queuedRunCount: queuedRunIds?.length ?? rest.queuedRunCount ?? 0,
    };
}

function updateTaskRunSummary(task: StoredTask, run: ScheduledRun, wasTerminal: boolean): void {
    const nowTerminal = isScheduledRunTerminal(run.status);
    task.lastRunAt = run.startedAt ?? run.createdAt;
    task.lastRunStatus = run.status;
    task.lastRunError = (run.status === 'failed' || run.status === 'uncertain') ? (run.reason ?? run.status) : null;
    if (run.sessionId) task.lastRunSessionId = run.sessionId;
    if (!wasTerminal && nowTerminal && run.status !== 'skipped') {
        task.runCount = (task.runCount ?? 0) + 1;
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
    async function pruneWebhookDeliveries(tx: Tx, accountId: string, taskId: string) {
        const all = (await rows(tx, accountId, webhookDeliveryPrefix(taskId)))
            .map(row => ({ row, delivery: decode<ScheduledTaskWebhookDelivery>(row)! }))
            .sort((a, b) => b.delivery.receivedAt - a.delivery.receivedAt || b.row.key.localeCompare(a.row.key));
        const discarded = all.slice(WEBHOOK_DELIVERY_RETENTION).map(item => item.row.key);
        if (discarded.length) await tx.userKVStore.deleteMany({ where: { accountId, key: { in: discarded } } });
    }
    async function recordWebhookDelivery(tx: Tx, accountId: string, delivery: ScheduledTaskWebhookDelivery) {
        await write(tx, accountId, webhookDeliveryKey(delivery.taskId, delivery.id), delivery, null);
        await pruneWebhookDeliveries(tx, accountId, delivery.taskId);
    }
    async function createRun(tx: Tx, accountId: string, task: StoredTask, scheduledAt: number, trigger: NonNullable<ScheduledRun['trigger']>): Promise<ScheduledRun> {
        const instant = now();
        const run: ScheduledRun = { id: randomUUID(), taskId: task.id, machineId: task.machineId, scheduledAt, createdAt: instant, updatedAt: instant,
            trigger, audit: [{ at: instant, status: 'pending', reason: null }],
            status: 'pending', executionKind: task.executionKind, encryptedConfig: task.encryptedConfig, newChatEachRun: task.newChatEachRun, bindingVersion: task.bindingVersion,
            notificationPolicy: task.notificationPolicy, claimId: null, sessionId: null, turnId: null,
            startedAt: null, finishedAt: null, reason: null, missedUntil: null, deadlineAt: null,
            conversationSessionId: task.newChatEachRun ? null : task.conversationSessionId,
            ...(task.explicitConversationBinding ? { explicitConversationBinding: true } : {}),
            reportSequence: 0 };
        await write(tx, accountId, runKey(task.id, run.id), run, null);
        await prune(tx, accountId, task.id);
        return run;
    }
    async function readWebhookCredential(client: Tx | PrismaClient, accountId: string, taskId: string): Promise<StoredWebhookCredential | null> {
        const v2 = decode<StoredWebhookCredential>(await read(client, accountId, webhookV2Key(taskId)));
        if (v2) return v2;
        return decode<StoredWebhookCredential>(await read(client, accountId, webhookKey(taskId)));
    }
    async function isWebhookRunExpired(tx: Tx, accountId: string, taskId: string, run: ScheduledRun, maxAgeMinutes?: number | null): Promise<boolean> {
        if (!run.webhookPayload) return false;
        let limit = maxAgeMinutes;
        if (limit === undefined) {
            const cred = await readWebhookCredential(tx, accountId, taskId);
            limit = cred?.maxDeliveryAgeMinutes ?? null;
        }
        return typeof limit === 'number' && limit > 0 && now() - run.createdAt > limit * 60_000;
    }
    async function markDeliveryExpired(tx: Tx, accountId: string, taskId: string, deliveryId: string | undefined): Promise<void> {
        if (!deliveryId) return;
        const key = webhookDeliveryKey(taskId, deliveryId);
        const row = await read(tx, accountId, key);
        const delivery = decode<ScheduledTaskWebhookDelivery>(row);
        if (!delivery) return;
        await write(tx, accountId, key, {
            ...delivery,
            outcome: 'dispatch_failed' as const,
            error: 'Delivery expired before machine claimed run.',
        }, row);
    }
    async function promoteNextQueuedRun(tx: Tx, accountId: string, task: StoredTask, maxAgeMinutes?: number | null): Promise<ScheduledRun | undefined> {
        if (task.deleted || task.activeRunId || task.pendingGenericRunId || !task.queuedRunIds?.length) return undefined;
        const instant = now();
        while (task.queuedRunIds.length > 0) {
            const nextId = task.queuedRunIds.shift()!;
            const row = await read(tx, accountId, runKey(task.id, nextId));
            const queuedRun = decode<ScheduledRun>(row);
            if (!queuedRun || queuedRun.status !== 'pending') continue;
            if (queuedRun.bindingVersion !== task.bindingVersion) {
                await write(tx, accountId, row!.key, recordRunTransition(queuedRun, {
                    ...queuedRun, status: 'cancelled', reason: 'binding-unavailable', finishedAt: instant, updatedAt: instant,
                }), row);
                continue;
            }
            if (await isWebhookRunExpired(tx, accountId, task.id, queuedRun, maxAgeMinutes)) {
                await write(tx, accountId, row!.key, recordRunTransition(queuedRun, {
                    ...queuedRun, status: 'cancelled', reason: 'delivery-expired', finishedAt: instant, updatedAt: instant,
                }), row);
                await markDeliveryExpired(tx, accountId, task.id, queuedRun.webhookDeliveryId);
                continue;
            }
            if (queuedRun.webhookPayload) {
                task.pendingGenericRunId = queuedRun.id;
            } else {
                task.activeRunId = queuedRun.id;
            }
            task.queuedRunCount = task.queuedRunIds.length;
            return queuedRun;
        }
        task.queuedRunCount = 0;
        return undefined;
    }
    async function cancelPending(tx: Tx, accountId: string, task: StoredTask, preserveWebhook = false): Promise<ScheduledRun | undefined> {
        const instant = now();
        if (task.activeRunId) {
            const { row, run } = await readRun(tx, accountId, task.id, task.activeRunId);
            if (run.status === 'pending' && !(preserveWebhook && (run.webhookInput || run.webhookPayload))) {
                await write(tx, accountId, row.key, recordRunTransition(run, {
                    ...run, status: 'cancelled', reason: 'task-paused', finishedAt: instant, updatedAt: instant,
                }), row);
                task.activeRunId = null;
            }
        }
        if (task.pendingGenericRunId && !preserveWebhook) {
            const { row, run } = await readRun(tx, accountId, task.id, task.pendingGenericRunId);
            if (run.status === 'pending') {
                await write(tx, accountId, row.key, recordRunTransition(run, {
                    ...run, status: 'cancelled', reason: 'task-paused', finishedAt: instant, updatedAt: instant,
                }), row);
                task.pendingGenericRunId = null;
            }
        }
        if (!preserveWebhook && task.queuedRunIds?.length) {
            for (const queuedId of task.queuedRunIds) {
                const row = await read(tx, accountId, runKey(task.id, queuedId));
                const run = decode<ScheduledRun>(row);
                if (run && run.status === 'pending') {
                    await write(tx, accountId, row!.key, recordRunTransition(run, {
                        ...run, status: 'cancelled', reason: 'task-paused', finishedAt: instant, updatedAt: instant,
                    }), row);
                }
            }
            task.queuedRunIds = [];
            task.queuedRunCount = 0;
        }
        let promoted: ScheduledRun | undefined;
        if (preserveWebhook && !task.activeRunId && !task.pendingGenericRunId && task.queuedRunIds?.length) {
            promoted = await promoteNextQueuedRun(tx, accountId, task);
        }
        await prune(tx, accountId, task.id);
        return promoted;
    }
    function parseAccountFromToken(token: string): string | null {
        const parts = token.match(/^([A-Za-z0-9_-]{2,267})\.([A-Za-z0-9_-]{43})$/);
        if (!parts) return null;
        const accountId = Buffer.from(parts[1], 'base64url').toString('utf8');
        if (!accountId || accountId.length > 200 || Buffer.from(accountId).toString('base64url') !== parts[1]) return null;
        return accountId;
    }

    return {
        async webhookStatus(accountId: string, taskId: string): Promise<{ enabled: boolean }> {
            const { task } = await readTask(database, accountId, taskId);
            if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
            const credential = await readWebhookCredential(database, accountId, taskId);
            return { enabled: credential?.enabled ?? false };
        },
        async webhookDetails(accountId: string, taskId: string): Promise<ScheduledTaskWebhookStatus> {
            const { task } = await readTask(database, accountId, taskId);
            if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
            const credential = await readWebhookCredential(database, accountId, taskId);
            return {
                enabled: credential?.enabled ?? false,
                hookPath: credential?.enabled && task.executionKind !== 'local-handler' ? `/v1/hooks/${taskId}` : null,
                hasSecret: Boolean(credential?.secret),
                signature: credential?.signature ?? null,
                filters: credential?.filters ?? [],
                maxDeliveryAgeMinutes: credential?.maxDeliveryAgeMinutes ?? null,
            };
        },
        async configureWebhook(
            accountId: string,
            taskId: string,
            input: boolean | ConfigureWebhookOptions,
        ): Promise<{ enabled?: boolean; token?: string; hookPath?: string | null; hasSecret?: boolean; signature?: ScheduledTaskWebhookSignature | null; filters?: ScheduledTaskWebhookFilter[]; maxDeliveryAgeMinutes?: number | null }> {
            const opts: ConfigureWebhookOptions = typeof input === 'boolean'
                ? { enabled: input, rotate: input }
                : input;
            const parsedSignature = opts.signature !== undefined && opts.signature !== null
                ? ScheduledTaskWebhookSignatureSchema.parse({
                    header: opts.signature.header.toLowerCase(),
                    encoding: opts.signature.encoding,
                    prefix: opts.signature.prefix,
                })
                : opts.signature;
            const parsedFilters = opts.filters !== undefined
                ? ScheduledTaskWebhookFilterSchema.array().max(MAX_WEBHOOK_FILTERS).parse(opts.filters)
                : undefined;

            let issuedToken: string | undefined;
            const { task, stored } = await transaction(async tx => {
                const { row: taskRow, task } = await readTask(tx, accountId, taskId);
                if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
                if (opts.expectedVersion !== undefined && taskRow.version !== opts.expectedVersion) {
                    throw new ScheduledTaskError('version-conflict', 409);
                }
                if (opts.expectedConversationSessionId !== undefined && task.conversationSessionId !== opts.expectedConversationSessionId) {
                    throw new ScheduledTaskError('binding-changed', 409);
                }
                const legacyKey = webhookKey(taskId);
                const v2Key = webhookV2Key(taskId);
                const [legacyRow, v2Row] = await Promise.all([
                    read(tx, accountId, legacyKey),
                    read(tx, accountId, v2Key),
                ]);
                const existing = decode<StoredWebhookCredential>(v2Row) ?? decode<StoredWebhookCredential>(legacyRow);
                const targetEnabled = opts.enabled === undefined ? (existing?.enabled ?? true) : opts.enabled;

                let hash: string | null = existing?.hash ?? null;
                if (!targetEnabled) {
                    hash = null;
                } else if (opts.rotate || !hash) {
                    issuedToken = `${Buffer.from(accountId).toString('base64url')}.${randomBytes(32).toString('base64url')}`;
                    hash = sha256Hex(issuedToken);
                }

                const nextSignature = parsedSignature === undefined ? (existing?.signature ?? null) : parsedSignature;
                let nextSecret = existing?.secret ?? null;
                if (opts.signature === null) {
                    nextSecret = null;
                } else if (opts.signature && typeof opts.signature.secret === 'string' && opts.signature.secret.trim()) {
                    nextSecret = encryptWebhookSecret(opts.signature.secret.trim());
                }
                if (nextSignature && !nextSecret) {
                    throw new ScheduledTaskError('webhook-secret-required', 400);
                }
                const nextFilters = parsedFilters === undefined ? (existing?.filters ?? []) : parsedFilters;

                const nextMaxAge = opts.maxDeliveryAgeMinutes === undefined
                    ? (existing?.maxDeliveryAgeMinutes ?? null)
                    : opts.maxDeliveryAgeMinutes;
                const nextCredential: StoredWebhookCredential = {
                    enabled: targetEnabled,
                    hash,
                    signature: nextSignature,
                    secret: nextSecret,
                    filters: nextFilters,
                    maxDeliveryAgeMinutes: nextMaxAge,
                };
                // Isolate generic/policy-gated webhook credentials under wh-v2: so rolling back the server
                // binary to HEAD fails closed (401) instead of accepting tokens without HMAC/filter/age/pause gates.
                const requiresV2Storage = task.rule.type === 'webhook'
                    || Boolean(nextSignature)
                    || nextFilters.length > 0
                    || nextMaxAge !== null;
                if (requiresV2Storage) {
                    await write(tx, accountId, v2Key, nextCredential, v2Row);
                    if (legacyRow) {
                        await write(tx, accountId, legacyKey, { enabled: false, hash: null }, legacyRow);
                    }
                } else {
                    await write(tx, accountId, legacyKey, nextCredential, legacyRow);
                    if (v2Row) {
                        await tx.userKVStore.deleteMany({ where: { accountId, key: v2Key } });
                    }
                }
                return { task: { ...task, webhookEnabled: targetEnabled }, stored: nextCredential };
            });
            emit({ accountId, task, auditOnly: true });
            if (typeof input === 'boolean') {
                return issuedToken ? { token: issuedToken } : {};
            }
            return {
                enabled: stored.enabled,
                ...(issuedToken ? { token: issuedToken } : {}),
                hookPath: stored.enabled && task.executionKind !== 'local-handler' ? `/v1/hooks/${taskId}` : null,
                hasSecret: Boolean(stored.secret),
                signature: stored.signature ?? null,
                filters: stored.filters ?? [],
                maxDeliveryAgeMinutes: stored.maxDeliveryAgeMinutes ?? null,
            };
        },
        async listWebhookDeliveries(accountId: string, taskId: string): Promise<ScheduledTaskWebhookDeliverySummary[]> {
            await readTask(database, accountId, taskId);
            return (await rows(database, accountId, webhookDeliveryPrefix(taskId)))
                .map(row => decode<ScheduledTaskWebhookDelivery>(row)!)
                .sort((a, b) => b.receivedAt - a.receivedAt || b.id.localeCompare(a.id))
                .map(d => ({
                    id: d.id,
                    taskId: d.taskId,
                    receivedAt: d.receivedAt,
                    method: d.method,
                    contentType: d.contentType,
                    bodyBytes: d.bodyBytes,
                    bodyTruncated: d.bodyTruncated,
                    outcome: d.outcome,
                    signatureVerified: d.signatureVerified,
                    runId: d.runId,
                    error: d.error,
                    bodyPreview: d.body.slice(0, 512),
                }));
        },
        async getWebhookDelivery(accountId: string, taskId: string, deliveryId: string): Promise<ScheduledTaskWebhookDelivery> {
            await readTask(database, accountId, taskId);
            const delivery = decode<ScheduledTaskWebhookDelivery>(await read(database, accountId, webhookDeliveryKey(taskId, deliveryId)));
            if (!delivery) throw new ScheduledTaskError('delivery-not-found', 404);
            return delivery;
        },
        async triggerGenericWebhook(input: GenericWebhookTriggerInput): Promise<GenericWebhookTriggerResult> {
            const accountId = parseAccountFromToken(input.token);
            if (!accountId) return { ok: false, status: 401, error: 'webhook-unauthorized', outcome: 'rejected_signature' };

            const receivedAt = now();
            const deliveryId = randomUUID();
            const bodyBytes = input.rawBody.byteLength;
            if (bodyBytes > WEBHOOK_DELIVERY_BODY_LIMIT) {
                return { ok: false, status: 413, error: 'body-too-large', outcome: 'dispatch_failed' };
            }
            const bodyText = input.rawBody.toString('utf8');
            const contentType = (input.headers['content-type'] ?? null)?.slice(0, 256) ?? null;

            const outcome = await transaction(async tx => {
                const taskRow = await read(tx, accountId, taskKey(input.taskId));
                const task = decode<StoredTask>(taskRow);
                if (!task || task.deleted) {
                    return { result: { ok: false as const, status: 401, error: 'webhook-unauthorized', outcome: 'rejected_signature' as const } };
                }
                const credential = await readWebhookCredential(tx, accountId, input.taskId);
                if (!credential) {
                    return { result: { ok: false as const, status: 401, error: 'webhook-unauthorized', outcome: 'rejected_signature' as const } };
                }
                if (!credential.enabled || !credential.hash) {
                    return { result: { ok: false as const, status: 401, error: 'webhook-unauthorized', outcome: 'disabled' as const } };
                }
                if (!timingSafeStringEquals(credential.hash, sha256Hex(input.token))) {
                    return { result: { ok: false as const, status: 401, error: 'webhook-unauthorized', outcome: 'rejected_signature' as const } };
                }

                const extraRedact = credential.signature ? [credential.signature.header] : undefined;
                const sanitized = ScheduledTaskWebhookPayloadSchema.parse(sanitizeWebhookPayload({
                    method: input.method,
                    path: input.path,
                    query: input.query,
                    headers: input.headers,
                    bodyText,
                }, extraRedact));
                const makeDelivery = (
                    deliveryOutcome: ScheduledTaskWebhookDeliveryOutcome,
                    signatureVerified: boolean,
                    runId: string | null,
                    error: string | null,
                ): ScheduledTaskWebhookDelivery => ({
                    id: deliveryId,
                    taskId: input.taskId,
                    receivedAt,
                    method: sanitized.method,
                    contentType,
                    bodyBytes,
                    bodyTruncated: Boolean(sanitized.bodyTruncated),
                    outcome: deliveryOutcome,
                    signatureVerified,
                    runId,
                    error: error ? error.slice(0, 500) : null,
                    query: sanitized.query,
                    headers: sanitized.headers,
                    body: sanitized.bodyText,
                });

                if (task.executionKind === 'local-handler') {
                    await recordWebhookDelivery(tx, accountId, makeDelivery('dispatch_failed', false, null, 'Registered local programs must use /v1/task-webhooks/:taskId.'));
                    return {
                        result: { ok: false as const, status: 400, error: 'local-handler-requires-legacy-webhook', deliveryId, outcome: 'dispatch_failed' as const },
                        change: { accountId, task, auditOnly: true },
                    };
                }

                if (!task.enabled) {
                    await recordWebhookDelivery(tx, accountId, makeDelivery('disabled', false, null, 'Task is paused.'));
                    return {
                        result: { ok: false as const, status: 409, error: 'task-paused', deliveryId, outcome: 'disabled' as const },
                        change: { accountId, task, auditOnly: true },
                    };
                }

                let signatureVerified = false;
                if (credential.signature && credential.secret) {
                    const secret = decryptWebhookSecret(credential.secret);
                    signatureVerified = verifyWebhookHmacSignature({
                        signature: credential.signature,
                        secret,
                        headers: input.headers,
                        rawBody: input.rawBody,
                    });
                    if (!signatureVerified) {
                        await recordWebhookDelivery(tx, accountId, makeDelivery('rejected_signature', false, null, 'Invalid HMAC-SHA256 signature.'));
                        return {
                            result: { ok: false as const, status: 401, error: 'invalid-signature', deliveryId, outcome: 'rejected_signature' as const },
                            change: { accountId, task, auditOnly: true },
                        };
                    }
                }

                // Check idempotency key & raw-byte fingerprint BEFORE running payload filters so reusing a key
                // with a different request body always surfaces 409 idempotency-conflict (never masked as filtered).
                const requestFingerprint = sha256HexBytes(Buffer.concat([
                    Buffer.from(`${sanitized.method}\n${input.query}\n`, 'utf8'),
                    input.rawBody,
                ]));
                let idemHash: string | undefined;
                if (input.idempotencyKey) {
                    idemHash = sha256Hex(input.idempotencyKey);
                    const idemKey = webhookIdempotencyKey(input.taskId, idemHash);
                    const priorRow = await read(tx, accountId, idemKey);
                    const prior = decode<{ runId: string; deliveryId: string; fingerprint?: string; createdAt?: number }>(priorRow);
                    if (prior && (!prior.createdAt || receivedAt - prior.createdAt <= WEBHOOK_IDEMPOTENCY_TTL_MS)) {
                        if (prior.fingerprint && prior.fingerprint !== requestFingerprint) {
                            await recordWebhookDelivery(tx, accountId, makeDelivery('dispatch_failed', signatureVerified, null, 'Idempotency key reused with a different request payload.'));
                            return {
                                result: { ok: false as const, status: 409, error: 'idempotency-conflict', deliveryId, outcome: 'dispatch_failed' as const },
                                change: { accountId, task, auditOnly: true },
                            };
                        }
                        await recordWebhookDelivery(tx, accountId, makeDelivery('duplicate', signatureVerified, prior.runId, null));
                        return {
                            result: { ok: true as const, deliveryId, runId: prior.runId, status: 'duplicate', outcome: 'duplicate' as const },
                            change: { accountId, task, auditOnly: true },
                        };
                    }
                }

                const requestView = {
                    method: sanitized.method,
                    path: sanitized.path,
                    query: input.query,
                    headers: input.headers,
                    bodyText,
                };
                if (credential.filters && credential.filters.length > 0) {
                    const failed = findFailedWebhookFilter(credential.filters, requestView);
                    if (failed) {
                        const reason = describeFailedWebhookFilter(failed);
                        await recordWebhookDelivery(tx, accountId, makeDelivery('filtered', signatureVerified, null, reason));
                        return {
                            result: { ok: true as const, deliveryId, runId: null, status: 'filtered', outcome: 'filtered' as const, reason },
                            change: { accountId, task, auditOnly: true },
                        };
                    }
                }

                // Independent 60-second accepted/queued rate budget (unaffected by rejected/filtered audit volume).
                const rateRow = await read(tx, accountId, webhookRateKey(input.taskId));
                const recentTimestamps = (decode<{ timestamps?: number[] }>(rateRow)?.timestamps ?? [])
                    .filter(ts => ts > receivedAt - 60_000);
                if (recentTimestamps.length >= 30) {
                    await recordWebhookDelivery(tx, accountId, makeDelivery('rate_limited', signatureVerified, null, 'Rate limit exceeded (30/min).'));
                    return {
                        result: { ok: false as const, status: 429, error: 'webhook-rate-limit', deliveryId, outcome: 'rate_limited' as const },
                        change: { accountId, task, auditOnly: true },
                    };
                }

                const existingQueue = [...(task.queuedRunIds ?? [])];
                const hasBusyRun = Boolean(task.activeRunId || task.pendingGenericRunId);
                if (hasBusyRun && existingQueue.length >= MAX_WEBHOOK_QUEUED_RUNS) {
                    await recordWebhookDelivery(tx, accountId, makeDelivery('queue_full', signatureVerified, null, `Queue full (max ${MAX_WEBHOOK_QUEUED_RUNS}).`));
                    return {
                        result: { ok: false as const, status: 429, error: 'webhook-queue-full', deliveryId, outcome: 'queue_full' as const },
                        change: { accountId, task, auditOnly: true },
                    };
                }

                const run = await createRun(tx, accountId, task, receivedAt, 'webhook');
                run.webhookDeliveryId = deliveryId;
                run.webhookPayload = sanitized;
                await write(tx, accountId, runKey(task.id, run.id), run, await read(tx, accountId, runKey(task.id, run.id)));

                recentTimestamps.push(receivedAt);
                await write(tx, accountId, webhookRateKey(input.taskId), { timestamps: recentTimestamps }, rateRow);

                if (idemHash) {
                    const idemKey = webhookIdempotencyKey(input.taskId, idemHash);
                    await write(tx, accountId, idemKey, {
                        runId: run.id,
                        deliveryId,
                        fingerprint: requestFingerprint,
                        createdAt: receivedAt,
                    }, await read(tx, accountId, idemKey));
                    const idemRows = (await rows(tx, accountId, webhookIdempotencyPrefix(input.taskId)))
                        .map(r => ({ key: r.key, createdAt: decode<{ createdAt?: number }>(r)?.createdAt ?? 0 }));
                    const staleKeys = idemRows
                        .filter(r => r.createdAt > 0 && receivedAt - r.createdAt > WEBHOOK_IDEMPOTENCY_TTL_MS)
                        .map(r => r.key);
                    const fresh = idemRows
                        .filter(r => !staleKeys.includes(r.key))
                        .sort((a, b) => b.createdAt - a.createdAt);
                    const overflowKeys = fresh.slice(WEBHOOK_IDEMPOTENCY_RETENTION).map(r => r.key);
                    const toDelete = [...staleKeys, ...overflowKeys];
                    if (toDelete.length > 0) {
                        await tx.userKVStore.deleteMany({ where: { accountId, key: { in: toDelete } } });
                    }
                }

                let deliveryOutcome: 'accepted' | 'queued';
                if (!hasBusyRun) {
                    // Keep pending generic webhook runs out of activeRunId until v2 claim() validates
                    // genericWebhookProtocol=1 and maxDeliveryAgeMinutes, so server rollback to HEAD fails closed.
                    task.pendingGenericRunId = run.id;
                    deliveryOutcome = 'accepted';
                } else {
                    existingQueue.push(run.id);
                    task.queuedRunIds = existingQueue;
                    task.queuedRunCount = existingQueue.length;
                    deliveryOutcome = 'queued';
                }
                task.version = taskRow!.version + 1;
                task.updatedAt = receivedAt;
                await write(tx, accountId, taskRow!.key, task, taskRow);
                await recordWebhookDelivery(tx, accountId, makeDelivery(deliveryOutcome, signatureVerified, run.id, null));

                return {
                    result: { ok: true as const, deliveryId, runId: run.id, status: run.status, outcome: deliveryOutcome },
                    change: { accountId, task, ...(deliveryOutcome === 'accepted' ? { run } : {}) },
                };
            });

            if (outcome.change) emit(outcome.change);
            return outcome.result;
        },
        async webhookSnapshot(accountId: string, taskId: string) {
            const { task } = await readTask(database, accountId, taskId);
            if (task.deleted) throw new ScheduledTaskError('webhook-unauthorized', 401);
            const runs = (await rows(database, accountId, runPrefix(taskId))).map(row => decode<ScheduledRun>(row)!)
                .filter(run => run.webhookRequestId).map(run => ({ runId: run.id, requestId: run.webhookRequestId!, status: run.status, reason: run.reason, updatedAt: run.updatedAt }));
            return { activeRunId: task.activeRunId ?? task.pendingGenericRunId ?? null, runs };
        },
        async webhookOwner(taskId: string, token: string): Promise<string> {
            const accountId = parseAccountFromToken(token);
            if (!accountId) throw new ScheduledTaskError('webhook-unauthorized', 401);
            // The public account hint routes an indexed read; only the random secret authenticates.
            const credential = await readWebhookCredential(database, accountId, taskId);
            if (!credential?.enabled || !credential.hash || !timingSafeStringEquals(credential.hash, sha256Hex(token))) {
                throw new ScheduledTaskError('webhook-unauthorized', 401);
            }
            const task = decode<StoredTask>(await read(database, accountId, taskKey(taskId)));
            if (!task || task.deleted) throw new ScheduledTaskError('webhook-unauthorized', 401);
            return accountId;
        },
        onChange(listener: (change: ScheduledTaskChange) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        async list(accountId: string): Promise<ScheduledTask[]> {
            const [taskRows, legacyWebhookRows, v2WebhookRows] = await Promise.all([
                rows(database, accountId, SCHEDULED_TASK_PREFIX + 'task:'),
                rows(database, accountId, SCHEDULED_TASK_PREFIX + 'webhook:'),
                rows(database, accountId, SCHEDULED_TASK_PREFIX + 'wh-v2:'),
            ]);
            const webhookPrefix = SCHEDULED_TASK_PREFIX + 'webhook:';
            const webhookV2Prefix = SCHEDULED_TASK_PREFIX + 'wh-v2:';
            const webhookEnabledById = new Map<string, boolean>();
            for (const row of legacyWebhookRows) {
                const id = row.key.slice(webhookPrefix.length);
                const cred = decode<StoredWebhookCredential>(row);
                if (cred) webhookEnabledById.set(id, Boolean(cred.enabled));
            }
            for (const row of v2WebhookRows) {
                const id = row.key.slice(webhookV2Prefix.length);
                const cred = decode<StoredWebhookCredential>(row);
                if (cred) webhookEnabledById.set(id, Boolean(cred.enabled));
            }
            const tasks = taskRows
                .map(row => decode<StoredTask>(row)!)
                .filter(task => !task.deleted)
                .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));

            // Hydrate live active run status without bumping task.version on intermediate transitions.
            const hydrated = await Promise.all(tasks.map(async task => {
                let enriched: StoredTask = {
                    ...task,
                    webhookEnabled: webhookEnabledById.get(task.id) ?? Boolean(task.webhookEnabled),
                };
                const effectiveActiveId = task.activeRunId ?? task.pendingGenericRunId ?? null;
                if (effectiveActiveId) {
                    const active = decode<ScheduledRun>(await read(database, accountId, runKey(task.id, effectiveActiveId)));
                    if (active) {
                        enriched = {
                            ...enriched,
                            lastRunAt: active.startedAt ?? active.createdAt,
                            lastRunStatus: active.status,
                            lastRunError: (active.status === 'failed' || active.status === 'uncertain') ? (active.reason ?? active.status) : null,
                            ...(active.sessionId ? { lastRunSessionId: active.sessionId } : {}),
                        };
                    }
                }
                return toPublicTask(enriched);
            }));
            return hydrated;
        },
        async restore(): Promise<Array<{ accountId: string; task: StoredTask; run?: ScheduledRun }>> {
            const all = await database.userKVStore.findMany({ where: { key: { startsWith: SCHEDULED_TASK_PREFIX + 'task:' }, value: { not: null } } });
            const result: Array<ScheduledTaskChange> = [];
            for (const row of all) {
                const task = decode<StoredTask>(row)!;
                // Never resurrect pendingGenericRunId if an older HEAD binary soft-deleted this task during rollback.
                const effectiveActiveId = task.activeRunId ?? (task.deleted ? null : (task.pendingGenericRunId ?? null));
                const active = effectiveActiveId ? decode<ScheduledRun>(await read(database, row.accountId, runKey(task.id, effectiveActiveId))) : null;
                const liveActive = active && !(task.deleted && active.status === 'pending') ? active : null;
                result.push({ accountId: row.accountId, task, ...(liveActive ? { run: liveActive } : {}) });
            }
            return result;
        },
        async history(accountId: string, taskId: string): Promise<ScheduledRun[]> {
            await readTask(database, accountId, taskId);
            return (await rows(database, accountId, runPrefix(taskId))).map(row => decode<ScheduledRun>(row)!).sort((a, b) => b.createdAt - a.createdAt);
        },
        async save(accountId: string, raw: ScheduledTaskInput, expectedVersion: number, resetBinding = false): Promise<ScheduledTask> {
            const input = ScheduledTaskInputSchema.parse(raw);
            const saved = await transaction(async tx => {
                if (!await tx.machine.findFirst({ where: { id: input.machineId, accountId } })) throw new ScheduledTaskError('machine-not-found', 404);
                const row = await read(tx, accountId, taskKey(input.id));
                const previous = decode<StoredTask>(row);
                // Older clients omit this field even when they merely pause a registered program.
                const executionKind = input.executionKind ?? previous?.executionKind;
                if (executionKind === 'local-handler' && !input.newChatEachRun) throw new ScheduledTaskError('local-handler-requires-independent-runs', 400);
                if (row && expectedVersion === -1 && previous && Object.entries(input).every(([key, value]) => JSON.stringify(previous[key as keyof StoredTask]) === JSON.stringify(value))) return { task: previous };
                if ((row?.version ?? -1) !== expectedVersion || previous?.deleted) throw new ScheduledTaskError('version-conflict');
                if (!previous && (await rows(tx, accountId, SCHEDULED_TASK_PREFIX + 'task:')).filter(r => !decode<StoredTask>(r)!.deleted).length >= 100) throw new ScheduledTaskError('task-limit', 429);
                const previousBusyRunId = previous?.activeRunId ?? previous?.pendingGenericRunId ?? null;
                if (previousBusyRunId && (resetBinding || input.machineId !== previous!.machineId)) throw new ScheduledTaskError('task-busy');
                if (previous && input.machineId !== previous.machineId && !resetBinding) throw new ScheduledTaskError('binding-reset-required');

                // Resolve explicit conversation binding (allow binding to an existing session or unbinding).
                let conversationSessionId: string | null = resetBinding ? null : (previous?.conversationSessionId ?? null);
                let explicitConversationBinding: boolean = resetBinding ? false : Boolean(previous?.explicitConversationBinding);
                let bindingBumped = resetBinding;
                if (input.newChatEachRun && !input.conversationSessionId) {
                    explicitConversationBinding = false;
                }
                if (input.conversationSessionId !== undefined) {
                    if (input.conversationSessionId !== null) {
                        if (input.newChatEachRun) throw new ScheduledTaskError('bound-session-requires-shared-chat', 400);
                        if (!await tx.session.findFirst({ where: { id: input.conversationSessionId, accountId } })) {
                            throw new ScheduledTaskError('session-not-found', 404);
                        }
                        // Validate write-fence compatibility inside the same serializable transaction.
                        const fencedRows = await lockConversationRows(tx, accountId, [input.conversationSessionId]);
                        if (fencedRows.get(input.conversationSessionId)?.conversationWriteRootSessionId) {
                            throw new ScheduledTaskError('conversation-write-fence-required', 428);
                        }
                        if (previousBusyRunId && previous!.conversationSessionId !== input.conversationSessionId) {
                            throw new ScheduledTaskError('task-busy');
                        }
                        if (previous && previous.conversationSessionId !== input.conversationSessionId) {
                            bindingBumped = true;
                        }
                        conversationSessionId = input.conversationSessionId;
                        explicitConversationBinding = true;
                    } else {
                        if (previousBusyRunId && previous!.conversationSessionId !== null) {
                            throw new ScheduledTaskError('task-busy');
                        }
                        if (previous && previous.conversationSessionId !== null) {
                            bindingBumped = true;
                        }
                        conversationSessionId = null;
                        explicitConversationBinding = false;
                    }
                }

                const scheduleUnchanged = Boolean(
                    previous &&
                    previous.enabled === input.enabled &&
                    isSameScheduleRule(previous.rule, input.rule),
                );
                if (!scheduleUnchanged && input.rule.type === 'once' && input.rule.at <= now() && (input.enabled || !previous)) {
                    throw new ScheduledTaskError('time-must-be-future', 400);
                }

                const nextAt = !input.enabled
                    ? null
                    : scheduleUnchanged
                        ? previous!.nextAt
                        : nextScheduledAt(input.rule, now());

                const { conversationSessionId: _inputConv, ...restInput } = input;
                const next: StoredTask = {
                    ...restInput,
                    executionKind,
                    version: (row?.version ?? -1) + 1,
                    createdAt: previous?.createdAt ?? now(),
                    updatedAt: now(),
                    nextAt,
                    activeRunId: previous?.activeRunId ?? null,
                    ...(previous?.pendingGenericRunId ? { pendingGenericRunId: previous.pendingGenericRunId } : {}),
                    conversationSessionId,
                    ...(explicitConversationBinding ? { explicitConversationBinding: true } : {}),
                    bindingVersion: (previous?.bindingVersion ?? 0) + (bindingBumped ? 1 : 0),
                    ...(previous?.lastRunAt !== undefined ? { lastRunAt: previous.lastRunAt } : {}),
                    ...(previous?.lastRunStatus !== undefined ? { lastRunStatus: previous.lastRunStatus } : {}),
                    ...(previous?.lastRunError !== undefined ? { lastRunError: previous.lastRunError } : {}),
                    ...(previous?.lastRunSessionId !== undefined ? { lastRunSessionId: previous.lastRunSessionId } : {}),
                    ...(previous?.runCount !== undefined ? { runCount: previous.runCount } : {}),
                    ...(previous?.webhookEnabled !== undefined ? { webhookEnabled: previous.webhookEnabled } : {}),
                    ...(previous?.queuedRunIds?.length ? { queuedRunIds: previous.queuedRunIds, queuedRunCount: previous.queuedRunIds.length } : {}),
                };
                // Cancel stale queued runs when binding changes so runs never execute against a retired conversation.
                if (bindingBumped && next.queuedRunIds?.length) {
                    const instant = now();
                    for (const queuedId of next.queuedRunIds) {
                        const qRow = await read(tx, accountId, runKey(next.id, queuedId));
                        const qRun = decode<ScheduledRun>(qRow);
                        if (qRun && qRun.status === 'pending') {
                            await write(tx, accountId, qRow!.key, recordRunTransition(qRun, {
                                ...qRun, status: 'cancelled', reason: 'binding-unavailable', finishedAt: instant, updatedAt: instant,
                            }), qRow);
                        }
                    }
                    next.queuedRunIds = [];
                    next.queuedRunCount = 0;
                }
                let promotedRun: ScheduledRun | undefined;
                if (!input.enabled) {
                    // Pausing a webhook-only task pauses & drains its pending/queued webhook runs too;
                    // pausing a timed/local-handler schedule preserves legacy webhook behavior.
                    promotedRun = await cancelPending(tx, accountId, next, input.rule.type !== 'webhook');
                }
                // If an existing timed task with a legacy webhook: credential is converted to webhook-only,
                // migrate its credential atomically into wh-v2: and clear legacy webhook: so rollback to HEAD fails closed (401).
                if (input.rule.type === 'webhook') {
                    const legacyKey = webhookKey(input.id);
                    const legacyRow = await read(tx, accountId, legacyKey);
                    const legacyCred = decode<StoredWebhookCredential>(legacyRow);
                    if (legacyCred && (legacyCred.enabled || legacyCred.hash)) {
                        const v2Key = webhookV2Key(input.id);
                        const v2Row = await read(tx, accountId, v2Key);
                        if (!decode<StoredWebhookCredential>(v2Row)) {
                            await write(tx, accountId, v2Key, legacyCred, v2Row);
                        }
                        await write(tx, accountId, legacyKey, { enabled: false, hash: null }, legacyRow);
                    }
                }
                await write(tx, accountId, taskKey(input.id), next, row);
                return { task: next, promotedRun };
            });
            emit({ accountId, task: saved.task, ...(saved.promotedRun ? { run: saved.promotedRun } : {}) });
            return toPublicTask(saved.task);
        },
        async remove(accountId: string, id: string, version: number): Promise<void> {
            const task = await transaction(async tx => {
                const { row, task } = await readTask(tx, accountId, id);
                if (row.version !== version) throw new ScheduledTaskError('version-conflict');
                await cancelPending(tx, accountId, task);
                const credentialKey = webhookKey(id);
                const v2CredentialKey = webhookV2Key(id);
                await write(tx, accountId, credentialKey, { enabled: false, hash: null, signature: null, secret: null, filters: [], maxDeliveryAgeMinutes: null }, await read(tx, accountId, credentialKey));
                const existingV2 = await read(tx, accountId, v2CredentialKey);
                if (existingV2) {
                    await write(tx, accountId, v2CredentialKey, { enabled: false, hash: null, signature: null, secret: null, filters: [], maxDeliveryAgeMinutes: null }, existingV2);
                }
                const next = { ...task, deleted: true, enabled: false, webhookEnabled: false, nextAt: null, updatedAt: now(), version: row.version + 1 };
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
                const effectiveActiveId = task.activeRunId ?? task.pendingGenericRunId ?? null;
                if (effectiveActiveId) {
                    const active = await readRun(tx, accountId, id, effectiveActiveId);
                    if (active.run.status === 'pending' && !active.run.webhookPayload) {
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
        async runNow(
            accountId: string,
            taskId: string,
            requestId: string,
            webhook?: { token: string; input: NonNullable<ScheduledRun['webhookInput']> },
            expectedConversationSessionId?: string,
            expectedVersion?: number,
        ): Promise<ScheduledRun> {
            if (webhook) webhook = { ...webhook, input: TaskWebhookInputSchema.parse(webhook.input) };
            const change = await transaction(async tx => {
                const { row, task } = await readTask(tx, accountId, taskId);
                if (task.deleted) throw new ScheduledTaskError('task-not-found', 404);
                if (expectedVersion !== undefined && row.version !== expectedVersion) {
                    throw new ScheduledTaskError('version-conflict', 409);
                }
                if (expectedConversationSessionId !== undefined && task.conversationSessionId !== expectedConversationSessionId) {
                    throw new ScheduledTaskError('binding-changed', 409);
                }
                if (!webhook && task.rule.type === 'webhook') {
                    throw new ScheduledTaskError('webhook-payload-required', 400);
                }
                if (webhook) {
                    const credential = await readWebhookCredential(tx, accountId, taskId);
                    if (!credential?.enabled || !credential.hash || !timingSafeStringEquals(credential.hash, sha256Hex(webhook.token))) {
                        throw new ScheduledTaskError('webhook-unauthorized', 401);
                    }
                    // Pausing a webhook-only task blocks all external webhook endpoints consistently.
                    if (task.rule.type === 'webhook' && !task.enabled) {
                        throw new ScheduledTaskError('task-paused', 409);
                    }
                    // Never let the legacy token-only endpoint bypass HMAC signatures, payload filters, or max delivery age.
                    if (credential.signature || (credential.filters && credential.filters.length > 0) || credential.maxDeliveryAgeMinutes) {
                        throw new ScheduledTaskError('webhook-policy-requires-generic-hook', 403);
                    }
                }
                const requestKey = `${SCHEDULED_TASK_PREFIX}${webhook ? 'webhook-request' : 'request'}:${taskId}:${requestId}`;
                const fingerprint = webhook ? sha256Hex(JSON.stringify(Object.fromEntries(Object.entries(webhook.input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))) : null;
                const priorRequest = decode<{ runId: string; fingerprint?: string | null }>(await read(tx, accountId, requestKey));
                if (priorRequest && webhook && priorRequest.fingerprint !== fingerprint) throw new ScheduledTaskError('idempotency-conflict');
                if (priorRequest) return { accountId, task, run: (await readRun(tx, accountId, taskId, priorRequest.runId)).run, changed: false };
                const existing = decode<ScheduledRun>(await read(tx, accountId, runKey(taskId, requestId)));
                if (existing && !webhook) return { accountId, task, run: existing, changed: false };
                const effectiveActiveId = task.activeRunId ?? task.pendingGenericRunId ?? null;
                if (effectiveActiveId) {
                    if (webhook) throw new ScheduledTaskError('task-busy');
                    await write(tx, accountId, requestKey, { runId: effectiveActiveId }, null);
                    return { accountId, task, run: (await readRun(tx, accountId, taskId, effectiveActiveId)).run, changed: false };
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
        async claim(
            accountId: string,
            machineId: string,
            taskWebhookProtocol?: 1,
            localHandlerProtocol?: 1,
            maxNewClaims = Number.MAX_SAFE_INTEGER,
            genericWebhookProtocol?: 1,
        ): Promise<ScheduledRunClaim[]> {
            if (!await database.machine.findFirst({ where: { id: machineId, accountId } })) throw new ScheduledTaskError('machine-not-found', 404);
            const { claimedChanges, expiredChanges } = await transaction(async tx => {
                const result: Array<ScheduledTaskChange & { deliveryAuthorized: boolean }> = [];
                const expiredEvents: ScheduledTaskChange[] = [];
                let granted = 0;
                for (const row of await rows(tx, accountId, SCHEDULED_TASK_PREFIX + 'task:')) {
                    const task = decode<StoredTask>(row)!;
                    // Never resurrect pendingGenericRunId or grant pending runs for tasks soft-deleted on an older HEAD binary.
                    const effectiveActiveId = task.activeRunId ?? (task.deleted ? null : (task.pendingGenericRunId ?? null));
                    if (!effectiveActiveId) continue;
                    let active = await readRun(tx, accountId, task.id, effectiveActiveId);
                    if (active.run.machineId !== machineId || isScheduledRunTerminal(active.run.status)) continue;
                    if (task.deleted && active.run.status === 'pending') continue;

                    let taskUpdated = false;
                    let lastExpired: ScheduledRun | undefined;

                    // Enforce maxDeliveryAgeMinutes before granting a pending generic webhook run.
                    if (active.run.status === 'pending' && active.run.webhookPayload) {
                        const cred = await readWebhookCredential(tx, accountId, task.id);
                        const maxAge = cred?.maxDeliveryAgeMinutes ?? null;
                        while (active.run.status === 'pending' && await isWebhookRunExpired(tx, accountId, task.id, active.run, maxAge)) {
                            const instant = now();
                            const expired = recordRunTransition(active.run, {
                                ...active.run, status: 'cancelled', reason: 'delivery-expired', finishedAt: instant, updatedAt: instant,
                            });
                            await write(tx, accountId, active.row.key, expired, active.row);
                            await markDeliveryExpired(tx, accountId, task.id, active.run.webhookDeliveryId);
                            lastExpired = expired;
                            if (task.pendingGenericRunId === active.run.id) task.pendingGenericRunId = null;
                            if (task.activeRunId === active.run.id) task.activeRunId = null;
                            const promoted = await promoteNextQueuedRun(tx, accountId, task, maxAge);
                            taskUpdated = true;
                            if (!promoted) break;
                            active = await readRun(tx, accountId, task.id, promoted.id);
                        }
                    }

                    const currentActiveId = task.activeRunId ?? task.pendingGenericRunId ?? null;
                    // Older daemons strip unknown wire fields and lack explicit-binding first-delivery resolution;
                    // gate legacy webhookInput on taskWebhookProtocol=1 and v2 capabilities (webhookPayload or
                    // explicitConversationBinding) strictly on genericWebhookProtocol=1.
                    const canProcessRun = Boolean(currentActiveId)
                        && active.run.machineId === machineId
                        && !isScheduledRunTerminal(active.run.status)
                        && !(active.run.webhookInput && taskWebhookProtocol !== 1)
                        && !((active.run.webhookPayload || active.run.explicitConversationBinding) && genericWebhookProtocol !== 1)
                        && !(active.run.executionKind === 'local-handler' && localHandlerProtocol !== 1);

                    if (!canProcessRun) {
                        if (taskUpdated) {
                            task.version = row.version + 1;
                            task.updatedAt = now();
                            await write(tx, accountId, row.key, task, row);
                            if (lastExpired) expiredEvents.push({ accountId, task, run: lastExpired });
                        }
                        continue;
                    }

                    const deliveryAuthorized = active.run.status === 'pending';
                    if (deliveryAuthorized) {
                        if (granted >= maxNewClaims) {
                            if (taskUpdated) {
                                task.version = row.version + 1;
                                task.updatedAt = now();
                                await write(tx, accountId, row.key, task, row);
                                if (lastExpired) expiredEvents.push({ accountId, task, run: lastExpired });
                            }
                            continue;
                        }
                        granted++;
                        const instant = now();
                        const startupTimeout = active.run.explicitConversationBinding
                            ? SCHEDULED_BOUND_STARTUP_TIMEOUT_MS
                            : SCHEDULED_STARTUP_TIMEOUT_MS;
                        active.run = recordRunTransition(active.run, {
                            ...active.run, status: 'claimed', claimId: randomUUID(), updatedAt: instant, deadlineAt: instant + startupTimeout,
                        });
                        await write(tx, accountId, active.row.key, active.run, active.row);
                        if (task.pendingGenericRunId === active.run.id) {
                            task.pendingGenericRunId = null;
                            task.activeRunId = active.run.id;
                            taskUpdated = true;
                        }
                    }
                    if (taskUpdated) {
                        task.version = row.version + 1;
                        task.updatedAt = now();
                        await write(tx, accountId, row.key, task, row);
                        if (lastExpired) expiredEvents.push({ accountId, task, run: lastExpired });
                    }
                    result.push({ accountId, task, run: active.run, deliveryAuthorized });
                }
                return { claimedChanges: result, expiredChanges: expiredEvents };
            });
            for (const change of expiredChanges) emit(change);
            for (const change of claimedChanges) if (change.deliveryAuthorized) emit(change);
            return claimedChanges.map(change => ({ ...change.run!, deliveryAuthorized: change.deliveryAuthorized }));
        },
        async report(accountId: string, taskId: string, id: string, raw: ScheduledRunReport,
            expectedDeadline?: Pick<ScheduledRun, 'status' | 'updatedAt' | 'deadlineAt'>): Promise<ScheduledRun> {
            const report = ScheduledRunReportSchema.parse(raw);
            const outcome = await transaction(async tx => {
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
                const allowDeletedRecordedSessionOnFailure =
                    report.status === 'failed' || report.status === 'uncertain' || report.status === 'cancelled';
                if (report.sessionId) {
                    const reuseRecordedSessionOnFailure = allowDeletedRecordedSessionOnFailure && report.sessionId === run.sessionId;
                    if (!reuseRecordedSessionOnFailure && !await tx.session.findFirst({ where: { id: report.sessionId, accountId } })) {
                        throw new ScheduledTaskError('session-not-found', 404);
                    }
                    if (report.sessionId !== run.sessionId) {
                        const rows = await lockConversationRows(tx, accountId, [report.sessionId]);
                        if (rows.get(report.sessionId)!.conversationWriteRootSessionId) throw new ScheduledTaskError('conversation-write-fence-required', 428);
                    }
                }
                let taskModified = false;
                if (!run.newChatEachRun && report.sessionId && task.bindingVersion === run.bindingVersion) {
                    if (task.conversationSessionId && task.conversationSessionId !== report.sessionId) throw new ScheduledTaskError('run-binding-conflict');
                    if (!task.conversationSessionId) {
                        task.conversationSessionId = report.sessionId;
                        taskModified = true;
                    }
                }
                if (run.executionKind === 'local-handler') {
                    if (report.sessionId || report.turnId || report.status === 'waiting-for-input') throw new ScheduledTaskError('local-handler-binding-invalid', 400);
                } else if (['running', 'waiting-for-input', 'completed'].includes(report.status) && (!report.sessionId || !report.turnId)) throw new ScheduledTaskError('turn-required', 400);
                const processorStartupFailed = report.status === 'failed' && report.reason === 'processor-startup-failed'
                    && run.status === 'claimed' && !run.turnId && !report.turnId && !!run.sessionId && report.sessionId === run.sessionId;
                if (report.reason === 'processor-startup-failed' && !processorStartupFailed) throw new ScheduledTaskError('turn-required', 400);
                if (run.sessionId && ['failed', 'cancelled'].includes(report.status) && !report.turnId && report.reason !== 'input-rejected' && report.reason !== 'binding-unavailable' && report.reason !== 'configuration-invalid' && report.reason !== 'payload-too-large' && !processorStartupFailed) throw new ScheduledTaskError('turn-required', 400);
                if (report.status === 'claimed' && run.status !== 'claimed') return { accountId, task, run, changed: false };
                const instant = now();
                const wasTerminal = isScheduledRunTerminal(run.status);
                const next = recordRunTransition(run, { ...run, ...report, sessionId: report.sessionId ?? run.sessionId, turnId: report.turnId ?? run.turnId,
                    reportSequence: report.sequence ?? run.reportSequence,
                    reason: report.reason ?? null, updatedAt: instant, startedAt: run.startedAt ?? (report.status === 'running' ? instant : null),
                    deadlineAt: isScheduledRunTerminal(report.status) ? null : report.status === 'running' && !run.turnId ? instant + SCHEDULED_EXECUTION_TIMEOUT_MS : run.deadlineAt,
                    finishedAt: isScheduledRunTerminal(report.status) ? instant : null });
                await write(tx, accountId, row.key, next, row);

                let promotedRun: ScheduledRun | undefined;
                if (isScheduledRunTerminal(next.status) && task.activeRunId === id) {
                    if (processorStartupFailed) detachRunConversation(task, run);
                    updateTaskRunSummary(task, next, wasTerminal);
                    task.activeRunId = null;
                    promotedRun = await promoteNextQueuedRun(tx, accountId, task);
                    taskModified = true;
                }
                if (taskModified) {
                    task.version = taskRow.version + 1;
                    task.updatedAt = now();
                    await write(tx, accountId, taskRow.key, task, taskRow);
                }
                await prune(tx, accountId, taskId);
                return { accountId, task, run: next, promotedRun, changed: true };
            });
            if (outcome.changed) {
                emit({ accountId: outcome.accountId, task: outcome.task, run: outcome.run });
                if (outcome.promotedRun) {
                    emit({ accountId: outcome.accountId, task: outcome.task, run: outcome.promotedRun });
                }
            }
            return outcome.run;
        },
        async deliver(accountId: string, taskId: string, runId: string, input: { claimId: string; content: string; expectedSessionSeq?: number; expectedMetadataVersion?: number }): Promise<void> {
            const created = await transaction(async tx => {
                const { task } = await readTask(tx, accountId, taskId);
                const { run } = await readRun(tx, accountId, taskId, runId);
                if (run.claimId !== input.claimId || !run.sessionId || run.status !== 'claimed' || task.activeRunId !== runId) throw new ScheduledTaskError('delivery-unavailable');
                // All v2 runs (generic webhooks or explicit conversation bindings) require atomic metadataVersion fencing.
                if ((run.explicitConversationBinding || run.webhookPayload) && input.expectedMetadataVersion === undefined) {
                    throw new ScheduledTaskError('metadata-version-required', 400);
                }
                let conversationRows: Awaited<ReturnType<typeof lockConversationRows>>;
                try {
                    conversationRows = await lockConversationRows(tx, accountId, [run.sessionId]);
                } catch (error) {
                    if (error instanceof ConversationWriteError && error.status === 404) {
                        throw new ScheduledTaskError('conversation-changed', 409);
                    }
                    throw error;
                }
                const localId = `scheduled:${runId}`;
                const prior = await tx.sessionMessage.findFirst({ where: { sessionId: run.sessionId, localId } });
                if (prior) {
                    const previous = prior.content as { t?: unknown; c?: unknown } | null;
                    if (previous?.t !== 'encrypted' || previous.c !== input.content) throw new ScheduledTaskError('delivery-unavailable');
                    return null;
                }
                if (conversationRows.get(run.sessionId)!.conversationWriteRootSessionId) throw new ScheduledTaskError('conversation-write-fence-required', 428);
                let nextSeq: number;
                if (input.expectedSessionSeq !== undefined || input.expectedMetadataVersion !== undefined) {
                    const changed = await tx.session.updateMany({
                        where: {
                            id: run.sessionId,
                            accountId,
                            ...(input.expectedSessionSeq !== undefined ? { seq: input.expectedSessionSeq } : {}),
                            ...(input.expectedMetadataVersion !== undefined ? { metadataVersion: input.expectedMetadataVersion } : {}),
                        },
                        data: { seq: { increment: 1 } },
                    });
                    if (changed.count !== 1) throw new ScheduledTaskError('conversation-changed');
                    nextSeq = input.expectedSessionSeq !== undefined
                        ? input.expectedSessionSeq + 1
                        : (await tx.session.findUniqueOrThrow({ where: { id: run.sessionId }, select: { seq: true } })).seq;
                } else {
                    const updated = await tx.session.update({ where: { id: run.sessionId }, data: { seq: { increment: 1 } }, select: { seq: true } });
                    nextSeq = updated.seq;
                }
                const content = { t: 'encrypted' as const, c: input.content };
                const message = await tx.sessionMessage.create({ data: { sessionId: run.sessionId, seq: nextSeq, localId, content } });
                const [userSeq] = await allocateUserSeqBatch(accountId, 1, tx);
                return { accountId, sessionId: run.sessionId, userSeq, message: { ...message, content } };
            });
            if (created) options.onMessage?.(created);
        },
        async abandon(accountId: string, taskId: string, id: string): Promise<void> {
            const outcome = await transaction(async tx => {
                const { row: taskRow, task } = await readTask(tx, accountId, taskId);
                const { row, run } = await readRun(tx, accountId, taskId, id);
                if (!['uncertain', 'waiting-for-input'].includes(run.status)) throw new ScheduledTaskError('run-not-blocked');
                const instant = now();
                const ended = recordRunTransition(run, {
                    ...run, status: 'cancelled', reason: 'tracking-ended', updatedAt: instant, finishedAt: instant,
                });
                await write(tx, accountId, row.key, ended, row);
                let promotedRun: ScheduledRun | undefined;
                if (task.activeRunId === id) {
                    detachRunConversation(task, run);
                    task.activeRunId = null;
                    updateTaskRunSummary(task, ended, false);
                    promotedRun = await promoteNextQueuedRun(tx, accountId, task);
                    task.version = taskRow.version + 1; task.updatedAt = now();
                    await write(tx, accountId, taskRow.key, task, taskRow);
                }
                await prune(tx, accountId, taskId);
                return { accountId, task, run: ended, promotedRun };
            });
            emit({ accountId: outcome.accountId, task: outcome.task, run: outcome.run });
            if (outcome.promotedRun) {
                emit({ accountId: outcome.accountId, task: outcome.task, run: outcome.promotedRun });
            }
        },
    };
}
