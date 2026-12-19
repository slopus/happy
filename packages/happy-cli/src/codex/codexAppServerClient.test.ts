import { createRequire } from 'node:module';
import { readFileSync, renameSync } from 'node:fs';
import { setCodexServiceTier } from './codexServiceTier';
import { prepareCodexConversationConfiguration } from './codexConversationPreparation';
import { isReasoningEffort } from './reasoningEffort';
import { CODEX_ACCOUNT_CONFIG, CODEX_ACCOUNT_HTTP_PROVIDER, CODEX_ACCOUNT_PROVIDER, CODEX_ACCOUNT_OVERRIDES } from './codexAccountConfig';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { SandboxConfig } from '@/persistence';

const codeModeHostName = process.platform === 'win32'
    ? 'codex-code-mode-host.exe'
    : 'codex-code-mode-host';

const {
    mockExecFileSync,
    mockInitializeSandbox,
    mockWrapForMcpTransport,
    mockSandboxCleanup,
    mockSpawn,
} = vi.hoisted(() => ({
    mockExecFileSync: vi.fn(),
    mockInitializeSandbox: vi.fn(),
    mockWrapForMcpTransport: vi.fn(),
    mockSandboxCleanup: vi.fn(),
    mockSpawn: vi.fn(),
}));

vi.mock('node:child_process', () => ({
    execFile: (command: string, args: string[], optionsOrCb: any, maybeCb?: any) => {
        const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
        const opts = typeof optionsOrCb === 'function' ? undefined : optionsOrCb;
        queueMicrotask(() => {
            try {
                const stdout = mockExecFileSync(command, args, opts);
                cb?.(null, stdout ?? '', '');
            } catch (error) {
                cb?.(error, '', '');
            }
        });
        return { kill: vi.fn() };
    },
    execFileSync: mockExecFileSync,
    spawn: mockSpawn,
}));

vi.mock('cross-spawn', () => ({
    spawn: mockSpawn,
}));

vi.mock('@/sandbox/manager', () => ({
    initializeSandbox: mockInitializeSandbox,
    wrapForMcpTransport: mockWrapForMcpTransport,
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
}));

vi.mock('../package.json', () => ({
    default: { version: '0.0.1-test' },
}));

type MockRpcMessage = {
    id?: number;
    method?: string;
    params?: any;
    result?: any;
    error?: { code: number; message: string; data?: unknown };
};

function pushJsonLine(stdout: NodeJS.ReadableStream & { push: (chunk: string) => void }, payload: unknown) {
    stdout.push(JSON.stringify(payload) + '\n');
}

// Mock child process with stdin/stdout/stderr
function createMockProcess(opts?: {
    pid?: number;
    initializeDelayMs?: number;
    autoInitialize?: boolean;
    onRequest?: (msg: MockRpcMessage, stdout: NodeJS.ReadableStream & { push: (chunk: string) => void }) => void;
}) {
    const { Readable, Writable } = require('stream');
    const initializeDelayMs = opts?.initializeDelayMs ?? 5;
    const stdin = new Writable({ write: (_: any, __: any, cb: () => void) => cb() });
    const stdout = new Readable({ read() {} });
    const stderr = new Readable({ read() {} });
    const proc = Object.assign(new (require('events').EventEmitter)(), {
        stdin,
        stdout,
        stderr,
        pid: opts?.pid ?? 12345,
        kill: vi.fn(),
    });
    // Send initialize response immediately when stdin is written to
    const origWrite = stdin.write.bind(stdin);
    stdin.write = (data: any, ...args: any[]) => {
        try {
            const msg = JSON.parse(typeof data === 'string' ? data : data.toString());
            if (opts?.autoInitialize !== false && msg.method === 'initialize' && msg.id != null) {
                // Send response on next tick
                setTimeout(() => {
                    pushJsonLine(stdout, { id: msg.id, result: { userAgent: 'test' } });
                }, initializeDelayMs);
            }
            opts?.onRequest?.(msg, stdout);
        } catch {}
        return origWrite(data, ...args);
    };
    return proc;
}

async function createUnixSocketAppServer(
    onInitialize: (
        message: MockRpcMessage,
        connection: WebSocket,
        connectionIndex: number,
    ) => void,
): Promise<{
    socketPath: string;
    initializeRequests: MockRpcMessage[][];
    cleanup: () => Promise<void>;
}> {
    const tempDir = await mkdtemp(join(tmpdir(), 'paws-codex-capability-'));
    const socketPath = join(tempDir, 'app-server.sock');
    const server: Server = createServer();
    const webSocketServer = new WebSocketServer({ server });
    const connections = new Set<WebSocket>();
    const initializeRequests: MockRpcMessage[][] = [];

    webSocketServer.on('connection', (connection) => {
        const connectionIndex = initializeRequests.length;
        initializeRequests.push([]);
        connections.add(connection);
        connection.on('close', () => connections.delete(connection));
        connection.on('message', (data) => {
            const message = JSON.parse(data.toString()) as MockRpcMessage;
            if (message.method === 'initialize' && message.id !== undefined) {
                initializeRequests[connectionIndex].push(message);
                onInitialize(message, connection, connectionIndex);
            }
        });
    });

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(socketPath, () => {
            server.off('error', reject);
            resolve();
        });
    });

    return {
        socketPath,
        initializeRequests,
        cleanup: async () => {
            for (const connection of connections) {
                connection.terminate();
            }
            await new Promise<void>((resolve) => webSocketServer.close(() => resolve()));
            await new Promise<void>((resolve) => server.close(() => resolve()));
            await rm(tempDir, { recursive: true, force: true });
        },
    };
}

async function waitFor(predicate: () => boolean, timeoutMs: number = 1000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() >= deadline) {
            throw new Error(`Timed out after ${timeoutMs}ms`);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

const sandboxConfig: SandboxConfig = {
    enabled: true,
    workspaceRoot: '~/projects',
    sessionIsolation: 'workspace',
    customWritePaths: [],
    denyReadPaths: ['~/.ssh'],
    extraWritePaths: ['/tmp'],
    denyWritePaths: ['.env'],
    networkMode: 'allowed',
    allowedDomains: [],
    deniedDomains: [],
    allowLocalBinding: true,
};

describe('CodexAppServerClient sandbox integration', () => {
    it('reuses the acknowledged configuration of its unchanged fresh thread before sending the first turn', async () => {
        const requests: MockRpcMessage[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method !== 'thread/start') return;
            pushJsonLine(stdout, { id: message.id, result: { thread: { id: 'fresh' }, model: 'target-model',
                reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } } });
        } }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            await client.startThread({ model: 'target-model', effort: 'high', cwd: '/project', approvalPolicy: 'never', sandbox: 'read-only', mcpServers: { happy: {} } });
            const metadataAck = vi.fn(async () => {});
            await prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
                { client, assertCurrent: () => {}, acknowledge: metadataAck });
            expect(metadataAck).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ threadId: 'fresh', model: 'target-model', reasoningEffort: 'high' }));
            expect(requests.filter(request => request.method?.startsWith('thread/')).map(request => request.method)).toEqual(['thread/start']);
            expect(requests.some(request => request.method === 'turn/start')).toBe(false);
        } finally { await client.disconnect(); }
    });

    it.each(['settings', 'epoch', 'restored', 'mutation', 'permission', 'effort'] as const)('does not reuse a fresh configuration receipt after %s changes', async change => {
        const requests: MockRpcMessage[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method === 'thread/settings/update') { pushJsonLine(stdout, { id: message.id, result: {} }); return; }
            if (!['thread/start', 'thread/resume'].includes(message.method ?? '')) return;
            pushJsonLine(stdout, { id: message.id, result: { thread: { id: 'fresh' }, model: 'target-model',
                reasoningEffort: message.params?.config?.model_reasoning_effort ?? 'high',
                approvalPolicy: message.params?.approvalPolicy ?? 'never', sandbox: { type: 'readOnly' } } });
        } }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            await client.startThread({ model: 'target-model', effort: 'high', approvalPolicy: 'never', sandbox: 'read-only' });
            const raw = client as any;
            if (change === 'settings') raw.handleRawNotification('thread/settings/updated', { threadId: 'fresh', threadSettings: { model: 'other-model' } });
            if (change === 'epoch') raw.freshThreadConfiguration.epoch--;
            if (change === 'restored') await client.resumeThread({ threadId: 'fresh' });
            if (change === 'mutation') raw.replaceableEmptyThread = false;
            const before = requests.length;
            await client.prepareThreadConfiguration({ model: 'target-model', effort: change === 'effort' ? 'medium' : 'high',
                approvalPolicy: change === 'permission' ? 'on-request' : 'never', sandbox: 'read-only' }, () => {});
            expect(requests.slice(before).some(request => ['thread/start', 'thread/resume'].includes(request.method ?? ''))).toBe(true);
        } finally { await client.disconnect(); }
    });

    it('never acknowledges a cached fresh configuration after its native process exits', async () => {
        const proc = createMockProcess({ onRequest: (message, stdout) => {
            if (message.method !== 'thread/start') return;
            pushJsonLine(stdout, { id: message.id, result: { thread: { id: 'fresh' }, model: 'target-model',
                reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } } });
        } });
        mockSpawn.mockImplementation(() => proc);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            await client.startThread({ model: 'target-model', effort: 'high', approvalPolicy: 'never', sandbox: 'read-only' });
            proc.emit('exit', 1, null);
            vi.spyOn(client as any, 'request').mockRejectedValue(new Error('Native process exited'));
            const metadataAck = vi.fn(async () => {});
            await expect(prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
                { client, assertCurrent: () => {}, acknowledge: metadataAck })).rejects.toThrow('Native process exited');
            expect(metadataAck).not.toHaveBeenCalled();
        } finally { await client.disconnect(); }
    });

    it('does not resurrect a stale startup receipt when settings change in the same stdout batch as thread/start', async () => {
        const requests: MockRpcMessage[] = [];
        let starts = 0;
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method !== 'thread/start') return;
            starts++;
            // Both lines are processed before startThread's await continuation:
            // the later notification invalidates the earlier native response.
            stdout.push(JSON.stringify({ id: message.id, result: { thread: { id: 'fresh' }, model: 'target-model',
                reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } } }) + '\n'
                + (starts === 1 ? JSON.stringify({ method: 'thread/settings/updated', params: { threadId: 'fresh',
                    threadSettings: { model: 'competing-model', effort: 'low' } } }) + '\n' : ''));
        } }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            await client.startThread({ model: 'target-model', effort: 'high', approvalPolicy: 'never', sandbox: 'read-only' });
            const metadataAck = vi.fn(async () => {});
            await prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
                { client, assertCurrent: () => {}, acknowledge: metadataAck });
            expect(requests.filter(request => request.method === 'thread/start')).toHaveLength(2);
            expect(metadataAck).toHaveBeenCalledOnce();
        } finally { await client.disconnect(); }
    });

    it('updates an already loaded historical thread before using resume as the native configuration receipt', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw._threadId = 'historical'; raw.threadDefaults = { cwd: '/project' };
        const requests: Array<{ method: string; params: any }> = [];
        let applied = { model: 'startup-model', reasoningEffort: 'medium', approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' } };
        raw.request = async (method: string, params: any) => {
            requests.push({ method, params });
            if (method === 'thread/settings/update') {
                applied = { model: params.model, reasoningEffort: params.effort, approvalPolicy: params.approvalPolicy, sandbox: params.sandboxPolicy };
                return {};
            }
            // Native 0.166 returns an already loaded thread's current settings;
            // resume overrides alone do not change them.
            return { thread: { id: 'historical', turns: [{ id: 'prior-turn' }] }, ...applied };
        };
        const prepared = await client.prepareThreadConfiguration({ model: 'target-model', effort: 'high', approvalPolicy: 'never', sandbox: 'read-only' }, () => {});
        expect(prepared).toMatchObject({ threadId: 'historical', model: 'target-model', reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } });
        expect(requests.map(request => request.method)).toEqual(['thread/settings/update', 'thread/resume']);
        expect(requests[0].params).toEqual({ threadId: 'historical', model: 'target-model', effort: 'high', approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly' } });
    });

    it.each(['Unsupported native settings API', 'Native settings rejected'])('fails closed without a new thread or metadata receipt when %s', async message => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {}); const raw = client as any;
        raw._threadId = 'historical';
        const requests: string[] = [];
        raw.request = async (method: string) => { requests.push(method); throw new Error(message); };
        let acknowledged = false;
        await expect(prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
            { client, assertCurrent: () => {}, acknowledge: async () => { acknowledged = true; } })).rejects.toThrow(message);
        expect(requests).toEqual(['thread/settings/update']); expect(client.threadId).toBe('historical'); expect(acknowledged).toBe(false);
    });

    it.each(['owner', 'turn', 'thread', 'epoch'] as const)('rejects a late native settings response after its %s changes', async changed => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {}); const raw = client as any;
        raw._threadId = 'historical';
        let current = true; let complete!: (value: unknown) => void; let acknowledged = false;
        const requests: string[] = []; const events: any[] = [];
        client.setEventHandler(event => events.push(event));
        raw.request = async (method: string) => { requests.push(method); return new Promise(resolve => { complete = resolve; }); };
        const pending = prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
            { client, assertCurrent: () => { if (!current) throw new Error('Candidate changed'); }, acknowledge: async () => { acknowledged = true; } });
        if (changed === 'owner') current = false;
        else if (changed === 'turn') raw._turnId = 'foreign-turn';
        else if (changed === 'thread') raw._threadId = 'replacement';
        else raw.processEpoch++;
        // A real native state notification is independent of the guarded
        // conversation receipt and must never make this preparation succeed.
        raw.handleRawNotification('thread/settings/updated', { threadId: raw._threadId,
            threadSettings: { model: 'target-model', effort: 'high', approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly' } } });
        complete({});
        await expect(pending).rejects.toThrow(/Candidate changed|must remain idle/);
        expect(events.some(event => event.type === 'thread_settings_updated')).toBe(true);
        expect(requests).toEqual(['thread/settings/update']); expect(acknowledged).toBe(false);
    });

    it('rejects competing native settings even after a successful update response and state notification', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {}); const raw = client as any;
        raw._threadId = 'historical'; const requests: string[] = []; let acknowledged = false;
        raw.request = async (method: string) => {
            requests.push(method);
            if (method === 'thread/settings/update') {
                raw.handleRawNotification('thread/settings/updated', { threadId: 'historical', threadSettings: { model: 'target-model', effort: 'high' } });
                return {};
            }
            return { thread: { id: 'historical' }, model: 'competing-model', reasoningEffort: 'low', approvalPolicy: 'never', sandbox: { type: 'readOnly' } };
        };
        await expect(prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
            { client, assertCurrent: () => {}, acknowledge: async () => { acknowledged = true; } })).rejects.toThrow('Native Codex configuration was not acknowledged');
        expect(requests).toEqual(['thread/settings/update', 'thread/resume']); expect(acknowledged).toBe(false);
    });

    it('does not interleave two native configuration preparations', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {}); const raw = client as any;
        raw._threadId = 'historical'; let complete!: (value: unknown) => void; const requests: string[] = [];
        raw.request = async (method: string) => {
            requests.push(method);
            if (method === 'thread/settings/update') return new Promise(resolve => { complete = resolve; });
            return { thread: { id: 'historical' }, model: 'target-model', reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } };
        };
        const configuration = { model: 'target-model', effort: 'high' as const, approvalPolicy: 'never' as const, sandbox: 'read-only' as const };
        const pending = client.prepareThreadConfiguration(configuration, () => {});
        await expect(client.prepareThreadConfiguration(configuration, () => {})).rejects.toThrow(/already in progress/);
        complete({}); await expect(pending).resolves.toMatchObject({ threadId: 'historical', model: 'target-model' });
        expect(requests).toEqual(['thread/settings/update', 'thread/resume']);
    });

    it.each(['fresh', 'restored'] as const)('confirms %s thread configuration without submitting a user turn', async source => {
        const requests: MockRpcMessage[] = [];
        let threadRequests = 0;
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method === 'thread/settings/update') { pushJsonLine(stdout, { id: message.id, result: {} }); return; }
            if (!['thread/start', 'thread/resume'].includes(message.method ?? '')) return;
            threadRequests++;
            const prepared = threadRequests > 1;
            pushJsonLine(stdout, { id: message.id, result: { thread: { id: source === 'fresh' && prepared ? 'prepared' : 'initial' },
                model: prepared ? 'target-model' : 'startup-model', reasoningEffort: prepared ? 'high' : 'medium',
                approvalPolicy: prepared ? 'never' : 'on-request', sandbox: { type: prepared ? 'readOnly' : 'workspaceWrite' } } });
        } }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            if (source === 'fresh') await client.startThread({ cwd: '/project', mcpServers: { happy: {} } });
            else await client.resumeThread({ threadId: 'initial', cwd: '/project', mcpServers: { happy: {} } });
            const prepared = await client.prepareThreadConfiguration({ model: 'target-model', effort: 'high', approvalPolicy: 'never', sandbox: 'read-only' }, () => {});
            expect(prepared).toMatchObject({ threadId: source === 'fresh' ? 'prepared' : 'initial', model: 'target-model', reasoningEffort: 'high' });
            expect(requests.filter(request => request.method === (source === 'fresh' ? 'thread/start' : 'thread/resume'))).toHaveLength(2);
            expect(requests.filter(request => request.method?.startsWith('thread/')).at(-1)?.params).toMatchObject({
                model: 'target-model', cwd: '/project', approvalPolicy: 'never', sandbox: 'read-only',
                config: { model_reasoning_effort: 'high', mcp_servers: { happy: {} } },
            });
            expect(requests.some(request => request.method === 'turn/start')).toBe(false);
        } finally { await client.disconnect(); }
    });

    it.each(['model', 'effort', 'permission', 'sandbox', 'missing-policy', 'missing-sandbox', 'thread'] as const)('rejects a native configuration acknowledgement with mismatched %s', async mismatch => {
        const requests: MockRpcMessage[] = [];
        let threadRequests = 0;
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method === 'thread/settings/update') { pushJsonLine(stdout, { id: message.id, result: {} }); return; }
            if (message.method !== 'thread/resume') return;
            threadRequests++;
            const response: any = { thread: { id: 'initial' }, model: 'target-model', reasoningEffort: 'high', approvalPolicy: 'never', sandbox: { type: 'readOnly' } };
            if (threadRequests > 1) {
                if (mismatch === 'model') response.model = 'other';
                if (mismatch === 'effort') response.reasoningEffort = 'medium';
                if (mismatch === 'permission') response.approvalPolicy = 'on-request';
                if (mismatch === 'sandbox') response.sandbox = { type: 'dangerFullAccess' };
                if (mismatch === 'missing-policy') delete response.approvalPolicy;
                if (mismatch === 'missing-sandbox') delete response.sandbox;
                if (mismatch === 'thread') response.thread.id = 'replacement';
            }
            pushJsonLine(stdout, { id: message.id, result: response });
        } }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const metadataAck = vi.fn(async () => {});
        try {
            await client.connect(); await client.resumeThread({ threadId: 'initial' });
            await expect(prepareCodexConversationConfiguration({ model: 'target-model', effort: 'high', permissionMode: 'read-only' },
                { client, assertCurrent: () => {}, acknowledge: metadataAck }))
                .rejects.toThrow('Native Codex configuration was not acknowledged');
            expect(metadataAck).not.toHaveBeenCalled();
            expect(requests.some(request => request.method === 'turn/start')).toBe(false);
        } finally { await client.disconnect(); }
    });

    it('does not acknowledge a failed native turn as a successful artifact-producing completion', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const raw = client as any;
        raw._threadId = 'root';
        const events: any[] = [];
        client.setEventHandler(event => events.push(event));
        raw.handleRawNotification('turn/started', { threadId: 'root', turn: { id: 'failed-turn' } });
        raw.handleRawNotification('turn/completed', { threadId: 'root', turn: { id: 'failed-turn', status: 'failed', error: { message: 'disk failure' } } });
        expect(events.some(event => event.type === 'task_complete')).toBe(false);
        expect(events).toContainEqual(expect.objectContaining({ type: 'turn_aborted', status: 'failed' }));
        await client.disconnect();
    });

    it('does not turn failed legacy completions into successful artifact versions', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(); const raw = client as any;
        raw._threadId = 'root'; raw._turnId = 'failed-turn';
        let aborted: boolean | undefined;
        raw.pendingTurnCompletion = { turnId: 'failed-turn', resolve: (value: boolean) => { aborted = value; } };
        raw.handleNotification('codex/event/task_complete', { msg: { type: 'task_complete', turn_id: 'failed-turn', status: 'failed', error: { message: 'provider failed' } } });
        expect(aborted).toBe(true);
        await client.disconnect();
    });

    it('allows thread startup to outlast Codex shell snapshot without relaxing other RPC timeouts', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const request = vi.fn(async () => ({ thread: { id: 'thread-after-snapshot' }, model: 'gpt-test', reasoningEffort: null }));
        (client as any).request = request;
        await client.startThread({ cwd: '/tmp/project' });
        expect(request).toHaveBeenCalledWith('thread/start', expect.any(Object), 120_000);
    });

    it('streams root text before completion, preserves whitespace and discards stale deltas', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        vi.useFakeTimers();
        const client = new CodexAppServerClient();
        const raw = client as any;
        raw._threadId = 'root';
        const streamed: any[] = [];
        const persisted: any[] = [];
        client.setEventHandler(event => persisted.push(event));
        client.setTextStreamHandler(event => streamed.push(event));
        raw.handleRawNotification('turn/started', { threadId: 'root', turn: { id: 'turn' } });
        const delta = (text: string, scope = {}) => raw.handleRawNotification('item/agentMessage/delta', {
            threadId: 'root', turnId: 'turn', itemId: 'item', delta: text, ...scope,
        });
        delta('  Hello');
        expect(streamed).toEqual([{ type: 'text-delta', turnId: 'turn', itemId: 'item', delta: '  Hello', text: '  Hello' }]);
        expect(persisted.filter(event => event.type === 'agent_message')).toHaveLength(0);
        delta('bad', { threadId: 'child' });
        delta('bad', { turnId: 'old' });
        delta('bad', { threadId: undefined });
        delta('\n');
        delta(' world  ');
        await vi.advanceTimersByTimeAsync(50);
        expect(streamed.at(-1)).toMatchObject({ text: '  Hello\n world  ', delta: '\n world  ' });
        delta('\t');
        const completed = { threadId: 'root', turnId: 'turn', item: { type: 'agentMessage', id: 'item', text: '  Hello\n world  \t' } };
        raw.handleRawNotification('item/completed', completed);
        raw.handleRawNotification('item/completed', completed);
        expect(streamed.at(-1).text).toBe('  Hello\n world  \t');
        expect(streamed.map(event => event.delta).join('')).toBe('  Hello\n world  \t');
        expect(persisted.filter(event => event.type === 'agent_message')).toHaveLength(1);
        delta('stale');
        raw.handleRawNotification('turn/completed', { threadId: 'root', turn: { id: 'turn', status: 'completed' } });
        delta('stale');
        raw.handleRawNotification('item/completed', completed);
        await vi.advanceTimersByTimeAsync(100);
        expect(streamed).toHaveLength(3);
        expect(persisted.filter(event => event.type === 'agent_message')).toHaveLength(1);
        await client.disconnect();
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
    });

    it('drops pending text streams on disconnect and stops oversized items until completion', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        vi.useFakeTimers();
        const client = new CodexAppServerClient();
        const raw = client as any;
        raw._threadId = 'root';
        const streamed: any[] = [];
        client.setTextStreamHandler(event => streamed.push(event));
        raw.handleRawNotification('turn/started', { threadId: 'root', turn: { id: 'turn' } });
        const delta = (text: string, itemId = 'item') => raw.handleRawNotification('item/agentMessage/delta', {
            threadId: 'root', turnId: 'turn', itemId, delta: text,
        });
        delta('first');
        delta('pending');
        delta('中'.repeat(400_000), 'huge');
        delta('tail', 'huge');
        await client.disconnect();
        await vi.advanceTimersByTimeAsync(100);
        expect(streamed.map(event => event.text)).toEqual(['first']);
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
    });
    const cleanupTasks: Array<() => Promise<void>> = [];
    const originalRustLog = process.env.RUST_LOG;
    const proxyEnvKeys = [
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'ALL_PROXY',
        'http_proxy',
        'https_proxy',
        'all_proxy',
        'HAPPY_CODEX_PATH',
        'HAPPY_CODEX_PROXY_URL',
        'CODEX_PROXY_URL',
    ] as const;
    const originalProxyEnv = Object.fromEntries(
        proxyEnvKeys.map((key) => [key, process.env[key]]),
    ) as Record<(typeof proxyEnvKeys)[number], string | undefined>;

    function restoreProxyEnv() {
        for (const key of proxyEnvKeys) {
            const value = originalProxyEnv[key];
            if (typeof value === 'string') {
                process.env[key] = value;
            } else {
                delete process.env[key];
            }
        }
    }

    beforeEach(() => {
        vi.clearAllMocks();
        mockSpawn.mockReset();
        process.env.RUST_LOG = originalRustLog;
        restoreProxyEnv();
        delete process.env.HAPPY_CODEX_PATH;
        mockExecFileSync.mockReturnValue('codex-cli 0.107.0');
        mockInitializeSandbox.mockResolvedValue(mockSandboxCleanup);
        mockWrapForMcpTransport.mockResolvedValue({ command: 'sh', args: ['-c', 'wrapped codex app-server'] });
        mockSpawn.mockImplementation(() => createMockProcess());
    });

    afterEach(async () => {
        vi.useRealTimers();
        while (cleanupTasks.length > 0) {
            await cleanupTasks.pop()?.();
        }
    });

    afterAll(() => {
        process.env.RUST_LOG = originalRustLog;
        restoreProxyEnv();
    });

    it('advertises the MCP UI extension during successful initialization', async () => {
        const requests: MockRpcMessage[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({
            onRequest: (message) => requests.push(message),
        }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();

        const initialize = requests.find((message) => message.method === 'initialize');
        expect(initialize?.params.capabilities).toEqual({
            experimentalApi: true,
            extensions: {
                'io.modelcontextprotocol/ui': {
                    mimeTypes: ['text/html;profile=mcp-app'],
                },
            },
        });
        expect(client.mcpUiCapability).toBe('enabled');

        await client.disconnect();
    });

    it('reconnects a local process once without extensions after invalid initialize params', async () => {
        const requestsByProcess: MockRpcMessage[][] = [[], []];
        const firstProcess = createMockProcess({
            autoInitialize: false,
            onRequest: (message, stdout) => {
                requestsByProcess[0].push(message);
                if (message.method === 'initialize' && message.id !== undefined) {
                    pushJsonLine(stdout, {
                        id: message.id,
                        error: { code: -32602, message: 'extensions are unsupported' },
                    });
                }
            },
        });
        const secondProcess = createMockProcess({
            onRequest: (message) => requestsByProcess[1].push(message),
        });
        mockSpawn
            .mockImplementationOnce(() => firstProcess)
            .mockImplementationOnce(() => secondProcess);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();

        const firstInitialize = requestsByProcess[0].find((message) => message.method === 'initialize');
        const secondInitialize = requestsByProcess[1].find((message) => message.method === 'initialize');
        expect(firstInitialize?.params.capabilities).toMatchObject({
            experimentalApi: true,
            extensions: {
                'io.modelcontextprotocol/ui': {
                    mimeTypes: ['text/html;profile=mcp-app'],
                },
            },
        });
        expect(secondInitialize?.params.capabilities.extensions).toBeUndefined();
        expect(requestsByProcess[0].filter((message) => message.method === 'initialize')).toHaveLength(1);
        expect(requestsByProcess[1].filter((message) => message.method === 'initialize')).toHaveLength(1);
        expect(firstProcess.kill).toHaveBeenCalledWith('SIGTERM');
        expect(mockSpawn).toHaveBeenCalledTimes(2);
        expect(client.mcpUiCapability).toBe('legacy');

        await client.disconnect();
    });

    it('reconnects a shared Unix socket once without extensions after invalid initialize params', async () => {
        const appServer = await createUnixSocketAppServer((message, connection, connectionIndex) => {
            if (connectionIndex === 0) {
                connection.send(JSON.stringify({
                    id: message.id,
                    error: { code: -32602, message: 'extensions are unsupported' },
                }));
                return;
            }
            connection.send(JSON.stringify({ id: message.id, result: { userAgent: 'test' } }));
        });
        cleanupTasks.push(appServer.cleanup);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, {
            type: 'unixSocket',
            socketPath: appServer.socketPath,
        });

        await client.connect();

        expect(appServer.initializeRequests).toHaveLength(2);
        expect(appServer.initializeRequests[0]).toHaveLength(1);
        expect(appServer.initializeRequests[1]).toHaveLength(1);
        expect(appServer.initializeRequests[0][0].params.capabilities).toMatchObject({
            experimentalApi: true,
            extensions: {
                'io.modelcontextprotocol/ui': {
                    mimeTypes: ['text/html;profile=mcp-app'],
                },
            },
        });
        expect(appServer.initializeRequests[1][0].params.capabilities.extensions).toBeUndefined();
        expect(client.mcpUiCapability).toBe('legacy');

        await client.disconnect();
    });

    it('surfaces a second legacy initialize failure without opening a third process', async () => {
        const requestsByProcess: MockRpcMessage[][] = [[], []];
        const processes = requestsByProcess.map((requests, index) => createMockProcess({
            autoInitialize: false,
            onRequest: (message, stdout) => {
                requests.push(message);
                if (message.method === 'initialize' && message.id !== undefined) {
                    pushJsonLine(stdout, {
                        id: message.id,
                        error: {
                            code: index === 0 ? -32602 : -32603,
                            message: index === 0 ? 'extensions are unsupported' : 'legacy initialize failed',
                        },
                    });
                }
            },
        }));
        mockSpawn
            .mockImplementationOnce(() => processes[0])
            .mockImplementationOnce(() => processes[1]);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await expect(client.connect()).rejects.toThrow('initialize: legacy initialize failed (code=-32603)');

        expect(mockSpawn).toHaveBeenCalledTimes(2);
        expect(requestsByProcess[0].filter((message) => message.method === 'initialize')).toHaveLength(1);
        expect(requestsByProcess[1].filter((message) => message.method === 'initialize')).toHaveLength(1);
        expect(requestsByProcess[0][0].params.capabilities.extensions).toEqual({
            'io.modelcontextprotocol/ui': {
                mimeTypes: ['text/html;profile=mcp-app'],
            },
        });
        expect(requestsByProcess[1][0].params.capabilities.extensions).toBeUndefined();
        expect(client.mcpUiCapability).toBeNull();
    });

    it('leaves MCP UI capability unset without retrying a non-invalid-params initialize failure', async () => {
        const requests: MockRpcMessage[] = [];
        const process = createMockProcess({
            autoInitialize: false,
            onRequest: (message, stdout) => {
                requests.push(message);
                if (message.method === 'initialize' && message.id !== undefined) {
                    pushJsonLine(stdout, {
                        id: message.id,
                        error: { code: -32603, message: 'initialize failed' },
                    });
                }
            },
        });
        mockSpawn.mockImplementationOnce(() => process);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await expect(client.connect()).rejects.toThrow('initialize: initialize failed (code=-32603)');

        expect(mockSpawn).toHaveBeenCalledTimes(1);
        expect(requests.filter((message) => message.method === 'initialize')).toHaveLength(1);
        expect(requests[0].params.capabilities.extensions).toEqual({
            'io.modelcontextprotocol/ui': {
                mimeTypes: ['text/html;profile=mcp-app'],
            },
        });
        expect(client.mcpUiCapability).toBeNull();
    });

    it('wraps transport when sandbox is enabled', async () => {
        // Dynamic import to ensure mocks are applied
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(sandboxConfig);

        await client.connect();

        expect(mockInitializeSandbox).toHaveBeenCalledWith(sandboxConfig, process.cwd());
        expect(mockWrapForMcpTransport).toHaveBeenCalledWith('codex', [
            'app-server',
            '--listen',
            'stdio://',
            '-c',
            'service_tier="standard"',
        ]);
        expect(mockSpawn).toHaveBeenCalledWith(
            'sh',
            ['-c', 'wrapped codex app-server'],
            expect.objectContaining({
                env: expect.objectContaining({
                    CODEX_SANDBOX: 'seatbelt',
                    RUST_LOG: expect.stringContaining('codex_core::rollout::list=off'),
                }),
            }),
        );
        expect(client.sandboxEnabled).toBe(true);

        await client.disconnect();
    });

    it.each([true, false])('validates model routes only for managed account turns (managed=%s)', async managed => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, managed ? { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' } : {});
        const raw = client as any;
        raw._threadId = 'thread-a';
        const request = vi.spyOn(raw, 'request').mockImplementation(async (method: unknown) => {
            if (method === 'model/list') return { data: [{ model: 'gpt-6.1-sol' }], nextCursor: null };
            return { turn: { id: 'turn-a' } };
        });
        if (managed) {
            await expect(client.sendTurn('hello', { model: 'group/daily-auto' })).rejects.toThrow('ChatGPT');
            expect(request.mock.calls.some(call => call[0] === 'turn/start')).toBe(false);
            await expect(client.sendTurn('hello', { model: 'gpt-6.1-sol' })).resolves.toBeUndefined();
            expect(request.mock.calls.filter(call => call[0] === 'model/list')).toHaveLength(1);
        } else {
            await expect(client.sendTurn('hello', { model: 'group/daily-auto' })).resolves.toBeUndefined();
            expect(request.mock.calls.some(call => call[0] === 'model/list')).toBe(false);
        }
        await client.disconnect();
    });

    it('checks inherited account models against every catalog page and fails closed on catalog errors', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' });
        const raw = client as any;
        raw._threadId = 'thread-a';
        raw.threadDefaults = { model: 'group/daily-auto' };
        let unavailable = true;
        const request = vi.spyOn(raw, 'request').mockImplementation(async (method: unknown, params: any) => {
            if (method === 'model/list') {
                if (unavailable) throw new Error('catalog error');
                return params.cursor ? { data: [{ model: 'gpt-6-astra' }], nextCursor: null }
                    : { data: [{ model: 'gpt-6.1-sol' }], nextCursor: 'page-2' };
            }
            return { turn: { id: 'turn-a' } };
        });
        await expect(client.sendTurn('hello')).rejects.toThrow('catalog');
        expect(request.mock.calls.some(call => call[0] === 'turn/start')).toBe(false);
        unavailable = false;
        await expect(client.sendTurn('hello')).rejects.toThrow('ChatGPT');
        await expect(client.sendTurn('hello', { model: 'gpt-6-astra' })).resolves.toBeUndefined();
        expect(request.mock.calls.filter(call => call[0] === 'turn/start')).toHaveLength(1);
        await client.disconnect();
    });

    it('aborts sendTurnAndWait cleanly when cancelled while awaiting model/list catalog check', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' });
        const raw = client as any;
        raw._threadId = 'thread-a';
        let aborted = false;
        let dispatched = false;
        const request = vi.spyOn(raw, 'request').mockImplementation(async (method: unknown) => {
            if (method === 'model/list') {
                aborted = true;
                return { data: [{ model: 'gpt-6.1-sol' }], nextCursor: null };
            }
            return { turn: { id: 'turn-a' } };
        });
        const result = await client.sendTurnAndWait('hello', {
            model: 'gpt-6.1-sol',
            shouldAbort: () => aborted,
            onBeforeDispatch: () => { dispatched = true; },
        });
        expect(result).toEqual({ aborted: true });
        expect(dispatched).toBe(false);
        expect(request.mock.calls.some(call => call[0] === 'turn/start')).toBe(false);
        await client.disconnect();
    });

    it('does not invoke onBeforeDispatch when transport is not writable before turn/start', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw._threadId = 'thread-a';
        let dispatched = false;
        await expect(client.sendTurnAndWait('hello', {
            onBeforeDispatch: () => { dispatched = true; },
        })).rejects.toThrow(/transport is not writable/i);
        expect(dispatched).toBe(false);
        await client.disconnect();
    });

    it.each(['review', 'compact', 'goal', 'sample'] as const)('blocks inherited foreign models before %s inference and accepts a subsequent model switch', async operation => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' });
        const raw = client as any;
        raw._threadId = 'thread-a';
        raw.threadDefaults = { model: 'group/daily-auto' };
        const request = vi.spyOn(raw, 'request').mockImplementation(async (method: unknown) => {
            if (method === 'model/list') return { data: [{ model: 'gpt-6.1-sol' }], nextCursor: null };
            return { turn: { id: 'turn-a' } };
        });
        const inference = () => operation === 'review' ? client.startReview({ threadId: 'thread-a', target: { type: 'uncommittedChanges' } })
            : operation === 'compact' ? client.startCompact()
            : operation === 'goal' ? client.setThreadGoal({ status: 'active' })
            : client.sampleThread('previous-turn', 'predict', new AbortController().signal);
        await expect(inference()).rejects.toThrow('ChatGPT');
        expect(request.mock.calls.every(call => call[0] === 'model/list')).toBe(true);
        await client.setThreadGoal({ status: 'paused' }); // Stopping work never needs a model catalog.
        await client.sendTurn('hello', { model: 'gpt-6.1-sol' });
        raw._turnId = null; // The accepted recovery turn has completed before the next command.
        await expect(inference()).resolves.toBeDefined();
        await client.disconnect();
    });

    it('remembers authoritative root model settings, ignoring subagent settings', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw._threadId = 'thread-a';
        raw.threadDefaults = { model: 'initial', cwd: '/work' };
        raw.handleRawNotification('thread/settings/updated', { threadId: 'child-a', threadSettings: { model: 'child-model' } });
        expect(raw.threadDefaults.model).toBe('initial');
        raw.handleRawNotification('thread/settings/updated', { threadId: 'thread-a', threadSettings: { model: 'current-model' } });
        expect(raw.threadDefaults).toMatchObject({ model: 'current-model', cwd: '/work' });
        await client.disconnect();
    });

    it('refreshes a cached model catalog in an isolated client without interrupting the active turn', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const config = { model_provider: 'openai', openai_base_url: 'http://local-gateway/v1' };
        const daily = { model: 'group/daily-auto' };
        const methods: string[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method) methods.push(message.method);
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config } });
            if (message.method === 'model/list') pushJsonLine(stdout, { id: message.id, result: {
                data: message.params.cursor ? [daily] : [{ model: 'existing' }],
                nextCursor: message.params.cursor ? null : 'page-2',
            } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw.connected = true;
        raw._threadId = 'original-thread';
        raw._turnId = 'running-turn';
        vi.spyOn(raw, 'request').mockResolvedValue({ config });
        const disconnect = vi.spyOn(client, 'disconnect');
        await client.prepareModelCatalogRefresh();
        const [first, concurrent] = await Promise.all([client.refreshModelCatalog(), client.refreshModelCatalog()]);
        expect(first.map(model => model.model)).toEqual(['existing', 'group/daily-auto']);
        expect(concurrent).toEqual(first);
        expect(mockSpawn).toHaveBeenCalledTimes(1);
        expect(raw._threadId).toBe('original-thread');
        expect(raw._turnId).toBe('running-turn');
        expect(disconnect).not.toHaveBeenCalled();
        expect(methods.filter(method => method.startsWith('thread/') || method.startsWith('turn/'))).toEqual([]);
        expect(mockSpawn.mock.results[0].value.kill).toHaveBeenCalled();
        raw.connected = false;
    });

    it('rejects a refreshed catalog when the configured provider changed', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: { model_provider: 'other' } } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw.connected = true;
        vi.spyOn(raw, 'request').mockResolvedValue({ config: { model_provider: 'original' } });
        await client.prepareModelCatalogRefresh();
        // config/read on the original runtime now sees the edited disk too.
        (raw.request as ReturnType<typeof vi.fn>).mockResolvedValue({ config: { model_provider: 'other' } });
        await expect(client.refreshModelCatalog()).rejects.toThrow('connection changed');
        expect(mockSpawn.mock.results[0].value.kill).toHaveBeenCalled();
        raw.connected = false;
    });

    it('keeps OAuth overrides and the official catalog when refreshing an account connection', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const config = { ...CODEX_ACCOUNT_CONFIG, model_providers: { [CODEX_ACCOUNT_PROVIDER]: CODEX_ACCOUNT_HTTP_PROVIDER } };
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config } });
            if (message.method === 'model/list') pushJsonLine(stdout, { id: message.id, result: { data: [{ model: 'gpt-official' }], nextCursor: null } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' });
        const raw = client as any;
        raw.connected = true;
        vi.spyOn(raw, 'request').mockResolvedValue({ config });
        await client.prepareModelCatalogRefresh();
        raw.accountModelCatalog = [{ model: 'gpt-old' }];
        expect((await client.refreshModelCatalog()).map(model => model.model)).toEqual(['gpt-official']);
        await expect(raw.assertAccountModel('gpt-official')).resolves.toBeUndefined();
        await expect(raw.assertAccountModel('group/daily-auto')).rejects.toThrow();
        expect(mockSpawn.mock.calls[0][1]).toEqual(expect.arrayContaining(['model_provider="paws_openai_http"', 'forced_login_method="chatgpt"']));
        expect(mockSpawn.mock.calls[0][2].env.HAPPY_CODEX_ACCOUNT_PROFILE_ID).toBe('profile-a');
        raw.connected = false;
    });

    it('closes a failed probe and allows the next explicit refresh to retry', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        let fail = true;
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: {} } });
            if (message.method === 'model/list') pushJsonLine(stdout, fail
                ? { id: message.id, error: { code: -1, message: 'catalog failed' } }
                : { id: message.id, result: { data: [{ model: 'recovered' }], nextCursor: null } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw.connected = true;
        vi.spyOn(raw, 'request').mockResolvedValue({ config: {} });
        await client.prepareModelCatalogRefresh();
        await expect(client.refreshModelCatalog()).rejects.toThrow('catalog failed');
        expect(mockSpawn.mock.results[0].value.kill).toHaveBeenCalled();
        fail = false;
        expect((await client.refreshModelCatalog()).map(model => model.model)).toEqual(['recovered']);
        expect(mockSpawn).toHaveBeenCalledTimes(2);
        raw.connected = false;
    });

    it('does not overwrite a refreshed account catalog with a late old model/list response', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const config = { ...CODEX_ACCOUNT_CONFIG, model_providers: { [CODEX_ACCOUNT_PROVIDER]: CODEX_ACCOUNT_HTTP_PROVIDER } };
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config } });
            if (message.method === 'model/list') pushJsonLine(stdout, { id: message.id, result: { data: [{ model: 'new-official' }], nextCursor: null } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' });
        const raw = client as any;
        raw.connected = true;
        let finishOld!: (value: unknown) => void;
        vi.spyOn(raw, 'request').mockImplementation(async (method: unknown) => method === 'config/read'
            ? { config } : await new Promise(resolve => { finishOld = resolve; }));
        await client.prepareModelCatalogRefresh();
        const validation = raw.assertAccountModel('new-official');
        await client.refreshModelCatalog();
        finishOld({ data: [{ model: 'old-official' }], nextCursor: null });
        await expect(validation).resolves.toBeUndefined();
        expect(raw.accountModelCatalog).toEqual([{ model: 'new-official' }]);
        raw.connected = false;
    });

    it('discards a probe catalog if the original connection restarts while pages are loading', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const raw = client as any;
        raw.connected = true;
        vi.spyOn(raw, 'request').mockResolvedValue({ config: {} });
        await client.prepareModelCatalogRefresh();
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: {} } });
            if (message.method === 'model/list') {
                raw.processEpoch++;
                pushJsonLine(stdout, { id: message.id, result: { data: [{ model: 'obsolete' }], nextCursor: null } });
            }
        } }));
        await expect(client.refreshModelCatalog()).rejects.toThrow('connection changed');
        expect(mockSpawn.mock.results[0].value.kill).toHaveBeenCalled();
        raw.connected = false;
    });

    it('forces file-only OAuth credentials for a Paws profile launch', async () => {
        const saved = process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID;
        process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID = 'profile-a';
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: {
                ...CODEX_ACCOUNT_CONFIG, model_providers: { [CODEX_ACCOUNT_PROVIDER]: CODEX_ACCOUNT_HTTP_PROVIDER },
            } } });
        } }));
        try {
            const { CodexAppServerClient } = await import('./codexAppServerClient');
            const client = new CodexAppServerClient();
            await client.connect();
            expect(mockSpawn.mock.calls.at(-1)?.[1]).toEqual(expect.arrayContaining(['cli_auth_credentials_store="file"']));
            await client.disconnect();
        } finally {
            if (saved === undefined) delete process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID; else process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID = saved;
        }
    });

    it.each(['start', 'resume', 'fork'] as const)('pins OAuth routing and rejects provider overrides before account thread %s', async operation => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const requests: MockRpcMessage[] = [];
        let unsafe = false;
        const accountHome = mkdtempSync(join(tmpdir(), 'codex-account-routing-'));
        mkdirSync(join(accountHome, 'sessions'));
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            requests.push(message);
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: {
                ...CODEX_ACCOUNT_CONFIG,
                ...(message.params?.cwd ? { model_catalog_json: '/host/project-catalog.json' } : {}),
                model_providers: { [CODEX_ACCOUNT_PROVIDER]: { ...CODEX_ACCOUNT_HTTP_PROVIDER, ...(unsafe && message.params?.cwd ? { env_key: 'CUSTOM_PROVIDER_KEY' } : {}) } },
            } } });
            if (message.method === 'thread/fork') {
                writeFileSync(join(accountHome, 'sessions', 'rollout-thread-fork.jsonl'), JSON.stringify({ type: 'session_meta', payload: { id: 'thread-fork', forked_from_id: 'thread-a' } }) + '\n');
            }
            if (message.method?.startsWith('thread/')) pushJsonLine(stdout, { id: message.id, result: { thread: { id: message.method === 'thread/fork' ? 'thread-fork' : 'thread-a' }, model: 'gpt-5.5', reasoningEffort: null } });
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {
            CODEX_HOME: accountHome, HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a', CUSTOM_PROVIDER_KEY: 'synthetic-secret',
            OPENAI_API_KEY: 'synthetic-secret', OPENAI_BASE_URL: 'https://wrong.invalid', CODEX_API_KEY: 'synthetic-secret',
        });
        const call = () => operation === 'start' ? client.startThread({ model: 'gpt-5.5', cwd: '/work', mcpServers: { safe: {} } })
            : operation === 'resume' ? client.resumeThread({ threadId: 'thread-a', cwd: '/work' })
                : client.forkThread({ threadId: 'thread-a', cwd: '/work' });
        try {
            await client.connect();
            expect(mockSpawn.mock.calls.at(-1)?.[1]).toEqual(expect.arrayContaining([`model_provider="${CODEX_ACCOUNT_PROVIDER}"`, `model_providers.${CODEX_ACCOUNT_PROVIDER}.supports_websockets=false`, 'forced_login_method="chatgpt"', 'chatgpt_base_url="https://chatgpt.com/backend-api"']));
            expect(mockSpawn.mock.calls.at(-1)?.[2].env.OPENAI_API_KEY).toBeUndefined();
            expect(mockSpawn.mock.calls.at(-1)?.[2].env.OPENAI_BASE_URL).toBeUndefined();
            expect(mockSpawn.mock.calls.at(-1)?.[2].cwd).toBe(accountHome);
            await call();
            expect(requests.filter(r => r.method === 'config/read').map(request => request.params?.cwd)).toContain('/work');
            expect(requests.find(r => r.method === 'config/read')?.params?.cwd).toBeUndefined();
            expect(requests.find(r => r.method === `thread/${operation}`)?.params).toMatchObject({ cwd: '/work', modelProvider: CODEX_ACCOUNT_PROVIDER, config: expect.objectContaining(CODEX_ACCOUNT_OVERRIDES) });
            unsafe = true;
            await expect(call()).rejects.toThrow('Device Environment');
            expect(requests.filter(r => r.method === `thread/${operation}`)).toHaveLength(1);
        } finally { await client.disconnect(); rmSync(accountHome, { recursive: true, force: true }); }
    });

    it.each(['recover', 'unmanaged', 'other-profile', 'other-provider', 'other-header', 'other-thread', 'outside-home', 'second-failure', 'database-link', 'rollout-link', 'marker-missing', 'identity-invalid', 'wrong-error'] as const)(
        'handles a rebuilt official provider index safely: %s', async scenario => {
        const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const home = mkdtempSync(join(tmpdir(), 'codex-resume-index-'));
        const outside = mkdtempSync(join(tmpdir(), 'codex-other-rollout-'));
        mkdirSync(join(home, 'sessions'));
        const rollout = join(scenario === 'outside-home' ? outside : join(home, 'sessions'), 'rollout-thread-a.jsonl');
        const source = JSON.stringify({ type: 'session_meta', payload: {
            id: scenario === 'other-thread' ? 'thread-other' : 'thread-a',
            model_provider: scenario === 'other-header' ? 'external' : 'openai',
        } }) + '\n' + JSON.stringify({ type: 'event_msg', payload: { text: 'original content' } }) + '\n';
        writeFileSync(rollout, source);
        writeFileSync(join(home, '.paws-account-launch.json'), JSON.stringify({
            schemaVersion: 1, daemonPid: 1, machineId: 'machine', profileId: scenario === 'other-profile' ? 'other' : 'profile-a',
            launchId: 'launch', credentialVersion: 1, currentVersion: 1, authFingerprint: 'a'.repeat(64),
            accountFingerprint: 'b'.repeat(64), historyRoot: join(home, 'cache'), startedAt: 1,
            writeDisabled: false, identityInvalid: scenario === 'identity-invalid',
        }));
        if (scenario === 'marker-missing') rmSync(join(home, '.paws-account-launch.json'));
        if (scenario === 'rollout-link') {
            const target = join(outside, 'source.jsonl'); writeFileSync(target, source);
            rmSync(rollout); symlinkSync(target, rollout);
        }
        const db = new DatabaseSync(join(home, 'state_5.sqlite'));
        db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, model_provider TEXT NOT NULL)');
        db.prepare('INSERT INTO threads VALUES (?, ?, ?)').run('thread-a', rollout, scenario === 'other-provider' ? 'external' : 'openai');
        db.prepare('INSERT INTO threads VALUES (?, ?, ?)').run('unrelated', '/other/path', 'external');
        if (scenario === 'database-link') {
            const target = join(outside, 'state.sqlite'); renameSync(join(home, 'state_5.sqlite'), target);
            symlinkSync(target, join(home, 'state_5.sqlite'));
        }
        let resumes = 0;
        const calls: MockRpcMessage[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({ onRequest: (message, stdout) => {
            calls.push(message);
            if (message.method === 'config/read') pushJsonLine(stdout, { id: message.id, result: { config: {
                ...CODEX_ACCOUNT_CONFIG, model_providers: { [CODEX_ACCOUNT_PROVIDER]: CODEX_ACCOUNT_HTTP_PROVIDER },
            } } });
            if (message.method === 'thread/resume') {
                resumes++;
                const provider = db.prepare('SELECT model_provider FROM threads WHERE id=?').get('thread-a').model_provider;
                if (provider !== CODEX_ACCOUNT_PROVIDER || scenario === 'second-failure') pushJsonLine(stdout, { id: message.id,
                    error: { code: -32600, message: 'Provider mismatch', data: {
                        type: scenario === 'wrong-error' ? 'safetyViolation' : 'modelProviderMismatch', modelProvider: 'openai', currentModelProvider: CODEX_ACCOUNT_PROVIDER,
                    } },
                });
                else pushJsonLine(stdout, { id: message.id, result: { thread: { id: 'thread-a' }, model: 'gpt-6.1-sol', reasoningEffort: 'high' } });
            }
        } }));
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {
            CODEX_HOME: home, ...(scenario === 'unmanaged' ? {} : { HAPPY_CODEX_ACCOUNT_PROFILE_ID: 'profile-a' }),
        });
        try {
            await client.connect();
            const result = client.resumeThread({ threadId: 'thread-a' });
            if (scenario === 'recover') {
                await expect(result).resolves.toMatchObject({ threadId: 'thread-a', model: 'gpt-6.1-sol' });
                expect(resumes).toBe(2);
                expect(db.prepare('SELECT model_provider FROM threads WHERE id=?').get('thread-a').model_provider).toBe(CODEX_ACCOUNT_PROVIDER);
                expect(calls.filter(call => call.method === 'thread/resume').every(call => call.params.modelProvider === CODEX_ACCOUNT_PROVIDER)).toBe(true);
            } else {
                await expect(result).rejects.toThrow('Provider mismatch');
                expect(resumes).toBe(scenario === 'second-failure' ? 2 : 1);
            }
            expect(readFileSync(rollout, 'utf8')).toBe(source);
            expect(db.prepare('SELECT model_provider FROM threads WHERE id=?').get('unrelated').model_provider).toBe('external');
            if (!['recover', 'second-failure'].includes(scenario)) {
                expect(db.prepare('SELECT model_provider FROM threads WHERE id=?').get('thread-a').model_provider).toBe(scenario === 'other-provider' ? 'external' : 'openai');
            }
        } finally { await client.disconnect(); db.close(); rmSync(home, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
    });

    it('falls back to non-sandbox transport when sandbox initialization fails', async () => {
        mockInitializeSandbox.mockRejectedValue(new Error('sandbox init failed'));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(sandboxConfig);

        await client.connect();

        expect(mockWrapForMcpTransport).not.toHaveBeenCalled();
        expect(mockSpawn).toHaveBeenCalledWith(
            'codex',
            ['app-server', '--listen', 'stdio://', '-c', 'service_tier="standard"'],
            expect.objectContaining({
                env: expect.objectContaining({
                    RUST_LOG: expect.stringContaining('codex_core::rollout::list=off'),
                }),
            }),
        );
        expect(client.sandboxEnabled).toBe(false);

        await client.disconnect();
    });

    it('uses HAPPY_CODEX_PATH to spawn the app-server', async () => {
        const root = mkdtempSync(join(tmpdir(), 'paws-codex-pair-'));
        const codexPath = join(root, 'codex');
        writeFileSync(codexPath, 'codex');
        writeFileSync(join(root, codeModeHostName), 'host');
        process.env.HAPPY_CODEX_PATH = codexPath;

        try {
            const { CodexAppServerClient } = await import('./codexAppServerClient');
            const client = new CodexAppServerClient();

            await client.connect();

            expect(mockSpawn.mock.calls.at(-1)?.[0]).toBe(codexPath);
            expect(mockExecFileSync).toHaveBeenCalledWith(
                codexPath,
                ['--version'],
                expect.objectContaining({ encoding: 'utf8' }),
            );

            await client.disconnect();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('rejects a configured Codex whose host resolves to another installation', async () => {
        const root = mkdtempSync(join(tmpdir(), 'paws-codex-pair-'));
        const cliDir = join(root, 'cli');
        const hostDir = join(root, 'host');
        mkdirSync(cliDir);
        mkdirSync(hostDir);
        const codexPath = join(cliDir, 'codex');
        const hostPath = join(hostDir, codeModeHostName);
        writeFileSync(codexPath, 'codex');
        writeFileSync(hostPath, 'host');
        symlinkSync(hostPath, join(cliDir, codeModeHostName));
        process.env.HAPPY_CODEX_PATH = codexPath;

        try {
            const { CodexAppServerClient } = await import('./codexAppServerClient');
            const client = new CodexAppServerClient();

            await expect(client.connect()).rejects.toThrow(
                'HAPPY_CODEX_PATH must point to a Codex installation with a matching code-mode host',
            );
            expect(mockSpawn).not.toHaveBeenCalled();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('accepts a configured Codex symlink whose resolved installation is paired', async () => {
        const root = mkdtempSync(join(tmpdir(), 'paws-codex-pair-'));
        const installDir = join(root, 'install');
        const binDir = join(root, 'bin');
        mkdirSync(installDir);
        mkdirSync(binDir);
        const installedCodexPath = join(installDir, 'codex');
        const configuredCodexPath = join(binDir, 'codex');
        writeFileSync(installedCodexPath, 'codex');
        writeFileSync(join(installDir, codeModeHostName), 'host');
        symlinkSync(installedCodexPath, configuredCodexPath);
        process.env.HAPPY_CODEX_PATH = configuredCodexPath;

        try {
            const { CodexAppServerClient } = await import('./codexAppServerClient');
            const client = new CodexAppServerClient();

            await client.connect();

            expect(mockSpawn.mock.calls.at(-1)?.[0]).toBe(configuredCodexPath);
            await client.disconnect();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('rejects a relative HAPPY_CODEX_PATH before spawning', async () => {
        process.env.HAPPY_CODEX_PATH = 'bin/codex';
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await expect(client.connect()).rejects.toThrow(
            'HAPPY_CODEX_PATH must be an absolute path',
        );
        expect(mockSpawn).not.toHaveBeenCalled();
    });

    it('resets sandbox on disconnect', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(sandboxConfig);

        await client.connect();
        await client.disconnect();

        expect(mockSandboxCleanup).toHaveBeenCalledTimes(1);
        expect(client.sandboxEnabled).toBe(false);
    });

    it('appends rollout log filter to existing RUST_LOG', async () => {
        process.env.RUST_LOG = 'info,codex_core=warn';
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(sandboxConfig);

        await client.connect();

        expect(mockSpawn).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
                env: expect.objectContaining({
                    RUST_LOG: 'info,codex_core=warn,codex_core::rollout::list=off',
                }),
            }),
        );

        await client.disconnect();
    });

    it('overrides inherited ReClaude proxy with the Codex-specific proxy for app-server', async () => {
        process.env.HTTP_PROXY = 'http://127.0.0.1:52722';
        process.env.HTTPS_PROXY = 'http://127.0.0.1:52722';
        process.env.http_proxy = 'http://127.0.0.1:52722';
        process.env.https_proxy = 'http://127.0.0.1:52722';
        process.env.HAPPY_CODEX_PROXY_URL = 'http://127.0.0.1:10802';
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();

        expect(mockSpawn).toHaveBeenCalledWith(
            'codex',
            ['app-server', '--listen', 'stdio://', '-c', 'service_tier="standard"'],
            expect.objectContaining({
                env: expect.objectContaining({
                    HTTP_PROXY: 'http://127.0.0.1:10802',
                    HTTPS_PROXY: 'http://127.0.0.1:10802',
                    ALL_PROXY: 'http://127.0.0.1:10802',
                    http_proxy: 'http://127.0.0.1:10802',
                    https_proxy: 'http://127.0.0.1:10802',
                    all_proxy: 'http://127.0.0.1:10802',
                    HAPPY_CODEX_PROXY_URL: 'http://127.0.0.1:10802',
                }),
            }),
        );

        await client.disconnect();
    });

    it('does not forward Happy reconnect credentials or metadata to app-server', async () => {
        process.env.HAPPY_RECONNECT_ENCRYPTION_KEY = 'secret-key';
        process.env.HAPPY_RECONNECT_METADATA_JSON = '{"path":"/private/project"}';
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        try {
            await client.connect();
            const childEnv = mockSpawn.mock.calls.at(-1)?.[2]?.env as Record<string, string>;
            expect(childEnv.HAPPY_RECONNECT_ENCRYPTION_KEY).toBeUndefined();
            expect(childEnv.HAPPY_RECONNECT_METADATA_JSON).toBeUndefined();
        } finally {
            delete process.env.HAPPY_RECONNECT_ENCRYPTION_KEY;
            delete process.env.HAPPY_RECONNECT_METADATA_JSON;
            await client.disconnect();
        }
    });

    it('ignores stale process exit during reconnect initialize', async () => {
        const proc1 = createMockProcess({ pid: 1001, initializeDelayMs: 5 });
        const proc2 = createMockProcess({ pid: 1002, initializeDelayMs: 50 });
        mockSpawn
            .mockImplementationOnce(() => proc1)
            .mockImplementationOnce(() => proc2);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await client.disconnect();

        const reconnect = client.connect();
        setTimeout(() => {
            proc1.emit('exit', 0, null);
        }, 10);

        await expect(reconnect).resolves.toBeUndefined();
        await client.disconnect();
    });

    it('does not restart an already resumed native fast thread for the same service tier', async () => {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const policy = { binding: { serviceTier: 'fast' } } as any;
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {}, policy);
        const reconnect = vi.spyOn(client, 'reconnectAndResumeThread').mockResolvedValue(true);
        await expect(client.setServiceTier('fast')).resolves.toBe(false);
        expect(reconnect).not.toHaveBeenCalled();
    });

    // An empty native thread has no rollout until its first turn. Model that
    // process boundary rather than letting the fake resume every invented ID.
    it.each([
        ['none', 'max'], ['none', 'persistent'], ['connect', 'max'], ['thread-start', 'max'],
    ])('delivers the first Fast message after empty-thread replacement (failure=%s, effort=%s)', async (failure, effort) => {
        const requests: MockRpcMessage[] = [];
        let starts = 0;
        let spawns = 0;
        const acceptedInputs: unknown[] = [];
        mockSpawn.mockImplementation(() => {
            spawns += 1;
            if (failure === 'connect' && spawns === 2) throw new Error('temporary connection failure');
            return createMockProcess({
                pid: 999999,
                onRequest: (msg, stdout) => {
                    requests.push(msg);
                    if (msg.id == null) return;
                    let response: unknown;
                    if (msg.method === 'thread/start') {
                        starts += 1;
                        response = failure === 'thread-start' && starts === 2
                            ? { error: { code: -32000, message: 'temporary startup failure' } }
                            : { result: { thread: { id: `empty-${starts}` }, model: 'gpt-test', reasoningEffort: null } };
                    } else if (msg.method === 'thread/resume') {
                        response = { error: { code: -32600, message: 'no rollout found' } };
                    } else if (msg.method === 'turn/start') {
                        acceptedInputs.push(msg.params.input);
                        response = { result: { turn: { id: 'first-turn' } } };
                    }
                    if (response) queueMicrotask(() => pushJsonLine(stdout, { id: msg.id, ...response as object }));
                },
            });
        });
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        const threadOptions = { model: 'gpt-test', cwd: '/test/project', approvalPolicy: 'never' as const, sandbox: 'read-only' as const };
        let metadata = { codexThreadId: 'empty-1', unrelated: 'preserved' };
        const session = {
            updateMetadataAndAwait: async (update: any) => {
                await Promise.resolve();
                metadata = update(metadata);
            },
        };
        // Same ordering as runCodex.ensureCodexThread before message dispatch.
        const sendFirstMessage = async () => {
            await setCodexServiceTier(client, session as any, true);
            if (!client.hasActiveThread()) {
                await client.startThread(threadOptions);
                metadata = { ...metadata, codexThreadId: client.threadId! };
            }
            const incomingEffort: unknown = effort;
            await client.sendTurn('first message', { effort: isReasoningEffort(incomingEffort) ? incomingEffort : undefined, images: [{ type: 'localImage', path: '/test/image.png' }] });
        };
        try {
            await client.connect();
            await client.startThread(threadOptions);
            if (failure !== 'none') {
                await expect(sendFirstMessage()).rejects.toThrow(failure === 'connect' ? 'temporary connection failure' : 'temporary startup failure');
                expect(metadata).toEqual({ codexThreadId: undefined, unrelated: 'preserved' });
            }
            await sendFirstMessage();
            expect(requests.find(request => request.method === 'turn/start')?.params.effort).toBe(effort);
            expect(acceptedInputs).toEqual([[{ type: 'localImage', path: '/test/image.png' }, { type: 'text', text: 'first message' }]]);
            expect(requests.some(request => request.method === 'thread/resume')).toBe(false);
            expect(requests.filter(request => request.method === 'turn/start').map(request => request.params.threadId))
                .toEqual([failure === 'thread-start' ? 'empty-3' : 'empty-2']);
            expect(client.threadId).toBe(failure === 'thread-start' ? 'empty-3' : 'empty-2');
            expect(metadata).toEqual({ codexThreadId: client.threadId, unrelated: 'preserved' });
            expect(mockSpawn.mock.calls.at(-1)?.[1]).toContain('service_tier=\"fast\"');
        } finally {
            await client.disconnect();
        }
    });

    it.each(['resumed', 'forked', 'turn-rejected', 'turn-accepted', 'goal'])('never replaces a %s thread when Fast resume reports no rollout', async (source) => {
        const requests: MockRpcMessage[] = [];
        mockSpawn.mockImplementation(() => createMockProcess({
            pid: 999999,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.id == null) return;
                let response: unknown;
                if (['thread/start', 'thread/fork'].includes(msg.method ?? '') || (msg.method === 'thread/resume' && requests.filter(r => r.method === 'thread/resume').length === 1 && source === 'resumed')) {
                    response = { result: { thread: { id: 'protected-thread' }, model: 'gpt-test', reasoningEffort: null } };
                } else if (msg.method === 'thread/resume') {
                    response = { error: { code: -32600, message: 'no rollout found' } };
                } else if (msg.method === 'turn/start') {
                    response = source === 'turn-rejected'
                        ? { error: { code: -32000, message: 'turn failed' } }
                        : { result: { turn: { id: 'existing-turn' } } };
                } else if (msg.method === 'thread/goal/set') {
                    response = { result: {} };
                }
                if (response) queueMicrotask(() => pushJsonLine(stdout, { id: msg.id, ...response as object }));
            },
        }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            if (source === 'resumed') await client.resumeThread({ threadId: 'protected-thread' });
            else if (source === 'forked') await client.forkThread({ threadId: 'parent' });
            else {
                await client.startThread({ model: 'gpt-test' });
                if (source === 'turn-rejected') await expect(client.sendTurn('original')).rejects.toThrow('turn failed');
                else if (source === 'turn-accepted') await client.sendTurn('original');
                else await client.setThreadGoal({ objective: 'original goal' });
            }
            const originalStarts = requests.filter(r => r.method === 'thread/start').length;
            await expect(client.setServiceTier('fast')).rejects.toThrow('no rollout found');
            await expect(client.setServiceTier('fast')).rejects.toThrow('no rollout found');
            expect(client.threadId).toBe('protected-thread');
            expect(requests.filter(r => r.method === 'thread/start')).toHaveLength(originalStarts);
            expect(requests.filter(r => r.method === 'thread/resume').slice(-2).map(r => r.params.threadId))
                .toEqual(['protected-thread', 'protected-thread']);
        } finally {
            await client.disconnect();
        }
    });

    it('keeps the original thread when service-tier resume fails and retries it instead of starting another', async () => {
        const requests: MockRpcMessage[] = [];
        let resumeAttempt = 0;
        mockSpawn.mockImplementation(() => createMockProcess({
            pid: 999999,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'thread/resume' && msg.id != null) {
                    resumeAttempt += 1;
                    setTimeout(() => pushJsonLine(stdout, resumeAttempt === 2
                        ? { id: msg.id, error: { code: -32000, message: 'resume unavailable' } }
                        : { id: msg.id, result: { thread: { id: 'original-thread' }, model: 'gpt-test', reasoningEffort: null } }), 0);
                }
            },
        }));
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, {});
        try {
            await client.connect();
            await client.resumeThread({ threadId: 'original-thread' });
            await expect(client.setServiceTier('fast')).rejects.toThrow('resume unavailable');
            expect(client.threadId).toBe('original-thread');
            await expect(client.setServiceTier('fast')).resolves.toBe(true);
            expect(client.threadId).toBe('original-thread');
            expect(requests.filter(request => request.method === 'thread/resume').map(request => request.params.threadId))
                .toEqual(['original-thread', 'original-thread', 'original-thread']);
            expect(requests.some(request => request.method === 'thread/start')).toBe(false);
        } finally {
            await client.disconnect();
        }
    });

    it('reconnects and resumes the same thread after forced restart timeout', async () => {
        const firstProcessRequests: MockRpcMessage[] = [];
        const secondProcessRequests: MockRpcMessage[] = [];
        type CapturedEvent = { type: string; [key: string]: unknown };

        const proc1 = createMockProcess({
            pid: 2001,
            onRequest: (msg, stdout) => {
                firstProcessRequests.push(msg);

                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-1', path: '/tmp/thread-1' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'readOnly' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: {} });
                        pushJsonLine(stdout, {
                            method: 'codex/event',
                            params: { msg: { type: 'task_started', turn_id: 'turn-1' } },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/interrupt' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: { abortReason: 'interrupted' } });
                    }, 0);
                }
            },
        });

        const proc2 = createMockProcess({
            pid: 2002,
            onRequest: (msg, stdout) => {
                secondProcessRequests.push(msg);

                if (msg.method === 'thread/resume' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-1', path: '/tmp/thread-1' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'readOnly' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: {} });
                        pushJsonLine(stdout, {
                            method: 'codex/event',
                            params: { msg: { type: 'task_started', turn_id: 'turn-2' } },
                        });
                        pushJsonLine(stdout, {
                            method: 'codex/event',
                            params: { msg: { type: 'task_complete', turn_id: 'turn-2' } },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn
            .mockImplementationOnce(() => proc1)
            .mockImplementationOnce(() => proc2);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: CapturedEvent[] = [];
        client.setEventHandler((msg) => {
            events.push(msg as CapturedEvent);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
        });

        const pendingTurn = client.sendTurnAndWait('hang forever', { turnTimeoutMs: 5000 });
        await waitFor(() => firstProcessRequests.some((msg) => msg.method === 'turn/start'));

        const abortResult = await client.abortTurnWithFallback({
            gracePeriodMs: 1,
            forceRestartOnTimeout: true,
        });

        await expect(pendingTurn).resolves.toEqual({ aborted: true });
        expect(abortResult).toEqual({
            hadActiveTurn: true,
            aborted: true,
            forcedRestart: true,
            resumedThread: true,
        });
        expect(events).toContainEqual(expect.objectContaining({
            type: 'turn_aborted',
            reason: 'interrupted',
            turn_id: 'turn-1',
            forced_restart: true,
        }));

        const resumeRequest = secondProcessRequests.find((msg) => msg.method === 'thread/resume');
        expect(resumeRequest?.params).toEqual(expect.objectContaining({
            threadId: 'thread-1',
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            persistExtendedHistory: true,
        }));
        expect(client.threadId).toBe('thread-1');

        await expect(client.sendTurnAndWait('follow up after reconnect')).resolves.toEqual({ aborted: false });

        await client.disconnect();
    });

    it.each(['raw', 'legacy-complete', 'legacy-abort'])('interrupts a timed-out turn and ignores its late %s completion during the next start', async (protocol) => {
        const requests: MockRpcMessage[] = [];
        let acknowledgeNextStart: (() => void) | undefined;
        let acknowledgeInterrupt: (() => void) | undefined;
        const proc = createMockProcess({
            pid: 2003,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'turn/interrupt' && msg.id != null) {
                    acknowledgeInterrupt = () => pushJsonLine(stdout, { id: msg.id, result: {} });
                }
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-timeout', path: '/tmp/thread-timeout' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    if (requests.filter(request => request.method === 'turn/start').length === 2) {
                        acknowledgeNextStart = () => pushJsonLine(stdout, { id: msg.id, result: {
                            turn: { id: 'turn-next', items: [], status: 'inProgress', error: null },
                        } });
                        return;
                    }
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-timeout', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'codex/event',
                            params: { msg: { type: 'task_started', turn_id: 'turn-timeout' } },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('hang forever', { turnTimeoutMs: 25 }))
            .resolves.toEqual({ aborted: true });
        expect(events).toContainEqual(expect.objectContaining({
            type: 'turn_aborted',
            turn_id: 'turn-timeout',
            status: 'failed',
            reason: 'timeout',
        }));

        expect(requests.filter(msg => msg.method === 'turn/interrupt').map(msg => msg.params)).toEqual([
            { threadId: 'thread-timeout', turnId: 'turn-timeout' },
        ]);
        // A new turn must wait for the old turn's interrupt acknowledgement.
        let nextSettled = false;
        const nextTurn = client.sendTurnAndWait('continue', { turnTimeoutMs: 1000 }).then(result => { nextSettled = true; return result; });
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(requests.filter(msg => msg.method === 'turn/start')).toHaveLength(1);
        acknowledgeInterrupt!();
        await waitFor(() => requests.filter(msg => msg.method === 'turn/start').length === 2);
        const eventCount = events.length;
        if (protocol === 'raw') {
            pushJsonLine(proc.stdout, { method: 'turn/completed', params: {
                threadId: 'thread-timeout', turn: { id: 'turn-timeout', status: 'interrupted', error: null },
            } });
        } else {
            pushJsonLine(proc.stdout, { method: 'codex/event', params: { msg: {
                type: protocol === 'legacy-complete' ? 'task_complete' : 'turn_aborted', turn_id: 'turn-timeout',
            } } });
        }
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(events).toHaveLength(eventCount);
        acknowledgeNextStart!();
        await waitFor(() => events.some(event => event.type === 'task_started' && event.turn_id === 'turn-next'));
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(nextSettled).toBe(false);
        pushJsonLine(proc.stdout, { method: 'turn/completed', params: {
            threadId: 'thread-timeout', turn: { id: 'turn-next', status: 'completed', error: null },
        } });
        await expect(nextTurn).resolves.toEqual({ aborted: false });
        await client.disconnect();
    });

    it('keeps an active turn alive when progress arrives before the inactivity timeout', async () => {
        const proc = createMockProcess({
            pid: 2004,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-active', path: '/tmp/thread-active' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-active', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-active',
                                turn: { id: 'turn-active', status: 'inProgress' },
                            },
                        });
                    }, 0);

                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            method: 'item/started',
                            params: {
                                threadId: 'thread-active',
                                turnId: 'turn-active',
                                item: {
                                    id: 'command-active',
                                    type: 'commandExecution',
                                    command: 'pnpm test',
                                    cwd: '/tmp/project',
                                    status: 'inProgress',
                                },
                            },
                        });
                    }, 60);

                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-active',
                                turn: { id: 'turn-active', status: 'completed', error: null },
                            },
                        });
                    }, 120);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('keep working', { turnTimeoutMs: 90 }))
            .resolves.toEqual({ aborted: false });
        expect(events).not.toContainEqual(expect.objectContaining({
            type: 'turn_aborted',
            reason: 'timeout',
        }));

        await client.disconnect();
    });

    it('keeps a turn alive while an approval request waits for a decision', async () => {
        const proc = createMockProcess({
            pid: 2005,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-approval-active', path: '/tmp/thread-approval-active' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'workspaceWrite' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-approval-active', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-approval-active',
                                turn: { id: 'turn-approval-active', status: 'inProgress' },
                            },
                        });
                    }, 0);
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: 78,
                            method: 'item/commandExecution/requestApproval',
                            params: {
                                threadId: 'thread-approval-active',
                                turnId: 'turn-approval-active',
                                itemId: 'command-needing-approval',
                                command: 'pnpm test',
                            },
                        });
                    }, 60);
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: 79,
                            method: 'item/commandExecution/requestApproval',
                            params: {
                                threadId: 'thread-approval-active',
                                turnId: 'turn-approval-active',
                                itemId: 'second-command-needing-approval',
                                command: 'pnpm typecheck',
                            },
                        });
                    }, 70);
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            method: 'item/started',
                            params: {
                                threadId: 'thread-approval-active',
                                turnId: 'turn-approval-active',
                                item: {
                                    id: 'approval-progress',
                                    type: 'commandExecution',
                                    command: 'still working',
                                    cwd: '/tmp/project',
                                    status: 'inProgress',
                                },
                            },
                        });
                    }, 100);
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-approval-active',
                                turn: { id: 'turn-approval-active', status: 'completed', error: null },
                            },
                        });
                    }, 300);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        client.setApprovalHandler(async (request) => {
            await new Promise((resolve) => setTimeout(
                resolve,
                request.callId === 'command-needing-approval' ? 160 : 200,
            ));
            return 'approved';
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
        });

        await expect(client.sendTurnAndWait('request approval', { turnTimeoutMs: 90 }))
            .resolves.toEqual({ aborted: false });
        await client.disconnect();
    });

    it('restarts the inactivity deadline when a server-started turn is accepted', async () => {
        const proc = createMockProcess({
            pid: 2006,
            onRequest: (msg, stdout) => {
                if (msg.method !== 'review/start' || msg.id == null) return;
                setTimeout(() => {
                    pushJsonLine(stdout, {
                        id: msg.id,
                        result: {
                            turn: { id: 'turn-delayed-review', status: 'inProgress', items: [], error: null },
                            reviewThreadId: 'thread-delayed-review',
                        },
                    });
                }, 60);
                setTimeout(() => {
                    pushJsonLine(stdout, {
                        method: 'turn/completed',
                        params: {
                            threadId: 'thread-delayed-review',
                            turn: { id: 'turn-delayed-review', status: 'completed', error: null },
                        },
                    });
                }, 120);
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        await client.connect();

        await expect(client.startReviewAndWait({
            threadId: 'thread-delayed-review',
            target: { type: 'uncommittedChanges' },
            delivery: 'inline',
            turnTimeoutMs: 90,
        })).resolves.toEqual({ aborted: false });
        await client.disconnect();
    });

    it('forks, reads, and rolls back Codex threads through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const proc = createMockProcess({
            pid: 2501,
            onRequest: (msg, stdout) => {
                requests.push(msg);

                if (msg.method === 'thread/fork' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: {
                                    id: 'thread-forked',
                                    path: '/tmp/thread-forked',
                                    forkedFromId: 'thread-source',
                                    turns: [],
                                },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'workspaceWrite' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'thread/read' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: {
                                    id: 'thread-forked',
                                    turns: [
                                        { id: 'turn-1', items: [{ type: 'userMessage', id: 'user-1', content: [{ type: 'text', text: 'hello' }] }] },
                                    ],
                                },
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'thread/rollback' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: {
                                    id: 'thread-forked',
                                    turns: [
                                        { id: 'turn-1', items: [{ type: 'userMessage', id: 'user-1', content: [{ type: 'text', text: 'hello' }] }] },
                                    ],
                                },
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'thread/inject_items' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {},
                        });
                    }, 0);
                }

                if (msg.method === 'thread/delete' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {},
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        const forked = await client.forkThread({
            threadId: 'thread-source',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
            lastTurnId: 'turn-complete',
            deferGoalContinuation: true,
        });
        const read = await client.readThread({ threadId: forked.threadId, includeTurns: true });
        await client.forkThread({ threadId: 'thread-source', beforeTurnId: 'turn-first', deferGoalContinuation: true });
        const beforeFork = requests.filter((msg) => msg.method === 'thread/fork').at(-1)?.params;
        expect(beforeFork).toEqual(expect.objectContaining({ beforeTurnId: 'turn-first', deferGoalContinuation: true }));
        expect(beforeFork).not.toHaveProperty('lastTurnId');
        const rolledBack = await client.rollbackThread({ threadId: forked.threadId, numTurns: 2 });
        const injected = await client.injectItems({
            threadId: forked.threadId,
            items: [{
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: 'hello' }],
            }],
        });
        const deleted = await client.deleteThread({ threadId: forked.threadId });

        expect(forked.threadId).toBe('thread-forked');
        expect(read.thread.turns).toHaveLength(1);
        expect(rolledBack.thread.turns).toHaveLength(1);
        expect(injected).toEqual({});
        expect(deleted).toEqual({});
        expect(requests.find((msg) => msg.method === 'thread/fork')?.params).toEqual(expect.objectContaining({
            threadId: 'thread-source',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
            lastTurnId: 'turn-complete',
            deferGoalContinuation: true,
        }));
        expect(requests.find((msg) => msg.method === 'thread/read')?.params).toEqual({
            threadId: 'thread-forked',
            includeTurns: true,
        });
        expect(requests.find((msg) => msg.method === 'thread/rollback')?.params).toEqual({
            threadId: 'thread-forked',
            numTurns: 2,
        });
        expect(requests.find((msg) => msg.method === 'thread/inject_items')?.params).toEqual({
            threadId: 'thread-forked',
            items: [{
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: 'hello' }],
            }],
        });
        expect(requests.find((msg) => msg.method === 'thread/delete')?.params).toEqual({
            threadId: 'thread-forked',
        });

        await client.disconnect();
    });

    it('gets, sets, and clears Codex thread goals through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const goal = {
            threadId: 'thread-goal',
            objective: 'Reduce p95 latency',
            status: 'active',
            tokenBudget: 200000,
            tokensUsed: 0,
            timeUsedSeconds: 0,
            createdAt: 1776272400,
            updatedAt: 1776272400,
        };
        const proc = createMockProcess({
            pid: 2551,
            onRequest: (msg, stdout) => {
                requests.push(msg);

                if (msg.method === 'thread/goal/set' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: { goal },
                        });
                    }, 0);
                }

                if (msg.method === 'thread/goal/get' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: { goal },
                        });
                    }, 0);
                }

                if (msg.method === 'thread/goal/clear' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: { cleared: true },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await expect(client.setThreadGoal({
            threadId: 'thread-goal',
            objective: 'Reduce p95 latency',
            tokenBudget: 200000,
        })).resolves.toEqual({ goal });
        await expect(client.getThreadGoal({ threadId: 'thread-goal' })).resolves.toEqual({ goal });
        await expect(client.clearThreadGoal({ threadId: 'thread-goal' })).resolves.toEqual({ cleared: true });

        expect(requests.find((msg) => msg.method === 'thread/goal/set')?.params).toEqual({
            threadId: 'thread-goal',
            objective: 'Reduce p95 latency',
            tokenBudget: 200000,
        });
        expect(requests.find((msg) => msg.method === 'thread/goal/get')?.params).toEqual({
            threadId: 'thread-goal',
        });
        expect(requests.find((msg) => msg.method === 'thread/goal/clear')?.params).toEqual({
            threadId: 'thread-goal',
        });

        await client.disconnect();
    });

    it('reads account token usage through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const usage = {
            summary: {
                lifetimeTokens: 1200000,
                currentStreakDays: 3,
                longestStreakDays: 8,
                peakDailyTokens: 450000,
                longestRunningTurnSec: 3600,
            },
            dailyUsageBuckets: [
                { startDate: '2026-07-04', tokens: 100000 },
                { startDate: '2026-07-05', tokens: 200000 },
            ],
        };
        const proc = createMockProcess({
            pid: 2552,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'account/usage/read' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: usage });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await expect(client.readAccountUsage()).resolves.toEqual(usage);
        expect(requests.find((msg) => msg.method === 'account/usage/read')?.params).toBeUndefined();

        await client.disconnect();
    });

    it('reads account rate limits without starting a model turn', async () => {
        const requests: MockRpcMessage[] = [];
        const limits = { rateLimits: { limitId: 'codex', primary: { usedPercent: 30, windowDurationMins: 10080, resetsAt: 1791047013 } } };
        const proc = createMockProcess({
            pid: 2553,
            onRequest: (message, stdout) => {
                requests.push(message);
                if (message.method === 'account/rateLimits/read' && message.id != null) {
                    setTimeout(() => pushJsonLine(stdout, { id: message.id, result: limits }), 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        await client.connect();
        await expect(client.readAccountRateLimits()).resolves.toEqual(limits);
        expect(requests.map(request => request.method)).not.toContain('thread/start');
        expect(requests.map(request => request.method)).not.toContain('turn/start');
        await client.disconnect();
    });

    it('lists MCP server status through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const response = {
            data: [{
                name: 'happy',
                authStatus: 'unsupported',
                tools: {
                    send_image: { name: 'send_image', inputSchema: {} },
                    change_title: { name: 'change_title', inputSchema: {} },
                },
                resources: [],
                resourceTemplates: [],
            }],
            nextCursor: null,
        };
        const proc = createMockProcess({
            pid: 2553,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'mcpServerStatus/list' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: response });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await expect(client.listMcpServerStatus({
            threadId: 'thread-mcp',
            detail: 'toolsAndAuthOnly',
            limit: 50,
        })).resolves.toEqual(response);
        expect(requests.find((msg) => msg.method === 'mcpServerStatus/list')?.params).toEqual({
            threadId: 'thread-mcp',
            detail: 'toolsAndAuthOnly',
            cursor: null,
            limit: 50,
        });

        await client.disconnect();
    });

    it('reads an MCP resource with optional origin authority through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const resource = {
            contents: [{
                uri: 'ui://demo/index.html',
                mimeType: 'text/html;profile=mcp-app',
                text: '<main>App</main>',
                futureCodexField: true,
            }],
            futureResponseField: 'retained',
        };
        const proc = createMockProcess({
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'mcpServer/resource/read' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, { id: msg.id, result: resource }), 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        await client.connect();

        await expect(client.readMcpResource({
            threadId: 'thread-1',
            server: 'demo',
            uri: 'ui://demo/index.html',
            originCallId: 'call-1',
        })).resolves.toEqual(resource);
        expect(requests.find((msg) => msg.method === 'mcpServer/resource/read')?.params).toEqual({
            threadId: 'thread-1',
            server: 'demo',
            uri: 'ui://demo/index.html',
            originCallId: 'call-1',
        });

        await client.disconnect();
    });

    it('starts compact and review turns through app-server RPC', async () => {
        const requests: MockRpcMessage[] = [];
        const proc = createMockProcess({
            pid: 2554,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'thread/compact/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, { id: msg.id, result: {} });
                    }, 0);
                }
                if (msg.method === 'review/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-review', status: 'inProgress', items: [], error: null },
                                reviewThreadId: 'thread-review',
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await expect(client.startCompact({ threadId: 'thread-compact' })).resolves.toEqual({});
        await expect(client.startReview({
            threadId: 'thread-review',
            target: { type: 'custom', instructions: 'focus on regressions' },
            delivery: 'inline',
        })).resolves.toEqual({
            turn: { id: 'turn-review', status: 'inProgress', items: [], error: null },
            reviewThreadId: 'thread-review',
        });
        expect(requests.find((msg) => msg.method === 'thread/compact/start')?.params).toEqual({
            threadId: 'thread-compact',
        });
        expect(requests.find((msg) => msg.method === 'review/start')?.params).toEqual({
            threadId: 'thread-review',
            target: { type: 'custom', instructions: 'focus on regressions' },
            delivery: 'inline',
        });

        await client.disconnect();
    });

    it('emits inline review results from exitedReviewMode items', async () => {
        const proc = createMockProcess({
            pid: 2555,
            onRequest: (msg, stdout) => {
                if (msg.method === 'review/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-review-inline', status: 'inProgress', items: [], error: null },
                                reviewThreadId: 'thread-review-inline',
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-review-inline',
                                turnId: 'turn-review-inline',
                                item: {
                                    type: 'exitedReviewMode',
                                    id: 'review-item-1',
                                    review: 'Findings: none.',
                                },
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        let settled = false;
        const review = client.startReviewAndWait({
            threadId: 'thread-review-inline',
            target: { type: 'uncommittedChanges' },
            delivery: 'inline',
        }).then((result) => {
            settled = true;
            return result;
        });
        await waitFor(() => events.some((event) => event.item_id === 'review-item-1'));
        expect(settled).toBe(false);
        expect(events.filter((event) => event.type === 'task_complete')).toEqual([]);
        pushJsonLine(proc.stdout, {
            method: 'turn/completed',
            params: {
                threadId: 'thread-review-inline',
                turn: { id: 'turn-review-inline', items: [], status: 'completed', error: null },
            },
        });
        await expect(review).resolves.toEqual({ aborted: false });

        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'agent_message', message: 'Findings: none.', item_id: 'review-item-1', turn_id: 'turn-review-inline' }),
            expect.objectContaining({ type: 'task_complete', turn_id: 'turn-review-inline' }),
        ]));

        await client.disconnect();
    });

    it('clears active thread state so the next prompt starts a fresh thread', async () => {
        const requests: MockRpcMessage[] = [];
        let nextThreadNumber = 1;
        const proc = createMockProcess({
            pid: 2601,
            onRequest: (msg, stdout) => {
                requests.push(msg);

                if (msg.method === 'thread/start' && msg.id != null) {
                    const threadId = `thread-${nextThreadNumber++}`;
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: threadId, path: `/tmp/${threadId}` },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'readOnly' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
        });

        expect(client.threadId).toBe('thread-1');
        expect(client.hasActiveThread()).toBe(true);

        client.clearThreadState();

        expect(client.threadId).toBeNull();
        expect(client.turnId).toBeNull();
        expect(client.hasActiveThread()).toBe(false);

        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
        });

        expect(client.threadId).toBe('thread-2');
        expect(requests.filter((msg) => msg.method === 'thread/start')).toHaveLength(2);

        await client.disconnect();
    });

    it('maps raw item notifications into legacy events and deduplicates turn completion', async () => {
        const requests: MockRpcMessage[] = [];
        const proc = createMockProcess({
            pid: 3001,
            onRequest: (msg, stdout) => {
                requests.push(msg);

                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-raw-1', path: '/tmp/thread-raw-1' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-raw-1', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'thread/status/changed',
                            params: { threadId: 'thread-raw-1', status: { type: 'active', activeFlags: [] } },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-raw-1',
                                turn: { id: 'turn-raw-1', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-1',
                                turnId: 'turn-raw-1',
                                item: {
                                    type: 'userMessage',
                                    id: 'user-local-1',
                                    content: [{ type: 'text', text: 'run pwd' }],
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/started',
                            params: {
                                threadId: 'thread-raw-1',
                                turnId: 'turn-raw-1',
                                item: {
                                    type: 'commandExecution',
                                    id: 'call-1',
                                    command: '/bin/zsh -lc pwd',
                                    cwd: '/tmp/project',
                                    status: 'inProgress',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-1',
                                turnId: 'turn-raw-1',
                                item: {
                                    type: 'commandExecution',
                                    id: 'call-1',
                                    command: '/bin/zsh -lc pwd',
                                    cwd: '/tmp/project',
                                    aggregatedOutput: '/tmp/project\n',
                                    exitCode: 0,
                                    durationMs: 1,
                                    status: 'completed',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-1',
                                turnId: 'turn-raw-1',
                                item: {
                                    type: 'agentMessage',
                                    id: 'msg-1',
                                    text: 'done',
                                    phase: 'final_answer',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'thread/status/changed',
                            params: { threadId: 'thread-raw-1', status: { type: 'idle' } },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-raw-1',
                                turn: { id: 'turn-raw-1', items: [], status: 'completed', error: null },
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('run pwd')).resolves.toEqual({ aborted: false });

        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'task_started', turn_id: 'turn-raw-1' }),
            expect.objectContaining({ type: 'exec_command_begin', callId: 'call-1', turn_id: 'turn-raw-1' }),
            expect.objectContaining({ type: 'exec_command_end', callId: 'call-1', output: '/tmp/project\n', turn_id: 'turn-raw-1' }),
            expect.objectContaining({ type: 'agent_message', message: 'done', turn_id: 'turn-raw-1' }),
        ]));
        expect(events.filter((event) => event.type === 'task_complete')).toHaveLength(1);
        expect(events.filter((event) => event.type === 'user_message')).toHaveLength(0);

        await client.disconnect();
    });

    it('mirrors a root user item submitted by another shared app-server client', async () => {
        const proc = createMockProcess({
            pid: 3002,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-shared-1', path: '/tmp/thread-shared-1' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => events.push(msg as Record<string, unknown>));

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        pushJsonLine(proc.stdout, {
            method: 'turn/started',
            params: {
                threadId: 'thread-shared-1',
                turn: { id: 'turn-desktop-1', items: [], status: 'inProgress', error: null },
            },
        });
        pushJsonLine(proc.stdout, {
            method: 'item/completed',
            params: {
                threadId: 'thread-shared-1',
                turnId: 'turn-desktop-1',
                item: {
                    type: 'userMessage',
                    id: 'user-desktop-1',
                    content: [{ type: 'text', text: 'Continue from Codex Desktop.' }],
                },
            },
        });

        await waitFor(() => events.some((event) => event.type === 'user_message'));
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                type: 'user_message',
                item_id: 'user-desktop-1',
                turn_id: 'turn-desktop-1',
                content: [{ type: 'text', text: 'Continue from Codex Desktop.' }],
            }),
        ]));

        await client.disconnect();
    });

    it('forwards live MCP tool items as normalized start and end events', async () => {
        const proc = createMockProcess({
            pid: 3010,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, {
                        id: msg.id,
                        result: {
                            thread: { id: 'thread-mcp-app', path: '/tmp/thread-mcp-app' },
                            model: 'gpt-test',
                            modelProvider: 'openai',
                            cwd: '/tmp/project',
                            approvalPolicy: 'never',
                            sandbox: { type: 'dangerFullAccess' },
                            reasoningEffort: null,
                        },
                    }), 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => events.push(msg as Record<string, unknown>));

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        const item = {
            type: 'mcpToolCall',
            id: 'call-live-app',
            server: 'demo',
            tool: 'show_dashboard',
            status: 'inProgress',
            arguments: { period: 'week' },
            appContext: {
                resourceUri: 'ui://demo/dashboard.html',
                templateId: 'dashboard-template',
                appName: 'Demo Dashboard',
            },
        };
        pushJsonLine(proc.stdout, {
            method: 'item/started',
            params: { threadId: 'thread-mcp-app', turnId: 'turn-mcp-app', item },
        });
        pushJsonLine(proc.stdout, {
            method: 'item/completed',
            params: {
                threadId: 'thread-mcp-app',
                turnId: 'turn-mcp-app',
                item: {
                    ...item,
                    status: 'completed',
                    result: {
                        content: [{ type: 'text', text: 'done' }],
                        structuredContent: { count: 1 },
                        _meta: { privateViewState: 'opaque' },
                    },
                },
            },
        });

        await waitFor(() => events.some((event) => event.type === 'mcp_tool_call_end'));
        expect(events.filter((event) => String(event.type).startsWith('mcp_tool_call_'))).toEqual([
            expect.objectContaining({
                type: 'mcp_tool_call_begin',
                call_id: 'call-live-app',
                item_id: 'call-live-app',
                thread_id: 'thread-mcp-app',
                turn_id: 'turn-mcp-app',
                mcp_call: expect.objectContaining({
                    callId: 'call-live-app',
                    input: { period: 'week' },
                    presentation: {
                        version: 1,
                        server: 'demo',
                        resourceUri: 'ui://demo/dashboard.html',
                        appName: 'Demo Dashboard',
                    },
                }),
            }),
            expect.objectContaining({
                type: 'mcp_tool_call_end',
                call_id: 'call-live-app',
                item_id: 'call-live-app',
                thread_id: 'thread-mcp-app',
                turn_id: 'turn-mcp-app',
                status: 'completed',
                mcp_call: expect.objectContaining({
                    result: {
                        version: 1,
                        state: 'available',
                        content: [{ type: 'text', text: 'done' }],
                        structuredContent: { count: 1 },
                        _meta: { privateViewState: 'opaque' },
                    },
                }),
            }),
        ]);

        await client.disconnect();
    });

    it('uses the authoritative turn ID to suppress only the Paws-originated user item', async () => {
        const proc = createMockProcess({
            pid: 3003,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, {
                        id: msg.id,
                        result: {
                            thread: { id: 'thread-shared-overlap', path: '/tmp/thread-shared-overlap' },
                            model: 'gpt-test',
                            modelProvider: 'openai',
                            cwd: '/tmp/project',
                            approvalPolicy: 'never',
                            sandbox: { type: 'dangerFullAccess' },
                            reasoningEffort: null,
                        },
                    }), 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        // An overlapping Desktop item must remain visible even while
                        // the Paws turn/start RPC is still pending.
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-shared-overlap',
                                turnId: 'turn-desktop-overlap',
                                item: {
                                    type: 'userMessage',
                                    id: 'user-desktop-overlap',
                                    content: [{ type: 'text', text: 'Desktop overlaps.' }],
                                },
                            },
                        });
                        // The local echo can race ahead of the turn/start response.
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-shared-overlap',
                                turnId: 'turn-paws-overlap',
                                item: {
                                    type: 'userMessage',
                                    id: 'user-paws-early',
                                    content: [{ type: 'text', text: 'Paws starts.' }],
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: { turn: { id: 'turn-paws-overlap', items: [], status: 'inProgress', error: null } },
                        });
                        // A delayed duplicate echo is still identified by turn ID.
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-shared-overlap',
                                turnId: 'turn-paws-overlap',
                                item: {
                                    type: 'userMessage',
                                    id: 'user-paws-late',
                                    content: [{ type: 'text', text: 'Paws starts.' }],
                                },
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => events.push(msg as Record<string, unknown>));

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });
        await client.sendTurn('Paws starts.');
        await waitFor(() => events.some((event) => event.item_id === 'user-desktop-overlap'));

        expect(events.filter((event) => event.type === 'user_message')).toEqual([
            expect.objectContaining({
                item_id: 'user-desktop-overlap',
                turn_id: 'turn-desktop-overlap',
            }),
        ]);

        await client.disconnect();
    });

    it('records each rejected start as its own failed turn and keeps the worker usable', async () => {
        let attempt = 0;
        const proc = createMockProcess({
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, { id: msg.id, result: {
                        thread: { id: 'thread-rejected', path: '/tmp/thread-rejected' },
                        model: 'gpt-test', modelProvider: 'openai', cwd: '/tmp/project',
                        approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' }, reasoningEffort: null,
                    } }), 0);
                }
                if (msg.method === 'turn/start' && msg.id != null) {
                    const turn = ++attempt;
                    setTimeout(() => {
                        if (turn === 2 || turn === 3) {
                            // A late duplicate from the preceding success must not own this rejection.
                            pushJsonLine(stdout, { method: 'turn/completed', params: {
                                threadId: 'thread-rejected', turn: { id: 'native-1', status: 'completed', error: null },
                            } });
                            pushJsonLine(stdout, { id: msg.id, error: {
                                code: -32600, message: 'failed to load configuration: Operation not permitted (os error 1)',
                            } });
                        } else {
                            pushJsonLine(stdout, { id: msg.id, result: { turn: { id: `native-${turn}` } } });
                            pushJsonLine(stdout, { method: 'turn/completed', params: {
                                threadId: 'thread-rejected', turn: { id: `native-${turn}`, status: 'completed', error: null },
                            } });
                        }
                    }, 0);
                }
            },
        });
        mockSpawn.mockReturnValue(proc);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const { mapCodexMcpMessageToSessionEnvelopes } = await import('./utils/sessionProtocolMapper');
        const { applyPersistedTurnStatus } = await import('@/api/sessionTurnStatus');
        const client = new CodexAppServerClient();
        const envelopes: any[] = [];
        let currentTurnId: string | null = null;
        let state: any = {};
        client.setEventHandler(event => {
            const mapped = mapCodexMcpMessageToSessionEnvelopes(event, { currentTurnId, localIds: ['accepted-input'] });
            currentTurnId = mapped.currentTurnId;
            for (const envelope of mapped.envelopes) {
                envelopes.push(envelope);
                if (envelope.ev.t === 'turn-start' || envelope.ev.t === 'turn-end') {
                    state = applyPersistedTurnStatus(state, { turnId: envelope.turn,
                        status: envelope.ev.t === 'turn-start' ? 'running' : envelope.ev.status, updatedAt: envelope.time });
                }
            }
        });
        try {
            await client.connect();
            await client.startThread({ cwd: '/tmp/project', approvalPolicy: 'never', sandbox: 'danger-full-access' });
            await expect(client.sendTurnAndWait('previous success')).resolves.toEqual({ aborted: false });
            expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'native-1' });
            const failedIds: string[] = [];
            for (const prompt of ['rejected input', 'another rejected input']) {
                const before = envelopes.length;
                await expect(client.sendTurnAndWait(prompt)).rejects.toThrow('turn/start: failed to load configuration');
                const failed = envelopes.slice(before);
                expect(failed.map(envelope => envelope.ev.t)).toEqual(['turn-start', 'turn-end']);
                expect(failed[0]).toMatchObject({ ev: { t: 'turn-start', localIds: ['accepted-input'] } });
                expect(failed[1]).toMatchObject({ id: `${failed[0].turn}:end`, turn: failed[0].turn,
                    ev: { t: 'turn-end', status: 'failed' } });
                expect(failed[0].id).toBe(`${failed[0].turn}:start`);
                expect(failed[0].turn).not.toBe('native-1');
                expect(state.turnStatus).toMatchObject({ status: 'failed', turnId: failed[0].turn });
                expect(currentTurnId).toBeNull();
                expect(client.turnId).toBeNull();
                failedIds.push(failed[0].turn);
            }
            expect(new Set(failedIds).size).toBe(2);
            await expect(client.sendTurnAndWait('followup success')).resolves.toEqual({ aborted: false });
            expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'native-4' });
            expect(proc.kill).not.toHaveBeenCalled();
        } finally { await client.disconnect(); }
    });

    it.each(['raw', 'legacy'] as const)('does not invent a rejected turn after %s native lifecycle arrives before the RPC error', async protocol => {
        const proc = createMockProcess({
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, { id: msg.id, result: {
                        thread: { id: 'thread-race', path: '/tmp/thread-race' }, model: 'gpt-test', modelProvider: 'openai',
                        cwd: '/tmp/project', approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' }, reasoningEffort: null,
                    } }), 0);
                }
                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        if (protocol === 'raw') {
                            pushJsonLine(stdout, { method: 'turn/started', params: { threadId: 'thread-race', turn: { id: 'native-race' } } });
                            pushJsonLine(stdout, { method: 'turn/completed', params: { threadId: 'thread-race', turn: { id: 'native-race', status: 'failed', error: { message: 'native failure' } } } });
                        } else {
                            pushJsonLine(stdout, { method: 'codex/event', params: { msg: { type: 'task_started', turn_id: 'native-race' } } });
                            pushJsonLine(stdout, { method: 'codex/event', params: { msg: { type: 'turn_aborted', turn_id: 'native-race', status: 'failed', error: { message: 'native failure' } } } });
                        }
                        pushJsonLine(stdout, { id: msg.id, error: { code: -32600, message: 'rejected after native failure' } });
                    }, 0);
                }
            },
        });
        mockSpawn.mockReturnValue(proc);
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: any[] = [];
        client.setEventHandler(event => events.push(event));
        try {
            await client.connect();
            await client.startThread({ cwd: '/tmp/project', approvalPolicy: 'never', sandbox: 'danger-full-access' });
            await expect(client.sendTurnAndWait('racing input')).rejects.toThrow('rejected after native failure');
            expect(events.filter(event => ['task_started', 'task_complete', 'turn_aborted'].includes(event.type)))
                .toEqual([expect.objectContaining({ type: 'task_started', turn_id: 'native-race' }),
                    expect.objectContaining({ type: 'turn_aborted', turn_id: 'native-race', status: 'failed' })]);
        } finally { await client.disconnect(); }
    });

    it('synthesizes task_started when turn/start succeeds without a lifecycle notification', async () => {
        const proc = createMockProcess({
            pid: 3006,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-missing-start', path: '/tmp/thread-missing-start' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-missing-start', items: [], status: 'inProgress', error: null },
                            },
                        });
                        setTimeout(() => {
                            pushJsonLine(stdout, {
                                method: 'item/completed',
                                params: {
                                    threadId: 'thread-missing-start',
                                    turnId: 'turn-missing-start',
                                    item: {
                                        type: 'agentMessage',
                                        id: 'msg-missing-start',
                                        text: 'still working',
                                        phase: 'commentary',
                                    },
                                },
                            });
                            pushJsonLine(stdout, {
                                method: 'turn/completed',
                                params: {
                                    threadId: 'thread-missing-start',
                                    turn: { id: 'turn-missing-start', items: [], status: 'completed', error: null },
                                },
                            });
                        }, 10);
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('keep going')).resolves.toEqual({ aborted: false });

        expect(events.filter((event) => event.type === 'task_started')).toEqual([
            expect.objectContaining({ turn_id: 'turn-missing-start' }),
        ]);
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'agent_message', message: 'still working' }),
            expect.objectContaining({ type: 'task_complete', turn_id: 'turn-missing-start' }),
        ]));
        expect(events.findIndex((event) => event.type === 'task_started'))
            .toBeLessThan(events.findIndex((event) => event.type === 'task_complete'));

        await client.disconnect();
    });

    it('does not emit a late task_started when completion beats the turn/start continuation', async () => {
        const proc = createMockProcess({
            pid: 3007,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-fast-turn', path: '/tmp/thread-fast-turn' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-fast', items: [], status: 'completed', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-fast-turn',
                                turn: { id: 'turn-fast', items: [], status: 'completed', error: null },
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('finish immediately')).resolves.toEqual({ aborted: false });

        expect(events.filter((event) => event.type === 'task_started')).toHaveLength(0);
        expect(events.filter((event) => event.type === 'task_complete')).toEqual([
            expect.objectContaining({ turn_id: 'turn-fast' }),
        ]);

        await client.disconnect();
    });

    it('keeps root turn lifecycle isolated while forwarding interleaved child thread events', async () => {
        let rawEventsRequested = false;
        let emitNotification = (_payload: unknown): void => {
            throw new Error('App-server notification emitter is not ready');
        };
        const proc = createMockProcess({
            pid: 3005,
            onRequest: (msg, stdout) => {
                emitNotification = (payload) => pushJsonLine(stdout, payload);

                if (msg.method === 'thread/start' && msg.id != null) {
                    rawEventsRequested = msg.params?.experimentalRawEvents === true;
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-root', path: '/tmp/thread-root' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-root', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-root',
                                turn: { id: 'turn-root', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-root',
                                turnId: 'turn-root',
                                item: {
                                    type: 'subAgentActivity',
                                    id: 'collab-spawn-1',
                                    kind: 'started',
                                    agentThreadId: 'thread-child',
                                    agentPath: '/root/reviewer',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'thread/status/changed',
                            params: {
                                threadId: 'thread-root',
                                status: { type: 'idle' },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-child',
                                turn: { id: 'turn-child', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-child',
                                turnId: 'turn-child',
                                item: {
                                    type: 'agentMessage',
                                    id: 'child-msg-1',
                                    text: 'Child review complete',
                                    phase: 'final_answer',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-child',
                                turn: { id: 'turn-child', items: [], status: 'interrupted', error: null },
                            },
                        });
                    }, 0);
                }
            },
        });
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        // Independent child threads are emitted by Codex only when the raw
        // event stream was requested while the root thread was created.
        expect(rawEventsRequested).toBe(true);

        let rootTurnSettled = false;
        const rootTurn = client.sendTurnAndWait('delegate review').then((result) => {
            rootTurnSettled = true;
            return result;
        });

        await waitFor(() => events.some((event) => event.message === 'Child review complete'));

        expect(rootTurnSettled).toBe(false);
        expect(client.turnId).toBe('turn-root');
        expect(events.filter((event) => event.type === 'task_started')).toEqual([
            expect.objectContaining({ turn_id: 'turn-root' }),
        ]);
        expect(events.filter((event) => event.type === 'task_complete' || event.type === 'turn_aborted')).toHaveLength(0);
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                type: 'collab_agent_tool_begin',
                call_id: 'collab-spawn-1',
                receiver_thread_ids: ['thread-child'],
            }),
            expect.objectContaining({
                type: 'collab_agent_tool_end',
                call_id: 'collab-spawn-1',
            }),
            expect.objectContaining({
                type: 'agent_message',
                message: 'Child review complete',
                subagent: 'thread-child',
            }),
            expect.objectContaining({
                type: 'subagent_completed',
                subagent: 'thread-child',
                status: 'interrupted',
            }),
        ]));

        emitNotification({
            method: 'item/completed',
            params: {
                threadId: 'thread-root',
                turnId: 'turn-root',
                item: {
                    type: 'agentMessage',
                    id: 'root-msg-1',
                    text: 'Root final answer',
                    phase: 'final_answer',
                },
            },
        });
        emitNotification({
            method: 'turn/completed',
            params: {
                threadId: 'thread-root',
                turn: { id: 'turn-root', items: [], status: 'completed', error: null },
            },
        });

        await expect(rootTurn).resolves.toEqual({ aborted: false });
        expect(events.filter((event) => event.type === 'task_complete')).toEqual([
            expect.objectContaining({ turn_id: 'turn-root' }),
        ]);
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'agent_message', message: 'Root final answer' }),
        ]));

        await client.disconnect();
    });

    it('maps raw file change items into legacy patch events', async () => {
        const proc = createMockProcess({
            pid: 3003,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-raw-3', path: '/tmp/thread-raw-3' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-raw-3', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-raw-3',
                                turn: { id: 'turn-raw-3', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/started',
                            params: {
                                threadId: 'thread-raw-3',
                                turnId: 'turn-raw-3',
                                item: {
                                    type: 'fileChange',
                                    id: 'patch-1',
                                    status: 'inProgress',
                                    changes: [{
                                        path: 'README.md',
                                        kind: { type: 'update', move_path: null },
                                        diff: '@@ -1 +1 @@',
                                    }, {
                                        path: 'MONETIZATION.md',
                                        type: 'add',
                                        content: '# Monetization\n\nPaid plans.\n',
                                    }],
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-3',
                                turnId: 'turn-raw-3',
                                item: {
                                    type: 'fileChange',
                                    id: 'patch-1',
                                    status: 'completed',
                                    changes: [{
                                        path: 'README.md',
                                        kind: { type: 'update', move_path: null },
                                        diff: '@@ -1 +1 @@',
                                    }, {
                                        path: 'MONETIZATION.md',
                                        type: 'add',
                                        content: '# Monetization\n\nPaid plans.\n',
                                    }],
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-3',
                                turnId: 'turn-raw-3',
                                item: {
                                    type: 'agentMessage',
                                    id: 'msg-3',
                                    text: 'patched',
                                    phase: 'final_answer',
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/completed',
                            params: {
                                threadId: 'thread-raw-3',
                                turn: { id: 'turn-raw-3', items: [], status: 'completed', error: null },
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        await expect(client.sendTurnAndWait('patch the file')).resolves.toEqual({ aborted: false });

        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                type: 'patch_apply_begin',
                callId: 'patch-1',
                changes: {
                    'README.md': {
                        diff: '@@ -1 +1 @@',
                        kind: { type: 'update', move_path: null },
                    },
                    'MONETIZATION.md': {
                        kind: { type: 'add', move_path: null },
                        add: { content: '# Monetization\n\nPaid plans.\n' },
                    },
                },
            }),
            expect.objectContaining({
                type: 'patch_apply_end',
                callId: 'patch-1',
                status: 'completed',
            }),
        ]));

        await client.disconnect();
    });

    it('hydrates v2 file change approvals from raw item metadata', async () => {
        const approvals: Array<Record<string, unknown>> = [];
        const proc = createMockProcess({
            pid: 3004,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-raw-4', path: '/tmp/thread-raw-4' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
                                reasoningEffort: null,
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/started',
                            params: {
                                threadId: 'thread-raw-4',
                                turnId: 'turn-raw-4',
                                item: {
                                    type: 'fileChange',
                                    id: 'patch-approval-1',
                                    status: 'inProgress',
                                    changes: [{
                                        path: 'README.md',
                                        kind: { type: 'update', move_path: null },
                                        diff: '@@ -1 +1 @@',
                                    }],
                                },
                            },
                        });
                        pushJsonLine(stdout, {
                            id: 99,
                            method: 'item/fileChange/requestApproval',
                            params: {
                                threadId: 'thread-raw-4',
                                turnId: 'turn-raw-4',
                                itemId: 'patch-approval-1',
                                reason: null,
                                grantRoot: null,
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        client.setApprovalHandler(async (params) => {
            approvals.push(params as Record<string, unknown>);
            return 'approved';
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
        });

        await waitFor(() => approvals.length === 1);

        expect(approvals[0]).toEqual(expect.objectContaining({
            type: 'patch',
            callId: 'patch-approval-1',
            fileChanges: {
                'README.md': {
                    diff: '@@ -1 +1 @@',
                    kind: { type: 'update', move_path: null },
                },
            },
            reason: null,
        }));

        await client.disconnect();
    });

    it.each(['completed', 'interrupted', 'missing'] as const)('keeps working after an async question marked final_answer until turn completion is %s', async (status) => {
        const proc = createMockProcess({
            pid: 3002,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-raw-2', path: '/tmp/thread-raw-2' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'dangerFullAccess' },
                                reasoningEffort: null,
                            },
                        });
                    }, 0);
                }

                if (msg.method === 'turn/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                turn: { id: 'turn-raw-2', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'turn/started',
                            params: {
                                threadId: 'thread-raw-2',
                                turn: { id: 'turn-raw-2', items: [], status: 'inProgress', error: null },
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'item/completed',
                            params: {
                                threadId: 'thread-raw-2',
                                turnId: 'turn-raw-2',
                                item: {
                                    type: 'agentMessage',
                                    id: 'call-async-question',
                                    text: 'Which session should I inspect? I will keep investigating meanwhile.',
                                    phase: 'final_answer',
                                    delivery: 'async',
                                    questions: [{ title: 'Which session?', options: ['Current', 'Other'] }],
                                },
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });

        let settled = false;
        const turn = client.sendTurnAndWait('investigate', { turnTimeoutMs: 250 }).then((result) => {
            settled = true;
            return result;
        });
        await waitFor(() => events.some((event) => event.item_id === 'call-async-question'));
        expect(events.find(event => event.item_id === 'call-async-question')).toMatchObject({
            delivery: 'async', questions: [{ title: 'Which session?', options: ['Current', 'Other'] }],
        });
        expect(settled).toBe(false);
        expect(client.turnId).toBe('turn-raw-2');
        expect(events.filter((event) => event.type === 'task_complete' || event.type === 'turn_aborted')).toEqual([]);

        pushJsonLine(proc.stdout, {
            method: 'item/completed',
            params: {
                threadId: 'thread-raw-2', turnId: 'turn-raw-2',
                item: { type: 'agentMessage', id: 'progress-2', text: 'Continuing the repair.', phase: 'commentary' },
            },
        });
        await waitFor(() => events.some((event) => event.item_id === 'progress-2'));
        expect(settled).toBe(false);
        expect(client.turnId).toBe('turn-raw-2');

        if (status !== 'missing') {
            pushJsonLine(proc.stdout, {
                method: 'turn/completed',
                params: {
                    threadId: 'thread-raw-2',
                    turn: { id: 'turn-raw-2', items: [], status, error: null },
                },
            });
        }
        await expect(turn).resolves.toEqual({ aborted: status !== 'completed' });
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'task_started', turn_id: 'turn-raw-2' }),
            expect.objectContaining({ type: 'agent_message', message: 'Continuing the repair.' }),
            expect.objectContaining({ type: status === 'completed' ? 'task_complete' : 'turn_aborted', turn_id: 'turn-raw-2' }),
        ]));
        expect(events.filter((event) => event.type === 'task_complete')).toHaveLength(status === 'completed' ? 1 : 0);
        if (status === 'missing') {
            expect(events).toContainEqual(expect.objectContaining({ type: 'turn_aborted', reason: 'timeout' }));
        }

        await client.disconnect();
    });

    it('responds to MCP elicitation requests with an action payload', async () => {
        const approvals: Array<Record<string, unknown>> = [];
        const requests: MockRpcMessage[] = [];
        const proc = createMockProcess({
            pid: 3007,
            onRequest: (msg, stdout) => {
                requests.push(msg);
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-raw-7', path: '/tmp/thread-raw-7' },
                                model: 'gpt-test',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'on-request',
                                sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
                                reasoningEffort: null,
                            },
                        });
                        pushJsonLine(stdout, {
                            id: 77,
                            method: 'mcpServer/elicitation/request',
                            params: {
                                threadId: 'thread-raw-7',
                                turnId: 'turn-raw-7',
                                serverName: 'happy',
                                mode: 'form',
                                _meta: {
                                    codex_approval_kind: 'mcp_tool_call',
                                    tool_title: 'Change Chat Title',
                                    tool_description: 'Change the title of the current chat session',
                                    tool_params: { title: 'Casual Greeting' },
                                },
                                message: 'Allow the happy MCP server to run tool "change_title"?',
                                requestedSchema: {
                                    type: 'object',
                                    properties: {},
                                },
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        client.setApprovalHandler(async (params) => {
            approvals.push(params as Record<string, unknown>);
            return 'approved';
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-test',
            cwd: '/tmp/project',
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
        });

        await waitFor(() => approvals.length === 1);
        await waitFor(() => requests.some((msg) => msg.id === 77 && msg.result?.action === 'accept'));

        expect(approvals[0]).toEqual(expect.objectContaining({
            type: 'mcp',
            callId: 'happy:77',
            toolName: 'change_title',
            input: { title: 'Casual Greeting' },
            serverName: 'happy',
        }));
        expect(requests).toEqual(expect.arrayContaining([
            expect.objectContaining({
                id: 77,
                result: {
                    action: 'accept',
                    content: {},
                    _meta: null,
                },
            }),
        ]));

        await client.disconnect();
    });

    it('lists models through model/list', async () => {
        const requests: MockRpcMessage[] = [];
        const proc = createMockProcess({
            pid: 3008,
            onRequest: (msg, stdout) => {
                requests.push(msg);

                if (msg.method === 'model/list' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                data: [{
                                    id: 'm1',
                                    model: 'gpt-5.5',
                                    displayName: 'GPT-5.5',
                                    description: 'Primary model',
                                    hidden: false,
                                    supportedReasoningEfforts: [
                                        { reasoningEffort: 'medium', description: 'Balanced' },
                                        { reasoningEffort: 'xhigh', description: 'Deepest' },
                                    ],
                                    defaultReasoningEffort: 'medium',
                                    isDefault: true,
                                }],
                                nextCursor: null,
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();

        await client.connect();
        const result = await client.listModels({ includeHidden: true, limit: 10 });

        expect(result.data).toHaveLength(1);
        expect(result.data[0]).toEqual(expect.objectContaining({
            model: 'gpt-5.5',
            defaultReasoningEffort: 'medium',
        }));
        expect(requests.find((msg) => msg.method === 'model/list')?.params).toEqual({
            cursor: null,
            includeHidden: true,
            limit: 10,
        });

        await client.disconnect();
    });

    it('forwards thread/settings/updated notifications to the event handler', async () => {
        const proc = createMockProcess({
            pid: 3009,
            onRequest: (msg, stdout) => {
                if (msg.method === 'thread/start' && msg.id != null) {
                    setTimeout(() => {
                        pushJsonLine(stdout, {
                            id: msg.id,
                            result: {
                                thread: { id: 'thread-settings-1', path: '/tmp/thread-settings-1' },
                                model: 'gpt-5.4',
                                modelProvider: 'openai',
                                cwd: '/tmp/project',
                                approvalPolicy: 'never',
                                sandbox: { type: 'readOnly' },
                                reasoningEffort: 'high',
                            },
                        });
                        pushJsonLine(stdout, {
                            method: 'thread/settings/updated',
                            params: {
                                threadId: 'thread-settings-1',
                                threadSettings: {
                                    model: 'gpt-5.4',
                                    effort: 'xhigh',
                                },
                            },
                        });
                    }, 0);
                }
            },
        });

        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        const events: Array<Record<string, unknown>> = [];
        client.setEventHandler((msg) => {
            events.push(msg as Record<string, unknown>);
        });

        await client.connect();
        await client.startThread({
            model: 'gpt-5.4',
            cwd: '/tmp/project',
            approvalPolicy: 'never',
            sandbox: 'read-only',
        });

        await waitFor(() => events.some((event) => event.type === 'thread_settings_updated'));

        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                type: 'thread_settings_updated',
                thread_id: 'thread-settings-1',
                thread_settings: expect.objectContaining({
                    model: 'gpt-5.4',
                    effort: 'xhigh',
                }),
            }),
        ]));

        await client.disconnect();
    });

    it('waits in disconnect({ waitForExit: true }) for a child signaled during a failed connect()', async () => {
        const proc = createMockProcess({
            pid: 9991,
            onRequest: (msg, stdout) => {
                if (msg.method === 'initialize' && msg.id != null) {
                    setTimeout(() => pushJsonLine(stdout, { id: msg.id, error: { code: -32000, message: 'boom' } }), 0);
                }
            },
        });
        // Keep child alive after SIGTERM until we explicitly emit 'exit'.
        (proc as any).exitCode = null;
        (proc as any).signalCode = null;
        proc.kill = vi.fn(() => true) as any;
        mockSpawn.mockImplementation(() => proc);

        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        await expect(client.connect()).rejects.toThrow(/boom/);

        let disconnectSettled = false;
        const waitPromise = client.disconnect({ waitForExit: true }).then(() => {
            disconnectSettled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(disconnectSettled).toBe(false);

        (proc as any).exitCode = 0;
        proc.emit('exit', 0, null);
        await waitPromise;
        expect(disconnectSettled).toBe(true);
    });

    it('forwards custom processEnv PATH into the async codex --version pre-check', async () => {
        const proc = createMockProcess();
        mockSpawn.mockImplementation(() => proc);
        mockExecFileSync.mockClear();

        const customEnv = {
            ...process.env,
            PATH: `/Users/tester/.local/bin:${process.env.PATH ?? '/usr/bin'}`,
        };
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient(undefined, { type: 'spawn' }, customEnv);
        try {
            await client.connect();
            expect(mockExecFileSync).toHaveBeenCalledWith(
                'codex',
                ['--version'],
                expect.objectContaining({
                    env: expect.objectContaining({
                        PATH: customEnv.PATH,
                    }),
                }),
            );
        } finally {
            await client.disconnect();
        }
    });

    it('never spawns codex app-server when connect() is aborted or disconnected while --version is still pending', async () => {
        mockSpawn.mockClear();
        const { CodexAppServerClient } = await import('./codexAppServerClient');

        // Case 1: external AbortSignal fires (as on readRateLimits timeout) before --version settles.
        const client1 = new CodexAppServerClient();
        const controller = new AbortController();
        const connect1 = client1.connect({ signal: controller.signal });
        controller.abort();
        await expect(client1.disconnect({ waitForExit: true })).resolves.toBeUndefined();
        await expect(connect1).rejects.toThrow(/aborted/i);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mockSpawn).not.toHaveBeenCalled();

        // Case 2: disconnect({ waitForExit: true }) called directly while --version is pending.
        const client2 = new CodexAppServerClient();
        const connect2 = client2.connect();
        await expect(client2.disconnect({ waitForExit: true })).resolves.toBeUndefined();
        await expect(connect2).rejects.toThrow(/aborted/i);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mockSpawn).not.toHaveBeenCalled();
    });
});

describe('native turn steering', () => {
    async function makeSteerClient() {
        const { CodexAppServerClient } = await import('./codexAppServerClient');
        const client = new CodexAppServerClient();
        Object.assign(client, { _threadId: 'thread-1', _turnId: 'turn-1' });
        const rpc = vi.spyOn(client as any, 'request');
        return { client, rpc };
    }

    it('uses native steer and preserves the current turn without start or interrupt', async () => {
        const { client, rpc } = await makeSteerClient();
        rpc.mockResolvedValue({ turnId: 'turn-1' });
        await expect(client.steerTurn('A correction', 'turn-1', [{ type: 'localImage', path: '/tmp/image.png' }], 'message-1')).resolves.toEqual({ turnId: 'turn-1' });
        expect(rpc).toHaveBeenCalledExactlyOnceWith('turn/steer', {
            threadId: 'thread-1', expectedTurnId: 'turn-1', clientUserMessageId: 'message-1',
            input: [{ type: 'localImage', path: '/tmp/image.png' }, { type: 'text', text: 'A correction', text_elements: [] }],
        });
        expect(client.turnId).toBe('turn-1');
    });

    it('rejects a stale or missing turn before sending and does not fall back after rejection', async () => {
        const { client, rpc } = await makeSteerClient();
        await expect(client.steerTurn('A correction', 'stale')).rejects.toThrow('changed');
        await expect(client.steerTurn('A correction', '')).rejects.toThrow('changed');
        expect(rpc).not.toHaveBeenCalled();
        rpc.mockRejectedValue(new Error('no active turn to steer'));
        await expect(client.steerTurn('A correction', 'turn-1')).rejects.toThrow('no active turn');
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(client.turnId).toBe('turn-1');
    });

    it('does not overwrite a newer turn when an old steering acknowledgement arrives', async () => {
        const { client, rpc } = await makeSteerClient();
        let accept!: (value: unknown) => void;
        rpc.mockImplementation(() => new Promise((resolve) => { accept = resolve; }));
        const submitted = client.steerTurn('A correction', 'turn-1');
        Object.assign(client, { _turnId: 'turn-2' });
        accept({ turnId: 'turn-1' });
        await expect(submitted).resolves.toEqual({ turnId: 'turn-1' });
        expect(client.turnId).toBe('turn-2');
    });

    it('suppresses one native steering user echo and duplicate item notifications even on an externally started turn', async () => {
        const { client, rpc } = await makeSteerClient();
        const events: any[] = [];
        client.setEventHandler((event) => events.push(event));
        const notification = { threadId: 'thread-1', turnId: 'turn-1', item: {
            id: 'steer-item', type: 'userMessage', content: [{ type: 'text', text: 'A correction' }],
        } };
        rpc.mockImplementation(async () => {
            (client as any).handleRawNotification('item/completed', notification);
            return { turnId: 'turn-1' };
        });
        await client.steerTurn('A correction', 'turn-1');
        (client as any).handleRawNotification('item/completed', notification);
        expect(events.filter((event) => event.type === 'user_message')).toHaveLength(0);
        expect(events.filter((event) => event.type === 'task_started')).toHaveLength(0);
    });
});
