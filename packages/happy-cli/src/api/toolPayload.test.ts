import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createToolPayloadPreparer } from './toolPayload';

const large = '头🙂'.repeat(10_000);
const start = (name = 'Bash', args: unknown = { command: 'ls' }) => ({
    role: 'session', content: { id: 's', time: 1, role: 'agent', ev: { t: 'tool-call-start', call: 'c', name, title: name, description: name, args } },
});
const end = (output: unknown = large) => ({
    role: 'session', content: { id: 'e', time: 2, role: 'agent', ev: { t: 'tool-call-end', call: 'c', status: 'completed', output } },
});

describe('tool payload extraction', () => {
    it('stores exact UTF-8 JSON bytes before emitting a bounded preview and integrity reference', async () => {
        const upload = vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/payload.enc');
        const prepare = createToolPayloadPreparer(upload);
        await prepare(start());
        const original = { stdout: large, stderr: '', exitCode: 0 };
        const prepared: any = await prepare(end(original));
        const bytes = upload.mock.calls[0][0] as Uint8Array;
        expect(JSON.parse(Buffer.from(bytes).toString('utf8'))).toEqual(original);
        expect(prepared.content.ev.outputBlob).toEqual({
            version: 1, encoding: 'json', ref: 'sessions/s/attachments/payload.enc', byteLength: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
        });
        expect(Buffer.byteLength(JSON.stringify(prepared.content.ev.output))).toBeLessThanOrEqual(2048);
        expect(prepared.content.ev.output.stdout).toContain('头');
        expect(end(original).content.ev.output).toBe(original);
    });

    it('externalizes oversized inputs and retains short command/path metadata in the preview', async () => {
        const prepare = createToolPayloadPreparer(vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/input.enc'));
        const prepared: any = await prepare(start('Write', { file_path: '/tmp/example.txt', content: large }));
        expect(prepared.content.ev.argsBlob?.ref).toContain('input.enc');
        expect(prepared.content.ev.args.file_path).toBe('/tmp/example.txt');
        expect(Buffer.byteLength(JSON.stringify(prepared.content.ev.args))).toBeLessThanOrEqual(2048);
    });

    it('keeps full inline data when upload fails and does not leak an unusable reference', async () => {
        const prepare = createToolPayloadPreparer(vi.fn(async (_data: Uint8Array) => { throw new Error('offline'); }));
        const message = end();
        expect(await prepare(message)).toEqual(message);
    });

    it.each(['TodoWrite', 'Task', 'Agent', 'spawn_agent', 'mcp__happy__delegate_task', 'AskUserQuestion'])(
        'preserves structured/lifecycle tool %s in full', async name => {
            const upload = vi.fn(async (_data: Uint8Array) => 'unused');
            const prepare = createToolPayloadPreparer(upload);
            const call = start(name, { content: large });
            expect(await prepare(call)).toEqual(call);
            const result = end({ result: large });
            expect(await prepare(result)).toEqual(result);
            expect(upload).not.toHaveBeenCalled();
        },
    );

    it('does not externalize text, file events, permissions, short results, or MCP App calls', async () => {
        const upload = vi.fn(async (_data: Uint8Array) => 'unused');
        const prepare = createToolPayloadPreparer(upload);
        const messages = [
            { role: 'session', content: { role: 'agent', ev: { t: 'text', text: large } } },
            { role: 'session', content: { role: 'user', ev: { t: 'text', text: large } } },
            { role: 'agent', content: { type: 'acp', provider: 'gemini', data: { type: 'permission-request', description: large } } },
            { role: 'session', content: { role: 'agent', ev: { t: 'file', ref: 'x', name: large } } },
            { ...start(), content: { ...start().content, ev: { ...start().content.ev, args: { content: large }, mcpApp: { version: 1 } } } },
            end('short error'),
        ];
        for (const message of messages) expect(await prepare(message)).toEqual(message);
        expect(upload).not.toHaveBeenCalled();
    });

    it.each(['acp', 'codex'])('handles %s tool inputs/results at the universal message boundary', async type => {
        const prepare = createToolPayloadPreparer(vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/legacy.enc'));
        const call = { role: 'agent', content: { type, provider: 'gemini', data: { type: 'tool-call', callId: 'legacy', name: 'read_file', input: { path: '/tmp/x' }, id: 's' } } };
        await prepare(call);
        const prepared: any = await prepare({ role: 'agent', content: { type, provider: 'gemini', data: { type: type === 'codex' ? 'tool-call-result' : 'tool-result', callId: 'legacy', output: large, id: 'r' } } });
        expect(prepared.content.data.outputBlob.ref).toContain('legacy.enc');
        expect(typeof prepared.content.data.output).toBe('string');
    });

    it('uses the byte threshold, including JSON quotes, and leaves the original object untouched', async () => {
        const upload = vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/threshold.enc');
        const prepare = createToolPayloadPreparer(upload);
        const small = end('x'.repeat(8190));
        expect(await prepare(small)).toEqual(small);
        expect(upload).not.toHaveBeenCalled();
        const big = end('x'.repeat(8191));
        const result: any = await prepare(big);
        expect(result.content.ev.outputBlob).toBeDefined();
        expect(big.content.ev.output).toHaveLength(8191);
    });

    it('extracts ACP terminal output while retaining the call identity', async () => {
        const prepare = createToolPayloadPreparer(vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/terminal.enc'));
        const prepared: any = await prepare({ role: 'agent', content: { type: 'acp', provider: 'gemini', data: { type: 'terminal-output', data: large, callId: 'terminal' } } });
        expect(prepared.content.data.callId).toBe('terminal');
        expect(prepared.content.data.outputBlob.ref).toContain('terminal.enc');
        expect(Buffer.byteLength(JSON.stringify(prepared.content.data.data))).toBeLessThanOrEqual(2048);
    });

    it('bounds previews with many small fields and pathological depth', async () => {
        const prepare = createToolPayloadPreparer(vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/large.enc'));
        const fields = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`field-${i}`, i]));
        const output = { fields, large, veryDeep: [[[[[[large]]]]]] };
        const prepared: any = await prepare(end(output));
        expect(Buffer.byteLength(JSON.stringify(prepared.content.ev.output))).toBeLessThanOrEqual(2048);
    });

    it('reuses successful references when history reconstruction emits the same original again', async () => {
        const upload = vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/reused.enc');
        const prepare = createToolPayloadPreparer(upload);
        const first: any = await prepare(end({ stdout: large }));
        const second: any = await prepare(end({ stdout: large }));
        expect(second.content.ev.outputBlob).toEqual(first.content.ev.outputBlob);
        expect(upload).toHaveBeenCalledOnce();
    });

    it('never caches upload failure, then reuses the successful explicit reconstruction', async () => {
        const upload = vi.fn<(data: Uint8Array) => Promise<string>>()
            .mockRejectedValueOnce(new Error('offline')).mockResolvedValue('sessions/s/attachments/retry.enc');
        const prepare = createToolPayloadPreparer(upload);
        const message = end();
        expect(await prepare(message)).toEqual(message);
        const retried: any = await prepare(end());
        expect(retried.content.ev.outputBlob.ref).toContain('retry.enc');
        expect(await prepare(end())).toEqual(retried);
        expect(upload).toHaveBeenCalledTimes(2);
    });

    it('bounds the successful-reference LRU to 64 entries without retaining original payloads', async () => {
        const upload = vi.fn(async (_data: Uint8Array) => 'sessions/s/attachments/lru.enc');
        const prepare = createToolPayloadPreparer(upload);
        for (let index = 0; index < 65; index++) await prepare(end(large + index));
        await prepare(end(large + 64));
        expect(upload).toHaveBeenCalledTimes(65);
        await prepare(end(large + 0));
        expect(upload).toHaveBeenCalledTimes(66);
    });
});
