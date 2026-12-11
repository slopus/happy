import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    collectAntigravityUsage,
    isAntigravityUsageSupportedVersion,
    parseAntigravityUsageStdout,
    resetAntigravityUsageCachesForTest,
} from './antigravityUsage';
import {
    collectClaudeUsage,
    formatClaudePlanType,
    parseClaudeCredentialsJson,
    parseClaudeOAuthUsageResponse,
    parseRetryAfterMs,
    shouldBypassProxyForHost,
} from './claudeUsage';
import {
    buildCodexAccountWindowsFromUsage,
    collectCodexProviderUsage,
    extractCodexWindowsFromRateLimits,
    isAccountLevelCodexRateLimit,
    readLocalCodexIdentityFingerprint,
} from './codexAgentUsage';
import {
    collectAgentUsagePatch,
    collectAgentUsageSnapshot,
    mergeAgentUsageBaselines,
    mergeAgentUsageSnapshots,
    mergeCodexProbeIntoAgentUsage,
} from './collectAgentUsage';
import type { CodexUsageSnapshot } from '@/codex/codexUsage';

describe('antigravityUsage', () => {
    beforeEach(() => {
        resetAntigravityUsageCachesForTest();
    });

    it('checks minimum supported agy CLI version >= 1.1.11 strictly per line', () => {
        expect(isAntigravityUsageSupportedVersion('1.1.10')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('1.01.11')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('1.2.0-001')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('1.1.11-rc.1')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('1.1.11-..')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('1.1.11')).toBe(true);
        expect(isAntigravityUsageSupportedVersion('agy 1.5.21')).toBe(true);
        expect(isAntigravityUsageSupportedVersion('1.5.21-rc.1')).toBe(true);
        expect(isAntigravityUsageSupportedVersion('v1.5.21 (build abc)')).toBe(true);
        expect(isAntigravityUsageSupportedVersion('agy 1.1.11.9')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('node runtime 22.1.0 warning')).toBe(false);
        expect(isAntigravityUsageSupportedVersion('unknown')).toBe(false);
    });

    it('parses real agy /usage JSON output into grouped windows including 0% and sentinel resets', () => {
        const now = 1_700_000_000_000;
        const stdout = [
            'some debug log',
            JSON.stringify({
                conversation_id: '',
                status: 'SUCCESS',
                num_turns: 0,
                command: {
                    name: 'usage',
                    data: {
                        groups: [
                            {
                                name: 'Gemini Models',
                                buckets: [
                                    {
                                        id: 'gemini-weekly',
                                        window: 'weekly',
                                        remaining_fraction: 0.8079,
                                        reset_time: '2026-12-16T15:48:43Z',
                                    },
                                    {
                                        id: 'gemini-5h',
                                        window: '5h',
                                        remaining_fraction: 0.96,
                                        reset_time: '2026-12-11T13:09:06Z',
                                    },
                                ],
                            },
                            {
                                name: 'Claude and GPT models',
                                buckets: [
                                    {
                                        id: '3p-weekly',
                                        window: 'weekly',
                                        remaining_fraction: 1,
                                        reset_time: '1970-01-01T00:00:00Z',
                                    },
                                    {
                                        id: '3p-disabled',
                                        window: '5h',
                                        remaining_fraction: 1,
                                        disabled: true,
                                    },
                                ],
                            },
                        ],
                    },
                },
            }),
        ].join('\n');

        const parsed = parseAntigravityUsageStdout(stdout, now);
        expect(parsed.ranModelTurn).toBe(false);
        expect(parsed.windows).toEqual([
            {
                id: 'gemini-weekly',
                group: 'Gemini',
                label: 'Gemini',
                windowMinutes: 10080,
                usedPercent: 19,
                resetsAt: Date.parse('2026-12-16T15:48:43Z'),
                observedAt: now,
            },
            {
                id: 'gemini-5h',
                group: 'Gemini',
                label: 'Gemini',
                windowMinutes: 300,
                usedPercent: 4,
                resetsAt: Date.parse('2026-12-11T13:09:06Z'),
                observedAt: now,
            },
            {
                id: '3p-weekly',
                group: 'Claude/GPT',
                label: 'Claude/GPT',
                windowMinutes: 10080,
                usedPercent: 0,
                resetsAt: null,
                observedAt: now,
            },
        ]);
    });

    it('rejects SUCCESS envelopes missing num_turns as unsafe', () => {
        const parsed = parseAntigravityUsageStdout(JSON.stringify({
            status: 'SUCCESS',
            command: { name: 'usage', data: { groups: [] } },
        }));
        expect(parsed.ranModelTurn).toBe(true);
        expect(parsed.windows).toBeNull();
    });

    it('persists unsafe binary hold across daemon restarts and deduplicates concurrent probes', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'paws-agy-hold-'));
        const storePath = join(tempDir, 'unsafe.json');
        try {
            let usageCalls = 0;
            let releaseFirst!: () => void;
            const gate = new Promise<void>((resolve) => {
                releaseFirst = resolve;
            });
            const execUnsafe = async (_cmd: string, args: readonly string[]) => {
                if (args[0] === '--version') return { stdout: '1.5.21\n', stderr: '' };
                usageCalls++;
                await gate;
                return {
                    stdout: JSON.stringify({
                        conversation_id: 'conv-123',
                        status: 'SUCCESS',
                        num_turns: 1,
                    }),
                    stderr: '',
                };
            };

            // Two concurrent probes for the exact same binaryKey MUST coalesce to one /usage invocation.
            const p1 = collectAntigravityUsage({
                command: '/fake/agy',
                binaryKey: '/fake/agy:100:500',
                unsafeStorePath: storePath,
                now: 1_700_000_000_000,
                execCommand: execUnsafe,
            });
            const p2 = collectAntigravityUsage({
                command: '/fake/agy',
                binaryKey: '/fake/agy:100:500',
                unsafeStorePath: storePath,
                now: 1_700_000_000_000,
                execCommand: execUnsafe,
            });
            releaseFirst();
            const [first, concurrent] = await Promise.all([p1, p2]);
            expect(first.status).toBe('unavailable');
            expect(first.errorCode).toBe('unsupported-version');
            expect(concurrent.errorCode).toBe('unsupported-version');
            expect(usageCalls).toBe(1);

            // Simulate daemon restart by clearing all in-memory caches: disk-persisted hold STILL blocks!
            resetAntigravityUsageCachesForTest();
            const afterRestart = await collectAntigravityUsage({
                command: '/fake/agy',
                binaryKey: '/fake/agy:100:500',
                unsafeStorePath: storePath,
                now: 1_700_000_010_000,
                execCommand: execUnsafe,
            });
            expect(afterRestart.status).toBe('unavailable');
            expect(afterRestart.errorCode).toBe('unsupported-version');
            expect(usageCalls).toBe(1);

            // Replacing the binary in-place (new mtime/size fingerprint) re-evaluates cleanly.
            const replaced = await collectAntigravityUsage({
                command: '/fake/agy',
                binaryKey: '/fake/agy:200:600',
                unsafeStorePath: storePath,
                now: 1_700_000_020_000,
                execCommand: async (_cmd, args) => {
                    if (args[0] === '--version') return { stdout: '1.6.0\n', stderr: '' };
                    usageCalls++;
                    return {
                        stdout: JSON.stringify({
                            conversation_id: '',
                            status: 'SUCCESS',
                            num_turns: 0,
                            command: {
                                name: 'usage',
                                data: {
                                    groups: [{
                                        name: 'Gemini Models',
                                        buckets: [{
                                            id: 'gemini-weekly',
                                            window: 'weekly',
                                            remaining_fraction: 1,
                                            reset_time: '1970-01-01T00:00:00Z',
                                        }],
                                    }],
                                },
                            },
                        }),
                        stderr: '',
                    };
                },
            });
            expect(usageCalls).toBe(2);
            expect(replaced.status).toBe('ok');
            expect(replaced.windows[0]?.usedPercent).toBe(0);
        } finally {
            await rm(tempDir, { recursive: true, force: true });
        }
    });

    it('reports empty-quota instead of ok when agy returns zero active windows', async () => {
        const result = await collectAntigravityUsage({
            command: '/fake/agy',
            binaryKey: '/fake/agy:300:700',
            now: 1_700_000_000_000,
            execCommand: async (_cmd, args) => {
                if (args[0] === '--version') return { stdout: '1.5.21\n', stderr: '' };
                return {
                    stdout: JSON.stringify({
                        conversation_id: '',
                        status: 'SUCCESS',
                        num_turns: 0,
                        command: { name: 'usage', data: { groups: [] } },
                    }),
                    stderr: '',
                };
            },
        });
        expect(result.status).toBe('unavailable');
        expect(result.errorCode).toBe('empty-quota');
        expect(result.windows).toEqual([]);
    });

    it('distinguishes auth failures from proxy and network failures', async () => {
        const authResult = await collectAntigravityUsage({
            command: '/fake/agy',
            binaryKey: '/fake/agy:auth',
            now: 1_700_000_000_000,
            execCommand: async (_cmd, args) => {
                if (args[0] === '--version') return { stdout: '1.5.21\n', stderr: '' };
                return {
                    stdout: JSON.stringify({ status: 'ERROR', error: 'User must sign in first' }),
                    stderr: '',
                };
            },
        });
        expect(authResult.status).toBe('unauthenticated');
        expect(authResult.errorCode).toBe('not-signed-in');

        const proxyResult = await collectAntigravityUsage({
            command: '/fake/agy',
            binaryKey: '/fake/agy:proxy',
            now: 1_700_000_000_000,
            execCommand: async (_cmd, args) => {
                if (args[0] === '--version') return { stdout: '1.5.21\n', stderr: '' };
                throw new Error('407 Proxy Authentication Required on HTTPS_PROXY');
            },
        });
        expect(proxyResult.status).toBe('error');
        expect(proxyResult.errorCode).toBe('proxy-error');
    });
});

describe('claudeUsage', () => {
    it('formats plan labels, parses OAuth credentials JSON, and handles NO_PROXY and Retry-After', () => {
        expect(formatClaudePlanType('max', 'default_claude_max_20x')).toBe('Max 20x');
        expect(formatClaudePlanType('pro', null)).toBe('Pro');
        const creds = parseClaudeCredentialsJson(JSON.stringify({
            claudeAiOauth: {
                accessToken: 'tok-123',
                subscriptionType: 'max',
                rateLimitTier: 'default_claude_max_5x',
            },
        }));
        expect(creds).toEqual({ accessToken: 'tok-123', planType: 'Max 5x' });

        expect(shouldBypassProxyForHost('api.anthropic.com', 'localhost,.anthropic.com', 443)).toBe(true);
        expect(shouldBypassProxyForHost('api.anthropic.com', 'api.anthropic.com:8080', 443)).toBe(false);
        expect(shouldBypassProxyForHost('api.anthropic.com', 'api.anthropic.com:443', 443)).toBe(true);
        expect(shouldBypassProxyForHost('api.anthropic.com', 'localhost,example.com', 443)).toBe(false);
        expect(shouldBypassProxyForHost('api.anthropic.com', '*', 443)).toBe(true);

        expect(parseRetryAfterMs('120', 1_000_000)).toBe(120_000);
        expect(parseRetryAfterMs('7200', 1_000_000)).toBe(7_200_000);
        expect(parseRetryAfterMs(new Date(1_060_000).toUTCString(), 1_000_000)).toBe(60_000);
    });

    it('parses five_hour, seven_day, and scoped model windows with observedAt', () => {
        const now = 1_700_000_000_000;
        const windows = parseClaudeOAuthUsageResponse({
            five_hour: { utilization: 24.4, resets_at: '2026-12-11T21:00:00Z' },
            seven_day: { utilization: 61.8, resets_at: '2026-12-16T00:00:00Z' },
            seven_day_sonnet: { utilization: 12, resets_at: '2026-12-16T00:00:00Z' },
        }, now);
        expect(windows).toEqual([
            { id: '5h', windowMinutes: 300, usedPercent: 24, resetsAt: Date.parse('2026-12-11T21:00:00Z'), observedAt: now },
            { id: 'weekly', windowMinutes: 10080, usedPercent: 62, resetsAt: Date.parse('2026-12-16T00:00:00Z'), observedAt: now },
            { id: 'sonnet-weekly', label: 'Sonnet', windowMinutes: 10080, usedPercent: 12, resetsAt: Date.parse('2026-12-16T00:00:00Z'), observedAt: now },
        ]);
    });

    it('prefers API key and custom gateway settings over stale OAuth credentials', async () => {
        const cleanSettings = { proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false };
        let fetched = false;
        const envApiKey = await collectClaudeUsage({
            now: 1_700_000_000_000,
            env: { ANTHROPIC_API_KEY: 'sk-ant-test' },
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'stale-oauth-token', planType: 'Pro' }),
            fetchUsage: async () => {
                fetched = true;
                return { status: 200, body: {} };
            },
        });
        expect(envApiKey.status).toBe('unavailable');
        expect(envApiKey.errorCode).toBe('api-key-mode');
        expect(fetched).toBe(false);

        const settingsGateway = await collectClaudeUsage({
            now: 1_700_000_000_000,
            env: {},
            isInstalled: async () => true,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: true }),
            readCredentials: async () => ({ accessToken: 'stale-oauth-token', planType: 'Pro' }),
            fetchUsage: async () => {
                fetched = true;
                return { status: 200, body: {} };
            },
        });
        expect(settingsGateway.status).toBe('unavailable');
        expect(settingsGateway.errorCode).toBe('api-key-mode');
        expect(fetched).toBe(false);
    });

    it('honors HAPPY_CLAUDE_USAGE_POLLING=false opt-out without reading credentials', async () => {
        let readCalled = false;
        const result = await collectClaudeUsage({
            now: 1_700_000_000_000,
            env: { HAPPY_CLAUDE_USAGE_POLLING: 'false' },
            isInstalled: async () => true,
            readCredentials: async () => {
                readCalled = true;
                return { accessToken: 'tok', planType: 'Pro' };
            },
        });
        expect(result.status).toBe('unavailable');
        expect(readCalled).toBe(false);
    });

    it('distinguishes 401 not-signed-in from 403 forbidden', async () => {
        const cleanSettings = { proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false };
        const forbidden = await collectClaudeUsage({
            now: 1_700_000_000_000,
            env: {},
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok', planType: 'Pro' }),
            fetchUsage: async () => ({ status: 403, body: {} }),
        });
        expect(forbidden.status).toBe('error');
        expect(forbidden.errorCode).toBe('forbidden');

        const unauthorized = await collectClaudeUsage({
            now: 1_700_000_000_000,
            env: {},
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok', planType: 'Pro' }),
            fetchUsage: async () => ({ status: 401, body: {} }),
        });
        expect(unauthorized.status).toBe('unauthenticated');
        expect(unauthorized.errorCode).toBe('not-signed-in');
    });

    it('preserves previous live windows as stale on 429 and suppresses repeat fetches until retryAt', async () => {
        const cleanSettings = { proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false };
        const t0 = 1_700_000_000_000;
        let fetchCount = 0;
        const okSnapshot = await collectClaudeUsage({
            now: t0,
            env: {},
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok', planType: 'Pro' }),
            fetchUsage: async () => {
                fetchCount++;
                return {
                    status: 200,
                    body: {
                        five_hour: { utilization: 15, resets_at: '2026-12-11T20:00:00Z' },
                        seven_day: { utilization: 42, resets_at: '2026-12-17T00:00:00Z' },
                    },
                };
            },
        });
        expect(okSnapshot.status).toBe('ok');
        expect(okSnapshot.windows).toHaveLength(2);

        // Next call hits 429 with Retry-After: 120s -> preserves previous windows as stale and records retryAt.
        const rateLimited = await collectClaudeUsage({
            now: t0 + 10_000,
            env: {},
            previous: okSnapshot,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok', planType: 'Pro' }),
            fetchUsage: async () => {
                fetchCount++;
                return { status: 429, body: {}, retryAfter: '120' };
            },
        });
        expect(fetchCount).toBe(2);
        expect(rateLimited.status).toBe('ok');
        expect(rateLimited.stale).toBe(true);
        expect(rateLimited.errorCode).toBe('rate-limited');
        expect(rateLimited.retryAt).toBe(t0 + 10_000 + 120_000);
        expect(rateLimited.windows).toHaveLength(2);

        // Call during cooldown for SAME account MUST NOT issue another HTTP request.
        const suppressed = await collectClaudeUsage({
            now: t0 + 30_000,
            env: {},
            previous: rateLimited,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok', planType: 'Pro' }),
            fetchUsage: async () => {
                fetchCount++;
                return { status: 200, body: {} };
            },
        });
        expect(fetchCount).toBe(2);
        expect(suppressed.stale).toBe(true);
        expect(suppressed.windows).toHaveLength(2);

        // Switching to Account B (same Pro plan, different access token) MUST NOT inherit A's cooldown or stale windows!
        const switchedAccountB = await collectClaudeUsage({
            now: t0 + 35_000,
            env: {},
            previous: rateLimited,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok-account-b', planType: 'Pro' }),
            fetchUsage: async () => {
                fetchCount++;
                return {
                    status: 200,
                    body: {
                        five_hour: { utilization: 8, resets_at: '2026-12-11T21:00:00Z' },
                    },
                };
            },
        });
        expect(fetchCount).toBe(3);
        expect(switchedAccountB.status).toBe('ok');
        expect(switchedAccountB.stale).toBe(false);
        expect(switchedAccountB.windows).toEqual([
            expect.objectContaining({ id: '5h', usedPercent: 8 }),
        ]);

        // Background keychain-deferred scan preserves prior valid OAuth snapshot instead of wiping it with not-signed-in.
        const bgDeferred = await collectClaudeUsage({
            now: t0 + 40_000,
            env: {},
            previous: switchedAccountB,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: null, planType: null, keychainDeferred: true }),
        });
        expect(bgDeferred.status).toBe('ok');
        expect(bgDeferred.windows).toEqual(switchedAccountB.windows);

        const bgDeferredCold = await collectClaudeUsage({
            now: t0 + 40_000,
            env: {},
            previous: null,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: null, planType: null, keychainDeferred: true }),
        });
        expect(bgDeferredCold.status).toBe('unavailable');
        expect(bgDeferredCold.errorCode).toBe('keychain-deferred');

        // Cold 429 (2h Retry-After, no prior windows) -> intervening background keychain-deferred scan
        // MUST preserve retryAt so a subsequent manual refresh 2s later does NOT hit the API again!
        let coldFetchCount = 0;
        const firstCold429 = await collectClaudeUsage({
            now: t0,
            env: {},
            previous: null,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok-cold', planType: 'Pro' }),
            fetchUsage: async () => {
                coldFetchCount++;
                return { status: 429, body: {}, retryAfter: '7200' };
            },
        });
        expect(coldFetchCount).toBe(1);
        expect(firstCold429.retryAt).toBe(t0 + 7_200_000);

        const bgDuring429 = await collectClaudeUsage({
            now: t0 + 1_000,
            env: {},
            previous: firstCold429,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: null, planType: null, keychainDeferred: true }),
        });
        expect(bgDuring429.retryAt).toBe(t0 + 7_200_000);

        const manualAfterBg = await collectClaudeUsage({
            now: t0 + 2_000,
            env: {},
            previous: bgDuring429,
            isInstalled: async () => true,
            readSettings: async () => cleanSettings,
            readCredentials: async () => ({ accessToken: 'tok-cold', planType: 'Pro' }),
            fetchUsage: async () => {
                coldFetchCount++;
                return { status: 200, body: {} };
            },
        });
        expect(coldFetchCount).toBe(1);
        expect(manualAfterBg.errorCode).toBe('rate-limited');
    });
});

describe('codexAgentUsage & atomic patch concurrency', () => {
    it('extracts account-level 5h + weekly windows and rejects model-specific limitId', () => {
        expect(isAccountLevelCodexRateLimit({ limitId: 'codex' })).toBe(true);
        expect(isAccountLevelCodexRateLimit({ limitId: null })).toBe(true);
        expect(isAccountLevelCodexRateLimit({ limitId: 'gpt-5.6-sol' })).toBe(false);

        const rejected = extractCodexWindowsFromRateLimits({
            limitId: 'gpt-5.6-sol',
            planType: 'pro',
            primary: { usedPercent: 90, windowDurationMins: 10080, resetsAt: 1797500000 },
        }, 5000);
        expect(rejected.windows).toEqual([]);

        const extracted = extractCodexWindowsFromRateLimits({
            limitId: 'codex',
            planType: 'pro',
            primary: { usedPercent: 22, windowDurationMins: 300, resetsAt: 1797000000 },
            secondary: { usedPercent: 56, windowDurationMins: 10080, resetsAt: 1797500000 },
        }, 5000);
        expect(extracted.planType).toBe('Pro');
        expect(extracted.windows).toEqual([
            { id: 'weekly', windowMinutes: 10080, usedPercent: 56, resetsAt: 1797500000_000, observedAt: 5000 },
            { id: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: 1797000000_000, observedAt: 5000 },
        ]);
    });

    it('keeps managed Codex probes isolated from unattributed providers.codex and refuses weekly overwrite when accepted=false', async () => {
        const initial = await collectAgentUsageSnapshot({
            now: 1000,
            collectors: {
                codex: async () => ({ provider: 'codex', status: 'unauthenticated', updatedAt: 1000, windows: [], errorCode: 'not-signed-in' }),
                antigravity: async () => ({
                    provider: 'antigravity',
                    status: 'ok',
                    updatedAt: 1000,
                    windows: [{ id: 'gemini-weekly', group: 'Gemini', label: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: 9999999 }],
                }),
                claude: async () => ({ provider: 'claude', status: 'unauthenticated', updatedAt: 1000, windows: [], errorCode: 'not-signed-in' }),
            },
        });

        // First accepted observation at t=2000 (weekly 56%, 5h 14%).
        const afterAccepted = mergeCodexProbeIntoAgentUsage(initial, {
            profileId: 'profile-1',
            limits: {
                rateLimits: {
                    limitId: 'codex',
                    planType: 'pro',
                    primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 1797000000 },
                    secondary: { usedPercent: 56, windowDurationMins: 10080, resetsAt: 1797500000 },
                },
            },
            observedAt: 2000,
            accepted: true,
            machineId: 'machine-b',
        });

        // Managed probe MUST NOT pollute unattributed local providers.codex.
        expect(afterAccepted.providers.codex?.status).toBe('unauthenticated');
        expect(afterAccepted.providers.codex?.windows).toEqual([]);
        expect(afterAccepted.codexAccountWindows?.['profile-1']?.sourceMachineId).toBe('machine-b');
        expect(afterAccepted.codexAccountWindows?.['profile-1']?.weeklyObservedAt).toBe(2000);
        expect(afterAccepted.codexAccountWindows?.['profile-1']?.windows).toEqual([
            expect.objectContaining({ id: 'weekly', usedPercent: 56, observedAt: 2000 }),
            expect.objectContaining({ id: '5h', usedPercent: 14, observedAt: 2000 }),
        ]);

        // Delayed rejected response (`accepted: false`) from machine-a with stale weekly (40%) and newer 5h (19% at t=2500):
        // Weekly MUST stay at 56% (t=2000), while newer 5h updates cleanly!
        const afterRejected = mergeCodexProbeIntoAgentUsage(afterAccepted, {
            profileId: 'profile-1',
            limits: {
                rateLimits: {
                    limitId: 'codex',
                    planType: 'pro',
                    primary: { usedPercent: 19, windowDurationMins: 300, resetsAt: 1797000000 },
                    secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797500000 },
                },
            },
            observedAt: 2500,
            accepted: false,
            machineId: 'machine-a',
        });

        expect(afterRejected.codexAccountWindows?.['profile-1']?.weeklyObservedAt).toBe(2000);
        expect(afterRejected.codexAccountWindows?.['profile-1']?.sessionObservedAt).toBe(2500);
        expect(afterRejected.codexAccountWindows?.['profile-1']?.windows).toEqual([
            expect.objectContaining({ id: 'weekly', usedPercent: 56, observedAt: 2000 }),
            expect.objectContaining({ id: '5h', usedPercent: 19, observedAt: 2500 }),
        ]);

        // Even an accepted observation with an OLDER observedAt cannot regress a newer window.
        const afterOutOfOrder = mergeCodexProbeIntoAgentUsage(afterRejected, {
            profileId: 'profile-1',
            limits: {
                rateLimits: {
                    limitId: 'codex',
                    planType: 'pro',
                    primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1797000000 },
                    secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: 1797500000 },
                },
            },
            observedAt: 1500,
            accepted: true,
            machineId: 'machine-a',
        });
        expect(afterOutOfOrder.codexAccountWindows?.['profile-1']?.windows).toEqual([
            expect.objectContaining({ id: 'weekly', usedPercent: 56, observedAt: 2000 }),
            expect.objectContaining({ id: '5h', usedPercent: 19, observedAt: 2500 }),
        ]);
    });

    it('preserves prior valid local Codex probe only when source=local and identity fingerprint match', async () => {
        // Without a prior local probe and with probeLocal=false, returns unavailable.
        const emptyBg = await collectCodexProviderUsage({
            probeLocal: false,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-a',
            now: 6000,
        });
        expect(emptyBg.status).toBe('unavailable');
        expect(emptyBg.windows).toEqual([]);

        // Legacy Round 1 snapshot without `source: 'local'` MUST NOT be preserved.
        const legacyUnattributed = {
            provider: 'codex' as const,
            status: 'ok' as const,
            planType: 'Pro',
            updatedAt: 5000,
            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 91, resetsAt: 1797500000_000, observedAt: 5000 }],
        };
        const afterLegacy = await collectCodexProviderUsage({
            probeLocal: false,
            previous: legacyUnattributed,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-a',
            now: 6000,
        });
        expect(afterLegacy.status).toBe('unavailable');
        expect(afterLegacy.windows).toEqual([]);

        // Verified local snapshot with matching fingerprint IS preserved during background scan.
        const previousLocal = {
            provider: 'codex' as const,
            status: 'ok' as const,
            source: 'local' as const,
            accountFingerprint: 'fp-a',
            planType: 'Pro',
            updatedAt: 5000,
            checkedAt: 5000,
            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 31, resetsAt: 1797500000_000, observedAt: 5000 }],
        };
        const preserved = await collectCodexProviderUsage({
            probeLocal: false,
            previous: previousLocal,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-a',
            now: 6000,
        });
        expect(preserved.status).toBe('ok');
        expect(preserved.windows).toEqual(previousLocal.windows);

        // Switching local Codex login (`fp-a` -> `fp-b`) invalidates prior snapshot immediately.
        const switchedLogin = await collectCodexProviderUsage({
            probeLocal: false,
            previous: previousLocal,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-b',
            now: 7000,
        });
        expect(switchedLogin.status).toBe('unavailable');
        expect(switchedLogin.windows).toEqual([]);

        // Mid-probe local account switch (`fp-a` before probe -> `fp-b` after probe) discards the reading!
        let activeFp: string | null = 'fp-a';
        const midProbeSwitch = await collectCodexProviderUsage({
            probeLocal: true,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: () => activeFp,
            probeLocalFn: async () => {
                activeFp = 'fp-b';
                return {
                    rateLimits: {
                        limitId: 'codex',
                        planType: 'pro',
                        primary: { usedPercent: 74, windowDurationMins: 10080, resetsAt: 1797500000 },
                    },
                };
            },
            now: 8000,
        });
        expect(midProbeSwitch.status).toBe('unavailable');
        expect(midProbeSwitch.windows).toEqual([]);

        // Unverifiable (null) fingerprint cannot publish `status: 'ok'`.
        const nullFpProbe = await collectCodexProviderUsage({
            probeLocal: true,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: null,
            probeLocalFn: async () => ({
                rateLimits: {
                    limitId: 'codex',
                    planType: 'pro',
                    primary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797500000 },
                },
            }),
            now: 8500,
        });
        expect(nullFpProbe.status).toBe('unavailable');
        expect(nullFpProbe.windows).toEqual([]);
    });

    it('merges concurrent deferred Claude refresh and Codex account window updates without clobbering either', async () => {
        let resolveClaude!: (value: any) => void;
        const claudePromise = new Promise<any>((resolve) => {
            resolveClaude = resolve;
        });

        let state = await collectAgentUsageSnapshot({
            now: 1000,
            collectors: {
                codex: async () => ({ provider: 'codex', status: 'unauthenticated', updatedAt: 1000, windows: [] }),
                antigravity: async () => ({
                    provider: 'antigravity',
                    status: 'ok',
                    updatedAt: 1000,
                    windows: [{ id: 'gemini-weekly', group: 'Gemini', label: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: 9999999 }],
                }),
                claude: async () => ({ provider: 'claude', status: 'unauthenticated', updatedAt: 1000, windows: [] }),
            },
        });

        // Start a slow Claude-only patch while state is still at t=1000.
        const claudePatchPromise = collectAgentUsagePatch({
            previous: state,
            providers: ['claude'],
            now: 3000,
            collectors: {
                claude: () => claudePromise,
            },
        });

        // While Claude is in-flight, Codex usage history writes a newer account window at t=2000.
        const fakeUsage: CodexUsageSnapshot = {
            source: 'codex-session-jsonl',
            codexHome: '/tmp/codex',
            sessionsDir: '/tmp/codex/sessions',
            timeZone: 'Asia/Shanghai',
            scannedAt: 2000,
            today: null,
            yesterday: null,
            days: [],
            latestEvent: {
                timestamp: '2026-12-11T10:00:00Z',
                localDate: '2026-12-11',
                lastTokenUsage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, reasoningOutputTokens: 0, totalTokens: 2 },
                rateLimitsTimestamp: '2026-12-11T10:00:00Z',
                rateLimits: {
                    planType: 'plus',
                    primary: { usedPercent: 8, windowMinutes: 300, resetsAt: 1797000000 },
                    secondary: { usedPercent: 31, windowMinutes: 10080, resetsAt: 1797500000 },
                },
            },
            warnings: [],
        };
        const accountPatch = {
            scannedAt: 2000,
            codexAccountWindows: buildCodexAccountWindowsFromUsage([{ profileId: 'p1', usage: fakeUsage }], undefined, 'machine-1'),
        };
        state = mergeAgentUsageSnapshots(state, accountPatch);

        // Now resolve the delayed Claude patch and merge into LATEST state.
        resolveClaude({
            provider: 'claude',
            status: 'ok',
            planType: 'Max 20x',
            updatedAt: 3000,
            windows: [{ id: '5h', windowMinutes: 300, usedPercent: 10, resetsAt: 9999999, observedAt: 3000 }],
        });
        const claudePatch = await claudePatchPromise;
        state = mergeAgentUsageSnapshots(state, claudePatch);

        // Both Claude update AND Codex account window update survive; Antigravity is intact.
        expect(state.providers.claude?.status).toBe('ok');
        expect(state.providers.antigravity?.status).toBe('ok');
        expect(state.codexAccountWindows?.p1?.planType).toBe('Plus');
        expect(state.codexAccountWindows?.p1?.windows.map((w) => w.id)).toEqual(['weekly', '5h']);
    });

    it('never lets background placeholders overwrite manual Codex live windows or Claude 429 cooldown in either commit order', () => {
        const manualCodex = {
            provider: 'codex' as const,
            status: 'ok' as const,
            source: 'local' as const,
            accountFingerprint: 'fp-a',
            updatedAt: 1_000,
            checkedAt: 1_000,
            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 45, resetsAt: 9_999_999, observedAt: 1_000 }],
        };
        const bgCodex = {
            provider: 'codex' as const,
            status: 'unavailable' as const,
            source: 'local' as const,
            accountFingerprint: 'fp-a',
            updatedAt: 1_200,
            checkedAt: 1_200,
            windows: [],
            errorCode: null,
        };
        const manualClaude429 = {
            provider: 'claude' as const,
            status: 'error' as const,
            source: 'oauth' as const,
            accountFingerprint: 'fp-claude',
            updatedAt: 1_000,
            checkedAt: 1_000,
            windows: [],
            errorCode: 'rate-limited' as const,
            retryAt: 1_000 + 7_200_000,
        };
        const bgClaudeDeferred = {
            provider: 'claude' as const,
            status: 'unavailable' as const,
            source: 'oauth' as const,
            updatedAt: 1_200,
            checkedAt: 1_200,
            windows: [],
            errorCode: 'keychain-deferred' as const,
        };

        // Order A: manual commits first (t=1000), background commits later (t=1200).
        const afterManualThenBg = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 1_000, providers: { codex: manualCodex, claude: manualClaude429 } }),
            { scannedAt: 1_200, providers: { codex: bgCodex, claude: bgClaudeDeferred } },
        );
        expect(afterManualThenBg.providers.codex?.status).toBe('ok');
        expect(afterManualThenBg.providers.codex?.windows[0]?.usedPercent).toBe(45);
        expect(afterManualThenBg.providers.claude?.retryAt).toBe(1_000 + 7_200_000);

        // Order B: background commits first (t=1200), manual (started earlier, t=1000) commits later.
        const afterBgThenManual = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 1_200, providers: { codex: bgCodex, claude: bgClaudeDeferred } }),
            { scannedAt: 1_000, providers: { codex: manualCodex, claude: manualClaude429 } },
        );
        expect(afterBgThenManual.providers.codex?.status).toBe('ok');
        expect(afterBgThenManual.providers.codex?.windows[0]?.usedPercent).toBe(45);
        expect(afterBgThenManual.providers.claude?.retryAt).toBe(1_000 + 7_200_000);
    });

    it('never lets warm-cache background scans roll back manual Codex readings or wipe Claude 429 cooldown in either commit order', async () => {
        // Real warm cache established at t=1000: Codex 13%, Claude ok (no 429).
        const warmCodex = await collectCodexProviderUsage({
            probeLocal: true,
            now: 1_000,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-codex-warm',
            probeLocalFn: async () => ({
                rateLimits: {
                    limitId: 'codex',
                    planType: 'plus',
                    primary: { usedPercent: 13, windowDurationMins: 10080, resetsAt: 9_999_999 },
                },
            }),
        });
        const warmClaude = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-claude', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 22, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        expect(warmCodex.windows[0]?.usedPercent).toBe(13);
        expect(warmClaude.status).toBe('ok');
        expect(warmClaude.retryAt ?? null).toBeNull();

        // Background scan runs at t=2000 from warm cache WITHOUT probing Codex or touching Keychain.
        const bgCodex = await collectCodexProviderUsage({
            probeLocal: false,
            previous: warmCodex,
            now: 2_000,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-codex-warm',
        });
        const bgClaude = await collectClaudeUsage({
            allowKeychain: false,
            previous: warmClaude,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: null, planType: null, keychainDeferred: true }),
        });

        // Overlapping interactive manual refresh runs at t=1500: Codex moves to 65%, Claude hits 429 (2h Retry-After).
        const manualCodex = await collectCodexProviderUsage({
            probeLocal: true,
            previous: warmCodex,
            now: 1_500,
            isInstalled: async () => true,
            hasLocalAuth: () => true,
            localIdentityFingerprint: 'fp-codex-warm',
            probeLocalFn: async () => ({
                rateLimits: {
                    limitId: 'codex',
                    planType: 'plus',
                    primary: { usedPercent: 65, windowDurationMins: 10080, resetsAt: 9_999_999 },
                },
            }),
        });
        const manualClaude429 = await collectClaudeUsage({
            allowKeychain: true,
            previous: warmClaude,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-claude', planType: 'max' }),
            fetchUsage: async () => ({ status: 429, body: {}, retryAfter: '7200' }),
        });
        expect(manualCodex.windows[0]?.usedPercent).toBe(65);
        expect(manualClaude429.retryAt).toBe(1_500 + 7_200_000);

        const warmSnapshot = mergeAgentUsageSnapshots(null, {
            scannedAt: 1_000,
            providers: { codex: warmCodex, claude: warmClaude },
        });

        // Order A: manual commits first, then background scan commits second.
        const manualThenBg = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(warmSnapshot, { scannedAt: 1_500, providers: { codex: manualCodex, claude: manualClaude429 } }),
            { scannedAt: 2_000, providers: { codex: bgCodex, claude: bgClaude } },
        );
        expect(manualThenBg.providers.codex?.windows[0]?.usedPercent).toBe(65);
        expect(manualThenBg.providers.claude?.retryAt).toBe(1_500 + 7_200_000);
        expect(manualThenBg.providers.claude?.errorCode).toBe('rate-limited');

        // Order B: background scan commits first, then manual commits second.
        const bgThenManual = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(warmSnapshot, { scannedAt: 2_000, providers: { codex: bgCodex, claude: bgClaude } }),
            { scannedAt: 1_500, providers: { codex: manualCodex, claude: manualClaude429 } },
        );
        expect(bgThenManual.providers.codex?.windows[0]?.usedPercent).toBe(65);
        expect(bgThenManual.providers.claude?.retryAt).toBe(1_500 + 7_200_000);
        expect(bgThenManual.providers.claude?.errorCode).toBe('rate-limited');

        // Subsequent refresh at t=3000 MUST honor the preserved 2h 429 cooldown with ZERO Claude HTTP calls.
        let followUpCalls = 0;
        const followUpClaude = await collectClaudeUsage({
            allowKeychain: true,
            previous: manualThenBg.providers.claude,
            now: 3_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-claude', planType: 'max' }),
            fetchUsage: async () => {
                followUpCalls++;
                return { status: 200, body: {} };
            },
        });
        expect(followUpCalls).toBe(0);
        expect(followUpClaude.retryAt).toBe(1_500 + 7_200_000);
    });

    it('reconciles stale server baseline with locally observed snapshot so lost writes never bypass Claude 429 cooldown', async () => {
        const warmClaude = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-lost-ack', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 15, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const serverStaleSnapshot = mergeAgentUsageSnapshots(null, {
            scannedAt: 1_000,
            providers: { claude: warmClaude },
        });

        // RPC observes 429, updates local in-memory snapshot, while server write+ACK are both lost.
        const observed429 = await collectClaudeUsage({
            allowKeychain: true,
            previous: warmClaude,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-lost-ack', planType: 'max' }),
            fetchUsage: async () => ({ status: 429, body: {}, retryAfter: '7200' }),
        });
        const localObservedSnapshot = mergeAgentUsageSnapshots(serverStaleSnapshot, {
            scannedAt: 1_500,
            providers: { claude: observed429 },
        });

        // Next refresh starts from mergeAgentUsageBaselines(serverStaleSnapshot, localObservedSnapshot).
        const reconciledBaseline = mergeAgentUsageBaselines(serverStaleSnapshot, localObservedSnapshot);
        expect(reconciledBaseline?.providers.claude?.retryAt).toBe(1_500 + 7_200_000);

        let fetchCalls = 0;
        const nextClaude = await collectClaudeUsage({
            allowKeychain: true,
            previous: reconciledBaseline?.providers.claude,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-lost-ack', planType: 'max' }),
            fetchUsage: async () => {
                fetchCalls++;
                return { status: 200, body: {} };
            },
        });
        expect(fetchCalls).toBe(0);
        expect(nextClaude.retryAt).toBe(1_500 + 7_200_000);
    });

    it('never lets a Claude file-credentials background 500 roll back a fresher manual 200 reading in either commit order', async () => {
        const warmClaude = await collectClaudeUsage({
            allowKeychain: false,
            now: 1_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-file-cred', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 22, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        expect(warmClaude.windows[0]?.usedPercent).toBe(22);

        // Background scan using credentials file hits HTTP 500 at t=2000 -> stale 22% with checkedAt=2000.
        const bg500 = await collectClaudeUsage({
            allowKeychain: false,
            previous: warmClaude,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-file-cred', planType: 'max' }),
            fetchUsage: async () => ({ status: 500, body: {} }),
        });
        expect(bg500.windows[0]?.usedPercent).toBe(22);
        expect(bg500.checkedAt).toBe(2_000);
        expect(bg500.stale).toBe(true);

        // Overlapping interactive manual refresh got HTTP 200 (65%) at t=1500.
        const manual65 = await collectClaudeUsage({
            allowKeychain: true,
            previous: warmClaude,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-file-cred', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 65, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        expect(manual65.windows[0]?.usedPercent).toBe(65);

        const base = mergeAgentUsageSnapshots(null, { scannedAt: 1_000, providers: { claude: warmClaude } });

        // Order A: manual 65% commits first, then bg 500 (stale 22%, checkedAt 2000) commits second.
        const manualThenBg = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(base, { scannedAt: 1_500, providers: { claude: manual65 } }),
            { scannedAt: 2_000, providers: { claude: bg500 } },
        );
        expect(manualThenBg.providers.claude?.windows[0]?.usedPercent).toBe(65);

        // Order B: bg 500 commits first, then manual 65% commits second.
        const bgThenManual = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(base, { scannedAt: 2_000, providers: { claude: bg500 } }),
            { scannedAt: 1_500, providers: { claude: manual65 } },
        );
        expect(bgThenManual.providers.claude?.windows[0]?.usedPercent).toBe(65);
    });

    it('measures Claude relative Retry-After cooldown from HTTP response arrival through production collectAgentUsagePatch', async () => {
        let responseArrivedAt = 0;
        const patch = await collectAgentUsagePatch({
            providers: ['claude'],
            allowClaudeKeychain: true,
            claudeOptions: {
                readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
                readCredentials: async () => ({ accessToken: 'tok-retry-after', planType: 'max' }),
                fetchUsage: async () => {
                    await new Promise((resolve) => setTimeout(resolve, 50));
                    responseArrivedAt = Date.now();
                    return { status: 429, body: {}, retryAfter: '120' };
                },
            },
        });
        expect(patch.providers?.claude?.errorCode).toBe('rate-limited');
        expect(patch.providers?.claude?.retryAt).toBeGreaterThanOrEqual(responseArrivedAt + 120_000 - 5);
    });

    it('preserves Claude cold-start live 200 windows and active 429 cooldown across concurrent 429/500 in either commit order', async () => {
        const cold200 = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-cold-race', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 37, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const cold429 = await collectClaudeUsage({
            allowKeychain: true,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-cold-race', planType: 'max' }),
            fetchUsage: async () => ({ status: 429, body: {}, retryAfter: '7200' }),
        });
        const cold500 = await collectClaudeUsage({
            allowKeychain: true,
            now: 2_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-cold-race', planType: 'max' }),
            fetchUsage: async () => ({ status: 500, body: {} }),
        });

        // 200 + 429 in BOTH orders preserve BOTH valid 37% windows AND 2h retryAt.
        const order200Then429 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 1_500, providers: { claude: cold200 } }),
            { scannedAt: 2_000, providers: { claude: cold429 } },
        );
        expect(order200Then429.providers.claude?.windows[0]?.usedPercent).toBe(37);
        expect(order200Then429.providers.claude?.retryAt).toBe(2_000 + 7_200_000);

        const order429Then200 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_000, providers: { claude: cold429 } }),
            { scannedAt: 1_500, providers: { claude: cold200 } },
        );
        expect(order429Then200.providers.claude?.windows[0]?.usedPercent).toBe(37);
        expect(order429Then200.providers.claude?.retryAt).toBe(2_000 + 7_200_000);

        // 429 + later 500 in BOTH orders NEVER wipes active retryAt.
        const order429Then500 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_000, providers: { claude: cold429 } }),
            { scannedAt: 2_500, providers: { claude: cold500 } },
        );
        expect(order429Then500.providers.claude?.retryAt).toBe(2_000 + 7_200_000);

        const order500Then429 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_500, providers: { claude: cold500 } }),
            { scannedAt: 2_000, providers: { claude: cold429 } },
        );
        expect(order500Then429.providers.claude?.retryAt).toBe(2_000 + 7_200_000);

        // In-flight 200 arriving same-ms or slightly AFTER 429 (while retryAt is still active) retains BOTH windows AND retryAt.
        const late200 = await collectClaudeUsage({
            allowKeychain: true,
            now: 2_001,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-cold-race', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 41, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const after429ThenLate200 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_000, providers: { claude: cold429 } }),
            { scannedAt: 2_001, providers: { claude: late200 } },
        );
        expect(after429ThenLate200.providers.claude?.windows[0]?.usedPercent).toBe(41);
        expect(after429ThenLate200.providers.claude?.retryAt).toBe(2_000 + 7_200_000);
        const afterLate200Then429 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_001, providers: { claude: late200 } }),
            { scannedAt: 2_000, providers: { claude: cold429 } },
        );
        expect(afterLate200Then429.providers.claude?.windows[0]?.usedPercent).toBe(41);
        expect(afterLate200Then429.providers.claude?.retryAt).toBe(2_000 + 7_200_000);

        // Warm-cache 429 (preserving old 22% windows) + concurrent late 200 (65%) retains BOTH 65% AND retryAt in both orders.
        const warm22 = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-race', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 22, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const warm429 = await collectClaudeUsage({
            allowKeychain: true,
            previous: warm22,
            now: 1_999,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-race', planType: 'max' }),
            fetchUsage: async () => ({ status: 429, body: {}, retryAfter: '7200' }),
        });
        const warmLate200 = await collectClaudeUsage({
            allowKeychain: true,
            previous: warm22,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-warm-race', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 65, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const warm429Then200 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 1_999, providers: { claude: warm429 } }),
            { scannedAt: 2_000, providers: { claude: warmLate200 } },
        );
        expect(warm429Then200.providers.claude?.windows[0]?.usedPercent).toBe(65);
        expect(warm429Then200.providers.claude?.retryAt).toBe(1_999 + 7_200_000);
        const warm200Then429 = mergeAgentUsageSnapshots(
            mergeAgentUsageSnapshots(null, { scannedAt: 2_000, providers: { claude: warmLate200 } }),
            { scannedAt: 1_999, providers: { claude: warm429 } },
        );
        expect(warm200Then429.providers.claude?.windows[0]?.usedPercent).toBe(65);
        expect(warm200Then429.providers.claude?.retryAt).toBe(1_999 + 7_200_000);
    });

    it('discards Claude OAuth 200 and timeout responses on Account A -> B switch without wiping B or keeping stale A', async () => {
        const accountA = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-account-a', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 22, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const accountB = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-account-b', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 55, resets_at: '2026-12-11T16:00:00.000Z' } },
            }),
        });

        let activeToken = 'tok-account-a';
        const discardedLate200 = await collectClaudeUsage({
            allowKeychain: true,
            previous: accountA,
            now: 2_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: activeToken, planType: 'max' }),
            fetchUsage: async () => {
                activeToken = 'tok-account-b';
                return {
                    status: 200,
                    body: { five_hour: { utilization: 91, resets_at: '2026-12-11T15:00:00.000Z' } },
                };
            },
        });
        expect(discardedLate200.status).toBe('unavailable');
        expect(discardedLate200.errorCode).toBe('probe-failed');
        expect(discardedLate200.checkedAt).toBe(0);
        expect(discardedLate200.windows).toEqual([]);

        activeToken = 'tok-account-a';
        const discardedLateTimeout = await collectClaudeUsage({
            allowKeychain: true,
            previous: accountA,
            now: 2_100,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: activeToken, planType: 'max' }),
            fetchUsage: async () => {
                activeToken = 'tok-account-b';
                const err = new Error('timed out');
                err.name = 'AbortError';
                throw err;
            },
        });
        expect(discardedLateTimeout.status).toBe('unavailable');
        expect(discardedLateTimeout.errorCode).toBe('probe-failed');
        expect(discardedLateTimeout.checkedAt).toBe(0);
        expect(discardedLateTimeout.windows).toEqual([]);

        // (a) Account B already published: neither A's late 200 nor A's late timeout may wipe B (in either order).
        const bThenLate200 = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 1_500, providers: { claude: accountB } },
            { scannedAt: 2_000, providers: { claude: discardedLate200 } },
        );
        expect(bThenLate200.providers.claude?.status).toBe('ok');
        expect(bThenLate200.providers.claude?.windows[0]?.usedPercent).toBe(55);

        const late200ThenB = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 2_000, providers: { claude: discardedLate200 } },
            { scannedAt: 1_500, providers: { claude: accountB } },
        );
        expect(late200ThenB.providers.claude?.status).toBe('ok');
        expect(late200ThenB.providers.claude?.windows[0]?.usedPercent).toBe(55);

        const bThenLateTimeout = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 1_500, providers: { claude: accountB } },
            { scannedAt: 2_100, providers: { claude: discardedLateTimeout } },
        );
        expect(bThenLateTimeout.providers.claude?.status).toBe('ok');
        expect(bThenLateTimeout.providers.claude?.windows[0]?.usedPercent).toBe(55);

        // (b) Account B not yet published (daemonState still holds Account A): discarded snapshot clears stale Account A.
        const aThenDiscard = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 1_000, providers: { claude: accountA } },
            { scannedAt: 2_000, providers: { claude: discardedLate200 } },
        );
        expect(aThenDiscard.providers.claude?.status).toBe('unavailable');
        expect(aThenDiscard.providers.claude?.windows).toEqual([]);

        // (c) Slow Account A response carrying an EARLIER HTTP Date header (1_000) still stamps switch detection
        // time (`>= Date.now()`) so it reliably evicts a concurrently published newer Account A (1_500).
        const concurrentA = await collectClaudeUsage({
            allowKeychain: true,
            now: 1_500,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-account-a', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 33, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        activeToken = 'tok-account-a';
        const slowHeaderDiscard = await collectClaudeUsage({
            allowKeychain: true,
            previous: accountA,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: activeToken, planType: 'max' }),
            fetchUsage: async () => {
                activeToken = 'tok-account-b';
                return {
                    status: 200,
                    observedAt: 1_000, // Earlier HTTP Date header!
                    body: { five_hour: { utilization: 91, resets_at: '2026-12-11T15:00:00.000Z' } },
                };
            },
        });
        expect(slowHeaderDiscard.updatedAt).toBeGreaterThan(concurrentA.updatedAt);
        const evictedConcurrentA = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 1_500, providers: { claude: concurrentA } },
            { scannedAt: slowHeaderDiscard.updatedAt, providers: { claude: slowHeaderDiscard } },
        );
        expect(evictedConcurrentA.providers.claude?.status).toBe('unavailable');
        expect(evictedConcurrentA.providers.claude?.windows).toEqual([]);

        // (d) Background verification hitting keychainDeferred returns keychain-deferred (NOT empty-fingerprint discard)
        // and NEVER wipes an already-published Account B reading!
        let callCount = 0;
        const deferredPostVerify = await collectClaudeUsage({
            allowKeychain: false,
            previous: accountA,
            now: 3_000,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => {
                callCount += 1;
                return callCount === 1
                    ? { accessToken: 'tok-account-a', planType: 'max' }
                    : { accessToken: null, planType: null, keychainDeferred: true };
            },
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 91, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        expect(deferredPostVerify.errorCode).toBe('keychain-deferred');
        const keptBOnDeferred = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 1_500, providers: { claude: accountB } },
            { scannedAt: 3_000, providers: { claude: deferredPostVerify } },
        );
        expect(keptBOnDeferred.providers.claude?.status).toBe('ok');
        expect(keptBOnDeferred.providers.claude?.windows[0]?.usedPercent).toBe(55);

        // (e) Failed Account A request whose post-failure verifyActiveIdentity() completes AFTER a concurrent
        // Account A publish stamps post-verify Date.now() and evicts concurrent Account A!
        let concurrentAPublishMs = 0;
        let verifyStep = 0;
        const postVerifyFailureDiscard = await collectClaudeUsage({
            allowKeychain: true,
            previous: accountA,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => {
                verifyStep += 1;
                if (verifyStep === 1) return { accessToken: 'tok-account-a', planType: 'max' };
                // Simulate concurrent Account A publish occurring while async verifyActiveIdentity() runs!
                await new Promise((resolve) => setTimeout(resolve, 15));
                concurrentAPublishMs = Date.now();
                await new Promise((resolve) => setTimeout(resolve, 15));
                return { accessToken: 'tok-account-b', planType: 'max' };
            },
            fetchUsage: async () => {
                const err = new Error('network failed');
                throw err;
            },
        });
        expect(postVerifyFailureDiscard.checkedAt).toBe(0);
        expect(postVerifyFailureDiscard.updatedAt).toBeGreaterThanOrEqual(concurrentAPublishMs);
        const concurrentAMidVerify = await collectClaudeUsage({
            allowKeychain: true,
            now: concurrentAPublishMs,
            readSettings: async () => ({ proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false }),
            readCredentials: async () => ({ accessToken: 'tok-account-a', planType: 'max' }),
            fetchUsage: async () => ({
                status: 200,
                body: { five_hour: { utilization: 44, resets_at: '2026-12-11T15:00:00.000Z' } },
            }),
        });
        const evictedAfterAsyncVerify = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: concurrentAPublishMs, providers: { claude: concurrentAMidVerify } },
            { scannedAt: postVerifyFailureDiscard.updatedAt, providers: { claude: postVerifyFailureDiscard } },
        );
        expect(evictedAfterAsyncVerify.providers.claude?.status).toBe('unavailable');
        expect(evictedAfterAsyncVerify.providers.claude?.windows).toEqual([]);

        // (f) Subsequent background keychain-deferred scan MUST NEVER overwrite an active account-switch discard
        // tombstone in either merge order (so App RPC caches cannot resurrect old Account A).
        const laterBgDeferred = {
            provider: 'claude' as const,
            status: 'unavailable' as const,
            source: 'oauth' as const,
            updatedAt: 9_000,
            checkedAt: 9_000,
            windows: [],
            errorCode: 'keychain-deferred' as const,
        };
        const keptTombstone1 = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 2_000, providers: { claude: discardedLate200 } },
            { scannedAt: 9_000, providers: { claude: laterBgDeferred } },
        );
        expect(keptTombstone1.providers.claude?.errorCode).toBe('probe-failed');
        expect(keptTombstone1.providers.claude?.checkedAt).toBe(0);
        const keptTombstone2 = mergeAgentUsageSnapshots(
            { version: 1, scannedAt: 9_000, providers: { claude: laterBgDeferred } },
            { scannedAt: 2_000, providers: { claude: discardedLate200 } },
        );
        expect(keptTombstone2.providers.claude?.errorCode).toBe('probe-failed');
        expect(keptTombstone2.providers.claude?.checkedAt).toBe(0);
    });

    it('rejects non-regular and oversized local Codex auth.json files safely without blocking', async () => {
        const tempRoot = await mkdtemp(join(tmpdir(), 'paws-codex-auth-test-'));
        try {
            const dirHome = join(tempRoot, 'dir-home');
            await mkdir(join(dirHome, 'auth.json'), { recursive: true });
            await expect(readLocalCodexIdentityFingerprint(dirHome)).resolves.toBeNull();

            const hugeHome = join(tempRoot, 'huge-home');
            await mkdir(hugeHome, { recursive: true });
            await writeFile(join(hugeHome, 'auth.json'), 'x'.repeat(300 * 1024));
            await expect(readLocalCodexIdentityFingerprint(hugeHome)).resolves.toBeNull();

            const validHome = join(tempRoot, 'valid-home');
            await mkdir(validHome, { recursive: true });
            await writeFile(join(validHome, 'auth.json'), JSON.stringify({ tokens: { account_id: 'acct-safe-1' } }));
            const fp = await readLocalCodexIdentityFingerprint(validHome);
            expect(fp).toMatch(/^[a-f0-9]{16}$/);
        } finally {
            await rm(tempRoot, { recursive: true, force: true });
        }
    });
});
