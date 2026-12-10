import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import { createSessionArchivedBinder } from './sessionArchivedHandler';

describe('createSessionArchivedBinder', () => {
    it('invokes onArchived when the active session emits archived', () => {
        const session = new EventEmitter();
        const onArchived = vi.fn();
        const binder = createSessionArchivedBinder({
            getCurrentSession: () => session,
            onArchived,
        });

        binder.bind();
        session.emit('archived');

        expect(onArchived).toHaveBeenCalledTimes(1);
    });

    it('detaches the old session and binds the new session across session swaps', () => {
        const first = new EventEmitter();
        const second = new EventEmitter();
        let current = first;
        const onArchived = vi.fn();
        const binder = createSessionArchivedBinder({
            getCurrentSession: () => current,
            onArchived,
        });

        binder.bind();
        expect(first.listenerCount('archived')).toBe(1);

        current = second;
        binder.bind();
        expect(first.listenerCount('archived')).toBe(0);
        expect(second.listenerCount('archived')).toBe(1);

        first.emit('archived');
        expect(onArchived).not.toHaveBeenCalled();

        second.emit('archived');
        expect(onArchived).toHaveBeenCalledTimes(1);
    });

    it('ignores stale session events even when the session does not support off()', () => {
        let staleListener: (() => void) | undefined;
        const first = {
            on: (_event: 'archived', listener: () => void) => { staleListener = listener; },
        };
        const second = new EventEmitter();
        let current: any = first;
        const onArchived = vi.fn();
        const binder = createSessionArchivedBinder({
            getCurrentSession: () => current,
            onArchived,
        });

        binder.bind();
        current = second;
        binder.bind();

        staleListener?.();
        expect(onArchived).not.toHaveBeenCalled();

        second.emit('archived');
        expect(onArchived).toHaveBeenCalledTimes(1);
    });

    it('suppresses archived handling while delegation retirement is active and cleans up on unbind', () => {
        const session = new EventEmitter();
        let retiring = true;
        const onArchived = vi.fn();
        const binder = createSessionArchivedBinder({
            getCurrentSession: () => session,
            isSuppressed: () => retiring,
            onArchived,
        });

        binder.bind();
        session.emit('archived');
        expect(onArchived).not.toHaveBeenCalled();

        retiring = false;
        session.emit('archived');
        expect(onArchived).toHaveBeenCalledTimes(1);

        binder.unbind();
        expect(session.listenerCount('archived')).toBe(0);
        session.emit('archived');
        expect(onArchived).toHaveBeenCalledTimes(1);
    });
});
