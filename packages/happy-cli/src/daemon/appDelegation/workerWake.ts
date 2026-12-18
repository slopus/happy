// Recover missed socket hints before the 20s history and 25s probe deadlines.
const IDLE_FALLBACK_MS = 10_000;

/** A hint only: claims still authenticate and lease work under the machine lock.
 * Coalesce bursts and retain a wake that races with the end of a claim. */
export function createWorkerWake(signal: AbortSignal) {
    let pending = false;
    let waiting: (() => void) | undefined;

    async function wait(ms = IDLE_FALLBACK_MS): Promise<void> {
        if (signal.aborted) return;
        if (pending) {
            pending = false;
            return;
        }
        await new Promise<void>(resolve => {
            const done = () => {
                clearTimeout(timer);
                signal.removeEventListener('abort', done);
                waiting = undefined;
                pending = false;
                resolve();
            };
            const timer = setTimeout(done, ms);
            waiting = done;
            signal.addEventListener('abort', done, { once: true });
        });
    }

    return {
        notify() { pending = true; waiting?.(); },
        wait,
        async run(claim: () => Promise<boolean>, onError?: (error: unknown) => void): Promise<void> {
            while (!signal.aborted) {
                pending = false; // This claim covers all hints received before it starts.
                try {
                    if (await claim()) continue; // Drain a burst even if its hints were coalesced.
                } catch (error) {
                    if (!signal.aborted) onError?.(error);
                }
                await wait();
            }
        },
    };
}
