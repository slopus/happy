import { describe, expect, it } from 'vitest';
import type { DisplayItem } from '@/hooks/useGroupedMessages';
import type { UserMessageAnchor } from '@/hooks/useUserMessageAnchors';
import { conversationAnchorPreview } from './conversationAnchorPreview.web';

describe('conversationAnchorPreview', () => {
    it('extracts plain text from blockquotes, GitHub alerts, and <br> table cells', () => {
        const items: DisplayItem[] = [
            {
                type: 'message',
                message: {
                    kind: 'agent-text',
                    id: 'a1',
                    localId: null,
                    createdAt: 2,
                    text: '| Plan | Price |\n| --- | --- |\n| A | $5<br>hourly |\n\n> [!note]\n> Extra **context** here.',
                },
            } as DisplayItem,
            {
                type: 'message',
                message: {
                    kind: 'user-text',
                    id: 'u1',
                    localId: null,
                    createdAt: 1,
                    text: '> Quoted prompt',
                },
            } as DisplayItem,
        ];
        const anchor: UserMessageAnchor = {
            id: 'u1',
            ordinal: 1,
            displayIndex: 1,
            text: '> Quoted prompt',
            createdAt: 1,
        };

        expect(conversationAnchorPreview(anchor, items)).toEqual({
            prompt: 'Quoted prompt',
            reply: 'Plan Price A $5 hourly Extra context here.',
        });
    });
});
