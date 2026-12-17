// Deadlines come exclusively from lifecycle events or a single startup snapshot.
// Completion never schedules a new pass. Failed work is durable for the next event.
let onDue: (() => void) | undefined;
const pending = new Map<string, ReturnType<typeof setTimeout>>();
export function subscribeToPreviewDeadlines(handler: () => void) {
    onDue = handler;
    return () => {
        for (const timer of pending.values()) clearTimeout(timer);
        pending.clear();
        onDue = undefined;
    };
}
export function previewCleanupRequested() { onDue?.(); }
export function setPreviewDeadline(id: string, expiresAt: Date, restoring = false) {
    if (!onDue || (restoring && pending.has(id))) return;
    clearTimeout(pending.get(id));
    const timer = setTimeout(() => {
        pending.delete(id);
        previewCleanupRequested();
    }, Math.max(1, expiresAt.getTime() - Date.now()));
    (timer as unknown as { unref?: () => void }).unref?.();
    pending.set(id, timer);
}
