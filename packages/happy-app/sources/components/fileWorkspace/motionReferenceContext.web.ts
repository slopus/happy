import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';
import type { FileReference } from './context';

export async function refreshMotionReference(sessionId: string, reference: FileReference,
    options: { isCurrent(): boolean; readView?: () => Promise<string | false> }): Promise<FileReference> {
    if (!reference.motion) return reference;
    if (!options.isCurrent()) throw new Error('The film conversation changed. Select the film again.');
    const bindingId = await options.readView?.();
    if (bindingId === false) throw new Error('Finish or cancel the current film edit before sending instructions.');
    if (!options.isCurrent()) throw new Error('The film conversation changed. Select the film again.');
    const context = await motionWorkbenchRequest(sessionId, 'motionWorkbenchContext', { projectPath: reference.motion.projectPath,
        ...(bindingId ? { bindingId } : {}) });
    if (!options.isCurrent()) throw new Error('The film conversation changed. Select the film again.');
    const snapshot = context.snapshot;
    if (snapshot.projectId !== reference.motion.projectId || snapshot.projectPath !== reference.motion.projectPath) throw new Error('The selected film identity changed. Select it again.');
    const { editorBindingId: _oldEditorBinding, ...selectedFilm } = reference.motion;
    return { ...reference, hash: snapshot.snapshotHash, motion: { ...selectedFilm,
        documentRevision: snapshot.documentRevision, buildId: snapshot.buildId, markerVersion: snapshot.markerVersion,
        snapshotHash: snapshot.snapshotHash, view: context.view, observedAt: context.observedAt,
        ...(bindingId ? { editorBindingId: bindingId } : {}),
    } };
}
