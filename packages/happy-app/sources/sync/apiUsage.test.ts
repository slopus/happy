import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateTotals, extractModelBreakdown, getUsageBucketTotal, type UsageDataPoint } from './usageAggregation';

vi.mock('./serverConfig', () => ({
    getServerUrl: () => 'https://api.example.test',
}));

vi.mock('./apiSocket', () => ({
    getHappyClientId: () => 'paws-test-client',
}));

import { getUsageForPeriod, queryUsage } from './apiUsage';
import { HappyError } from '@/utils/errors';

describe('apiUsage normalization', () => {
    it('does not double-count real CLI usage-report buckets containing total + breakdowns', () => {
        const usage: UsageDataPoint[] = [
            {
                timestamp: 1796601600,
                tokens: { total: 100, input: 60, output: 20, cache_creation: 10, cache_read: 10 },
                cost: { total: 0.05, input: 0.03, output: 0.02 },
                reportCount: 1,
            },
            {
                timestamp: 1796688000,
                tokens: { total: 50, input: 40, output: 10, cache_creation: 0, cache_read: 0 },
                cost: { total: 0.025, input: 0.02, output: 0.005 },
                reportCount: 1,
            },
        ];

        expect(getUsageBucketTotal(usage[0].tokens)).toBe(100);
        expect(getUsageBucketTotal(usage[0].cost)).toBe(0.05);

        const totals = calculateTotals(usage);
        expect(totals.totalTokens).toBe(150);
        expect(totals.totalCost).toBeCloseTo(0.075, 6);
        // Breakdown field names must never be shown as model names.
        expect(totals.tokensByModel).toEqual({});
        expect(totals.costByModel).toEqual({});
    });

    it('sums component or per-model fields when total is omitted and preserves real model keys', () => {
        const usage: UsageDataPoint[] = [
            {
                timestamp: 1796601600,
                tokens: { 'claude-sonnet-4': 1200, 'gpt-5': 800 },
                cost: { 'claude-sonnet-4': 0.12, 'gpt-5': 0.08 },
                reportCount: 2,
            },
        ];
        expect(extractModelBreakdown(usage[0].tokens)).toEqual({ 'claude-sonnet-4': 1200, 'gpt-5': 800 });
        const totals = calculateTotals(usage);
        expect(totals.totalTokens).toBe(2000);
        expect(totals.totalCost).toBeCloseTo(0.20, 6);
        expect(totals.tokensByModel).toEqual({ 'claude-sonnet-4': 1200, 'gpt-5': 800 });
    });
});

describe('queryUsage / getUsageForPeriod', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    it('fails immediately without infinite retries on HTTP 404 and HTTP 500 so retry UI is reachable', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({ ok: false, status: 404 })
            .mockResolvedValueOnce({ ok: false, status: 500 });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const err404 = await queryUsage(
            { token: 'tok', secret: 'sec' },
            { sessionId: 'sess-missing' },
        ).catch((error) => error);
        expect(err404).toBeInstanceOf(HappyError);
        expect(err404).toMatchObject({
            message: 'Session not found',
            canTryAgain: false,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const err500 = await getUsageForPeriod(
            { token: 'tok', secret: 'sec' },
            '7days',
        ).catch((error) => error);
        expect(err500).toBeInstanceOf(HappyError);
        expect(err500).toMatchObject({
            message: 'Failed to query usage: 500',
            canTryAgain: true,
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('aborts in-flight fetch immediately when caller AbortSignal fires and does not retry', async () => {
        const controller = new AbortController();
        const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                reject(err);
            }, { once: true });
        }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const promise = getUsageForPeriod({ token: 'tok', secret: 'sec' }, '7days', undefined, {
            signal: controller.signal,
        });
        controller.abort();

        await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('times out and aborts stalled response.json() even when outer fetch detaches abort after headers', async () => {
        const cancelTimeoutBody = vi.fn().mockResolvedValue(undefined);
        const cancelAbortBody = vi.fn().mockResolvedValue(undefined);
        // Simulate accountNetwork.ts resolving headers immediately and removing signal forwarding before body completes.
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                body: { cancel: cancelTimeoutBody },
                json: () => new Promise(() => {}),
            })
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                body: { cancel: cancelAbortBody },
                json: () => new Promise(() => {}),
            });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const timeoutErr = await queryUsage(
            { token: 'tok', secret: 'sec' },
            {},
            { timeoutMs: 25 },
        ).catch((err) => err);
        expect(timeoutErr).toBeInstanceOf(HappyError);
        expect(timeoutErr).toMatchObject({ message: 'Usage query timed out', canTryAgain: true });
        expect(cancelTimeoutBody).toHaveBeenCalledTimes(1);

        const callerController = new AbortController();
        const abortedPromise = queryUsage(
            { token: 'tok', secret: 'sec' },
            {},
            { signal: callerController.signal, timeoutMs: 5_000 },
        );
        await Promise.resolve();
        callerController.abort();
        await expect(abortedPromise).rejects.toMatchObject({ name: 'AbortError' });
        expect(cancelAbortBody).toHaveBeenCalledTimes(1);
    });

    it('cancels a real Web ReadableStream Response body on timeout and caller abort instead of failing on a locked stream', async () => {
        let timeoutStreamCanceled = false;
        let abortStreamCanceled = false;
        const makeStalledResponse = (onCancel: () => void) => new Response(
            new ReadableStream<Uint8Array>({
                start() {
                    // Never enqueue or close — simulates stalled HTTP response body after headers arrive.
                },
                cancel() {
                    onCancel();
                },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

        const fetchMock = vi.fn()
            .mockResolvedValueOnce(makeStalledResponse(() => { timeoutStreamCanceled = true; }))
            .mockResolvedValueOnce(makeStalledResponse(() => { abortStreamCanceled = true; }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const timeoutErr = await queryUsage(
            { token: 'tok', secret: 'sec' },
            {},
            { timeoutMs: 25 },
        ).catch((err) => err);
        expect(timeoutErr).toBeInstanceOf(HappyError);
        expect(timeoutErr).toMatchObject({ message: 'Usage query timed out', canTryAgain: true });
        await Promise.resolve();
        expect(timeoutStreamCanceled).toBe(true);

        const callerController = new AbortController();
        const abortedPromise = queryUsage(
            { token: 'tok', secret: 'sec' },
            {},
            { signal: callerController.signal, timeoutMs: 5_000 },
        );
        await new Promise((resolve) => setTimeout(resolve, 5));
        callerController.abort();
        await expect(abortedPromise).rejects.toMatchObject({ name: 'AbortError' });
        await Promise.resolve();
        expect(abortStreamCanceled).toBe(true);
    });
});
