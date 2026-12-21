import { PrWatchSnapshotSchema, type PrWatchSnapshot } from '@slopus/happy-wire';
import type { Machine, Session } from './storageTypes';

/**
 * Safely read and validate the daemon-published PR Watch snapshot for a session.
 * Tolerates older daemons or missing/unknown fields without crashing the UI.
 */
export function readSessionPrWatch(
    machine: { daemonState?: unknown } | null | undefined,
    sessionId: string,
): PrWatchSnapshot | null {
    if (!sessionId || !machine?.daemonState || typeof machine.daemonState !== 'object') return null;
    const rawMap = (machine.daemonState as { prWatches?: unknown }).prWatches;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return null;
    if (!Object.prototype.hasOwnProperty.call(rawMap, sessionId)) return null;
    const rawEntry = (rawMap as Record<string, unknown>)[sessionId];
    if (!rawEntry) return null;
    const parsed = PrWatchSnapshotSchema.safeParse(rawEntry);
    return parsed.success ? parsed.data : null;
}

export function isPrWatchSupportedMachine(machine: Machine | null | undefined): boolean {
    return Boolean(machine && machine.metadata?.prWatch === 1);
}

export function isPrWatchEligibleSession(
    session: Session | null | undefined,
    rootSession?: Session | null | undefined,
): boolean {
    const meta = session?.metadata;
    if (!meta) return false;
    if (meta.delegatedTask || meta.linkedChildSession) return false;
    if (meta.stewardBot) return false;
    if (meta.application || meta.sandbox?.enabled) return false;
    if (meta.lifecycleState === 'archived' || meta.lifecycleState === 'archiveRequested') return false;
    if (meta.conversationSwitch || meta.conversationDeletePlan) return false;
    if (meta.conversationActiveSessionId && meta.conversationActiveSessionId !== session.id) return false;
    if (rootSession && rootSession.id !== session.id) {
        const rootMeta = rootSession.metadata;
        if (!rootMeta) return false;
        if (rootMeta.delegatedTask || rootMeta.linkedChildSession) return false;
        if (rootMeta.stewardBot) return false;
        if (rootMeta.application || rootMeta.sandbox?.enabled) return false;
        if (rootMeta.lifecycleState === 'archived' || rootMeta.lifecycleState === 'archiveRequested') return false;
        if (rootMeta.conversationSwitch || rootMeta.conversationDeletePlan) return false;
        if (rootMeta.conversationActiveSessionId && rootMeta.conversationActiveSessionId !== session.id) return false;
    }
    return true;
}

/**
 * Actionable/attention PR states (require user decision or actively auto-fixing CI).
 */
export function isPrWatchAttentionState(snapshot: PrWatchSnapshot | null | undefined): boolean {
    if (!snapshot) return false;
    return snapshot.state === 'ready_to_merge'
        || snapshot.state === 'fixing'
        || snapshot.state === 'conflict'
        || snapshot.state === 'exhausted';
}

/**
 * Header pill is shown for any live watched PR (including watching / coalescing / manual refresh)
 * so users always have a 1-click anchor to PR & CI even in split view.
 */
export function isPrWatchHeaderVisibleState(snapshot: PrWatchSnapshot | null | undefined): boolean {
    if (!snapshot) return false;
    return snapshot.state !== 'merged' && snapshot.state !== 'closed';
}

export function buildDefaultSquashCommitPreview(snapshot: Pick<PrWatchSnapshot, 'prNumber' | 'title'>): {
    subject: string;
    body: string;
} {
    const cleanTitle = snapshot.title.trim();
    const suffix = `(#${snapshot.prNumber})`;
    if (!cleanTitle) {
        return { subject: `Merge PR #${snapshot.prNumber}`, body: '' };
    }
    const subject = cleanTitle.endsWith(suffix) ? cleanTitle : `${cleanTitle} ${suffix}`;
    return {
        subject: subject.slice(0, 240),
        body: '',
    };
}
