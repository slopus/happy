import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import {
    CodexAppServerClient,
    resolveCodexExecutablePath,
    type CodexAccountRateLimitsResponse,
} from '@/codex/codexAppServerClient';
import type { CodexUsageRateLimits, CodexUsageSnapshot } from '@/codex/codexUsage';
import { resolveExecutable } from '@/environment/processRunner';
import {
    clampPercent,
    normalizePlanLabel,
    type AgentUsageProviderSnapshot,
    type AgentUsageWindow,
    type CodexAccountWindowSnapshot,
} from './agentUsageTypes';

const FIVE_HOUR_MINUTES = 300;
const WEEKLY_MINUTES = 10_080;

interface RawCodexWindow {
    usedPercent?: number;
    windowMinutes?: number;
    windowDurationMins?: number;
    resetsAt?: number;
}

function normalizeResetMs(resetsAt: number | undefined): number | null {
    if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || resetsAt <= 0) return null;
    // Codex emits Unix seconds (e.g. 1796977304); accept ms if already scaled.
    return resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
}

function classifyCodexWindow(
    raw: RawCodexWindow | null | undefined,
    fallbackSlot: 'primary' | 'secondary',
    observedAt?: number,
): AgentUsageWindow | null {
    if (!raw || typeof raw.usedPercent !== 'number' || !Number.isFinite(raw.usedPercent)) {
        return null;
    }
    const rawMinutes = typeof raw.windowDurationMins === 'number'
        ? raw.windowDurationMins
        : typeof raw.windowMinutes === 'number'
            ? raw.windowMinutes
            : undefined;
    const windowMinutes = rawMinutes && rawMinutes > 0
        ? rawMinutes
        : fallbackSlot === 'primary'
            ? FIVE_HOUR_MINUTES
            : WEEKLY_MINUTES;
    const id = windowMinutes === WEEKLY_MINUTES
        ? 'weekly'
        : windowMinutes === FIVE_HOUR_MINUTES
            ? '5h'
            : `window-${windowMinutes}m`;

    return {
        id,
        windowMinutes,
        usedPercent: clampPercent(raw.usedPercent),
        resetsAt: normalizeResetMs(raw.resetsAt),
        ...(observedAt !== undefined ? { observedAt } : {}),
    };
}

export function isAccountLevelCodexRateLimit(
    rateLimits: CodexAccountRateLimitsResponse['rateLimits'] | CodexUsageRateLimits | null | undefined,
): boolean {
    if (!rateLimits) return false;
    const limitId = (rateLimits as { limitId?: string | null }).limitId;
    return limitId == null || limitId === 'codex';
}

export function extractCodexWindowsFromRateLimits(
    rateLimits: CodexUsageRateLimits | CodexAccountRateLimitsResponse['rateLimits'] | null | undefined,
    observedAt?: number,
): { planType: string | null; windows: AgentUsageWindow[] } {
    if (!isAccountLevelCodexRateLimit(rateLimits)) return { planType: null, windows: [] };
    const candidates: AgentUsageWindow[] = [];
    const primary = classifyCodexWindow(rateLimits!.primary as RawCodexWindow | null | undefined, 'primary', observedAt);
    const secondary = classifyCodexWindow(rateLimits!.secondary as RawCodexWindow | null | undefined, 'secondary', observedAt);
    if (primary) candidates.push(primary);
    if (secondary && !candidates.some((item) => item.id === secondary.id)) {
        candidates.push(secondary);
    }
    // Keep weekly before 5h for stable visual hierarchy.
    candidates.sort((a, b) => b.windowMinutes - a.windowMinutes);
    const planType = normalizePlanLabel((rateLimits as { planType?: string | null }).planType);
    return { planType, windows: candidates };
}

export function mergeCodexAccountWindowSnapshot(
    existing: CodexAccountWindowSnapshot | undefined,
    incoming: {
        profileId: string;
        planType?: string | null;
        windows: AgentUsageWindow[];
        observedAt: number;
        allowWeeklyUpdate: boolean;
        sourceMachineId?: string | null;
    },
): CodexAccountWindowSnapshot {
    const byId = new Map<string, AgentUsageWindow>();
    for (const win of existing?.windows ?? []) {
        byId.set(win.id, win);
    }

    let weeklyObservedAt = existing?.weeklyObservedAt ?? null;
    let sessionObservedAt = existing?.sessionObservedAt ?? null;
    let changed = false;

    for (const win of incoming.windows) {
        const isWeekly = win.windowMinutes === WEEKLY_MINUTES || win.id === 'weekly';
        const isSession = win.windowMinutes === FIVE_HOUR_MINUTES || win.id === '5h';
        if (isWeekly && !incoming.allowWeeklyUpdate) {
            continue;
        }
        const prevWin = byId.get(win.id);
        const prevObs = prevWin?.observedAt
            ?? (isWeekly ? weeklyObservedAt : isSession ? sessionObservedAt : existing?.updatedAt)
            ?? 0;
        const winObs = win.observedAt ?? incoming.observedAt;
        if (!prevWin || winObs >= prevObs) {
            byId.set(win.id, { ...win, observedAt: winObs });
            if (isWeekly) weeklyObservedAt = Math.max(weeklyObservedAt ?? 0, winObs);
            if (isSession) sessionObservedAt = Math.max(sessionObservedAt ?? 0, winObs);
            changed = true;
        }
    }

    const mergedWindows = [...byId.values()].sort((a, b) => b.windowMinutes - a.windowMinutes);
    const updatedAt = Math.max(
        existing?.updatedAt ?? 0,
        changed ? incoming.observedAt : 0,
        weeklyObservedAt ?? 0,
        sessionObservedAt ?? 0,
    );

    return {
        profileId: incoming.profileId,
        planType: (changed && incoming.planType) ? incoming.planType : (existing?.planType ?? incoming.planType ?? null),
        updatedAt: updatedAt || incoming.observedAt,
        weeklyObservedAt,
        sessionObservedAt,
        sourceMachineId: changed
            ? (incoming.sourceMachineId ?? existing?.sourceMachineId ?? null)
            : (existing?.sourceMachineId ?? incoming.sourceMachineId ?? null),
        windows: mergedWindows,
    };
}

export function buildCodexAccountWindowsFromUsage(
    codexAccountUsage: Array<{ profileId: string; usage: CodexUsageSnapshot }> | undefined,
    previous?: Record<string, CodexAccountWindowSnapshot>,
    machineId?: string,
): Record<string, CodexAccountWindowSnapshot> {
    const merged: Record<string, CodexAccountWindowSnapshot> = { ...(previous ?? {}) };
    if (!codexAccountUsage) return merged;

    for (const entry of codexAccountUsage) {
        const rateLimits = entry.usage.latestEvent?.rateLimits;
        if (!rateLimits) continue;
        const observedMs = entry.usage.latestEvent?.rateLimitsTimestamp
            ? Date.parse(entry.usage.latestEvent.rateLimitsTimestamp)
            : entry.usage.scannedAt;
        if (!Number.isFinite(observedMs)) continue;

        const extracted = extractCodexWindowsFromRateLimits(rateLimits, observedMs);
        if (extracted.windows.length === 0) continue;
        merged[entry.profileId] = mergeCodexAccountWindowSnapshot(merged[entry.profileId], {
            profileId: entry.profileId,
            planType: extracted.planType,
            windows: extracted.windows,
            observedAt: observedMs,
            allowWeeklyUpdate: true,
            sourceMachineId: machineId ?? null,
        });
    }

    return merged;
}

function applyCodexProxyEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const proxyUrl = env.HAPPY_CODEX_PROXY_URL || env.CODEX_PROXY_URL;
    return proxyUrl
        ? { ...env, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl }
        : env;
}

const LOCAL_CODEX_PROBE_TIMEOUT_MS = 18_000;

async function probeLocalCodexRateLimits(env: NodeJS.ProcessEnv): Promise<CodexAccountRateLimitsResponse> {
    const client = new CodexAppServerClient(undefined, { type: 'spawn' }, applyCodexProxyEnv(env));
    const abortController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
                abortController.abort();
                void client.disconnect().catch(() => undefined);
                reject(new Error(`Local Codex quota probe timed out after ${LOCAL_CODEX_PROBE_TIMEOUT_MS}ms`));
            }, LOCAL_CODEX_PROBE_TIMEOUT_MS);
            timer.unref?.();
        });
        return await Promise.race([
            (async () => {
                await client.connect({ signal: abortController.signal });
                return await client.readAccountRateLimits();
            })(),
            timeoutPromise,
        ]);
    } finally {
        if (timer) clearTimeout(timer);
        abortController.abort();
        await client.disconnect({ waitForExit: true }).catch(() => undefined);
    }
}

const MAX_CODEX_AUTH_BYTES = 256 * 1024;
const LOCAL_CODEX_AUTH_READ_TIMEOUT_MS = 2_000;

async function isRegularFileBounded(filePath: string, timeoutMs = LOCAL_CODEX_AUTH_READ_TIMEOUT_MS): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        return await Promise.race([
            stat(filePath).then((info) => info.isFile()).catch(() => false),
            new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), timeoutMs);
                timer.unref?.();
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function resolveLocalCodexExecutable(env: NodeJS.ProcessEnv): Promise<string | null> {
    if (env.HAPPY_CODEX_PATH?.trim()) {
        try {
            const resolved = resolveCodexExecutablePath(env);
            return await isRegularFileBounded(resolved) ? resolved : null;
        } catch {
            return null;
        }
    }
    const envPath = env.PATH ?? env.Path;
    return await resolveExecutable('codex', envPath, [join(homedir(), '.local/bin/codex')], {
        pathExt: env.PATHEXT ?? env.PathExt,
    });
}

/**
 * Non-blocking, regular-file-verified, size- and time-bounded reader for local `~/.codex/auth.json`.
 * Rejects FIFOs, devices, directories, and oversized files before opening so background daemon
 * scans can never stall the Node.js event loop.
 */
export async function readLocalCodexIdentityFingerprint(
    codexHome: string,
    timeoutMs: number = LOCAL_CODEX_AUTH_READ_TIMEOUT_MS,
): Promise<string | null> {
    const authPath = join(codexHome, 'auth.json');
    let timer: ReturnType<typeof setTimeout> | null = null;
    const readTask = (async (): Promise<string | null> => {
        let fh: Awaited<ReturnType<typeof open>> | null = null;
        try {
            const preInfo = await stat(authPath);
            if (!preInfo.isFile() || preInfo.size <= 0 || preInfo.size > MAX_CODEX_AUTH_BYTES) {
                return null;
            }
            const openFlags = fsConstants.O_RDONLY | (typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0);
            fh = await open(authPath, openFlags);
            const fdInfo = await fh.stat();
            if (!fdInfo.isFile() || fdInfo.size <= 0 || fdInfo.size > MAX_CODEX_AUTH_BYTES) {
                return null;
            }
            const buf = Buffer.allocUnsafe(MAX_CODEX_AUTH_BYTES + 1);
            let totalRead = 0;
            while (totalRead <= MAX_CODEX_AUTH_BYTES) {
                const { bytesRead } = await fh.read(buf, totalRead, buf.length - totalRead, totalRead);
                if (bytesRead === 0) break;
                totalRead += bytesRead;
            }
            if (totalRead === 0 || totalRead > MAX_CODEX_AUTH_BYTES) {
                return null;
            }
            const parsed = JSON.parse(buf.subarray(0, totalRead).toString('utf8')) as Record<string, unknown> | null;
            if (!parsed || typeof parsed !== 'object') return null;
            const tokens = parsed.tokens as Record<string, unknown> | undefined;
            const identitySeed = (
                (typeof tokens?.account_id === 'string' && tokens.account_id.trim())
                || (typeof tokens?.id_token === 'string' && tokens.id_token.trim())
                || (typeof tokens?.access_token === 'string' && tokens.access_token.trim())
                || (typeof parsed.OPENAI_API_KEY === 'string' && parsed.OPENAI_API_KEY.trim())
            );
            if (!identitySeed) return null;
            return createHash('sha256').update(`codex-local:${identitySeed}`).digest('hex').slice(0, 16);
        } catch {
            return null;
        } finally {
            await fh?.close().catch(() => undefined);
        }
    })();

    try {
        return await Promise.race([
            readTask,
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), timeoutMs);
                timer.unref?.();
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export interface CollectCodexProviderOptions {
    /** Previous local Codex provider snapshot, preserved only when verified against the same local identity. */
    previous?: AgentUsageProviderSnapshot | null;
    probeLocal?: boolean;
    env?: NodeJS.ProcessEnv;
    now?: number;
    probeLocalFn?: (env: NodeJS.ProcessEnv) => Promise<CodexAccountRateLimitsResponse>;
    isInstalled?: () => Promise<boolean>;
    hasLocalAuth?: () => boolean;
    /** Optional non-sensitive local auth fingerprint override (string or reader called before & after probe). */
    localIdentityFingerprint?: string | null | (() => string | null);
}

/**
 * Collects quota strictly for the machine's local `~/.codex` login.
 * Never reads aggregated heatmap `codexUsage` or managed `codexAccountWindows` here,
 * keeping local login attribution completely separate from managed profiles.
 */
export async function collectCodexProviderUsage(
    options: CollectCodexProviderOptions = {},
): Promise<AgentUsageProviderSnapshot> {
    const now = options.now ?? Date.now();
    const env = options.env ?? process.env;
    const codexHome = env.CODEX_HOME?.trim() || join(homedir(), '.codex');

    const resolveFingerprint = async (): Promise<string | null> => {
        if (typeof options.localIdentityFingerprint === 'function') {
            return options.localIdentityFingerprint();
        }
        if (options.localIdentityFingerprint !== undefined) {
            return options.localIdentityFingerprint;
        }
        return await readLocalCodexIdentityFingerprint(codexHome);
    };

    const resolvedCodexPath = options.isInstalled
        ? null
        : await resolveLocalCodexExecutable(env);
    const installed = options.isInstalled
        ? await options.isInstalled()
        : resolvedCodexPath !== null;
    // Prepend discovered directory (e.g. ~/.local/bin) to PATH rather than setting HAPPY_CODEX_PATH,
    // because HAPPY_CODEX_PATH enforces custom-build sibling host checks that reject standard npm launchers.
    const resolvedDir = resolvedCodexPath ? dirname(resolvedCodexPath) : null;
    const rawPath = env.PATH ?? env.Path ?? '';
    const pathParts = rawPath.split(delimiter).filter(Boolean);
    const probeEnv = resolvedDir && !env.HAPPY_CODEX_PATH?.trim() && !pathParts.includes(resolvedDir)
        ? { ...env, PATH: [resolvedDir, ...pathParts].join(delimiter) }
        : env;
    const localFingerprint = await resolveFingerprint();
    const hasLocalAuth = options.hasLocalAuth
        ? options.hasLocalAuth()
        : (localFingerprint !== null || await isRegularFileBounded(join(codexHome, 'auth.json')));

    const canPreservePreviousLocal = Boolean(
        options.previous
        && options.previous.source === 'local'
        && options.previous.status === 'ok'
        && options.previous.windows.length > 0
        && options.previous.accountFingerprint != null
        && localFingerprint != null
        && options.previous.accountFingerprint === localFingerprint,
    );

    if (!installed) {
        return {
            provider: 'codex',
            status: 'unavailable',
            source: 'local',
            accountFingerprint: localFingerprint,
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'not-installed',
        };
    }

    if (!hasLocalAuth) {
        return {
            provider: 'codex',
            status: 'unauthenticated',
            source: 'local',
            accountFingerprint: null,
            updatedAt: now,
            checkedAt: now,
            windows: [],
            errorCode: 'not-signed-in',
        };
    }

    if (options.probeLocal) {
        // Require a verifiable non-null local identity fingerprint BEFORE and AFTER probing so a
        // mid-probe account switch or unreadable auth file can never misattribute quota.
        if (localFingerprint === null) {
            return {
                provider: 'codex',
                status: 'unavailable',
                source: 'local',
                accountFingerprint: null,
                updatedAt: now,
                checkedAt: now,
                windows: [],
                errorCode: 'probe-failed',
            };
        }
        try {
            const response = await (options.probeLocalFn ?? probeLocalCodexRateLimits)(probeEnv);
            const postProbeFingerprint = await resolveFingerprint();
            const observedAt = options.now ?? Date.now();
            if (postProbeFingerprint === null || postProbeFingerprint !== localFingerprint) {
                return {
                    provider: 'codex',
                    status: 'unavailable',
                    source: 'local',
                    accountFingerprint: postProbeFingerprint,
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: 'probe-failed',
                };
            }
            const extracted = extractCodexWindowsFromRateLimits(response?.rateLimits, observedAt);
            if (extracted.windows.length > 0) {
                return {
                    provider: 'codex',
                    status: 'ok',
                    source: 'local',
                    accountFingerprint: postProbeFingerprint,
                    planType: extracted.planType,
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: extracted.windows,
                    stale: false,
                    errorCode: null,
                    errorMessage: null,
                };
            }
            return {
                provider: 'codex',
                status: 'unavailable',
                source: 'local',
                accountFingerprint: postProbeFingerprint,
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'empty-quota',
            };
        } catch {
            const postErrorFingerprint = await resolveFingerprint();
            const checkedAt = options.now ?? Date.now();
            if (
                canPreservePreviousLocal
                && options.previous
                && postErrorFingerprint != null
                && postErrorFingerprint === localFingerprint
            ) {
                return {
                    ...options.previous,
                    checkedAt,
                    stale: true,
                    errorCode: 'probe-failed',
                };
            }
            return {
                provider: 'codex',
                status: 'error',
                source: 'local',
                accountFingerprint: postErrorFingerprint,
                updatedAt: checkedAt,
                checkedAt,
                windows: [],
                errorCode: 'probe-failed',
            };
        }
    }

    // Background scan without probing local Codex: preserve ONLY verified same-identity local snapshot.
    // Do NOT advance `checkedAt` to `now` since no live probe occurred; advancing `checkedAt` would
    // make a stale cached copy appear newer than an overlapping interactive manual probe.
    if (canPreservePreviousLocal && options.previous) {
        return {
            ...options.previous,
            checkedAt: options.previous.checkedAt ?? options.previous.updatedAt,
        };
    }

    return {
        provider: 'codex',
        status: 'unavailable',
        source: 'local',
        accountFingerprint: localFingerprint,
        updatedAt: now,
        checkedAt: now,
        windows: [],
        errorCode: null,
    };
}
