import { describe, expect, it } from 'vitest';
import { RawRecordSchema, normalizeRawMessage } from './typesRaw';
import { createReducer, reducer } from './reducer/reducer';
const blob = { version: 1, encoding: 'json', ref: 'sessions/s1/attachments/tool.enc', byteLength: 12000, sha256: 'a'.repeat(64) };
const session = (ev: { t: string; [key: string]: unknown }) => ({ role: 'session', content: { type: 'session', data: { id: ev.t, time: 100, role: 'agent', turn: 'turn', ev } } });
const legacy = (provider: 'codex' | 'acp', data: object) => ({ role: 'agent', content: { type: provider, ...(provider === 'acp' ? { provider: 'gemini' } : {}), data } });
function project(start: object, end: object, reverse = false) {
    const startParsed = RawRecordSchema.parse(start);
    const endParsed = RawRecordSchema.parse(end);
    const a = normalizeRawMessage('start', null, 100, startParsed)!;
    const b = normalizeRawMessage('end', null, 101, endParsed)!;
    const state = createReducer();
    if (reverse) { reducer(state, [b]); return reducer(state, [a]).messages; }
    return reducer(state, [a, b]).messages;
}
describe('lazy original references survive validation, normalization and projection', () => {
    it.each([false, true])('projects session input/output references (result first=%s)', reverse => {
        const messages = project(session({ t: 'tool-call-start', call: 'call', name: 'Bash', title: 'Bash', description: '', args: { command: 'echo preview' }, argsBlob: blob }),
            session({ t: 'tool-call-end', call: 'call', output: 'preview', outputBlob: blob }), reverse);
        expect(messages[0].kind).toBe('tool-call');
        expect((messages[0] as any).tool).toMatchObject({ inputBlob: blob, outputBlob: blob, result: 'preview', state: 'completed' });
    });
    it.each(['codex', 'acp'] as const)('projects legacy %s descriptors', provider => {
        const messages = project(legacy(provider, { type: 'tool-call', id: 'a', callId: 'call', name: 'Bash', input: { command: 'echo' }, inputBlob: blob }),
            legacy(provider, { type: 'tool-call-result', id: 'b', callId: 'call', output: 'preview', outputBlob: blob }));
        expect((messages[0] as any).tool).toMatchObject({ inputBlob: blob, outputBlob: blob });
    });
    it('retains ACP terminal output originals', () => {
        const messages = project(legacy('acp', { type: 'tool-call', id: 'a', callId: 'call', name: 'Bash', input: {} }),
            legacy('acp', { type: 'terminal-output', callId: 'call', data: 'preview', outputBlob: blob }));
        expect((messages[0] as any).tool.outputBlob).toEqual(blob);
    });
});

it.each(['start-first', 'permission-first'] as const)('uses complete authoritative permission args with lazy input (%s)', order => {
    const state = createReducer();
    const fullCommand = 'echo ' + 'full-command-'.repeat(1000);
    const permission = { requests: { call: { tool: 'Bash', arguments: { command: fullCommand }, createdAt: 100 } } };
    const raw = RawRecordSchema.parse(session({ t: 'tool-call-start', call: 'call', name: 'Bash', title: 'Bash', description: '', args: { command: 'preview' }, argsBlob: blob }));
    const start = normalizeRawMessage('start', null, 100, raw)!;
    if (order === 'start-first') reducer(state, [start]); else reducer(state, [], permission);
    const result = reducer(state, order === 'start-first' ? [] : [start], permission);
    const tool = (result.messages[0] as any).tool;
    expect(tool.input.command).toBe(fullCommand);
    expect(tool.inputBlob).toBeUndefined();
    expect(tool.permission.status).toBe('pending');
});

it('keeps sidechain pending approval arguments complete when the tool input is a preview', () => {
    const state = createReducer(); state.tracerState.toolCallToMessageId.set('branchabc123', 'owner');
    const permission = { requests: { call: { tool: 'Bash', arguments: { command: 'FULL AUTHORITATIVE COMMAND' }, createdAt: 100 } } };
    reducer(state, [], permission);
    const raw = session({ t: 'tool-call-start', call: 'call', name: 'Bash', title: 'Bash', description: '', args: { command: 'preview' }, argsBlob: blob }) as any;
    raw.content.data.subagent = 'branchabc123';
    const start = normalizeRawMessage('start', null, 101, RawRecordSchema.parse(raw))!;
    reducer(state, [start], permission);
    const tool = [...state.sidechains.values()].flat().find(row => row.tool?.callId === 'call')?.tool;
    expect(tool?.permission?.status).toBe('pending');
    expect(tool?.input.command).toBe('FULL AUTHORITATIVE COMMAND');
    expect(tool?.inputBlob).toBeUndefined();
});

it.each(['codex', 'acp'] as const)('keeps a %s inline preview when an optional descriptor uses a future version', provider => {
    const raw = RawRecordSchema.parse(legacy(provider, { type: 'tool-call-result', id: 'r', callId: 'call', output: 'readable preview', outputBlob: { ...blob, version: 2 } }));
    const value = normalizeRawMessage('wire', null, 101, raw)!;
    expect(value.role === 'agent' && value.content[0]).toMatchObject({ type: 'tool-result', content: 'readable preview' });
    expect(value.role === 'agent' && value.content[0]).not.toHaveProperty('outputBlob');
});
