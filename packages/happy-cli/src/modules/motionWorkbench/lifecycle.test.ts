import { afterEach, expect, it, vi } from 'vitest';
import { createBindingDeadline, attachNativeStudioLease, assertNativeProjectStoppable } from './lifecycle';

afterEach(() => vi.useRealTimers());
it('expires an abandoned binding once and cancels an older deadline when retained', async () => {
 vi.useFakeTimers(); const expired = vi.fn(); const lease = createBindingDeadline(expired, 90000);
 await vi.advanceTimersByTimeAsync(60000); lease.retain();
 await vi.advanceTimersByTimeAsync(60000); expect(expired).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(30000); expect(expired).toHaveBeenCalledOnce();
 await vi.advanceTimersByTimeAsync(90000); expect(expired).toHaveBeenCalledOnce();
});
it('releases only its native viewer and uses keepalive writes without state queries', async () => {
 vi.useFakeTimers();
 const routes: string[] = [];
 const fetcher = vi.fn(async (url: string, options: RequestInit) => { routes.push(new URL(url).pathname.split('/').slice(-2).join('/')); expect(options.method).toBe('POST'); return new Response('{"command":null}', { status: 200 }); });
 const state = { buildId: 'build', generation: '1', document: { revision: 1 } };
 const lease = await attachNativeStudioLease({ origin: 'http://127.0.0.1:12345', api: '/owned/api', state }, { fetcher: fetcher as any });
 await vi.advanceTimersByTimeAsync(2500);
 expect(routes).toEqual(['studio/attach', 'studio/report', 'studio/report', 'studio/report']);
 await lease.release();
 const count = routes.length; await vi.advanceTimersByTimeAsync(5000);
 expect(routes.length).toBe(count); expect(routes.at(-1)).toBe('clients/release');
 expect(routes).not.toContain('api/state');
});
it('stops lease renewal after a lost native connection rather than retrying or querying status', async () => {
 vi.useFakeTimers(); const lost = vi.fn();
 let calls = 0;
 const fetcher = vi.fn(async () => new Response('{}', { status: ++calls > 2 ? 503 : 200 }));
 const lease = await attachNativeStudioLease({ origin: 'http://127.0.0.1:12345', api: '/owned/api', state: { buildId: 'build', generation: '1', document: { revision: 1 } } }, { fetcher: fetcher as any, onLost: lost });
 await vi.advanceTimersByTimeAsync(1000); expect(lost).toHaveBeenCalledOnce();
 await vi.advanceTimersByTimeAsync(5000); expect(fetcher).toHaveBeenCalledTimes(3);
 await expect(lease.release()).rejects.toThrow('unavailable');
});
it('refuses to stop another viewer, in-flight work or a project with a failed save', () => {
 const state = { studioSessions: [{ clientId: 'owned', connected: true }], lifecycle: { saveError: null }, preparing: false, buildsInFlight: 0 };
 expect(() => assertNativeProjectStoppable(state, new Set(['owned']))).not.toThrow();
 expect(() => assertNativeProjectStoppable({ ...state, studioSessions: [...state.studioSessions, { clientId: 'another-device', connected: true }] }, new Set(['owned']))).toThrow('another');
 expect(() => assertNativeProjectStoppable({ ...state, preparing: true }, new Set(['owned']))).toThrow('work');
 expect(() => assertNativeProjectStoppable({ ...state, lifecycle: { saveError: 'disk full' } }, new Set(['owned']))).toThrow('save');
 expect(() => assertNativeProjectStoppable({}, new Set())).toThrow('verify');
});
