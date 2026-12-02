import { expect, it, vi } from 'vitest';
import { createMotionQueueLifetime } from './motionQueueLifetime.shared';
const queued = (path = '/work/film') => ({ id: 'request', sessionId: 'session', status: 'queued', fileReference: { motion: { projectPath: path } } }) as any;
it('retains one project through queued transport and turn barriers, then releases on completion', async () => {
 const detach = vi.fn(), attach = vi.fn(() => ({ detach, result: Promise.resolve() }));
 const lifetime = createMotionQueueLifetime(attach, () => 'account-machine-root');
 lifetime.update({ messages: [queued(), queued()], barriers: {} }); expect(attach).toHaveBeenCalledExactlyOnceWith('session', '/work/film');
 lifetime.update({ messages: [], barriers: { session: { sawRunning: false, motionProjectPath: '/work/film' } } });
 expect(detach).not.toHaveBeenCalled(); expect(attach).toHaveBeenCalledTimes(1);
 lifetime.update({ messages: [], barriers: {} }); expect(detach).toHaveBeenCalledOnce();
});
it('keeps different frozen films separate and releases invalidated account ownership', () => {
 const leases: any[] = []; let scope = 'first-account';
 const attach = vi.fn(() => { const lease = { detach: vi.fn(), result: Promise.resolve() }; leases.push(lease); return lease; });
 const lifetime = createMotionQueueLifetime(attach, () => scope);
 const snapshot = { messages: [queued(), queued('/work/other-film')], barriers: {} };
 lifetime.update(snapshot); expect(attach).toHaveBeenCalledTimes(2);
 scope = 'second-account'; lifetime.update({ messages: [], barriers: {} });
 expect(leases.every(l => l.detach.mock.calls.length === 1)).toBe(true);
});
it('ignores inert drafts and definite send failures without a turn barrier', () => {
 const attach = vi.fn(() => ({ detach: vi.fn(), result: Promise.resolve() }));
 const lifetime = createMotionQueueLifetime(attach, () => 'scope');
 lifetime.update({ messages: [{ ...queued(), manualRecovery: { kind: 'conversation-switch', rootSessionId: 'root' } }, { ...queued(), status: 'failed' }], barriers: {} });
 expect(attach).not.toHaveBeenCalled();
});

it('reacquires a queue-owned film on definitive binding loss without replaying a message', async () => {
 const leases: any[] = [];
 const attach = vi.fn(() => {
  const listeners = new Set<(message: string) => void>();
  const lease = { detach: vi.fn(), result: Promise.resolve(), client: { onBindingLost: (f: (message: string) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } }, lose: () => [...listeners].forEach(f => f('Binding expired')) };
  leases.push(lease); return lease;
 });
 const lifetime = createMotionQueueLifetime(attach, () => 'scope');
 lifetime.update({ messages: [queued()], barriers: {} }); await leases[0].result;
 leases[0].lose(); await Promise.resolve();
 expect(attach).toHaveBeenCalledTimes(2); expect(leases[0].detach).toHaveBeenCalledOnce();
 lifetime.update({ messages: [], barriers: {} }); expect(leases[1].detach).toHaveBeenCalledOnce();
});
