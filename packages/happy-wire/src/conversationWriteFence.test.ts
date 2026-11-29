import { describe, expect, it } from 'vitest';
import { ConversationWriteGuardSchema, ConversationWriteFenceRegistrationSchema } from './conversationWriteFence';

describe('conversation write admission contract', () => {
    it('accepts only an exact root identity and nonnegative integer version', () => {
        expect(ConversationWriteGuardSchema.parse({ rootSessionId: 'root', rootMetadataVersion: 4, targetMetadataVersion: 2 })).toEqual({ rootSessionId: 'root', rootMetadataVersion: 4, targetMetadataVersion: 2 });
        for (const value of [
            { rootSessionId: '', rootMetadataVersion: 4 },
            { rootSessionId: 'root', rootMetadataVersion: -1 },
            { rootSessionId: 'root', rootMetadataVersion: 0.5 },
            { rootSessionId: 'root', rootMetadataVersion: 4, active: true },
            { rootSessionId: 'root', rootMetadataVersion: 4 },
            { rootSessionId: 'root', rootMetadataVersion: 4, targetMetadataVersion: -1 },
        ]) expect(ConversationWriteGuardSchema.safeParse(value).success).toBe(false);
    });

    it('requires exact member versions and rejects empty or duplicate enrollment', () => {
        const valid = { expectedMetadataVersion: 4, members: [{ sessionId: 'root', metadataVersion: 4 }, { sessionId: 'child', metadataVersion: 2 }] };
        expect(ConversationWriteFenceRegistrationSchema.parse(valid)).toEqual(valid);
        for (const members of [[], [{ sessionId: '', metadataVersion: 0 }], [{ sessionId: 'root', metadataVersion: -1 }], [valid.members[0], valid.members[0]]]) {
            expect(ConversationWriteFenceRegistrationSchema.safeParse({ expectedMetadataVersion: 4, members }).success).toBe(false);
        }
    });
});
