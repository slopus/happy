/**
 * Per-key async mutex serializing annotation moves/drops, draft closure,
 * live-session annotation sends, and first-send materialization so concurrent
 * operations on the same draft or live session key cannot interleave or observe
 * partial transfers (R2-P1-2, V2R1-P1-3, V2R1-P1-5).
 */
const tails = new Map<string, Promise<unknown>>();
const activeLocks = new Set<string>();

/**
 * Acquires multiple keys in one synchronous FIFO reservation so any later
 * operation touching ANY participating key queues strictly behind this call,
 * eliminating both deadlocks and older-transfer-loses-to-later-Send races (V2R1-P1-5).
 */
export function runDraftsExclusive<T>(draftKeys: readonly string[], task: () => Promise<T>): Promise<T> {
    const uniqueSorted = [...new Set(draftKeys.filter(Boolean))].sort();
    if (uniqueSorted.length === 0) return task();

    const predecessors = uniqueSorted
        .map(key => tails.get(key))
        .filter((promise): promise is Promise<unknown> => Boolean(promise));
    let release!: () => void;
    const barrier = new Promise<void>(resolve => {
        release = resolve;
    });
    for (const key of uniqueSorted) {
        tails.set(key, barrier);
    }

    const execute = async (): Promise<T> => {
        if (predecessors.length > 0) {
            await Promise.all(predecessors);
        }
        for (const key of uniqueSorted) {
            activeLocks.add(key);
        }
        try {
            return await task();
        } finally {
            for (const key of uniqueSorted) {
                activeLocks.delete(key);
            }
            release();
            for (const key of uniqueSorted) {
                if (tails.get(key) === barrier) {
                    tails.delete(key);
                }
            }
        }
    };
    return execute();
}

export function runDraftExclusive<T>(draftKey: string, task: () => Promise<T>): Promise<T> {
    return runDraftsExclusive([draftKey], task);
}

export function isDraftOperationInFlight(draftKey: string): boolean {
    return activeLocks.has(draftKey) || tails.has(draftKey);
}

export function resetDraftLocksForTest(): void {
    tails.clear();
    activeLocks.clear();
}
