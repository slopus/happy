import { describe, expect, it } from 'vitest';
import {
    extractSessionHistoryDependencies,
    SessionDependencyIndexBatchSchema,
    SessionDeletionPreflightRequestSchema,
    SessionDeletePlanReleaseRequestSchema,
    SessionDependencyResolveRequestSchema,
} from './sessionHistoryDependency';

const sha = 'a'.repeat(64);
const uuid = '11111111-1111-4111-8111-111111111111';

describe('extractSessionHistoryDependencies', () => {
    it('returns empty for standalone sessions and native forks without continuation links', () => {
        expect(extractSessionHistoryDependencies('s1', null)).toEqual([]);
        expect(extractSessionHistoryDependencies('s1', {})).toEqual([]);
    });

    it('records live_continuation for unsnapshotted continuations and clears on boundary', () => {
        expect(extractSessionHistoryDependencies('child', { continuationOfSessionId: 'parent' })).toEqual([
            { sourceSessionId: 'parent', kind: 'live_continuation' },
        ]);
        expect(extractSessionHistoryDependencies('child', {
            continuationOfSessionId: 'parent',
            portableContextBoundary: { id: uuid, afterSeq: 5 },
        })).toEqual([]);
    });

    it('records portable_attachments only until attachments are verified retained for the exact snapshot', () => {
        const descriptor = {
            id: uuid,
            sha256: sha,
            sourceSessionId: 's2',
            heads: [{ sessionId: 's1' }, { sessionId: 's2' }],
        };
        expect(extractSessionHistoryDependencies('child', {
            continuationOfSessionId: 's2',
            portableContext: descriptor,
        })).toEqual([
            { sourceSessionId: 's1', kind: 'portable_attachments' },
            { sourceSessionId: 's2', kind: 'portable_attachments' },
        ]);

        // Matching snapshotId + sha256 clears attachment dependencies.
        expect(extractSessionHistoryDependencies('child', {
            continuationOfSessionId: 's2',
            portableContext: descriptor,
            portableContextAttachmentsRetained: { snapshotId: uuid, sha256: sha },
        })).toEqual([]);

        // Mismatched sha256 stays protected.
        expect(extractSessionHistoryDependencies('child', {
            continuationOfSessionId: 's2',
            portableContext: descriptor,
            portableContextAttachmentsRetained: { snapshotId: uuid, sha256: 'b'.repeat(64) },
        })).toEqual([
            { sourceSessionId: 's1', kind: 'portable_attachments' },
            { sourceSessionId: 's2', kind: 'portable_attachments' },
        ]);
    });

    it('records grouped conversation segments, switches, and omits intra-plan root edges', () => {
        expect(extractSessionHistoryDependencies('seg2', {
            conversationRootSessionId: 'root',
            continuationOfSessionId: 'seg1',
            portableContext: { id: uuid, sha256: sha, sourceSessionId: 'seg1', heads: [{ sessionId: 'root' }, { sessionId: 'seg1' }] },
            portableContextAttachmentsRetained: { snapshotId: uuid, sha256: sha },
        })).toEqual([
            { sourceSessionId: 'root', kind: 'conversation_segment' },
            { sourceSessionId: 'seg1', kind: 'conversation_segment' },
        ]);

        expect(extractSessionHistoryDependencies('root', {
            conversationActiveSessionId: 'seg2',
            conversationSwitch: { id: 'sw1', sourceSessionId: 'seg2', targetSessionId: 'seg3' },
        })).toEqual([
            { sourceSessionId: 'seg2', kind: 'conversation_segment' },
            { sourceSessionId: 'seg3', kind: 'conversation_segment' },
        ]);

        expect(extractSessionHistoryDependencies('root', {
            conversationActiveSessionId: 'seg2',
            conversationDeletePlan: { sessionIds: ['seg1', 'seg2', 'root'], completedSessionIds: [], activeSessionId: 'seg2' },
        })).toEqual([]);
    });

    it('ignores self-references and invalid session IDs', () => {
        expect(extractSessionHistoryDependencies('s1', {
            continuationOfSessionId: 's1',
            conversationActiveSessionId: '../bad',
        })).toEqual([]);
    });

    it('validates request uniqueness schemas', () => {
        expect(SessionDependencyIndexBatchSchema.safeParse({
            entries: [
                { sessionId: 's1', metadataVersion: 1, dependencies: [] },
                { sessionId: 's1', metadataVersion: 2, dependencies: [] },
            ],
        }).success).toBe(false);
        expect(SessionDeletionPreflightRequestSchema.safeParse({
            deletingSessionIds: ['s1', 's1'],
        }).success).toBe(false);
        expect(SessionDependencyResolveRequestSchema.safeParse({
            dependentSessionId: 'd1', expectedMetadataVersion: 1, sourceSessionIds: ['s1', 's1'],
        }).success).toBe(false);
        expect(SessionDeletePlanReleaseRequestSchema.safeParse({
            expectedRootMetadataVersion: 1, sessionIds: ['r1', 'r1'],
        }).success).toBe(false);
    });
});
