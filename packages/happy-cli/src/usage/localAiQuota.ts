/**
 * What is left of the Claude and ChatGPT subscriptions this PC is signed in to (aplus specs/member-ai-quota).
 *
 * The official tools already state it for their own `/usage` and `/status` screens. Both are asked without sending a
 * message, so no plan usage is spent and no conversation is left behind. The limits are shared with the chat apps:
 * they move even for a member who only chats, except for ChatGPT text chats on Instant, which OpenAI does not count.
 *
 * Only the login stored on this PC counts. Keys and tokens in the daemon's environment are not passed on, so an
 * organization account or an API key is never read in its place.
 */
import type { AccountInfo } from '@anthropic-ai/claude-agent-sdk';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { UsageRateLimitWindowV1 } from '@slopus/happy-wire';
import { runClaudeAuthStatus } from '@/claude/aiPlanTierObservation';
import { resolveExplicitClaudeExecutable } from '@/claude/sdk/query';
import { CLAUDE_AUTH_OVERRIDE_ENV_KEYS } from '@/claude/utils/claudeAuthOverrideEnv';
import { windowsFromGetUsage } from '@/claude/utils/usageLimits';
import { usageReaderOf } from '@/claude/utils/usageLimitsCollector';
import { findCodexOnPath } from '@/codex/codexSelfUpdate';
import { spawnCodexSideAppServer } from '@/codex/codexSideQuestion';
import { configuration } from '@/configuration';
import { sanitizeChildEnv } from '@/utils/childEnv';
import { claudeAccountEmail, claudePlanTier, codexAccountEmail, codexPlanTier } from './aiPlanTier';
import { claudeRateLimits, codexRateLimits } from './aiRateLimits';

export type LocalAiQuota = {
    provider: 'anthropic' | 'openai';
    accountEmail: string;
    planTier: string | null;
    fiveHour: UsageRateLimitWindowV1 | null;
    weekly: UsageRateLimitWindowV1 | null;
    /** Where this week's usage went, in percent (`chat`, `claude_code`, …). Claude only. */
    weeklyShares: { key: string; percent: number }[];
};

/** A first start on Windows can wait for the antivirus. */
const CLAUDE_TIMEOUT_MS = 60_000;
/** The last Claude key makes Claude Code ignore the stored login: a host program signs it in instead. */
const AUTH_OVERRIDE_ENV_KEYS = new Set<string>([...CLAUDE_AUTH_OVERRIDE_ENV_KEYS, 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
    'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_ACCESS_TOKEN']);

function storedLoginEnv(env: NodeJS.ProcessEnv): Record<string, string> {
    return Object.fromEntries(Object.entries(sanitizeChildEnv(env)).filter(([key]) => !AUTH_OVERRIDE_ENV_KEYS.has(key.toUpperCase())));
}

type ClaudeStatusProcess = {
    accountInfo(): Promise<unknown>;
    /** `get_usage`; null on an SDK without it. */
    readUsage: (() => Promise<unknown>) | null;
    close(): void;
};

/** Claude Code with an input that never gets a message: it answers control requests and nothing else. */
function openClaudeStatus(env: Record<string, string>): ClaudeStatusProcess {
    const abortController = new AbortController();
    async function* noMessages(): AsyncGenerator<never> {
        await new Promise<void>((resolve) => abortController.signal.addEventListener('abort', () => resolve(), { once: true }));
    }
    const status = query({
        prompt: noMessages(),
        options: {
            pathToClaudeCodeExecutable: resolveExplicitClaudeExecutable(),
            cwd: configuration.happyHomeDir,
            env,
            abortController,
            persistSession: false,
            // No user hooks, plugins, MCP servers or tools start for a status read.
            settingSources: [],
            strictMcpConfig: true,
            tools: [],
        },
    });
    return {
        accountInfo: () => status.accountInfo(),
        readUsage: usageReaderOf(status),
        close: () => { abortController.abort(); status.close(); },
    };
}

function weeklyShares(rateLimits: Record<string, unknown>): LocalAiQuota['weeklyShares'] {
    const rows = (rateLimits.seven_day_breakdown as { rows?: unknown } | null | undefined)?.rows;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: { key?: unknown; percent?: unknown } | null) =>
        typeof row?.key === 'string' && /^[a-z0-9_]{1,40}$/.test(row.key) && typeof row.percent === 'number' && row.percent >= 0 && row.percent <= 100
            ? [{ key: row.key, percent: row.percent }] : []).slice(0, 10);
}

export async function readClaudeQuota(deps: {
    open?: (env: Record<string, string>) => ClaudeStatusProcess;
    readAuthStatus?: (env: Record<string, string>) => Promise<unknown>;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
} = {}): Promise<LocalAiQuota | null> {
    const env = { ...storedLoginEnv(deps.env ?? process.env), DISABLE_AUTOUPDATER: '1' };
    const claude = (deps.open ?? openClaudeStatus)(env);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Claude Code did not answer')), deps.timeoutMs ?? CLAUDE_TIMEOUT_MS);
    });
    const read = async (): Promise<LocalAiQuota | null> => {
        const account = await claude.accountInfo() as AccountInfo;
        const accountEmail = claudeAccountEmail({ account, env });
        if (!accountEmail || !claude.readUsage) return null;
        const usage = await claude.readUsage() as { rate_limits_available?: unknown; rate_limits?: unknown } | null;
        if (usage?.rate_limits_available !== true || !usage.rate_limits || typeof usage.rate_limits !== 'object') return null;
        const rateLimits = usage.rate_limits as Record<string, unknown>;
        const windows = claudeRateLimits({ capturedAt: Date.now(), windows: windowsFromGetUsage(rateLimits) });
        if (!windows) return null;
        const authStatus = await (deps.readAuthStatus ?? (async childEnv => JSON.parse(await runClaudeAuthStatus(childEnv)) as unknown))(env).catch(() => null);
        return { provider: 'anthropic', accountEmail, planTier: claudePlanTier({ account, authStatus, env }),
            fiveHour: windows.fiveHour ?? null, weekly: windows.weekly ?? null, weeklyShares: weeklyShares(rateLimits) };
    };
    try {
        return await Promise.race([read(), deadline]);
    } finally {
        clearTimeout(timer);
        claude.close();
    }
}

export async function readCodexQuota(deps: {
    locate?: (env: NodeJS.ProcessEnv) => string | null;
    connect?: typeof spawnCodexSideAppServer;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
} = {}): Promise<LocalAiQuota | null> {
    const env = storedLoginEnv(deps.env ?? process.env);
    const command = (deps.locate ?? (childEnv => findCodexOnPath(childEnv)?.file ?? null))(env);
    if (!command) return null;
    const codex = await (deps.connect ?? spawnCodexSideAppServer)({ command, args: ['app-server'], env }, deps.cwd ?? configuration.happyHomeDir);
    try {
        const { account } = await codex.request('account/read', {}) as { account?: unknown };
        const accountEmail = codexAccountEmail(account);
        if (!accountEmail) return null;
        const { rateLimits } = await codex.request('account/rateLimits/read', { excludeResetCreditDetails: true }) as { rateLimits?: unknown };
        const windows = codexRateLimits(rateLimits);
        return windows && { provider: 'openai', accountEmail, planTier: codexPlanTier(account),
            fiveHour: windows.fiveHour ?? null, weekly: windows.weekly ?? null, weeklyShares: [] };
    } finally {
        await codex.close();
    }
}
