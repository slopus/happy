import type { ProjectLibraryEntry } from '@/sync/projectLibrary';
import type { FilmAssociationSelection, GoalAssociationSelection } from './types';

export const goalAssociationKey = (target: GoalAssociationSelection) => JSON.stringify([target.kind, target.projectPath, target.featurePath, target.taskId ?? null]);
export const sameGoalAssociation = (left: GoalAssociationSelection | null | undefined, right: GoalAssociationSelection | null | undefined) => {
    if (!left || !right) return left == null && right == null;
    if (left.kind === 'task' && right.kind === 'task' && /^GFT-[a-z0-9]{8}$/.test(left.taskId ?? '') && left.taskId === right.taskId) return true;
    return goalAssociationKey(left) === goalAssociationKey(right);
};

export function goalAssociationAncestors(target: GoalAssociationSelection): string {
    if (target.kind === 'project') return target.projectPath;
    if (target.kind === 'feature') return `${target.projectTitle} · ${target.featurePath}`;
    return `${target.projectTitle} / ${target.featureTitle ?? target.featurePath}${target.taskId ? ` · ${target.taskId}` : ''}`;
}

/** An archived/deleted parent hides every child, including global search results. */
export function goalAssociationAvailable(target: GoalAssociationSelection, entries: ProjectLibraryEntry[]): boolean {
    const paths = [target.projectPath, target.featurePath];
    return !entries.some(entry => entry.kind !== 'file' && entry.state !== 'active'
        && paths.some(path => path === entry.projectPath || path.startsWith(entry.projectPath.replace(/\/+$/, '') + '/')));
}

export function replaceFilmAssociation(current: FilmAssociationSelection[], selection: FilmAssociationSelection, editingProjectId?: string): FilmAssociationSelection[] {
    if (current.some(film => film.projectId === selection.projectId && film.projectId !== editingProjectId)) {
        throw new Error('This film is already associated with the conversation.');
    }
    if (editingProjectId) {
        const index = current.findIndex(film => film.projectId === editingProjectId);
        if (index < 0) throw new Error('The film association changed. Reopen the association menu.');
        return current.map((film, position) => position === index ? selection : film);
    }
    if (current.length >= 20) throw new Error('A conversation can reference at most 20 film projects.');
    return [...current, selection];
}
