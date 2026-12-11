import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import { resolveExecutable } from '@/environment/processRunner';
import {
    clampPercent,
    normalizePlanLabel,
    type AgentUsageErrorCode,
    type AgentUsageProviderSnapshot,
    type AgentUsageWindow,
} from './agentUsageTypes';

const execFileAsync = promisify(execFile);

const CLAUDE_OAUTH_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const CLAUDE_USAGE_HOST = 'api.anthropic.com';
const CLAUDE_USAGE_PORT = 443;
const CLAUDE_USAGE_TIMEOUT_MS = 10_000;
const KEYCHAIN_TIMEOUT_MS = 3_000;
const FIVE_HOUR_MINUTES = 300;
const WEEKLY_MINUTES = 10_080;
const MIN_RETRY_AFTER_MS = 30_000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 120_000;

export interface ClaudeOAuthCredentials {
    accessToken: string | null;
    planType: string | null;
    keychainLocked?: boolean;
    keychainDeferred?: boolean;
}

interface ClaudeSettingsInfo {
    proxyUrl: string | null;
    noProxy: string | null;
    usesApiKeyOrCustomGateway: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isCustomNonAnthropicBaseUrl(rawUrl: string | null): boolean {
    if (!rawUrl) return false;
    try {
        const parsed = new URL(rawUrl);
        return parsed.hostname.toLowerCase() !== CLAUDE_USAGE_HOST;
    } catch {
        return true;
    }
}

export function shouldBypassProxyForHost(
    host: string,
    noProxyRaw: string | null,
    port = CLAUDE_USAGE_PORT,
): boolean {
    if (!noProxyRaw) return false;
    const normalizedHost = host.toLowerCase();
    for (const rawEntry of noProxyRaw.split(',')) {
        const entry = rawEntry.trim().toLowerCase();
        if (!entry) continue;
        if (entry === '*') return true;
        const portMatch = /:(\d+)$/.exec(entry);
        if (portMatch) {
            const entryPort = Number(portMatch[1]);
            if (entryPort !== port) continue;
        }
        const cleanEntry = portMatch ? entry.slice(0, -portMatch[0].length) : entry;
        if (!cleanEntry) continue;
        if (cleanEntry.startsWith('.')) {
            if (normalizedHost === cleanEntry.slice(1) || normalizedHost.endsWith(cleanEntry)) {
                return true;
            }
        } else if (normalizedHost === cleanEntry || normalizedHost.endsWith(`.${cleanEntry}`)) {
            return true;
        }
    }
    return false;
}

export function parseRetryAfterMs(headerValue: string | null | undefined, now: number): number {
    if (!headerValue) return DEFAULT_RATE_LIMIT_BACKOFF_MS;
    const trimmed = headerValue.trim();
    if (!trimmed) return DEFAULT_RATE_LIMIT_BACKOFF_MS;
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, Math.round(seconds * 1000)));
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
        const delta = parsedDate - now;
        if (delta > 0) {
            return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, delta));
        }
    }
    return DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

export function formatClaudePlanType(subscriptionType: unknown, rateLimitTier: unknown): string | null {
    const plan = readString(subscriptionType);
    const tier = readString(rateLimitTier);
    if (!plan) return null;
    if (plan.toLowerCase() === 'max' && tier) {
        const multiplier = /(?:^|_)max_(\d+x)$/i.exec(tier)?.[1];
        if (multiplier) return `Max ${multiplier.toLowerCase()}`;
    }
    return normalizePlanLabel(plan);
}

export function parseClaudeCredentialsJson(raw: string): ClaudeOAuthCredentials | null {
    try {
        const cleaned = raw.replace(/^\uFEFF/, '');
        const parsed: unknown = JSON.parse(cleaned);
        if (!isRecord(parsed) || !isRecord(parsed.claudeAiOauth)) return null;
        const oauth = parsed.claudeAiOauth;
        return {
            accessToken: readString(oauth.accessToken),
            planType: formatClaudePlanType(oauth.subscriptionType, oauth.rateLimitTier),
        };
    } catch {
        return null;
    }
}

function parseWindowInput(
    input: unknown,
    id: string,
    windowMinutes: number,
    observedAt: number,
    label?: string,
): AgentUsageWindow | null {
    if (!isRecord(input)) return null;
    const rawPercent = typeof input.utilization === 'number'
        ? input.utilization
        : typeof input.used_percentage === 'number'
            ? input.used_percentage
            : typeof input.percent === 'number'
                ? input.percent
                : null;
    if (rawPercent === null || !Number.isFinite(rawPercent)) return null;

    let resetsAt: number | null = null;
    const rawReset = input.resets_at ?? input.resetsAt;
    if (typeof rawReset === 'number' && Number.isFinite(rawReset) && rawReset > 0) {
        resetsAt = rawReset > 1e12 ? rawReset : rawReset * 1000;
    } else if (typeof rawReset === 'string' && rawReset.trim().length > 0) {
        const parsed = Date.parse(rawReset);
        if (Number.isFinite(parsed) && parsed > 0) resetsAt = parsed;
    }

    return {
        id,
        ...(label ? { label } : {}),
        windowMinutes,
        usedPercent: clampPercent(rawPercent),
        resetsAt,
        observedAt,
    };
}

export function parseClaudeOAuthUsageResponse(payload: unknown, observedAt = Date.now()): AgentUsageWindow[] {
    if (!isRecord(payload)) return [];
    const windows: AgentUsageWindow[] = [];

    const fiveHour = parseWindowInput(payload.five_hour, '5h', FIVE_HOUR_MINUTES, observedAt);
    if (fiveHour) windows.push(fiveHour);

    const sevenDay = parseWindowInput(payload.seven_day, 'weekly', WEEKLY_MINUTES, observedAt);
    if (sevenDay) windows.push(sevenDay);

    const sonnet = parseWindowInput(payload.seven_day_sonnet, 'sonnet-weekly', WEEKLY_MINUTES, observedAt, 'Sonnet');
    if (sonnet) windows.push(sonnet);

    const opus = parseWindowInput(payload.seven_day_opus, 'opus-weekly', WEEKLY_MINUTES, observedAt, 'Opus');
    if (opus) windows.push(opus);

    const fable = parseWindowInput(
        payload.fable_weekly ?? payload.fable_seven_day ?? payload.seven_day_fable,
        'fable-weekly',
        WEEKLY_MINUTES,
        observedAt,
        'Fable',
    );
    if (fable) windows.push(fable);

    if (Array.isArray(payload.limits)) {
        for (const item of payload.limits) {
            if (!isRecord(item)) continue;
            if (item.kind !== 'weekly_scoped') continue;
            const scope = isRecord(item.scope) ? item.scope : null;
            const model = scope && isRecord(scope.model) ? scope.model : null;
            const displayName = readString(model?.display_name);
            if (!displayName) continue;
            const id = `${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-weekly`;
            if (windows.some((existing) => existing.id === id)) continue;
            const scoped = parseWindowInput(item, id, WEEKLY_MINUTES, observedAt, displayName);
            if (scoped) windows.push(scoped);
        }
    }

    return windows;
}

async function readClaudeSettingsInfo(configDir: string): Promise<ClaudeSettingsInfo> {
    try {
        const raw = await readFile(join(configDir, 'settings.json'), 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!isRecord(parsed)) {
            return { proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false };
        }
        const envMap = isRecord(parsed.env) ? parsed.env : {};
        const usesApiKeyOrCustomGateway = Boolean(
            readString(parsed.apiKeyHelper)
            || readString(envMap.ANTHROPIC_API_KEY)
            || readString(envMap.ANTHROPIC_AUTH_TOKEN)
            || isCustomNonAnthropicBaseUrl(readString(envMap.ANTHROPIC_BASE_URL)),
        );
        const proxyUrl = readString(envMap.HTTPS_PROXY)
            ?? readString(envMap.https_proxy)
            ?? readString(envMap.HTTP_PROXY)
            ?? readString(envMap.http_proxy)
            ?? readString(envMap.ALL_PROXY)
            ?? readString(envMap.all_proxy);
        const noProxy = readString(envMap.NO_PROXY) ?? readString(envMap.no_proxy);
        return { proxyUrl, noProxy, usesApiKeyOrCustomGateway };
    } catch {
        return { proxyUrl: null, noProxy: null, usesApiKeyOrCustomGateway: false };
    }
}

async function isMacKeychainUnlocked(): Promise<boolean> {
    try {
        await execFileAsync('security', ['show-keychain-info'], {
            timeout: 2_000,
            windowsHide: true,
        });
        return true;
    } catch {
        return false;
    }
}

async function readLocalClaudeCredentials(options: {
    configDir: string;
    isCustomConfigDir: boolean;
    allowKeychain: boolean;
}): Promise<ClaudeOAuthCredentials | null> {
    try {
        const fileRaw = await readFile(join(options.configDir, '.credentials.json'), 'utf8');
        const parsed = parseClaudeCredentialsJson(fileRaw);
        if (parsed?.accessToken) return parsed;
    } catch {
        // Credentials file absent; fall through only if eligible for non-blocking keychain read.
    }

    // Never read the default macOS Keychain login for a custom CLAUDE_CONFIG_DIR.
    if (options.isCustomConfigDir || platform() !== 'darwin') {
        return null;
    }

    // Never touch macOS Keychain during unattended background polling; signal deferred instead of signed-out.
    if (!options.allowKeychain) {
        return { accessToken: null, planType: null, keychainDeferred: true };
    }

    const unlocked = await isMacKeychainUnlocked();
    if (!unlocked) {
        return { accessToken: null, planType: null, keychainLocked: true };
    }

    try {
        const { stdout } = await execFileAsync(
            'security',
            ['find-generic-password', '-s', 'Claude Code-credentials', '-w'],
            { timeout: KEYCHAIN_TIMEOUT_MS, windowsHide: true },
        );
        const parsed = parseClaudeCredentialsJson(stdout.trim());
        if (parsed?.accessToken) return parsed;
    } catch (error) {
        const message = error instanceof Error ? error.message.toLowerCase() : '';
        if (message.includes('interaction is not allowed') || message.includes('user canceled') || message.includes('denied')) {
            return { accessToken: null, planType: null, keychainLocked: true };
        }
    }

    return null;
}

export interface CollectClaudeUsageOptions {
    configDir?: string;
    env?: NodeJS.ProcessEnv;
    now?: number;
    previous?: AgentUsageProviderSnapshot | null;
    /** Only allow macOS Keychain reads on explicit interactive refresh, never in unattended heartbeats. */
    allowKeychain?: boolean;
    readSettings?: (configDir: string) => Promise<ClaudeSettingsInfo>;
    readCredentials?: () => Promise<ClaudeOAuthCredentials | null>;
    fetchUsage?: (token: string, proxyUrl: string | null) => Promise<{
        status: number;
        body: unknown;
        retryAfter?: string | null;
        /** Timestamp when HTTP response headers arrived (used for relative Retry-After). */
        observedAt?: number;
    }>;
    isInstalled?: () => Promise<boolean>;
}

async function defaultFetchUsage(
    token: string,
    proxyUrl: string | null,
): Promise<{ status: number; body: unknown; retryAfter?: string | null; observedAt: number }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CLAUDE_USAGE_TIMEOUT_MS);
    const dispatcher = proxyUrl && /^https?:\/\//i.test(proxyUrl)
        ? new ProxyAgent(proxyUrl)
        : undefined;
    try {
        const response = await undiciFetch(CLAUDE_OAUTH_USAGE_URL, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${token}`,
                'anthropic-beta': 'oauth-2025-04-20',
                'User-Agent': 'claude-code/2.1.0',
            },
            signal: controller.signal,
            ...(dispatcher ? { dispatcher } : {}),
        });
        // Capture header arrival time BEFORE reading body so slow body streaming doesn't delay relative Retry-After.
        const observedAt = Date.now();
        // For 2xx responses, do NOT swallow JSON/abort errors as `null` (which would falsely clear previous
        // windows as `empty-quota`); let them throw so `collectClaudeUsage` preserves stale windows cleanly.
        const body: unknown = response.status >= 200 && response.status < 300
            ? await response.json()
            : await response.json().catch(() => null);
        return {
            status: response.status,
            body,
            retryAfter: response.headers.get('retry-after'),
            observedAt,
        };
    } finally {
        clearTimeout(timeout);
        if (dispatcher) {
            void dispatcher.close().catch(() => undefined);
        }
    }
}

function computeClaudeAccountFingerprint(configDir: string, accessToken: string): string {
    return createHash('sha256').update(`claude:${configDir}:${accessToken}`).digest('hex').slice(0, 16);
}

function preserveStaleOnTransientError(params: {
    previous: AgentUsageProviderSnapshot | null | undefined;
    accountFingerprint: string;
    planType: string | null;
    now: number;
    errorCode: AgentUsageErrorCode;
    retryAt?: number | null;
}): AgentUsageProviderSnapshot {
    const { previous, accountFingerprint, planType, now, errorCode, retryAt } = params;
    const canPreserve = previous
        && previous.status === 'ok'
        && previous.windows.length > 0
        && previous.accountFingerprint != null
        && previous.accountFingerprint === accountFingerprint;
    if (canPreserve) {
        return {
            ...previous,
            checkedAt: now,
            stale: true,
            errorCode,
            ...(retryAt !== undefined ? { retryAt } : {}),
        };
    }
    return {
        provider: 'claude',
        status: 'error',
        source: 'oauth',
        accountFingerprint,
        planType,
        updatedAt: now,
        checkedAt: now,
        windows: [],
        errorCode,
        ...(retryAt !== undefined ? { retryAt } : {}),
    };
}

export async function collectClaudeUsage(
    options: CollectClaudeUsageOptions = {},
): Promise<AgentUsageProviderSnapshot> {
    const now = options.now ?? Date.now();
    const env = options.env ?? process.env;
    const previous = options.previous;

    const pollingFlag = readString(env.HAPPY_CLAUDE_USAGE_POLLING)?.toLowerCase();
    if (pollingFlag === '0' || pollingFlag === 'false') {
        return {
            provider: 'claude',
            status: 'unavailable',
            source: 'oauth',
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'probe-failed',
        };
    }

    const customConfigDir = readString(env.CLAUDE_CONFIG_DIR);
    const configDir = options.configDir ?? customConfigDir ?? join(homedir(), '.claude');
    const isCustomConfigDir = Boolean(customConfigDir && !options.configDir);

    const envPath = env.PATH ?? env.Path;
    const installed = options.isInstalled
        ? await options.isInstalled()
        : Boolean(await resolveExecutable('claude', envPath, [join(homedir(), '.local/bin/claude')], {
            pathExt: env.PATHEXT ?? env.PathExt,
        }));

    // Check API-key / custom non-Anthropic gateway / apiKeyHelper FIRST before inspecting OAuth or Keychain.
    const settingsInfo = options.readSettings
        ? await options.readSettings(configDir)
        : await readClaudeSettingsInfo(configDir);
    const envUsesApiKeyOrGateway = Boolean(
        readString(env.ANTHROPIC_API_KEY)
        || readString(env.ANTHROPIC_AUTH_TOKEN)
        || isCustomNonAnthropicBaseUrl(readString(env.ANTHROPIC_BASE_URL)),
    );
    if (envUsesApiKeyOrGateway || settingsInfo.usesApiKeyOrCustomGateway) {
        return {
            provider: 'claude',
            status: 'unavailable',
            source: 'oauth',
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'api-key-mode',
        };
    }

    // Resolve credential identity BEFORE reusing prior Retry-After cooldown or stale readings
    // so switching from Account A to Account B never leaks A's cooldown or quota to B.
    const credentials = options.readCredentials
        ? await options.readCredentials()
        : await readLocalClaudeCredentials({
            configDir,
            isCustomConfigDir,
            allowKeychain: options.allowKeychain === true,
        });

    if (credentials?.keychainDeferred) {
        // Preserve verified previous OAuth snapshot (either live windows OR an active 429 cooldown)
        // so background heartbeats never wipe a Keychain user's manual reading or Retry-After hold.
        // Keep its original `checkedAt` so an unprobed cached copy never outranks a concurrent manual refresh.
        const hasVerifiedIdentity = previous?.source === 'oauth' && previous.accountFingerprint != null;
        const hasLiveWindows = previous?.status === 'ok' && previous.windows.length > 0;
        const hasActiveCooldown = previous?.retryAt != null && now < previous.retryAt;
        if (previous && hasVerifiedIdentity && (hasLiveWindows || hasActiveCooldown)) {
            return {
                ...previous,
                checkedAt: previous.checkedAt ?? previous.updatedAt,
            };
        }
        if (!installed) {
            return {
                provider: 'claude',
                status: 'unavailable',
                source: 'oauth',
                updatedAt: now,
                checkedAt: now,
                windows: [],
                errorCode: 'not-installed',
            };
        }
        return {
            provider: 'claude',
            status: 'unavailable',
            source: 'oauth',
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'keychain-deferred',
        };
    }

    if (credentials?.keychainLocked) {
        return {
            provider: 'claude',
            status: 'unavailable',
            source: 'oauth',
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'keychain-locked',
        };
    }

    if (!credentials?.accessToken) {
        if (!installed) {
            return {
                provider: 'claude',
                status: 'unavailable',
                source: 'oauth',
                updatedAt: now,
                checkedAt: now,
                windows: [],
                errorCode: 'not-installed',
            };
        }
        return {
            provider: 'claude',
            status: 'unauthenticated',
            source: 'oauth',
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'not-signed-in',
        };
    }

    const accountFingerprint = computeClaudeAccountFingerprint(configDir, credentials.accessToken);

    // Honor server-dictated Retry-After cooldown ONLY for the exact same credential identity.
    if (
        previous?.retryAt
        && now < previous.retryAt
        && previous.accountFingerprint != null
        && previous.accountFingerprint === accountFingerprint
    ) {
        return preserveStaleOnTransientError({
            previous,
            accountFingerprint,
            planType: credentials.planType ?? previous.planType ?? null,
            now,
            errorCode: 'rate-limited',
            retryAt: previous.retryAt,
        });
    }

    const noProxy = settingsInfo.noProxy ?? readString(env.NO_PROXY) ?? readString(env.no_proxy);
    const rawProxyUrl = settingsInfo.proxyUrl
        ?? readString(env.HTTPS_PROXY)
        ?? readString(env.https_proxy)
        ?? readString(env.HTTP_PROXY)
        ?? readString(env.http_proxy)
        ?? readString(env.ALL_PROXY)
        ?? readString(env.all_proxy);
    const proxyUrl = shouldBypassProxyForHost(CLAUDE_USAGE_HOST, noProxy, CLAUDE_USAGE_PORT) ? null : rawProxyUrl;

    type VerifiedIdentity =
        | { kind: 'known'; fingerprint: string | null }
        | { kind: 'deferred' }
        | { kind: 'locked' };

    const verifyActiveIdentity = async (): Promise<VerifiedIdentity> => {
        const postCredentials = options.readCredentials
            ? await options.readCredentials()
            : await readLocalClaudeCredentials({
                configDir,
                isCustomConfigDir,
                allowKeychain: options.allowKeychain === true,
            });
        if (postCredentials?.keychainDeferred) {
            return { kind: 'deferred' };
        }
        if (postCredentials?.keychainLocked) {
            return { kind: 'locked' };
        }
        return {
            kind: 'known',
            fingerprint: postCredentials?.accessToken
                ? computeClaudeAccountFingerprint(configDir, postCredentials.accessToken)
                : null,
        };
    };

    const buildAccountSwitchedDiscard = (postFingerprint: string | null, at: number): AgentUsageProviderSnapshot => ({
        provider: 'claude',
        status: 'unavailable',
        source: 'oauth',
        accountFingerprint: postFingerprint,
        updatedAt: at,
        // Use checkedAt: 0 so merging this discarded Account A response NEVER overwrites
        // an already-published Account B reading, while still invalidating stale Account A data.
        checkedAt: 0,
        windows: [],
        errorCode: 'probe-failed',
    });

    const buildKeychainDeferredPlaceholder = (at: number): AgentUsageProviderSnapshot => ({
        provider: 'claude',
        status: 'unavailable',
        source: 'oauth',
        updatedAt: at,
        checkedAt: at,
        windows: [],
        errorCode: 'keychain-deferred',
    });

    try {
        const fetchUsage = options.fetchUsage ?? defaultFetchUsage;
        const { status, body, retryAfter, observedAt: headerObservedAt } = await fetchUsage(credentials.accessToken, proxyUrl);
        const observedAt = options.now ?? headerObservedAt ?? Date.now();
        // Re-verify active credential identity AFTER HTTP completes so an in-flight response for
        // Account A can NEVER overwrite a newer Account B snapshot after a mid-request account switch.
        const postIdentity = await verifyActiveIdentity();
        if (postIdentity.kind === 'deferred' || postIdentity.kind === 'locked') {
            return buildKeychainDeferredPlaceholder(options.now ?? Date.now());
        }
        if (postIdentity.fingerprint !== accountFingerprint) {
            // Stamp the switch detection time (NOT an earlier HTTP Date header) so the discard
            // reliably evicts any concurrently published Account A snapshot.
            const detectedAt = options.now ?? Math.max(Date.now(), headerObservedAt ?? 0, previous?.updatedAt ?? 0);
            return buildAccountSwitchedDiscard(postIdentity.fingerprint, detectedAt);
        }
        if (status === 401) {
            return {
                provider: 'claude',
                status: 'unauthenticated',
                source: 'oauth',
                accountFingerprint,
                planType: credentials.planType,
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'not-signed-in',
            };
        }
        if (status === 403) {
            return {
                provider: 'claude',
                status: 'error',
                source: 'oauth',
                accountFingerprint,
                planType: credentials.planType,
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'forbidden',
            };
        }
        if (status === 429) {
            const retryAt = observedAt + parseRetryAfterMs(retryAfter, observedAt);
            return preserveStaleOnTransientError({
                previous,
                accountFingerprint,
                planType: credentials.planType,
                now: observedAt,
                errorCode: 'rate-limited',
                retryAt,
            });
        }
        if (status < 200 || status >= 300) {
            return preserveStaleOnTransientError({
                previous,
                accountFingerprint,
                planType: credentials.planType,
                now: observedAt,
                errorCode: 'probe-failed',
            });
        }

        const windows = parseClaudeOAuthUsageResponse(body, observedAt);
        if (windows.length === 0) {
            return {
                provider: 'claude',
                status: 'unavailable',
                source: 'oauth',
                accountFingerprint,
                planType: credentials.planType,
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'empty-quota',
            };
        }

        return {
            provider: 'claude',
            status: 'ok',
            source: 'oauth',
            accountFingerprint,
            planType: credentials.planType,
            updatedAt: observedAt,
            checkedAt: observedAt,
            windows,
            stale: false,
            retryAt: null,
            errorCode: null,
            errorMessage: null,
        };
    } catch (error) {
        // Re-verify credential identity even on timeout/network failure so a late Account A
        // timeout can NEVER write Account A's cached windows back after switching to Account B.
        const postIdentity = await verifyActiveIdentity().catch((): VerifiedIdentity => ({ kind: 'deferred' }));
        const failedAt = options.now ?? Date.now();
        if (postIdentity.kind === 'deferred' || postIdentity.kind === 'locked') {
            return buildKeychainDeferredPlaceholder(failedAt);
        }
        if (postIdentity.fingerprint !== accountFingerprint) {
            // Stamp time AFTER post-failure identity verification completes so any concurrent
            // Account A snapshot published while verification ran is reliably evicted.
            const detectedAt = options.now ?? Math.max(Date.now(), failedAt, previous?.updatedAt ?? 0);
            return buildAccountSwitchedDiscard(postIdentity.fingerprint, detectedAt);
        }
        const isAbort = error instanceof Error && error.name === 'AbortError';
        return preserveStaleOnTransientError({
            previous,
            accountFingerprint,
            planType: credentials.planType,
            now: failedAt,
            errorCode: isAbort ? 'timeout' : 'network',
        });
    }
}
