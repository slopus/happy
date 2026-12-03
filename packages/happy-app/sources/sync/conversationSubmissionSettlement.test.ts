import { describe, expect, it, vi } from 'vitest';
import { portableNativeSourceIdentity } from '@slopus/happy-wire';
import type { ConversationSubmissionJob } from './conversationSubmissionQueue';
import type { Metadata } from './storageTypes';
import { settleDeliveredConversationSubmission } from './conversationSubmissionSettlement';

function fixture() {
    const record = { rootId: 'root', sourceId: 'root', targetId: 'target-a', requestId: '5aa214c3-9bd6-435a-9e22-5a7107d13dad' };
    const root = { path: '/project', machineId: 'machine', host: 'host', flavor: 'codex', conversationActiveSessionId: 'target-a' } as Metadata;
    const target = { ...root, conversationActiveSessionId: undefined, conversationRootSessionId: 'root', continuationOfSessionId: 'root',
        portableContext: { version: 1, id: '4e4c22ca-7d5c-4cc1-bc40-8f291ffdf01c', sha256: 'a'.repeat(64), rootSessionId: 'root', sourceSessionId: 'root', heads: [] } } as Metadata;
    const job: ConversationSubmissionJob = { version: 1, id: record.requestId, rootId: 'root', sourceId: 'root', recoveryId: 'first',
        args: { machineId: 'machine', path: '/project', agent: 'codex', prompt: 'first', worktreeKey: null },
        request: { action: 'enqueue', record, transportEnvelope: 'sealed', localIds: ['first-id'],
            configuration: { agent: 'codex', permissionMode: 'read-only' }, contextId: target.portableContext!.id,
            contextSha256: target.portableContext!.sha256, expectedWorkerPid: 123,
            liveContextSources: [{ sessionId: 'root', throughSeq: 5, afterSeq: 0, identity: portableNativeSourceIdentity(root) }] },
        remote: { ...record, localIds: ['first-id'], status: 'completed', revision: 5, updatedAt: 5, deliveryConfirmed: true },
        status: 'completed', followers: [{ recoveryId: 'second', modeMeta: { model: 'second-model', permissionMode: 'read-only' } }] };
    const deps = { acknowledgeFirst: vi.fn(async () => {}), scope: vi.fn(async () => ({ root, target })),
        promote: vi.fn(async (_id: string, _mode: any) => {}), fail: vi.fn(async (_id: string) => {}) };
    return { root, target, job, deps };
}
describe('settling delivered inputs separately from following local input', () => {
    it('promotes each saved following input only under the still-current target context', async () => {
        const f = fixture(); await settleDeliveredConversationSubmission(f.job, f.deps);
        expect(f.deps.acknowledgeFirst).toHaveBeenCalledOnce();
        expect(f.deps.promote).toHaveBeenCalledExactlyOnceWith('second', f.job.followers[0].modeMeta);
        expect(f.deps.fail).not.toHaveBeenCalled();
    });
    it.each(['later-target', 'pending-switch', 'root-archive', 'root-clear', 'target-clear', 'missing-scope'])(
        'settles the delivered first input and preserves followers as recoverable after %s', async change => {
            const f = fixture();
            if (change === 'later-target') f.root.conversationActiveSessionId = 'target-b';
            if (change === 'pending-switch') f.root.conversationSwitch = { id: 'later', sourceSessionId: 'target-a' };
            if (change === 'root-archive') f.root.lifecycleState = 'archived';
            if (change === 'root-clear') f.root.portableContextBoundary = { id: '127ad788-79dc-4a70-bd07-a50e3bb75766', afterSeq: 99 };
            if (change === 'target-clear') f.target.portableContextBoundary = { id: '127ad788-79dc-4a70-bd07-a50e3bb75766', afterSeq: 99 };
            if (change === 'missing-scope') f.deps.scope.mockRejectedValueOnce(new Error('unavailable'));
            await settleDeliveredConversationSubmission(f.job, f.deps);
            expect(f.deps.acknowledgeFirst).toHaveBeenCalledOnce();
            expect(f.deps.promote).not.toHaveBeenCalled(); expect(f.deps.fail).toHaveBeenCalledExactlyOnceWith('second');
        },
    );
    it('does not retain the pending lease of a delivered input with no followers when authority moved or became unreadable', async () => {
        const f = fixture(); f.job.followers = []; f.deps.scope.mockRejectedValue(new Error('source removed'));
        await settleDeliveredConversationSubmission(f.job, f.deps);
        expect(f.deps.acknowledgeFirst).toHaveBeenCalledOnce(); expect(f.deps.scope).not.toHaveBeenCalled();
    });
    it('never treats an acceptance ACK or another request receipt as actual first-message delivery', async () => {
        const f = fixture(); f.job.remote!.deliveryConfirmed = false;
        await expect(settleDeliveredConversationSubmission(f.job, f.deps)).rejects.toThrow('proof');
        f.job.remote!.deliveryConfirmed = true; f.job.remote!.localIds = ['other-input'];
        await expect(settleDeliveredConversationSubmission(f.job, f.deps)).rejects.toThrow('proof');
        expect(f.deps.acknowledgeFirst).not.toHaveBeenCalled(); expect(f.deps.promote).not.toHaveBeenCalled();
    });
});
