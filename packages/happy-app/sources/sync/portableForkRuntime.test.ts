import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PortableContextArchive, PortableContextDescriptor } from '@slopus/happy-wire';
import type { Message } from './typesMessage';
import {
    awaitPendingPortableFork,
    awaitPendingPortableForksForSources,
    buildInstantForkPreviewMessages,
    clearCommittedForkArchive,
    clearPortableForkRuntime,
    consumeCommittedForkArchive,
    getPendingPortableFork,
    hasActivePendingPortableForkForSources,
    hasCommittedForkArchive,
    registerPendingPortableFork,
    resetPortableForkRuntime,
    seedCommittedForkArchive,
    subscribePendingPortableForks,
} from './portableForkRuntime';

afterEach(() => {
    resetPortableForkRuntime();
});

function makeDescriptor(id = 'snap-1', sourceSessionId = 'source', sha256 = 'a'.repeat(64)): PortableContextDescriptor {
    return {
        version: 1,
        id,
        sha256,
        rootSessionId: sourceSessionId,
        sourceSessionId,
        heads: [{ sessionId: sourceSessionId, afterSeq: 0, throughSeq: 3 }],
    };
}

function makeArchive(id = 'snap-1', sourceSessionId = 'source'): PortableContextArchive {
    return {
        snapshot: {
            version: 1,
            id,
            rootSessionId: sourceSessionId,
            sourceSessionId,
            heads: [{ sessionId: sourceSessionId, afterSeq: 0, throughSeq: 3 }],
            items: [{ id: `${sourceSessionId}/1/0`, sourceSessionId, seq: 1, role: 'user', text: 'hello' }],
        },
        blobKeys: {},
    };
}

describe('portableForkRuntime', () => {
    it('tracks preparing -> completed lifecycle with stable snapshots and notifies subscribers', async () => {
        let resolveAttempt!: () => void;
        const listener = vi.fn();
        const unsubscribe = subscribePendingPortableForks(listener);
        const snap = registerPendingPortableFork({
            targetSessionId: 'target',
            sourceSessionId: 'source',
            sourceLineageIds: ['root', 'source'],
            agent: 'antigravity',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: () => new Promise<void>(resolve => { resolveAttempt = resolve; }),
        });
        expect(snap.status).toBe('preparing');
        expect(getPendingPortableFork('target')).toBe(snap);
        expect(listener).toHaveBeenCalledTimes(1);

        const wait = awaitPendingPortableFork('target');
        resolveAttempt();
        await wait;
        expect(getPendingPortableFork('target')).toBeNull();
        expect(listener).toHaveBeenCalledTimes(2);
        unsubscribe();
    });

    it('fails closed on background error and retries in-place without concurrent duplicate attempts', async () => {
        let attemptCount = 0;
        let resolveSecond!: () => void;
        registerPendingPortableFork({
            targetSessionId: 'target',
            sourceSessionId: 'source',
            sourceLineageIds: ['source'],
            agent: 'gemini',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: async (_isAttemptCurrent, attempt) => {
                attemptCount = attempt;
                if (attempt === 1) throw new Error('temporary-network-error');
                await new Promise<void>(resolve => { resolveSecond = resolve; });
            },
        });
        await expect(awaitPendingPortableFork('target')).rejects.toThrow('temporary-network-error');
        const failed = getPendingPortableFork('target');
        expect(failed?.status).toBe('failed');
        expect(failed?.errorMessage).toBe('temporary-network-error');

        const firstRetry = failed!.retry();
        const duplicateRetry = getPendingPortableFork('target')!.retry();
        expect(attemptCount).toBe(2);
        expect(getPendingPortableFork('target')?.status).toBe('preparing');
        const sendWait = awaitPendingPortableFork('target');
        resolveSecond();
        await Promise.all([firstRetry, duplicateRetry, sendWait]);
        expect(attemptCount).toBe(2);
        expect(getPendingPortableFork('target')).toBeNull();
    });

    it('drains in-flight forks reading from deleting sources and ignores targets in the same delete batch', async () => {
        let resolveSourceFork!: () => void;
        registerPendingPortableFork({
            targetSessionId: 'target-1',
            sourceSessionId: 'source',
            sourceLineageIds: ['ancestor', 'source'],
            agent: 'antigravity',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: () => new Promise<void>(resolve => { resolveSourceFork = resolve; }),
        });
        expect(hasActivePendingPortableForkForSources(new Set(['ancestor']))).toBe(true);
        expect(hasActivePendingPortableForkForSources(new Set(['ancestor', 'target-1']))).toBe(false);
        expect(hasActivePendingPortableForkForSources(new Set(['unrelated']))).toBe(false);

        let drained = false;
        const drain = awaitPendingPortableForksForSources(new Set(['ancestor'])).then(() => { drained = true; });
        await Promise.resolve();
        expect(drained).toBe(false);
        resolveSourceFork();
        await drain;
        expect(drained).toBe(true);
        expect(hasActivePendingPortableForkForSources(new Set(['ancestor']))).toBe(false);
    });

    it('enforces one-shot, owner-scoped, descriptor-matched UI handoff with bounded eviction', () => {
        const ownerA = { id: 'a' };
        const ownerB = { id: 'b' };
        let current = true;
        const descriptor = makeDescriptor('snap-1', 'source', 'a'.repeat(64));
        const archive = makeArchive('snap-1', 'source');

        seedCommittedForkArchive({
            targetSessionId: 'target',
            descriptor,
            archive,
            owner: ownerA,
            isCurrent: () => current,
        });
        expect(hasCommittedForkArchive({ targetSessionId: 'target', descriptor, sourceSessionId: 'source', owner: ownerA })).toBe(true);
        expect(hasCommittedForkArchive({ targetSessionId: 'target', descriptor, sourceSessionId: 'source', owner: ownerB })).toBe(false);
        expect(hasCommittedForkArchive({ targetSessionId: 'target', descriptor: makeDescriptor('snap-1', 'source', 'b'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(false);

        expect(consumeCommittedForkArchive({ targetSessionId: 'target', descriptor, sourceSessionId: 'source', owner: ownerA })).toBe(archive);
        // Strictly one-shot: second consume must miss.
        expect(consumeCommittedForkArchive({ targetSessionId: 'target', descriptor, sourceSessionId: 'source', owner: ownerA })).toBeNull();

        // Owner invalidation rejects consumption and evicts entry.
        seedCommittedForkArchive({
            targetSessionId: 'target',
            descriptor,
            archive,
            owner: ownerA,
            isCurrent: () => current,
        });
        current = false;
        expect(consumeCommittedForkArchive({ targetSessionId: 'target', descriptor, sourceSessionId: 'source', owner: ownerA })).toBeNull();
        current = true;

        // Clear by target/snapshotId and bounded FIFO eviction (max 4).
        for (let i = 1; i <= 5; i++) {
            const d = makeDescriptor(`snap-${i}`, 'source', String(i).repeat(64));
            seedCommittedForkArchive({
                targetSessionId: `t-${i}`,
                descriptor: d,
                archive: makeArchive(`snap-${i}`, 'source'),
                owner: ownerA,
                isCurrent: () => true,
            });
        }
        expect(hasCommittedForkArchive({ targetSessionId: 't-1', descriptor: makeDescriptor('snap-1', 'source', '1'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(false);
        expect(hasCommittedForkArchive({ targetSessionId: 't-5', descriptor: makeDescriptor('snap-5', 'source', '5'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(true);

        clearCommittedForkArchive('t-5', 'wrong-snap');
        expect(hasCommittedForkArchive({ targetSessionId: 't-5', descriptor: makeDescriptor('snap-5', 'source', '5'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(true);
        clearCommittedForkArchive('t-5', 'snap-5');
        expect(hasCommittedForkArchive({ targetSessionId: 't-5', descriptor: makeDescriptor('snap-5', 'source', '5'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(false);
        clearPortableForkRuntime('t-4');
        expect(hasCommittedForkArchive({ targetSessionId: 't-4', descriptor: makeDescriptor('snap-4', 'source', '4'.repeat(64)), sourceSessionId: 'source', owner: ownerA })).toBe(false);
    });

    it('builds sanitized read-only preview messages respecting fork boundaries without leaking later messages', () => {
        const newestFirst: Message[] = [
            { kind: 'agent-text', id: 'm-local', localId: 'l-1', createdAt: 60, text: 'UNACKED_LOCAL' },
            { kind: 'agent-text', id: 'm-5', localId: null, createdAt: 50, text: 'MUST_NOT_LEAK' },
            { kind: 'user-text', id: 'm-4', localId: null, createdAt: 40, text: 'Later question' },
            { kind: 'agent-text', id: 'm-3', localId: null, createdAt: 30, text: 'Selected reply', asyncQuestion: { id: 'q1', questions: [] } },
            { kind: 'tool-call', id: 'm-tool', localId: null, createdAt: 25, tool: { name: 'Bash', state: 'running', input: {}, createdAt: 25, startedAt: 25, completedAt: null, description: null }, children: [] },
            { kind: 'agent-text', id: 'm-think', localId: null, createdAt: 20, text: 'private thought', isThinking: true },
            { kind: 'user-text', id: 'm-1', localId: null, createdAt: 10, text: 'wire prompt', displayText: 'Clean user prompt' },
        ];
        const seqs: Record<string, number | null> = { 'm-1': 1, 'm-think': 2, 'm-tool': 2, 'm-3': 3, 'm-4': 4, 'm-5': 5, 'm-local': null };
        const blockKeys: Record<string, string | null> = { 'm-1': 'text:0', 'm-3': 'text:0', 'm-4': 'text:0', 'm-5': 'text:0' };

        const cutAtReply = buildInstantForkPreviewMessages(
            newestFirst,
            { sessionId: 'source', seq: 3, blockKey: 'text:0' },
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
        );
        expect(cutAtReply.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'Selected reply',
            'Clean user prompt',
        ]);
        expect(cutAtReply.every(m => m.id.startsWith('pending-fork:'))).toBe(true);
        expect((cutAtReply[0] as any).asyncQuestion).toBeUndefined();

        // Cutting at user message seq:1 with retainSelectedTurn keeps turn reply m-3, excludes m-4/m-5/m-local.
        const cutAtUserTurn = buildInstantForkPreviewMessages(
            newestFirst,
            { sessionId: 'source', seq: 1, blockKey: null },
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
        );
        expect(cutAtUserTurn.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'Selected reply',
            'Clean user prompt',
        ]);

        // Cutting at user message with retainSelectedTurn: false excludes the reply too.
        const cutUserOnly = buildInstantForkPreviewMessages(
            newestFirst,
            { sessionId: 'source', seq: 1, blockKey: 'text:0', retainSelectedTurn: false },
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
        );
        expect(cutUserOnly.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'Clean user prompt',
        ]);

        // Fallback when boundary is older than loaded window: never leaks messages after boundary.seq.
        const olderBoundary = buildInstantForkPreviewMessages(
            newestFirst,
            { sessionId: 'source', seq: 2, blockKey: null },
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
        );
        expect(olderBoundary.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'Clean user prompt',
        ]);

        // Full-session preview excludes unacknowledged local messages and cleared pre-boundary history.
        const afterClear = buildInstantForkPreviewMessages(
            newestFirst,
            undefined,
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
            2,
        );
        expect(afterClear.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'MUST_NOT_LEAK',
            'Later question',
            'Selected reply',
        ]);

        // Fallback with an unlocated blockKey strictly excludes messages at boundary.seq.
        const unlocatedBlockKey = buildInstantForkPreviewMessages(
            newestFirst,
            { sessionId: 'source', seq: 3, blockKey: 'text:9' },
            id => seqs[id] ?? null,
            id => blockKeys[id] ?? null,
        );
        expect(unlocatedBlockKey.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
            'Clean user prompt',
        ]);
    });

    it('fails closed for incomplete lineage during deletion checks, handles malformed heads, and throws on failed retry', async () => {
        let resolveAttempt!: () => void;
        registerPendingPortableFork({
            targetSessionId: 'target-incomplete',
            sourceSessionId: 'source',
            sourceLineageIds: ['source'],
            lineageIncomplete: true,
            agent: 'antigravity',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: () => new Promise<void>(resolve => { resolveAttempt = resolve; }),
        });
        expect(hasActivePendingPortableForkForSources(new Set(['any-other-ancestor']))).toBe(true);
        expect(hasActivePendingPortableForkForSources(new Set(['target-incomplete']))).toBe(false);
        resolveAttempt();
        await awaitPendingPortableFork('target-incomplete');

        // Malformed descriptor heads must not throw during synchronous render peek.
        const descriptor = makeDescriptor('snap-1', 'source', 'a'.repeat(64));
        seedCommittedForkArchive({
            targetSessionId: 'target',
            descriptor,
            archive: makeArchive('snap-1', 'source'),
            owner: 'o',
            isCurrent: () => true,
        });
        expect(hasCommittedForkArchive({
            targetSessionId: 'target',
            descriptor: { ...descriptor, heads: undefined as any },
            sourceSessionId: 'source',
            owner: 'o',
        })).toBe(false);

        // Retry surfaces failure error to callers.
        registerPendingPortableFork({
            targetSessionId: 'target-fail',
            sourceSessionId: 'source',
            sourceLineageIds: ['source'],
            agent: 'gemini',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: async () => { throw new Error('still-broken'); },
        });
        await expect(awaitPendingPortableFork('target-fail')).rejects.toThrow('still-broken');
        await expect(getPendingPortableFork('target-fail')!.retry()).rejects.toThrow('still-broken');
    });
});
