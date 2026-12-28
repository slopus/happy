/** Goal First's machine journal is authoritative; encrypted session metadata is a recoverable projection. */
import { storage } from './storage';
import { loadMotionLinks } from '@/components/motionWorkbench/motionArtifactLinks.web';
import { replaceFilmAssociation, sameGoalAssociation } from '@/components/associations/model';
import { motionWorkbenchRequest } from './motionWorkbench.web';
import { validateMachineFilmAssociation } from './motionAssociationCatalog.web';
import type { FilmAssociationSelection, PendingSessionAssociations } from '@/components/associations/types';
import {
    changeSessionGoalAssociation,
    loadGoalAssociationCatalog,
    projectGoalAssociationMetadata,
    readSessionGoalAssociation,
    serializedAssociation,
    sessionAssociationOwner,
    sessionAssociationOwnerKey,
    updateSessionAssociationMetadata,
} from './goalSessionAssociation';

export {
    changeSessionGoalAssociation,
    loadGoalAssociationCatalog,
    projectGoalAssociationMetadata,
    readSessionGoalAssociation,
    sessionAssociationOwnerKey,
};

/** Grants are created only after the user's final confirmation, without opening an editor. */
export async function changeSessionFilmAssociation(sessionId: string, machineId: string, path: string, selection: FilmAssociationSelection | null, editingProjectId?: string): Promise<FilmAssociationSelection[]> {
    const owner = sessionAssociationOwner(sessionId, machineId, path, false);
    return serializedAssociation(owner.key, async () => {
        owner.assertCurrent();
        let verified: FilmAssociationSelection | null = null;
        if (selection) {
            verified = await validateMachineFilmAssociation(machineId, path, selection.projectPath); owner.assertCurrent();
            if (verified.projectId !== selection.projectId || verified.projectPath !== selection.projectPath) throw new Error('影片身份已变化，请刷新后重新选择。');
            // Validate replacement/limit before creating a project grant.
            replaceFilmAssociation(loadMotionLinks(storage.getState().sessions[sessionId]?.metadata, path), verified, editingProjectId);
            const registered = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath: verified.projectPath, allowExternal: true });
            owner.assertCurrent();
            if (registered.projectId !== verified.projectId || registered.projectPath !== verified.projectPath) throw new Error('影片身份已变化，请刷新后重新选择。');
        }
        const metadata = await updateSessionAssociationMetadata(sessionId, owner, source => {
            if (Array.isArray(source.motionProjectLinks) && source.motionProjectLinks.length > 20) throw new Error('A conversation can reference at most 20 film projects.');
            const all = loadMotionLinks(source), current = loadMotionLinks(source, path);
            const next = verified ? replaceFilmAssociation(current, verified, editingProjectId) : current.filter(link => link.projectId !== editingProjectId);
            const existing = new Map(current.map(link => [link.projectId, link]));
            if (all.length - current.length + next.length > 20) throw new Error('A conversation can reference at most 20 film projects.');
            const rootKey = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
            return { ...source, motionProjectLinks: [...all.filter(link => rootKey(link.workspaceRoot) !== rootKey(path)), ...next.map(film => ({ ...film,
                linkedAt: existing.get(film.projectId)?.linkedAt ?? Date.now(), workspaceRoot: path }))] };
        });
        return loadMotionLinks(metadata, path);
    });
}

export async function applyPendingSessionAssociations(sessionId: string, input: { machineId: string; path: string; associations: PendingSessionAssociations }) {
    const { machineId, path, associations } = input;
    // An empty home draft keeps execution-side automatic Goal First detection.
    if (associations.goal) {
        const current = await readSessionGoalAssociation(sessionId, machineId, path);
        const applied = !sameGoalAssociation(current.target, associations.goal) ? await changeSessionGoalAssociation(sessionId, machineId, path, associations.goal) : current;
        if (applied.available === false) throw new Error(applied.unavailableReason || '原关联已不可用，请改绑或移除后重试。');
    }
    for (const film of associations.films) {
        const current = loadMotionLinks(storage.getState().sessions[sessionId]?.metadata, path);
        if (!current.some(link => link.projectId === film.projectId && link.projectPath === film.projectPath)) await changeSessionFilmAssociation(sessionId, machineId, path, film);
    }
}
