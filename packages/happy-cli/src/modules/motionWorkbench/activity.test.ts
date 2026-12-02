import { expect, it, vi } from 'vitest';
import { createMotionActivityReporter, motionActivityIsBusy } from './activity';
it('orders busy and completion events, suppresses duplicate status and never polls', async () => {
 let release!: () => void;
 const first = new Promise<void>(done => { release = done; });
 const events: boolean[] = []; let began!: () => void; const started = new Promise<void>(done => { began = done; });
 const send = vi.fn(async (active: boolean) => { events.push(active); began(); if (events.length === 1) await first; });
 const reporter = createMotionActivityReporter(send);
 reporter.report(true); reporter.report(true); reporter.report(false);
 await started; expect(events).toEqual([true]);
 release(); await reporter.settled(); expect(events).toEqual([true, false]);
 expect(send).toHaveBeenCalledTimes(2);
});
it('lets a later completion event release work after a failed start notification without retry loops', async () => {
 const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
 const reporter = createMotionActivityReporter(send); reporter.report(true); reporter.report(false);
 await reporter.settled(); expect(send.mock.calls).toEqual([[true], [false]]);
});

it('protects already accepted queued work between turns and releases only after its count is cleared', () => {
 expect(motionActivityIsBusy({ queuedMessages: 1, turnStatus: { status: 'completed' } })).toBe(true);
 expect(motionActivityIsBusy({ queuedMessages: 0, turnStatus: { status: 'completed' } })).toBe(false);
 expect(motionActivityIsBusy({ requests: { approval: {} } })).toBe(true);
});
