import { expect, it } from 'vitest';
import type { PortableContextAttachment } from '@slopus/happy-wire';
import { frozenAttachmentDescriptor } from './frozenAttachmentDescriptor';

const item = { id: 'source/104/0', role: 'tool' as const };
const attachment: PortableContextAttachment = {
    id: `${item.id}/output-json`, sourceSessionId: 'source', ref: 'sessions/source/attachments/original.enc',
    name: 'tool-output.json', size: 10655, kind: 'file', mimeType: 'application/json', encrypted: true,
};

it.each(['input', 'output'] as const)('recognizes saved %s payloads from the existing manifest without reading bytes', field => {
    const result = frozenAttachmentDescriptor(item, { ...attachment, id: `${item.id}/${field}-json` });
    expect(result.toolPayload).toBe(field);
    expect(result).not.toHaveProperty('ref');
    expect(result).not.toHaveProperty('sourceSessionId');
});

it('keeps user files named tool-output.json as ordinary visible attachments', () => {
    expect(frozenAttachmentDescriptor({ ...item, role: 'user' }, attachment)).not.toHaveProperty('toolPayload');
    expect(frozenAttachmentDescriptor(item, { ...attachment, id: `${item.id}/attachment` })).not.toHaveProperty('toolPayload');
    expect(frozenAttachmentDescriptor(item, { ...attachment, id: 'another/104/0/output-json' })).not.toHaveProperty('toolPayload');
});

it('does not classify images or other document types as internal JSON payloads', () => {
    expect(frozenAttachmentDescriptor(item, { ...attachment, kind: 'image' })).not.toHaveProperty('toolPayload');
    expect(frozenAttachmentDescriptor(item, { ...attachment, mimeType: 'application/pdf' })).not.toHaveProperty('toolPayload');
});
