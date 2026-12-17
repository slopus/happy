export interface StewardAttemptRecord {
    requestId: string;
    dispatched: boolean;
    inFlight: number;
}

/**
 * Runtime-shared idempotency map for Project Small Steward launch retries.
 * Keys already scope by account + machine + scopePath + template + agent + engineeringPath,
 * so sharing across desktop (ProjectTreeWorkspace) and mobile (ProjectGoalsWorkspace) preserves
 * uncertain requestIds across viewport resizes (1100px breakpoint remounts).
 *
 * Active (`inFlight > 0`) and dispatched (`dispatched === true`) entries are NEVER evicted or
 * cleared prematurely by a concurrent `notDispatched` response, preventing duplicate daemon spawns.
 */
const sharedStewardAttempts = new Map<string, StewardAttemptRecord>();

export function getOrCreateStewardAttempt(
    key: string,
    createRequestId: () => string,
    attempts: Map<string, StewardAttemptRecord> = sharedStewardAttempts,
    maxIdleUndispatchedEntries = 64,
): StewardAttemptRecord {
    const existing = attempts.get(key);
    if (existing) {
        existing.inFlight++;
        attempts.delete(key);
        attempts.set(key, existing);
        return existing;
    }
    const created: StewardAttemptRecord = { requestId: createRequestId(), dispatched: false, inFlight: 1 };
    let idleUndispatchedCount = 0;
    let oldestIdleUndispatchedKey: string | undefined;
    for (const [entryKey, value] of attempts.entries()) {
        if (!value.dispatched && value.inFlight === 0) {
            if (oldestIdleUndispatchedKey === undefined) oldestIdleUndispatchedKey = entryKey;
            idleUndispatchedCount++;
        }
    }
    if (idleUndispatchedCount >= maxIdleUndispatchedEntries && oldestIdleUndispatchedKey !== undefined) {
        attempts.delete(oldestIdleUndispatchedKey);
    }
    attempts.set(key, created);
    return created;
}

export function settleStewardAttempt(
    key: string,
    attempt: StewardAttemptRecord,
    outcome: 'success' | 'notDispatched' | 'uncertain',
    attempts: Map<string, StewardAttemptRecord> = sharedStewardAttempts,
): void {
    attempt.inFlight = Math.max(0, attempt.inFlight - 1);
    if (outcome === 'success') {
        if (attempts.get(key) === attempt) attempts.delete(key);
        return;
    }
    if (outcome === 'uncertain') {
        attempt.dispatched = true;
        return;
    }
    // Only clear an undispatched entry when zero concurrent attempts for the same key remain in flight.
    if (!attempt.dispatched && attempt.inFlight === 0 && attempts.get(key) === attempt) {
        attempts.delete(key);
    }
}

export function resetSharedStewardAttemptsForTest(): void {
    sharedStewardAttempts.clear();
}
