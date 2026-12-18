import { describe, expect, it, vi } from 'vitest';
import { createMessageStagingQueue } from './messageStagingQueue';
const message = (id: string) => ({ id, sessionId: 's', text: id, modeMeta: {} });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
describe('durable staging transitions', () => {
    it('serializes reducers against the latest committed state during concurrent enqueue', async () => {
        const persisted: string[][] = [];
        const queue = createMessageStagingQueue({ load: () => ({ messages: [], barriers: {} }),
            save: async state => { await tick(); persisted.push(state.messages.map(m => m.id)); },
            session: () => undefined, send: vi.fn(), steer: vi.fn() });
        const a = queue.enqueue(message('a')), b = queue.enqueue(message('b'));
        expect(queue.getSnapshot().messages).toHaveLength(0);
        await Promise.all([a, b]);
        expect(queue.getSnapshot().messages.map(m => m.id)).toEqual(['a', 'b']);
        expect(persisted).toEqual([['a'], ['a', 'b']]);
    });
    it('does not publish or send when durable admission fails', async () => {
        const send = vi.fn();
        const queue = createMessageStagingQueue({ load: () => ({ messages: [], barriers: {} }),
            save: async () => { throw new Error('quota'); }, session: () => ({ connected: true, state: 'idle' }), send, steer: vi.fn() });
        await expect(Promise.resolve().then(() => queue.enqueue(message('a')))).rejects.toThrow('quota');
        expect(queue.getSnapshot().messages).toHaveLength(0); expect(send).not.toHaveBeenCalled();
    });
});

describe('history reconciliation', () => {
    it('retires a recovered send without resending or dropping the turn barrier', async () => {
        const send = vi.fn();
        const confirmFromHistory = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [
                { ...message('a'), status: 'sending', transportEnvelope: 'sealed' },
                { ...message('b'), text: 'a', status: 'queued' },
            ], barriers: { s: { messageId: 'a', sawRunning: false } } }),
            save: vi.fn(), session: () => ({ connected: true, state: 'idle' }), send, steer: vi.fn(), confirmFromHistory,
        });
        queue.refresh(); await tick();
        expect(queue.getSnapshot().messages[0].status).toBe('failed');
        queue.refresh(); await tick();
        expect(queue.getSnapshot().messages.map(m => m.id)).toEqual(['b']);
        expect(queue.getSnapshot().barriers.s.messageId).toBe('a');
        expect(send).not.toHaveBeenCalled();
    });

    it('does not let a late receipt remove a replacement from another queue generation', async () => {
        let resolve!: (confirmed: boolean) => void;
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [{ ...message('a'), status: 'failed', transportEnvelope: 'old' }], barriers: {} }),
            save: vi.fn(), session: () => undefined, send: vi.fn(), steer: vi.fn(),
            confirmFromHistory: () => new Promise<boolean>(done => { resolve = done; }),
        });
        queue.refresh();
        queue.restore({ messages: [{ ...message('a'), status: 'failed', transportEnvelope: 'new' }], barriers: {} });
        resolve(true); await tick();
        expect(queue.getSnapshot().messages[0].transportEnvelope).toBe('new');
    });
});
