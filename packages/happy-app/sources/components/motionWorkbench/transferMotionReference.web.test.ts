import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ current: true, generation: 'one', sessions: {} as any, rpc: vi.fn(), link: vi.fn(), save: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => state.current, getRuntimeAccountSelection: () => ({ key: 'account', generation: state.generation }) }));
vi.mock('@/sync/serverConfig', () => ({ getServerUrl: () => 'https://paws.test' }));
vi.mock('@/sync/storage', () => ({ storage: { getState: () => ({ sessions: state.sessions }) } }));
vi.mock('@/sync/motionWorkbench.web', () => ({ motionWorkbenchRequest: state.rpc }));
vi.mock('./motionArtifactLinks.web', () => ({ loadMotionLinks: (metadata: any) => metadata.motionProjectLinks ?? [], linkMotionProject: state.link }));
vi.mock('@/sync/persistence', () => ({ saveFileWorkspaceReference: state.save }));
import { transferMotionReference } from './transferMotionReference.web';
import { buildFileContextMessage } from '@/components/fileWorkspace/fileContext';
const film = { projectId: 'a'.repeat(64), projectPath: '/source/film', title: 'Named film', documentRevision: 1, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64), editorBindingId: '00000000-0000-4000-8000-000000000001' };
const reference = { path: '/source/film/mh.json', hash: film.snapshotHash, motion: film };
beforeEach(() => {
 state.current = true; state.generation = 'one'; state.sessions = { source: { metadata: { machineId: 'machine', path: '/source', motionProjectLinks: [film] } }, successor: { metadata: { machineId: 'machine', path: '/different-root' } } };
 state.rpc.mockReset().mockImplementation(async (_id, method) => method === 'motionWorkbenchRegister' ? film : { snapshot: { ...film, documentRevision: 2 }, view: null, observedAt: null });
 state.link.mockReset().mockResolvedValue(undefined); state.save.mockReset();
});
it('authorizes the actual successor and preserves its selected reference for a second send', async () => {
 const prompt = buildFileContextMessage('First request', reference).text;
 const result = await transferMotionReference('source', 'successor', reference, prompt, () => true);
 expect(state.rpc).toHaveBeenCalledWith('successor', 'motionWorkbenchRegister', { projectPath: film.projectPath, allowExternal: true });
 expect(state.link).toHaveBeenCalledWith('successor', expect.objectContaining({ projectId: film.projectId, projectPath: film.projectPath }));
 expect(state.save).toHaveBeenCalledWith(JSON.stringify(['https://paws.test', 'account', 'machine', '/different-root', 'successor']), result.reference);
 expect(result.reference.motion!.editorBindingId).toBeUndefined(); expect(result.reference.motion!.view).toBeNull();
 expect(result.prompt).not.toContain(film.editorBindingId); expect(result.prompt).toContain('First request');
 expect(buildFileContextMessage('Second request', result.reference).text).toContain(film.projectPath);
});
it('rejects a film that the source conversation never associated', async () => {
 state.sessions.source.metadata.motionProjectLinks = [];
 await expect(transferMotionReference('source', 'successor', reference, 'Request', () => true)).rejects.toThrow('associated');
 expect(state.rpc).not.toHaveBeenCalled(); expect(state.save).not.toHaveBeenCalled();
});
it('does not dispatch or save after the destination account changes during a grant', async () => {
 let finish!: (value: unknown) => void; state.rpc.mockReturnValueOnce(new Promise(done => { finish = done; }));
 const pending = transferMotionReference('source', 'successor', reference, 'Request', () => true);
 state.generation = 'other'; finish(film);
 await expect(pending).rejects.toThrow('changed'); expect(state.link).not.toHaveBeenCalled(); expect(state.save).not.toHaveBeenCalled();
});
