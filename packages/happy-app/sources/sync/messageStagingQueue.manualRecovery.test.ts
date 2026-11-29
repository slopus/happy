import { describe, expect, it, vi } from 'vitest';
import { canSendStagedMessageNow, createMessageStagingQueue, type StagedMessage, type StagingSnapshot } from './messageStagingQueue';
import { projectConversationStagedMessages } from './conversationStagingProjection';

const manual = (id: string) => ({
    id, sessionId: 'synthetic-source', text: `synthetic ${id}`, modeMeta: {},
    manualRecovery: { kind: 'conversation-switch' as const, rootSessionId: 'synthetic-root' },
});
const idle = { connected: true, state: 'idle' as const, supportsSteer: true, turnId: 'synthetic-prior-turn' };

describe('manual conversation-switch draft recovery', () => {
    it('durably preserves an uncertain attempt without dispatching, steering or occupying the source turn', async () => {
        let saved: StagingSnapshot | undefined;
        let release!: () => void;
        const committed = new Promise<void>(resolve => { release = resolve; });
        const send = vi.fn(), steer = vi.fn();
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [], barriers: {} }),
            save: async value => { await committed; saved = value; },
            session: () => idle, send, steer,
        });

        const preserving = queue.preserveManualRecovery(manual('attempt-a'));
        expect(queue.getSnapshot().messages).toEqual([]);
        expect(saved).toBeUndefined();
        release();
        await preserving;
        const attempt = queue.getSnapshot().messages[0];
        expect(attempt).toMatchObject({ ...manual('attempt-a'), status: 'sending', deliveryUncertain: true });
        expect((saved as StagingSnapshot | undefined)?.messages).toEqual([attempt]);
        expect(queue.getSnapshot().barriers).toEqual({});
        expect(canSendStagedMessageNow(attempt, idle)).toBe(false);
        queue.refresh();
        await queue.steer(attempt.id);
        expect(send).not.toHaveBeenCalled();
        expect(steer).not.toHaveBeenCalled();
        expect(queue.getSnapshot().barriers).toEqual({});
    });

    it.each(['queued', 'sending', 'failed'] as const)('restores a saved %s manual attempt as failed and never automatically replays it', async status => {
        const send = vi.fn(), steer = vi.fn();
        const restored: StagingSnapshot = { messages: [{ ...manual('reload'), status, deliveryUncertain: true }], barriers: {} };
        const queue = createMessageStagingQueue({ load: () => restored, save: () => {}, session: () => idle, send, steer });
        expect(queue.getSnapshot().messages[0]).toMatchObject({ status: 'failed', deliveryUncertain: true, manualRecovery: manual('reload').manualRecovery });
        queue.refresh();
        await queue.steer('reload');
        queue.restore(restored);
        queue.refresh();
        expect(queue.getSnapshot().messages[0].status).toBe('failed');
        expect(send).not.toHaveBeenCalled();
        expect(steer).not.toHaveBeenCalled();
        expect(queue.getSnapshot().barriers).toEqual({});
    });

    it('settles only its own manual attempt and cannot retire an ordinary staged message', async () => {
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [], barriers: {} }), save: () => {},
            session: () => undefined, send: vi.fn(), steer: vi.fn(),
        });
        await queue.preserveManualRecovery(manual('winner'));
        await queue.preserveManualRecovery(manual('loser'));
        await queue.enqueue({ id: 'ordinary', sessionId: 'synthetic-source', text: 'synthetic ordinary draft', modeMeta: {} });
        await queue.settleManualRecovery('ordinary', true);
        await queue.settleManualRecovery('unknown-attempt', true);
        expect(queue.getSnapshot().messages.map(message => message.id)).toEqual(['winner', 'loser', 'ordinary']);

        await queue.settleManualRecovery('winner', true);
        await queue.settleManualRecovery('loser', false);
        expect(queue.getSnapshot().messages.map(message => message.id)).toEqual(['loser', 'ordinary']);
        expect(queue.getSnapshot().messages[0]).toMatchObject({ status: 'failed', deliveryUncertain: true });
        expect(queue.getSnapshot().messages[1]).toMatchObject({ id: 'ordinary', status: 'queued' });
        expect(queue.getSnapshot().barriers).toEqual({});
    });

    it('does not let an inert recovery entry block a later ordinary submission to an idle source', async () => {
        const send = vi.fn(async (_message: StagedMessage) => {}), steer = vi.fn();
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [], barriers: {} }), save: () => {}, session: () => idle, send, steer,
        });
        await queue.preserveManualRecovery(manual('inert-recovery'));
        await queue.enqueue({ id: 'ordinary', sessionId: 'synthetic-source', text: 'synthetic later request', modeMeta: {} });
        await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(queue.getSnapshot().messages.map(message => message.id)).toEqual(['inert-recovery']));
        expect(send.mock.calls[0][0].id).toBe('ordinary');
        expect(steer).not.toHaveBeenCalled();
    });

    it('does not admit or publish a manual recovery when its durable save fails', async () => {
        const send = vi.fn(), steer = vi.fn(), listener = vi.fn();
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [], barriers: {} }), save: async () => { throw new Error('synthetic quota failure'); },
            session: () => idle, send, steer,
        });
        queue.subscribe(listener);
        await expect(Promise.resolve().then(() => queue.preserveManualRecovery(manual('not-admitted')))).rejects.toThrow('synthetic quota failure');
        expect(queue.getSnapshot()).toEqual({ messages: [], barriers: {} });
        expect(listener).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(steer).not.toHaveBeenCalled();
    });

    it('copies a failed recovery synchronously without taking or modifying its durable original', async () => {
        let saved: StagingSnapshot = { messages: [], barriers: {} };
        const queue = createMessageStagingQueue({ load: () => saved, save: value => { saved = value; },
            session: () => undefined, send: vi.fn(), steer: vi.fn() });
        await queue.preserveManualRecovery({ ...manual('editable'), draftText: '  synthetic original\n',
            fileReference: { path: '/synthetic/file.md', hash: 'synthetic-hash', artifact: {
                workspaceId: 'synthetic-workspace', artifactId: 'synthetic-artifact', expectedRevision: 'synthetic-revision',
            } },
            attachments: [{ id: 'synthetic-image', uri: 'file:///synthetic/image.png', name: 'synthetic.png', width: 1, height: 1, size: 1, mimeType: 'image/png' }] });
        expect(queue.copyManualRecovery('editable')).toBeUndefined();
        await queue.settleManualRecovery('editable', false);
        const before = JSON.stringify(saved), copied = queue.copyManualRecovery('editable');
        expect(copied).toMatchObject({ id: 'editable', draftText: '  synthetic original\n', status: 'failed' });
        expect(copied).not.toBe(queue.getSnapshot().messages[0]);
        copied!.text = 'synthetic editor change';
        copied!.fileReference!.artifact!.expectedRevision = 'synthetic editor revision';
        copied!.attachments![0].name = 'synthetic editor image.png';
        expect(await queue.take('editable')).toBeUndefined();
        expect(JSON.stringify(saved)).toBe(before);
        expect(queue.getSnapshot().messages[0].draftText).toBe('  synthetic original\n');
        expect(queue.getSnapshot().messages[0].fileReference!.artifact!.expectedRevision).toBe('synthetic-revision');
        expect(queue.getSnapshot().messages[0].attachments![0].name).toBe('synthetic.png');
    });

    it('keeps a durable accepted marker monotonic, hidden and unavailable for copy or take after a late failure and reload', async () => {
        let saved: StagingSnapshot = { messages: [], barriers: {} };
        const send = vi.fn(), steer = vi.fn();
        const deps = { load: () => saved, save: (value: StagingSnapshot) => { saved = value; }, session: () => idle, send, steer };
        const queue = createMessageStagingQueue(deps);
        await queue.preserveManualRecovery(manual('acknowledged'));
        await queue.settleManualRecovery('acknowledged', false);
        await queue.acknowledgeManualRecovery('acknowledged');
        await queue.settleManualRecovery('acknowledged', false);
        expect(saved.messages[0].manualRecovery?.accepted).toBe(true);
        const reloaded = createMessageStagingQueue(deps);
        const restored = reloaded.getSnapshot().messages[0];
        expect(restored.manualRecovery?.accepted).toBe(true);
        expect(projectConversationStagedMessages([restored], 'synthetic-source', ['synthetic-root'])).toEqual([]);
        expect(reloaded.copyManualRecovery('acknowledged')).toBeUndefined();
        expect(await reloaded.take('acknowledged')).toBeUndefined();
        expect(canSendStagedMessageNow(restored, idle)).toBe(false);
        reloaded.refresh(); await reloaded.steer('acknowledged');
        expect(send).not.toHaveBeenCalled(); expect(steer).not.toHaveBeenCalled();
    });

    it('does not downgrade an observed ACK when writing its marker fails or a late failure write follows', async () => {
        let failWrites = false;
        const queue = createMessageStagingQueue({
            load: () => ({ messages: [], barriers: {} }),
            save: async () => { if (failWrites) throw new Error('synthetic ACK marker quota'); },
            session: () => idle, send: vi.fn(), steer: vi.fn(),
        });
        await queue.preserveManualRecovery(manual('acknowledged'));
        await queue.settleManualRecovery('acknowledged', false);
        failWrites = true;
        await expect(Promise.resolve().then(() => queue.acknowledgeManualRecovery('acknowledged'))).rejects.toThrow('synthetic ACK marker quota');
        await expect(Promise.resolve().then(() => queue.settleManualRecovery('acknowledged', false))).rejects.toThrow('synthetic ACK marker quota');
        expect(queue.getSnapshot().messages[0].manualRecovery?.accepted).toBe(true);
        expect(queue.copyManualRecovery('acknowledged')).toBeUndefined();
        expect(projectConversationStagedMessages(queue.getSnapshot().messages, 'synthetic-source', ['synthetic-root'])).toEqual([]);
        failWrites = false;
        await queue.settleManualRecovery('acknowledged', false);
        expect(queue.getSnapshot().messages[0].manualRecovery?.accepted).toBe(true);
        expect(await queue.take('acknowledged')).toBeUndefined();
    });
});
