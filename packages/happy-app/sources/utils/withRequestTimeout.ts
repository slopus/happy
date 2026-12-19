/**
 * Keep body reads inside the deadline and commits outside it. Some transports
 * stop forwarding aborts after the headers arrive, so also bound the wait.
 */
export async function withRequestTimeout<T>(
    request: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    timeoutError = () => new Error('Request timed out'),
): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(timeoutError());
            controller.abort();
        }, timeoutMs);
    });
    try {
        return await Promise.race([request(controller.signal), timeout]);
    } finally {
        clearTimeout(timer!);
    }
}
