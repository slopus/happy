import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { logger } from '@/ui/logger';
import { resolveExecutable } from '@/environment/processRunner';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { spawn as crossSpawn } from 'cross-spawn';
import type { StewardEffort, StewardEngine, StewardTokenUsage } from '@slopus/happy-wire';
import { installedClaudeExecutable } from '@/claude/installedClaude';
import { buildClaudeProcessEnv } from '@/claude/sdk/claudeProcessEnv';
import { toModelOption } from '@/codex/sessionConfigMetadata';
import { CodexAppServerClient, resolveCodexExecutablePath } from '@/codex/codexAppServerClient';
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

export type StewardJudgeExecutor = ((input: StewardJudgeRunInput) => Promise<StewardJudgeRunResult>) & {
    dispose?: () => Promise<void> | void;
};

/**
 * Resolve the effective reasoning effort for lightweight background Steward judgments.
 * Explicit user overrides are honored verbatim; 'default' maps to 'low' on engines that
 * support fast low-reasoning inference so Steward stays responsive without burning deep thinking tokens.
 */
export function resolveEffectiveJudgeEffort(engine: StewardEngine, effort: StewardEffort): StewardEffort {
    if (effort !== 'default') return effort;
    if (engine === 'codex' || engine === 'antigravity') return 'low';
    return 'default';
}

export interface StewardJudgeBinaryConfig {
    codexBinary?: string;
    codexHome?: string;
    claudeBinary?: string;
    agyBinary?: string;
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
        ...(model !== 'default' ? { model } : {}),
        ...(effort !== 'default' ? { model_reasoning_effort: effort } : {}),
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

// Use the judge's connection, never a managed account, Magpie or another session's catalog.
export async function readStewardCodexModels(binaries?: StewardJudgeBinaryConfig) {
    const source = binaries?.env ?? process.env;
    const workspace = await createIsolatedCodexWorkspace(binaries?.codexHome ?? resolveCodexHome({ env: source }));
    const env = buildCodexEnv(source, workspace.codexHome, workspace.emptyCwd);
    if (binaries?.codexBinary || source.HAPPY_CODEX_PATH) env.HAPPY_CODEX_PATH = binaries?.codexBinary ?? source.HAPPY_CODEX_PATH;
    const client = new CodexAppServerClient(undefined, { type: 'spawn' }, env, undefined, workspace.emptyCwd);
    try {
        await client.connect();
        const models = new Map<string, { code: string; value: string; isDefault?: boolean; supportedEffortLevels: string[] }>();
        const cursors = new Set<string>();
        let cursor: string | null = null;
        do {
            const page = await client.listModels({ cursor, limit: 100, includeHidden: false });
            for (const model of page.data) {
                if (model.hidden) continue;
                const option = toModelOption(model);
                models.set(option.code, { code: option.code, value: option.value, isDefault: option.isDefault,
                    supportedEffortLevels: option.supportedEffortLevels ?? [] });
            }
            cursor = page.nextCursor ?? null;
            if (cursor && (cursors.has(cursor) || cursors.size >= 20)) throw new StewardJudgeError('codex-rpc-error');
            if (cursor) cursors.add(cursor);
        } while (cursor);
        return [...models.values()];
    } finally {
        try { await client.disconnect(); } finally { await rm(workspace.root, { recursive: true, force: true }); }
    }
}

const CODEX_WARM_IDLE_TTL_MS = 5 * 60_000;
const MAX_RETIRED_THREADS = 64;

/**
 * Compute a lightweight fingerprint of host Codex auth files & API key env
 * (without retaining raw secret bytes) so credential rotation or signout
 * immediately invalidates any warm isolated CODEX_HOME worker.
 */
async function computeCodexAuthFingerprint(sourceCodexHome: string, sourceEnv: NodeJS.ProcessEnv): Promise<string> {
    const hash = createHash('sha256');
    hash.update(sourceEnv.OPENAI_API_KEY ? `env:${sourceEnv.OPENAI_API_KEY}\0` : 'env:none\0');
    for (const authFile of ['auth.json', 'credentials.json']) {
        try {
            const bytes = await readFile(join(sourceCodexHome, authFile));
            hash.update(`${authFile}:present:`);
            hash.update(bytes);
            hash.update('\0');
        } catch {
            hash.update(`${authFile}:missing\0`);
        }
    }
    return hash.digest('hex');
}

interface ActiveCodexTurn {
    threadId: string | null;
    turnId: string | null;
    turnRequested: boolean;
    text: string;
    usage: StewardTokenUsage;
    actualModel?: string;
    completed: boolean;
    startAcked: boolean;
    resolve: (result: StewardJudgeRunResult) => void;
    reject: (error: StewardJudgeError) => void;
}

class WarmCodexJudgeWorker {
    readonly key: string;
    private readonly workspace: { root: string; codexHome: string; emptyCwd: string };
    private readonly child: ReturnType<typeof crossSpawn>;
    private readonly lines: ReturnType<typeof createInterface>;
    private readonly pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
    private readonly retiredThreadIds = new Set<string>();
    private serial = 0;
    private initialized = false;
    private destroyed = false;
    private destroyPromise: Promise<void> | null = null;
    private idleTimer: NodeJS.Timeout | null = null;
    private activeTurn: ActiveCodexTurn | null = null;
    private readonly onExitCleanup: () => void;
    busy = false;

    private constructor(
        key: string,
        workspace: { root: string; codexHome: string; emptyCwd: string },
        child: ReturnType<typeof crossSpawn>,
        private readonly onDestroyed: (worker: WarmCodexJudgeWorker) => void,
    ) {
        this.key = key;
        this.workspace = workspace;
        this.child = child;
        this.child.stderr?.resume();
        this.lines = createInterface({ input: this.child.stdout! });

        this.onExitCleanup = () => {
            try {
                this.child.kill('SIGKILL');
            } catch {
                // ignore process shutdown errors
            }
        };
        process.once('exit', this.onExitCleanup);

        this.child.on('error', () => this.failAndDestroy('codex-unavailable'));
        this.child.stdin?.on('error', () => this.failAndDestroy('codex-disconnected'));
        this.lines.on('line', line => this.handleLine(line));
        this.lines.on('close', () => {
            if (!this.destroyed) this.failAndDestroy('codex-disconnected');
        });
        this.child.on('close', () => {
            if (!this.destroyed) this.failAndDestroy('codex-disconnected');
        });
    }

    static async create(
        key: string,
        binary: string,
        sourceCodexHome: string,
        sourceEnv: NodeJS.ProcessEnv,
        model: string,
        effectiveEffort: StewardEffort,
        cwdOverride: string | undefined,
        onDestroyed: (worker: WarmCodexJudgeWorker) => void,
    ): Promise<WarmCodexJudgeWorker> {
        const workspace = await createIsolatedCodexWorkspace(sourceCodexHome);
        const cwd = cwdOverride ?? workspace.emptyCwd;
        const args = buildCodexArgs(model, effectiveEffort);
        const child = crossSpawn(binary, args, {
            cwd,
            env: buildCodexEnv(sourceEnv, workspace.codexHome, cwd),
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        // Attach an error listener IMMEDIATELY before checking child.pid so async ENOENT
        // spawn failures can never crash the host daemon with an uncaught error event.
        let spawnError: Error | null = null;
        const earlyError = (err: Error) => {
            spawnError = err;
        };
        child.on('error', earlyError);
        if (!child.pid || spawnError) {
            child.on('error', () => undefined);
            child.removeListener('error', earlyError);
            await rm(workspace.root, { recursive: true, force: true }).catch(() => undefined);
            throw new StewardJudgeError('codex-unavailable', emptyUsage());
        }
        const worker = new WarmCodexJudgeWorker(key, workspace, child, onDestroyed);
        child.removeListener('error', earlyError);
        if (spawnError) {
            await worker.destroy();
            throw new StewardJudgeError('codex-unavailable', emptyUsage());
        }
        return worker;
    }

    isReusable(key: string): boolean {
        return !this.destroyed
            && !this.busy
            && this.initialized
            && this.key === key
            && this.child.exitCode === null
            && this.child.signalCode === null
            && Boolean(this.child.stdin?.writable);
    }

    private retireThread(threadId: string | null): void {
        if (!threadId) return;
        this.retiredThreadIds.add(threadId);
        if (this.retiredThreadIds.size > MAX_RETIRED_THREADS) {
            const oldest = this.retiredThreadIds.values().next().value;
            if (oldest) this.retiredThreadIds.delete(oldest);
        }
    }

    private setHandleRef(active: boolean): void {
        const method = active ? 'ref' : 'unref';
        (this.child as unknown as { ref?: () => void; unref?: () => void })[method]?.();
        (this.child.stdout as unknown as { ref?: () => void; unref?: () => void } | null)?.[method]?.();
        (this.child.stderr as unknown as { ref?: () => void; unref?: () => void } | null)?.[method]?.();
        (this.child.stdin as unknown as { ref?: () => void; unref?: () => void } | null)?.[method]?.();
    }

    private clearIdleTimer(): void {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    private armIdleTimer(): void {
        this.clearIdleTimer();
        this.setHandleRef(false);
        this.idleTimer = setTimeout(() => {
            void this.destroy();
        }, CODEX_WARM_IDLE_TTL_MS);
        this.idleTimer.unref();
    }

    private send(payload: unknown): void {
        if (!this.destroyed && this.child.stdin?.writable) {
            this.child.stdin.write(`${JSON.stringify(payload)}\n`);
        }
    }

    private request(method: string, params: unknown): Promise<any> {
        return new Promise((resolve, reject) => {
            if (this.destroyed) {
                reject(new StewardJudgeError('codex-disconnected', this.activeTurn?.usage ?? emptyUsage()));
                return;
            }
            const id = ++this.serial;
            this.pending.set(id, { resolve, reject });
            this.send({ id, method, params });
        });
    }

    private rejectInFlight(code: string): void {
        const turn = this.activeTurn;
        const usage = turn?.usage ?? emptyUsage();
        const err = new StewardJudgeError(code, usage);
        this.activeTurn = null;
        for (const call of this.pending.values()) call.reject(err);
        this.pending.clear();
        if (turn && !turn.completed) {
            turn.completed = true;
            turn.reject(err);
        }
    }

    private failAndDestroy(code: string): void {
        this.rejectInFlight(code);
        void this.destroy();
    }

    private handleLine(line: string): void {
        if (this.destroyed) return;
        if (line.length > 512 * 1024) {
            this.failAndDestroy('output-limit');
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
                this.send({ id: event.id, error: { code: -32601, message: 'Tools unavailable in steward judge' } });
                this.failAndDestroy('tool-request-denied');
                return;
            }
            if (event.id != null) {
                const call = this.pending.get(event.id);
                if (!call) return;
                this.pending.delete(event.id);
                if (event.error) {
                    call.reject(new StewardJudgeError('codex-rpc-error', this.activeTurn?.usage ?? emptyUsage()));
                } else {
                    call.resolve(event.result);
                }
                return;
            }

            const eventThreadId = typeof event.params?.threadId === 'string'
                ? event.params.threadId
                : typeof event.params?.thread?.id === 'string'
                    ? event.params.thread.id
                    : typeof event.params?.turn?.threadId === 'string'
                        ? event.params.turn.threadId
                        : null;
            const eventTurnId = typeof event.params?.turnId === 'string'
                ? event.params.turnId
                : typeof event.params?.turn?.id === 'string'
                    ? event.params.turn.id
                    : null;

            if (event.method === 'item/started') {
                const itemType = event.params?.item?.type;
                if (itemType && !['userMessage', 'agentMessage', 'reasoning', 'plan'].includes(itemType)) {
                    this.failAndDestroy('tool-request-denied');
                    return;
                }
            }

            // Ignore benign trailing notifications belonging to an already-retired thread.
            if (eventThreadId && this.retiredThreadIds.has(eventThreadId)) {
                return;
            }

            const turn = this.activeTurn;
            const isTurnStreamEvent = event.method === 'item/agentMessage/delta' || event.method === 'turn/completed';
            if (!turn || !turn.threadId || !turn.turnRequested) {
                // Unsolicited reply/completion stream outside an active turn means this worker
                // has out-of-band state and must never serve the next turn.
                if (isTurnStreamEvent) {
                    this.failAndDestroy('codex-rpc-error');
                }
                return;
            }
            if (eventThreadId !== null && eventThreadId !== turn.threadId) {
                if (isTurnStreamEvent) this.failAndDestroy('codex-rpc-error');
                return;
            }
            if (turn.turnId !== null && eventTurnId !== null && eventTurnId !== turn.turnId) {
                if (isTurnStreamEvent) this.failAndDestroy('codex-rpc-error');
                return;
            }

            if (event.method === 'thread/tokenUsage/updated') {
                turn.usage = mergeTokenUsage(turn.usage, extractCodexTokenUsage(event.params?.tokenUsage ?? event.params));
                return;
            }
            if (event.method === 'item/agentMessage/delta' && typeof event.params?.delta === 'string') {
                turn.text += event.params.delta;
                if (Buffer.byteLength(turn.text) > MAX_OUTPUT_BYTES) {
                    this.failAndDestroy('output-limit');
                }
                return;
            }
            if (event.method === 'turn/completed') {
                turn.usage = mergeTokenUsage(turn.usage, extractCodexTokenUsage(event.params?.turn?.usage ?? event.params?.usage));
                if (event.params?.turn?.status !== 'completed' || !turn.text.trim()) {
                    this.failAndDestroy('codex-turn-failed');
                } else if (!turn.completed) {
                    turn.completed = true;
                    this.retireThread(turn.threadId);
                    const resolved: StewardJudgeRunResult = {
                        text: turn.text.trim(),
                        usage: turn.usage,
                        actualModel: turn.actualModel,
                    };
                    this.activeTurn = null;
                    turn.resolve(resolved);
                }
            }
        } catch {
            this.failAndDestroy('codex-rpc-error');
        }
    }

    async runTurn(
        input: StewardJudgeRunInput,
        effectiveEffort: StewardEffort,
        keepWarm: boolean,
    ): Promise<StewardJudgeRunResult> {
        this.busy = true;
        this.clearIdleTimer();
        this.setHandleRef(true);

        let resolveTurn!: (result: StewardJudgeRunResult) => void;
        let rejectTurn!: (error: StewardJudgeError) => void;
        const turnDone = new Promise<StewardJudgeRunResult>((resolve, reject) => {
            resolveTurn = resolve;
            rejectTurn = reject;
        });
        void turnDone.catch(() => undefined);

        const turn: ActiveCodexTurn = {
            threadId: null,
            turnId: null,
            turnRequested: false,
            text: '',
            usage: emptyUsage(),
            completed: false,
            startAcked: false,
            resolve: resolveTurn,
            reject: rejectTurn,
        };
        this.activeTurn = turn;

        let timeout: NodeJS.Timeout | null = null;
        const onAbort = () => this.failAndDestroy('cancelled');
        input.signal.addEventListener('abort', onAbort, { once: true });
        timeout = setTimeout(() => this.failAndDestroy('timeout'), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);

        let succeeded = false;
        try {
            if (input.signal.aborted) {
                this.failAndDestroy('cancelled');
                throw new StewardJudgeError('cancelled', turn.usage);
            }
            if (!this.initialized) {
                await this.request('initialize', {
                    clientInfo: { name: 'paws_steward_judge', version: '1' },
                    capabilities: { experimentalApi: true },
                });
                this.send({ method: 'initialized', params: {} });
                this.initialized = true;
            }
            const started = await this.request('thread/start', {
                ephemeral: true,
                environments: [],
                selectedCapabilityRoots: [],
                dynamicTools: [],
                approvalPolicy: 'never',
                sandbox: 'read-only',
                ...(input.model !== 'default' ? { model: input.model } : {}),
                baseInstructions: input.systemPrompt,
                developerInstructions: 'Return strictly valid JSON only. No tools, files, or network calls.',
            });
            // Require positive proof that zero-tool read-only & never-approve boundary actually held (P1-2).
            const sandboxType = typeof started?.sandbox === 'string'
                ? started.sandbox
                : started?.sandbox?.type;
            if ((sandboxType !== 'readOnly' && sandboxType !== 'read-only') || started?.approvalPolicy !== 'never') {
                throw new StewardJudgeError('permission-denied', turn.usage);
            }
            const threadId = started?.thread?.id;
            if (typeof threadId !== 'string' || !threadId) throw new StewardJudgeError('codex-thread-failed', turn.usage);
            turn.threadId = threadId;
            if (typeof started?.model === 'string' && started.model) turn.actualModel = started.model;

            // Fire turn/start and race cleanly with turnDone + timeout so early turn/completed never hangs (P2-9).
            turn.turnRequested = true;
            const startAck = this.request('turn/start', {
                threadId,
                input: [{ type: 'text', text: input.userPrompt }],
                environments: [],
                ...(input.model !== 'default' ? { model: input.model } : {}),
                ...(effectiveEffort !== 'default' ? { effort: effectiveEffort } : {}),
            });
            void startAck.then(res => {
                turn.startAcked = true;
                const ackTurnId = typeof res?.turn?.id === 'string'
                    ? res.turn.id
                    : typeof res?.id === 'string'
                        ? res.id
                        : null;
                if (ackTurnId) turn.turnId = ackTurnId;
            }).catch(err => {
                if (!turn.completed) {
                    this.failAndDestroy(err instanceof StewardJudgeError ? err.code : 'codex-rpc-error');
                }
            });
            const result = await turnDone;
            succeeded = true;
            return result;
        } catch (error) {
            if (error instanceof StewardJudgeError) throw error;
            throw new StewardJudgeError(error instanceof Error ? error.message : 'codex-failed', turn.usage);
        } finally {
            if (timeout) clearTimeout(timeout);
            input.signal.removeEventListener('abort', onAbort);
            if (turn.threadId) this.retireThread(turn.threadId);
            if (this.activeTurn === turn) this.activeTurn = null;
            this.busy = false;
            const canStayWarm = keepWarm
                && succeeded
                && !this.destroyed
                && turn.startAcked
                && this.child.exitCode === null
                && this.child.signalCode === null
                && Boolean(this.child.stdin?.writable);
            if (canStayWarm) {
                this.armIdleTimer();
            } else {
                await this.destroy();
            }
        }
    }

    async destroy(): Promise<void> {
        if (this.destroyPromise) return this.destroyPromise;
        this.destroyed = true;
        this.clearIdleTimer();
        // Reject any pending RPC or in-flight turn immediately on direct destroy/dispose.
        this.rejectInFlight('cancelled');
        process.removeListener('exit', this.onExitCleanup);

        this.destroyPromise = (async () => {
            this.lines.close();
            if (this.child.exitCode === null && this.child.signalCode === null) {
                this.child.kill();
                await new Promise<void>(resolve => {
                    if (this.child.exitCode !== null || this.child.signalCode !== null) {
                        resolve();
                        return;
                    }
                    const hardKill = setTimeout(() => this.child.kill('SIGKILL'), 1500);
                    hardKill.unref();
                    this.child.once('close', () => {
                        clearTimeout(hardKill);
                        resolve();
                    });
                });
            }
            await rm(this.workspace.root, { recursive: true, force: true }).catch(() => undefined);
            this.onDestroyed(this);
        })();
        return this.destroyPromise;
    }
}

class CodexWarmPool {
    private warmWorker: WarmCodexJudgeWorker | null = null;
    private warmSlotReserved = false;
    private readonly allWorkers = new Set<WarmCodexJudgeWorker>();
    private readonly pendingCreations = new Set<Promise<void>>();
    private disposed = false;

    async run(
        input: StewardJudgeRunInput,
        effectiveEffort: StewardEffort,
        binaries?: StewardJudgeBinaryConfig,
    ): Promise<StewardJudgeRunResult> {
        if (this.disposed || input.signal.aborted) throw new StewardJudgeError('cancelled');
        const sourceEnv = binaries?.env ?? process.env;
        const binary = binaries?.codexBinary ?? resolveCodexExecutablePath();
        const sourceCodexHome = binaries?.codexHome ?? resolveCodexHome({ env: sourceEnv });
        const authFingerprint = await computeCodexAuthFingerprint(sourceCodexHome, sourceEnv);
        if (this.disposed || input.signal.aborted) throw new StewardJudgeError('cancelled');

        const envKey = [
            sourceEnv.HAPPY_CODEX_PROXY_URL ?? '',
            sourceEnv.CODEX_PROXY_URL ?? '',
            sourceEnv.HTTPS_PROXY ?? '',
            sourceEnv.HTTP_PROXY ?? '',
            sourceEnv.ALL_PROXY ?? '',
            sourceEnv.OPENAI_BASE_URL ?? '',
        ].join('\0');
        const key = JSON.stringify([binary, sourceCodexHome, authFingerprint, input.model, effectiveEffort, binaries?.cwd ?? '', envKey]);

        if (this.warmWorker?.isReusable(key)) {
            return this.warmWorker.runTurn(input, effectiveEffort, !this.disposed);
        }

        // If an idle worker exists for a different model/config/auth generation, tear it down first.
        if (this.warmWorker && !this.warmWorker.busy) {
            const stale = this.warmWorker;
            this.warmWorker = null;
            void stale.destroy();
        }

        // Atomically reserve the single warm slot synchronously before awaiting worker creation.
        const reservedSlot = !this.disposed && !this.warmWorker && !this.warmSlotReserved;
        if (reservedSlot) this.warmSlotReserved = true;

        let worker: WarmCodexJudgeWorker | null = null;
        let creationDone!: () => void;
        const creationTracker = new Promise<void>(resolve => { creationDone = resolve; });
        this.pendingCreations.add(creationTracker);
        try {
            worker = await WarmCodexJudgeWorker.create(
                key,
                binary,
                sourceCodexHome,
                sourceEnv,
                input.model,
                effectiveEffort,
                binaries?.cwd,
                destroyed => {
                    if (this.warmWorker === destroyed) this.warmWorker = null;
                    this.allWorkers.delete(destroyed);
                },
            );
            this.allWorkers.add(worker);
            if (this.disposed || input.signal.aborted) {
                await worker.destroy();
                throw new StewardJudgeError('cancelled');
            }
            if (reservedSlot && !this.warmWorker) {
                this.warmWorker = worker;
            }
        } finally {
            if (reservedSlot) this.warmSlotReserved = false;
            this.pendingCreations.delete(creationTracker);
            creationDone();
        }

        const promoted = this.warmWorker === worker;
        return worker.runTurn(input, effectiveEffort, promoted && !this.disposed);
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        this.warmWorker = null;
        while (this.pendingCreations.size > 0 || this.allWorkers.size > 0) {
            const workers = [...this.allWorkers];
            const creations = [...this.pendingCreations];
            await Promise.allSettled([
                ...workers.map(worker => worker.destroy()),
                ...creations,
            ]);
        }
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
        ...(input.model !== 'default' ? ['--model', input.model] : []),
        ...(input.effort !== 'default' ? ['--effort', input.effort] : []),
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

// AGY runs two local checks and boots an isolated profile before inference.
// Slow calls leave the inline RPC path while the model continues to run.
const AGY_TIMEOUT_MS = 90_000;
const AGY_JUDGE = 'paws-steward-judge';
const AGY_SETTINGS = JSON.stringify({
    toolPermission: 'strict',
    allowNonWorkspaceAccess: false,
    permissions: { deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'mcp(*)', 'search_web(*)'] },
});

// macOS resolves the default keychain relative to HOME. Preserve access through
// Security.framework only for the user's standard login keychain. Never copy
// keychain data, change the default, export a secret or link the whole Library.
export async function linkAgyLoginKeychain(root: string, home: string, nativeDefault: string) {
    const relative = 'Library/Keychains/login.keychain-db';
    const login = join(home, relative);
    if (nativeDefault !== login) return;
    const info = await lstat(login);
    if (!info.isFile() || info.uid !== process.getuid?.()) return;
    await mkdir(join(root, 'Library', 'Keychains'), { recursive: true, mode: 0o700 });
    await symlink(login, join(root, relative));
}

// AGY headless stores local conversations even for print. Run in a disposable
// profile, with only the existing native login and a custom tool-free agent.
async function runAgyJudge(
    input: StewardJudgeRunInput,
    effectiveEffort: StewardEffort,
    binaries?: StewardJudgeBinaryConfig,
    agyVerifiedCache?: Set<string>,
): Promise<StewardJudgeRunResult> {
    if (input.signal.aborted) throw new StewardJudgeError('cancelled');
    const source = binaries?.env ?? process.env;
    const home = source.HOME || homedir();
    const binary = binaries?.agyBinary ?? await resolveExecutable('agy', source.PATH, [join(home, '.local/bin/agy')]);
    if (!binary) throw new StewardJudgeError('agy-unavailable');
    const binaryStat = await stat(binary).catch(() => null);
    const binarySig = binaryStat ? `${binary}\0${binaryStat.mtimeMs}\0${binaryStat.size}\0${AGY_JUDGE}` : null;
    const root = await mkdtemp(join(tmpdir(), 'paws-steward-agy-'));
    const data = join(root, '.gemini', 'antigravity-cli');
    const config = join(root, '.gemini', 'config');
    const cwd = join(root, 'work');
    const env: NodeJS.ProcessEnv = {
        HOME: root, USERPROFILE: root, TMPDIR: root, JETSKI_APP_DATA_DIR: data, AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    };
    for (const key of ['PATH', 'LANG', 'SystemRoot', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY',
        'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
        if (source[key]) env[key] = source[key];
    }
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const timings: Record<string, number> = {};
    const deadline = AbortSignal.timeout(input.timeoutMs ?? AGY_TIMEOUT_MS);
    const signal = AbortSignal.any([deadline, input.signal]);
    try {
        await mkdir(cwd, { mode: 0o700 });
        await mkdir(data, { recursive: true, mode: 0o700 });
        await mkdir(join(config, 'agents'), { recursive: true, mode: 0o700 });
        await writeFile(join(config, 'agents', AGY_JUDGE + '.md'), [
            '---', 'name: ' + AGY_JUDGE, 'description: Private single-turn classifier',
            'excludeDefaultComponents: true', 'tools: []', '---', input.systemPrompt,
        ].join('\n'), { mode: 0o600 });
        const deny = process.platform === 'win32' ? 'echo {"decision":"deny"}' : `echo '{"decision":"deny"}'`;
        await writeFile(join(config, 'hooks.json'), JSON.stringify({
            steward: { PreToolUse: [{ matcher: '.*', hooks: [{ command: deny }] }] },
        }), { mode: 0o600 });
        // excludeDefaultComponents was introduced in 1.2.1. Older CLIs can
        // ignore the field and expose built-ins despite an empty tools list.
        // Cache the binary version + custom-agent recognition proof per binary mtime/size so
        // repeated turns skip 3-4s of redundant cold discovery while still verifying init every run.
        const execute = promisify(execFile);
        const options = { env, cwd, signal, killSignal: 'SIGKILL' as const, maxBuffer: MAX_OUTPUT_BYTES };
        const cacheHit = Boolean(binarySig && agyVerifiedCache?.has(binarySig));
        if (!cacheHit) {
            const version = (await execute(binary, ['--version'], options)).stdout.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
            timings.versionMs = elapsed();
            const [major, minor, patch] = version?.slice(1).map(Number) ?? [];
            if (!version || major < 1 || (major === 1 && (minor < 2 || (minor === 2 && patch < 1)))) {
                throw new StewardJudgeError('permission-denied');
            }
            // An unknown --agent can silently fall back to the built-in agent.
            const check = await execute(binary, ['agents'], options);
            timings.discoveryMs = elapsed();
            if (!check.stdout.split(/\r?\n/).some(line => line.trim() === AGY_JUDGE)) {
                throw new StewardJudgeError('permission-denied');
            }
            if (binarySig) agyVerifiedCache?.add(binarySig);
        } else {
            timings.discoveryCached = 1;
        }
        if (signal.aborted) throw new StewardJudgeError('cancelled');
        // Discovery is local and does not need the login. Copy it only for the single turn.
        const login = 'antigravity-oauth-token';
        try {
            await copyFile(join(source.JETSKI_APP_DATA_DIR || join(home, '.gemini', 'antigravity-cli'), login), join(data, login));
        } catch (error) {
            // Native keychain logins don't necessarily have a file fallback.
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            if (process.platform === 'darwin' && home === homedir()) {
                const native = await execute('/usr/bin/security', ['default-keychain', '-d', 'user'], {
                    ...options, env: { HOME: home },
                }).catch(() => null);
                if (native) await linkAgyLoginKeychain(root, home, native.stdout.trim().replace(/^"|"$/g, ''));
            }
        }
        if (signal.aborted) throw new StewardJudgeError('cancelled');
        timings.spawnMs = elapsed();
        const child = crossSpawn(binary, [
            '--agent', AGY_JUDGE, '--settings', AGY_SETTINGS, '--disable-slash-commands',
            '--input-format', 'stream-json', '--output-format', 'stream-json',
            ...(input.model !== 'default' ? ['--model', input.model] : []),
            ...(effectiveEffort !== 'default' ? ['--effort', effectiveEffort] : []),
        ], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
        return await new Promise<StewardJudgeRunResult>((resolve, reject) => {
            let initialized = false;
            let initializedModel: string | undefined;
            let result: StewardJudgeRunResult | undefined;
            let error: StewardJudgeError | undefined;
            let bytes = 0;
            const fail = (code: string) => {
                error ??= new StewardJudgeError(code, result?.usage);
                child.kill('SIGKILL');
            };
            const abort = () => fail('cancelled');
            signal.addEventListener('abort', abort, { once: true });
            child.on('error', () => fail('agy-unavailable'));
            child.stdin!.on('error', () => fail('agy-disconnected'));
            child.stderr!.resume();
            child.stdout!.on('data', chunk => {
                bytes += chunk.length;
                if (bytes > MAX_OUTPUT_BYTES) fail('output-limit');
            });
            const lines = createInterface({ input: child.stdout! });
            lines.on('line', line => {
                if (error || !line.trim()) return;
                try {
                    const event = JSON.parse(line);
                    if (result) return fail('agy-failed');
                    if (!initialized) {
                        // v1.5.21 init.tools enumerates the CLI registry, even for
                        // custom agents. Bind the exact profile and enforce its policy.
                        if (event.event === 'result' && event.result?.status === 'ERROR') {
                            return fail(/authentication|not logged in|sign in/i.test(event.result.error ?? '')
                                ? 'agy-login-unavailable' : 'agy-unavailable');
                        }
                        if (event.event !== 'init' || event.init?.agent !== AGY_JUDGE
                            || event.init?.permission_mode !== 'strict'
                            || (input.model !== 'default' && event.init.model !== input.model)) return fail('permission-denied');
                        initialized = true;
                        timings.initMs = elapsed();
                        initializedModel = typeof event.init.model === 'string' ? event.init.model : undefined;
                    } else if (event.event === 'step_update') {
                        if (event.step_update?.step_type === 'user_input') timings.inputMs ??= elapsed();
                        if (event.step_update?.step_type === 'agent_response') timings.responseMs ??= elapsed();
                        if (!['user_input', 'agent_response', 'checkpoint'].includes(event.step_update?.step_type)) {
                            return fail('tool-request-denied');
                        }
                    } else if (event.event === 'result') {
                        timings.resultMs = elapsed();
                        const output = event.result;
                        if (output?.status !== 'SUCCESS' || output.num_turns !== 1 || typeof output.response !== 'string'
                            || !output.response.trim()) return fail('agy-failed');
                        const usage = output.usage;
                        result = {
                            text: output.response.trim(),
                            actualModel: typeof output.model === 'string' ? output.model : initializedModel ?? input.model,
                            usage: {
                                inputTokens: finiteInt(usage?.input_tokens),
                                cachedInputTokens: finiteInt(usage?.cache_read_tokens),
                                outputTokens: finiteInt(usage?.output_tokens),
                                reported: finiteInt(usage?.input_tokens) !== null || finiteInt(usage?.output_tokens) !== null,
                            },
                        };
                    } else fail('tool-request-denied');
                } catch { fail('agy-failed'); }
            });
            child.once('close', code => {
                signal.removeEventListener('abort', abort);
                lines.close();
                if (error || !result || code !== 0) reject(error ?? new StewardJudgeError('agy-failed'));
                else resolve(result);
            });
            if (signal.aborted) return abort();
            child.stdin!.end(JSON.stringify({ event: 'user', message: { content: input.userPrompt } }) + '\n');
        });
    } catch (error) {
        if (input.signal.aborted) throw new StewardJudgeError('cancelled');
        if (deadline.aborted) throw new StewardJudgeError('timeout');
        if (error instanceof StewardJudgeError) throw error;
        throw new StewardJudgeError('agy-unavailable');
    } finally {
        logger.debug('[Steward] AGY elapsed milestones', {
            ...timings, totalMs: elapsed(), timedOut: deadline.aborted, cancelled: input.signal.aborted,
        });
        await rm(root, { recursive: true, force: true });
    }
}

export function createStewardJudgeRunner(binaries?: StewardJudgeBinaryConfig): StewardJudgeExecutor {
    const codexPool = new CodexWarmPool();
    const agyVerifiedCache = new Set<string>();
    const unsupportedLowEffortModels = new Set<string>();
    const runner: StewardJudgeExecutor = async (input: StewardJudgeRunInput) => {
        if (/^[-\s]|[\x00-\x1f]/.test(input.model)) throw new StewardJudgeError('invalid-model');
        if (input.engine === 'claude') {
            return runClaudeJudge(input, binaries);
        }
        const modelKey = `${input.engine}:${input.model}`;
        const implicitLow = input.effort === 'default' && !unsupportedLowEffortModels.has(modelKey);
        const effectiveEffort = implicitLow
            ? resolveEffectiveJudgeEffort(input.engine, input.effort)
            : input.effort;
        try {
            if (input.engine === 'antigravity') {
                return await runAgyJudge(input, effectiveEffort, binaries, agyVerifiedCache);
            }
            return await codexPool.run(input, effectiveEffort, binaries);
        } catch (error) {
            // Some Codex/AGY model catalogs do not accept --effort low / effort: "low".
            // When 'low' was chosen implicitly for 'default', remember and retry once with native 'default'.
            const retryableCodes = input.engine === 'antigravity'
                ? new Set(['agy-failed', 'agy-unavailable'])
                : new Set(['codex-rpc-error', 'codex-turn-failed']);
            if (
                implicitLow
                && effectiveEffort !== 'default'
                && !input.signal.aborted
                && error instanceof StewardJudgeError
                && retryableCodes.has(error.code)
            ) {
                unsupportedLowEffortModels.add(modelKey);
                if (input.engine === 'antigravity') {
                    return runAgyJudge(input, 'default', binaries, agyVerifiedCache);
                }
                return codexPool.run(input, 'default', binaries);
            }
            throw error;
        }
    };
    runner.dispose = async () => {
        agyVerifiedCache.clear();
        unsupportedLowEffortModels.clear();
        await codexPool.dispose();
    };
    return runner;
}
