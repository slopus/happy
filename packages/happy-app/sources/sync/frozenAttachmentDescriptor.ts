import type { PortableContextAttachment, PortableContextItem } from '@slopus/happy-wire';

export type FrozenAttachmentDescriptor = Pick<PortableContextAttachment, 'id' | 'name' | 'size' | 'kind' | 'mimeType'> & {
    toolPayload?: 'input' | 'output';
};

/** Classify saved tool originals by their manifest identity, never by a user-controlled filename. */
export function frozenAttachmentDescriptor(item: Pick<PortableContextItem, 'id' | 'role'>,
    attachment: PortableContextAttachment): FrozenAttachmentDescriptor {
    const { id, name, size, kind, mimeType } = attachment;
    const toolPayload = item.role === 'tool' && kind === 'file' && mimeType === 'application/json'
        ? id === `${item.id}/input-json` ? 'input' : id === `${item.id}/output-json` ? 'output' : undefined
        : undefined;
    return { id, name, size, kind, mimeType, ...(toolPayload ? { toolPayload } : {}) };
}
