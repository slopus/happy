// Local operation ownership survives source-view remounts. It is never delivery authority.
type Activity = { sourceId: string; agent?: string; requestId?: string };
const activities = new Map<string, Set<Activity>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
export const subscribeConversationSwitchActivity = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
export const getConversationSwitchActivity = (rootId: string, sourceId: string) =>
    [...(activities.get(rootId) ?? [])].reverse().find(activity => activity.sourceId === sourceId) ?? null;
export const isConversationSwitchActive = (rootId: string, sourceId: string) =>
    getConversationSwitchActivity(rootId, sourceId) !== null;

export function beginConversationSwitchActivity(rootId: string, sourceId: string, agent?: string, requestId?: string): () => void {
    const activity = { sourceId, agent, requestId };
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
