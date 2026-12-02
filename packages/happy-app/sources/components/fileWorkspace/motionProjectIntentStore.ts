import type { MotionProjectRequest } from './context';

export type MotionProjectIntentSnapshot = {
    opening: boolean;
    request?: MotionProjectRequest;
    error?: string;
};
type Intent = {
    projectPath: string; expectedProjectId?: string; isCurrent(): boolean;
    snapshot: MotionProjectIntentSnapshot; pending?: Promise<boolean>;
};
const empty: MotionProjectIntentSnapshot = { opening: false };

/** Tab-runtime intent only. It retains no document, native binding or authorization grant. */
export function createMotionProjectIntentStore(limit = 64) {
    const intents = new Map<string, Intent>();
    const selections = new Map<string, { generation: number }>();
    const selectionOwner = (key: string) => {
        let owner = selections.get(key);
        if (!owner) {
            if (selections.size >= limit * 2) {
                const oldest = selections.keys().next().value!;
                selections.get(oldest)!.generation++; selections.delete(oldest);
            }
            owner = { generation: 0 }; selections.set(key, owner);
        }
        return owner;
    };
    const listeners = new Map<string, Set<() => void>>();
    let sequence = 0;
    const notify = (key: string) => { for (const listener of listeners.get(key) ?? []) listener(); };
    const current = (intent: Intent) => { try { return intent.isCurrent(); } catch { return false; } };
    const remove = (key: string) => { intents.delete(key); notify(key); };
    function prune() {
        for (const [key, intent] of intents) if (!current(intent)) remove(key);
        while (intents.size >= limit) remove(intents.keys().next().value!);
    }
    return {
        beginSelection(key: string) {
            const owner = selectionOwner(key), generation = ++owner.generation;
            return () => owner.generation === generation;
        },
        invalidateSelection(key: string) { selectionOwner(key).generation++; },
        getSnapshot(key: string): MotionProjectIntentSnapshot {
            const intent = intents.get(key);
            return intent && current(intent) ? intent.snapshot : empty;
        },
        subscribe(key: string, listener: () => void) {
            const set = listeners.get(key) ?? new Set(); set.add(listener); listeners.set(key, set);
            return () => { set.delete(listener); if (!set.size && listeners.get(key) === set) listeners.delete(key); };
        },
        open(key: string, options: { sessionId: string; projectPath: string; expectedProjectId?: string; isCurrent(): boolean; beforeVerify?(): Promise<void> | void; verify(): Promise<void>; onVerified?(): void }): Promise<boolean> {
            if (!options.isCurrent()) return Promise.resolve(false);
            const previous = intents.get(key);
            if (previous?.pending && current(previous) && previous.projectPath === options.projectPath && previous.expectedProjectId === options.expectedProjectId) return previous.pending;
            // Replacing an intent also cancels any late completion of the preceding attempt.
            intents.delete(key); prune();
            const intent: Intent = { projectPath: options.projectPath, expectedProjectId: options.expectedProjectId,
                isCurrent: options.isCurrent, snapshot: { opening: true } };
            intents.set(key, intent);
            // Capture the old handle before opening notifications can unmount its owner.
            let preparation: Promise<void> | undefined;
            try { const result = options.beforeVerify?.(); if (result) preparation = Promise.resolve(result); }
            catch (error) { preparation = Promise.reject(error); }
            const retained = () => {
                if (intents.get(key) !== intent) return false;
                if (current(intent)) return true;
                remove(key); return false;
            };
            intent.pending = Promise.resolve().then(async () => {
                try {
                    if (preparation) await preparation;
                    if (!retained()) return false;
                    await options.verify();
                    if (!retained()) return false;
                    options.onVerified?.();
                    intent.pending = undefined;
                    intent.snapshot = { opening: false, request: { id: ++sequence, sessionId: options.sessionId, projectPath: options.projectPath } };
                    notify(key); return true;
                } catch (error) {
                    if (!retained()) return false;
                    intent.pending = undefined;
                    intent.snapshot = { opening: false, error: error instanceof Error ? error.message : String(error) };
                    notify(key); throw error;
                }
            });
            notify(key); return intent.pending;
        },
        close(key: string) { remove(key); },
    };
}

export const motionProjectIntentStore = createMotionProjectIntentStore();
