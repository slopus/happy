import { beforeEach, expect, it, vi } from 'vitest';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/sync/motionWorkbench.web', () => ({ motionWorkbenchRequest: rpc }));
import { refreshMotionReference } from './motionReferenceContext.web';
const motion = { projectId: 'a'.repeat(64), projectPath: '/work/film', title: 'Film', documentRevision: 1, buildId: 'old', markerVersion: 'old', snapshotHash: 'b'.repeat(64), editorBindingId: '00000000-0000-4000-8000-000000000001' };
const reference = { path: '/work/film/mh.json', hash: motion.snapshotHash, motion };
beforeEach(() => rpc.mockReset().mockResolvedValue({ snapshot: { ...motion, documentRevision: 2, buildId: 'new' }, state: {}, view: null, observedAt: null }));
it('does not reuse the old editor identity when the current device has no live view', async () => {
 const prepared = await refreshMotionReference('session', reference, { isCurrent: () => true });
 expect(prepared.motion?.editorBindingId).toBeUndefined();
 expect(rpc).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchContext', { projectPath: '/work/film' });
});
it('sends only after the actual editor has saved and identifies that exact view', async () => {
 const events: string[] = []; rpc.mockImplementation(async () => { events.push('read'); return { snapshot: { ...motion, documentRevision: 2 }, state: {}, view: { playback: { time: 6.5 } }, observedAt: 1 }; });
 const prepared = await refreshMotionReference('session', reference, { isCurrent: () => true, readView: async () => { events.push('flush'); return motion.editorBindingId; } });
 expect(events).toEqual(['flush', 'read']); expect(prepared.motion?.view?.playback.time).toBe(6.5);
});
it('does not read after ownership changes during save preparation', async () => {
 let current = true;
 await expect(refreshMotionReference('session', reference, { isCurrent: () => current, readView: async () => { current = false; return motion.editorBindingId; } })).rejects.toThrow('changed');
 expect(rpc).not.toHaveBeenCalled();
});
