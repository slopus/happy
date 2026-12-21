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

export function isPrWatchEligibleSession(session: Session | null | undefined): boolean {
    const meta = session?.metadata;
    if (!meta) return false;
    if (meta.delegatedTask || meta.linkedChildSession) return false;
    if (meta.stewardBot) return false;
    if (meta.application || meta.sandbox?.enabled) return false;
    if (meta.lifecycleState === 'archived' || meta.lifecycleState === 'archiveRequested') return false;
    if (meta.conversationSwitch || meta.conversationDeletePlan) return false;
    if (meta.conversationActiveSessionId && meta.conversationActiveSessionId !== session.id) return false;
    return true;
}

/**
 * Header pill is shown ONLY when the watched PR is in an actionable/attention state.
 */
export function isPrWatchAttentionState(snapshot: PrWatchSnapshot | null | undefined): boolean {
    if (!snapshot) return false;
    return snapshot.state === 'ready_to_merge'
        || snapshot.state === 'fixing'
        || snapshot.state === 'conflict'
        || snapshot.state === 'exhausted';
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
