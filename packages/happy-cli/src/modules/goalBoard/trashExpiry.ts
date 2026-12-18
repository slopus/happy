/**
 * Silent, event-driven 30-day trash expiry scheduler for the Paws daemon.
 *
 * - Runs one sweep on startup to clean any items that expired while the machine was offline.
 * - Schedules at most one single-shot timer for the earliest remaining `expiresAt`
 *   (clamped to Node's 32-bit signed timeout limit, ~24.8 days).
 * - Zero polling / zero setInterval; no timer is armed when `.trash/` is empty.
 */

const MAX_TIMEOUT_MS = 2_147_483_647;

export type TrashExpirySchedulerDependencies = {
    purgeExpired: () => Promise<{ purgedCount: number; nextExpiresAt: number | null }>;
    now?: () => number;
};

export function createGoalTrashExpiryScheduler(deps: TrashExpirySchedulerDependencies) {
    const now = deps.now ?? (() => Date.now());
    let disposed = false;
    let running = false;
    let rescheduleRequested = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    const armTimer = (nextExpiresAt: number | null) => {
        clearTimer();
        if (disposed || nextExpiresAt === null) return;
        const remaining = nextExpiresAt - now();
        const delay = Math.max(1, Math.min(remaining, MAX_TIMEOUT_MS));
        timer = setTimeout(() => {
            timer = null;
            if (!disposed) void sweepAndSchedule();
        }, delay);
        if (typeof (timer as { unref?: () => void }).unref === 'function') {
            (timer as { unref: () => void }).unref();
        }
    };

    const sweepAndSchedule = async (): Promise<{ purgedCount: number; nextExpiresAt: number | null }> => {
        if (disposed) return { purgedCount: 0, nextExpiresAt: null };
        if (running) {
            rescheduleRequested = true;
            return { purgedCount: 0, nextExpiresAt: null };
        }
        running = true;
        let lastResult: { purgedCount: number; nextExpiresAt: number | null } = { purgedCount: 0, nextExpiresAt: null };
        try {
            do {
                rescheduleRequested = false;
                if (disposed) break;
                try {
                    lastResult = await deps.purgeExpired();
                } catch {
                    // Never lose scheduling permanently on a transient failure; retry once if rescheduled.
                }
            } while (rescheduleRequested && !disposed);
            armTimer(lastResult.nextExpiresAt);
            return lastResult;
        } finally {
            running = false;
        }
    };

    return {
        sweepAndSchedule,
        reschedule() {
            if (!disposed) void sweepAndSchedule();
        },
        hasScheduledTimer() {
            return timer !== null;
        },
        dispose() {
            disposed = true;
            rescheduleRequested = false;
            clearTimer();
        },
    };
}
