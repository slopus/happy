import type { CodexAccountProfile, CodexMachineBinding } from '@/sync/apiCodexAccounts';
import type { Machine } from '@/sync/storageTypes';
import { t } from '@/text';

export type AgentUsageProviderId = 'codex' | 'antigravity' | 'claude';
export type AgentUsageStatus = 'ok' | 'unauthenticated' | 'unavailable' | 'error';
export type UsagePercentageDisplay = 'used' | 'remaining';
export type UsageRosterMode = 'detailed' | 'compact';
export type UsageHealthTone = 'healthy' | 'warning' | 'critical';
export type UsageRefreshErrorKind = 'unsupported-daemon' | 'offline' | 'failed';

export const LOCAL_CODEX_PROFILE_ID = '__local__';

export type AgentUsageErrorCode =
    | 'not-installed'
    | 'not-signed-in'
    | 'api-key-mode'
    | 'rate-limited'
    | 'forbidden'
    | 'keychain-locked'
    | 'keychain-deferred'
    | 'proxy-error'
    | 'empty-quota'
    | 'unsupported-version'
    | 'network'
    | 'probe-failed'
    | 'timeout';

export interface AgentUsageWindow {
    id: string;
    label?: string;
    group?: string;
    windowMinutes: number;
    usedPercent: number;
    resetsAt: number | null;
    observedAt?: number;
}

export interface AgentUsageProviderSnapshot {
    provider: AgentUsageProviderId;
    status: AgentUsageStatus;
    source?: 'local' | 'managed-profile' | 'cli' | 'oauth';
    accountFingerprint?: string | null;
    planType?: string | null;
    updatedAt: number;
    checkedAt?: number;
    windows: AgentUsageWindow[];
    accountLabel?: string | null;
    stale?: boolean;
    retryAt?: number | null;
    errorCode?: AgentUsageErrorCode | null;
    errorMessage?: string | null;
}

export interface CodexAccountWindowSnapshot {
    profileId: string;
    planType?: string | null;
    updatedAt: number;
    weeklyObservedAt?: number | null;
    sessionObservedAt?: number | null;
    sourceMachineId?: string | null;
    windows: AgentUsageWindow[];
}

export interface AgentUsageSnapshot {
    version: 1;
    scannedAt: number;
    providers: Partial<Record<AgentUsageProviderId, AgentUsageProviderSnapshot>>;
    codexAccountWindows?: Record<string, CodexAccountWindowSnapshot>;
}

export interface CodexAccountUsageEntry {
    profile: CodexAccountProfile;
    planType: string | null;
    windows: AgentUsageWindow[];
    updatedAt: number | null;
    boundMachineNames: string[];
    refreshableMachineId: string | null;
    sourceMachineName: string | null;
    quotaStale: boolean;
    quotaReset: boolean;
}

export interface UnifiedProviderUsage {
    provider: AgentUsageProviderId;
    displayName: string;
    status: AgentUsageStatus;
    planType: string | null;
    accountLabel: string | null;
    sourceMachineName: string | null;
    updatedAt: number | null;
    windows: AgentUsageWindow[];
    tightestWindow: AgentUsageWindow | null;
    errorCode: AgentUsageErrorCode | null;
    stale: boolean;
    retryAt: number | null;
    /** True when the provider CLI is installed on the machine but no reading has arrived yet. */
    awaitingInitialRead: boolean;
    /** Exact target that clicking refresh on this provider row will probe. */
    refreshTarget:
        | { kind: 'managed-codex'; profileId: string; machineId: string | null }
        | { kind: 'machine-provider'; provider: AgentUsageProviderId; machineId: string | null };
    codexAccounts?: CodexAccountUsageEntry[];
    /** True when the selected machine is unbound and can switch to its own local Codex login. */
    hasLocalCodexOption?: boolean;
}

export const PROVIDER_DISPLAY_NAMES: Record<AgentUsageProviderId, string> = {
    codex: 'Codex',
    antigravity: 'Antigravity',
    claude: 'Claude',
};

export const PROVIDER_ORDER: readonly AgentUsageProviderId[] = ['codex', 'antigravity', 'claude'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(100, Math.max(0, Math.round(value)));
}

function getMachineLabel(machine: Machine | undefined, fallbackId?: string | null): string | null {
    if (machine) {
        return machine.metadata?.displayName || machine.metadata?.host || machine.id;
    }
    return fallbackId || null;
}

function parseWindow(raw: unknown): AgentUsageWindow | null {
    if (!isRecord(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id) return null;
    if (typeof raw.usedPercent !== 'number' || !Number.isFinite(raw.usedPercent)) return null;
    const windowMinutes = typeof raw.windowMinutes === 'number' && Number.isFinite(raw.windowMinutes) && raw.windowMinutes >= 0
        ? raw.windowMinutes
        : 0;
    const resetsAt = typeof raw.resetsAt === 'number' && Number.isFinite(raw.resetsAt) && raw.resetsAt > 0
        ? raw.resetsAt
        : null;
    const observedAt = typeof raw.observedAt === 'number' && Number.isFinite(raw.observedAt) && raw.observedAt > 0
        ? raw.observedAt
        : undefined;
    return {
        id: raw.id,
        ...(typeof raw.label === 'string' && raw.label ? { label: raw.label } : {}),
        ...(typeof raw.group === 'string' && raw.group ? { group: raw.group } : {}),
        windowMinutes,
        usedPercent: clampPercent(raw.usedPercent),
        resetsAt,
        ...(observedAt !== undefined ? { observedAt } : {}),
    };
}

function parseProviderSnapshot(raw: unknown): AgentUsageProviderSnapshot | null {
    if (!isRecord(raw)) return null;
    if (raw.provider !== 'codex' && raw.provider !== 'antigravity' && raw.provider !== 'claude') return null;
    if (raw.status !== 'ok' && raw.status !== 'unauthenticated' && raw.status !== 'unavailable' && raw.status !== 'error') {
        return null;
    }
    const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();
    const checkedAt = typeof raw.checkedAt === 'number' && Number.isFinite(raw.checkedAt) ? raw.checkedAt : undefined;
    const windows = Array.isArray(raw.windows)
        ? raw.windows.map(parseWindow).filter((item): item is AgentUsageWindow => item !== null)
        : [];
    const retryAt = typeof raw.retryAt === 'number' && Number.isFinite(raw.retryAt) ? raw.retryAt : null;
    return {
        provider: raw.provider,
        status: raw.status,
        ...(raw.source === 'local' || raw.source === 'managed-profile' || raw.source === 'cli' || raw.source === 'oauth'
            ? { source: raw.source }
            : {}),
        ...(typeof raw.accountFingerprint === 'string' && raw.accountFingerprint
            ? { accountFingerprint: raw.accountFingerprint }
            : {}),
        planType: typeof raw.planType === 'string' && raw.planType ? raw.planType : null,
        updatedAt,
        ...(checkedAt !== undefined ? { checkedAt } : {}),
        windows,
        accountLabel: typeof raw.accountLabel === 'string' && raw.accountLabel ? raw.accountLabel : null,
        stale: raw.stale === true,
        retryAt,
        errorCode: typeof raw.errorCode === 'string' ? raw.errorCode as AgentUsageErrorCode : null,
        errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : null,
    };
}

export function parseAgentUsageSnapshot(daemonState: unknown): AgentUsageSnapshot | null {
    if (!isRecord(daemonState)) return null;
    const raw = daemonState.agentUsage;
    if (!isRecord(raw) || raw.version !== 1 || typeof raw.scannedAt !== 'number') return null;
    const providersRaw = isRecord(raw.providers) ? raw.providers : {};
    const providers: AgentUsageSnapshot['providers'] = {};
    for (const id of PROVIDER_ORDER) {
        const parsed = parseProviderSnapshot(providersRaw[id]);
        if (parsed && parsed.provider === id) providers[id] = parsed;
    }

    let codexAccountWindows: Record<string, CodexAccountWindowSnapshot> | undefined;
    if (isRecord(raw.codexAccountWindows)) {
        const parsedAccounts: Record<string, CodexAccountWindowSnapshot> = {};
        for (const [profileId, entry] of Object.entries(raw.codexAccountWindows)) {
            if (!isRecord(entry) || typeof entry.updatedAt !== 'number') continue;
            const windows = Array.isArray(entry.windows)
                ? entry.windows.map(parseWindow).filter((item): item is AgentUsageWindow => item !== null)
                : [];
            parsedAccounts[profileId] = {
                profileId,
                planType: typeof entry.planType === 'string' && entry.planType ? entry.planType : null,
                updatedAt: entry.updatedAt,
                weeklyObservedAt: typeof entry.weeklyObservedAt === 'number' ? entry.weeklyObservedAt : null,
                sessionObservedAt: typeof entry.sessionObservedAt === 'number' ? entry.sessionObservedAt : null,
                sourceMachineId: typeof entry.sourceMachineId === 'string' ? entry.sourceMachineId : null,
                windows,
            };
        }
        if (Object.keys(parsedAccounts).length > 0) {
            codexAccountWindows = parsedAccounts;
        }
    }

    return {
        version: 1,
        scannedAt: raw.scannedAt,
        providers,
        ...(codexAccountWindows ? { codexAccountWindows } : {}),
    };
}

function mergeCodexWindowRecord(
    a: CodexAccountWindowSnapshot | undefined,
    b: CodexAccountWindowSnapshot | undefined,
): CodexAccountWindowSnapshot | undefined {
    if (!a) return b;
    if (!b) return a;
    const byId = new Map<string, { win: AgentUsageWindow; obs: number; sourceMachineId: string | null }>();
    const addEntry = (entry: CodexAccountWindowSnapshot) => {
        for (const win of entry.windows) {
            const isWeekly = win.windowMinutes === 10_080 || win.id === 'weekly';
            const isSession = win.windowMinutes === 300 || win.id === '5h';
            const obs = win.observedAt
                ?? (isWeekly ? entry.weeklyObservedAt : isSession ? entry.sessionObservedAt : null)
                ?? entry.updatedAt;
            const existing = byId.get(win.id);
            if (!existing || obs > existing.obs) {
                byId.set(win.id, {
                    win: { ...win, observedAt: obs },
                    obs,
                    sourceMachineId: entry.sourceMachineId ?? null,
                });
            }
        }
    };
    addEntry(a);
    addEntry(b);
    const mergedWindows = [...byId.values()]
        .map((item) => item.win)
        .sort((x, y) => y.windowMinutes - x.windowMinutes);
    const weeklyItem = byId.get('weekly');
    const sessionItem = byId.get('5h');
    const fresher = b.updatedAt > a.updatedAt ? b : a;
    return {
        profileId: fresher.profileId,
        planType: fresher.planType ?? a.planType ?? b.planType ?? null,
        updatedAt: Math.max(a.updatedAt, b.updatedAt),
        weeklyObservedAt: weeklyItem?.obs ?? fresher.weeklyObservedAt ?? null,
        sessionObservedAt: sessionItem?.obs ?? fresher.sessionObservedAt ?? null,
        sourceMachineId: sessionItem?.sourceMachineId ?? weeklyItem?.sourceMachineId ?? fresher.sourceMachineId ?? null,
        windows: mergedWindows,
    };
}

function isSameProviderIdentity(
    a: AgentUsageProviderSnapshot,
    b: AgentUsageProviderSnapshot,
): boolean {
    if (a.source && b.source && a.source !== b.source) return false;
    // If one side carries a verified accountFingerprint and the other lost/omits it
    // (e.g. local Codex probe failure after fingerprint loss), NEVER treat them as the same account.
    if (Boolean(a.accountFingerprint) !== Boolean(b.accountFingerprint)) return false;
    if (a.accountFingerprint && b.accountFingerprint) {
        return a.accountFingerprint === b.accountFingerprint;
    }
    return true;
}

function mergeProviderSnapshots(
    a: AgentUsageProviderSnapshot,
    b: AgentUsageProviderSnapshot,
): AgentUsageProviderSnapshot {
    const aOrder = a.checkedAt ?? a.updatedAt;
    const bOrder = b.checkedAt ?? b.updatedAt;

    // Claude account-switch discard (`checkedAt === 0`) and background `keychain-deferred` rules
    // must match daemon `collectAgentUsage.ts` symmetrically across both merge orders:
    // - Account-switch discard evicts older Account A (different fingerprint) even though checkedAt === 0,
    //   while NEVER overwriting an already-published Account B (same fingerprint).
    // - Background `keychain-deferred` placeholder NEVER overwrites verified OAuth live windows or active 429 hold.
    if (a.provider === 'claude' && b.provider === 'claude') {
        const isAccountSwitchDiscard = (snap: AgentUsageProviderSnapshot): boolean => (
            snap.source === 'oauth'
            && snap.status === 'unavailable'
            && snap.errorCode === 'probe-failed'
            && snap.checkedAt === 0
        );
        if (isAccountSwitchDiscard(b)) {
            if (a.accountFingerprint != null && b.accountFingerprint === a.accountFingerprint) {
                return a;
            }
            if (a.errorCode === 'keychain-deferred') {
                return b;
            }
            return b.updatedAt >= a.updatedAt ? b : a;
        }
        if (isAccountSwitchDiscard(a)) {
            if (b.accountFingerprint != null && b.accountFingerprint === a.accountFingerprint) {
                return b;
            }
            // Background `keychain-deferred` placeholders must never overwrite an account-switch discard
            // tombstone, preventing cached Account A RPC snapshots from resurrecting after a switch.
            if (b.errorCode === 'keychain-deferred') {
                return a;
            }
            return a.updatedAt > b.updatedAt ? a : b;
        }
        const isAuthoritativeClaudeOAuth = (snap: AgentUsageProviderSnapshot, referenceNow: number): boolean => (
            snap.source === 'oauth'
            && (
                (snap.status === 'ok' && snap.windows.length > 0)
                || (snap.retryAt != null && referenceNow < snap.retryAt)
            )
        );
        if (isAuthoritativeClaudeOAuth(a, bOrder) && b.errorCode === 'keychain-deferred') {
            return a;
        }
        if (a.errorCode === 'keychain-deferred' && isAuthoritativeClaudeOAuth(b, aOrder)) {
            return b;
        }
    }

    if (isSameProviderIdentity(a, b)) {
        const aHasWindows = a.status === 'ok' && a.windows.length > 0;
        const bHasWindows = b.status === 'ok' && b.windows.length > 0;
        if (aHasWindows && bHasWindows && a.updatedAt !== b.updatedAt) {
            const fresher = a.updatedAt > b.updatedAt ? a : b;
            const older = fresher === a ? b : a;
            const olderOrder = older.checkedAt ?? older.updatedAt;
            const fresherOrder = fresher.checkedAt ?? fresher.updatedAt;
            // Never let a pushed stale 500 (`updatedAt` older, `checkedAt` newer) roll back
            // a fresher live reading (`updatedAt` newer), while keeping any active 429 hold
            // whenever `fresherOrder < older.retryAt` in all orderings.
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
        // Cold-start race: never drop valid live windows for a transient error/429,
        // and retain any active 429 cooldown whenever `withOrder < retryAt` in all orderings.
        if (aHasWindows !== bHasWindows) {
            const withWindows = aHasWindows ? a : b;
            const withoutWindows = aHasWindows ? b : a;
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
        // Keep active 429 cooldown against unrefreshed snapshots or transient 500s.
        const isTransientNonAuthError = (snap: AgentUsageProviderSnapshot): boolean => (
            snap.status === 'error' && snap.errorCode !== 'forbidden'
        );
        if (
            a.retryAt != null
            && bOrder < a.retryAt
            && (b.retryAt == null || b.retryAt < a.retryAt)
            && (b.updatedAt <= a.updatedAt || isTransientNonAuthError(b))
        ) {
            return a;
        }
        if (
            b.retryAt != null
            && aOrder < b.retryAt
            && (a.retryAt == null || a.retryAt < b.retryAt)
            && (a.updatedAt <= b.updatedAt || isTransientNonAuthError(a))
        ) {
            return b;
        }
    }

    // Prefer second on >= when it carries a fresher status/stale/error transition at the same updatedAt.
    if (bOrder > aOrder || (bOrder === aOrder && (b.stale !== a.stale || b.errorCode !== a.errorCode || b.status !== a.status))) {
        return b;
    }
    return a;
}

/**
 * Granularly merges daemon-pushed and RPC-returned usage snapshots per provider and per window
 * so a slightly older RPC response or stale error push can never roll back a newer live reading.
 */
export function mergeAgentUsageSnapshots(
    first: AgentUsageSnapshot | null | undefined,
    second: AgentUsageSnapshot | null | undefined,
): AgentUsageSnapshot | null {
    if (!first) return second ?? null;
    if (!second) return first;

    const providers: AgentUsageSnapshot['providers'] = { ...first.providers };
    for (const id of PROVIDER_ORDER) {
        const a = first.providers[id];
        const b = second.providers[id];
        if (!b) continue;
        providers[id] = a ? mergeProviderSnapshots(a, b) : b;
    }

    const allProfileIds = new Set([
        ...Object.keys(first.codexAccountWindows ?? {}),
        ...Object.keys(second.codexAccountWindows ?? {}),
    ]);
    const codexAccountWindows: Record<string, CodexAccountWindowSnapshot> = {};
    for (const profileId of allProfileIds) {
        const merged = mergeCodexWindowRecord(
            first.codexAccountWindows?.[profileId],
            second.codexAccountWindows?.[profileId],
        );
        if (merged) codexAccountWindows[profileId] = merged;
    }

    return {
        version: 1,
        scannedAt: Math.max(first.scannedAt, second.scannedAt),
        providers,
        ...(Object.keys(codexAccountWindows).length > 0 ? { codexAccountWindows } : {}),
    };
}

/**
 * Aggregates managed Codex account 5h/weekly observations across all machines so refreshing
 * an account bound to Machine B shows its 5h window even while viewing Machine A.
 */
export function collectAllCodexAccountWindows(
    machines: readonly Machine[],
    liveSnapshotsByMachine: Record<string, AgentUsageSnapshot> = {},
): Record<string, CodexAccountWindowSnapshot> {
    const merged: Record<string, CodexAccountWindowSnapshot> = {};
    for (const machine of machines) {
        const snap = mergeAgentUsageSnapshots(
            parseAgentUsageSnapshot(machine.daemonState),
            liveSnapshotsByMachine[machine.id],
        );
        if (!snap?.codexAccountWindows) continue;
        for (const [profileId, entry] of Object.entries(snap.codexAccountWindows)) {
            const withMachine: CodexAccountWindowSnapshot = {
                ...entry,
                sourceMachineId: entry.sourceMachineId ?? machine.id,
            };
            const next = mergeCodexWindowRecord(merged[profileId], withMachine);
            if (next) merged[profileId] = next;
        }
    }
    return merged;
}

export function isWindowExpired(window: AgentUsageWindow, now: number): boolean {
    return window.resetsAt !== null && window.resetsAt <= now;
}

export function getActiveWindows(windows: readonly AgentUsageWindow[], now: number): AgentUsageWindow[] {
    return windows.filter((window) => !isWindowExpired(window, now));
}

export function getTightestWindow(windows: readonly AgentUsageWindow[], now: number): AgentUsageWindow | null {
    const active = getActiveWindows(windows, now);
    if (active.length === 0) return null;
    return [...active].sort((a, b) => {
        if (b.usedPercent !== a.usedPercent) return b.usedPercent - a.usedPercent;
        const resetA = a.resetsAt ?? Number.POSITIVE_INFINITY;
        const resetB = b.resetsAt ?? Number.POSITIVE_INFINITY;
        return resetA - resetB;
    })[0];
}

export function getDisplayPercent(usedPercent: number, display: UsagePercentageDisplay): number {
    const clamped = clampPercent(usedPercent);
    return display === 'used' ? clamped : clampPercent(100 - clamped);
}

export function getHealthTone(usedPercent: number): UsageHealthTone {
    if (usedPercent >= 95) return 'critical';
    if (usedPercent >= 80) return 'warning';
    return 'healthy';
}

export function formatCountdownDuration(resetsAt: number | null, now: number): string | null {
    if (resetsAt === null || !Number.isFinite(resetsAt)) return null;
    const diffMs = resetsAt - now;
    if (diffMs <= 0) return null;
    const totalMinutes = Math.floor(diffMs / 60_000);
    if (totalMinutes < 1) return t('usage.durationSoon');
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) {
        return t('usage.durationDaysHours', { days, hours });
    }
    if (hours > 0) {
        return t('usage.durationHoursMinutes', { hours, minutes });
    }
    return t('usage.durationMinutes', { minutes });
}

export function formatRelativeUpdatedAt(updatedAt: number | null, now: number): string | null {
    if (updatedAt === null || !Number.isFinite(updatedAt)) return null;
    const diffMs = Math.max(0, now - updatedAt);
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return t('usage.updatedJustNow');
    if (minutes < 60) return t('usage.updatedMinutesAgo', { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('usage.updatedHoursAgo', { count: hours });
    const days = Math.floor(hours / 24);
    return t('usage.updatedDaysAgo', { count: days });
}

export function formatWindowPeriodLabel(window: AgentUsageWindow): string {
    if (window.windowMinutes === 10_080) return t('usage.windowWeekly');
    if (window.windowMinutes === 300) return t('usage.window5h');
    if (window.windowMinutes > 0 && window.windowMinutes % 1440 === 0) {
        return `${window.windowMinutes / 1440}d`;
    }
    if (window.windowMinutes > 0 && window.windowMinutes % 60 === 0) {
        return `${window.windowMinutes / 60}h`;
    }
    return window.id;
}

export function formatWindowDisplayTitle(window: AgentUsageWindow): string {
    const period = formatWindowPeriodLabel(window);
    const prefix = window.group || window.label;
    if (!prefix) return period;
    return `${prefix} · ${period}`;
}

export function formatProviderStatusLabel(provider: UnifiedProviderUsage): string {
    if (provider.awaitingInitialRead) return t('usage.waitingRefresh');
    switch (provider.errorCode) {
        case 'not-signed-in':
            return t('usage.notSignedIn');
        case 'not-installed':
            return t('usage.notInstalled');
        case 'api-key-mode':
            return t('usage.apiKeyMode');
        case 'rate-limited':
            return t('usage.rateLimited');
        case 'forbidden':
            return t('usage.forbidden');
        case 'keychain-locked':
            return t('usage.keychainLocked');
        case 'keychain-deferred':
            return t('usage.keychainDeferred');
        case 'proxy-error':
        case 'network':
            return t('usage.proxyError');
        case 'empty-quota':
            return t('usage.emptyQuota');
        case 'unsupported-version':
            return t('usage.unsupportedVersion');
        case 'timeout':
        case 'probe-failed':
            return t('usage.unavailable');
        default:
            return provider.status === 'unauthenticated'
                ? t('usage.notSignedIn')
                : t('usage.unavailable');
    }
}

export function buildCodexAccountEntries(params: {
    profiles: readonly CodexAccountProfile[];
    bindings: readonly CodexMachineBinding[];
    machines: readonly Machine[];
    codexAccountWindows?: Record<string, CodexAccountWindowSnapshot>;
    preferredMachineId?: string | null;
    now: number;
}): CodexAccountUsageEntry[] {
    const { profiles, bindings, machines, codexAccountWindows, preferredMachineId, now } = params;
    const machineMap = new Map(machines.map((machine) => [machine.id, machine]));

    return profiles.map((profile) => {
        const daemonEntry = codexAccountWindows?.[profile.id];
        const serverObservedAt = profile.quota.observedAt ? Date.parse(profile.quota.observedAt) : null;
        const serverResetsAt = profile.quota.weeklyResetsAt ? Date.parse(profile.quota.weeklyResetsAt) : null;
        const serverExpired = serverResetsAt !== null && Number.isFinite(serverResetsAt) && serverResetsAt <= now;
        const serverReset = profile.quota.state === 'reset' || serverExpired;
        const serverStale = profile.quota.state === 'stale'
            || (serverObservedAt !== null && Number.isFinite(serverObservedAt) && now - serverObservedAt > 86_400_000);

        const windows: AgentUsageWindow[] = [];
        // Keep active non-weekly (e.g. 5h) windows from daemon observations.
        const daemonActiveWindows = daemonEntry ? getActiveWindows(daemonEntry.windows, now) : [];
        let daemonWeekly: AgentUsageWindow | undefined;
        for (const win of daemonActiveWindows) {
            if (win.windowMinutes === 10_080 || win.id === 'weekly') {
                daemonWeekly = win;
            } else {
                windows.push(win);
            }
        }

        // Server weekly quota is strictly authoritative across devices so a rejected or stale
        // daemon reading can never roll back an accepted server weekly quota.
        const serverHasWeekly = !serverReset
            && typeof profile.quota.remainingPercent === 'number'
            && Number.isFinite(profile.quota.remainingPercent);
        if (serverHasWeekly) {
            const serverObs = serverObservedAt !== null && Number.isFinite(serverObservedAt) ? serverObservedAt : 0;
            windows.unshift({
                id: 'weekly',
                windowMinutes: 10_080,
                usedPercent: clampPercent(100 - profile.quota.remainingPercent!),
                resetsAt: serverResetsAt !== null && Number.isFinite(serverResetsAt) ? serverResetsAt : null,
                ...(serverObs > 0 ? { observedAt: serverObs } : {}),
            });
        } else if (daemonWeekly && !serverReset) {
            windows.unshift(daemonWeekly);
        }

        // Keep weekly before 5h for stable visual hierarchy.
        windows.sort((a, b) => b.windowMinutes - a.windowMinutes);

        const matchingBindings = bindings.filter((binding) => binding.profileId === profile.id);
        const boundMachineNames: string[] = [];
        let refreshableMachineId: string | null = null;
        for (const binding of matchingBindings) {
            const machine = machineMap.get(binding.machineId);
            const label = getMachineLabel(machine, binding.machineId) ?? binding.machineId;
            boundMachineNames.push(label);
            if (machine && machine.active !== false) {
                if (binding.machineId === preferredMachineId) {
                    refreshableMachineId = machine.id;
                } else if (!refreshableMachineId) {
                    refreshableMachineId = machine.id;
                }
            }
        }

        const sourceMachine = daemonEntry?.sourceMachineId
            ? machineMap.get(daemonEntry.sourceMachineId)
            : undefined;
        const sourceMachineName = getMachineLabel(sourceMachine, daemonEntry?.sourceMachineId);

        const updatedCandidates = [
            daemonEntry?.updatedAt ?? null,
            serverObservedAt !== null && Number.isFinite(serverObservedAt) ? serverObservedAt : null,
        ].filter((value): value is number => value !== null);
        const updatedAt = updatedCandidates.length > 0 ? Math.max(...updatedCandidates) : null;

        return {
            profile,
            planType: daemonEntry?.planType ?? null,
            windows,
            updatedAt,
            boundMachineNames,
            refreshableMachineId,
            sourceMachineName,
            quotaStale: serverStale && (!daemonEntry || now - daemonEntry.updatedAt > 86_400_000),
            quotaReset: serverReset && windows.length === 0,
        };
    });
}

export function buildUnifiedProviders(params: {
    machine?: Machine;
    machines: readonly Machine[];
    snapshot: AgentUsageSnapshot | null;
    allCodexAccountWindows?: Record<string, CodexAccountWindowSnapshot>;
    codexProfiles: readonly CodexAccountProfile[];
    codexBindings: readonly CodexMachineBinding[];
    codexAccountsLoading?: boolean;
    codexAccountsError?: boolean;
    activeCodexProfileId?: string | null;
    now: number;
}): UnifiedProviderUsage[] {
    const {
        machine,
        machines,
        snapshot,
        allCodexAccountWindows,
        codexProfiles,
        codexBindings,
        codexAccountsLoading = false,
        codexAccountsError = false,
        activeCodexProfileId,
        now,
    } = params;
    const cliAvailability = machine?.metadata?.cliAvailability;
    const machineLabel = getMachineLabel(machine, machine?.id);

    const codexEntries = buildCodexAccountEntries({
        profiles: codexProfiles,
        bindings: codexBindings,
        machines,
        codexAccountWindows: allCodexAccountWindows ?? snapshot?.codexAccountWindows,
        preferredMachineId: machine?.id ?? null,
        now,
    });

    const rows: UnifiedProviderUsage[] = [];

    // 1. Codex provider row — strictly bind displayed account and refresh target.
    // Only trust local machine snapshots explicitly stamped `source: 'local'` (invalidates legacy mixed snapshots).
    const localCodex = snapshot?.providers.codex?.source === 'local' ? snapshot.providers.codex : null;
    const selectedMachineBoundProfileId = machine
        ? (codexBindings.find((binding) => binding.machineId === machine.id)?.profileId ?? null)
        : null;
    const bindingsUnknown = codexAccountsLoading
        || (codexAccountsError && codexBindings.length === 0);
    const isUnboundMachine = Boolean(machine && !selectedMachineBoundProfileId && !bindingsUnknown);
    const hasLocalCodexOption = Boolean(
        isUnboundMachine && (localCodex !== null || cliAvailability?.codex !== false),
    );
    const preferLocalView = !bindingsUnknown
        && !selectedMachineBoundProfileId
        && (
            activeCodexProfileId === LOCAL_CODEX_PROFILE_ID
            || (activeCodexProfileId === null && codexEntries.length === 0)
        );
    const activeCodexEntry = preferLocalView
        ? undefined
        : (codexEntries.find((entry) => entry.profile.id === activeCodexProfileId)
            ?? (selectedMachineBoundProfileId
                ? codexEntries.find((entry) => entry.profile.id === selectedMachineBoundProfileId)
                : undefined)
            ?? codexEntries[0]);

    if (activeCodexEntry) {
        const windows = activeCodexEntry.windows;
        const tightest = getTightestWindow(windows, now);
        const catalogFailed = codexAccountsError && !codexAccountsLoading;
        rows.push({
            provider: 'codex',
            displayName: PROVIDER_DISPLAY_NAMES.codex,
            status: windows.length > 0
                ? 'ok'
                : catalogFailed
                    ? 'error'
                    : activeCodexEntry.profile.status !== 'available'
                        ? 'unauthenticated'
                        : 'unavailable',
            planType: activeCodexEntry.planType,
            accountLabel: activeCodexEntry.profile.displayName,
            sourceMachineName: activeCodexEntry.sourceMachineName,
            updatedAt: activeCodexEntry.updatedAt,
            windows,
            tightestWindow: tightest,
            errorCode: catalogFailed
                ? 'network'
                : windows.length > 0
                    ? null
                    : activeCodexEntry.profile.status !== 'available'
                        ? 'not-signed-in'
                        : null,
            stale: activeCodexEntry.quotaStale || (catalogFailed && windows.length > 0),
            retryAt: null,
            awaitingInitialRead: !catalogFailed && windows.length === 0 && activeCodexEntry.profile.status === 'available',
            refreshTarget: {
                kind: 'managed-codex',
                profileId: activeCodexEntry.profile.id,
                // Never trust stale bindings while the catalog is reloading or errored with unknown bindings.
                machineId: bindingsUnknown ? null : activeCodexEntry.refreshableMachineId,
            },
            codexAccounts: codexEntries,
            hasLocalCodexOption,
        });
    } else if (bindingsUnknown) {
        // Do not fall back to local machine Codex while managed bindings are loading or unknown after a failed read.
        rows.push({
            provider: 'codex',
            displayName: PROVIDER_DISPLAY_NAMES.codex,
            status: codexAccountsError && !codexAccountsLoading ? 'error' : 'unavailable',
            planType: null,
            accountLabel: null,
            sourceMachineName: machineLabel,
            updatedAt: null,
            windows: [],
            tightestWindow: null,
            errorCode: codexAccountsError && !codexAccountsLoading ? 'network' : null,
            stale: false,
            retryAt: null,
            awaitingInitialRead: codexAccountsLoading,
            refreshTarget: { kind: 'machine-provider', provider: 'codex', machineId: null },
            codexAccounts: [],
            hasLocalCodexOption: false,
        });
    } else if (localCodex) {
        const activeWindows = getActiveWindows(localCodex.windows, now);
        rows.push({
            provider: 'codex',
            displayName: PROVIDER_DISPLAY_NAMES.codex,
            status: localCodex.status === 'ok' && activeWindows.length === 0 ? 'unavailable' : localCodex.status,
            planType: localCodex.planType ?? null,
            accountLabel: localCodex.accountLabel ?? (codexEntries.length > 0 ? t('usage.localAccount') : null),
            sourceMachineName: machineLabel,
            updatedAt: localCodex.updatedAt,
            windows: activeWindows,
            tightestWindow: getTightestWindow(activeWindows, now),
            errorCode: localCodex.errorCode ?? null,
            stale: localCodex.stale === true,
            retryAt: localCodex.retryAt ?? null,
            awaitingInitialRead: localCodex.status === 'unavailable' && localCodex.errorCode === null,
            refreshTarget: { kind: 'machine-provider', provider: 'codex', machineId: machine?.id ?? null },
            codexAccounts: codexEntries,
            hasLocalCodexOption,
        });
    } else {
        const installed = cliAvailability?.codex !== false;
        rows.push({
            provider: 'codex',
            displayName: PROVIDER_DISPLAY_NAMES.codex,
            status: 'unavailable',
            planType: null,
            accountLabel: codexEntries.length > 0 ? t('usage.localAccount') : null,
            sourceMachineName: machineLabel,
            updatedAt: null,
            windows: [],
            tightestWindow: null,
            errorCode: installed ? null : 'not-installed',
            stale: false,
            retryAt: null,
            awaitingInitialRead: installed && Boolean(machine),
            refreshTarget: { kind: 'machine-provider', provider: 'codex', machineId: machine?.id ?? null },
            codexAccounts: codexEntries,
            hasLocalCodexOption,
        });
    }

    // 2. Antigravity & 3. Claude provider rows (strictly scoped to selectedMachine).
    for (const providerId of ['antigravity', 'claude'] as const) {
        const providerSnap = snapshot?.providers[providerId];
        const installedFlag = providerId === 'antigravity'
            ? cliAvailability?.antigravity
            : cliAvailability?.claude;

        if (providerSnap) {
            const activeWindows = getActiveWindows(providerSnap.windows, now);
            rows.push({
                provider: providerId,
                displayName: PROVIDER_DISPLAY_NAMES[providerId],
                status: providerSnap.status === 'ok' && activeWindows.length === 0 ? 'unavailable' : providerSnap.status,
                planType: providerSnap.planType ?? null,
                accountLabel: providerSnap.accountLabel ?? null,
                sourceMachineName: machineLabel,
                updatedAt: providerSnap.updatedAt,
                windows: activeWindows,
                tightestWindow: getTightestWindow(activeWindows, now),
                errorCode: providerSnap.errorCode ?? null,
                stale: providerSnap.stale === true,
                retryAt: providerSnap.retryAt ?? null,
                awaitingInitialRead: false,
                refreshTarget: { kind: 'machine-provider', provider: providerId, machineId: machine?.id ?? null },
            });
        } else if (installedFlag !== false) {
            rows.push({
                provider: providerId,
                displayName: PROVIDER_DISPLAY_NAMES[providerId],
                status: 'unavailable',
                planType: null,
                accountLabel: null,
                sourceMachineName: machineLabel,
                updatedAt: null,
                windows: [],
                tightestWindow: null,
                errorCode: null,
                stale: false,
                retryAt: null,
                awaitingInitialRead: Boolean(machine),
                refreshTarget: { kind: 'machine-provider', provider: providerId, machineId: machine?.id ?? null },
            });
        } else {
            rows.push({
                provider: providerId,
                displayName: PROVIDER_DISPLAY_NAMES[providerId],
                status: 'unavailable',
                planType: null,
                accountLabel: null,
                sourceMachineName: machineLabel,
                updatedAt: null,
                windows: [],
                tightestWindow: null,
                errorCode: 'not-installed',
                stale: false,
                retryAt: null,
                awaitingInitialRead: false,
                refreshTarget: { kind: 'machine-provider', provider: providerId, machineId: machine?.id ?? null },
            });
        }
    }

    // Sort like Orca: live providers first by tightest usedPercent desc, then non-live providers in stable order.
    return rows.sort((a, b) => {
        const aHas = a.tightestWindow !== null;
        const bHas = b.tightestWindow !== null;
        if (aHas !== bHas) return aHas ? -1 : 1;
        if (aHas && bHas) {
            const diff = b.tightestWindow!.usedPercent - a.tightestWindow!.usedPercent;
            if (diff !== 0) return diff;
        }
        return PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider);
    });
}
