import { describe, expect, it } from 'vitest';
import type { Metadata } from './storageTypes';
import {
    isActivityDismissedAt,
    readSessionActivityDismissed,
    withSessionActivityDismissed,
} from './sessionActivityDismiss';

function makeMeta(extra: Record<string, unknown> = {}): Metadata {
    return {
        path: '/repo/happy',
        host: 'mac-mini',
        ...extra,
    } as Metadata;
}

describe('sessionActivityDismiss', () => {
    it('reads valid dismiss watermarks and safely ignores corrupt or missing values', () => {
        expect(readSessionActivityDismissed(undefined)).toBeUndefined();
        expect(readSessionActivityDismissed(makeMeta())).toBeUndefined();
        expect(readSessionActivityDismissed(makeMeta({ sessionActivityDismissed: { at: -5 } }))).toBeUndefined();
        expect(readSessionActivityDismissed(makeMeta({ sessionActivityDismissed: 'bad' }))).toBeUndefined();
        expect(readSessionActivityDismissed(makeMeta({ sessionActivityDismissed: { at: 1700000000000 } }))).toEqual({
            at: 1700000000000,
        });
    });

    it('writes monotonic dismiss watermarks and returns metadata unchanged on duplicate/older stamps', () => {
        const first = withSessionActivityDismissed(makeMeta(), 1000.9);
        expect(readSessionActivityDismissed(first)).toEqual({ at: 1000 });
        const second = withSessionActivityDismissed(first, 500);
        expect(second).toBe(first);
        const third = withSessionActivityDismissed(second, 2500);
        expect(readSessionActivityDismissed(third)).toEqual({ at: 2500 });
    });

    it('suppresses stale timestamps at or below watermark and resurfaces newer events', () => {
        const dismissed = { at: 2000 };
        expect(isActivityDismissedAt(undefined, 1000)).toBe(false);
        expect(isActivityDismissedAt(dismissed, 0)).toBe(true);
        expect(isActivityDismissedAt(dismissed, 1999)).toBe(true);
        expect(isActivityDismissedAt(dismissed, 2000)).toBe(true);
        expect(isActivityDismissedAt(dismissed, 2001)).toBe(false);
    });
});
