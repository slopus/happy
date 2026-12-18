import {afterEach,expect,it,vi} from 'vitest';
import {createWorkerWake} from './workerWake';
afterEach(()=>vi.useRealTimers());
it('wakes immediately, coalesces bursts and retains hints racing with a claim',async()=>{
 vi.useFakeTimers();const control=new AbortController(),wake=createWorkerWake(control.signal);
 let finished=false;const idle=wake.wait().then(()=>{finished=true;});
 await vi.advanceTimersByTimeAsync(0);expect(finished).toBe(false);
 wake.notify();await idle;expect(finished).toBe(true);expect(vi.getTimerCount()).toBe(0);
 wake.notify();wake.notify();await wake.wait();
 finished=false;const fallback=wake.wait().then(()=>{finished=true;});
 await vi.advanceTimersByTimeAsync(9999);expect(finished).toBe(false);
 await vi.advanceTimersByTimeAsync(1);await fallback;expect(finished).toBe(true);
});
it('drains queued work immediately, then bounds empty and failed claims to six per idle minute', async () => {
 vi.useFakeTimers();
 const controller = new AbortController(), wake = createWorkerWake(controller.signal);
 let attempts = 0, errors = 0;
 const running = wake.run(async () => {
  attempts++;
  if (attempts === 4) throw new Error('temporary failure');
  return attempts <= 2;
 }, () => errors++);
 await vi.advanceTimersByTimeAsync(0);
 expect(attempts).toBe(3);
 await vi.advanceTimersByTimeAsync(60_000);
 expect(attempts).toBe(9);
 expect(errors).toBe(1);
 wake.notify();
 wake.notify();
 wake.notify();
 await vi.advanceTimersByTimeAsync(0);
 expect(attempts).toBe(10);
 controller.abort();
 await running;
 expect(vi.getTimerCount()).toBe(0);
});
it('does not overlap history claims or lose a hint while a turn is running', async () => {
 vi.useFakeTimers();
 const controller = new AbortController();
 const turns = createWorkerWake(controller.signal), history = createWorkerWake(controller.signal);
 let finishTurn!: () => void, finishHistory!: () => void;
 let turnCalls = 0, historyCalls = 0;
 const running = Promise.all([
  turns.run(async () => {
   if (++turnCalls === 1) await new Promise<void>(resolve => { finishTurn = resolve; });
   return false;
  }),
  history.run(async () => {
   if (++historyCalls === 1) await new Promise<void>(resolve => { finishHistory = resolve; });
   return false;
  }),
 ]);
 turns.notify();
 history.notify();
 history.notify();
 await vi.advanceTimersByTimeAsync(11_000);
 expect([turnCalls, historyCalls]).toEqual([1, 1]);
 finishHistory();
 await vi.advanceTimersByTimeAsync(0);
 expect([turnCalls, historyCalls]).toEqual([1, 2]);
 finishTurn();
 await vi.advanceTimersByTimeAsync(0);
 expect([turnCalls, historyCalls]).toEqual([2, 2]);
 controller.abort();
 await running;
 expect(vi.getTimerCount()).toBe(0);
});
it('shutdown clears idle timer and abort listener',async()=>{
 vi.useFakeTimers();const control=new AbortController(),wake=createWorkerWake(control.signal);
 const idle=wake.wait();control.abort();await idle;expect(vi.getTimerCount()).toBe(0);await wake.wait();
});
