// Local operation ownership survives source-view remounts. It is never delivery authority.
type Activity = { sourceId: string };
const activities = new Map<string, Set<Activity>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
export const subscribeConversationSwitchActivity = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
export const isConversationSwitchActive = (rootId: string, sourceId: string) =>
    [...(activities.get(rootId) ?? [])].some(activity => activity.sourceId === sourceId);

export function beginConversationSwitchActivity(rootId: string, sourceId: string): () => void {
    const activity = { sourceId };
    const owners = activities.get(rootId) ?? new Set<Activity>();
    activities.set(rootId, owners);
    owners.add(activity);
    notify();
    return () => {
        if (!owners.delete(activity)) return;
        if (!owners.size && activities.get(rootId) === owners) activities.delete(rootId);
        notify();
    };
}
