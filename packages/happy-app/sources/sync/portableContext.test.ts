import { describe, expect, it } from 'vitest';
import { createToolPayloadPreparer } from '../../../happy-cli/src/api/toolPayload';
import type { PortableContextArchive, PortableContextItem, PortableContextSnapshot } from '@slopus/happy-wire';
import type { DecryptedMessage } from './storageTypes';
import { assertPortableContextSourceScope, buildPortableContextPreview, portableItemsFromRows, truncatePortableForkArchive } from './portableContext';

const row = (seq: number, content: any): DecryptedMessage => ({ id: `wire-${seq}`, localId: null, createdAt: seq, seq, content });
const acp = (type: string, data: object) => ({ role: 'agent', content: { type: 'acp', provider: 'opencode', data: { type, ...data } } });
const snapshot = (items: PortableContextSnapshot['items']): PortableContextSnapshot => ({ version: 1,
    id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706', rootSessionId: 'root', sourceSessionId: 'root',
    heads: [{ sessionId: 'root', throughSeq: 100, afterSeq: 0 }], items });

describe('portable source history', () => {
    it('preserves failed and interrupted root turns and explicit runtime failure notices as history', () => {
        const protocol = (status: string, extra: object = {}) => ({ role: 'session', content: { type: 'session', data: {
            id: 'end', time: 1, role: 'agent', turn: 'root-turn', ...extra, ev: { t: 'turn-end', status },
        } } });
        const items = portableItemsFromRows('root', [row(1, protocol('failed')), row(2, protocol('cancelled')),
            row(3, { role: 'agent', content: { type: 'event', id: 'failure', data: { type: 'message', message: 'Process exited unexpectedly' } } }),
            row(4, { role: 'agent', content: { type: 'event', id: 'interrupt', data: { type: 'message', message: 'Aborted by user' } } }),
            row(5, acp('turn_aborted', { id: 'legacy-interrupt' })),
        ]);
        expect(items).toHaveLength(5);
        expect(items.every(item => item.role === 'event')).toBe(true);
        expect(items[0].text).toContain('status failed');
        expect(items[1].text).toContain('status cancelled');
        expect(items[2].text).toContain('Process exited unexpectedly');
        expect(items[3].text).toContain('Aborted by user');
        expect(items[4].text).toContain('interrupted');
    });

    it('ignores ordinary ready, successful completion, usage and child terminal signals', () => {
        const protocol = (status: string, extra: object = {}) => ({ role: 'session', content: { type: 'session', data: {
            id: 'end', time: 1, role: 'agent', turn: 'turn', ...extra, ev: { t: 'turn-end', status },
        } } });
        const items = portableItemsFromRows('root', [row(1, protocol('completed')),
            row(2, protocol('failed', { subagent: 'a'.repeat(24) })),
            row(3, { role: 'agent', content: { type: 'event', id: 'ready', data: { type: 'ready' } } }),
            row(4, { role: 'agent', content: { type: 'event', id: 'notice', data: { type: 'message', message: 'Compaction completed' } } }),
            row(5, acp('token_count', { total: 42 })),
        ]);
        expect(items).toEqual([]);
    });
    it('preserves large user and tool output verbatim, including late offsets beyond the old handoff cap', () => {
        const user = 'starting goal\n' + '中'.repeat(30000) + '\nEARLY_TAIL';
        const output = 'command evidence\n' + 'x'.repeat(90000) + '\nEXIT=17 LATE_RESULT';
        const items = portableItemsFromRows('root', [
            row(1, { role: 'user', content: { type: 'text', text: user } }),
            row(2, acp('tool-call', { id: 'c', callId: 'c', name: 'Bash', input: { cmd: 'fixture-command' } })),
            row(3, acp('tool-result', { id: 'r', callId: 'c', output, isError: true })),
        ]);
        expect(items[0].text).toBe(user);
        expect(items[1].text).toContain('fixture-command');
        expect(items[2].text).toContain(output);
        expect(items[2].text).toContain('failed');
        const preview = buildPortableContextPreview(snapshot(items));
        expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(64000);
        expect(preview).toContain('omitted from this import: 2');
        expect(preview).not.toContain('EARLY_TAIL');
        expect(preview).toContain('thread_read');
        expect(items[0].text).toContain('EARLY_TAIL');
    });

    it('keeps command result, exit code, plan and file change as historical data', () => {
        const items = portableItemsFromRows('root', [
            row(1, acp('tool-call', { id: 'p', callId: 'p', name: 'update_plan', input: { plan: ['fix parser'] } })),
            row(2, acp('tool-result', { id: 'r', callId: 'c', output: { stdout: 'already done', exitCode: 7 }, isError: true })),
            row(3, acp('file-edit', { id: 'e', filePath: '/work/parser.ts', description: 'fixed empty rows', diff: '+filter(Boolean)' })),
        ]);
        expect(items.map(item => item.text).join('\n')).toContain('exitCode');
        expect(items.map(item => item.text).join('\n')).toContain('/work/parser.ts');
        expect(items.map(item => item.text).join('\n')).toContain('update_plan');
        expect(items.every(item => item.role === 'tool')).toBe(true);
    });

    it('keeps an absent persisted result body and its status unknown without assigning a sender cause', () => {
        const items = portableItemsFromRows('root', [row(1, { role: 'session', content: { type: 'session', data: {
            id: 'missing-result', time: 1, role: 'agent', turn: 'root-turn', ev: { t: 'tool-call-end', call: 'missing-call' },
        } } })]);
        expect(items).toHaveLength(1);
        expect(items[0].text).toContain('Historical tool result for missing-call (unknown)');
        expect(items[0].text).toContain('result body is absent from the persisted source record');
        expect(items[0].text).not.toMatch(/older|completed/i);
        expect(items[0]).toMatchObject({ nativeToolCallId: 'missing-call', nativeResultMissing: true });
    });

    it.each(['completed', 'failed', 'cancelled'] as const)('retains explicit %s status when the result body is absent', status => {
        const items = portableItemsFromRows('root', [row(1, { role: 'session', content: { type: 'session', data: {
            id: 'explicit-result', time: 1, role: 'agent', turn: 'root-turn',
            ev: { t: 'tool-call-end', call: 'explicit-call', status },
        } } })]);
        expect(items[0].text).toContain(`Historical tool result for explicit-call (${status})`);
        expect(items[0].nativeResultMissing).toBe(true);
    });

    it.each([
        { output: '', suffix: '\n' },
        { output: null, suffix: '\nnull' },
        { output: [], suffix: '\n[]' },
    ])('keeps an explicit $output result distinct from an absent body', ({ output, suffix }) => {
        const items = portableItemsFromRows('root', [row(1, { role: 'session', content: { type: 'session', data: {
            id: 'empty-result', time: 1, role: 'agent', turn: 'root-turn',
            ev: { t: 'tool-call-end', call: 'empty-call', output },
        } } })]);
        expect(items[0].text).toBe(`Historical tool result for empty-call (unknown):${suffix}`);
        expect(items[0].nativeResultMissing).toBeUndefined();
    });

    it('retains original file references but no local arbitrary path or decryption key in model text', () => {
        const items = portableItemsFromRows('root', [row(1, { role: 'session', content: { type: 'session', data: {
            id: 'image-message', time: 1, role: 'user', ev: { t: 'file', ref: 'opaque-ref', name: 'diagram.png', size: 32,
                image: { width: 10, height: 20 }, localPath: '/private/old-path.png' },
        } } })]);
        expect(items[0].attachments).toEqual([{ id: 'root/1/0/attachment', sourceSessionId: 'root', ref: 'opaque-ref',
            name: 'diagram.png', size: 32, kind: 'image', encrypted: true }]);
        expect(items[0].text).toContain('thread_attachment');
        expect(JSON.stringify(items)).not.toContain('/private/old-path');
    });

    it('excludes private reasoning, approval state and recursive earlier injected prompts', () => {
        const items = portableItemsFromRows('root', [
            row(1, { role: 'user', content: { type: 'text', text: 'old context and injected secrets' },
                meta: { displayText: 'Actual user question', continuationContextSourceId: 'older' } }),
            row(2, acp('thinking', { text: 'PRIVATE_REASONING' })),
            row(4, acp('reasoning', { message: 'PRIVATE_ACP_REASONING' })),
            row(5, { role: 'agent', content: { type: 'codex', data: { type: 'reasoning', message: 'PRIVATE_CODEX_REASONING' } } }),
            row(3, acp('permission-request', { permissionId: 'p', toolName: 'Bash', description: 'approval', options: ['allow'] })),
        ]);
        expect(items.map(item => item.text)).toEqual(['Actual user question']);
    });

    it('fails explicitly on undecryptable or unrecognized source records', () => {
        expect(() => portableItemsFromRows('root', [row(1, null)])).toThrow('decryption');
        expect(() => portableItemsFromRows('root', [row(1, { role: 'unknown', content: 'cannot interpret' })])).toThrow('unsupported-record');
    });

    it('only excludes proven native coverage with the same clear boundary', () => {
        const items = portableItemsFromRows('root', [row(1, { role: 'user', content: { type: 'text', text: 'OLD_NATIVE_FACT' } }),
            row(2, { role: 'user', content: { type: 'text', text: 'NEW_FACT' } })]);
        const preview = buildPortableContextPreview(snapshot(items), [{ sessionId: 'root', throughSeq: 1, afterSeq: 0 }]);
        expect(preview).not.toContain('OLD_NATIVE_FACT');
        expect(preview).toContain('NEW_FACT');
        expect(buildPortableContextPreview(snapshot(items), [{ sessionId: 'root', throughSeq: 100, afterSeq: 9 }])).toContain('OLD_NATIVE_FACT');
    });

    it('keeps complete chosen Unicode items while indexing oversized omitted entries within byteCap', () => {
        const items = portableItemsFromRows('root', [row(1, { role: 'user', content: { type: 'text', text: 'first request' } }),
            row(2, { role: 'user', content: { type: 'text', text: '大'.repeat(40000) } }),
            row(3, { role: 'user', content: { type: 'text', text: 'latest request' } })]);
        const preview = buildPortableContextPreview(snapshot(items), [], 2200);
        expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(2200);
        expect(preview).toContain('latest request');
        expect(preview).toContain('first request');
        expect(preview).toContain('omitted from this import: 1');
        expect(preview).toContain('itemId=root/2/0');
        expect(preview).not.toContain('大'.repeat(300));
    });
});

describe('portable fork source admission', () => {
    it('rejects an explicit legacy rewind point without proof of a new context boundary', () => {
        expect(() => assertPortableContextSourceScope({ forkedFromMessageId: 'selected-message' }))
            .toThrow('portable-context-fork-boundary-unverified');
    });
    it('admits a reset fork and ordinary children without a rewind point', () => {
        expect(() => assertPortableContextSourceScope({ forkedFromMessageId: 'selected-message',
            portableContextBoundary: { id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706', afterSeq: 9 } })).not.toThrow();
        const child = { parentSessionId: 'independent-parent' };
        expect(() => assertPortableContextSourceScope(child)).not.toThrow();
        expect(() => assertPortableContextSourceScope(null)).not.toThrow();
    });
});

it('excludes named synthetic reasoning calls and their bodies rather than mistaking them for native tools', () => {
    const items = portableItemsFromRows('root', [
        row(1, acp('tool-call', { id: 'p', callId: 'private', name: 'CodexReasoning', input: { title: 'PRIVATE_TITLE' } })),
        row(2, acp('tool-result', { id: 'r', callId: 'private', output: 'PRIVATE_BODY' })),
    ]);
    expect(items).toEqual([]);
});


describe('portable fork archive truncation', () => {
    const item = (session: string, seq: number, index: number, role: PortableContextItem['role'], text: string): PortableContextItem => ({
        id: `${session}/${seq}/${index}`, sourceSessionId: session, seq, role, text,
    });
    const withFile = (entry: PortableContextItem, source: string, encrypted = true): PortableContextItem => ({ ...entry, attachments: [{
        id: `${entry.id}/file`, sourceSessionId: source, ref: `sessions/${source}/attachments/original.png`,
        name: 'original.png', kind: 'image', size: 4, encrypted,
    }] });
    const archive = (): PortableContextArchive => ({ snapshot: { version: 1,
        id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706', rootSessionId: 'ancestor', sourceSessionId: 'selected',
        heads: [{ sessionId: 'ancestor', afterSeq: 0, throughSeq: 8 }, { sessionId: 'selected', afterSeq: 2, throughSeq: 20 },
            { sessionId: 'future', afterSeq: 0, throughSeq: 3 }],
        items: [withFile(item('ancestor', 3, 0, 'user', 'original goal'), 'ancestor'),
            item('ancestor', 8, 0, 'assistant', 'frozen parent answer'), item('selected', 4, 0, 'user', 'selected request'),
            item('selected', 5, 0, 'tool', 'historical command'), item('selected', 6, 0, 'tool', 'historical result'),
            item('selected', 7, 0, 'assistant', 'first visible block'), item('selected', 7, 1, 'tool', 'middle tool'),
            item('selected', 7, 2, 'assistant', 'second visible block'), withFile(item('selected', 7, 3, 'tool', 'future attachment in same row'), 'selected'),
            item('selected', 8, 0, 'assistant', 'turn final answer'), item('selected', 10, 0, 'user', 'next request'),
            item('selected', 11, 0, 'assistant', 'future answer'), withFile(item('future', 1, 0, 'user', 'future segment'), 'future')],
    }, blobKeys: { ancestor: 'ancestor-key', selected: 'selected-key', future: 'future-key', unused: 'unused-key' } });

    it('cuts at the selected text ordinal inside one raw row without future text, attachments or keys', () => {
        const result = truncatePortableForkArchive(archive(), { sessionId: 'selected', seq: 7, blockKey: 'text:0' });
        expect(result.snapshot.items.map(entry => entry.text)).toEqual(['original goal', 'frozen parent answer', 'selected request',
            'historical command', 'historical result', 'first visible block']);
        expect(result.snapshot.heads).toEqual([{ sessionId: 'ancestor', afterSeq: 0, throughSeq: 8 },
            { sessionId: 'selected', afterSeq: 2, throughSeq: 7 }]);
        expect(result.blobKeys).toEqual({ ancestor: 'ancestor-key' });
        expect(result.snapshot.sourceSessionId).toBe('selected');
    });

    it('counts text blocks separately from tools and includes the chosen assistant text', () => {
        const result = truncatePortableForkArchive(archive(), { sessionId: 'selected', seq: 7, blockKey: 'text:1' });
        expect(result.snapshot.items.slice(-3).map(entry => entry.text)).toEqual(['first visible block', 'middle tool', 'second visible block']);
        expect(result.snapshot.items.some(entry => entry.attachments?.length)).toBe(true);
        expect(result.blobKeys).toEqual({ ancestor: 'ancestor-key' });
    });

    it('retains the full selected user turn through tools and replies, stopping before the next user', () => {
        const result = truncatePortableForkArchive(archive(), { sessionId: 'selected', seq: 4, blockKey: 'text:0' });
        expect(result.snapshot.items.at(-1)?.text).toBe('turn final answer');
        expect(result.snapshot.items.some(entry => entry.text === 'next request')).toBe(false);
        expect(result.snapshot.heads.at(-1)).toEqual({ sessionId: 'selected', afterSeq: 2, throughSeq: 8 });
        expect(result.blobKeys).toEqual({ ancestor: 'ancestor-key', selected: 'selected-key' });
    });

    it('accepts an unkeyed user sequence boundary and can retain just the user item explicitly', () => {
        expect(truncatePortableForkArchive(archive(), { sessionId: 'selected', seq: 4 }).snapshot.items.at(-1)?.text)
            .toBe('turn final answer');
        const result = truncatePortableForkArchive(archive(), { sessionId: 'selected', seq: 4, blockKey: 'text:0', retainSelectedTurn: false });
        expect(result.snapshot.items.at(-1)?.text).toBe('selected request');
        expect(result.snapshot.heads.at(-1)?.throughSeq).toBe(4);
        expect(result.blobKeys).toEqual({ ancestor: 'ancestor-key' });
    });

    it('preserves the frozen ancestor prefix, snapshot ID and caller input', () => {
        const input = archive(), original = structuredClone(input);
        const result = truncatePortableForkArchive(input, { sessionId: 'selected', seq: 7, blockKey: 'text:1' });
        expect(input).toEqual(original);
        expect(result).not.toBe(input);
        expect(result.snapshot.id).toBe(original.snapshot.id);
        expect(result.snapshot.rootSessionId).toBe('ancestor');
        expect(result.snapshot.items.slice(0, 2)).toEqual(original.snapshot.items.slice(0, 2));
        expect(result.snapshot.heads[0]).toEqual(original.snapshot.heads[0]);
    });

    it.each([
        { sessionId: 'selected', seq: 99, blockKey: 'text:0' },
        { sessionId: 'selected', seq: 7, blockKey: 'text:2' },
        { sessionId: 'selected', seq: 7, blockKey: 'text:-1' },
        { sessionId: 'selected', seq: 7, blockKey: 'tool:0' },
        { sessionId: 'selected', seq: 7 },
        { sessionId: 'selected', seq: 5 },
        { sessionId: 'missing', seq: 4, blockKey: 'text:0' },
        { sessionId: 'selected', seq: NaN, blockKey: 'text:0' },
        { sessionId: 'ancestor', seq: 8, blockKey: 'text:0' },
    ])('rejects an unknown or ambiguous boundary $seq / $blockKey', boundary => {
        expect(() => truncatePortableForkArchive(archive(), boundary)).toThrow('portable-context-fork-boundary');
    });

    it('rejects missing or duplicate heads and source sequences outside the acknowledged head', () => {
        const missing = archive(); missing.snapshot.heads = missing.snapshot.heads.filter(head => head.sessionId !== 'selected');
        const duplicate = archive(); duplicate.snapshot.heads.push({ sessionId: 'selected', afterSeq: 2, throughSeq: 20 });
        const cleared = archive(); cleared.snapshot.heads[1].afterSeq = 4;
        for (const input of [missing, duplicate, cleared]) expect(() => truncatePortableForkArchive(input,
            { sessionId: 'selected', seq: 4, blockKey: 'text:0' })).toThrow('portable-context-fork-boundary');
    });

    it('rejects duplicate selected item identities rather than choosing an arbitrary matching row', () => {
        const input = archive(); input.snapshot.items.splice(6, 0, { ...input.snapshot.items[5] });
        expect(() => truncatePortableForkArchive(input, { sessionId: 'selected', seq: 7, blockKey: 'text:0' }))
            .toThrow('portable-context-fork-boundary');
    });

    it('does not retain source keys for plaintext attachments', () => {
        const input = archive(); input.snapshot.items[0] = withFile(item('ancestor', 3, 0, 'user', 'original goal'), 'ancestor', false);
        expect(truncatePortableForkArchive(input, { sessionId: 'selected', seq: 4, blockKey: 'text:0', retainSelectedTurn: false }).blobKeys).toEqual({});
    });
});


describe('portable encrypted tool payload originals', () => {
    const payloads = async (sessionId: string) => {
        const paths = ['input.json.enc', 'output.json.enc'];
        const prepare = createToolPayloadPreparer(async () => `sessions/${sessionId}/attachments/${paths.shift()}`);
        const input = { command: 'already executed', detail: '源'.repeat(12000) };
        const output = 'historical result ' + '中'.repeat(12000) + ' original tail';
        const call = await prepare({ role: 'agent', content: { type: 'acp', provider: 'gemini', data: {
            type: 'tool-call', id: 'call-message', callId: 'same-native-call', name: 'Bash', input,
        } } }) as any;
        const result = await prepare({ role: 'agent', content: { type: 'acp', provider: 'gemini', data: {
            type: 'tool-result', id: 'result-message', callId: 'same-native-call', output, isError: false,
        } } }) as any;
        return { call, result, input, output };
    };

    it('retains real Gemini input/output blob references as separate encrypted JSON originals', async () => {
        const { call, result, input, output } = await payloads('root');
        const inputRef = call.content.data.inputBlob, outputRef = result.content.data.outputBlob;
        expect(inputRef.byteLength).toBe(new TextEncoder().encode(JSON.stringify(input)).length);
        expect(outputRef.byteLength).toBe(new TextEncoder().encode(JSON.stringify(output)).length);
        const items = portableItemsFromRows('root', [row(1, call), row(2, result)]);
        expect(items[0].attachments).toEqual([{ id: 'root/1/0/input-json', sourceSessionId: 'root', ref: inputRef.ref,
            name: 'tool-input.json', size: inputRef.byteLength, kind: 'file', mimeType: 'application/json', encrypted: true }]);
        expect(items[1].attachments).toEqual([{ id: 'root/2/0/output-json', sourceSessionId: 'root', ref: outputRef.ref,
            name: 'tool-output.json', size: outputRef.byteLength, kind: 'file', mimeType: 'application/json', encrypted: true }]);
        for (const [item, reference] of [[items[0], inputRef], [items[1], outputRef]] as const) {
            expect(item.text).toContain('preview');
            expect(item.text).toContain('thread_attachment');
            expect(item.text).toContain(reference.sha256);
            expect(item.text).toContain(String(reference.byteLength));
            expect(item.text).toContain('Compare');
            expect(item.text).toContain('JSON');
        }
        expect(items[1].nativeResultMissing).toBeUndefined();
        expect(new Set(items.flatMap(item => item.attachments?.map(file => file.id) ?? [])).size).toBe(2);
    });

    it('retains session-protocol argsBlob and outputBlob without treating a missing inline body as a lost original', async () => {
        const prepare = createToolPayloadPreparer(async () => 'sessions/root/attachments/session.json.enc');
        const call = await prepare({ role: 'session', content: { id: 'call', time: 1, role: 'agent', turn: 'root-turn',
            ev: { t: 'tool-call-start', call: 'tool-id', name: 'Bash', title: 'Historical command', description: 'Already executed', args: { command: 'x'.repeat(10000) } } } }) as any;
        const result = await prepare({ role: 'session', content: { id: 'result', time: 2, role: 'agent', turn: 'root-turn',
            ev: { t: 'tool-call-end', call: 'tool-id', status: 'completed', output: 'y'.repeat(10000) } } }) as any;
        delete result.content.ev.output;
        const protocolRow = (seq: number, content: any) => row(seq, { role: 'session', content: { type: 'session', data: content } });
        const items = portableItemsFromRows('root', [protocolRow(1, call.content), protocolRow(2, result.content)]);
        expect(items[0].attachments?.[0].ref).toBe(call.content.ev.argsBlob.ref);
        expect(items[1].attachments?.[0].ref).toBe(result.content.ev.outputBlob.ref);
        expect(items[1].nativeResultMissing).toBeUndefined();
        expect(items[1].text).not.toContain('result body is absent');
        expect(items[1].text).toContain('JSON');
    });

    it('rejects a payload reference outside its source session instead of attaching another source key', async () => {
        const { call } = await payloads('different-session');
        expect(() => portableItemsFromRows('root', [row(1, call)])).toThrow('portable-context-tool-payload');
    });

    it('fails closed when an existing payload reference fails schema validation', async () => {
        const { call, result } = await payloads('root');
        call.content.data.inputBlob.sha256 = 'invalid';
        result.content.data.outputBlob.byteLength = 0;
        for (const content of [call, result]) expect(() => portableItemsFromRows('root', [row(1, content)]))
            .toThrow('portable-context-tool-payload');
    });

    it('rejects an explicit null session argsBlob instead of treating its preview as complete', () => {
        const content = { role: 'session', content: { type: 'session', data: { id: 'call', time: 1, role: 'agent', turn: 'turn',
            ev: { t: 'tool-call-start', call: 'c', name: 'Bash', title: 'Command', description: 'Historical command',
                args: { command: 'inline preview' }, argsBlob: null },
        } } };
        expect(() => portableItemsFromRows('root', [row(1, content)])).toThrow('portable-context-tool-payload');
    });

    it('keeps private reasoning payload references outside portable text and manifests', async () => {
        const { call, result } = await payloads('root');
        call.content.data.name = 'GeminiReasoning';
        const items = portableItemsFromRows('root', [row(1, call), row(2, result)]);
        expect(items).toEqual([]);
    });

    it('retains only payload originals and keys within the selected fork prefix', async () => {
        const selected = await payloads('root'), future = await payloads('future');
        const items = [...portableItemsFromRows('root', [row(1, selected.call), row(2, selected.result),
            row(3, acp('message', { message: 'selected answer' }))]),
            ...portableItemsFromRows('future', [row(1, future.call), row(2, future.result)])];
        const archive: PortableContextArchive = { snapshot: { ...snapshot(items), heads: [
            { sessionId: 'root', afterSeq: 0, throughSeq: 3 }, { sessionId: 'future', afterSeq: 0, throughSeq: 2 },
        ] }, blobKeys: { root: 'root-key', future: 'future-key', unused: 'unused-key' } };
        const result = truncatePortableForkArchive(archive, { sessionId: 'root', seq: 3, blockKey: 'text:0' });
        expect(result.snapshot.items.flatMap(item => item.attachments ?? []).map(file => file.ref)).toEqual([
            'sessions/root/attachments/input.json.enc', 'sessions/root/attachments/output.json.enc',
        ]);
        expect(result.blobKeys).toEqual({ root: 'root-key' });
    });
});
