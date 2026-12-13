import { describe, expect, it } from 'vitest';
import { getSideChatMetadata, isSideChatSession, isUnpromotedSideChat, SideChatMetadataSchema } from './sideChat';

describe('sideChat metadata schema', () => {
    it('validates minimal and promoted sideChat metadata', () => {
        const unpromoted = { version: 1, parentSessionId: 'parent-1', originTitle: 'RPC 排查', launchRequestId: 'req-123' };
        expect(SideChatMetadataSchema.safeParse(unpromoted).success).toBe(true);
        expect(isSideChatSession({ sideChat: unpromoted })).toBe(true);
        expect(isUnpromotedSideChat({ sideChat: unpromoted })).toBe(true);
        expect(isUnpromotedSideChat({ metadata: { sideChat: unpromoted } })).toBe(true);

        const preparing = { ...unpromoted, preparing: true };
        expect(SideChatMetadataSchema.safeParse(preparing).success).toBe(true);
        expect(isSideChatSession({ sideChat: preparing })).toBe(true);
        expect(isUnpromotedSideChat({ sideChat: preparing })).toBe(true);

        const promoted = { ...unpromoted, promotedAt: 1797000000000 };
        expect(SideChatMetadataSchema.safeParse(promoted).success).toBe(true);
        expect(isSideChatSession({ sideChat: promoted })).toBe(true);
        expect(isUnpromotedSideChat({ sideChat: promoted })).toBe(false);
        expect(getSideChatMetadata({ metadata: { sideChat: promoted } })).toEqual(promoted);
    });

    it('rejects malformed or missing sideChat metadata', () => {
        for (const candidate of [
            null,
            undefined,
            {},
            { sideChat: { version: 2, parentSessionId: 'p1' } },
            { sideChat: { version: 1, parentSessionId: '   ' } },
            { sideChat: { version: 1, parentSessionId: 'p1', promotedAt: 0 } },
            { sideChat: { version: 1, parentSessionId: 'p1', extra: true } },
        ]) {
            expect(isSideChatSession(candidate)).toBe(false);
            expect(isUnpromotedSideChat(candidate)).toBe(false);
        }
    });
});
