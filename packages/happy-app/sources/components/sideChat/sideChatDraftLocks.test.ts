import { beforeEach, describe, expect, it } from 'vitest';
import {
    isDraftOperationInFlight,
    resetDraftLocksForTest,
    runDraftExclusive,
    runDraftsExclusive,
} from './sideChatDraftLocks';

describe('sideChatDraftLocks', () => {
    beforeEach(() => {
        resetDraftLocksForTest();
    });

    it('synchronously reserves all participating keys so an older cross-draft move runs before a later Send on B (V2R1-P1-5)', async () => {
        const order: string[] = [];
        let releaseA!: () => void;
        const gateA = new Promise<void>(resolve => { releaseA = resolve; });

        // Hold lock on draft-a
        const holdA = runDraftExclusive('draft-a', async () => {
            order.push('hold-a:start');
            await gateA;
            order.push('hold-a:end');
        });

        // Enqueue cross-draft transfer A -> B, followed immediately by Send on B
        const moveAToB = runDraftsExclusive(['draft-a', 'draft-b'], async () => {
            order.push('move-a-to-b');
        });
        const sendB = runDraftExclusive('draft-b', async () => {
            order.push('send-b');
        });

        expect(isDraftOperationInFlight('draft-a')).toBe(true);
        expect(isDraftOperationInFlight('draft-b')).toBe(true);

        releaseA();
        await Promise.all([holdA, moveAToB, sendB]);

        expect(order).toEqual(['hold-a:start', 'hold-a:end', 'move-a-to-b', 'send-b']);
        expect(isDraftOperationInFlight('draft-a')).toBe(false);
        expect(isDraftOperationInFlight('draft-b')).toBe(false);
    });

    it('serializes opposite-order multi-key transfers without deadlocking', async () => {
        const order: string[] = [];
        let releaseFirst!: () => void;
        const gate = new Promise<void>(resolve => { releaseFirst = resolve; });

        const first = runDraftsExclusive(['live-1', 'draft-2'], async () => {
            order.push('first:start');
            await gate;
            order.push('first:end');
        });
        const second = runDraftsExclusive(['draft-2', 'live-1'], async () => {
            order.push('second');
        });

        releaseFirst();
        await Promise.all([first, second]);
        expect(order).toEqual(['first:start', 'first:end', 'second']);
    });
});
