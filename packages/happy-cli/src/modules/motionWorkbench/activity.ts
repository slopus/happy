/** A queued accepted request continues to use the project between root turns. */
export function motionActivityIsBusy(state: { turnStatus?: { status?: string }; requests?: Record<string, unknown>; queuedMessages?: number } | null | undefined) {
    return state?.turnStatus?.status === 'running' || Object.keys(state?.requests ?? {}).length > 0 || (state?.queuedMessages ?? 0) > 0;
}

/** Ordered lifecycle edges only; no status refresh timer or retry loop. */
export function createMotionActivityReporter(send: (active: boolean) => Promise<void>) {
    let last: boolean | undefined;
    let pending: Promise<void> = Promise.resolve();
    return {
        report(active: boolean) {
            if (last === active) return;
            last = active;
            pending = pending.catch(() => {}).then(() => send(active));
            void pending.catch(() => {});
        },
        settled: () => pending.catch(() => {}),
    };
}
