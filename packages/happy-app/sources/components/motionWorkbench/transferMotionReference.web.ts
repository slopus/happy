import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
import { storage } from '@/sync/storage';
import { saveFileWorkspaceReference } from '@/sync/persistence';
import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';
import { resolveSessionFilePath } from '@/utils/sessionFileLinks';
import { fileWorkspaceScope } from '@/components/fileWorkspace/workspaceScope';
import { buildFileContextMessage } from '@/components/fileWorkspace/fileContext';
import type { FileReference } from '@/components/fileWorkspace/context';
import { linkMotionProject, loadMotionLinks } from './motionArtifactLinks.web';

/** The user's Agent switch authorizes only the already-associated, frozen film. */
export async function transferMotionReference(sourceId: string, targetId: string, reference: FileReference, prompt: string, active: () => boolean) {
    const film = reference.motion;
    if (!film) return { reference, prompt };
    const source = storage.getState().sessions[sourceId]?.metadata;
    const target = storage.getState().sessions[targetId]?.metadata;
    const identity = () => JSON.stringify([getServerUrl(), getRuntimeAccountSelection()?.key, getRuntimeAccountSelection()?.generation]);
    const account = identity();
    const associated = () => loadMotionLinks(storage.getState().sessions[sourceId]?.metadata).some(link => link.projectPath === film.projectPath && link.projectId === film.projectId);
    if (!associated()) throw new Error('This film is not associated with the source conversation. Select it again.');
    const assertCurrent = () => {
        const currentSource = storage.getState().sessions[sourceId]?.metadata;
        const currentTarget = storage.getState().sessions[targetId]?.metadata;
        if (!active() || !accountRuntimeCurrent() || identity() !== account || !source?.machineId || !target?.path || !target.machineId
            || source.machineId !== target.machineId || source.path !== currentSource?.path || source.machineId !== currentSource?.machineId
            || target.path !== currentTarget?.path || target.machineId !== currentTarget?.machineId || !associated()
            || currentTarget?.conversationDeletePlan || ['archived', 'archiveRequested'].includes(currentTarget?.lifecycleState ?? '')) {
            throw new Error('The film conversation or account changed before its handoff.');
        }
    };
    assertCurrent();
    const outside = !resolveSessionFilePath(reference.path, target!.path)?.withinSessionRoot;
    const registered = await motionWorkbenchRequest(targetId, 'motionWorkbenchRegister', { projectPath: film.projectPath, ...(outside ? { allowExternal: true as const } : {}) });
    assertCurrent();
    if (registered.projectId !== film.projectId || registered.projectPath !== film.projectPath) throw new Error('The selected film identity changed.');
    await linkMotionProject(targetId, { projectId: film.projectId, projectPath: film.projectPath, title: film.title });
    assertCurrent();
    // A source editor binding never authorizes a destination session. Its new editor publishes its own view.
    const context = await motionWorkbenchRequest(targetId, 'motionWorkbenchContext', { projectPath: film.projectPath });
    assertCurrent();
    const snapshot = context.snapshot;
    if (snapshot.projectId !== film.projectId || snapshot.projectPath !== film.projectPath) throw new Error('The selected film identity changed.');
    const next: FileReference = { path: snapshot.projectPath.replace(/\/$/, '') + '/mh.json', hash: snapshot.snapshotHash,
        motion: { projectId: film.projectId, projectPath: film.projectPath, title: film.title, documentRevision: snapshot.documentRevision,
            buildId: snapshot.buildId, markerVersion: snapshot.markerVersion, snapshotHash: snapshot.snapshotHash, view: null, observedAt: null } };
    saveFileWorkspaceReference(fileWorkspaceScope(targetId, target!.path!, target!.machineId), next);
    const marker = prompt.lastIndexOf('\n\n[Motion project modification target]\n');
    return { reference: next, prompt: buildFileContextMessage(marker < 0 ? prompt : prompt.slice(0, marker), next).text };
}
