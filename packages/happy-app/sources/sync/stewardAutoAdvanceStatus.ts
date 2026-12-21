import { StewardAutoAdvanceStatusSchema, type StewardAutoAdvanceStatus } from '@slopus/happy-wire';
import type { Session } from './storageTypes';

/**
 * Safely read and validate the daemon-published per-session Auto-Advance status.
 * Tolerates older daemons or unknown fields without crashing the UI.
 */
export function readSessionStewardAutoAdvance(
    machine: { daemonState?: unknown } | null | undefined,
    sessionId: string,
): StewardAutoAdvanceStatus | null {
    if (!sessionId || !machine?.daemonState || typeof machine.daemonState !== 'object') return null;
    const rawMap = (machine.daemonState as { stewardAutoAdvance?: unknown }).stewardAutoAdvance;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return null;
    if (!Object.prototype.hasOwnProperty.call(rawMap, sessionId)) return null;
    const rawEntry = (rawMap as Record<string, unknown>)[sessionId];
    if (!rawEntry) return null;
    const parsed = StewardAutoAdvanceStatusSchema.safeParse(rawEntry);
    return parsed.success ? parsed.data : null;
}

export function isStewardAutoAdvanceEligibleSession(
    session: Session | null | undefined,
    rootSession?: Session | null | undefined,
): boolean {
    const meta = session?.metadata;
    if (!meta) return false;
    if (meta.delegatedTask || meta.linkedChildSession || meta.delegatedReadOnly) return false;
    if (meta.stewardBot || meta.goalBoard?.stewardBot === true) return false;
    if (meta.application || meta.sandbox?.enabled) return false;
    if (meta.lifecycleState === 'archived' || meta.lifecycleState === 'archiveRequested') return false;
    if (meta.conversationSwitch || meta.conversationDeletePlan) return false;
    if (meta.conversationActiveSessionId && meta.conversationActiveSessionId !== session.id) return false;
    if (rootSession && rootSession.id !== session.id) {
        const rootMeta = rootSession.metadata;
        if (!rootMeta) return false;
        if (rootMeta.delegatedTask || rootMeta.linkedChildSession || rootMeta.delegatedReadOnly) return false;
        if (rootMeta.stewardBot || rootMeta.goalBoard?.stewardBot === true) return false;
        if (rootMeta.application || rootMeta.sandbox?.enabled) return false;
        if (rootMeta.lifecycleState === 'archived' || rootMeta.lifecycleState === 'archiveRequested') return false;
        if (rootMeta.conversationSwitch || rootMeta.conversationDeletePlan) return false;
        if (rootMeta.conversationActiveSessionId && rootMeta.conversationActiveSessionId !== session.id) return false;
    }
    return true;
}

export function isStewardAutoAdvanceActiveStatus(
    status: StewardAutoAdvanceStatus | null | undefined,
): boolean {
    if (!status) return false;
    return status.enabled;
}

export function isStewardAutoAdvanceAttentionStatus(
    status: StewardAutoAdvanceStatus | null | undefined,
): boolean {
    if (!status || status.enabled) return false;
    if (status.phase !== 'paused') return false;
    return status.stopReason === 'needs_human'
        || status.stopReason === 'safety_block'
        || status.stopReason === 'step_limit'
        || status.stopReason === 'error'
        || status.stopReason === 'session_offline';
}

export function isStewardAutoAdvanceHeaderVisible(
    status: StewardAutoAdvanceStatus | null | undefined,
): boolean {
    return isStewardAutoAdvanceActiveStatus(status) || isStewardAutoAdvanceAttentionStatus(status);
}
