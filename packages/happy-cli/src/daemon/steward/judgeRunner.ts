import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { spawn as crossSpawn } from 'cross-spawn';
import type { StewardEffort, StewardEngine, StewardTokenUsage } from '@slopus/happy-wire';
import { installedClaudeExecutable } from '@/claude/installedClaude';
import { buildClaudeProcessEnv } from '@/claude/sdk/claudeProcessEnv';
import { resolveCodexExecutablePath } from '@/codex/codexAppServerClient';
import { resolveCodexHome } from '@/codex/codexHome';

export interface StewardJudgeRunInput {
    engine: StewardEngine;
    model: string;
    effort: StewardEffort;
    systemPrompt: string;
    userPrompt: string;
    signal: AbortSignal;
    timeoutMs?: number;
}

export interface StewardJudgeRunResult {
    text: string;
    usage: StewardTokenUsage;
    actualModel?: string;
}

export type StewardJudgeExecutor = (input: StewardJudgeRunInput) => Promise<StewardJudgeRunResult>;

export interface StewardJudgeBinaryConfig {
    codexBinary?: string;
    codexHome?: string;
    claudeBinary?: string;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
}

export class StewardJudgeError extends Error {
    readonly code: string;
    readonly usage: StewardTokenUsage;

    constructor(code: string, usage?: StewardTokenUsage) {
        super(code);
        this.name = 'StewardJudgeError';
        this.code = code;
        this.usage = usage ?? emptyUsage();
    }
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 64 * 1024;

export function emptyUsage(): StewardTokenUsage {
    return { inputTokens: null, cachedInputTokens: null, outputTokens: null, reported: false };
}

/**
 * Merge partial usage updates field-by-field so a later summary event omitting
 * one dimension never overwrites a previously observed non-null count (P2-10).
 */
export function mergeTokenUsage(prev: StewardTokenUsage, next: StewardTokenUsage | null): StewardTokenUsage {
    if (!next) return prev;
    return {
        inputTokens: next.inputTokens ?? prev.inputTokens,
        cachedInputTokens: next.cachedInputTokens ?? prev.cachedInputTokens,
        outputTokens: next.outputTokens ?? prev.outputTokens,
        reported: prev.reported || next.reported,
    };
}

function finiteInt(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    return Math.round(value);
}

export function extractCodexTokenUsage(raw: unknown): StewardTokenUsage | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const candidate = (obj.last && typeof obj.last === 'object' ? obj.last
        : obj.total && typeof obj.total === 'object' ? obj.total
        : obj.last_token_usage && typeof obj.last_token_usage === 'object' ? obj.last_token_usage
        : obj.total_token_usage && typeof obj.total_token_usage === 'object' ? obj.total_token_usage
        : obj) as Record<string, unknown>;

    const inputTokens = finiteInt(candidate.inputTokens ?? candidate.input_tokens);
    const cachedInputTokens = finiteInt(candidate.cachedInputTokens ?? candidate.cached_input_tokens ?? candidate.cache_read_input_tokens);
    const outputTokens = finiteInt(candidate.outputTokens ?? candidate.output_tokens);
    if (inputTokens === null && outputTokens === null && cachedInputTokens === null) {
        return null;
    }
    return {
        inputTokens,
        cachedInputTokens,
        outputTokens,
        reported: true,
    };
}

export function extractClaudeTokenUsage(raw: unknown): StewardTokenUsage | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const inputTokens = finiteInt(obj.input_tokens ?? obj.inputTokens);
    const cachedInputTokens = finiteInt(obj.cache_read_input_tokens ?? obj.cached_input_tokens ?? obj.cachedInputTokens);
    const outputTokens = finiteInt(obj.output_tokens ?? obj.outputTokens);
    if (inputTokens === null && outputTokens === null && cachedInputTokens === null) {
        return null;
    }
    return {
        inputTokens,
        cachedInputTokens,
        outputTokens,
        reported: true,
    };
}

function buildCodexArgs(model: string, effort: StewardEffort): string[] {
    const config: Record<string, unknown> = {
        'features.code_mode': false,
        'features.code_mode_host': false,
        'features.view_image': false,
        'features.browser_use_external': false,
        'features.in_app_browser': false,
        'features.in_app_local_automation': false,
        'features.artifact': false,
        'features.skill_mcp_dependency_install': false,
        'features.tool_suggest': false,
        'features.remote_plugin': false,
        'features.realtime_conversation': false,
        'features.tool_call_mcp_elicitation': false,
        'features.auth_elicitation': false,
        'features.workspace_dependencies': false,
        'features.goals': false,
        'features.sleep_tool': false,
        'features.shell_snapshot': false,
        'features.daemon_auto_start': false,
        'features.shell_tool': false,
        'features.unified_exec': false,
        'features.apply_patch_freeform': false,
        'features.apps': false,
        'features.plugins': false,
        'features.multi_agent': false,
        'features.browser_use': false,
        'features.computer_use': false,
        'features.image_generation': false,
        'features.hooks': false,
        'features.skill_search': false,
        'features.skip_host_skill_discovery': true,
        'features.memories': false,
        web_search: 'disabled',
        project_doc_max_bytes: 0,
        model,
        model_reasoning_effort: effort,
    };
    const args = ['app-server', '--stdio'];
    for (const [key, value] of Object.entries(config)) {
        args.push('-c', `${key}=${JSON.stringify(value)}`);
    }
    return args;
}

/**
 * Create a per-run isolated workspace with a clean empty cwd and an isolated
 * CODEX_HOME containing only auth credentials and a zero-MCP config.toml so
 * host MCP servers, skills, and workspace files are never inherited.
 */
async function createIsolatedCodexWorkspace(sourceCodexHome: string): Promise<{ root: string; codexHome: string; emptyCwd: string }> {
    const root = await mkdtemp(join(tmpdir(), 'paws-steward-codex-'));
    const codexHome = join(root, 'codex');
    const emptyCwd = join(root, 'empty');
    await mkdir(codexHome, { mode: 0o700 });
    await mkdir(emptyCwd, { mode: 0o700 });
    await writeFile(join(codexHome, 'config.toml'), 'mcp_servers = {}\n', { encoding: 'utf8', mode: 0o600 });
    for (const authFile of ['auth.json', 'credentials.json']) {
        try {
            await copyFile(join(sourceCodexHome, authFile), join(codexHome, authFile));
        } catch {
            // Optional file may not exist when using env-based auth or fake test binaries.
        }
    }
    return { root, codexHome, emptyCwd };
}

function buildCodexEnv(sourceEnv: NodeJS.ProcessEnv, isolatedCodexHome: string, workDir: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const key of ['PATH', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'NO_PROXY', 'no_proxy', 'ALL_PROXY', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) {
        if (sourceEnv[key]) env[key] = sourceEnv[key];
    }
    env.HOME = workDir;
    env.TMPDIR = workDir;
    env.CODEX_HOME = isolatedCodexHome;
    // Dedicated Codex proxy overrides ALL generic proxy variables including ALL_PROXY (P2-8, P2-9).
    const codexProxy = sourceEnv.HAPPY_CODEX_PROXY_URL?.trim() || sourceEnv.CODEX_PROXY_URL?.trim();
    if (codexProxy) {
        env.HTTP_PROXY = codexProxy;
        env.HTTPS_PROXY = codexProxy;
        env.http_proxy = codexProxy;
        env.https_proxy = codexProxy;
        env.ALL_PROXY = codexProxy;
        env.all_proxy = codexProxy;
    }
    return env;
}

function buildClaudeEnv(sourceEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const key of [
        'PATH',
        'HOME',
        'TMPDIR',
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'http_proxy',
        'https_proxy',
        'ALL_PROXY',
        'all_proxy',
        'NO_PROXY',
        'no_proxy',
        'NODE_EXTRA_CA_CERTS',
        'SSL_CERT_FILE',
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_AUTH_TOKEN',
        'ANTHROPIC_BASE_URL',
        'CLAUDE_CODE_OAUTH_TOKEN',
    ]) {
        if (sourceEnv[key]) env[key] = sourceEnv[key];
    }
    return env;
}

function resolveClaudeBinaryPath(binaries?: StewardJudgeBinaryConfig, sourceEnv: NodeJS.ProcessEnv = process.env): string {
    if (binaries?.claudeBinary) return binaries.claudeBinary;
    // Always route explicit env overrides through installedClaudeExecutable so uninstalled
    // placeholders and npm/platform shims are properly resolved (P2-9).
    const explicit = sourceEnv.HAPPY_CLAUDE_PATH?.trim() || sourceEnv.CLAUDE_CODE_PATH?.trim();
    const lookupEnv: NodeJS.ProcessEnv = {
        ...sourceEnv,
        ...(explicit ? { HAPPY_CLAUDE_PATH: explicit } : {}),
    };
    try {
        return installedClaudeExecutable(lookupEnv);
    } catch {
        throw new StewardJudgeError('claude-unavailable');
    }
}

async function runCodexJudge(
    input: StewardJudgeRunInput,
    binaries?: StewardJudgeBinaryConfig,
): Promise<StewardJudgeRunResult> {
    if (input.signal.aborted) throw new StewardJudgeError('cancelled');
    const sourceEnv = binaries?.env ?? process.env;
    const binary = binaries?.codexBinary ?? resolveCodexExecutablePath();
    const sourceCodexHome = binaries?.codexHome ?? resolveCodexHome({ env: sourceEnv });
    const workspace = await createIsolatedCodexWorkspace(sourceCodexHome);
    const cwd = binaries?.cwd ?? workspace.emptyCwd;
    const args = buildCodexArgs(input.model, input.effort);

    let child: ReturnType<typeof crossSpawn> | null = null;
    let lines: ReturnType<typeof createInterface> | null = null;
    let usage: StewardTokenUsage = emptyUsage();
    let timeout: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;

    try {
        if (input.signal.aborted) throw new StewardJudgeError('cancelled');
        child = crossSpawn(binary, args, {
            cwd,
            env: buildCodexEnv(sourceEnv, workspace.codexHome, cwd),
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let serial = 0;
        let text = '';
        let actualModel: string | undefined;
        let turnCompleted = false;
        let failedError: StewardJudgeError | null = null;
        const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();

        let resolveTurn!: (result: StewardJudgeRunResult) => void;
        let rejectTurn!: (error: Error) => void;
        const turnDone = new Promise<StewardJudgeRunResult>((resolve, reject) => {
            resolveTurn = resolve;
            rejectTurn = reject;
        });
        void turnDone.catch(() => undefined);

        const fail = (code: string) => {
            if (failedError) return;
            const err = new StewardJudgeError(code, usage);
            failedError = err;
            for (const call of pending.values()) call.reject(err);
            pending.clear();
            if (!turnCompleted) rejectTurn(err);
            child?.kill();
        };

        const send = (payload: unknown) => {
            if (!failedError && child?.stdin?.writable) {
                child.stdin.write(`${JSON.stringify(payload)}\n`);
            }
        };
        const request = (method: string, params: unknown): Promise<any> => new Promise((resolve, reject) => {
            if (failedError) {
                reject(failedError);
                return;
            }
            const id = ++serial;
            pending.set(id, { resolve, reject });
            send({ id, method, params });
        });

        child.on('error', () => fail('codex-unavailable'));
        child.stdin?.on('error', () => fail('codex-disconnected'));
        child.stderr?.resume();

        lines = createInterface({ input: child.stdout! });
        lines.on('line', line => {
            if (failedError) return;
            if (line.length > 512 * 1024) {
                fail('output-limit');
                return;
            }
            let event: any;
            try {
                event = JSON.parse(line);
            } catch {
                return;
            }
            if (!event || typeof event !== 'object' || Array.isArray(event)) return;
            try {
                if (event.id != null && event.method) {
                    send({ id: event.id, error: { code: -32601, message: 'Tools unavailable in steward judge' } });
                    fail('tool-request-denied');
                    return;
                }
                if (event.id != null) {
                    const call = pending.get(event.id);
                    if (!call) return;
                    pending.delete(event.id);
                    if (event.error) {
                        call.reject(new StewardJudgeError('codex-rpc-error', usage));
                    } else {
                        call.resolve(event.result);
                    }
                    return;
                }
                if (event.method === 'thread/tokenUsage/updated') {
                    usage = mergeTokenUsage(usage, extractCodexTokenUsage(event.params?.tokenUsage ?? event.params));
                    return;
                }
                if (event.method === 'item/started') {
                    const itemType = event.params?.item?.type;
                    if (itemType && !['userMessage', 'agentMessage', 'reasoning', 'plan'].includes(itemType)) {
                        fail('tool-request-denied');
                        return;
                    }
                }
                if (event.method === 'item/agentMessage/delta' && typeof event.params?.delta === 'string') {
                    text += event.params.delta;
                    if (Buffer.byteLength(text) > MAX_OUTPUT_BYTES) {
                        fail('output-limit');
                    }
                    return;
                }
                if (event.method === 'turn/completed') {
                    usage = mergeTokenUsage(usage, extractCodexTokenUsage(event.params?.turn?.usage ?? event.params?.usage));
                    if (event.params?.turn?.status !== 'completed' || !text.trim()) {
                        fail('codex-turn-failed');
                    } else if (!turnCompleted) {
                        turnCompleted = true;
                        resolveTurn({ text: text.trim(), usage, actualModel });
                    }
                }
            } catch {
                fail('codex-rpc-error');
            }
        });

        // Wait for stdout EOF/close rather than early 'exit' so buffered lines drain cleanly (P2-9).
        lines.on('close', () => {
            if (!turnCompleted && !failedError) fail('codex-disconnected');
        });
        child.on('close', () => {
            if (!turnCompleted && !failedError) fail('codex-disconnected');
        });

        onAbort = () => fail('cancelled');
        input.signal.addEventListener('abort', onAbort, { once: true });
        timeout = setTimeout(() => fail('timeout'), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);

        if (!child.pid) throw new StewardJudgeError('codex-unavailable', usage);
        await request('initialize', {
            clientInfo: { name: 'paws_steward_judge', version: '1' },
            capabilities: { experimentalApi: true },
        });
        send({ method: 'initialized', params: {} });
        const started = await request('thread/start', {
            ephemeral: true,
            environments: [],
            selectedCapabilityRoots: [],
            dynamicTools: [],
            approvalPolicy: 'never',
            sandbox: 'read-only',
            model: input.model,
            baseInstructions: input.systemPrompt,
            developerInstructions: 'Return strictly valid JSON only. No tools, files, or network calls.',
        });
        // Require positive proof that zero-tool read-only & never-approve boundary actually held (P1-2).
        const sandboxType = typeof started?.sandbox === 'string'
            ? started.sandbox
            : started?.sandbox?.type;
        if ((sandboxType !== 'readOnly' && sandboxType !== 'read-only') || started?.approvalPolicy !== 'never') {
            throw new StewardJudgeError('permission-denied', usage);
        }
        const threadId = started?.thread?.id;
        if (typeof threadId !== 'string' || !threadId) throw new StewardJudgeError('codex-thread-failed', usage);
        if (typeof started?.model === 'string' && started.model) actualModel = started.model;

        // Fire turn/start and race cleanly with turnDone + timeout so early turn/completed never hangs (P2-9).
        const startAck = request('turn/start', {
            threadId,
            input: [{ type: 'text', text: input.userPrompt }],
            environments: [],
            model: input.model,
            effort: input.effort,
        });
        void startAck.catch(err => {
            if (!turnCompleted) {
                fail(err instanceof StewardJudgeError ? err.code : 'codex-rpc-error');
            }
        });
        const result = await turnDone;
        if (failedError) throw failedError;
        return result;
    } catch (error) {
        if (error instanceof StewardJudgeError) throw error;
        throw new StewardJudgeError(error instanceof Error ? error.message : 'codex-failed', usage);
    } finally {
        if (timeout) clearTimeout(timeout);
        if (onAbort) input.signal.removeEventListener('abort', onAbort);
        lines?.close();
        if (child) {
            child.kill();
            const running = child;
            await new Promise<void>(resolve => {
                if (running.exitCode !== null || running.signalCode !== null) {
                    resolve();
                    return;
                }
                const hardKill = setTimeout(() => running.kill('SIGKILL'), 1500);
                running.once('close', () => {
                    clearTimeout(hardKill);
                    resolve();
                });
            });
        }
        await rm(workspace.root, { recursive: true, force: true }).catch(() => undefined);
    }
}

async function runClaudeJudge(
    input: StewardJudgeRunInput,
    binaries?: StewardJudgeBinaryConfig,
): Promise<StewardJudgeRunResult> {
    if (input.signal.aborted) throw new StewardJudgeError('cancelled');
    const sourceEnv = binaries?.env ?? buildClaudeProcessEnv();
    const binary = resolveClaudeBinaryPath(binaries, sourceEnv);
    const cwd = binaries?.cwd ?? tmpdir();
    const args = [
        '--print',
        '--verbose',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--include-partial-messages',
        '--safe-mode',
        '--setting-sources', '',
        '--tools', '',
        '--strict-mcp-config',
        '--mcp-config', '{"mcpServers":{}}',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--permission-mode', 'dontAsk',
        '--model', input.model,
        '--system-prompt', input.systemPrompt,
    ];

    const isJsEntrypoint = /\.(c|m)?js$/i.test(binary);
    const child = crossSpawn(
        isJsEntrypoint ? process.execPath : binary,
        isJsEntrypoint ? [binary, ...args] : args,
        { cwd, env: buildClaudeEnv(sourceEnv), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const lines = createInterface({ input: child.stdout! });

    let text = '';
    let usage: StewardTokenUsage = emptyUsage();
    let actualModel: string | undefined;
    let initVerified = false;
    let settled = false;

    let resolveDone!: (result: StewardJudgeRunResult) => void;
    let rejectDone!: (error: Error) => void;
    const done = new Promise<StewardJudgeRunResult>((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
    });
    void done.catch(() => undefined);

    const fail = (code: string) => {
        if (settled) return;
        settled = true;
        rejectDone(new StewardJudgeError(code, usage));
        child.kill();
    };

    child.on('error', () => fail('claude-unavailable'));
    child.stdin?.on('error', () => fail('claude-unavailable'));
    child.stderr?.resume();

    lines.on('line', line => {
        if (settled) return;
        if (line.length > 512 * 1024) {
            fail('output-limit');
            return;
        }
        let event: any;
        try {
            event = JSON.parse(line);
        } catch {
            return;
        }
        if (!event || typeof event !== 'object' || Array.isArray(event)) return;
        try {
            if (event.type === 'system' && event.subtype === 'init') {
                // Require positive proof of empty tools, empty MCP servers, and dontAsk mode (P1-2).
                if (!Array.isArray(event.tools) || event.tools.length > 0
                    || !Array.isArray(event.mcp_servers) || event.mcp_servers.length > 0) {
                    fail('tool-surface-not-empty');
                    return;
                }
                if (event.permissionMode !== 'dontAsk') {
                    fail('permission-denied');
                    return;
                }
                initVerified = true;
                if (typeof event.model === 'string' && event.model) actualModel = event.model;
                return;
            }
            if (event.type === 'stream_event') {
                if (event.event?.content_block?.type === 'tool_use') {
                    fail('tool-request-denied');
                    return;
                }
                // Capture streaming usage from message_start / message_delta so aborted runs retain observed tokens (P2-10).
                if (event.event?.message?.usage) {
                    usage = mergeTokenUsage(usage, extractClaudeTokenUsage(event.event.message.usage));
                }
                if (event.event?.usage) {
                    usage = mergeTokenUsage(usage, extractClaudeTokenUsage(event.event.usage));
                }
                if (event.event?.delta?.type === 'text_delta' && typeof event.event.delta.text === 'string') {
                    text += event.event.delta.text;
                    if (Buffer.byteLength(text) > MAX_OUTPUT_BYTES) fail('output-limit');
                }
                return;
            }
            if (event.type === 'assistant') {
                if (event.error) {
                    fail('claude-error');
                    return;
                }
                const parts = Array.isArray(event.message?.content) ? event.message.content : [];
                if (parts.some((p: any) => p?.type === 'tool_use')) {
                    fail('tool-request-denied');
                    return;
                }
                const full = parts.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('');
                if (full) text = full;
                if (typeof event.message?.model === 'string') actualModel = event.message.model;
                usage = mergeTokenUsage(usage, extractClaudeTokenUsage(event.message?.usage));
                return;
            }
            if (event.type === 'result') {
                usage = mergeTokenUsage(usage, extractClaudeTokenUsage(event.usage));
                if (!initVerified) {
                    fail('tool-surface-unverified');
                    return;
                }
                if (event.is_error || event.subtype !== 'success') {
                    fail('claude-turn-failed');
                    return;
                }
                if (!text && typeof event.result === 'string') text = event.result;
                if (!text.trim()) {
                    fail('empty-reply');
                    return;
                }
                settled = true;
                resolveDone({ text: text.trim(), usage, actualModel });
            }
        } catch {
            fail('claude-error');
        }
    });

    // Wait for stdout EOF/close rather than early 'exit' so buffered lines drain cleanly (P2-9).
    lines.on('close', () => {
        if (!settled) fail('claude-disconnected');
    });
    child.on('close', () => {
        if (!settled) fail('claude-disconnected');
    });

    const onAbort = () => fail('cancelled');
    input.signal.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => fail('timeout'), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    try {
        if (!child.pid) throw new StewardJudgeError('claude-unavailable', usage);
        if (input.signal.aborted) {
            onAbort();
        } else if (!settled) {
            child.stdin?.end(`${JSON.stringify({
                type: 'user',
                message: {
                    role: 'user',
                    content: [{ type: 'text', text: input.userPrompt }],
                },
            })}\n`);
        }
        return await done;
    } finally {
        clearTimeout(timeout);
        input.signal.removeEventListener('abort', onAbort);
        settled = true;
        child.kill();
        lines.close();
        await new Promise<void>(resolve => {
            if (child.exitCode !== null || child.signalCode !== null) {
                resolve();
                return;
            }
            const hardKill = setTimeout(() => child.kill('SIGKILL'), 1500);
            child.once('close', () => {
                clearTimeout(hardKill);
                resolve();
            });
        });
    }
}

export function createStewardJudgeRunner(binaries?: StewardJudgeBinaryConfig): StewardJudgeExecutor {
    return async (input: StewardJudgeRunInput) => {
        if (input.engine === 'claude') {
            return runClaudeJudge(input, binaries);
        }
        return runCodexJudge(input, binaries);
    };
}
