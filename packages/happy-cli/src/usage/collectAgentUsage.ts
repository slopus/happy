import type { CodexAccountRateLimitsResponse } from '@/codex/codexAppServerClient';
import type { CodexUsageSnapshot } from '@/codex/codexUsage';
import {
    ALL_AGENT_USAGE_PROVIDERS,
    type AgentUsageProviderId,
    type AgentUsageProviderSnapshot,
    type AgentUsageSnapshot,
    type CodexAccountWindowSnapshot,
} from './agentUsageTypes';
import { collectAntigravityUsage } from './antigravityUsage';
import { collectClaudeUsage, type CollectClaudeUsageOptions } from './claudeUsage';
import {
    buildCodexAccountWindowsFromUsage,
    collectCodexProviderUsage,
    extractCodexWindowsFromRateLimits,
    mergeCodexAccountWindowSnapshot,
} from './codexAgentUsage';

export interface AgentUsagePatch {
    scannedAt: number;
    providers?: Partial<Record<AgentUsageProviderId, AgentUsageProviderSnapshot>>;
    codexAccountWindows?: Record<string, CodexAccountWindowSnapshot>;
}

function isNonProbedCodexPlaceholder(snap: AgentUsageProviderSnapshot): boolean {
    return snap.source === 'local'
        && snap.status === 'unavailable'
        && (snap.errorCode === null || snap.errorCode === undefined);
}

function isAuthoritativeLocalCodex(snap: AgentUsageProviderSnapshot): boolean {
    return snap.source === 'local'
        && snap.status === 'ok'
        && snap.windows.length > 0
        && snap.accountFingerprint != null;
}

function isAuthoritativeClaudeOAuth(snap: AgentUsageProviderSnapshot, referenceTime: number): boolean {
    return snap.source === 'oauth'
        && snap.accountFingerprint != null
        && (
            (snap.status === 'ok' && snap.windows.length > 0)
            || (snap.retryAt != null && referenceTime < snap.retryAt)
        );
}

function mergeProviderSnapshots(
    providerId: AgentUsageProviderId,
    existing: AgentUsageProviderSnapshot,
    incoming: AgentUsageProviderSnapshot,
): AgentUsageProviderSnapshot {
    const incomingOrder = incoming.checkedAt ?? incoming.updatedAt;
    const existingOrder = existing.checkedAt ?? existing.updatedAt;

    // 1. Codex: non-probed background placeholder NEVER overrides verified same-identity local `ok`,
    // in EITHER commit order (manual-then-bg OR bg-then-manual), and an older cached `updatedAt`
    // for the same identity never rolls back a newer `ok` reading.
    if (providerId === 'codex') {
        if (
            isAuthoritativeLocalCodex(existing)
            && isNonProbedCodexPlaceholder(incoming)
            && incoming.accountFingerprint === existing.accountFingerprint
        ) {
            return existing;
        }
        if (
            isNonProbedCodexPlaceholder(existing)
            && isAuthoritativeLocalCodex(incoming)
            && existing.accountFingerprint === incoming.accountFingerprint
        ) {
            return incoming;
        }
        if (
            isAuthoritativeLocalCodex(existing)
            && isAuthoritativeLocalCodex(incoming)
            && incoming.accountFingerprint === existing.accountFingerprint
        ) {
            if (incoming.updatedAt < existing.updatedAt) {
                return existing;
            }
            if (incoming.updatedAt > existing.updatedAt) {
                return incoming;
            }
        }
    }

    // 2. Claude:
    //    (a) background `keychain-deferred` placeholder NEVER overrides verified OAuth live windows
    //        or an active 429 Retry-After cooldown, in EITHER commit order;
    //    (b) discarded mid-request account-switch snapshot (`checkedAt === 0`) clears old Account A
    //        when existing still holds a DIFFERENT fingerprint, while NEVER overwriting already-published Account B;
    //    (c) for the same credential identity, a fresher live OAuth reading (`updatedAt`) NEVER
    //        rolls back to an older cached/stale reading while retaining any active 429 hold.
    if (providerId === 'claude') {
        const isAccountSwitchDiscard = (snap: AgentUsageProviderSnapshot): boolean => (
            snap.source === 'oauth'
            && snap.status === 'unavailable'
            && snap.errorCode === 'probe-failed'
            && snap.checkedAt === 0
        );
        if (isAccountSwitchDiscard(incoming)) {
            if (existing.accountFingerprint != null && incoming.accountFingerprint === existing.accountFingerprint) {
                return existing;
            }
            if (existing.errorCode === 'keychain-deferred') {
                return incoming;
            }
            return incoming.updatedAt >= existing.updatedAt ? incoming : existing;
        }
        if (isAccountSwitchDiscard(existing)) {
            if (incoming.accountFingerprint != null && incoming.accountFingerprint === existing.accountFingerprint) {
                return incoming;
            }
            // Background `keychain-deferred` scans have no Keychain access and MUST NEVER overwrite
            // an active account-switch discard tombstone (otherwise App RPC caches could resurrect old Account A).
            if (incoming.errorCode === 'keychain-deferred') {
                return existing;
            }
            return existing.updatedAt > incoming.updatedAt ? existing : incoming;
        }
        if (
            isAuthoritativeClaudeOAuth(existing, incomingOrder)
            && incoming.errorCode === 'keychain-deferred'
        ) {
            return existing;
        }
        if (
            existing.errorCode === 'keychain-deferred'
            && isAuthoritativeClaudeOAuth(incoming, existingOrder)
        ) {
            return incoming;
        }
        if (
            existing.source === 'oauth'
            && incoming.source === 'oauth'
            && existing.accountFingerprint != null
            && incoming.accountFingerprint === existing.accountFingerprint
        ) {
            const existingHasWindows = existing.status === 'ok' && existing.windows.length > 0;
            const incomingHasWindows = incoming.status === 'ok' && incoming.windows.length > 0;
            if (existingHasWindows && incomingHasWindows && existing.updatedAt !== incoming.updatedAt) {
                const fresher = existing.updatedAt > incoming.updatedAt ? existing : incoming;
                const older = fresher === existing ? incoming : existing;
                const olderOrder = older.checkedAt ?? older.updatedAt;
                const fresherOrder = fresher.checkedAt ?? fresher.updatedAt;
                // Keep the fresher live windows AND retain any active 429 cooldown whenever
                // `fresherOrder < older.retryAt` (even if the in-flight 200 landed same-ms or slightly after 429).
                if (
                    older.retryAt != null
                    && fresherOrder < older.retryAt
                    && (fresher.retryAt == null || older.retryAt > fresher.retryAt)
                ) {
                    return {
                        ...fresher,
                        checkedAt: Math.max(fresherOrder, olderOrder),
                        stale: olderOrder >= fresherOrder ? true : fresher.stale,
                        errorCode: olderOrder >= fresherOrder ? 'rate-limited' : fresher.errorCode,
                        retryAt: older.retryAt,
                    };
                }
                return fresher;
            }

            // Cold-start race: one concurrent request returned live 200 windows while the other
            // returned a cold 429 (`status: 'error', windows: [], retryAt`) — NEVER drop the valid
            // windows, and ALWAYS retain an active 429 cooldown whenever `withOrder < retryAt`
            // (even if the in-flight 200 landed same-ms or slightly after the 429!).
            if (existingHasWindows !== incomingHasWindows) {
                const withWindows = existingHasWindows ? existing : incoming;
                const withoutWindows = existingHasWindows ? incoming : existing;
                const withOrder = withWindows.checkedAt ?? withWindows.updatedAt;
                const withoutOrder = withoutWindows.checkedAt ?? withoutWindows.updatedAt;
                if (withoutWindows.status === 'error' && withoutWindows.errorCode !== 'forbidden') {
                    if (
                        withoutWindows.retryAt != null
                        && withOrder < withoutWindows.retryAt
                        && (withWindows.retryAt == null || withoutWindows.retryAt > withWindows.retryAt)
                    ) {
                        return {
                            ...withWindows,
                            checkedAt: Math.max(withOrder, withoutOrder),
                            stale: withoutOrder >= withOrder ? true : withWindows.stale,
                            errorCode: withoutOrder >= withOrder ? 'rate-limited' : withWindows.errorCode,
                            retryAt: withoutWindows.retryAt,
                        };
                    }
                    return withWindows;
                }
            }

            // Active 429 cooldown must not be cleared by an unrefreshed snapshot OR by a later
            // transient 500/network error (`errorCode !== 'forbidden'`) in either commit order.
            const isTransientNonAuthError = (snap: AgentUsageProviderSnapshot): boolean => (
                snap.status === 'error' && snap.errorCode !== 'forbidden'
            );
            if (
                existing.retryAt != null
                && incomingOrder < existing.retryAt
                && (incoming.retryAt == null || incoming.retryAt < existing.retryAt)
                && (incoming.updatedAt <= existing.updatedAt || isTransientNonAuthError(incoming))
            ) {
                return existing;
            }
            if (
                incoming.retryAt != null
                && existingOrder < incoming.retryAt
                && (existing.retryAt == null || existing.retryAt < incoming.retryAt)
                && (existing.updatedAt <= incoming.updatedAt || isTransientNonAuthError(existing))
            ) {
                return incoming;
            }
        }
    }

    return incomingOrder < existingOrder ? existing : incoming;
}

/**
 * Reconciles the server-confirmed daemonState snapshot with the daemon's locally observed
 * in-memory snapshot so lost writes/ACKs never cause the next scan to fall back to a stale
 * server baseline (e.g. losing an observed Claude 429 Retry-After cooldown).
 */
export function mergeAgentUsageBaselines(
    serverSnapshot: AgentUsageSnapshot | null | undefined,
    localSnapshot: AgentUsageSnapshot | null | undefined,
): AgentUsageSnapshot | null {
    if (!serverSnapshot) return localSnapshot ?? null;
    if (!localSnapshot) return serverSnapshot;
    return mergeAgentUsageSnapshots(serverSnapshot, {
        scannedAt: localSnapshot.scannedAt,
        providers: localSnapshot.providers,
        codexAccountWindows: localSnapshot.codexAccountWindows,
    });
}

/**
 * Merges a partial usage patch into the latest daemon snapshot without losing
 * concurrent writes from other providers or Codex managed-account probes.
 */
export function mergeAgentUsageSnapshots(
    base: AgentUsageSnapshot | null | undefined,
    patch: AgentUsagePatch,
): AgentUsageSnapshot {
    const providers: AgentUsageSnapshot['providers'] = { ...(base?.providers ?? {}) };
    for (const providerId of ALL_AGENT_USAGE_PROVIDERS) {
        const incoming = patch.providers?.[providerId];
        if (!incoming) continue;
        const existing = providers[providerId];
        providers[providerId] = existing
            ? mergeProviderSnapshots(providerId, existing, incoming)
            : incoming;
    }

    const codexAccountWindows: Record<string, CodexAccountWindowSnapshot> = {
        ...(base?.codexAccountWindows ?? {}),
    };
    for (const [profileId, incoming] of Object.entries(patch.codexAccountWindows ?? {})) {
        const existing = codexAccountWindows[profileId];
        codexAccountWindows[profileId] = mergeCodexAccountWindowSnapshot(existing, {
            profileId,
            planType: incoming.planType,
            windows: incoming.windows,
            observedAt: incoming.updatedAt,
            allowWeeklyUpdate: true,
            sourceMachineId: incoming.sourceMachineId,
        });
    }

    return {
        version: 1,
        scannedAt: Math.max(base?.scannedAt ?? 0, patch.scannedAt),
        providers,
        ...(Object.keys(codexAccountWindows).length > 0 ? { codexAccountWindows } : {}),
    };
}

export interface CollectAgentUsageOptions {
    previous?: AgentUsageSnapshot | null;
    providers?: readonly AgentUsageProviderId[];
    codexAccountUsage?: Array<{ profileId: string; usage: CodexUsageSnapshot }>;
    probeLocalCodex?: boolean;
    /** Only allow macOS Keychain lookup on explicit user-triggered refresh. */
    allowClaudeKeychain?: boolean;
    machineId?: string;
    now?: number;
    claudeOptions?: Pick<CollectClaudeUsageOptions, 'readSettings' | 'readCredentials' | 'fetchUsage'>;
    collectors?: {
        codex?: () => Promise<AgentUsageProviderSnapshot>;
        antigravity?: () => Promise<AgentUsageProviderSnapshot>;
        claude?: () => Promise<AgentUsageProviderSnapshot>;
    };
}

export async function collectAgentUsagePatch(
    options: CollectAgentUsageOptions = {},
): Promise<AgentUsagePatch> {
    const fixedNow = options.now;
    const targetProviders = options.providers?.length
        ? [...new Set(options.providers)]
        : [...ALL_AGENT_USAGE_PROVIDERS];
    const codexAccountWindows = options.codexAccountUsage
        ? buildCodexAccountWindowsFromUsage(options.codexAccountUsage, undefined, options.machineId)
        : undefined;

    const patchProviders: Partial<Record<AgentUsageProviderId, AgentUsageProviderSnapshot>> = {};

    await Promise.all(targetProviders.map(async (provider) => {
        try {
            if (provider === 'codex') {
                patchProviders.codex = options.collectors?.codex
                    ? await options.collectors.codex()
                    : await collectCodexProviderUsage({
                        previous: options.previous?.providers.codex,
                        probeLocal: options.probeLocalCodex,
                        ...(fixedNow !== undefined ? { now: fixedNow } : {}),
                    });
            } else if (provider === 'antigravity') {
                patchProviders.antigravity = options.collectors?.antigravity
                    ? await options.collectors.antigravity()
                    : await collectAntigravityUsage(fixedNow !== undefined ? { now: fixedNow } : {});
            } else if (provider === 'claude') {
                patchProviders.claude = options.collectors?.claude
                    ? await options.collectors.claude()
                    : await collectClaudeUsage({
                        previous: options.previous?.providers.claude,
                        allowKeychain: options.allowClaudeKeychain === true,
                        ...(fixedNow !== undefined ? { now: fixedNow } : {}),
                        ...(options.claudeOptions ?? {}),
                    });
            }
        } catch {
            const failedAt = fixedNow ?? Date.now();
            patchProviders[provider] = {
                provider,
                status: 'error',
                updatedAt: failedAt,
                checkedAt: failedAt,
                windows: [],
                errorCode: 'probe-failed',
            };
        }
    }));

    const completedAt = fixedNow ?? Date.now();
    return {
        scannedAt: Math.max(completedAt, ...Object.values(patchProviders).map((item) => item?.checkedAt ?? item?.updatedAt ?? completedAt)),
        providers: patchProviders,
        ...(codexAccountWindows && Object.keys(codexAccountWindows).length > 0 ? { codexAccountWindows } : {}),
    };
}

export async function collectAgentUsageSnapshot(
    options: CollectAgentUsageOptions = {},
): Promise<AgentUsageSnapshot> {
    const patch = await collectAgentUsagePatch(options);
    return mergeAgentUsageSnapshots(options.previous, patch);
}

/**
 * Merges a managed Codex account probe observation into `codexAccountWindows[profileId]`.
 * - Preserves the exact `observedAt` captured when the probe read limits.
 * - When the server rejected the weekly quota (`accepted === false`), NEVER overwrites
 *   the weekly window; only merges a newer 5h window.
 * - Never writes managed profile readings into unattributed `providers.codex`.
 */
export function mergeCodexProbeIntoAgentUsage(
    previous: AgentUsageSnapshot | null | undefined,
    params: {
        profileId: string;
        limits: CodexAccountRateLimitsResponse;
        observedAt: number;
        accepted: boolean;
        machineId?: string;
    },
): AgentUsageSnapshot {
    const extracted = extractCodexWindowsFromRateLimits(params.limits?.rateLimits, params.observedAt);
    if (extracted.windows.length === 0) {
        return previous ?? { version: 1, scannedAt: params.observedAt, providers: {} };
    }

    const codexAccountWindows: Record<string, CodexAccountWindowSnapshot> = {
        ...(previous?.codexAccountWindows ?? {}),
    };
    const mergedEntry = mergeCodexAccountWindowSnapshot(codexAccountWindows[params.profileId], {
        profileId: params.profileId,
        planType: extracted.planType,
        windows: extracted.windows,
        observedAt: params.observedAt,
        allowWeeklyUpdate: params.accepted,
        sourceMachineId: params.machineId ?? null,
    });
    if (mergedEntry.windows.length > 0) {
        codexAccountWindows[params.profileId] = mergedEntry;
    }

    return {
        version: 1,
        scannedAt: Math.max(previous?.scannedAt ?? 0, params.observedAt),
        providers: { ...(previous?.providers ?? {}) },
        ...(Object.keys(codexAccountWindows).length > 0 ? { codexAccountWindows } : {}),
    };
}
