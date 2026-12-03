import type { GoalAssociationSelection, PendingSessionAssociations } from '@/components/associations/types';

const absolutePath = (value: unknown): value is string => typeof value === 'string'
    && value.length > 0 && value.length <= 4096 && !value.includes('\0')
    && (value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value));
const label = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;

/** Copies only association data. Recovery records must never retain picker/RPC extras. */
export function sanitizePendingSessionAssociations(value: unknown): PendingSessionAssociations {
    if (!value || typeof value !== 'object') throw new Error('Invalid pending associations.');
    const candidate = value as PendingSessionAssociations;
    let goal: GoalAssociationSelection | null = null;
    if (candidate.goal !== null) {
        const item = candidate.goal;
        if (!item || !['project', 'feature', 'task'].includes(item.kind)
            || !absolutePath(item.projectPath) || !absolutePath(item.featurePath)
            || !label(item.title) || !label(item.projectTitle)
            || (item.featureTitle !== undefined && !label(item.featureTitle))
            || (item.kind === 'task' && !/^(GFT-[a-z0-9]{8}|[a-f0-9]{24})$/.test(item.taskId ?? ''))
            || (item.kind !== 'task' && item.taskId !== undefined)
            || (item.kind === 'project' && item.featurePath !== item.projectPath)) throw new Error('Invalid pending Goal First association.');
        goal = { kind: item.kind, projectPath: item.projectPath, featurePath: item.featurePath,
            title: item.title, projectTitle: item.projectTitle,
            ...(item.taskId ? { taskId: item.taskId } : {}),
            ...(item.featureTitle ? { featureTitle: item.featureTitle } : {}) };
    }
    if (!Array.isArray(candidate.films) || candidate.films.length > 20) throw new Error('Invalid pending film associations.');
    const seen = new Set<string>();
    const films = candidate.films.map(item => {
        if (!item || !label(item.projectId) || !absolutePath(item.projectPath) || !label(item.title)
            || seen.has(item.projectId)) throw new Error('Invalid pending film association.');
        seen.add(item.projectId);
        return { projectId: item.projectId, projectPath: item.projectPath, title: item.title };
    });
    return { goal, films };
}

/** Lexical identity only; the daemon remains responsible for realpath/access checks. */
export function normalizeAssociationDirectory(path: string): string | null {
    if (!absolutePath(path)) return null;
    const windows = /^[a-zA-Z]:[\\/]/.test(path);
    const normalized = windows ? path.replace(/\\/g, '/') : path;
    const root = windows ? normalized.slice(0, 3) : '/';
    const parts: string[] = [];
    for (const part of normalized.slice(root.length).split('/')) {
        if (!part || part === '.') continue;
        // A symlink followed by '..' cannot be resolved correctly in the client.
        // Keep parent segments distinct until the selected machine proves a realpath.
        parts.push(part);
    }
    return root + parts.join('/');
}

export type ComposeAssociationDraftScope = { account: string; machineId: string; path: string };
export function composeAssociationDraftKey(scope: ComposeAssociationDraftScope): string | null {
    const path = normalizeAssociationDirectory(scope.path);
    return scope.account && scope.machineId && path
        ? encodeURIComponent(JSON.stringify([scope.account, scope.machineId, path])) : null;
}
export type ComposeAssociationDraftSnapshot = { revision: number; associations: PendingSessionAssociations };
export const emptyAssociationDraft: ComposeAssociationDraftSnapshot = { revision: 0, associations: { goal: null, films: [] } };

/** A local choice never creates a session or touches either project service. */
export function createComposeAssociationDraftStore(deps: {
    read(): string | undefined;
    save(value: string): void;
    current(): boolean;
}) {
    let snapshot = emptyAssociationDraft;
    try {
        const raw = deps.read();
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed?.version === 1) snapshot = { revision: 0, associations: sanitizePendingSessionAssociations(parsed.associations) };
    } catch { /* Corrupt selections cannot authorize an association. */ }
    const listeners = new Set<() => void>();
    const publish = (next: ComposeAssociationDraftSnapshot) => { snapshot = next; listeners.forEach(listener => listener()); };
    const set = (value: PendingSessionAssociations) => {
        if (!deps.current()) return false;
        const associations = sanitizePendingSessionAssociations(value);
        if (JSON.stringify(associations) === JSON.stringify(snapshot.associations)) return true;
        deps.save(JSON.stringify({ version: 1, associations }));
        publish({ revision: snapshot.revision + 1, associations });
        return true;
    };
    return {
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        set,
        clearAccepted: (submitted: ComposeAssociationDraftSnapshot) => {
            // New choices made while spawn/configure/send was pending belong to the next session.
            if (submitted !== snapshot || !deps.current()) return false;
            return set({ goal: null, films: [] });
        },
        clearMemory: () => publish({ revision: snapshot.revision + 1, associations: { goal: null, films: [] } }),
    };
}
