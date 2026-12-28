/** Zero-dependency event bus and target types shared across Goal First draft composers and workspaces. */
import type { GoalTaskSession } from '@slopus/happy-wire';

export type GoalDraftTarget = {
    kind: 'project' | 'feature' | 'task';
    projectPath: string;
    projectTitle: string;
    featurePath: string;
    featureTitle?: string;
    taskId?: string;
    taskTitle?: string;
    directory: string;
};

export type GoalDraftCreatedEvent = {
    scopeKey: string;
    machineId: string;
    target: GoalDraftTarget;
    session: GoalTaskSession;
};

const scopeReadyListeners = new Map<string, Set<(event: GoalDraftCreatedEvent) => void>>();
const globalCreatedListeners = new Set<(event: GoalDraftCreatedEvent) => void>();

export function subscribeGoalDraftScopeReady(scopeKey: string, listener: (event: GoalDraftCreatedEvent) => void): () => void {
    let set = scopeReadyListeners.get(scopeKey);
    if (!set) {
        set = new Set();
        scopeReadyListeners.set(scopeKey, set);
    }
    set.add(listener);
    return () => {
        set?.delete(listener);
        if (set && set.size === 0) scopeReadyListeners.delete(scopeKey);
    };
}

export function subscribeGoalDraftSessionCreated(listener: (event: GoalDraftCreatedEvent) => void): () => void {
    globalCreatedListeners.add(listener);
    return () => {
        globalCreatedListeners.delete(listener);
    };
}

export function emitGoalDraftSessionCreated(event: GoalDraftCreatedEvent): void {
    globalCreatedListeners.forEach(listener => {
        try { listener(event); } catch { /* listener error must not break siblings */ }
    });
    const scopeListeners = scopeReadyListeners.get(event.scopeKey);
    if (scopeListeners) {
        [...scopeListeners].forEach(listener => {
            try { listener(event); } catch { /* listener error must not break siblings */ }
        });
    }
}

export function clearGoalDraftEventListenersForTests(): void {
    scopeReadyListeners.clear();
    globalCreatedListeners.clear();
}
