import { SessionAutoResumeStatusSchema, type SessionAutoResumeStatus } from '@slopus/happy-wire';
import type { Machine } from './storageTypes';

export interface AutoResumeFailedTurnLike {
    status?: string;
    turnId?: string;
    updatedAt?: number;
}

/**
 * Safely parse and match a daemon-published auto-resume status entry for the
 * current failed turn. Tolerates missing/legacy daemonState shapes so older
 * daemons and clients stay 100% compatible.
 */
export function readSessionAutoResumeStatus(
    machine: { daemonState?: unknown } | null | undefined,
    sessionId: string,
    failedTurn?: AutoResumeFailedTurnLike | null,
): SessionAutoResumeStatus | null {
    if (!machine?.daemonState || typeof machine.daemonState !== 'object') return null;
    const rawMap = (machine.daemonState as { sessionAutoResume?: unknown }).sessionAutoResume;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return null;
    const rawEntry = (rawMap as Record<string, unknown>)[sessionId];
    if (!rawEntry) return null;

    const parsed = SessionAutoResumeStatusSchema.safeParse(rawEntry);
    if (!parsed.success) return null;
    const status = parsed.data;

    if (!failedTurn || failedTurn.status !== 'failed') {
        return null;
    }

    const expectedKey = `${failedTurn.turnId ?? ''}:${failedTurn.updatedAt ?? 0}`;
    if (status.turnKey === expectedKey) {
        return status;
    }
    if (failedTurn.turnId && status.turnKey.startsWith(`${failedTurn.turnId}:`)) {
        return status;
    }
    if (typeof failedTurn.updatedAt === 'number' && status.turnKey.endsWith(`:${failedTurn.updatedAt}`)) {
        return status;
    }
    return null;
}

export function formatAutoResumeWaitSeconds(nextAttemptAt: number | undefined, nowMs = Date.now()): number {
    if (typeof nextAttemptAt !== 'number' || !Number.isFinite(nextAttemptAt)) return 15;
    return Math.max(1, Math.ceil((nextAttemptAt - nowMs) / 1000));
}

export function selectAutoResumeMachine(machines: readonly Machine[]): Machine | null {
    const supportedOnline = machines
        .filter(machine => machine.active && machine.metadata?.sessionAutoResume === 1)
        .sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0));
    return supportedOnline[0] ?? null;
}
