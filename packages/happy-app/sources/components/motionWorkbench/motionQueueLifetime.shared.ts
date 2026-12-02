import type { StagingSnapshot } from '@/sync/messageStagingQueue';

type Lease = { result: Promise<unknown>; detach(): void; client?: { onBindingLost?(listener: (message: string) => void): () => void } };
/** Queue events transfer ownership to the accepted turn barrier. No state-query timer. */
export function createMotionQueueLifetime(attach: (sessionId: string, projectPath: string) => Lease, ownerOf: (sessionId: string) => string | undefined) {
    const held = new Map<string, { lease: Lease; unsubscribe?: () => void }>();
    let latest: StagingSnapshot = { messages: [], barriers: {} };
    const remove = (key: string) => { const owned = held.get(key); if (owned) { held.delete(key); owned.unsubscribe?.(); owned.lease.detach(); } };
    const lifetime = {
        update(snapshot: StagingSnapshot) {
            latest = snapshot;
            const wanted = new Map<string, { sessionId: string; projectPath: string }>();
            const add = (sessionId: string, projectPath?: string) => {
                const owner = ownerOf(sessionId);
                if (owner && projectPath) wanted.set(JSON.stringify([owner, sessionId, projectPath]), { sessionId, projectPath });
            };
            for (const message of snapshot.messages) {
                if (!message.manualRecovery && (message.status !== 'failed' || message.deliveryUncertain)) add(message.sessionId, message.fileReference?.motion?.projectPath);
            }
            for (const [sessionId, barrier] of Object.entries(snapshot.barriers)) add(sessionId, barrier.motionProjectPath);
            for (const key of held.keys()) if (!wanted.has(key)) remove(key);
            for (const [key, target] of wanted) {
                if (held.has(key)) continue;
                try {
                    const lease = attach(target.sessionId, target.projectPath);
                    const owned = { lease, unsubscribe: undefined as (() => void) | undefined };
                    held.set(key, owned);
                    owned.unsubscribe = lease.client?.onBindingLost?.(() => {
                        if (held.get(key) !== owned) return;
                        remove(key);
                        // One definitive ownership-loss event reacquires a consumer, never a message.
                        queueMicrotask(() => lifetime.update(latest));
                    });
                    // A failed native startup leaves the durable request recoverable. A later queue event may retry.
                    void lease.result.catch(() => { if (held.get(key) === owned) remove(key); });
                } catch { /* Offline/unsupported services cannot be occupied; the queue and explicit-stop guard remain. */ }
            }
        },
    };
    return lifetime;
}
