import { discussionMessage } from './discussionMode';
import { describe, expect, it, vi } from 'vitest';
import { availableStagedAttachments, canSendStagedMessageNow, createMessageStagingQueue, expiredStagedAttachments, type StagingSession, type StagingSnapshot } from './messageStagingQueue';

function setup(initial?: StagingSnapshot) {
    let session: StagingSession = { connected: true, state: 'running', turnId: 'old', supportsSteer: true };
    const send = vi.fn(async (_message: unknown): Promise<void> => undefined);
    const steer = vi.fn(async (): Promise<void> => undefined);
    const save = vi.fn();
    const queue = createMessageStagingQueue({
        load: () => initial ?? { messages: [], barriers: {} }, save,
        session: () => session, send, steer,
    });
    return { queue, send, steer, save,
        update(next: Partial<StagingSession>) { session = { ...session, ...next }; queue.refresh(); },
        add(id: string) { queue.enqueue({ id, sessionId: 's', text: id, modeMeta: { model: 'chosen' } }); },
    };
}
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('message staging queue', () => {
    it('waits for a resumable machine, retains a failed wake and retries only on explicit delivery', async () => {
        const t = setup();
        t.update({ state: 'completed', connected: false, canWake: false });
        t.add('answer');
        await tick();
        expect(t.send).not.toHaveBeenCalled();
        t.send.mockRejectedValueOnce(new Error('session/load failed'));
        t.update({ canWake: true });
        await tick();
        expect(t.queue.getSnapshot().messages[0]).toMatchObject({ id: 'answer', text: 'answer', status: 'failed' });
        t.queue.refresh();
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        expect(canSendStagedMessageNow({ text: 'answer' }, { state: 'completed', connected: false, canWake: true })).toBe(true);
        expect(canSendStagedMessageNow({ text: 'answer' }, { state: 'running', connected: false, canWake: true, turnId: 't', supportsSteer: true })).toBe(false);
        await t.queue.steer('answer');
        expect(t.send).toHaveBeenCalledTimes(2);
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages).toEqual([]);
    });

    it.each(['waiting_review', 'waiting_delegation', 'delegation_input'] as const)('sends directly in %s but respects the next busy parent turn', async state => {
        const t = setup();
        t.update({ state, terminal: true });
        t.add('follow-up');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages).toHaveLength(0);
        t.update({ state: 'running', turnId: 'answer', terminal: false });
        t.add('second');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        t.update({ state, terminal: true });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('retains exact native missing IDs while healing restored healthy URIs', () => {
        const attachment = (id: string) => ({ id, uri: `file:///native-live/${id}.png`, name: `${id}.png`, size: 1, width: 1, height: 1, mimeType: 'image/png' });
        const initial: StagingSnapshot = { messages: [{ id: 'native', sessionId: 's', text: 'synthetic native draft', modeMeta: {}, status: 'failed',
            attachments: [attachment('healthy'), attachment('missing')], attachmentsExpired: true, expiredAttachmentIds: ['healthy', 'missing'] }], barriers: {} };
        const t = setup();
        t.queue.restore(initial, new Set(['file:///native-live/healthy.png']));
        const restored = t.queue.getSnapshot().messages[0];
        expect(restored.expiredAttachmentIds).toEqual(['missing']);
        expect(expiredStagedAttachments(restored).map(item => item.id)).toEqual(['missing']);
        expect(availableStagedAttachments(restored).map(item => item.id)).toEqual(['healthy']);
        t.queue.restore(initial, new Set(initial.messages[0].attachments!.map(item => item.uri)));
        expect(t.queue.getSnapshot().messages[0].attachmentsExpired).toBeUndefined();
        expect(t.queue.getSnapshot().messages[0].expiredAttachmentIds).toBeUndefined();
    });

    it('does not treat unflagged legacy native file URIs as expired browser blobs', () => {
        const initial: StagingSnapshot = { messages: [{ id: 'legacy', sessionId: 's', text: 'synthetic native draft', modeMeta: {}, status: 'queued',
            attachments: [{ id: 'legacy-file', uri: 'file:///legacy/file.png', name: 'legacy.png', size: 1, width: 1, height: 1, mimeType: 'image/png' }] }], barriers: {} };
        const t = setup(initial);
        expect(t.queue.getSnapshot().messages[0]).toMatchObject({ status: 'queued', attachmentsExpired: undefined, expiredAttachmentIds: undefined });
    });
    it.each([false, true])('releases only the interrupted message barrier after explicit recovery (sealed=%s) so a new request is schedulable', async sealed => {
        let saved: StagingSnapshot = { messages: [{ id: 'interrupted', sessionId: 's', text: 'Model context', draftText: 'Original draft',
            ...(sealed ? { transportEnvelope: 'sealed-original-transport' } : {}), modeMeta: {}, status: 'sending' }],
            barriers: { s: { turnId: 'previous', sawRunning: false, messageId: 'interrupted' }, other: { turnId: 'live', sawRunning: true, messageId: 'other-running' } } };
        const sent: string[] = [];
        const queue = createMessageStagingQueue({ load: () => saved, save: value => { saved = value; },
            session: id => id === 's' ? { connected: true, state: 'completed', turnId: 'previous', terminal: true } : undefined,
            send: async message => { sent.push(message.text); }, steer: async () => {} });
        queue.refresh();
        expect(queue.getSnapshot().messages[0]).toMatchObject({ status: 'failed', deliveryUncertain: true });
        expect(sent).toEqual([]);
        expect((await queue.take('interrupted'))?.draftText).toBe('Original draft');
        expect(queue.getSnapshot().barriers).toEqual({ other: { turnId: 'live', sawRunning: true, messageId: 'other-running' } });
        await queue.enqueue({ id: 'new-user-action', sessionId: 's', text: 'New explicit request', modeMeta: {} });
        await tick();
        expect(sent).toEqual(['New explicit request']);
    });
    it('returns the durable original draft when inert transport cleanup fails after an explicit take', async () => {
        const original = { id: 'failed', sessionId: 'old', text: 'model context', draftText: 'User original', modeMeta: {}, status: 'failed' as const, transportEnvelope: 'sealed-proof' };
        let saved: StagingSnapshot = { messages: [original], barriers: {} };
        const queue = createMessageStagingQueue({ load: () => saved, save: snapshot => { saved = snapshot; },
            session: () => undefined, send: async () => {}, steer: async () => {}, discard: async () => { throw new Error('cleanup failed'); } });
        expect(await queue.take('failed')).toMatchObject({ draftText: 'User original', transportEnvelope: 'sealed-proof' });
        expect(saved.messages).toEqual([]);
    });
    it('keeps discussion in its own read-only turn instead of steering an executing turn', async () => {
        const t = setup();
        const text = discussionMessage('clarify the goal');
        t.queue.enqueue({ id: 'discussion', sessionId: 's', text, modeMeta: { permissionMode: 'read-only', permissionModeExplicit: true } });
        expect(canSendStagedMessageNow({ text }, { connected: true, state: 'running', turnId: 'old', supportsSteer: true })).toBe(false);
        await t.queue.steer('discussion');
        await tick();
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed', terminal: true });
        await tick();
        expect(t.send).toHaveBeenCalledWith(expect.objectContaining({ modeMeta: { permissionMode: 'read-only', permissionModeExplicit: true } }), expect.any(Function));
    });

    it('does not automatically send or steer a restored browser blob attachment', async () => {
        const attachment = { id: 'file', uri: 'blob:https://example.test/expired', name: 'report.txt', size: 10, width: 0, height: 0, mimeType: 'text/plain', kind: 'file' as const };
        const snapshot: StagingSnapshot = { messages: [{ id: 'm', sessionId: 's', text: 'report', modeMeta: {}, status: 'queued', attachments: [attachment] }], barriers: {} };
        const t = setup();
        t.queue.restore(snapshot);
        expect(t.queue.getSnapshot().messages[0]).toMatchObject({ status: 'failed', attachmentsExpired: true });
        const sending = setup();
        sending.queue.restore({ ...snapshot, messages: [{ ...snapshot.messages[0], status: 'sending' }] });
        expect(sending.queue.getSnapshot().messages[0]).toMatchObject({ status: 'failed', attachmentsExpired: true, deliveryUncertain: true });
        t.update({ state: 'idle' });
        await t.queue.steer('m');
        await tick();
        expect(t.send).not.toHaveBeenCalled();
        expect(t.steer).not.toHaveBeenCalled();
    });

    it('does not advance during the cold-start queued-to-running handoff', async () => {
        const t = setup();
        t.update({ state: 'idle', turnId: undefined });
        t.add('1'); t.add('2'); t.add('3');
        await tick();
        t.update({ state: 'running' }); // CLI queue accepted 1, no native turn yet
        t.update({ state: 'idle' }); // old CLI briefly clears queuedMessages
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        expect(t.queue.getSnapshot().messages.map(m => m.id)).toEqual(['2', '3']);

        t.update({ state: 'running', turnId: 'turn-1' });
        t.add('8');
        await t.queue.steer('8');
        expect(t.steer).toHaveBeenCalledWith(expect.objectContaining({ id: '8' }), 'turn-1');
        expect(t.send).toHaveBeenCalledTimes(1);
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
        t.update({ state: 'running' }); // pending 2 still carries completed turn-1
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
        t.update({ state: 'running', turnId: 'turn-2' });
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(3);
    });

    it('allows a new user submission to retry a failed turn', async () => {
        const t = setup();
        t.update({ state: 'failed' });
        t.add('retry');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        t.add('next');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
    });

    it('releases the barrier after a cancelled turn missed while backgrounded', async () => {
        const t = setup();
        t.update({ state: 'idle' });
        t.add('a'); t.add('b');
        await tick();
        t.update({ state: 'idle', turnId: 'cancelled-new-turn', terminal: true });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('does not leave a phantom turn barrier when a failed submission is removed', async () => {
        const t = setup();
        t.send.mockRejectedValueOnce(new Error('upload failed'));
        t.add('a'); t.add('b');
        t.update({ state: 'completed' });
        await tick();
        t.queue.remove('a');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });
    it('holds messages while busy, deletes without sending, and sends one per completed turn', async () => {
        const t = setup();
        t.add('a'); t.add('b'); t.add('c');
        t.queue.remove('b');
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed' });
        await tick();
        expect(t.send.mock.calls.map(c => c[0])).toHaveLength(1);
        expect(t.queue.getSnapshot().messages.map(m => m.id)).toEqual(['c']);
        t.queue.refresh(); t.queue.refresh();
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        t.update({ state: 'running', turnId: 'a-turn' });
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
        expect(t.queue.getSnapshot().messages).toEqual([]);
    });

    it('does not let rapid consecutive sends overtake the pending first turn', async () => {
        const t = setup();
        t.update({ state: 'idle' });
        t.add('a'); t.add('b');
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        t.update({ state: 'completed', turnId: 'a-turn' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('guides the same turn without sending a new turn, then drains the remaining queue', async () => {
        const t = setup();
        t.add('a'); t.add('b');
        await t.queue.steer('b');
        expect(t.steer).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), 'old');
        expect(t.send).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages.map(m => m.id)).toEqual(['a']);
        t.update({ state: 'running' });
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
    });

    it('retains rejected guidance and never silently interrupts or starts a replacement turn', async () => {
        const t = setup();
        t.add('a'); t.add('b');
        t.steer.mockRejectedValueOnce(new Error('turn mismatch'));
        await t.queue.steer('a');
        expect(t.queue.getSnapshot().messages[0].status).toBe('failed');
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).not.toHaveBeenCalled();
    });

    it('keeps slash commands queued instead of sending them as model guidance', async () => {
        const t = setup();
        t.queue.enqueue({ id: 'command', sessionId: 's', text: '/skills', modeMeta: {} });
        await t.queue.steer('command');
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages[0].status).toBe('queued');
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        t.add('after-command');
        t.update({ state: 'completed', terminal: true, turnId: 'codex-command-new' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('keeps messages queued when an old CLI cannot steer, then sends after completion', async () => {
        const t = setup();
        t.update({ supportsSteer: false });
        t.add('a');
        await t.queue.steer('a');
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.send).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages[0].status).toBe('queued');
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
    });

    it('keeps guidance queued until a native turn ID arrives', async () => {
        const t = setup();
        t.update({ state: 'permission_required', turnId: undefined });
        t.add('a');
        await t.queue.steer('a');
        expect(t.queue.getSnapshot()).toEqual(expect.objectContaining({ barriers: {}, messages: [expect.objectContaining({ status: 'queued' })] }));
        expect(t.steer).not.toHaveBeenCalled();
        t.update({ turnId: 'active' });
        await t.queue.steer('a');
        expect(t.steer).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'active');
    });

    it('allows an old CLI failed message to be retried after the task finishes', async () => {
        const t = setup({ messages: [{ id: 'a', sessionId: 's', text: 'a', modeMeta: {}, status: 'failed' }], barriers: {} });
        t.update({ supportsSteer: false });
        await t.queue.steer('a');
        expect(t.queue.getSnapshot().messages[0].status).toBe('failed');
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed' });
        await t.queue.steer('a');
        expect(t.send).toHaveBeenCalledTimes(1);
        expect(t.queue.getSnapshot().messages).toEqual([]);
    });

    it('retains failed messages and blocks later messages until manual action', async () => {
        const t = setup();
        t.send.mockRejectedValueOnce(new Error('upload failed'));
        t.add('a'); t.add('b');
        t.update({ state: 'completed' });
        await tick();
        expect(t.queue.getSnapshot().messages[0].status).toBe('failed');
        t.queue.refresh();
        expect(t.send).toHaveBeenCalledTimes(1);
        await t.queue.steer('a');
        expect(t.send).toHaveBeenCalledTimes(2);
    });

    it('keeps the queued follow-up through worker expiry and sends it only once after recovery', async () => {
        const t = setup();
        t.update({ supportsSteer: false });
        t.add('follow-up');
        t.update({ connected: false, state: 'idle' });
        await t.queue.steer('follow-up');
        await tick();
        expect(t.send).not.toHaveBeenCalled();
        expect(t.steer).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages).toMatchObject([{ id: 'follow-up', status: 'queued' }]);
        t.update({ connected: true, state: 'running' });
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed', terminal: true });
        t.queue.refresh();
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
        expect(t.queue.getSnapshot().messages).toHaveLength(0);
    });

    it('waits through disconnection, permissions and failures', async () => {
        const t = setup();
        t.add('a');
        t.update({ connected: false, state: 'completed' });
        t.update({ connected: true, state: 'permission_required' });
        t.update({ state: 'failed' });
        expect(t.send).not.toHaveBeenCalled();
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).toHaveBeenCalledTimes(1);
    });

    it('does not automatically retry an ambiguous sending record after reload', async () => {
        const t = setup({ messages: [{ id: 'a', sessionId: 's', text: 'a', modeMeta: {}, status: 'sending' }], barriers: {} });
        t.update({ state: 'completed' });
        await tick();
        expect(t.send).not.toHaveBeenCalled();
        expect(t.queue.getSnapshot().messages[0].status).toBe('failed');
    });

    it('handles an entire fast turn occurring before send resolves', async () => {
        const t = setup();
        let accepted!: () => void;
        t.send.mockImplementationOnce(() => new Promise<void>(r => { accepted = r; }));
        t.add('a'); t.add('b');
        t.update({ state: 'completed' });
        await tick(); // The remote turn can only begin after durable sending admission.
        t.update({ state: 'running', turnId: 'a-turn' });
        t.update({ state: 'completed' });
        await tick(); accepted(); await tick();
        expect(t.send).toHaveBeenCalledTimes(2);
    });
});

// Availability is shared with the queue-row button, including manual recovery.
describe('send-now availability', () => {
    it('requires an active native turn while busy, but allows idle slash commands', () => {
        const busy: StagingSession = { connected: true, state: 'running', supportsSteer: true };
        expect(canSendStagedMessageNow({ text: 'a' }, busy)).toBe(false);
        expect(canSendStagedMessageNow({ text: 'a' }, { ...busy, turnId: 't' })).toBe(true);
        expect(canSendStagedMessageNow({ text: '/skills' }, { ...busy, turnId: 't' })).toBe(false);
        expect(canSendStagedMessageNow({ text: '/skills' }, { ...busy, state: 'idle', supportsSteer: false })).toBe(true);
        expect(canSendStagedMessageNow({ text: 'retry' }, { ...busy, state: 'failed', supportsSteer: false })).toBe(true);
        expect(canSendStagedMessageNow({ text: 'retry' }, { ...busy, state: 'idle', connected: false })).toBe(false);
    });
});

describe('prepared context payload retry identity', () => {
    it('persists the first expanded payload before steer and reuses it after an ACK-loss reload', async () => {
        let persisted: any = { messages: [], barriers: {} };
        const prepare = vi.fn(async () => ({ text: 'FIRST SOURCE SNAPSHOT', displayText: '@Earlier\nQuestion' }));
        const session = () => ({ connected: true, state: 'running' as const, turnId: 'turn', supportsSteer: true });
        const received: string[] = [];
        const steer = vi.fn(async (message: any) => {
            expect(persisted.messages[0].preparedText).toBe('FIRST SOURCE SNAPSHOT');
            received.push(message.text); throw new Error('accepted but ACK lost');
        });
        const queue = createMessageStagingQueue({ load: () => persisted, save: snapshot => { persisted = structuredClone(snapshot); }, session, prepare, send: vi.fn(), steer });
        queue.enqueue({ id: 'same-client-id', sessionId: 's', text: 'raw references', modeMeta: {} });
        await queue.steer('same-client-id');
        prepare.mockImplementation(async () => ({ text: 'CHANGED SOURCE SNAPSHOT', displayText: 'later' }));
        const restored = createMessageStagingQueue({ load: () => persisted, save: snapshot => { persisted = structuredClone(snapshot); }, session, prepare, send: vi.fn(), steer });
        await restored.steer('same-client-id');
        expect(prepare).toHaveBeenCalledOnce();
        expect(received).toEqual(['FIRST SOURCE SNAPSHOT', 'FIRST SOURCE SNAPSHOT']);
        expect(restored.getSnapshot().messages[0].text).toBe('raw references');
    });
});

it('persists the accepted film in its turn barrier until completion after transport acknowledgement', async () => {
 const t = setup();
 const fileReference = { path: '/work/film/mh.json', hash: 'hash', motion: { projectPath: '/work/film' } } as any;
 await t.queue.enqueue({ id: 'film-request', sessionId: 's', text: 'edit film', fileReference, modeMeta: {} });
 t.update({ state: 'completed', terminal: true }); await tick();
 expect(t.queue.getSnapshot().messages).toHaveLength(0);
 expect(t.queue.getSnapshot().barriers.s).toMatchObject({ motionProjectPath: '/work/film' });
 t.update({ state: 'running', turnId: 'new' }); await tick();
 expect(t.queue.getSnapshot().barriers.s).toMatchObject({ motionProjectPath: '/work/film' });
 t.update({ state: 'completed', turnId: 'new', terminal: true }); await tick();
 expect(t.queue.getSnapshot().barriers.s).toBeUndefined();
});
