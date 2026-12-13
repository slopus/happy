import { describe, expect, it } from 'vitest';
import { SessionMessageRetention } from './sessionMessageRetention';

describe('SessionMessageRetention', () => {
    it('evicts exactly the least recently used session when a fourth is touched', () => {
        const retention = new SessionMessageRetention(3);
        expect(retention.touch('session-a')).toEqual([]);
        expect(retention.touch('session-b')).toEqual([]);
        expect(retention.touch('session-c')).toEqual([]);

        expect(retention.touch('session-d')).toEqual(['session-a']);
        expect(retention.retainedSessionIds()).toEqual(['session-b', 'session-c', 'session-d']);
    });

    it('updates recency when an already retained session is touched', () => {
        const retention = new SessionMessageRetention(3);
        retention.touch('session-a');
        retention.touch('session-b');
        retention.touch('session-c');
        retention.touch('session-a');

        expect(retention.touch('session-d')).toEqual(['session-b']);
        expect(retention.retainedSessionIds()).toEqual(['session-c', 'session-a', 'session-d']);
    });

    it('forgets a released cache without evicting another retained session', () => {
        const retention = new SessionMessageRetention(3);
        retention.touch('session-a');
        retention.touch('session-b');
        retention.touch('session-c');

        retention.remove('session-b');

        expect(retention.touch('session-d')).toEqual([]);
        expect(retention.retainedSessionIds()).toEqual(['session-a', 'session-c', 'session-d']);
    });

    it('never evicts pinned visible primary or secondary sessions when 3+ side chats open (R2-P1-5)', () => {
        const retention = new SessionMessageRetention(3);
        const pinned = new Set(['parent-1', 'side-1', 'side-2', 'side-3']);
        const isPinned = (id: string) => pinned.has(id);

        retention.touch('parent-1', isPinned);
        retention.touch('side-1', isPinned);
        retention.touch('side-2', isPinned);
        expect(retention.touch('side-3', isPinned)).toEqual([]);
        expect(retention.retainedSessionIds()).toContain('parent-1');

        // Once side-1 unpins, prune evicts only the unpinned entry and keeps parent-1
        pinned.delete('side-1');
        expect(retention.prune(isPinned)).toEqual(['side-1']);
        expect(retention.retainedSessionIds()).toEqual(['parent-1', 'side-2', 'side-3']);
    });
});
