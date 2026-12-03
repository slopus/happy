import { describe, expect, it } from 'vitest';
import { ToolPayloadBlobRefSchema } from './toolPayload';
import { sessionToolCallEndEventSchema, sessionToolCallStartEventSchema } from './sessionProtocol';

const ref = { version: 1, encoding: 'json', ref: 'sessions/s/attachments/tool.enc', byteLength: 12000, sha256: 'a'.repeat(64) };
describe('encrypted tool payload references', () => {
    it('retains optional references on tool events without changing required legacy fields', () => {
        expect(sessionToolCallStartEventSchema.parse({ t: 'tool-call-start', call: 'c', name: 'Bash', title: 'run', description: 'run', args: { command: 'ls' }, argsBlob: ref }).argsBlob).toEqual(ref);
        expect(sessionToolCallEndEventSchema.parse({ t: 'tool-call-end', call: 'c', output: 'preview', outputBlob: ref }).outputBlob).toEqual(ref);
        expect(sessionToolCallEndEventSchema.parse({ t: 'tool-call-end', call: 'old' })).toEqual({ t: 'tool-call-end', call: 'old' });
    });
    it.each([{ byteLength: 0 }, { byteLength: 50 * 1024 * 1024 + 1 }, { version: 2 }, { sha256: 'not-a-hash' }, { encoding: 'text' }, { ref: '' }])('rejects invalid blob data %j', patch => {
        expect(ToolPayloadBlobRefSchema.safeParse({ ...ref, ...patch }).success).toBe(false);
        expect(sessionToolCallEndEventSchema.parse({ t: 'tool-call-end', call: 'c', output: 'preview', outputBlob: { ...ref, ...patch } }).outputBlob).toBeUndefined();
    });
});
