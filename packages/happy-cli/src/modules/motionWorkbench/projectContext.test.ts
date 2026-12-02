import { expect, it, vi } from 'vitest';
import { readMotionProjectContext } from './projectContext';
const first = { projectId: 'a'.repeat(64), projectPath: '/work/film-a', buildId: 'build', documentRevision: 1 };
const second = { ...first, projectId: 'b'.repeat(64), projectPath: '/work/film-b' };
it('rejects an unassociated valid sibling film before reading its document', async () => {
 const inspect = vi.fn(async ({ projectPath }) => ({ ok: true, value: projectPath === first.projectPath ? first : second }));
 const context = vi.fn(async () => ({ ok: true, value: { state: { buildId: 'build', document: { revision: 1 } }, view: null, observedAt: null } }));
 const allowed = () => [first];
 expect(await readMotionProjectContext({ inspect } as any, { context } as any, { projectPath: second.projectPath }, allowed)).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
 expect(inspect).not.toHaveBeenCalled(); expect(context).not.toHaveBeenCalled();
 expect(await readMotionProjectContext({ inspect } as any, { context } as any, { projectPath: first.projectPath }, allowed)).toMatchObject({ ok: true, value: { snapshot: first } });
});
it('rechecks the explicit film identity after an asynchronous native read', async () => {
 let links = [first];
 const inspect = vi.fn(async () => ({ ok: true, value: first }));
 const context = vi.fn(async () => { links = []; return { ok: true, value: { state: { buildId: 'build', document: { revision: 1 } }, view: null, observedAt: null } }; });
 expect(await readMotionProjectContext({ inspect } as any, { context } as any, { projectPath: first.projectPath }, () => links)).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
});
