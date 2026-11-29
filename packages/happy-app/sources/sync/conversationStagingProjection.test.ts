import { describe, expect, it } from 'vitest';
import type { StagedMessage } from './messageStagingQueue';
import { canSteerProjectedStagedMessage, projectConversationStagedMessages } from './conversationStagingProjection';

const message = (sessionId: string, fields: Partial<StagedMessage> = {}): StagedMessage => ({ id: sessionId + '-draft', sessionId, text: 'original body', modeMeta: {}, status: 'failed', ...fields });

describe('committed conversation staged message display', () => {
    it('keeps root, old-source and active rows in original order without admitting foreign or cancelled candidates', () => {
        const items = ['foreign', 'root', 'cancelled-candidate', 'old-source', 'active'].map(id => message(id));
        const projected = projectConversationStagedMessages(items, 'active', ['active', 'old-source', 'root']);
        expect(projected.map(item => item.id)).toEqual(['root-draft', 'old-source-draft', 'active-draft']);
        expect(projected[1]).toBe(items[3]);
        expect(items.map(item => item.sessionId)).toEqual(['foreign', 'root', 'cancelled-candidate', 'old-source', 'active']);
    });

    it('keeps an independent route scoped to its own drafts when there is no validated chain', () => {
        const items = [message('other-root'), message('independent')];
        expect(projectConversationStagedMessages(items, 'independent')).toEqual([items[1]]);
    });

    it('retains failed/frozen source originals and attachments for existing edit/remove actions', () => {
        const attachment = { id: 'photo', uri: 'file:///original.png', name: 'original.png', width: 1, height: 1, size: 5, mimeType: 'image/png' };
        const old = message('old-source', { transportEnvelope: 'sealed-original-transport', draftText: 'user draft', attachments: [attachment] });
        const [projected] = projectConversationStagedMessages([old], 'active', ['active', 'old-source', 'root']);
        expect(projected).toBe(old);
        expect(projected.attachments?.[0]).toBe(attachment);
        expect(projected.transportEnvelope).toBe('sealed-original-transport');
        expect(projected.draftText).toBe('user draft');
    });

    it.each([
        { source: 'old-source', frozen: false, allowed: false },
        { source: 'old-source', frozen: true, allowed: false },
        { source: 'active', frozen: true, allowed: false },
        { source: 'active', frozen: false, allowed: true },
    ])('only steers a fresh current-source row ($source/frozen=$frozen)', ({ source, frozen, allowed }) => {
        expect(canSteerProjectedStagedMessage(message(source, { transportEnvelope: frozen ? 'sealed' : undefined }), 'active')).toBe(allowed);
    });
});
