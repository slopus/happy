/** Screen-scoped scheduling state. Refreshes follow user actions/socket events, never a timer. */
import {
    ScheduledTaskSchema,
    ScheduledRunSchema,
    ScheduledTaskConfigSchema,
    ScheduledTaskWebhookStatusSchema,
    ScheduledTaskWebhookDeliverySchema,
    ScheduledTaskWebhookDeliverySummarySchema,
    type ScheduledTask,
    type ScheduledTaskConfig,
    type ScheduledTaskInput,
    type ScheduledRun,
    type ScheduledTaskWebhookStatus,
    type ScheduledTaskWebhookDelivery,
    type ScheduledTaskWebhookDeliverySummary,
    type ScheduledTaskWebhookFilter,
    type ScheduledTaskWebhookSignature,
} from '@slopus/happy-wire';
import type { AuthCredentials } from '@/auth/tokenStorage';
import type { Encryption } from '@/sync/encryption/encryption';
import { getServerUrl } from './serverConfig';
import { getHappyClientId } from './apiSocket';

export interface DecryptedScheduledTask extends ScheduledTask { config: ScheduledTaskConfig | null }
export interface ScheduledTasksSnapshot {
    tasks: DecryptedScheduledTask[];
    loading: boolean;
    error: string | null;
    revision: number;
    accountGeneration: number;
    histories: Record<string, ScheduledRun[]>;
}
export interface ConfigureWebhookOptions {
    enabled?: boolean;
    rotate?: boolean;
    signature?: (ScheduledTaskWebhookSignature & { secret?: string }) | null;
    filters?: ScheduledTaskWebhookFilter[];
    maxDeliveryAgeMinutes?: number | null;
}
export interface ConfigureWebhookResult {
    enabled: boolean;
    token?: string;
    hookPath?: string;
    hasSecret?: boolean;
    signature?: ScheduledTaskWebhookSignature | null;
    filters?: ScheduledTaskWebhookFilter[];
    maxDeliveryAgeMinutes?: number | null;
}

export class ScheduledTasksRequestError extends Error {
    constructor(public readonly code: string) {
        super(code);
    }
}

export function buildScheduledWebhookUrl(taskId: string, hookPath?: string | null): string {
    const base = getServerUrl().replace(/\/$/, '');
    if (hookPath) return `${base}${hookPath}`;
    return `${base}/v1/hooks/${taskId}`;
}

export function createScheduledTasksController(getCredentials: () => AuthCredentials | undefined, getEncryption: () => Encryption | undefined) {
    let state: ScheduledTasksSnapshot = { tasks: [], loading: false, error: null, revision: 0, accountGeneration: 0, histories: {} };
    let owner: AuthCredentials | undefined;
    let legacyVisible = false;
    let visibleRetainCount = 0;
    let sequence = 0;
    let accountGeneration = 0;
    const listeners = new Set<() => void>();
    const historySequences = new Map<string, number>();
    const pendingRunRequestIds = new Map<string, string>();
    const pendingCreateCiphertexts = new Map<string, { configJson: string; ciphertext: string }>();
    const isVisible = () => legacyVisible || visibleRetainCount > 0;
    const publish = (patch: Partial<ScheduledTasksSnapshot>) => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
    function captureAccount() {
        const captured = owner, generation = accountGeneration;
        return () => { if (captured !== owner || captured !== getCredentials() || generation !== accountGeneration) throw new ScheduledTasksRequestError('account-changed'); };
    }
    async function request(path: string, method = 'GET', body?: unknown) {
        const credentials = getCredentials();
        const server = getServerUrl(), generation = accountGeneration;
        if (!credentials || credentials !== owner) throw new ScheduledTasksRequestError('authentication-required');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(`${server.replace(/\/$/, '')}/v1/scheduled-tasks${path}`, {
                method,
                signal: controller.signal,
                cache: 'no-store',
                headers: {
                    Authorization: `Bearer ${credentials.token}`,
                    'X-Happy-Client': getHappyClientId(),
                    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            const value = await response.json().catch(() => null);
            if (generation !== accountGeneration || server !== getServerUrl() || credentials !== owner || credentials !== getCredentials()) throw new ScheduledTasksRequestError('account-changed');
            if (!response.ok) throw new ScheduledTasksRequestError(response.status === 404 && (path === '' || path === '?protocol=2') ? 'server-unavailable' : typeof value?.error === 'string' ? value.error : 'request-failed');
            return value;
        } catch (error) {
            if (error instanceof ScheduledTasksRequestError) throw error;
            throw new ScheduledTasksRequestError('network-error');
        } finally {
            clearTimeout(timeout);
        }
    }
    async function refresh(force = false): Promise<void> {
        if ((!isVisible() && !force) || !owner) return;
        const currentOwner = owner, current = ++sequence;
        publish({ loading: true });
        try {
            const raw = await request('?protocol=2');
            const rawTasks = Array.isArray(raw?.tasks) ? raw.tasks : [];
            const validTasks: ScheduledTask[] = [];
            for (const entry of rawTasks) {
                const parsedTask = ScheduledTaskSchema.safeParse(entry);
                if (parsedTask.success) validTasks.push(parsedTask.data);
            }
            const tasks = await Promise.all(validTasks.map(async task => {
                const encryption = getEncryption()?.getMachineEncryption(task.machineId);
                const parsed = ScheduledTaskConfigSchema.safeParse(encryption ? await encryption.decryptRaw(task.encryptedConfig) : null);
                return { ...task, config: parsed.success ? parsed.data : null };
            }));
            if (current === sequence && currentOwner === owner) publish({ tasks, loading: false, error: null, revision: state.revision + 1 });
        } catch (error) {
            if (current === sequence && currentOwner === owner) publish({ loading: false, error: error instanceof ScheduledTasksRequestError ? error.code : 'request-failed' });
        }
    }
    return {
        subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        getSnapshot: () => state,
        beginAccount() {
            owner = getCredentials();
            sequence++;
            accountGeneration++;
            historySequences.clear();
            pendingRunRequestIds.clear();
            pendingCreateCiphertexts.clear();
            publish({ tasks: [], histories: {}, loading: false, error: null, revision: 0, accountGeneration });
            if (isVisible()) void refresh();
        },
        setVisible(value: boolean) {
            legacyVisible = value;
            if (value) void refresh();
        },
        retainVisible() {
            visibleRetainCount++;
            void refresh();
            let released = false;
            return () => {
                if (released) return;
                released = true;
                visibleRetainCount = Math.max(0, visibleRetainCount - 1);
            };
        },
        refresh,
        async history(taskId: string) {
            const captured = owner;
            const currentSeq = (historySequences.get(taskId) ?? 0) + 1;
            historySequences.set(taskId, currentSeq);
            const value = await request(`/${taskId}/runs`);
            if (captured !== owner || currentSeq !== historySequences.get(taskId)) return;
            const runs = ScheduledRunSchema.array().parse(value.runs);
            if (captured === owner) publish({ histories: { ...state.histories, [taskId]: runs } });
        },
        getOrCreateRunRequestId(taskId: string, createId: () => string): string {
            let existing = pendingRunRequestIds.get(taskId);
            if (!existing) {
                existing = createId();
                pendingRunRequestIds.set(taskId, existing);
            }
            return existing;
        },
        clearRunRequestId(taskId: string, expectedRequestId?: string): void {
            if (expectedRequestId !== undefined && pendingRunRequestIds.get(taskId) !== expectedRequestId) return;
            pendingRunRequestIds.delete(taskId);
        },
        async save(input: Omit<ScheduledTaskInput, 'encryptedConfig'>, config: ScheduledTaskConfig, expectedVersion: number, resetBinding = false): Promise<ScheduledTask | undefined> {
            const assertAccount = captureAccount();
            const encryption = getEncryption()?.getMachineEncryption(input.machineId);
            if (!encryption) throw new ScheduledTasksRequestError('encryption-unavailable');
            const parsedConfig = ScheduledTaskConfigSchema.parse(config);
            const configJson = JSON.stringify(parsedConfig);
            const cached = expectedVersion === -1 ? pendingCreateCiphertexts.get(input.id) : undefined;
            let encryptedConfig: string;
            if (cached && cached.configJson === configJson) {
                // Reuse the exact ciphertext on create retries so lost-response retries hit the server's idempotent PUT check.
                encryptedConfig = cached.ciphertext;
            } else {
                encryptedConfig = await encryption.encryptRaw(parsedConfig);
                if (expectedVersion === -1) {
                    pendingCreateCiphertexts.set(input.id, { configJson, ciphertext: encryptedConfig });
                }
            }
            assertAccount();
            const response = await request(`/${input.id}`, 'PUT', { ...input, encryptedConfig, expectedVersion, resetBinding });
            pendingCreateCiphertexts.delete(input.id);
            const parsedSaved = ScheduledTaskSchema.safeParse(response?.task);
            await refresh(true);
            assertAccount();
            return parsedSaved.success ? parsedSaved.data : undefined;
        },
        async toggle(task: ScheduledTask, enabled = !task.enabled) {
            const assertAccount = captureAccount();
            const { id, machineId, rule, encryptedConfig, newChatEachRun, notificationPolicy, executionKind } = task;
            await request(`/${id}`, 'PUT', {
                id, machineId, rule, encryptedConfig, enabled, newChatEachRun, notificationPolicy, executionKind,
                expectedVersion: task.version,
            });
            await refresh(true);
            assertAccount();
        },
        async remove(task: ScheduledTask) {
            const assertAccount = captureAccount();
            await request(`/${task.id}`, 'DELETE', { expectedVersion: task.version });
            await refresh(true);
            assertAccount();
        },
        async runNow(taskId: string, requestId: string, expectedConversationSessionId?: string): Promise<ScheduledRun> {
            // Keep the exact response identity: a concurrent timer or another client can create a different run.
            const value = await request(`/${taskId}/run`, 'POST', {
                requestId,
                ...(expectedConversationSessionId ? { expectedConversationSessionId } : {}),
            });
            if (pendingRunRequestIds.get(taskId) === requestId) {
                pendingRunRequestIds.delete(taskId);
            }
            const run = ScheduledRunSchema.parse(value.run);
            if (run.taskId !== taskId) throw new ScheduledTasksRequestError('run-task-mismatch');
            const history = state.histories[taskId] ?? [];
            const existing = history.find(item => item.id === run.id);
            // A claim can share the acceptance timestamp and does not advance reportSequence.
            const newer = existing && (existing.updatedAt > run.updatedAt || existing.reportSequence > run.reportSequence
                || (existing.audit?.length ?? 0) > (run.audit?.length ?? 0)
                || (run.status === 'pending' && existing.status !== 'pending'));
            historySequences.set(taskId, (historySequences.get(taskId) ?? 0) + 1);
            if (!newer) {
                publish({ histories: { ...state.histories, [taskId]: [run, ...history.filter(item => item.id !== run.id)] } });
            }
            // Subsequent progress comes from scheduled-tasks-changed events, never a query loop.
            void refresh(true);
            return newer ? existing : run;
        },
        async abandon(taskId: string, runId: string) {
            const assertAccount = captureAccount();
            await request(`/${taskId}/runs/${runId}/abandon`, 'POST', {});
            await refresh(true);
            assertAccount();
            await this.history(taskId);
        },
        async getWebhook(taskId: string): Promise<ScheduledTaskWebhookStatus> {
            const value = await request(`/${taskId}/webhook`);
            return ScheduledTaskWebhookStatusSchema.parse(value);
        },
        async configureWebhook(taskId: string, options: ConfigureWebhookOptions): Promise<ConfigureWebhookResult> {
            const assertAccount = captureAccount();
            const value = await request(`/${taskId}/webhook`, 'POST', {
                ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
                rotate: Boolean(options.rotate),
                ...(options.signature !== undefined ? { signature: options.signature } : {}),
                ...(options.filters !== undefined ? { filters: options.filters } : {}),
                ...(options.maxDeliveryAgeMinutes !== undefined ? { maxDeliveryAgeMinutes: options.maxDeliveryAgeMinutes } : {}),
            });
            await refresh(true);
            assertAccount();
            return {
                enabled: typeof value?.enabled === 'boolean' ? value.enabled : Boolean(options.enabled),
                ...(typeof value?.token === 'string' ? { token: value.token } : {}),
                ...(typeof value?.hookPath === 'string' ? { hookPath: value.hookPath } : {}),
                ...(typeof value?.hasSecret === 'boolean' ? { hasSecret: value.hasSecret } : {}),
                ...(value?.signature !== undefined ? { signature: value.signature } : {}),
                ...(Array.isArray(value?.filters) ? { filters: value.filters } : {}),
                ...(value?.maxDeliveryAgeMinutes !== undefined ? { maxDeliveryAgeMinutes: value.maxDeliveryAgeMinutes } : {}),
            };
        },
        async listWebhookDeliveries(taskId: string): Promise<ScheduledTaskWebhookDeliverySummary[]> {
            const value = await request(`/${taskId}/webhook/deliveries`);
            return ScheduledTaskWebhookDeliverySummarySchema.array().parse(value?.deliveries ?? []);
        },
        async getWebhookDelivery(taskId: string, deliveryId: string): Promise<ScheduledTaskWebhookDelivery> {
            const value = await request(`/${taskId}/webhook/deliveries/${deliveryId}`);
            return ScheduledTaskWebhookDeliverySchema.parse(value?.delivery ?? value);
        },
        webhookUrl(taskId: string, hookPath?: string | null): string {
            return buildScheduledWebhookUrl(taskId, hookPath);
        },
    };
}
