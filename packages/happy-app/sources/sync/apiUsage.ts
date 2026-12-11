import { AuthCredentials } from '@/auth/tokenStorage';
import { HappyError } from '@/utils/errors';
import { getServerUrl } from './serverConfig';
import { getHappyClientId } from './apiSocket';
import type { UsageDataPoint } from './usageAggregation';

export {
    calculateTotals,
    extractModelBreakdown,
    getUsageBucketTotal,
    type UsageDataPoint,
} from './usageAggregation';

export interface UsageQueryParams {
    sessionId?: string;
    startTime?: number; // Unix timestamp in seconds
    endTime?: number;   // Unix timestamp in seconds
    groupBy?: 'hour' | 'day';
}

export interface UsageQueryOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
}

export interface UsageResponse {
    usage: UsageDataPoint[];
}

const DEFAULT_USAGE_QUERY_TIMEOUT_MS = 15_000;

async function readJsonWithSignal<T>(response: Response, signal?: AbortSignal): Promise<T> {
    if (!signal) {
        return await response.json() as T;
    }
    const makeAbortError = () => {
        const err = new Error('Usage query aborted');
        err.name = 'AbortError';
        return err;
    };
    if (signal.aborted) {
        void response.body?.cancel?.().catch(() => {});
        throw makeAbortError();
    }

    // Read directly via ReadableStream reader when available so we own the stream lock and
    // `reader.cancel()` genuinely terminates underlying body streaming on timeout/abort
    // (calling `response.json()` locks `response.body` and rejects `response.body.cancel()`).
    if (response.body && typeof response.body.getReader === 'function' && typeof TextDecoder !== 'undefined') {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let onAbort: (() => void) | null = null;
        const abortPromise = new Promise<never>((_resolve, reject) => {
            onAbort = () => {
                void reader.cancel().catch(() => {});
                reject(makeAbortError());
            };
            signal.addEventListener('abort', onAbort, { once: true });
        });
        const readAll = async (): Promise<T> => {
            let text = '';
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                    text += decoder.decode(value, { stream: true });
                }
            }
            text += decoder.decode();
            return JSON.parse(text) as T;
        };
        try {
            return await Promise.race([readAll(), abortPromise]);
        } finally {
            if (onAbort) {
                signal.removeEventListener('abort', onAbort);
            }
            try {
                reader.releaseLock();
            } catch {
                // Already released or canceled.
            }
        }
    }

    let onAbort: (() => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
        onAbort = () => {
            void response.body?.cancel?.().catch(() => {});
            reject(makeAbortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
        return await Promise.race([
            response.json() as Promise<T>,
            abortPromise,
        ]);
    } finally {
        if (onAbort) {
            signal.removeEventListener('abort', onAbort);
        }
    }
}

/**
 * Query usage data from the server with a bounded timeout and cancellation support.
 * Fails cleanly on HTTP/network errors so the caller's retry UI is always reachable
 * instead of retrying indefinitely in the background.
 */
export async function queryUsage(
    credentials: AuthCredentials,
    params: UsageQueryParams = {},
    options: UsageQueryOptions = {},
): Promise<UsageResponse> {
    const API_ENDPOINT = getServerUrl();
    const timeoutMs = options.timeoutMs ?? DEFAULT_USAGE_QUERY_TIMEOUT_MS;
    const callerSignal = options.signal;

    if (callerSignal?.aborted) {
        const abortError = new Error('Usage query aborted');
        abortError.name = 'AbortError';
        throw abortError;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const onCallerAbort = () => {
        controller?.abort();
    };
    callerSignal?.addEventListener?.('abort', onCallerAbort, { once: true });

    const timer = controller && timeoutMs > 0 && Number.isFinite(timeoutMs)
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs)
        : null;

    try {
        const response = await fetch(`${API_ENDPOINT}/v1/usage/query`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${credentials.token}`,
                'Content-Type': 'application/json',
                'X-Happy-Client': getHappyClientId(),
            },
            body: JSON.stringify(params),
            ...(controller ? { signal: controller.signal } : {}),
        });

        if (!response.ok) {
            if (response.status === 404 && params.sessionId) {
                throw new HappyError('Session not found', false);
            }
            const retryable = response.status >= 500 || response.status === 429;
            throw new HappyError(`Failed to query usage: ${response.status}`, retryable);
        }

        const data = await readJsonWithSignal<UsageResponse>(response, controller?.signal);
        return data;
    } catch (error) {
        if (callerSignal?.aborted) {
            const abortError = new Error('Usage query aborted');
            abortError.name = 'AbortError';
            throw abortError;
        }
        if (timedOut) {
            throw new HappyError('Usage query timed out', true);
        }
        if (error instanceof HappyError) {
            throw error;
        }
        throw new HappyError(
            error instanceof Error && error.message ? error.message : 'Failed to query usage',
            true,
        );
    } finally {
        if (timer !== null) {
            clearTimeout(timer);
        }
        callerSignal?.removeEventListener?.('abort', onCallerAbort);
    }
}

/**
 * Helper function to get usage for a specific time period
 */
export async function getUsageForPeriod(
    credentials: AuthCredentials,
    period: 'today' | '7days' | '30days',
    sessionId?: string,
    options?: UsageQueryOptions,
): Promise<UsageResponse> {
    const now = Math.floor(Date.now() / 1000);
    const oneDaySeconds = 24 * 60 * 60;

    let startTime: number;
    let groupBy: 'hour' | 'day';

    switch (period) {
        case 'today': {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            startTime = Math.floor(today.getTime() / 1000);
            groupBy = 'hour';
            break;
        }
        case '7days':
            startTime = now - (7 * oneDaySeconds);
            groupBy = 'day';
            break;
        case '30days':
            startTime = now - (30 * oneDaySeconds);
            groupBy = 'day';
            break;
    }

    return queryUsage(
        credentials,
        {
            sessionId,
            startTime,
            endTime: now,
            groupBy,
        },
        options,
    );
}
