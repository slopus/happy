import type { createStudioClient } from './studioClient.web';

type Closeable = { close(): Promise<boolean>; onBindingLost?(listener: (message: string) => void): () => void };
type Options<Client, Result> = {
    isCurrent(): boolean;
    create(isCurrent: () => boolean): Client;
    open(client: Client): Promise<Result>;
    onClosed?(client: Client): void;
};
export type StudioStartupLease<Client, Result> = {
    client: Client;
    result: Promise<Result>;
    detach(): void;
    cancel(): Promise<void>;
};

/** Pending transfers belong to the private project scope, rather than a mounted view. */
export function createStudioStartupStore<Client extends Closeable, Result>(maxEntries = 4) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) throw new Error('Invalid studio startup limit');
    type Entry = {
        key: string; client: Client; result: Promise<Result>; options: Options<Client, Result>;
        viewers: Set<object>; settled: boolean; closed: boolean; closing?: Promise<void>; unsubscribe?: () => void;
    };
    const entries = new Map<string, Entry>();
    const dispose = (entry: Entry) => {
        if (entry.closing) return entry.closing;
        entry.closed = true; entry.unsubscribe?.();
        if (entries.get(entry.key) === entry) entries.delete(entry.key);
        entry.closing = Promise.resolve().then(() => entry.client.close()).then(closed => {
            // Local cancellation still completes when remote cleanup is unavailable.
            // Keep its cleanup key so the next explicit open closes it before starting.
            if (closed) entry.options.onClosed?.(entry.client);
        });
        return entry.closing;
    };
    return {
        has(key: string) { return entries.has(key); },
        attach(key: string, options: Options<Client, Result>): StudioStartupLease<Client, Result> {
            // Account, machine and root invalidation is checked on use and transfer boundaries.
            for (const entry of entries.values()) if (!entry.options.isCurrent()) void dispose(entry).catch(() => {});
            let entry = entries.get(key);
            if (!entry) {
                if (entries.size >= maxEntries) throw new Error('Too many film workspaces are open or starting. Close one or wait for a background startup to finish.');
                let created!: Entry;
                const active = () => !created.closed && options.isCurrent();
                const client = options.create(active);
                created = { key, client, options, viewers: new Set(), settled: false, closed: false, result: undefined! };
                created.result = Promise.resolve().then(async () => {
                    if (!active()) throw new Error('Motion project owner changed');
                    const result = await options.open(client);
                    if (!active()) throw new Error('Motion project owner changed');
                    return result;
                }).then(result => {
                    created.settled = true;
                    // Keep only verified resource bytes once a background transfer finishes.
                    if (!created.viewers.size) void dispose(created).catch(() => {});
                    return result;
                }, failure => {
                    created.settled = true; void dispose(created).catch(() => {}); throw failure;
                });
                entries.set(key, created); entry = created;
                created.unsubscribe = client.onBindingLost?.(() => { void dispose(created).catch(() => {}); });
            }
            const owned = entry, viewer = {};
            owned.viewers.add(viewer);
            return {
                client: owned.client, result: owned.result,
                detach() {
                    owned.viewers.delete(viewer);
                    if (!owned.options.isCurrent() || (!owned.viewers.size && owned.settled)) void dispose(owned).catch(() => {});
                },
                cancel() {
                    owned.viewers.delete(viewer);
                    return owned.viewers.size && owned.options.isCurrent() ? Promise.resolve() : dispose(owned);
                },
            };
        },
    };
}

type StudioClient = ReturnType<typeof createStudioClient>;
export const studioStartups = createStudioStartupStore<StudioClient, Awaited<ReturnType<StudioClient['open']>>>();
