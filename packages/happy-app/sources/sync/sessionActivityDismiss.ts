import { z } from 'zod';
import type { Metadata } from './storageTypes';

// Keep this optional extension in the passthrough metadata envelope so older/corrupt
// values never invalidate a session or block navigation.
const timestamp = z.number().int().positive().max(8_640_000_000_000_000);
const sessionActivityDismissedSchema = z.object({
    at: timestamp,
});

export type SessionActivityDismissed = z.infer<typeof sessionActivityDismissedSchema>;

export function readSessionActivityDismissed(metadata: Metadata | null | undefined): SessionActivityDismissed | undefined {
    const raw = (metadata as { sessionActivityDismissed?: unknown } | null | undefined)?.sessionActivityDismissed;
    if (!raw) return undefined;
    return sessionActivityDismissedSchema.safeParse(raw).data;
}

export function withSessionActivityDismissed(metadata: Metadata, at: number): Metadata {
    const safeAt = Math.floor(at);
    if (!Number.isFinite(safeAt) || safeAt <= 0) {
        throw new Error('Invalid activity dismiss timestamp');
    }
    const existing = readSessionActivityDismissed(metadata);
    if (existing && existing.at >= safeAt) {
        return metadata;
    }
    return {
        ...metadata,
        sessionActivityDismissed: sessionActivityDismissedSchema.parse({ at: safeAt }),
    };
}

/**
 * Returns true when the user has explicitly dismissed this stale failure/disconnected state
 * at or after `activityTimestamp`. Any newer failure or fresh activity (> dismissed.at)
 * automatically resurfaces the session.
 */
export function isActivityDismissedAt(
    dismissed: SessionActivityDismissed | undefined,
    activityTimestamp: number | null | undefined,
): boolean {
    if (!dismissed) return false;
    if (typeof activityTimestamp !== 'number' || !Number.isFinite(activityTimestamp) || activityTimestamp <= 0) {
        return true;
    }
    return dismissed.at >= activityTimestamp;
}
