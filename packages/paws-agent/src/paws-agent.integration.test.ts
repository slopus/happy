import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { io } from 'socket.io-client';
import { decodeBase64, decrypt, encodeBase64, encrypt, getRandomBytes, libsodiumEncryptForPublicKey } from './crypto/encryption';
import { resolveRecordEncryption, type RecordEncryption } from './crypto/records';
import type { PawsCredentials } from './client/types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(__dirname, '..');
const repoRoot = resolve(packageDir, '..', '..');
const environmentsDir = join(repoRoot, 'environments', 'data', 'envs');
const currentEnvironmentPath = join(repoRoot, 'environments', 'data', 'current.json');
const binPath = process.env.PAWS_AGENT_BIN_PATH
    ? resolve(process.env.PAWS_AGENT_BIN_PATH)
    : resolve(packageDir, 'bin', 'paws-agent.mjs');
const keepIntegrationEnv = ['1', 'true', 'yes'].includes((process.env.HAPPY_AGENT_KEEP_ENV ?? '').toLowerCase());

type PawsAgentClientConstructor = typeof import('./client/PawsAgentClient').PawsAgentClient;
type FileCredentialProviderConstructor = typeof import('./adapters/nodeCredentials').FileCredentialProvider;
type BrowserCredentialProviderConstructor = typeof import('./adapters/browserCredentials').BrowserCredentialProvider;
type StartBrowserAccountLink = typeof import('./auth/browserAccountLink').startBrowserAccountLink;

async function loadSdkRuntime(): Promise<{
    PawsAgentClient: PawsAgentClientConstructor;
    FileCredentialProvider: FileCredentialProviderConstructor;
    BrowserCredentialProvider: BrowserCredentialProviderConstructor;
    startBrowserAccountLink: StartBrowserAccountLink;
}> {
    const consumerDir = process.env.PAWS_AGENT_CONSUMER_DIR;
    if (!consumerDir) {
        const [root, node, browser] = await Promise.all([
            import('./client/PawsAgentClient'),
            import('./adapters/nodeCredentials'),
            import('./browser'),
        ]);
        return {
            PawsAgentClient: root.PawsAgentClient,
            FileCredentialProvider: node.FileCredentialProvider,
            BrowserCredentialProvider: browser.BrowserCredentialProvider,
            startBrowserAccountLink: browser.startBrowserAccountLink,
        };
    }
    const resolveFromConsumer = createRequire(resolve(consumerDir, 'package.json')).resolve;
    const [root, node, browser] = await Promise.all([
        import(pathToFileURL(resolveFromConsumer('@wangjs-jacky/paws-agent')).href),
        import(pathToFileURL(resolveFromConsumer('@wangjs-jacky/paws-agent/node')).href),
        import(pathToFileURL(resolveFromConsumer('@wangjs-jacky/paws-agent/browser')).href),
    ]);
    if (
        typeof root.PawsAgentClient !== 'function'
        || typeof node.FileCredentialProvider !== 'function'
        || typeof browser.BrowserCredentialProvider !== 'function'
        || typeof browser.startBrowserAccountLink !== 'function'
    ) {
        throw new Error('Installed Paws Agent package does not expose the required integration runtime');
    }
    return {
        PawsAgentClient: root.PawsAgentClient as PawsAgentClientConstructor,
        FileCredentialProvider: node.FileCredentialProvider as FileCredentialProviderConstructor,
        BrowserCredentialProvider: browser.BrowserCredentialProvider as BrowserCredentialProviderConstructor,
        startBrowserAccountLink: browser.startBrowserAccountLink as StartBrowserAccountLink,
    };
}

const {
    PawsAgentClient,
    FileCredentialProvider,
    BrowserCredentialProvider,
    startBrowserAccountLink,
} = await loadSdkRuntime();

type EnvironmentConfig = {
    name: string;
    serverPort: number;
    expoPort: number;
};

type DaemonState = {
    httpPort?: number;
    pid?: number;
};

type RawSessionRecord = {
    id: string;
    agentStateVersion: number;
    dataEncryptionKey: string | null;
};

let previousCurrentEnv: string | null = null;
let integrationEnvName: string | null = null;
let integrationEnvDir: string | null = null;
let integrationConfig: EnvironmentConfig | null = null;
let agentHomeDir: string | null = null;
let activeMachineId: string | null = null;
let testProjectDir: string | null = null;
let testWorktreeDir: string | null = null;
let previousAnthropicBaseUrl: string | undefined;
let previousAnthropicApiKey: string | undefined;
let previousClaudeConfigDir: string | undefined;
let fixtureClaudeConfigDir: string | undefined;
let fixtureServer: Server | null = null;
const spawnedSessionIds = new Set<string>();

async function runPnpmAsync(args: string[], cwd = repoRoot): Promise<string> {
    return await new Promise<string>((resolvePromise, rejectPromise) => {
        const child = spawn('pnpm', args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', chunk => { stdout += chunk.toString(); });
        child.stderr.on('data', chunk => { stderr += chunk.toString(); });
        child.on('error', rejectPromise);
        child.on('close', code => {
            if (code === 0) {
                resolvePromise(stdout);
                return;
            }
            rejectPromise(new Error(`pnpm ${args.join(' ')} failed with code ${code}\n${stdout}\n${stderr}`));
        });
    });
}

function runCommand(command: string, args: string[], cwd = repoRoot, env: NodeJS.ProcessEnv = process.env): string {
    const result = spawnSync(command, args, {
        cwd,
        env,
        encoding: 'utf-8',
        maxBuffer: 20_000_000,
    });

    if (result.status !== 0) {
        const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
        throw new Error(`${command} ${args.join(' ')} failed with code ${result.status}\n${output}`);
    }

    return result.stdout;
}

function readCurrentEnvName(): string | null {
    if (!existsSync(currentEnvironmentPath)) {
        return null;
    }

    const parsed = JSON.parse(readFileSync(currentEnvironmentPath, 'utf-8')) as { current?: string };
    return parsed.current ?? null;
}

function environmentExists(name: string): boolean {
    return existsSync(join(environmentsDir, name, 'environment.json'));
}

function readEnvironmentConfig(envName: string): EnvironmentConfig {
    return JSON.parse(
        readFileSync(join(environmentsDir, envName, 'environment.json'), 'utf-8'),
    ) as EnvironmentConfig;
}

function readSeededCliCredentials(envDir: string): { token: string; secret: Uint8Array } {
    const credentialPath = join(envDir, 'cli', 'home', 'access.key');
    const parsed = JSON.parse(readFileSync(credentialPath, 'utf-8')) as { token: string; secret: string };
    return {
        token: parsed.token,
        secret: decodeBase64(parsed.secret),
    };
}

function readDaemonState(envDir: string): DaemonState | null {
    const daemonStatePath = join(envDir, 'cli', 'home', 'daemon.state.json');
    if (!existsSync(daemonStatePath)) {
        return null;
    }
    return JSON.parse(readFileSync(daemonStatePath, 'utf-8')) as DaemonState;
}

function isProcessAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

function agentEnvVars(serverPort: number, homeDir: string): NodeJS.ProcessEnv {
    return {
        ...process.env,
        HAPPY_SERVER_URL: `http://localhost:${serverPort}`,
        HAPPY_HOME_DIR: homeDir,
    };
}

function runAgentCli(args: string[], env: NodeJS.ProcessEnv): string {
    return execFileSync(process.execPath, [
        '--no-warnings',
        '--no-deprecation',
        binPath,
        ...args,
    ], {
        env,
        encoding: 'utf-8',
        maxBuffer: 10_000_000,
    });
}

function writeFile(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf-8');
}

function createGitProject(envDir: string): { projectDir: string; worktreeDir: string } {
    const projectDir = join(envDir, 'paws-agent-test-project');
    const worktreeDir = join(projectDir, '.dev', 'worktree', 'feature-branch');

    mkdirSync(projectDir, { recursive: true });
    runCommand('git', ['init', '--initial-branch=main'], projectDir);
    runCommand('git', ['config', 'user.name', 'Paws Agent Test'], projectDir);
    runCommand('git', ['config', 'user.email', 'paws-agent-tests@example.com'], projectDir);

    writeFile(join(projectDir, 'README.md'), '# Paws Agent Test Project\n');
    writeFile(join(projectDir, 'src', 'index.ts'), 'export const answer = 42;\n');
    runCommand('git', ['add', '.'], projectDir);
    runCommand('git', ['commit', '-m', 'Initial commit'], projectDir);
    runCommand('git', ['worktree', 'add', '-b', 'feature-branch', worktreeDir], projectDir);

    return { projectDir, worktreeDir };
}

function parseJson<T>(value: string): T {
    return JSON.parse(value) as T;
}

function isUserTextMessage(message: unknown, expectedText: string): boolean {
    if (message == null || typeof message !== 'object' || Array.isArray(message)) {
        return false;
    }

    const payload = message as {
        role?: unknown;
        content?: {
            type?: unknown;
            text?: unknown;
        };
    };

    return payload.role === 'user'
        && payload.content?.type === 'text'
        && payload.content?.text === expectedText;
}

function containsText(value: unknown, expectedText: string): boolean {
    if (typeof value === 'string') return value.includes(expectedText);
    if (Array.isArray(value)) return value.some(item => containsText(item, expectedText));
    if (value == null || typeof value !== 'object') return false;
    return Object.values(value).some(item => containsText(item, expectedText));
}

async function startAnthropicFixture(): Promise<string> {
    fixtureServer = createServer((request, response) => {
        if (request.url?.endsWith('/count_tokens')) {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ input_tokens: 1 }));
            return;
        }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const event = (type: string, data: Record<string, unknown>) => {
            response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        };
        event('message_start', { message: { id: 'msg_fixture', type: 'message', role: 'assistant', content: [], model: 'claude-sonnet-4-6', stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
        setTimeout(() => {
            event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
            event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'fixture ' } });
            setTimeout(() => {
                event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'response' } });
                event('content_block_stop', { index: 0 });
                event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } });
                event('message_stop', {});
                response.end();
            }, 100);
        }, 750);
    });
    await new Promise<void>((resolvePromise, rejectPromise) => {
        fixtureServer!.once('error', rejectPromise);
        fixtureServer!.listen(0, '127.0.0.1', () => resolvePromise());
    });
    const address = fixtureServer.address();
    if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a TCP port');
    return `http://127.0.0.1:${address.port}`;
}

async function waitForSessionInList(sessionId: string, env: NodeJS.ProcessEnv): Promise<void> {
    await waitFor(async () => {
        const sessions = parseJson<Array<{ id: string }>>(runAgentCli(['list', '--json'], env));
        return sessions.some(session => session.id === sessionId);
    }, 20_000, `session ${sessionId} to appear in paws-agent list`);
}

async function waitForHistoryMessage(sessionId: string, expectedText: string, env: NodeJS.ProcessEnv): Promise<void> {
    await waitFor(async () => {
        const history = parseJson<Array<{ content?: unknown }>>(runAgentCli(['history', sessionId, '--json'], env));
        return history.some(message => isUserTextMessage(message.content, expectedText));
    }, 20_000, `message "${expectedText}" in session ${sessionId} history`);
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        if (await check()) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`Timed out waiting for ${label}`);
}

async function approveAgentLogin(
    serverUrl: string,
    token: string,
    secret: Uint8Array,
    publicKeyBase64: string,
): Promise<void> {
    const publicKey = decodeBase64(publicKeyBase64);
    const encryptedSecret = libsodiumEncryptForPublicKey(secret, publicKey);

    const response = await fetch(`${serverUrl}/v1/auth/account/response`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': 'cli-control-plane/0.1.0',
        },
        body: JSON.stringify({
            publicKey: publicKeyBase64,
            response: encodeBase64(encryptedSecret),
        }),
    });

    if (!response.ok) {
        throw new Error(`Account auth approval failed: ${response.status} ${await response.text()}`);
    }
}

async function runAgentAuthLogin(env: NodeJS.ProcessEnv, approval: { serverUrl: string; token: string; secret: Uint8Array }): Promise<string> {
    return await new Promise<string>((resolvePromise, rejectPromise) => {
        const child = spawn(process.execPath, [
            '--no-warnings',
            '--no-deprecation',
            binPath,
            'auth',
            'login',
        ], {
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        let settled = false;
        let approvalStarted = false;

        const timeout = setTimeout(() => {
            if (settled) {
                return;
            }
            settled = true;
            child.kill('SIGKILL');
            rejectPromise(new Error(`Timed out waiting for paws-agent auth login.\n${stdout}\n${stderr}`));
        }, 60_000);

        const finish = (error?: Error, output?: string) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timeout);
            if (error) {
                rejectPromise(error);
            } else {
                resolvePromise(output ?? stdout);
            }
        };

        const maybeApprove = () => {
            if (approvalStarted) {
                return;
            }
            const match = stdout.match(/- Public Key: `([^`]+)`/);
            if (!match) {
                return;
            }
            approvalStarted = true;

            void approveAgentLogin(approval.serverUrl, approval.token, approval.secret, match[1]).catch(error => {
                try {
                    child.kill('SIGTERM');
                } catch {
                    // ignore
                }
                finish(error instanceof Error ? error : new Error(String(error)));
            });
        };

        child.stdout.on('data', (chunk: Buffer | string) => {
            stdout += chunk.toString();
            maybeApprove();
        });

        child.stderr.on('data', (chunk: Buffer | string) => {
            stderr += chunk.toString();
        });

        child.on('error', error => {
            finish(error);
        });

        child.on('close', code => {
            if (code !== 0) {
                finish(new Error(`paws-agent auth login exited with code ${code}\n${stdout}\n${stderr}`));
                return;
            }
            finish(undefined, stdout);
        });
    });
}

async function listDaemonSessions(httpPort: number): Promise<Array<{ happySessionId: string; pid: number; startedBy: string }>> {
    const response = await fetch(`http://127.0.0.1:${httpPort}/list`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: '{}',
    });
    if (!response.ok) {
        throw new Error(`Daemon session list failed: ${response.status}`);
    }
    const parsed = await response.json() as { children: Array<{ happySessionId: string; pid: number; startedBy: string }> };
    return parsed.children;
}

async function stopDaemonSession(httpPort: number, sessionId: string): Promise<boolean> {
    const response = await fetch(`http://127.0.0.1:${httpPort}/stop-session`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionId }),
    });
    if (!response.ok) {
        return false;
    }
    const parsed = await response.json() as { success?: boolean };
    return parsed.success === true;
}

async function fetchRawSession(serverUrl: string, token: string, sessionId: string): Promise<RawSessionRecord> {
    const response = await fetch(`${serverUrl}/v1/sessions`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Happy-Client': 'paws-agent-integration/0.1.0' },
    });
    if (!response.ok) throw new Error(`Session snapshot failed: ${response.status}`);
    const body = await response.json() as { sessions?: RawSessionRecord[] };
    const session = body.sessions?.find(candidate => candidate.id === sessionId);
    if (!session) throw new Error(`Raw session ${sessionId} not found`);
    return session;
}

async function writeAgentState(
    serverUrl: string,
    credentials: PawsCredentials,
    sessionId: string,
    encryption: RecordEncryption,
    state: unknown,
): Promise<void> {
    const socket = io(serverUrl, {
        auth: { token: credentials.token, clientType: 'user-scoped', happyClient: 'paws-agent-integration/0.1.0' },
        path: '/v1/updates',
        transports: ['websocket'],
    });
    try {
        await new Promise<void>((resolvePromise, rejectPromise) => {
            socket.once('connect', () => resolvePromise());
            socket.once('connect_error', rejectPromise);
        });
        const raw = await fetchRawSession(serverUrl, credentials.token, sessionId);
        const agentState = encodeBase64(encrypt(encryption.key, encryption.variant, state));
        // This session belongs exclusively to the RPC fixture. Any concurrent
        // writer is a fixture bug, not a reason to retry away a CAS conflict.
        const result = await socket.timeout(5_000).emitWithAck('update-state', {
            sid: sessionId, expectedVersion: raw.agentStateVersion, agentState,
        }) as { result?: string; version?: number };
        if (result.result !== 'success') throw new Error(`Fixture state update failed: ${result.result ?? 'missing-result'} (expected ${raw.agentStateVersion}, current ${result.version ?? 'unknown'})`);
    } finally {
        socket.close();
    }
}

describe('paws-agent integration', { timeout: 180_000 }, () => {
    beforeAll(async () => {
        previousCurrentEnv = readCurrentEnvName();
        previousClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
        previousAnthropicBaseUrl = process.env.ANTHROPIC_BASE_URL;
        previousAnthropicApiKey = process.env.ANTHROPIC_API_KEY;
        process.env.ANTHROPIC_BASE_URL = await startAnthropicFixture();
        process.env.ANTHROPIC_API_KEY = 'paws-agent-fixture-key';
        fixtureClaudeConfigDir = mkdtempSync(join(tmpdir(), 'paws-sdk-claude-'));
        writeFileSync(join(fixtureClaudeConfigDir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY: 'paws-agent-fixture-key' } }));
        process.env.CLAUDE_CONFIG_DIR = fixtureClaudeConfigDir;

        try {
            await runPnpmAsync(['env:up', '--template', 'authenticated-empty', '--no-web']);
        } finally {
            const current = readCurrentEnvName();
            if (current && current !== previousCurrentEnv) {
                integrationEnvName = current;
                integrationEnvDir = join(environmentsDir, current);

            }
        }

        if (!integrationEnvName || !integrationEnvDir) {
            throw new Error('Failed to determine integration environment name');
        }

        const envName = integrationEnvName;
        const envDir = integrationEnvDir;
        integrationConfig = readEnvironmentConfig(envName);
        agentHomeDir = join(envDir, 'cli', 'home');

        const testProject = createGitProject(envDir);
        testProjectDir = testProject.projectDir;
        testWorktreeDir = testProject.worktreeDir;

        if (keepIntegrationEnv) {
            console.log(`[paws-agent integration] keeping environment: ${integrationEnvName}`);
            console.log(`[paws-agent integration] environment dir: ${integrationEnvDir}`);
        }
    });

    afterAll(async () => {
        if (previousClaudeConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
        else process.env.CLAUDE_CONFIG_DIR = previousClaudeConfigDir;
        if (previousAnthropicBaseUrl === undefined) {
            delete process.env.ANTHROPIC_BASE_URL;
        } else {
            process.env.ANTHROPIC_BASE_URL = previousAnthropicBaseUrl;
        }
        if (previousAnthropicApiKey === undefined) {
            delete process.env.ANTHROPIC_API_KEY;
        } else {
            process.env.ANTHROPIC_API_KEY = previousAnthropicApiKey;
        }
        if (fixtureClaudeConfigDir) rmSync(fixtureClaudeConfigDir, { recursive: true, force: true });
        if (fixtureServer) {
            fixtureServer.closeAllConnections();
            await new Promise<void>(resolvePromise => fixtureServer!.close(() => resolvePromise()));
            fixtureServer = null;
        }
        if (keepIntegrationEnv) {
            return;
        }

        try {
            if (integrationEnvDir) {
                const daemonState = readDaemonState(integrationEnvDir);
                if (daemonState?.httpPort) {
                    for (const sessionId of spawnedSessionIds) {
                        await stopDaemonSession(daemonState.httpPort, sessionId).catch(() => false);
                    }
                }
            }
        } finally {
            if (integrationEnvName) {
                try {
                    await runPnpmAsync(['env:down']);
                } catch {
                    // ignore cleanup failures here and continue best effort
                }

                try {
                    await runPnpmAsync(['env:remove', integrationEnvName]);
                } catch {
                    // ignore cleanup failures here and continue best effort
                }
            }

            if (
                previousCurrentEnv
                && previousCurrentEnv !== integrationEnvName
                && environmentExists(previousCurrentEnv)
            ) {
                try {
                    await runPnpmAsync(['env:use', previousCurrentEnv]);
                } catch {
                    // ignore restore failures
                }
            }
        }
    });

    it('authenticates, lists machines, and spawns a session through the real daemon RPC path', async () => {
        if (!integrationEnvDir || !integrationConfig || !agentHomeDir || !testProjectDir || !testWorktreeDir) {
            throw new Error('Integration environment not initialized');
        }

        const serverUrl = `http://localhost:${integrationConfig.serverPort}`;
        const seededCredentials = readSeededCliCredentials(integrationEnvDir);
        const agentEnv = agentEnvVars(integrationConfig.serverPort, agentHomeDir);

        const authOutput = await runAgentAuthLogin(agentEnv, {
            serverUrl,
            token: seededCredentials.token,
            secret: seededCredentials.secret,
        });

        expect(authOutput).toContain('- Status: Authenticated');
        expect(existsSync(join(agentHomeDir, 'agent.key'))).toBe(true);

        const machineOutput = runAgentCli(['machines'], agentEnv);
        expect(machineOutput).toContain('## Machines');

        const machines = JSON.parse(runAgentCli(['machines', '--json'], agentEnv)) as Array<{
            id: string;
            active: boolean;
            metadata?: {
                homeDir?: string;
                resumeSupport?: {
                    rpcAvailable?: boolean;
                    happyAgentAuthenticated?: boolean;
                };
            };
        }>;
        expect(machines.length).toBeGreaterThan(0);

        const machine = machines.find(item => item.active) ?? machines[0];
        expect(machine.id).toBeTruthy();
        activeMachineId = machine.id;

        await waitFor(async () => {
            const refreshedMachines = JSON.parse(runAgentCli(['machines', '--json'], agentEnv)) as Array<{
                id: string;
                metadata?: {
                    resumeSupport?: {
                        rpcAvailable?: boolean;
                        happyAgentAuthenticated?: boolean;
                    };
                };
            }>;
            const refreshedMachine = refreshedMachines.find(item => item.id === machine.id);
            return refreshedMachine?.metadata?.resumeSupport?.rpcAvailable === true
                && refreshedMachine.metadata.resumeSupport.happyAgentAuthenticated === true;
        }, 20_000, `machine ${machine.id} to advertise resume RPC support`);

        const spawnResult = JSON.parse(
            runAgentCli([
                'spawn',
                '--machine',
                machine.id,
                '--path',
                testProjectDir,
                '--agent',
                'claude',
                '--json',
            ], agentEnv),
        ) as {
            type: string;
            sessionId?: string;
            machineId?: string;
            directory?: string;
        };

        expect(spawnResult.type).toBe('success');
        expect(spawnResult.sessionId).toBeTruthy();
        expect(spawnResult.machineId).toBe(machine.id);
        expect(spawnResult.directory).toBe(testProjectDir);

        const sessionId = spawnResult.sessionId!;
        spawnedSessionIds.add(sessionId);

        await waitForSessionInList(sessionId, agentEnv);

        const status = JSON.parse(
            runAgentCli(['status', sessionId, '--json'], agentEnv),
        ) as {
            id: string;
            metadata?: { path?: string; flavor?: string };
        };

        expect(status.id).toBe(sessionId);
        expect(status.metadata?.path).toBe(testProjectDir);
        expect(status.metadata?.flavor).toBe('claude');

        const daemonState = readDaemonState(integrationEnvDir);
        expect(daemonState?.httpPort).toBeTruthy();

        await waitFor(async () => {
            const sessions = await listDaemonSessions(daemonState!.httpPort!);
            return sessions.some(session => session.happySessionId === sessionId);
        }, 20_000, 'spawned session to be tracked by daemon');
    });

    it('spawns in the test project root and sends a message through paws-agent CLI', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !testProjectDir) {
            throw new Error('Integration environment not initialized');
        }

        const agentEnv = agentEnvVars(integrationConfig.serverPort, agentHomeDir);
        const prompt = 'paws-agent root message';
        const spawnResult = parseJson<{
            type: 'success' | 'requestToApproveDirectoryCreation' | 'error';
            sessionId?: string;
            machineId?: string;
            directory?: string;
        }>(
            runAgentCli([
                'spawn',
                '--machine',
                activeMachineId,
                '--path',
                testProjectDir,
                '--agent',
                'claude',
                '--json',
            ], agentEnv),
        );

        expect(spawnResult.type).toBe('success');
        expect(spawnResult.directory).toBe(testProjectDir);

        const sessionId = spawnResult.sessionId!;
        spawnedSessionIds.add(sessionId);

        await waitForSessionInList(sessionId, agentEnv);

        const status = parseJson<{
            id: string;
            metadata?: { path?: string };
        }>(runAgentCli(['status', sessionId, '--json'], agentEnv));
        expect(status.id).toBe(sessionId);
        expect(status.metadata?.path).toBe(testProjectDir);

        const sendResult = parseJson<{ sessionId: string; localId: string }>(
            runAgentCli(['send', sessionId, prompt, '--json'], agentEnv),
        );
        expect(sendResult.sessionId).toBe(sessionId);
        expect(sendResult.localId).toBeTruthy();

        await waitForHistoryMessage(sessionId, prompt, agentEnv);
    });

    it('spawns in a git worktree and sends a message through paws-agent CLI', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !testWorktreeDir) {
            throw new Error('Integration environment not initialized');
        }

        const agentEnv = agentEnvVars(integrationConfig.serverPort, agentHomeDir);
        const prompt = 'paws-agent worktree message';
        const spawnResult = parseJson<{
            type: 'success' | 'requestToApproveDirectoryCreation' | 'error';
            sessionId?: string;
            machineId?: string;
            directory?: string;
        }>(
            runAgentCli([
                'spawn',
                '--machine',
                activeMachineId,
                '--path',
                testWorktreeDir,
                '--agent',
                'claude',
                '--json',
            ], agentEnv),
        );

        expect(spawnResult.type).toBe('success');
        expect(spawnResult.directory).toBe(testWorktreeDir);

        const sessionId = spawnResult.sessionId!;
        spawnedSessionIds.add(sessionId);

        await waitForSessionInList(sessionId, agentEnv);

        const status = parseJson<{
            id: string;
            metadata?: { path?: string };
        }>(runAgentCli(['status', sessionId, '--json'], agentEnv));
        expect(status.id).toBe(sessionId);
        expect(status.metadata?.path).toBe(testWorktreeDir);

        const sendResult = parseJson<{ sessionId: string; localId: string }>(
            runAgentCli(['send', sessionId, prompt, '--json'], agentEnv),
        );
        expect(sendResult.sessionId).toBe(sessionId);
        expect(sendResult.localId).toBeTruthy();

        await waitForHistoryMessage(sessionId, prompt, agentEnv);
    });

    it('links browser credentials, lists machines, and browses the remote home through the browser SDK', async () => {
        if (!integrationConfig || !integrationEnvDir) {
            throw new Error('Integration environment not initialized');
        }
        const serverUrl = `http://localhost:${integrationConfig.serverPort}`;
        const seededCredentials = readSeededCliCredentials(integrationEnvDir);
        const values = new Map<string, string>();
        const browserCredentials = new BrowserCredentialProvider({
            async get(key) { return values.get(key) ?? null; },
            async set(key, value) { values.set(key, value); },
            async remove(key) { values.delete(key); },
        });

        const link = await startBrowserAccountLink({ serverUrl, credentials: browserCredentials });
        expect(link.qrUrl).toMatch(/^paws:\/\/\/account\?/);
        await approveAgentLogin(serverUrl, seededCredentials.token, seededCredentials.secret, link.publicKey);
        const linkedCredentials = await link.waitForAuthorization({ pollIntervalMs: 10, timeoutMs: 5_000 });
        expect(linkedCredentials.token).toBeTruthy();
        expect(await browserCredentials.getCredentials()).toEqual(linkedCredentials);

        const browserClient = new PawsAgentClient({ serverUrl, credentials: browserCredentials });
        await browserClient.connect();
        try {
            const browserMachines = await browserClient.machines.list({ active: true });
            expect(browserMachines.length).toBeGreaterThan(0);
            const listing = await browserClient.machines.browseDirectory({
                machineId: browserMachines[0].id,
            });
            expect(listing.success).toBe(true);
            if (listing.success) {
                expect(listing.path).toBe(listing.home);
                expect(listing.parent).toBeNull();
                expect(listing.directories.every(item => item.path.startsWith(`${listing.home}/`))).toBe(true);
            }
        } finally {
            await browserClient.dispose();
        }
    });

    it('handles directory approval through the SDK and real machine RPC', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !integrationEnvDir) {
            throw new Error('Integration environment not initialized');
        }
        const deniedDirectory = join(integrationEnvDir, 'denied-new-directory');
        const directory = join(integrationEnvDir, 'approved-new-directory');
        const client = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: new FileCredentialProvider(join(agentHomeDir, 'agent.key')),
        });
        await client.connect();
        try {
            const denied = await client.sessions.spawn({
                machineId: activeMachineId,
                directory: deniedDirectory,
                agent: 'claude',
            });
            expect(denied).toEqual({ type: 'requestToApproveDirectoryCreation', directory: deniedDirectory });
            expect(existsSync(deniedDirectory)).toBe(false);

            const pending = await client.sessions.spawn({
                machineId: activeMachineId,
                directory,
                agent: 'claude',
            });
            expect(pending).toEqual({ type: 'requestToApproveDirectoryCreation', directory });

            const approved = await client.sessions.spawn({
                machineId: activeMachineId,
                directory,
                agent: 'claude',
                approvedNewDirectoryCreation: true,
            });
            expect(approved.type).toBe('success');
            if (approved.type === 'success') spawnedSessionIds.add(approved.sessionId);
        } finally {
            await client.dispose();
        }
    });

    it('observes the deterministic fixture turn lifecycle and response', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !testProjectDir) {
            throw new Error('Integration environment not initialized');
        }
        const client = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: new FileCredentialProvider(join(agentHomeDir, 'agent.key')),
        });
        await client.connect();
        try {
            const spawned = await client.sessions.spawn({
                machineId: activeMachineId,
                directory: testProjectDir,
                agent: 'claude',
            });
            expect(spawned.type).toBe('success');
            if (spawned.type !== 'success') throw new Error('Expected fixture session to spawn');
            spawnedSessionIds.add(spawned.sessionId);

            await client.messages.send({ sessionId: spawned.sessionId, text: 'fixture lifecycle' });
            await waitFor(async () => {
                const state = (await client.sessions.get(spawned.sessionId)).agentState as {
                    claudeThinking?: boolean;
                } | null;
                return state?.claudeThinking === true;
            }, 20_000, 'fixture session to become busy');
            await waitFor(async () => {
                const state = (await client.sessions.get(spawned.sessionId)).agentState as {
                    claudeThinking?: boolean;
                } | null;
                return state?.claudeThinking === false;
            }, 20_000, 'fixture session to become idle');
            await waitFor(async () => {
                const history = await client.messages.history(spawned.sessionId);
                return history.some(message => containsText(message.content, 'fixture response'));
            }, 20_000, 'fixture response in session history');
        } finally {
            await client.dispose();
        }
    });

    it('deduplicates sends, resyncs after reconnect, and rejects sends after archive', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !testProjectDir) {
            throw new Error('Integration environment not initialized');
        }
        const agentEnv = agentEnvVars(integrationConfig.serverPort, agentHomeDir);
        const client = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: new FileCredentialProvider(join(agentHomeDir, 'agent.key')),
        });
        const states: string[] = [];
        client.subscribe(event => {
            if (event.type === 'connection') states.push(event.state);
        });
        await client.connect();
        const spawned = await client.sessions.spawn({
            machineId: activeMachineId,
            directory: testProjectDir,
            agent: 'claude',
        });
        expect(spawned.type).toBe('success');
        if (spawned.type !== 'success') throw new Error('Expected fixture session to spawn');
        const sessionId = spawned.sessionId;
        spawnedSessionIds.add(sessionId);
        await waitForSessionInList(sessionId, agentEnv);
        const prompt = 'paws-agent idempotency message';
        const localId = 'integration-local-id';
        await client.messages.send({ sessionId, text: prompt, localId });
        await client.messages.send({ sessionId, text: prompt, localId });
        await waitForHistoryMessage(sessionId, prompt, agentEnv);
        const history = await client.messages.history(sessionId);
        expect(history.filter(message => message.localId === localId)).toHaveLength(1);

        const secondClient = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: new FileCredentialProvider(join(agentHomeDir, 'agent.key')),
        });
        try {
            await secondClient.messages.send({ sessionId, text: 'second client update' });
            await waitFor(async () => {
                const messages = await client.messages.history(sessionId);
                return messages.some(message => isUserTextMessage(message.content, 'second client update'));
            }, 20_000, 'second client message to become visible');
        } finally {
            await secondClient.dispose();
        }

        await client.disconnect();
        await client.connect();
        expect((await client.sessions.get(sessionId)).id).toBe(sessionId);
        expect(states.filter(state => state === 'ready')).toHaveLength(2);

        await client.sessions.stop(sessionId);
        await waitFor(async () => !(await client.sessions.get(sessionId)).active, 20_000, 'session to archive');
        await expect(client.messages.send({ sessionId, text: 'too late' }))
            .rejects.toMatchObject({ code: 'SESSION_ARCHIVED' });
        await expect(client.requests.approve({ sessionId, requestId: 'missing-request' }))
            .rejects.toMatchObject({ code: 'NOT_FOUND' });
        await client.dispose();
    });

    it('resolves a real approval RPC and normalizes a full-stack RPC timeout', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !testProjectDir) {
            throw new Error('Integration environment not initialized');
        }
        const serverUrl = `http://localhost:${integrationConfig.serverPort}`;
        const provider = new FileCredentialProvider(join(agentHomeDir, 'agent.key'));
        const credentials = await provider.getCredentials();
        if (!credentials) throw new Error('Expected fixture credentials');
        const client = new PawsAgentClient({ serverUrl, credentials: provider });
        let fixtureSocket: ReturnType<typeof io> | null = null;
        try {
            await client.connect();
            // The approval transport is supplied below by fixtureSocket. Starting a
            // real worker as well would create two agentState writers and two
            // permission handlers on the same session during worker initialization.
            // Keep real daemon/worker coverage in the spawn/turn tests above, while
            // this test still exercises real auth, encryption, server routing and timeout.
            const key = getRandomBytes(32);
            const encryptedKey = libsodiumEncryptForPublicKey(key, credentials.contentKeyPair.publicKey);
            const dataEncryptionKey = new Uint8Array(encryptedKey.length + 1);
            dataEncryptionKey.set(encryptedKey, 1);
            const created = await fetch(`${serverUrl}/v1/sessions`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${credentials.token}`, 'Content-Type': 'application/json', 'X-Happy-Client': 'paws-agent-integration-fixture/0.1.0' },
                body: JSON.stringify({
                    tag: `approval-rpc-fixture-${randomUUID()}`,
                    metadata: encodeBase64(encrypt(key, 'dataKey', { machineId: activeMachineId, path: testProjectDir, flavor: 'claude' })),
                    dataEncryptionKey: encodeBase64(dataEncryptionKey),
                }),
            });
            if (!created.ok) throw new Error(`RPC fixture session creation failed: ${created.status}`);
            const { session: raw } = await created.json() as { session: RawSessionRecord };
            const sessionId = raw.id;
            expect(sessionId).toBeTruthy();
            expect(raw.agentStateVersion).toBe(0);
            const encryption = resolveRecordEncryption(raw, credentials, 'session');
            expect(encryption.variant).toBe('dataKey');
            const socket = io(serverUrl, {
                auth: {
                    token: credentials.token,
                    clientType: 'session-scoped',
                    sessionId,
                    happyClient: 'paws-agent-integration-fixture/0.1.0',
                },
                path: '/v1/updates',
                transports: ['websocket'],
            });
            fixtureSocket = socket;
            let acknowledge = true;
            let receivedApproval: unknown;
            socket.on('rpc-request', (request: { method?: string; params?: string }, callback: (result: string) => void) => {
                if (request.method !== `${sessionId}:permission` || typeof request.params !== 'string') return;
                receivedApproval = decrypt(encryption.key, encryption.variant, decodeBase64(request.params));
                if (acknowledge) {
                    callback(encodeBase64(encrypt(encryption.key, encryption.variant, { accepted: true })));
                }
            });
            await new Promise<void>((resolvePromise, rejectPromise) => {
                socket.once('connect', () => resolvePromise());
                socket.once('connect_error', rejectPromise);
            });
            await new Promise<void>((resolvePromise, rejectPromise) => {
                const timeout = setTimeout(() => rejectPromise(new Error('RPC fixture registration timed out')), 5_000);
                socket.once('rpc-registered', (event: { method?: string }) => {
                    if (event.method !== `${sessionId}:permission`) return;
                    clearTimeout(timeout);
                    resolvePromise();
                });
                socket.emit('rpc-register', { method: `${sessionId}:permission` });
            });

            await writeAgentState(serverUrl, credentials, sessionId, encryption, {
                controlledByUser: true,
                requests: { 'fixture-approval': { tool: 'Bash', arguments: { command: 'pwd' } } },
            });
            const approvalSession = await client.sessions.get(sessionId);
            expect(approvalSession.agentStateVersion).toBe(1);
            expect(approvalSession.agentState).toMatchObject({ requests: { 'fixture-approval': { tool: 'Bash' } } });
            await client.requests.approve({ sessionId, requestId: 'fixture-approval' });
            expect(receivedApproval).toEqual({ id: 'fixture-approval', approved: true });

            acknowledge = false;
            await writeAgentState(serverUrl, credentials, sessionId, encryption, {
                controlledByUser: true,
                requests: { 'fixture-timeout': { tool: 'Bash', arguments: { command: 'pwd' } } },
            });
            const timeoutSession = await client.sessions.get(sessionId);
            expect(timeoutSession.agentStateVersion).toBe(2);
            expect(timeoutSession.agentState).toMatchObject({ requests: { 'fixture-timeout': { tool: 'Bash' } } });
            await expect(client.requests.approve({ sessionId, requestId: 'fixture-timeout' }))
                .rejects.toMatchObject({ code: 'RPC_TIMEOUT' });
        } finally {
            fixtureSocket?.close();
            await client.dispose();
        }
    });

    it('normalizes expired credentials against the isolated server', async () => {
        if (!integrationConfig || !agentHomeDir) throw new Error('Integration environment not initialized');
        const validProvider = new FileCredentialProvider(join(agentHomeDir, 'agent.key'));
        const valid = await validProvider.getCredentials();
        if (!valid) throw new Error('Expected fixture credentials');
        const client = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: {
                getCredentials: async () => ({ ...valid, token: 'expired-fixture-token' }),
                setCredentials: async () => undefined,
                clearCredentials: async () => undefined,
            },
        });
        try {
            await expect(client.machines.list()).rejects.toMatchObject({ code: 'AUTH_EXPIRED' });
        } finally {
            await client.dispose();
        }
    });

    it('reports the isolated machine offline after its daemon exits', async () => {
        if (!activeMachineId || !integrationConfig || !agentHomeDir || !integrationEnvDir || !testProjectDir) {
            throw new Error('Integration environment not initialized');
        }
        const daemonState = readDaemonState(integrationEnvDir);
        if (!daemonState?.pid || !daemonState.httpPort) throw new Error('Isolated daemon state is unavailable');

        for (const child of await listDaemonSessions(daemonState.httpPort)) {
            await stopDaemonSession(daemonState.httpPort, child.happySessionId);
        }
        await waitFor(async () => (await listDaemonSessions(daemonState.httpPort!)).length === 0, 20_000, 'isolated daemon sessions to stop');

        const client = new PawsAgentClient({
            serverUrl: `http://localhost:${integrationConfig.serverPort}`,
            credentials: new FileCredentialProvider(join(agentHomeDir, 'agent.key')),
        });
        await client.connect();
        await client.machines.list();
        process.kill(daemonState.pid, 'SIGTERM');
        await waitFor(async () => !isProcessAlive(daemonState.pid!), 20_000, 'isolated daemon to exit');
        try {
            await expect(client.sessions.spawn({
                machineId: activeMachineId,
                directory: testProjectDir,
                agent: 'claude',
            })).rejects.toMatchObject({ code: 'MACHINE_OFFLINE' });
        } finally {
            await client.dispose();
        }
    });
});
