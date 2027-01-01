/**
 * The plan tier of the login a run spent, as the usage ledger names it
 * (`<family>:<tier>`: `claude:max_20x`, `chatgpt:plus`).
 *
 * aplus-dev-studio `packages/web-ui/server/aiPlanTier.ts` validates the shape and
 * downgrades anything else to NULL; this side only decides **whether** the CLI
 * stated a plan for the login the run actually used (aplus
 * specs/org-member-ai-plan-usage P2·P3).
 *
 * Pure on purpose: the run hands in what Claude Code / Codex reported. No
 * credential store is read here — the official CLIs already decided the tier.
 *
 * ## Not guessing is the point
 *
 * A machine can hold one login while a run spends another (a setup-token or a
 * pinned personal OAuth token in the child's environment, an API key). Reporting
 * the machine login's plan for such a run names somebody else's subscription,
 * so every doubt reports nothing.
 */
import type { AccountInfo } from '@anthropic-ai/claude-agent-sdk';
import type { ProviderUsageEventV1, UsageRateLimitsV1 } from '@slopus/happy-wire';
import { CLAUDE_AUTH_OVERRIDE_ENV_KEYS } from '@/claude/utils/claudeAuthOverrideEnv';

/** What a session's usage events are stamped with, per provider. */
export type AiPlanTierSource = {
    current(provider: ProviderUsageEventV1['provider']): string | null;
    accountQuota?(provider: ProviderUsageEventV1['provider']): {
        accountEmail: string; rateLimits: UsageRateLimitsV1;
    } | null;
};

const TIER = /^[a-z0-9_]{1,40}$/;

/** Claude Code 2.1.355 names the subscription for display (`Claude Max`); older ones give the plan id (`max`). */
function claudeSubscription(account: AccountInfo): string | null {
    const reported = account.subscriptionType?.trim() ?? '';
    const subscription = /^Claude (Pro|Max|Team|Enterprise)$/.exec(reported)?.[1].toLowerCase() ?? reported;
    return TIER.test(subscription) ? subscription : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The Max multiplier from `claude auth status --json` (Claude Code ≥ 2.1.319
 * reports `planTier`), accepted only when that status describes the very login
 * the run reported — `auth status` reads the machine's store, not the run.
 */
function maxMultiplier(account: AccountInfo, status: unknown): 'max_5x' | 'max_20x' | null {
    if (!isObject(status) || status.authMethod !== 'claude.ai') return null;
    if (status.email !== account.email) return null;
    if ((status.orgName ?? '') !== (account.organization ?? '')) return null;
    return status.planTier === 'max_5x' || status.planTier === 'max_20x' ? status.planTier : null;
}

/**
 * Whether the run is spending the machine's stored claude.ai login — the one
 * condition both the plan and the account email hang on. When the environment
 * routes or authenticates Claude elsewhere, the stored login's identity says
 * nothing about the run.
 */
function spendsStoredClaudeAiLogin(
    account: AccountInfo | undefined,
    env: Record<string, string | undefined> | undefined,
): account is AccountInfo {
    if (!account) return false;
    // accountInfo() names the stored login even when the env sends requests elsewhere
    // (src/claude/aiAuthObservation.ts) — that login is not what this run spends.
    if (CLAUDE_AUTH_OVERRIDE_ENV_KEYS.some((key) => env?.[key])) return false;
    if (account.apiProvider !== undefined && account.apiProvider !== 'firstParty') return false;
    // Only a stored claude.ai login carries a subscription. A token from the environment
    // (setup-token, pinned personal OAuth) or an API key does not say whose plan pays.
    if (account.tokenSource !== undefined && account.tokenSource !== 'claude.ai') return false;
    if (account.apiKeySource !== undefined && account.apiKeySource !== 'none') return false;
    return true;
}

/**
 * `account` is the live run's `accountInfo()`; `authStatus` the parsed
 * `claude auth status --json`, when one was read; `env` the environment the
 * run's Claude child was spawned with.
 */
export function claudePlanTier(input: {
    account: AccountInfo | undefined;
    authStatus?: unknown;
    env?: Record<string, string | undefined>;
}): string | null {
    const { account } = input;
    if (!spendsStoredClaudeAiLogin(account, input.env)) return null;
    const subscription = claudeSubscription(account);
    if (!subscription) return null;
    if (subscription !== 'max') return `claude:${subscription}`;
    return `claude:${maxMultiplier(account, input.authStatus) ?? 'max'}`;
}

/**
 * P15 — the sign-in email of the login the run spends, under exactly the same
 * doubts as `claudePlanTier`. Reporting an email for a run that paid another
 * way would post somebody else's address to the organization's admin screen.
 */
export function claudeAccountEmail(input: {
    account: AccountInfo | undefined;
    env?: Record<string, string | undefined>;
}): string | null {
    const { account } = input;
    if (!spendsStoredClaudeAiLogin(account, input.env)) return null;
    return loginEmail(account.email);
}

/** `account` from Codex app-server `account/read` (`Account` in its v2 protocol). */
export function codexPlanTier(account: unknown): string | null {
    if (!isObject(account) || account.type !== 'chatgpt') return null;
    const plan = typeof account.planType === 'string' ? account.planType.trim() : '';
    if (!plan || plan === 'unknown' || !TIER.test(plan)) return null;
    return `chatgpt:${plan}`;
}

/** Codex app-server's first-party ChatGPT login, not an API key or a proxy account. */
export function codexAccountEmail(account: unknown): string | null {
    return isObject(account) && account.type === 'chatgpt' ? loginEmail(account.email) : null;
}

function loginEmail(value: unknown): string | null {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        && !email.endsWith('@token.local') && !email.endsWith('@setup-token.local') ? email : null;
}
