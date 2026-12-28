import type { ProjectLocation } from './projectNavigation';
import type { GoalProject } from '@slopus/happy-wire';

export type MobileProjectLocation = ProjectLocation & { view?: string; file?: string };
export const mobileProjectKeys = ['machine', 'project', 'feature', 'task', 'conversation', 'author', 'draft', 'view', 'file'] as const;

export function findProjectForLocation(projects: GoalProject[], location: ProjectLocation) {
    return projects.find(project => location.project ? project.projectPath === location.project : !!location.feature
        && (project.direct?.featurePath === location.feature || project.features.some(entry => entry.featurePath === location.feature)));
}

export function mergeMobileProjectLocation(current: MobileProjectLocation, patch: MobileProjectLocation): MobileProjectLocation {
    return Object.fromEntries(mobileProjectKeys.map(key => [key, key in patch ? patch[key] : current[key]]));
}

/** A Task owns one screen; its conversation, documents and auxiliary views replace its params. */
export function replaceMobileProjectLocation(current: MobileProjectLocation, next: MobileProjectLocation) {
    return !!current.task && ['machine', 'project', 'feature', 'task'].every(key => current[key as keyof ProjectLocation] === next[key as keyof ProjectLocation]);
}

/** Expo inserts a home anchor on cold links; it is not a visited project parent. */
export function canPopMobileProjectLocation(current: MobileProjectLocation, previousRouteName?: string) {
    return previousRouteName === 'projects' || !(current.project || current.feature || current.task || current.author || current.draft);
}

/** Deep links have no in-app predecessor; return to their actual parent. */
export function mobileProjectParent(location: MobileProjectLocation, project?: Pick<GoalProject, 'projectPath' | 'features'>): MobileProjectLocation {
    const current = location.feature && !location.project && project ? { ...location, project: project.projectPath } : location;
    if (current.view === 'reader') return { ...current, file: undefined, view: 'files' };
    if (current.draft && !current.task) return { machine: current.machine };
    if (current.task || current.author) return { ...current, task: undefined, conversation: undefined, author: undefined, draft: undefined, view: undefined, file: undefined };
    if (current.feature) return project && !project.features.length ? { machine: current.machine } : { ...current, feature: undefined };
    return { machine: current.machine };
}

/** Android Back first closes the current auxiliary surface, preserving its Task/session. */
export function mobileProjectBackView(location: MobileProjectLocation): 'chat' | 'files' | undefined {
    if (!location.task) return;
    if (location.view === 'reader') return 'files';
    if (location.view === 'files' || location.view === 'details') return 'chat';
}
