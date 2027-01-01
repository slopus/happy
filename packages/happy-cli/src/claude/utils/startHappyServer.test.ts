import { createProtectedToolAccess } from '@/toolPolicy/protectedToolAccess';
import { createPolicyGrantStore } from '@/toolPolicy/grants';
import { localToolAgentContext, requestLocalToolAgent } from '@/daemon/localToolAgentRelay';
/** Happy MCP registration, tool routing and session-specific guidance contracts. */
import { runBashStream } from './bashStream';
import { StreamCapture } from './bashStreamOutput';
import { RuntimeProducerGate } from '@/sessionDrain/runtimeProducerGate';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChangeTitleHandler, startHappyServer } from './startHappyServer';
import { unixMcpFetch } from './unixMcpFetch';
import { sessionBackgroundProcesses } from '@/utils/sessionBackgroundProcesses';
import { MandatorySandboxError } from '@/sandbox/sandboxPolicy';
import type { ApiSessionClient } from '@/api/apiSession';

// These in-process fixtures choose their own protection mode; never inherit the developer session's mode.
beforeEach(() => {
    vi.stubEnv('HAPPY_WRITE_SCOPE_SESSION', undefined);
    vi.stubEnv('HAPPY_SANDBOX_POLICY_MODE', undefined);
    vi.stubEnv('SAYCODE_MCP_BEARER', undefined);
});
afterEach(() => vi.unstubAllEnvs());

vi.mock('@/daemon/localToolAgentRelay', async original => {
    const actual = await original<typeof import('@/daemon/localToolAgentRelay')>();
    return { ...actual, localToolAgentContext: vi.fn(actual.localToolAgentContext), requestLocalToolAgent: vi.fn(actual.requestLocalToolAgent) };
});

vi.mock('./bashStream', async original => {
    const actual = await original<typeof import('./bashStream')>();
    return { ...actual, runBashStream: vi.fn(actual.runBashStream) };
});

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        debugLargeJson: vi.fn()
    }
}));

function makeFakeClient(hasTitle: boolean) {
    return {
        hasTitle: vi.fn(() => hasTitle),
        sendClaudeSessionMessage: vi.fn(),
        updateMetadata: vi.fn()
    } as unknown as ApiSessionClient;
}

type McpServerHandle = { url: string; socketPath?: string; mcpConfig: { env?: Record<string, string> }; bridgeEnv: Record<string, string> };

/** Authenticated fetch to a started server: owner-only socket on POSIX, bearer on Windows. */
function mcpFetch(server: McpServerHandle): typeof fetch {
    if (server.socketPath) return unixMcpFetch(server.socketPath, server.mcpConfig.env!.SAYCODE_MCP_TOKEN);
    const headers = JSON.parse(server.bridgeEnv.HAPPY_HTTP_MCP_HEADERS) as Record<string, string>;
    return (input, init) => fetch(input, { ...init, headers: { ...init?.headers as Record<string, string>, ...headers } });
}

async function callTool(server: McpServerHandle, id: number, name: string, args: Record<string, unknown>) {
    const response = await mcpFetch(server)(server.url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: args },
        }),
    });
    expect(response.status).toBe(200);
    const raw = await response.text();
    return JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
}

function rawSocketCall(socketPath: string, authorization?: string) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request({ socketPath, method: 'POST', path: '/', headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            ...(authorization ? { Authorization: authorization } : {}),
        } }, res => {
            let body = ''; res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolve({ status: res.statusCode!, body }));
        });
        req.on('error', reject);
        req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
    });
}

describe('Happy MCP transport authentication', () => {
    it.skipIf(process.platform === 'win32')('serves an ordinary POSIX session only over an owner-only socket that requires the session token', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            Object.defineProperty(process, 'platform', { ...descriptor, value: 'darwin' });
            server = await startHappyServer(makeFakeClient(false));
            expect(server.socketPath).toBeTruthy();
            expect((await stat(server.socketPath!)).mode & 0o777).toBe(0o600);
            expect((await stat(join(server.socketPath!, '..'))).mode & 0o777).toBe(0o700);
            expect(server.url).toBe('http://localhost/');
            const token = server.mcpConfig.env!.SAYCODE_MCP_TOKEN;
            expect(token).toMatch(/^[0-9a-f]{64}$/);
            expect(server.mcpConfig.type).toBe('stdio');
            expect(server.bridgeEnv).toEqual({ SAYCODE_MCP_SOCKET: server.socketPath, SAYCODE_MCP_TOKEN: token });
            expect((await rawSocketCall(server.socketPath!)).status).toBe(401);
            expect((await rawSocketCall(server.socketPath!, 'Bearer wrong')).status).toBe(401);
            const reply = await rawSocketCall(server.socketPath!, `Bearer ${token}`);
            expect(reply.status).toBe(200);
            expect(reply.body).toContain('bash_stream');
        } finally {
            server?.stop();
            Object.defineProperty(process, 'platform', descriptor);
        }
    });

    async function expectTcpBearerOnly(server: Awaited<ReturnType<typeof startHappyServer>>) {
        expect(server.socketPath).toBeUndefined();
        expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
        const bearer = JSON.parse(server.bridgeEnv.HAPPY_HTTP_MCP_HEADERS).Authorization as string;
        expect(bearer).toMatch(/^Bearer [0-9a-f]{64}$/);
        // Claude's MCP config reaches argv (--mcp-config); it may only reference the secret.
        expect(server.mcpConfig).toEqual({ type: 'http', url: server.url, headers: { Authorization: 'Bearer ${SAYCODE_MCP_BEARER}' } });
        expect(JSON.stringify(server.mcpConfig)).not.toContain(bearer.slice(7));
        expect(`Bearer ${process.env.SAYCODE_MCP_BEARER}`).toBe(bearer);
        const post = (headers: Record<string, string>) => fetch(server.url, { method: 'POST', headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers,
        }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
        expect((await post({})).status).toBe(401);
        expect((await post({ Authorization: 'Bearer wrong' })).status).toBe(401);
        expect((await post({ Authorization: bearer })).status).toBe(200);
    }

    async function withPlatform(platform: NodeJS.Platform, options: Parameters<typeof startHappyServer>[1], check: (server: Awaited<ReturnType<typeof startHappyServer>>) => Promise<void>) {
        const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
        const previousBearer = process.env.SAYCODE_MCP_BEARER;
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            Object.defineProperty(process, 'platform', { ...descriptor, value: platform });
            server = await startHappyServer(makeFakeClient(false), options);
            await check(server);
        } finally {
            server?.stop();
            Object.defineProperty(process, 'platform', descriptor);
            expect(process.env.SAYCODE_MCP_BEARER).toBeUndefined();
            if (previousBearer !== undefined) process.env.SAYCODE_MCP_BEARER = previousBearer;
        }
    }

    it('requires the session bearer on the Windows loopback listener and keeps it out of Claude argv', async () => {
        await withPlatform('win32', {}, expectTcpBearerOnly);
    });

    it('answers the Windows loopback listener with plain JSON, not an SSE stream endpoint security can hold back', async () => {
        await withPlatform('win32', {}, async server => {
            const bearer = JSON.parse(server.bridgeEnv.HAPPY_HTTP_MCP_HEADERS).Authorization as string;
            const response = await fetch(server.url, { method: 'POST', headers: {
                'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: bearer,
            }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toMatch(/^application\/json/);
            expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: { tools: expect.any(Array) } });
        });
    });

    it('keeps an authenticated TCP transport for same-UID Linux scope sessions, which cannot open AF_UNIX', async () => {
        await withPlatform('linux', { sameUidSandbox: true }, expectTcpBearerOnly);
    });

    it.each(['linux', 'darwin'] as const)('keeps an authenticated TCP transport when sandbox-runtime wraps the agent on %s', async platform => {
        // The wrapper's seccomp (Linux) and Seatbelt unix-socket rules (macOS) deny the bridge's socket connect.
        await withPlatform(platform, { wrappedSandbox: true }, expectTcpBearerOnly);
    });

    it.skipIf(process.platform === 'win32')('does not export the bearer for socket sessions', async () => {
        await withPlatform('darwin', {}, async server => {
            expect(server.socketPath).toBeTruthy();
            expect(process.env.SAYCODE_MCP_BEARER).toBeUndefined();
        });
    });

    it.skipIf(process.platform === 'win32')('keeps the underlying cause when the socket directory cannot be created', async () => {
        const previousTmp = process.env.TMPDIR;
        try {
            process.env.TMPDIR = join(tmpdir(), `happy-mcp-missing-${Date.now()}`, 'nested');
            await withPlatform('darwin', {}, async () => { throw new Error('must not start'); })
                .then(() => { throw new Error('started'); }, error => {
                    expect(error).not.toBeInstanceOf(MandatorySandboxError);
                    expect(String(error)).toMatch(/socket directory unavailable/);
                    expect((error as Error & { cause?: NodeJS.ErrnoException }).cause?.code).toBe('ENOENT');
                });
        } finally {
            if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp;
        }
    });

    it.skipIf(process.platform === 'win32')('refuses a socket path the OS cannot bind instead of falling back to TCP', async () => {
        const previousTmp = process.env.TMPDIR;
        const longTmp = await mkdtemp(join(tmpdir(), 'happy-mcp-long-'));
        const deep = join(longTmp, 'x'.repeat(90));
        await mkdir(deep);
        try {
            process.env.TMPDIR = deep;
            await withPlatform('darwin', {}, async () => { throw new Error('must not start'); })
                .then(() => { throw new Error('started'); }, error => {
                    expect(error).not.toBeInstanceOf(MandatorySandboxError);
                    expect(String(error)).toMatch(/socket path too long/);
                });
            expect(await readdir(deep)).toEqual([]);
        } finally {
            if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp;
            await rm(longTmp, { recursive: true, force: true });
        }
    });
});

describe('Happy MCP shutdown admission', () => {
    it('fails closed for same-UID protected Linux sessions without creating an MCP socket', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
        const previousTmp = process.env.TMPDIR;
        const isolatedTmp = await mkdtemp(join(tmpdir(), 'happy-mcp-test-'));
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            process.env.TMPDIR = isolatedTmp;
            Object.defineProperty(process, 'platform', { ...descriptor, value: 'linux' });
            await expect(startHappyServer(makeFakeClient(false), { mandatorySandbox: true, sameUidSandbox: true })
                .then(value => { server = value; return value; }))
                .rejects.toBeInstanceOf(MandatorySandboxError);
            expect(await readdir(isolatedTmp)).toEqual([]);
        } finally {
            server?.stop();
            Object.defineProperty(process, 'platform', descriptor);
            if (previousTmp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previousTmp;
            await rm(isolatedTmp, { recursive: true, force: true });
        }
    });

    it('uses an owner-only authenticated socket for same-UID protected macOS sessions', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
        const marker = process.env.HAPPY_WRITE_SCOPE_SESSION;
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            Object.defineProperty(process, 'platform', { ...descriptor, value: 'darwin' });
            process.env.HAPPY_WRITE_SCOPE_SESSION = '1';
            const options = { mandatorySandbox: true, sameUidSandbox: true };
            server = await startHappyServer(makeFakeClient(false), options);
            expect(server.socketPath).toBeTruthy();
            expect(server.socketPath!.startsWith(join(tmpdir(), 'happy-mcp-'))).toBe(true);
            expect((await stat(server.socketPath!)).mode & 0o777).toBe(0o600);
            expect((await stat(join(server.socketPath!, '..'))).mode & 0o777).toBe(0o700);
            const call = (authorized: boolean) => new Promise<{ status: number; body: string }>((resolve, reject) => {
                const req = request({ socketPath: server!.socketPath, method: 'POST', path: '/', headers: {
                    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                    ...(authorized ? { Authorization: `Bearer ${server!.mcpConfig.env!.SAYCODE_MCP_TOKEN}` } : {}),
                } }, res => {
                    let body = ''; res.on('data', chunk => { body += chunk; });
                    res.on('end', () => resolve({ status: res.statusCode!, body }));
                });
                req.on('error', reject);
                req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
            });
            expect((await call(false)).status).toBe(401);
            const reply = await call(true);
            expect(reply.status).toBe(200);
            const payload = JSON.parse(reply.body.startsWith('event:') ? reply.body.slice(reply.body.indexOf('data: ') + 6) : reply.body);
            const names = payload.result.tools.map((tool: { name: string }) => tool.name);
            expect(names).toContain('session_write_scope');
            expect(names).not.toContain('bash_stream');
            expect(names).not.toContain('script_automations');
            expect(names).not.toContain('scheduled_tasks');
            expect(server.toolNames).not.toContain('scheduled_tasks');
        } finally {
            server?.stop();
            Object.defineProperty(process, 'platform', descriptor);
            if (marker === undefined) delete process.env.HAPPY_WRITE_SCOPE_SESSION;
            else process.env.HAPPY_WRITE_SCOPE_SESSION = marker;
        }
    });

    it('keeps a running bash tool owned across freeze until actual completion', async () => {
        const gate = new RuntimeProducerGate({ hasUndeliveredInput: () => false,
            canFreezeInbound: () => true, freezeInbound: () => true, stopLoop: () => {} });
        let release!: () => void;
        vi.mocked(runBashStream).mockImplementationOnce(() => new Promise(resolve => {
            release = () => resolve({ exitCode: 0, stdout: 'last output', stderr: '', captures: {
                stdout: StreamCapture.fromText('stdout', 'last output'), stderr: StreamCapture.fromText('stderr', ''),
            } });
        }));
        const server = await startHappyServer(makeFakeClient(false), { admitTool: work => gate.admit(work, 'writer') });
        let running: Promise<any> | undefined;
        try {
            running = callTool(server, 2, 'bash_stream', { command: 'fixture-only' });
            await vi.waitFor(() => expect(release).toBeTypeOf('function'));
            gate.freeze(); gate.loopExited();
            expect(gate.hasLiveProducers()).toBe(true);
            const calls = vi.mocked(runBashStream).mock.calls.length;
            const refused = await callTool(server, 3, 'bash_stream', { command: 'must-not-run' });
            expect(refused.result.isError).toBe(true);
            expect(refused.result.content[0].text).toBe('Tool unavailable during session shutdown');
            expect(vi.mocked(runBashStream).mock.calls.length).toBe(calls);
            release();
            expect((await running).result.content[0].text).toContain('last output');
            await gate.quiesce(new AbortController().signal);
            expect(gate.hasLiveProducers()).toBe(false);
        } finally { release?.(); await running; server.stop(); }
    });
    it('refuses every advertised tool before its callback runs', async () => {
        const admitTool = vi.fn(async () => { throw new Error('closed'); });
        const proposal = vi.fn(() => ({ accepted: true }));
        const server = await startHappyServer(makeFakeClient(false), { admitTool, proposeLesson: proposal, checkpointReader: { query: proposal } as never, linkedPullRequestTools: true });
        const args: Record<string, Record<string, unknown>> = {
            session_write_scope: { action: 'list' },
            propose_lesson: { token: '00000000-0000-4000-8000-000000000001', proposal: {} },
            checkpoint_status: {}, checkpoint_list: {}, checkpoint_preview: { checkpointId: 'a'.repeat(40) },
            checkpoint_diff: { checkpointId: 'a'.repeat(40), path: 'file.txt' },
            change_title: { title: 'no-write' }, bash_stream: { command: 'no-execution' },
            next_steps: { summary: 'no-write', actions: [] },
            saycode_pr_link: { action: 'link', url: 'https://github.com/o/r/pull/1' },
            saycode_pr_watch: { action: 'start', url: 'https://github.com/o/r/pull/1' },
            script_automations: { request: { operation: 'list' } },
            scheduled_tasks: { request: { operation: 'list' } },
            phone_browser: { action: 'status' },
            browser_click: { ref: '@e1' }, browser_fill: { ref: '@e1', value: 'x' },
            browser_scroll: { deltaY: 1 }, browser_navigate: { url: 'https://example.com' },
            browser_open_tab: { url: 'https://example.com' }, browser_close_tab: { tabId: 1 },
        };
        try {
            const response = await mcpFetch(server)(server.url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            expect(response.status).toBe(200);
            const raw = await response.text();
            const listed = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
            const names: string[] = listed.result.tools.map((tool: { name: string }) => tool.name);
            expect(names.length).toBeGreaterThan(0);
            for (const [index, name] of names.entries()) {
                const result = await callTool(server, index + 10, name, args[name] ?? {});
                expect(result.result?.content[0].text, name).toBe('Tool unavailable during session shutdown');
                expect(admitTool).toHaveBeenCalledTimes(index + 1);
            }
            expect(proposal).not.toHaveBeenCalled();
        } finally { server.stop(); }
    });
    it('refuses title writes before invoking the tool body', async () => {
        const client = makeFakeClient(false);
        const admitTool = vi.fn(async () => { throw new Error('Runtime input is closed'); });
        const server = await startHappyServer(client, { admitTool });
        try {
            const reply = await callTool(server, 1, 'change_title', { title: 'Refused title' });
            expect(reply.result?.isError).toBe(true);
            expect(client.sendClaudeSessionMessage).not.toHaveBeenCalled();
            expect(admitTool).toHaveBeenCalledOnce();
        } finally { server.stop(); }
    });
});

describe('createChangeTitleHandler', () => {
    it('sets the title when the session has none yet', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        const result = await changeTitle('Fix login bug');

        expect(result).toEqual({ success: true });
        expect(client.sendClaudeSessionMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'summary', summary: 'Fix login bug' })
        );
    });

    it('locks the title once one already exists, ignoring later change_title calls', async () => {
        const client = makeFakeClient(true);
        const changeTitle = createChangeTitleHandler(client);

        const result = await changeTitle('A newer title the model came up with');

        expect(result.success).toBe(false);
        expect(client.sendClaudeSessionMessage).not.toHaveBeenCalled();
    });

    it('stores the branchSlug in session metadata alongside the title', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        const result = await changeTitle('Fix login bug', 'fix-login-bug');

        expect(result).toEqual({ success: true });
        expect(client.updateMetadata).toHaveBeenCalledTimes(1);
        const updater = (client.updateMetadata as any).mock.calls[0][0];
        expect(updater({ summary: { text: 'Fix login bug', updatedAt: 1 } })).toEqual({
            summary: { text: 'Fix login bug', updatedAt: 1, branchSlug: 'fix-login-bug' }
        });
    });

    it('does not touch metadata when no branchSlug is supplied', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        await changeTitle('Fix login bug');

        expect(client.updateMetadata).not.toHaveBeenCalled();
    });

    it('ignores a blank branchSlug rather than storing whitespace', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        await changeTitle('Fix login bug', '   ');

        expect(client.updateMetadata).not.toHaveBeenCalled();
    });

    it('trims the branchSlug before storing it', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        await changeTitle('Fix login bug', '  fix-login-bug\n');
        const updater = (client.updateMetadata as any).mock.calls[0][0];

        expect(updater({ summary: { text: 'Fix login bug', updatedAt: 1 } }).summary.branchSlug)
            .toBe('fix-login-bug');
    });

    // The summary write is a separate, fire-and-forget updateMetadata call that
    // silently gives up on a hard error, so branchSlug can land on metadata that
    // has no summary yet. Writing only { branchSlug } there would leave a summary
    // object missing its required text/updatedAt.
    it('writes a complete summary when metadata has no summary yet', async () => {
        const client = makeFakeClient(false);
        const changeTitle = createChangeTitleHandler(client);

        await changeTitle('Fix login bug', 'fix-login-bug');
        const updater = (client.updateMetadata as any).mock.calls[0][0];
        const summary = updater({}).summary;

        expect(summary.text).toBe('Fix login bug');
        expect(typeof summary.updatedAt).toBe('number');
        expect(summary.branchSlug).toBe('fix-login-bug');
    });
});

describe('startHappyServer tool registration', () => {
    // The MCP server is rebuilt per request, so a malformed tool schema does
    // not fail at startup — it breaks every tool in the session at call time.
    // Listing the tools over the real transport is what catches that.
    it('threads run-once session context into browser task registration', async () => {
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        const options = { exitAfterFirstTurn: true, mandatorySandbox: false };
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            server = await startHappyServer(makeFakeClient(false), options);
            const response = await mcpFetch(server)(server.url, { method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            const raw = await response.text();
            const payload = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw) as {
                result: { tools: Array<{ name: string; description?: string }> };
            };
            const tools = payload.result.tools.filter((tool: { name: string }) => tool.name.startsWith('browser_task_'));
            expect(tools.length).toBeGreaterThan(0);
            for (const tool of tools) expect(tool.description).toContain('ends after the reply');
        } finally {
            server?.stop();
            vi.unstubAllEnvs();
        }
    });

    it('tells the browser tools when a run-once host keeps the chat parked for the console', async () => {
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            server = await startHappyServer(makeFakeClient(false), { exitAfterFirstTurn: true, browserHostContinues: true, mandatorySandbox: false });
            const response = await mcpFetch(server)(server.url, { method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            const raw = await response.text();
            const payload = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw) as {
                result: { tools: Array<{ name: string; description?: string }> };
            };
            const tools = payload.result.tools.filter((tool: { name: string }) => tool.name.startsWith('browser_task_'))
            expect(tools.length).toBeGreaterThan(0);
            for (const tool of tools) expect(tool.description).toContain('the chat is woken');
        } finally {
            server?.stop();
            vi.unstubAllEnvs();
        }
    });

    it('serves every happy tool over tools/list', async () => {
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            const response = await mcpFetch(server)(server.url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json, text/event-stream',
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            expect(response.status).toBe(200);

            const raw = await response.text();
            const payload = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
            const names = payload.result.tools.map((tool: { name: string }) => tool.name);

            expect(names).toEqual(expect.arrayContaining([
                'change_title',
                'script_automations',
                'scheduled_tasks',
                'bash_stream',
                'browser_tabs',
                'browser_snapshot',
                'browser_screenshot',
                'browser_click',
                'browser_fill',
                'browser_scroll',
                'browser_navigate',
                'browser_open_tab',
                'browser_close_tab',
                'browser_capabilities',
            ]));
            expect(names).toEqual(expect.arrayContaining(server.toolNames));
        } finally {
            server.stop();
        }
    });

    it('advertises weekly schedule creation and its unsupported-PC guidance over MCP', async () => {
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            const response = await mcpFetch(server)(server.url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            expect(response.status).toBe(200);
            const raw = await response.text();
            const payload = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
            const scheduled = payload.result.tools.find((tool: { name: string }) => tool.name === 'scheduled_tasks');
            expect(scheduled).toBeDefined();
            expect(JSON.stringify(scheduled.inputSchema)).toContain('"const":"weekly"');
            expect(scheduled.description).toContain('SCHEDULED_TASK_SCHEDULE_UNSUPPORTED');
            expect(scheduled.description).toContain('SCHEDULED_TASK_RUNNER_STATUS_UNAVAILABLE');
            expect(scheduled.description).toContain('runnerApplied means the execution PC received this revision');
        } finally {
            server.stop();
        }
    });

    it('rejects a zero browser scroll before reaching the daemon', async () => {
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            const payload = await callTool(server, 2, 'browser_scroll', { deltaX: 0, deltaY: 0 });
            expect(payload.result.isError).toBe(true);
            expect(payload.result.content[0].text).toMatch(/non-zero/i);
        } finally {
            server.stop();
        }
    });

    it('rejects an unbounded browser scroll in the MCP schema', async () => {
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            const payload = await callTool(server, 3, 'browser_scroll', { deltaY: 10_001 });
            expect(payload.result.isError).toBe(true);
            expect(payload.result.content[0].text).toContain('10000');
        } finally {
            server.stop();
        }
    });

    it('rejects an empty browser scroll ref in the MCP schema', async () => {
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            const payload = await callTool(server, 4, 'browser_scroll', { ref: '', deltaY: 300 });
            expect(payload.result.isError).toBe(true);
            expect(payload.result.content[0].text).toMatch(/>=1 characters|at least 1 character/i);
        } finally {
            server.stop();
        }
    });

    it('forwards branchSlug from a real tools/call through to the handler', async () => {
        const updateMetadata = vi.fn();
        const client = {
            hasTitle: () => false,
            sendClaudeSessionMessage: vi.fn(),
            updateMetadata,
            sessionId: 'test'
        } as unknown as ApiSessionClient;
        const server = await startHappyServer(client);
        try {
            // Assert the slug the caller sent is the one that gets stored — a bare
            // "updateMetadata was called" check still passes if the tool wires the
            // wrong argument (e.g. the title) into the handler's slug parameter.
            const payload = await callTool(server, 1, 'change_title', { title: 'Fix login bug', branchSlug: 'fix-login-bug' });
            expect(payload.result.isError).toBe(false);

            expect(updateMetadata).toHaveBeenCalledTimes(1);
            const updater = updateMetadata.mock.calls[0][0];
            expect(updater({}).summary.branchSlug).toBe('fix-login-bug');
        } finally {
            server.stop();
        }
    });

    it('forces protected bash_stream writes into the active turn workspace', async () => {
        const fixtureRoot = await mkdtemp(join(tmpdir(), 'happy-protected-mcp-'));
        const originalPath = join(fixtureRoot, 'original');
        const workspacePath = join(fixtureRoot, 'workspace');
        await Promise.all([mkdir(originalPath), mkdir(workspacePath)]);
        const client = {
            hasTitle: () => false,
            sendClaudeSessionMessage: vi.fn(),
            sessionId: 'test',
        } as unknown as ApiSessionClient;
        const trackProtectedBashProcess = vi.fn();
        const server = await startHappyServer(client, {
            protectedBashCwd: () => workspacePath,
            trackProtectedBashProcess,
        });
        try {
            const payload = await callTool(server, 5, 'bash_stream', {
                command: 'printf isolated > mutation.txt; pwd',
                cwd: originalPath,
            });

            expect(payload.result.isError).toBe(false);
            const reportedCwd = payload.result.content[0].text.split('\n')[0];
            await expect(realpath(reportedCwd)).resolves.toBe(await realpath(workspacePath));
            await expect(readFile(join(workspacePath, 'mutation.txt'), 'utf8')).resolves.toBe('isolated');
            await expect(readFile(join(originalPath, 'mutation.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
            expect(trackProtectedBashProcess).toHaveBeenCalledOnce();
            expect(trackProtectedBashProcess.mock.calls[0][0].pid).toEqual(expect.any(Number));
        } finally {
            server.stop();
            await rm(fixtureRoot, { recursive: true, force: true });
        }
    });

    // aplus-dev-studio-desktop#2111 — a bash_stream the interrupt left running is recorded for its session.
    it.runIf(process.platform !== 'win32')('records a bash_stream process so the session clean-up can stop it', async () => {
        const sessionId = 'bash-stream-clean-up';
        const client = { hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId } as unknown as ApiSessionClient;
        const server = await startHappyServer(client, { currentTurnId: () => 7 });
        try {
            const running = callTool(server, 6, 'bash_stream', { command: 'sleep 30' });
            await vi.waitFor(() => expect(sessionBackgroundProcesses.list(sessionId)).toHaveLength(1));
            expect(sessionBackgroundProcesses.list(sessionId)[0]?.turnId).toBe(7);
            expect(sessionBackgroundProcesses.list('another-session')).toEqual([]);
            // Not interrupted yet: the clean-up has nothing to do.
            expect(await sessionBackgroundProcesses.clean(sessionId)).toEqual({ stopped: 0, failed: 0, items: [] });

            sessionBackgroundProcesses.markTurnAborted(sessionId, 7);
            const result = await sessionBackgroundProcesses.clean(sessionId);

            expect(result).toMatchObject({ stopped: 1, failed: 0, items: [{ command: 'sleep 30', result: 'stopped' }] });
            const payload = await running;
            expect(payload.result.isError).toBe(true);
            expect(sessionBackgroundProcesses.list(sessionId)).toEqual([]);
        } finally {
            server.stop();
        }
    });
});


describe('foreground lesson proposal tool', () => {
    it('returns instructions on demand only for an active authorized profile turn and still requires its token', async () => {
        const { createLessonProposalTurn } = await import('@/utils/lessonProposalTurn');
        const turn = createLessonProposalTurn();
        const server = await startHappyServer(makeFakeClient(false), { proposeLesson: turn.submit, lessonInstructions: turn.instructions });
        const ask = async (input: Record<string, unknown>) => JSON.parse((await callTool(server, 1, 'propose_lesson', input)).result.content[0].text);
        try {
            expect(await ask({})).toEqual({ accepted: false });
            expect(await turn.prepare('turn', async () => ({ revision: 7, lessonUpdates: true }), true)).toBe('');
            expect(await ask({ proposal: { name: 'missing token' } })).toEqual({ accepted: false });
            const { instructions } = await ask({});
            expect(instructions).toContain('updatesLesson');
            const token = instructions.match(/token="([^"]+)"/)[1];
            expect(await ask({ token, proposal: { name: 'Verified' } })).toEqual({ accepted: true });
            expect(await ask({})).toEqual({ accepted: false });
            expect(turn.take('turn')).toEqual({ settingsRevision: 7, proposal: { name: 'Verified' } });
            await turn.prepare('next', async () => ({ revision: 8 }), true);
            expect(await ask({ token, proposal: {} })).toEqual({ accepted: false });
            turn.cancel();
            expect(await ask({})).toEqual({ accepted: false });
        } finally { server.stop(); }
    });

    it('only exposes the tool when the provider supplies a turn-bound handler', async () => {
        const without = await startHappyServer(makeFakeClient(false));
        try { expect(without.toolNames).not.toContain('propose_lesson'); } finally { without.stop(); }
        const handler = vi.fn(() => ({ accepted: false }));
        const server = await startHappyServer(makeFakeClient(false), { proposeLesson: handler });
        try {
            expect(server.toolNames).toContain('propose_lesson');
            const token = 'b96f00e6-112e-4a8d-8117-23f28d3f9e34';
            const response = await callTool(server, 1, 'propose_lesson', { token, proposal: { name: 'Verified' } });
            expect(handler).toHaveBeenCalledWith({ token, proposal: { name: 'Verified' } });
            expect(JSON.parse(response.result.content[0].text)).toEqual({ accepted: false });
        } finally { server.stop(); }
    });
});

// aplus-dev-studio specs/agent-plan-full-capability P3 — Codex sends no hosted search for plan models.
describe('Saycode plan web search tool', () => {
    it('only exposes web_search to a plan session, and answers with the summary and its sources', async () => {
        const without = await startHappyServer(makeFakeClient(false));
        try { expect(without.toolNames).not.toContain('web_search'); } finally { without.stop(); }
        const webSearch = vi.fn(async () => ({ ok: true as const, answer: 'Node 24.', sources: [{ title: 'Node', url: 'https://nodejs.org' }], complete: true }));
        const server = await startHappyServer(makeFakeClient(false), { webSearch });
        try {
            expect(server.toolNames).toContain('web_search');
            const response = await callTool(server, 1, 'web_search', { query: 'latest node lts' });
            expect(webSearch).toHaveBeenCalledWith('latest node lts');
            expect(response.result.isError).toBeFalsy();
            expect(response.result.content[0].text).toBe('Node 24.\n\nSources:\n- Node — https://nodejs.org');
        } finally { server.stop(); }
    });

    it('reports a plan refusal as a tool error the model can explain', async () => {
        const webSearch = vi.fn(async () => ({ ok: false as const, code: 'agent_plan_5h_limit' }));
        const server = await startHappyServer(makeFakeClient(false), { webSearch });
        try {
            const response = await callTool(server, 1, 'web_search', { query: 'x' });
            expect(response.result.isError).toBe(true);
            expect(response.result.content[0].text).toBe('Web search unavailable: agent_plan_5h_limit.');
        } finally { server.stop(); }
    });
});

describe('browser task runtime PoC flag', () => {
    async function listNames(server: McpServerHandle): Promise<string[]> {
        const response = await mcpFetch(server)(server.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        });
        const raw = await response.text();
        const payload = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
        return payload.result.tools.map((tool: { name: string }) => tool.name);
    }
    const client = () => ({ hasTitle: () => false, sendClaudeSessionMessage: vi.fn(), sessionId: 'test' } as unknown as ApiSessionClient);

    it('keeps legacy browser tools and no browser_task tools without the flag', async () => {
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', '');
        const server = await startHappyServer(client());
        try {
            const names = await listNames(server);
            expect(names).toContain('browser_tabs');
            expect(names.some((n) => n.startsWith('browser_task_'))).toBe(false);
        } finally {
            server.stop();
            vi.unstubAllEnvs();
        }
    });

    it('takes the broker session secret out of the environment so spawned children never inherit it', async () => {
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_BROKER_SOCKET', '/nonexistent/broker.sock');
        vi.stubEnv('HAPPY_BROWSER_TASK_SESSION_SECRET', 'synthetic-session-secret');
        const server = await startHappyServer(client());
        try {
            expect(process.env.HAPPY_BROWSER_TASK_SESSION_SECRET).toBeUndefined();
            expect(server.toolNames).toContain('browser_task_submit_batch');
        } finally {
            server.stop();
            vi.unstubAllEnvs();
        }
    });

    it('tells the agent why the browser grant is unavailable and what the user can do, never echoing free text', async () => {
        const unavailable = async (reason: string) => {
            vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
            vi.stubEnv('HAPPY_BROWSER_TASK_UNAVAILABLE_REASON', reason);
            const server = await startHappyServer(client());
            try {
                expect(process.env.HAPPY_BROWSER_TASK_UNAVAILABLE_REASON).toBeUndefined();
                const result = await callTool(server, 1, 'browser_task_open_page', { taskId: 't1', url: 'https://example.com' });
                expect(result.result.isError).toBe(true);
                return JSON.parse(result.result.content[0].text).error;
            } finally {
                server.stop();
                vi.unstubAllEnvs();
            }
        };
        expect(await unavailable('connect ECONNREFUSED /secret/path')).toMatchObject({ code: 'UNAUTHORIZED', retryable: false, message: 'browser task grant is unavailable' });
        expect(await unavailable('NATIVE_DEVICE_APPROVAL_REQUIRED')).toMatchObject({ code: 'UNAUTHORIZED', retryable: false,
            message: 'browser task grant is unavailable (NATIVE_DEVICE_APPROVAL_REQUIRED): this organization PC needs device approval. Ask the user to have an organization admin start device registration for this PC, then confirm it in Saycode My settings → Develop → Machines → Details of this computer.' });
    });

    // specs/browser-site-hints R4: the per-request MCP server must not reset which skills a task was told about.
    it('points out a site skill once per task across requests', async () => {
        const project = await mkdtemp(join(tmpdir(), 'happy-site-hints-'));
        const runtime = createServer((req, res) => {
            req.resume();
            req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result: { tabId: 'tb1' } })));
        });
        await new Promise<void>((resolve) => runtime.listen(0, '127.0.0.1', resolve));
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            await mkdir(join(project, '.claude', 'skills', 'github'), { recursive: true });
            await writeFile(join(project, '.claude', 'skills', 'github', 'SKILL.md'), '---\nname: github\ndescription: GitHub URLs\nsites: [github.com]\n---\nbody\n');
            await writeFile(join(project, 'grant'), 'synthetic-grant-token');
            vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', `http://127.0.0.1:${(runtime.address() as AddressInfo).port}`);
            vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', join(project, 'grant'));
            server = await startHappyServer({ ...client(), getMetadata: () => ({ flavor: 'claude', path: project }) } as unknown as ApiSessionClient);
            const open = async (id: number, url: string) => JSON.parse((await callTool(server!, id, 'browser_task_open_page', { taskId: 't1', url })).result.content[0].text);
            expect((await open(1, 'https://github.com/buzzni/happy')).siteHint?.skills.map((skill: { name: string }) => skill.name)).toEqual(['github']);
            expect((await open(2, 'https://github.com/other')).siteHint).toBeUndefined();
        } finally {
            server?.stop();
            runtime.close();
            vi.unstubAllEnvs();
            await rm(project, { recursive: true, force: true });
        }
    });

    it('replaces legacy browser tools with browser_task tools when the flag is set', async () => {
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', '/nonexistent/grant');
        const server = await startHappyServer(client());
        try {
            const names = await listNames(server);
            expect(names).toContain('browser_task_submit_batch');
            expect(names.filter((n) => n.startsWith('browser_') && !n.startsWith('browser_task_'))).toEqual([]);
            expect(server.toolNames).toContain('browser_task_submit_batch');
            expect(server.toolNames).not.toContain('browser_tabs');
        } finally {
            server.stop();
            vi.unstubAllEnvs();
        }
    });
});

describe('session-bound checkpoint MCP tools', () => {
    it('advertises only read tools and routes bounded requests through session admission', async () => {
        const reader = {
            status: vi.fn(async () => ({ schemaVersion: 1, supported: true, enabled: true, mode: 'local-history' as const, restoreRequiresUserConfirmation: true as const })),
            guidance: vi.fn(async () => ''),
            query: vi.fn(async () => ({ schemaVersion: 1, checkpoints: [], total: 0, nextOffset: null })),
        };
        const admit = vi.fn(async work => work());
        const server = await startHappyServer(makeFakeClient(false), { checkpointReader: reader as never, admitTool: admit });
        try {
            const response = await mcpFetch(server)(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
            const text = await response.text();
            const tools = JSON.parse(text.startsWith('event:') ? text.slice(text.indexOf('data: ') + 6) : text).result.tools;
            const checkpoints = tools.filter((tool: { name: string }) => tool.name.startsWith('checkpoint_'));
            expect(checkpoints.map((tool: { name: string }) => tool.name).sort()).toEqual(['checkpoint_diff', 'checkpoint_list', 'checkpoint_preview', 'checkpoint_status']);
            expect(server.toolNames.filter(name => name.startsWith('checkpoint_')).sort()).toEqual(checkpoints.map((tool: { name: string }) => tool.name).sort());
            for (const tool of checkpoints) expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
            const result = await callTool(server, 2, 'checkpoint_list', { limit: 2 });
            expect(JSON.parse(result.result.content[0].text)).toMatchObject({ total: 0 });
            expect(reader.query).toHaveBeenCalledWith('list', { limit: 2 }); expect(admit).toHaveBeenCalledOnce();
            reader.query.mockClear();
            const invalid = await callTool(server, 3, 'checkpoint_list', { sessionId: 'other' });
            expect(invalid.result?.isError ?? Boolean(invalid.error)).toBe(true); expect(reader.query).not.toHaveBeenCalled();
        } finally { server.stop(); }
    });
    it('sanitizes read failures and never runs reads after drain admission closes', async () => {
        const query = vi.fn(async () => { throw new Error('/private/store secret failure'); });
        let closed = false;
        const server = await startHappyServer(makeFakeClient(false), { checkpointReader: { query } as never,
            admitTool: async work => { if (closed) throw new Error('closed'); return work(); } });
        try {
            const failed = await callTool(server, 1, 'checkpoint_list', {});
            expect(failed.result.isError).toBe(true); expect(failed.result.content[0].text).toBe('CHECKPOINT_READ_FAILED');
            closed = true;
            const refused = await callTool(server, 2, 'checkpoint_status', {});
            expect(refused.result.content[0].text).toBe('Tool unavailable during session shutdown'); expect(query).toHaveBeenCalledOnce();
        } finally { server.stop(); }
    });
});


describe('session write scope protected tool surface', () => {
    it('offers requests but excludes privileged parent execution tools', async () => {
        const previous = process.env.HAPPY_WRITE_SCOPE_SESSION;
        process.env.HAPPY_WRITE_SCOPE_SESSION = '1';
        const server = await startHappyServer(makeFakeClient(false));
        try {
            const response = await mcpFetch(server)(server.url, { method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
            const raw = await response.text();
            const body = JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw);
            const names = body.result.tools.map((tool: { name: string }) => tool.name);
            expect(names).toContain('session_write_scope');
            expect(names).not.toContain('bash_stream');
            expect(names).not.toContain('script_automations');
            expect(names).not.toContain('scheduled_tasks');
            expect(names).toContain('browser_open_tab');
            const denied = await callTool(server, 90, 'browser_tabs', {});
            expect(denied.result.content[0].text).toContain('TOOL_ACCESS_APPROVER_REQUIRED');
            expect(server.toolNames).not.toContain('scheduled_tasks');
        } finally { server.stop(); if (previous === undefined) delete process.env.HAPPY_WRITE_SCOPE_SESSION; else process.env.HAPPY_WRITE_SCOPE_SESSION = previous; }
    });
});

describe('approved Desktop computer tools in the session MCP', () => {
    it.each([true, false])('registers computer tools without probing Desktop when local caller context exists: %s', async eligible => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(eligible ? context : null);
        vi.mocked(requestLocalToolAgent).mockClear().mockResolvedValue({ version: 1, available: false });
        const server = await startHappyServer(client);
        try {
            const names = (await listTools(server)).map(tool => tool.name);
            expect(names.includes('local_tool_capabilities')).toBe(eligible);
            expect(names.includes('local_tool_control')).toBe(eligible);
            expect(server.toolNames.includes('local_tool_control')).toBe(eligible);
            expect(names.includes('desktop_action')).toBe(eligible);
            expect(server.toolNames.includes('desktop_action')).toBe(eligible);
            expect(requestLocalToolAgent).not.toHaveBeenCalled();
            if (eligible) {
                await callTool(server, 2, 'desktop_action', { kind: 'inspect', sessionId: 'other' });
                await callTool(server, 3, 'desktop_action', { kind: 'settings', tab: 'security' });
                await callTool(server, 4, 'desktop_action', { kind: 'click', x: 1, y: 2 });
                expect(requestLocalToolAgent).not.toHaveBeenCalled();
                await callTool(server, 5, 'desktop_action', { kind: 'inspect' });
                expect(requestLocalToolAgent).toHaveBeenCalledWith(context, { action: 'desktop', parameters: { kind: 'inspect' } }, expect.any(AbortSignal));
                for (const id of ['delete', 'approve', 'password', '#button']) {
                    await callTool(server, 7, 'desktop_action', { kind: 'click', id });
                    await callTool(server, 8, 'desktop_action', { kind: 'fill', id, text: '한글' });
                }
                expect(requestLocalToolAgent).toHaveBeenCalledTimes(1);
                const id = '89c6ec4f-8753-45c1-a358-46528e499489';
                for (const parameters of [{ kind: 'start', text: '변경을 검토해 주세요', model: 'claude-opus-5-6', effort: 'high' }, { kind: 'click', id }, { kind: 'fill', id, text: '한글' },
                    { kind: 'drag', id, delta: -40 }, { kind: 'scroll', id, delta: 300 }]) {
                    await callTool(server, 6, 'desktop_action', parameters);
                    expect(requestLocalToolAgent).toHaveBeenLastCalledWith(context, { action: 'desktop', parameters }, expect.any(AbortSignal));
                }
            }
        } finally {
            server.stop();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('binds linked control to the official Desktop descriptor and rechecks it before dispatch', async () => {
        vi.stubEnv('HAPPY_WRITE_SCOPE_SESSION', '1');
        const extensionId = 'buzzni.computer-control';
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue({ serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' });
        const approve = vi.fn<import('@/toolPolicy/policyGate').PolicyApprover['requestPolicyApproval']>(async () => ({ approved: true, hostToolConsentVersion: 1, policyGrant: 'once' }));
        const access = createProtectedToolAccess({ grants: createPolicyGrantStore(), approver: () => ({ requestPolicyApproval: approve }),
            unattended: () => false, checkPolicy: () => ({ revision: 'ok', mayUseComputer: true }) });
        const original = { tools: [{ extensionId }] };
        const linked = { tools: [{ extensionId, generalControl: true }] };
        let description: Record<string, unknown> = original;
        const execute = vi.fn(() => ({ state: 'succeeded' }));
        vi.mocked(requestLocalToolAgent).mockImplementation(async (_, request) => request.action === 'describe' ? description : execute());
        const server = await startHappyServer(client, { protectedToolAccess: () => access });
        const run = (id: number) => callTool(server, id, 'local_tool_control', { action: 'run', extensionId, operation: 'windows' });
        try {
            await run(1);
            description = { tools: [{ extensionId }, { extensionId: 'other', generalControl: true }] };
            await run(2);
            expect(approve).toHaveBeenCalledTimes(2);
            description = linked;
            await run(3);
            expect(approve).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(3);
            vi.mocked(requestLocalToolAgent).mockResolvedValueOnce(linked).mockResolvedValueOnce(original);
            expect((await run(4)).result).toMatchObject({ isError: true, content: [{ text: 'TOOL_ACCESS_CHANGED' }] });
            expect(execute).toHaveBeenCalledTimes(3);
        } finally {
            server.stop();
            access.dispose();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('uses a new or revoked grant in the same running session and fixes caller attribution', async () => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        let granted = false;
        const extensionId = 'buzzni.test';
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockImplementation(async (_context, request) => {
            if (request.action === 'availability') return { version: 1, available: granted };
            if (request.action === 'describe') return { version: 1, tools: granted ? [{ extensionId }] : [] };
            if (!granted) throw new Error('PERMISSION_REQUIRED');
            return { version: 1, state: 'succeeded' };
        });
        const server = await startHappyServer(client);
        try {
            expect(server.toolNames).toContain('local_tool_control');
            const run = (id: number) => callTool(server, id, 'local_tool_control', { action: 'run', extensionId, operation: 'windows' });
            const describe = async (id: number) => {
                const result = await callTool(server, id, 'local_tool_capabilities', {});
                return JSON.parse(result.result.content[0].text);
            };
            const denial = { isError: true, content: [{ type: 'text', text: 'PERMISSION_REQUIRED' }] };
            expect(await describe(1)).toEqual({ version: 1, tools: [] });
            expect((await run(2)).result).toMatchObject(denial);

            granted = true;
            expect(await describe(3)).toEqual({ version: 1, tools: [{ extensionId }] });
            expect(JSON.parse((await run(4)).result.content[0].text)).toMatchObject({ state: 'succeeded' });
            expect(requestLocalToolAgent).toHaveBeenLastCalledWith(context, { action: 'run', extensionId, operation: 'windows', parameters: {} }, expect.any(AbortSignal));
            const invalid = await callTool(server, 5, 'local_tool_control', { action: 'run', extensionId, operation: 'windows', sessionId: 'S-other' });
            expect(invalid.result?.isError ?? Boolean(invalid.error)).toBe(true);

            granted = false;
            expect(await describe(6)).toEqual({ version: 1, tools: [] });
            expect((await run(7)).result).toMatchObject(denial);
        } finally {
            server.stop();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it.each(['pipe', 'env'] as const)('offers browser_login only on macOS with a piped grant (%s) and sends it through the relay', async grantTransport => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller', grantTransport };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockImplementation(async (_context, request) =>
            request.action === 'browser-login' ? { version: 1, op: 'list', entries: [] } : { version: 1, tools: [] });
        const server = await onDarwin(() => startHappyServer(client));
        try {
            const offered = grantTransport === 'pipe';
            const names = (await listTools(server)).map(tool => tool.name);
            expect(names.includes('browser_login')).toBe(offered);
            expect(server.toolNames.includes('browser_login')).toBe(offered);
            if (!offered) return;
            const result = await callTool(server, 1, 'browser_login', { op: 'list' });
            expect(JSON.parse(result.result.content[0].text)).toEqual({ version: 1, op: 'list', entries: [] });
            expect(requestLocalToolAgent).toHaveBeenLastCalledWith(context, { action: 'browser-login', parameters: { op: 'list' } }, expect.any(AbortSignal));
            const forged = await callTool(server, 2, 'browser_login', { op: 'list', password: 'x' });
            expect(forged.result?.isError ?? Boolean(forged.error)).toBe(true);
        } finally {
            server.stop();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    // Installer-managed browser hosts are not the signed-in person's own PC (managedBrowserHost in startHappyServer).
    it.each([['HAPPY_BROWSER_TASK_TENANCY', 'shared'], ['HAPPY_BROWSER_TASK_HOST_MODE', 'browser-only']])('keeps browser_login out of managed browser hosts (%s=%s)', async (name, value) => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller', grantTransport: 'pipe' as const };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [] });
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', '/nonexistent/grant');
        vi.stubEnv(name, value);
        const server = await onDarwin(() => startHappyServer(client));
        try {
            expect((await listTools(server)).map(tool => tool.name)).not.toContain('browser_login');
            expect(server.toolNames).not.toContain('browser_login');
        } finally {
            server.stop();
            vi.unstubAllEnvs();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('refuses browser_login through the session admission gate before calling Desktop', async () => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller', grantTransport: 'pipe' as const };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [] });
        const admitTool = vi.fn(async () => { throw new Error('closed'); });
        const server = await onDarwin(() => startHappyServer(client, { admitTool }));
        try {
            const result = await callTool(server, 1, 'browser_login', { op: 'list' });
            expect(result.result?.content[0].text).toBe('Tool unavailable during session shutdown');
            expect(vi.mocked(requestLocalToolAgent).mock.calls.some(([, request]) => request.action === 'browser-login')).toBe(false);
        } finally {
            server.stop();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('keeps browser_login out of organization-mandated sandbox sessions', async () => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller', grantTransport: 'pipe' as const };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [] });
        vi.stubEnv('HAPPY_SANDBOX_POLICY_MODE', 'mandatory');
        const server = await onDarwin(() => startHappyServer(client));
        try {
            expect((await listTools(server)).map(tool => tool.name)).not.toContain('browser_login');
            expect(server.toolNames).not.toContain('browser_login');
        } finally {
            server.stop();
            vi.unstubAllEnvs();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    async function onDarwin<T>(work: () => Promise<T>): Promise<T> {
        const original = Object.getOwnPropertyDescriptor(process, 'platform')!
        Object.defineProperty(process, 'platform', { ...original, value: 'darwin' })
        try { return await work() } finally { Object.defineProperty(process, 'platform', original) }
    }

    async function listTools(server: McpServerHandle): Promise<Array<{ name: string; description?: string }>> {
        const response = await mcpFetch(server)(server.url, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        });
        const raw = await response.text();
        return JSON.parse(raw.startsWith('event:') ? raw.slice(raw.indexOf('data: ') + 6) : raw).result.tools;
    }

    // A Desktop session with the bundled AI browser has a browser task runtime too; both stay available.
    it('offers approved computer control beside the browser task tools and points web pages to browser_task', async () => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [{ extensionId: 'buzzni.test' }] });
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', '/nonexistent/grant');
        const server = await startHappyServer(client);
        try {
            const tools = await listTools(server);
            const names = tools.map(tool => tool.name);
            expect(names).toEqual(expect.arrayContaining(['browser_task_submit_batch', 'local_tool_capabilities', 'local_tool_control']));
            expect(server.toolNames).toEqual(expect.arrayContaining(['browser_task_submit_batch', 'local_tool_capabilities', 'local_tool_control']));
            expect(tools.find(tool => tool.name === 'local_tool_capabilities')?.description).toMatch(/browser_task_\*.*web pages/);
        } finally {
            server.stop();
            vi.unstubAllEnvs();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    // An installer-managed browser host (shared tenancy or browser-only) is not the person's own PC.
    it.each([['HAPPY_BROWSER_TASK_TENANCY', 'shared'], ['HAPPY_BROWSER_TASK_HOST_MODE', 'browser-only']])('keeps computer control out of an installer-managed browser host (%s=%s)', async (name, value) => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [{ extensionId: 'buzzni.test' }] });
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', '/nonexistent/grant');
        vi.stubEnv(name, value);
        const server = await startHappyServer(client);
        try {
            const names = (await listTools(server)).map(tool => tool.name);
            expect(names).toContain('browser_task_submit_batch');
            expect(names.filter(tool => tool.startsWith('local_tool_'))).toEqual([]);
            expect(requestLocalToolAgent).not.toHaveBeenCalled();
        } finally {
            server.stop();
            vi.unstubAllEnvs();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('does not add the browser guidance to computer control when there is no browser task runtime', async () => {
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [{ extensionId: 'buzzni.test' }] });
        const server = await startHappyServer(client);
        try {
            const description = (await listTools(server)).find(tool => tool.name === 'local_tool_capabilities')?.description;
            expect(description).toBeTruthy();
            expect(description).not.toMatch(/browser_task/);
        } finally {
            server.stop();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });

    it('offers computer control in a mandatory session but refuses execution without an approver', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
        const context = { serverUrl: 'https://saycode.test', machineId: 'M1', sessionId: 'S1', projectId: 'P1', callerGrant: 'signed-caller' };
        const client = { ...makeFakeClient(false), sessionId: 'S1', getMetadata: () => ({ machineId: 'M1' }) } as unknown as ApiSessionClient;
        vi.mocked(localToolAgentContext).mockResolvedValue(context);
        vi.mocked(requestLocalToolAgent).mockResolvedValue({ version: 1, tools: [{ extensionId: 'buzzni.test' }] });
        vi.stubEnv('HAPPY_BROWSER_TASK_RUNTIME_URL', 'http://127.0.0.1:1');
        vi.stubEnv('HAPPY_BROWSER_TASK_GRANT_FILE', '/nonexistent/grant');
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            Object.defineProperty(process, 'platform', { ...descriptor, value: 'darwin' });
            server = await startHappyServer(client, { mandatorySandbox: true, sameUidSandbox: true });
            const names = (await listTools(server)).map(tool => tool.name);
            expect(names).toContain('browser_task_submit_batch');
            expect(names.filter(name => name.startsWith('local_tool_'))).toEqual(['local_tool_capabilities', 'local_tool_control']);
            expect(server.toolNames).toContain('local_tool_control');
            const denied = await callTool(server, 90, 'local_tool_control', { action: 'run', extensionId: 'buzzni.test', operation: 'windows' });
            expect(denied.result.content[0].text).toBe('TOOL_ACCESS_APPROVER_REQUIRED');
            expect(requestLocalToolAgent).not.toHaveBeenCalled();
        } finally {
            server?.stop();
            Object.defineProperty(process, 'platform', descriptor);
            vi.unstubAllEnvs();
            const actual = await vi.importActual<typeof import('@/daemon/localToolAgentRelay')>('@/daemon/localToolAgentRelay');
            vi.mocked(localToolAgentContext).mockReset().mockImplementation(actual.localToolAgentContext);
            vi.mocked(requestLocalToolAgent).mockReset().mockImplementation(actual.requestLocalToolAgent);
        }
    });
});

// Uses the real authenticated MCP endpoint; no user browser, credentials or external network.
it('keeps a host command behind human approval at the MCP endpoint', async () => {
    let approved = false;
    const approve = vi.fn<import('@/toolPolicy/policyGate').PolicyApprover['requestPolicyApproval']>(async () => ({ approved, hostToolConsentVersion: 1 as const, policyGrant: 'once' }));
    const access = createProtectedToolAccess({ grants: createPolicyGrantStore(), approver: () => ({ requestPolicyApproval: approve }), unattended: () => false });
    const client = { ...makeFakeClient(false), sessionId: 'host-fixture', getMetadata: () => ({ path: process.cwd() }) } as unknown as ApiSessionClient;
    const server = await startHappyServer(client, { protectedToolAccess: () => access, hostToolsAllowed: true, hostMcpServers: async () => ({}) });
    try {
        expect(server.toolNames).toContain('host_tool');
        const denied = await callTool(server, 101, 'host_tool', { action: 'command', command: process.execPath, args: ['-e', 'process.stdout.write("denied-marker")'] });
        expect(denied.result.isError).toBe(true);
        expect(denied.result.content[0].text).toContain('TOOL_ACCESS_DENIED');
        approved = true;
        const allowed = await callTool(server, 102, 'host_tool', { action: 'command', command: process.execPath, args: ['-e', 'process.stdout.write("approved-marker")'] });
        expect(allowed.result.isError).not.toBe(true);
        expect(JSON.parse(allowed.result.content[0].text)).toMatchObject({ exitCode: 0, stdout: 'approved-marker' });
        expect(approve).toHaveBeenCalledTimes(2);
        expect(approve.mock.calls[0]?.[0]).toMatchObject({ policy: { humanOnly: true }, args: { boundary: 'host' } });
    } finally { access.dispose(); server.stop(); }
});

describe('turn-scoped project lesson detail', () => {
    it.each(['scoped', 'mandatory', 'option'])('omits detail in protected sessions (%s)', async mode => {
        // Test the tool gate independently of the privileged Linux ABP socket directory.
        if (mode === 'option' && process.platform !== 'win32') vi.stubGlobal('process', { ...process, platform: 'darwin' });
        if (mode === 'scoped') vi.stubEnv('HAPPY_WRITE_SCOPE_SESSION', '1');
        if (mode === 'mandatory') vi.stubEnv('HAPPY_SANDBOX_POLICY_MODE', 'mandatory');
        const readProjectLesson = vi.fn(async () => null);
        let server: Awaited<ReturnType<typeof startHappyServer>> | undefined;
        try {
            server = await startHappyServer(makeFakeClient(false), { readProjectLesson, mandatorySandbox: mode === 'option' });
            expect(server.toolNames).not.toContain('read_project_lesson');
            const reply = await callTool(server, 1, 'read_project_lesson', { lessonId: 'b96f00e6-112e-4a8d-8117-23f28d3f9e34' });
            expect(reply.error || reply.result?.isError).toBeTruthy();
            expect(readProjectLesson).not.toHaveBeenCalled();
        } finally {
            server?.stop();
            vi.unstubAllGlobals();
        }
    });

    it('exposes a single-id lookup only when the runner supplies it', async () => {
        const without = await startHappyServer(makeFakeClient(false));
        try { expect(without.toolNames).not.toContain('read_project_lesson'); } finally { without.stop(); }
        const lessonId = 'b96f00e6-112e-4a8d-8117-23f28d3f9e34';
        const readProjectLesson = vi.fn(async (): Promise<unknown> => ({ lessonId, steps: ['Verify'] }));
        const server = await startHappyServer(makeFakeClient(false), { readProjectLesson });
        try {
            expect(server.toolNames).toContain('read_project_lesson');
            const response = await callTool(server, 1, 'read_project_lesson', { lessonId });
            expect(readProjectLesson).toHaveBeenCalledWith(lessonId);
            expect(JSON.parse(response.result.content[0].text)).toEqual({ lessonId, steps: ['Verify'] });
            readProjectLesson.mockResolvedValueOnce(null);
            const denied = await callTool(server, 2, 'read_project_lesson', { lessonId });
            expect(JSON.parse(denied.result.content[0].text)).toEqual({ outcome: 'unavailable' });
        } finally { server.stop(); }
    });
});
