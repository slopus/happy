import { describe, expect, it, vi } from 'vitest';
import { readClaudeQuota, readCodexQuota } from './localAiQuota';

const login = { email: 'Lee@Example.com', organization: 'Example', subscriptionType: 'Claude Max', apiProvider: 'firstParty' as const };
const status = { authMethod: 'claude.ai', email: 'Lee@Example.com', orgName: 'Example', planTier: 'max_20x' };
// Claude Code 2.1.355 get_usage({ skipBehaviors: true }), 2026-12-23.
const usage = {
    subscription_type: 'max',
    rate_limits_available: true,
    rate_limits: {
        five_hour: { utilization: 19, utilization_precise: 18.9, resets_at: '2026-12-23T09:40:00.000Z' },
        seven_day: { utilization: 5, resets_at: '2026-12-25T09:00:00.000Z' },
        seven_day_opus: null,
        seven_day_breakdown: {
            as_of: '2026-12-23T08:00:00Z',
            rows: [
                { key: 'claude_code', display_name: 'Claude Code', percent: 98, percent_of_limit: 5 },
                { key: 'chat', display_name: 'Chats', percent: 2, percent_of_limit: 0 },
                { key: 'Not a key', percent: 1 },
                { key: 'other', percent: 'x' },
            ],
        },
    },
};

function claude(overrides: { account?: unknown; usage?: unknown; hang?: boolean } = {}) {
    const close = vi.fn();
    const opened: Record<string, string>[] = [];
    const open = vi.fn((env: Record<string, string>) => {
        opened.push(env);
        return {
            accountInfo: () => overrides.hang ? new Promise(() => {}) : Promise.resolve(overrides.account ?? login),
            readUsage: async () => overrides.usage ?? usage,
            close,
        };
    });
    return { open, opened, close, readAuthStatus: vi.fn(async (): Promise<unknown> => status) };
}

describe('readClaudeQuota (aplus specs/member-ai-quota R2·R3·R9)', () => {
    it('reads the stored login account, plan, limits and what this week went to', async () => {
        const deps = claude();
        expect(await readClaudeQuota({ ...deps, env: {} })).toEqual({
            provider: 'anthropic',
            accountEmail: 'lee@example.com',
            planTier: 'claude:max_20x',
            fiveHour: { usedPercent: 19, resetsAt: Date.parse('2026-12-23T09:40:00Z') },
            weekly: { usedPercent: 5, resetsAt: Date.parse('2026-12-25T09:00:00Z') },
            weeklyShares: [{ key: 'claude_code', percent: 98 }, { key: 'chat', percent: 2 }],
        });
        expect(deps.close).toHaveBeenCalledOnce();
    });

    it('asks about the login on this PC, not a key or token in the daemon environment', async () => {
        const deps = claude();
        await readClaudeQuota({ ...deps, env: { PATH: '/bin', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://x', CLAUDE_CODE_OAUTH_TOKEN: 't', HAPPY_AI_AUTH_SOURCE: 'org-bundle',
            // A daemon restarted from inside a conversation inherits this; Claude Code then ignores the stored login.
            CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1' } });
        expect(deps.opened[0]).toEqual({ PATH: '/bin', DISABLE_AUTOUPDATER: '1' });
        expect(deps.readAuthStatus).toHaveBeenCalledWith(deps.opened[0]);
    });

    it('still reports the limits when the weekly breakdown is gone', async () => {
        const deps = claude({ usage: { ...usage, rate_limits: { five_hour: usage.rate_limits.five_hour } } });
        expect(await readClaudeQuota({ ...deps, env: {} })).toMatchObject({ fiveHour: { usedPercent: 19 }, weekly: null, weeklyShares: [] });
    });

    it('reports nothing without a subscription login or without limits, and always ends the process', async () => {
        for (const deps of [
            claude({ account: { apiKeySource: 'ANTHROPIC_API_KEY', email: 'a@b.co' } }),
            claude({ account: { ...login, email: undefined } }),
            claude({ usage: { rate_limits_available: false } }),
            claude({ usage: { rate_limits_available: true, rate_limits: {} } }),
        ]) {
            expect(await readClaudeQuota({ ...deps, env: {} })).toBeNull();
            expect(deps.close).toHaveBeenCalledOnce();
        }
    });

    it('gives up on a Claude Code that does not answer', async () => {
        const deps = claude({ hang: true });
        await expect(readClaudeQuota({ ...deps, env: {}, timeoutMs: 10 })).rejects.toThrow('did not answer');
        expect(deps.close).toHaveBeenCalledOnce();
    });
});

function codex(answers: Record<string, unknown>) {
    const close = vi.fn(async () => {});
    const requests: Array<[string, unknown]> = [];
    const connect = vi.fn(async () => ({
        request: async (method: string, params: unknown) => { requests.push([method, params]); return answers[method]; },
        onNotification: () => () => {}, deniedRequests: () => 0, close,
    }));
    return { connect, close, requests, locate: (): string | null => '/usr/local/bin/codex' };
}

describe('readCodexQuota', () => {
    const answers = {
        'account/read': { account: { type: 'chatgpt', email: 'Lee@Example.com', planType: 'plus' } },
        'account/rateLimits/read': { rateLimits: { primary: { usedPercent: 83, windowDurationMins: 10080, resetsAt: 1_766_800_000 }, secondary: null } },
    };

    it('reads the ChatGPT account, plan and limits without starting a conversation', async () => {
        const deps = codex(answers);
        expect(await readCodexQuota({ ...deps, env: { PATH: '/bin', OPENAI_API_KEY: 'k' }, cwd: '/tmp' })).toEqual({
            provider: 'openai', accountEmail: 'lee@example.com', planTier: 'chatgpt:plus',
            fiveHour: null, weekly: { usedPercent: 83, resetsAt: 1_766_800_000_000 }, weeklyShares: [],
        });
        expect(deps.connect).toHaveBeenCalledWith({ command: '/usr/local/bin/codex', args: ['app-server'], env: { PATH: '/bin' } }, '/tmp');
        expect(deps.requests.map(([method]) => method)).toEqual(['account/read', 'account/rateLimits/read']);
        expect(deps.close).toHaveBeenCalledOnce();
    });

    it('reports nothing for an API key login, and starts nothing without Codex', async () => {
        const apiKey = codex({ ...answers, 'account/read': { account: { type: 'apiKey' } } });
        expect(await readCodexQuota({ ...apiKey, env: {}, cwd: '/tmp' })).toBeNull();
        expect(apiKey.requests.map(([method]) => method)).toEqual(['account/read']);
        expect(apiKey.close).toHaveBeenCalledOnce();

        const absent = codex(answers);
        expect(await readCodexQuota({ ...absent, locate: () => null, env: {}, cwd: '/tmp' })).toBeNull();
        expect(absent.connect).not.toHaveBeenCalled();
    });
});
