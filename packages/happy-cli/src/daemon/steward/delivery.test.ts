import { afterEach, describe, expect, it, vi } from 'vitest';
import { StewardAdviseRequestSchema, type StewardRpcResponse } from '@slopus/happy-wire';
import { appendStewardTicket, deliverStewardReply, STEWARD_INLINE_MS } from './delivery';

const request = StewardAdviseRequestSchema.parse({
    action: 'advise', allowDeferred: true, sessionId: 's', turnId: 't', requestId: 'r',
    currentAgent: 'codex', turnCount: 2, lastAssistantChars: 200,
    recentMessages: [{ role: 'assistant', text: 'private text' }],
});

describe('steward delivery', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('answers before the relay timeout and notifies only once after the actual work completes', async () => {
        vi.useFakeTimers();
        const notify = vi.fn(async (_ticket: string) => {});
        const handle = vi.fn(() => new Promise<StewardRpcResponse>(resolve =>
            setTimeout(() => resolve({ success: true, revision: 9 }), 68_000)));
        const reply = deliverStewardReply(request, handle, notify);
        await vi.advanceTimersByTimeAsync(STEWARD_INLINE_MS);
        const result = await reply;
        if (!result.success || !result.deferredTicket) throw new Error('missing ticket');
        expect(result).toEqual({ success: true, deferredTicket: expect.any(String) });
        await vi.advanceTimersByTimeAsync(68_000 - STEWARD_INLINE_MS - 1);
        expect(notify).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(notify.mock.calls).toEqual([[result.deferredTicket]]);
        expect(handle).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves fast, non-advise and legacy calls inline', async () => {
        vi.useFakeTimers();
        const notify = vi.fn(async () => {});
        const complete = { success: true as const, cancelled: true };
        expect(await deliverStewardReply(request, async () => complete, notify)).toEqual(complete);
        const slow = () => new Promise<typeof complete>(resolve => setTimeout(() => resolve(complete), 38_000));
        const legacy = deliverStewardReply({ ...request, allowDeferred: undefined }, slow, notify);
        const other = deliverStewardReply({ action: 'get_state' }, slow, notify);
        await vi.advanceTimersByTimeAsync(38_000);
        expect(await legacy).toEqual(complete);
        expect(await other).toEqual(complete);
        expect(notify).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('retains distinct recently completed tickets across concurrent machine updates', () => {
        let values: string[] = [];
        for (let i = 0; i < 40; i++) values = appendStewardTicket(values, String(i));
        expect(appendStewardTicket(values, '39')).toEqual(values);
        expect(values).toHaveLength(32);
        expect(values.slice(-2)).toEqual(['38', '39']);
    });
});
