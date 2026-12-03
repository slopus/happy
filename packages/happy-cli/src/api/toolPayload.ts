import { createHash } from 'node:crypto';
import type { ToolPayloadBlobRef } from '@slopus/happy-wire';

const INLINE_BYTES = 8 * 1024;
const PREVIEW_BYTES = 2 * 1024;
// The existing secretbox transport adds a 24-byte nonce and 16-byte authentication tag.
const MAX_PAYLOAD_BYTES = 50 * 1024 * 1024 - 40;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value);
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

function textPreview(value: string, budget: number): string {
    if (bytes(value) <= budget) return value;
    const marker = '\n… [full content in encrypted attachment] …\n';
    if (bytes(marker) > budget) return '';
    let low = 0;
    let high = Math.min(value.length, budget);
    let result = marker;
    while (low <= high) {
        const length = Math.floor((low + high) / 2);
        // Avoid leaving unpaired UTF-16 surrogates at either preview boundary.
        let first = Math.ceil(length / 2);
        let last = value.length - Math.floor(length / 2);
        if (first > 0 && /[\uD800-\uDBFF]/.test(value[first - 1])) first--;
        if (last < value.length && /[\uDC00-\uDFFF]/.test(value[last])) last++;
        const candidate = value.slice(0, first) + marker + value.slice(last);
        if (bytes(candidate) <= budget) { result = candidate; low = length + 1; }
        else high = length - 1;
    }
    return result;
}

/** Preserve useful short scalar fields and the original container kind within a strict byte budget. */
function boundedPreview(value: unknown, budget = PREVIEW_BYTES, depth = 0): unknown {
    if (typeof value === 'string') return textPreview(value, budget);
    if (value === null || typeof value !== 'object') return value;
    if (depth >= 4) return Array.isArray(value) ? [] : {};
    const result: unknown[] | RecordValue = Array.isArray(value) ? [] : {};
    const entries = Object.entries(value);
    // A long file body should not consume the budget before its path or exit status.
    if (!Array.isArray(value)) entries.sort(([, a], [, b]) => Number(typeof a === 'object' || typeof a === 'string' && a.length > 256)
        - Number(typeof b === 'object' || typeof b === 'string' && b.length > 256));
    for (const [key, child] of entries.slice(0, Array.isArray(value) ? 6 : 20)) {
        if (key === '__proto__') continue;
        const overhead = Array.isArray(result) ? 1 : bytes(key) + 2;
        const remaining = budget - bytes(result) - overhead;
        if (remaining < 8) break;
        const preview = boundedPreview(child, Math.min(remaining, 1024), depth + 1);
        if (Array.isArray(result)) result.push(preview);
        else result[key] = preview;
        if (bytes(result) > budget) {
            if (Array.isArray(result)) result.pop(); else delete result[key];
            break;
        }
    }
    return result;
}

function keepInlineTool(name: unknown): boolean {
    return typeof name === 'string' && /(?:todo|update_plan|task|agent|permission|question|delegat|thread_read|thread_attachment)/i.test(name);
}

function keepInlineValue(value: unknown): boolean {
    return record(value) && ['todos', 'plan', 'questions', 'permission', 'delegatedTask', 'sessionSubagent'].some(key => key in value);
}

/** The caller serializes calls so paired results retain their tool's semantic exemption. */
export function createToolPayloadPreparer(upload: (data: Uint8Array) => Promise<string>) {
    const calls = new Map<string, boolean>();
    // Session-client lifetime only. Reconstructed history may re-emit stable
    // envelopes; cache successful references, never original plaintext bytes.
    const uploaded = new Map<string, ToolPayloadBlobRef>();
    const remember = (key: string, exempt: boolean) => {
        calls.set(key, exempt);
        if (calls.size > 5000) calls.delete(calls.keys().next().value!);
    };
    const externalize = async (container: RecordValue, field: string, reference: string): Promise<RecordValue> => {
        const original = container[field];
        if (container[reference] !== undefined || original === undefined || keepInlineValue(original)) return container;
        const serialized = JSON.stringify(original);
        if (serialized === undefined) return container;
        const length = Buffer.byteLength(serialized, 'utf8');
        if (length <= INLINE_BYTES || length > MAX_PAYLOAD_BYTES) return container;
        try {
            const data = new Uint8Array(Buffer.from(serialized, 'utf8'));
            const sha256 = createHash('sha256').update(data).digest('hex');
            let descriptor = uploaded.get(sha256);
            if (!descriptor) {
                const ref = await upload(data);
                if (typeof ref !== 'string' || !ref || ref.length > 2048) return container;
                descriptor = { version: 1, encoding: 'json', ref, byteLength: length, sha256 };
            }
            uploaded.delete(sha256);
            uploaded.set(sha256, descriptor);
            if (uploaded.size > 64) uploaded.delete(uploaded.keys().next().value!);
            return { ...container, [field]: boundedPreview(original), [reference]: { ...descriptor } };
        } catch {
            // The source is still intact: failed uploads must never turn into missing history.
            return container;
        }
    };
    return async (message: unknown): Promise<unknown> => {
        if (!record(message) || !record(message.content)) return message;
        if (message.role === 'session') {
            const envelope = message.content;
            if (envelope.role !== 'agent' || !record(envelope.ev)) return message;
            const event = envelope.ev;
            const key = `session:${String(envelope.subagent ?? '')}:${String(event.call ?? '')}`;
            let prepared = event;
            if (event.t === 'tool-call-start') {
                const exempt = keepInlineTool(event.name) || event.mcpApp !== undefined;
                remember(key, exempt);
                if (!exempt) prepared = await externalize(event, 'args', 'argsBlob');
            } else if (event.t === 'tool-call-end') {
                const exempt = calls.get(key) || event.mcpAppResult !== undefined;
                calls.delete(key);
                if (!exempt) prepared = await externalize(event, 'output', 'outputBlob');
            }
            return prepared === event ? message : { ...message, content: { ...envelope, ev: prepared } };
        }
        if (message.role === 'agent' && ['acp', 'codex'].includes(String(message.content.type)) && record(message.content.data)) {
            const content = message.content;
            const data = content.data as RecordValue;
            const key = `${String(content.type)}:${String(content.provider ?? '')}:${String(data.callId ?? '')}`;
            let prepared = data;
            if (data.type === 'tool-call') {
                const exempt = keepInlineTool(data.name);
                remember(key, exempt);
                if (!exempt) prepared = await externalize(data, 'input', 'inputBlob');
            } else if (data.type === 'tool-result' || data.type === 'tool-call-result') {
                const exempt = calls.get(key);
                calls.delete(key);
                if (!exempt) prepared = await externalize(data, 'output', 'outputBlob');
            } else if (data.type === 'terminal-output') {
                if (!calls.get(key)) prepared = await externalize(data, 'data', 'outputBlob');
            }
            return prepared === data ? message : { ...message, content: { ...content, data: prepared } };
        }
        return message;
    };
}
