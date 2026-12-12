import { afterEach, expect, it, vi } from 'vitest';
import { createScheduledTasksController } from './scheduledTasks';

vi.mock('./serverConfig', () => ({ getServerUrl: () => 'http://localhost:3005' }));
vi.mock('./apiSocket', () => ({ getHappyClientId: () => 'test' }));
afterEach(() => vi.unstubAllGlobals());

it('loads an already visible workspace when account initialization finishes', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ tasks: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    controller.setVisible(true);
    expect(fetch).not.toHaveBeenCalled();
    controller.beginAccount();
    await vi.waitFor(() => expect(controller.getSnapshot().revision).toBe(1));
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('does not replace a newer history response with an older running snapshot', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    const replies: Array<(response: Response) => void> = [];
    const run = { id: '00000000-0000-4000-8000-000000000001', taskId: '00000000-0000-4000-8000-000000000002', machineId: 'machine',
        scheduledAt: 100, createdAt: 100, updatedAt: 100, status: 'running', encryptedConfig: 'ciphertext', newChatEachRun: true,
        bindingVersion: 0, notificationPolicy: 'none', claimId: '00000000-0000-4000-8000-000000000003', sessionId: 'session', turnId: 'root',
        startedAt: 100, finishedAt: null, reason: null, missedUntil: null, deadlineAt: 86400100, conversationSessionId: null, reportSequence: 1 };
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => replies.push(resolve)));
    const first = controller.history('task');
    const second = controller.history('task');
    replies[1](new Response(JSON.stringify({ runs: [{ ...run, status: 'completed', finishedAt: 200, reportSequence: 2 }] }), { status: 200 }));
    await second;
    replies[0](new Response(JSON.stringify({ runs: [run] }), { status: 200 }));
    await first;
    expect(controller.getSnapshot().histories.task[0].status).toBe('completed');
});

const queuedRun = { id: '00000000-0000-4000-8000-000000000011', taskId: '00000000-0000-4000-8000-000000000012', machineId: 'machine',
    scheduledAt: 100, createdAt: 100, updatedAt: 100, status: 'pending', encryptedConfig: 'ciphertext', newChatEachRun: true,
    bindingVersion: 0, notificationPolicy: 'none', claimId: null, sessionId: null, turnId: null,
    startedAt: null, finishedAt: null, reason: null, missedUntil: null, deadlineAt: null, conversationSessionId: null, reportSequence: 0 };
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

it.each(['local-handler', 'agent', undefined] as const)('preserves the %s execution kind when toggling a task', async executionKind => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    const task = {
        id: queuedRun.taskId, machineId: 'machine', rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
        enabled: true, newChatEachRun: true, encryptedConfig: 'ciphertext', notificationPolicy: 'none',
        version: 3, nextAt: 500, createdAt: 100, updatedAt: 200,
        activeRunId: null, bindingVersion: 0, conversationSessionId: null, executionKind,
    } satisfies import('@slopus/happy-wire').ScheduledTask;
    const fetch = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(json(init?.method === 'PUT' ? {} : { tasks: [] })));
    vi.stubGlobal('fetch', fetch);

    await controller.toggle(task, false);

    const input = JSON.parse(fetch.mock.calls[0][1]?.body as string);
    expect(input).toEqual({
        id: task.id, machineId: task.machineId, rule: task.rule, encryptedConfig: task.encryptedConfig,
        enabled: false, newChatEachRun: true, notificationPolicy: 'none', expectedVersion: 3,
        ...(executionKind === undefined ? {} : { executionKind }),
    });
});

it('keeps audited and legacy runs in the same history', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    const audit = [{ at: 100, status: 'pending', reason: null }, { at: 110, status: 'claimed', reason: null }];
    const claimedRun = {
        ...queuedRun, id: '00000000-0000-4000-8000-000000000014', updatedAt: 110, status: 'claimed',
        claimId: '00000000-0000-4000-8000-000000000015', trigger: 'manual', audit,
    };
    vi.stubGlobal('fetch', () => Promise.resolve(json({ runs: [claimedRun, queuedRun] })));

    await controller.history(queuedRun.taskId);

    expect(controller.getSnapshot().histories[queuedRun.taskId]).toEqual([claimedRun, queuedRun]);
});

it('keeps a claimed audit event when the Run now response was issued in the same millisecond', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    const accepted = { ...queuedRun, trigger: 'manual', audit: [{ at: 100, status: 'pending', reason: null }] };
    const claimed = {
        ...accepted, status: 'claimed', claimId: '00000000-0000-4000-8000-000000000015',
        audit: [...accepted.audit, { at: 100, status: 'claimed', reason: null }],
    };
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => Promise.resolve(json(
        url.endsWith('/runs') ? { runs: [claimed] } : init?.method === 'POST' ? { run: accepted } : { tasks: [] },
    )));

    await controller.history(queuedRun.taskId);
    const result = await controller.runNow(queuedRun.taskId, '00000000-0000-4000-8000-000000000013');

    expect(result).toEqual(claimed);
    expect(controller.getSnapshot().histories[queuedRun.taskId]).toEqual([claimed]);
});

it('returns the exact accepted run without waiting for the list refresh', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    let resolveRefresh!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => init?.method === 'POST' ? Promise.resolve(json({ run: queuedRun })) : new Promise(resolve => { resolveRefresh = resolve; })));
    const run = await controller.runNow(queuedRun.taskId, '00000000-0000-4000-8000-000000000013');
    expect(run.id).toBe(queuedRun.id);
    expect(controller.getSnapshot().histories[queuedRun.taskId][0].id).toBe(queuedRun.id);
    resolveRefresh(json({ tasks: [] }));
});

it('does not let a history read started before Run now erase its newly accepted run', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    let resolveHistory!: (response: Response) => void;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => url.endsWith('/runs') ? new Promise(resolve => { resolveHistory = resolve; }) : Promise.resolve(json(init?.method === 'POST' ? { run: queuedRun } : { tasks: [] })));
    const staleHistory = controller.history(queuedRun.taskId);
    await controller.runNow(queuedRun.taskId, '00000000-0000-4000-8000-000000000013');
    resolveHistory(json({ runs: [] })); await staleHistory;
    expect(controller.getSnapshot().histories[queuedRun.taskId][0].id).toBe(queuedRun.id);
});

it('preserves a later report even when the Run now response has the same timestamp', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    const current = { ...queuedRun, status: 'running', reportSequence: 2, sessionId: 'exact-session', turnId: 'turn' };
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => Promise.resolve(json(url.endsWith('/runs') ? { runs: [current] } : init?.method === 'POST' ? { run: queuedRun } : { tasks: [] })));
    await controller.history(queuedRun.taskId);
    const result = await controller.runNow(queuedRun.taskId, '00000000-0000-4000-8000-000000000013');
    expect(result.sessionId).toBe('exact-session');
    expect(controller.getSnapshot().histories[queuedRun.taskId][0].status).toBe('running');
});

it('rejects a late run response after the account changes', async () => {
    let credentials = { token: 'first', secret: 'first' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    controller.beginAccount();
    let resolveRun!: (response: Response) => void;
    vi.stubGlobal('fetch', () => new Promise(resolve => { resolveRun = resolve; }));
    const result = controller.runNow(queuedRun.taskId, '00000000-0000-4000-8000-000000000013');
    credentials = { token: 'second', secret: 'second' }; controller.beginAccount();
    resolveRun(json({ run: queuedRun }));
    await expect(result).rejects.toThrow('account-changed');
    expect(controller.getSnapshot().histories).toEqual({});
});

it('does not report save success when the account changes during its refresh', async () => {
    let credentials = { token: 'first', secret: 'first' };
    const encryption = { getMachineEncryption: () => ({ encryptRaw: async () => 'ciphertext' }) } as unknown as import('@/sync/encryption/encryption').Encryption;
    const controller = createScheduledTasksController(() => credentials, () => encryption);
    controller.beginAccount();
    let resolveRefresh!: (response: Response) => void;
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => init?.method === 'PUT' ? Promise.resolve(json({})) : new Promise(resolve => { resolveRefresh = resolve; }));
    const result = controller.save({ id: queuedRun.taskId, machineId: 'machine', rule: { type: 'daily', time: '09:00', timezone: 'UTC' }, enabled: true, newChatEachRun: true, notificationPolicy: 'none' }, { title: 'test', prompt: 'test', directory: '/tmp', agent: 'codex', permissionMode: 'read-only' }, -1);
    await vi.waitFor(() => expect(resolveRefresh).toBeDefined());
    credentials = { token: 'second', secret: 'second' }; controller.beginAccount();
    resolveRefresh(json({ tasks: [] }));
    await expect(result).rejects.toThrow('account-changed');
    expect(controller.getSnapshot().tasks).toEqual([]);
});

it('ref-counts multiple visible surfaces via retainVisible and configures/lists webhooks', async () => {
    const credentials = { token: 'test', secret: 'test' };
    const controller = createScheduledTasksController(() => credentials, () => undefined);
    const fetch = vi.fn((url: string, init?: RequestInit) => {
        if (url.endsWith('/webhook') && init?.method === 'POST') {
            return Promise.resolve(json({
                enabled: true,
                token: 'acc.secret-token',
                hookPath: `/v1/hooks/${queuedRun.taskId}/acc.secret-token`,
                hasSecret: false,
                signature: null,
                filters: [],
                maxDeliveryAgeMinutes: null,
            }));
        }
        if (url.endsWith('/webhook/deliveries')) {
            return Promise.resolve(json({
                deliveries: [{
                    id: '00000000-0000-4000-8000-000000000088',
                    taskId: queuedRun.taskId,
                    receivedAt: 1234,
                    method: 'POST',
                    contentType: 'application/json',
                    bodyBytes: 32,
                    bodyTruncated: false,
                    outcome: 'accepted',
                    signatureVerified: true,
                    runId: queuedRun.id,
                    error: null,
                    query: '',
                    headers: { 'content-type': 'application/json' },
                    body: '{"url":"https://example.com"}',
                }],
            }));
        }
        return Promise.resolve(json({ tasks: [] }));
    });
    vi.stubGlobal('fetch', fetch);
    controller.beginAccount();

    const releaseWorkspace = controller.retainVisible();
    const releaseRightPanel = controller.retainVisible();
    await vi.waitFor(() => expect(controller.getSnapshot().revision).toBeGreaterThanOrEqual(1));
    releaseWorkspace();
    // Still visible because right panel holds a retainer
    const beforeCalls = fetch.mock.calls.length;
    await controller.refresh();
    expect(fetch.mock.calls.length).toBe(beforeCalls + 1);
    releaseRightPanel();
    // Now invisible: non-forced refresh is a no-op
    await controller.refresh();
    expect(fetch.mock.calls.length).toBe(beforeCalls + 1);

    const configured = await controller.configureWebhook(queuedRun.taskId, { enabled: true, rotate: true });
    expect(configured.enabled).toBe(true);
    expect(configured.token).toBe('acc.secret-token');

    const deliveries = await controller.listWebhookDeliveries(queuedRun.taskId);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].outcome).toBe('accepted');
});
