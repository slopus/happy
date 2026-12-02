import { MotionWorkbenchRequests, type MotionWorkbenchResult, type MotionProjectContext } from '@slopus/happy-wire';
import type { createMotionWorkbenchHandlers } from './bridge';
import type { createMotionEditor } from './editor';

type LinkedFilm = { projectId: string; projectPath: string };
export function hasMotionContextAccess(links: readonly LinkedFilm[] | undefined, project: LinkedFilm) {
    return !!links?.some(link => link.projectPath === project.projectPath && link.projectId === project.projectId);
}
const denied = (): MotionWorkbenchResult<never> => ({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED', message: 'Select and associate this film with the conversation before reading its context.' } });
export async function readMotionProjectContext(handlers: Pick<ReturnType<typeof createMotionWorkbenchHandlers>, 'inspect'>,
    editor: Pick<ReturnType<typeof createMotionEditor>, 'context'>, input: unknown, links: () => readonly LinkedFilm[] | undefined): Promise<MotionWorkbenchResult<MotionProjectContext>> {
    const request = MotionWorkbenchRequests.motionWorkbenchContext.parse(input);
    if (!links()?.some(link => link.projectPath === request.projectPath)) return denied();
    const snapshot = await handlers.inspect({ projectPath: request.projectPath });
    if (!snapshot.ok) return snapshot;
    if (!hasMotionContextAccess(links(), snapshot.value)) return denied();
    const context = await editor.context(request);
    if (!context.ok) return context;
    if (!hasMotionContextAccess(links(), snapshot.value)) return denied();
    const state = context.value.state;
    const document = state.document as { revision?: number } | undefined;
    if (snapshot.value.buildId !== state.buildId || snapshot.value.documentRevision !== document?.revision) {
        return { ok: false, error: { code: 'CONFLICT', message: 'The film changed while reading its context. Read it again before sending.' } };
    }
    return { ok: true, value: { ...context.value, snapshot: snapshot.value } };
}
