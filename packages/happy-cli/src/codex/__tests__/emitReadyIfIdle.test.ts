import { describe, expect, it, vi } from 'vitest';
import { emitReadyIfIdle } from '../emitReadyIfIdle';

describe('emitReadyIfIdle', () => {
    it('emits ready and notification when queue is idle', () => {
        const sendReady = vi.fn();
        const notify = vi.fn();

        const emitted = emitReadyIfIdle({
            pending: null,
            queueSize: () => 0,
            shouldExit: false,
            sendReady,
            notify,
        });

        expect(emitted).toBe(true);
        expect(sendReady).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('keeps a failed turn ready for followup without sending a success notification', () => {
        const events: string[] = [];
        const emitted = emitReadyIfIdle({
            pending: null, queueSize: () => 0, shouldExit: false, failed: true,
            sendReady: () => events.push('ready'), notify: () => events.push('done'),
        });
        expect(emitted).toBe(true);
        expect(events).toEqual(['ready']);
        emitReadyIfIdle({
            pending: null, queueSize: () => 0, shouldExit: false, failed: false,
            sendReady: () => events.push('ready'), notify: () => events.push('done'),
        });
        expect(events).toEqual(['ready', 'ready', 'done']);
    });

    it('skips when a message is still pending', () => {
        const sendReady = vi.fn();

        const emitted = emitReadyIfIdle({
            pending: {},
            queueSize: () => 0,
            shouldExit: false,
            sendReady,
        });

        expect(emitted).toBe(false);
        expect(sendReady).not.toHaveBeenCalled();
    });

    it('skips when queue still has items', () => {
        const sendReady = vi.fn();

        const emitted = emitReadyIfIdle({
            pending: null,
            queueSize: () => 2,
            shouldExit: false,
            sendReady,
        });

        expect(emitted).toBe(false);
        expect(sendReady).not.toHaveBeenCalled();
    });

    it('skips when shutdown is requested', () => {
        const sendReady = vi.fn();

        const emitted = emitReadyIfIdle({
            pending: null,
            queueSize: () => 0,
            shouldExit: true,
            sendReady,
        });

        expect(emitted).toBe(false);
        expect(sendReady).not.toHaveBeenCalled();
    });
});
