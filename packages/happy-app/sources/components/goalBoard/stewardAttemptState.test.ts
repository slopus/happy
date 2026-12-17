import { beforeEach, describe, expect, it } from 'vitest';
import {
    getOrCreateStewardAttempt,
    resetSharedStewardAttemptsForTest,
    settleStewardAttempt,
} from './stewardAttemptState';

describe('stewardAttemptState runtime idempotency store', () => {
    let seq = 0;
    const nextId = () => `req-${++seq}`;

    beforeEach(() => {
        seq = 0;
        resetSharedStewardAttemptsForTest();
    });

    it('preserves uncertain requestId across desktop/mobile remounts (1/1/1) and across A(uncertain)->B(notDispatched)->A(retry) (1/2/1)', () => {
        const keyA = JSON.stringify(['acc-1', 'm1', '/p1', 'multi-model-dev', 'codex', '']);
        const keyB = JSON.stringify(['acc-1', 'm1', '/p1', 'staged-creation', 'antigravity', '']);

        // Wide screen launches A -> uncertain
        const a1 = getOrCreateStewardAttempt(keyA, nextId);
        expect(a1.requestId).toBe('req-1');
        settleStewardAttempt(keyA, a1, 'uncertain');

        // Narrow screen (<1100px) tries B -> notDispatched
        const b1 = getOrCreateStewardAttempt(keyB, nextId);
        expect(b1.requestId).toBe('req-2');
        settleStewardAttempt(keyB, b1, 'notDispatched');

        // Narrow screen retries A -> notDispatched, MUST reuse req-1 and stay sticky
        const a2 = getOrCreateStewardAttempt(keyA, nextId);
        expect(a2.requestId).toBe('req-1');
        settleStewardAttempt(keyA, a2, 'notDispatched');

        // Wide screen (>=1100px) retries A -> MUST STILL reuse req-1 until success
        const a3 = getOrCreateStewardAttempt(keyA, nextId);
        expect(a3.requestId).toBe('req-1');
        settleStewardAttempt(keyA, a3, 'success');

        // Fresh launch after success gets a new requestId
        const a4 = getOrCreateStewardAttempt(keyA, nextId);
        expect(a4.requestId).toBe('req-3');
    });

    it('never evicts dispatched uncertain attempts even after more than 64 uncertain keys', () => {
        const firstKey = 'key-0';
        const first = getOrCreateStewardAttempt(firstKey, nextId);
        settleStewardAttempt(firstKey, first, 'uncertain');

        for (let i = 1; i <= 80; i++) {
            const key = `key-${i}`;
            const attempt = getOrCreateStewardAttempt(key, nextId);
            settleStewardAttempt(key, attempt, 'uncertain');
        }

        const retryFirst = getOrCreateStewardAttempt(firstKey, nextId);
        expect(retryFirst.requestId).toBe(first.requestId);
        expect(retryFirst.dispatched).toBe(true);
    });

    it('keeps the same requestId when concurrent same-key wide/narrow attempts settle notDispatched before uncertain (1/1/1)', () => {
        const keyA = JSON.stringify(['acc-1', 'm1', '/p1', 'multi-model-dev', 'codex', '']);

        // Wide starts A (inFlight = 1), narrow starts same A concurrently before wide finishes (inFlight = 2).
        const wideAttempt = getOrCreateStewardAttempt(keyA, nextId);
        const narrowAttempt = getOrCreateStewardAttempt(keyA, nextId);
        expect(wideAttempt).toBe(narrowAttempt);
        expect(wideAttempt.requestId).toBe('req-1');

        // Narrow fails first with notDispatched -> wide is still in flight, so entry MUST NOT be deleted.
        settleStewardAttempt(keyA, narrowAttempt, 'notDispatched');
        // Wide then finishes with uncertain -> marks entry dispatched in place.
        settleStewardAttempt(keyA, wideAttempt, 'uncertain');

        // Subsequent retry MUST reuse req-1 (1/1/1, never 1/1/2).
        const retry = getOrCreateStewardAttempt(keyA, nextId);
        expect(retry.requestId).toBe('req-1');
        expect(retry.dispatched).toBe(true);
    });
});
