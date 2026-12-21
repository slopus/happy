import axios from 'axios';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import {
    buildPortableContextPreview,
    PortableContextArchiveSchema,
    PortableContextDescriptorSchema,
    ToolPayloadBlobRefSchema,
    type DelegatedTaskAttachedHistory,
    type PortableContextArchive,
    type PortableContextAttachment,
    type PortableContextBoundary,
    type PortableContextDescriptor,
    type PortableContextHead,
    type PortableContextItem,
} from '@slopus/happy-wire';
import type { ApiMachineClient } from '@/api/apiMachine';
import { decodeBase64, decrypt, encodeBase64 } from '@/api/encryption';
import type { Metadata } from '@/api/types';
import { PORTABLE_CONTEXT_DIRECTORY_NAME, PortableContextStore } from '@/continuation/portableContextStore';

export const DELEGATED_HISTORY_PREVIEW_BYTES = 24_000;
export const MAX_FREEZE_HISTORY_PAGES = 500;
const UPLOAD_CHUNK_CHARS = 48_000;
const MIN_COMPRESSED_UPLOAD_CHARS = 48_000;
const RETAIN_BATCH_SIZE = 100;
const EXPLICIT_RUNTIME_FAILURE = /\b(?:error|failed|failure|aborted|interrupted|cancelled|canceled|could not|unable to|exited unexpectedly|crashed)\b|失败|错误|中断|取消|异常退出/i;
const SAFE_ATTACHMENT_FILENAME = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/;

const verifyReplySchema = z.object({
    verified: z.literal(true),
    snapshotId: z.string().uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    total: z.number().int().nonnegative(),
}).strict();

const retainResponseSchema = z.object({
    attachments: z.array(z.object({
        sourceSessionId: z.string().min(1),
        ref: z.string().min(1),
        retainedRef: z.string().min(1),
    })),
});

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');
const stringify = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value ?? null);
const cleanUserText = (text: string): string => text
    .replace(/<!-- happy:system-prompt:start -->[\s\S]*?<!-- happy:system-prompt:end -->/g, '')
    .replace(/<paws-user-playbook\b[^>]*>[\s\S]*?<\/paws-user-playbook>/gi, '')
    .replace(/<!-- happy:paws-origin:[^>]*-->/g, '')
    .trim();
const attachmentLocatorKey = (sessionId: string, ref: string): string => JSON.stringify([sessionId, ref]);

export interface DecryptedSessionRow {
    seq: number;
    content: unknown;
}

export interface FrozenParentAuthority {
    parentId: string;
    initialBoundaryJson: string;
    initialDescriptorJson: string;
    initialSavedBoundaryJson: string;
    initialPublishedDescriptorJson: string;
}

export interface PreparedDelegatedHistory {
    archive: PortableContextArchive;
    sha256: string;
    summary: DelegatedTaskAttachedHistory;
    previewText: string;
    parentId: string;
    parentAuthority: FrozenParentAuthority;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function extractSessionProtocolEnvelope(
    record: Record<string, unknown>,
    content: Record<string, unknown> | null,
): Record<string, unknown> | null {
    if (!content) return null;
    if (record.role === 'session') {
        if (content.type === 'session') return asRecord(content.data);
        // Native CLI wire format from ApiSessionClient.createSessionProtocolContent:
        // { role: 'session', content: SessionEnvelope, meta: { sentFrom: 'cli' } }
        if (content.ev !== undefined) return content;
        return asRecord(content.data);
    }
    if (record.role === 'agent' && content.type === 'session') {
        return asRecord(content.data);
    }
    return null;
}

function sameHistoryHeads(actual: readonly PortableContextHead[], expected: readonly PortableContextHead[]): boolean {
    return actual.length === expected.length && actual.every((head, index) => {
        const other = expected[index];
        return head.sessionId === other.sessionId && head.afterSeq === other.afterSeq && head.throughSeq === other.throughSeq;
    });
}

function buildToolBlobAttachment(
    value: unknown,
    sourceSessionId: string,
    itemId: string,
    field: 'input' | 'output',
): { attachment: PortableContextAttachment; notice: string } | undefined {
    if (value === undefined) return undefined;
    const parsed = ToolPayloadBlobRefSchema.safeParse(value);
    if (!parsed.success) throw new Error('Invalid tool payload blob reference in parent history');
    const reference = parsed.data;
    const prefix = `sessions/${sourceSessionId}/attachments/`;
    if (!reference.ref.startsWith(prefix) || !SAFE_ATTACHMENT_FILENAME.test(reference.ref.slice(prefix.length))) {
        throw new Error('Tool payload blob reference belongs to another session');
    }
    const attachment: PortableContextAttachment = {
        id: `${itemId}/${field}-json`,
        sourceSessionId,
        ref: reference.ref,
        name: `tool-${field}.json`,
        size: reference.byteLength,
        kind: 'file',
        mimeType: 'application/json',
        encrypted: true,
    };
    const notice = `\n\nFull original ${field} is a JSON encrypted attachment. Use thread_attachment with attachmentId ${attachment.id}.\n`
        + `Expected JSON byteLength: ${reference.byteLength}; expected SHA-256: ${reference.sha256}.`;
    return { attachment, notice };
}

/**
 * Deterministically project decrypted server messages from one session segment
 * into PortableContextItem records, excluding private reasoning and sidechains.
 */
export function buildPortableItemsFromDecryptedRows(sessionId: string, rows: readonly DecryptedSessionRow[]): PortableContextItem[] {
    const privateToolIds = new Set<string>();
    for (const row of rows) {
        const record = asRecord(row.content);
        if (!record) continue;
        const content = asRecord(record.content);
        const protocol = extractSessionProtocolEnvelope(record, content);
        const ev = asRecord(protocol?.ev);
        if (ev?.t === 'tool-call-start' && typeof ev.call === 'string' && typeof ev.name === 'string'
            && ['CodexReasoning', 'GeminiReasoning'].includes(ev.name)) {
            privateToolIds.add(ev.call);
        }
        if (record.role === 'agent' && (content?.type === 'acp' || content?.type === 'codex')) {
            const data = asRecord(content.data);
            if (data?.type === 'tool-call' && typeof data.callId === 'string' && typeof data.name === 'string'
                && ['CodexReasoning', 'GeminiReasoning'].includes(data.name)) {
                privateToolIds.add(data.callId);
            }
        }
    }

    const out: PortableContextItem[] = [];
    for (const row of rows) {
        if (!Number.isSafeInteger(row.seq) || row.seq <= 0) {
            throw new Error('Parent history contains an invalid sequence number');
        }
        const record = asRecord(row.content);
        if (!record) throw new Error('Parent history contains an unreadable record');

        const makeItem = (
            index: number,
            role: PortableContextItem['role'],
            text: string,
            extra?: Partial<Pick<PortableContextItem, 'attachments' | 'nativeToolCallId' | 'nativeResultMissing'>>,
        ): PortableContextItem => ({
            id: `${sessionId}/${row.seq}/${index}`,
            sourceSessionId: sessionId,
            seq: row.seq,
            role,
            text,
            ...(extra?.attachments?.length ? { attachments: extra.attachments } : {}),
            ...(extra?.nativeToolCallId ? { nativeToolCallId: extra.nativeToolCallId } : {}),
            ...(extra?.nativeResultMissing ? { nativeResultMissing: true } : {}),
        });

        const content = asRecord(record.content);
        const meta = asRecord(record.meta);

        // 1. User message
        if (record.role === 'user') {
            const rawText = typeof meta?.displayText === 'string'
                ? meta.displayText
                : typeof content?.text === 'string' ? content.text : '';
            const cleaned = cleanUserText(rawText);
            if (cleaned) out.push(makeItem(0, 'user', cleaned));
            continue;
        }

        // 2. Unified session protocol envelope (Codex / Antigravity / Claude, native CLI & wrapped shapes)
        const protocol = extractSessionProtocolEnvelope(record, content);
        if (protocol) {
            if (protocol.subagent) continue;
            const ev = asRecord(protocol.ev);
            if (!ev || typeof ev.t !== 'string') continue;

            if (ev.t === 'text') {
                if (ev.thinking === true || typeof ev.text !== 'string') continue;
                const text = protocol.role === 'user' ? cleanUserText(ev.text) : ev.text;
                if (text) out.push(makeItem(0, protocol.role === 'user' ? 'user' : 'assistant', text));
                continue;
            }
            if (ev.t === 'file') {
                const ref = typeof ev.ref === 'string' ? ev.ref : '';
                const name = typeof ev.name === 'string' ? ev.name : 'attachment';
                const size = typeof ev.size === 'number' && Number.isSafeInteger(ev.size) && ev.size >= 0 ? ev.size : 0;
                const kind = ev.kind === 'image' || ev.kind === 'file' || ev.kind === 'audio' || ev.kind === 'video' ? ev.kind : 'image';
                const mimeType = typeof ev.mimeType === 'string' ? ev.mimeType : undefined;
                const encrypted = ev.encrypted !== false;
                const prefix = `sessions/${sessionId}/attachments/`;
                const attachmentId = `${sessionId}/${row.seq}/0/attachment`;
                if (ref.startsWith(prefix) && SAFE_ATTACHMENT_FILENAME.test(ref.slice(prefix.length))) {
                    const attachment: PortableContextAttachment = {
                        id: attachmentId,
                        sourceSessionId: sessionId,
                        ref,
                        name,
                        size,
                        kind,
                        ...(mimeType ? { mimeType } : {}),
                        encrypted,
                    };
                    out.push(makeItem(
                        0,
                        'tool',
                        `Historical attachment: ${name}\nUse thread_attachment with attachmentId ${attachmentId} to read the original.`,
                        { attachments: [attachment] },
                    ));
                } else {
                    out.push(makeItem(
                        0,
                        'tool',
                        `Historical attachment: ${name} (${size}B, kind=${kind}) [original attachment reference unavailable for materialization].`,
                    ));
                }
                continue;
            }
            if (ev.t === 'tool-call-start') {
                const callId = typeof ev.call === 'string' ? ev.call : '';
                const name = typeof ev.name === 'string' ? ev.name : 'tool';
                if (!callId || privateToolIds.has(callId)) continue;
                const itemId = `${sessionId}/${row.seq}/0`;
                const blob = buildToolBlobAttachment(ev.argsBlob, sessionId, itemId, 'input');
                out.push(makeItem(
                    0,
                    'tool',
                    `Historical tool call ${callId}: ${name}\n${blob ? '[Inline input preview only; not the complete original.]\n' : ''}${stringify(ev.args)}${blob?.notice ?? ''}`,
                    { ...(blob ? { attachments: [blob.attachment] } : {}), nativeToolCallId: callId },
                ));
                continue;
            }
            if (ev.t === 'tool-call-end') {
                const callId = typeof ev.call === 'string' ? ev.call : '';
                if (!callId || privateToolIds.has(callId)) continue;
                const itemId = `${sessionId}/${row.seq}/0`;
                const blob = buildToolBlobAttachment(ev.outputBlob, sessionId, itemId, 'output');
                const hasOutput = Object.hasOwn(ev, 'output');
                const status = typeof ev.status === 'string' ? ev.status : 'unknown';
                const missing = !hasOutput && !blob;
                const body = missing
                    ? '[The result body is absent from the persisted source record; the cause is unknown.]'
                    : stringify(ev.output);
                const exitLine = ev.exitCode !== undefined ? `\nExit code: ${String(ev.exitCode)}` : '';
                const failureValue = ev.error ?? ev.failure;
                const failureLine = failureValue ? `\nFailure: ${stringify(failureValue)}` : '';
                out.push(makeItem(
                    0,
                    'tool',
                    `Historical tool result for ${callId} (${status}):\n${blob ? '[Inline output preview only; not the complete original.]\n' : ''}${body}${exitLine}${failureLine}${blob?.notice ?? ''}`,
                    {
                        ...(blob ? { attachments: [blob.attachment] } : {}),
                        nativeToolCallId: callId,
                        ...(missing ? { nativeResultMissing: true } : {}),
                    },
                ));
                continue;
            }
            if (ev.t === 'turn-end' && (ev.status === 'failed' || ev.status === 'cancelled')) {
                const turnId = typeof protocol.turn === 'string' ? protocol.turn : String(protocol.id ?? row.seq);
                out.push(makeItem(0, 'event', `Historical turn ${turnId} ended with status ${ev.status}.`));
            }
            continue;
        }

        // 3. Legacy agent envelopes (acp / codex / output / event)
        if (record.role === 'agent' && content) {
            if (content.type === 'event') {
                const data = asRecord(content.data);
                if (data?.type === 'message' && typeof data.message === 'string' && EXPLICIT_RUNTIME_FAILURE.test(data.message)) {
                    out.push(makeItem(0, 'event', `Historical runtime notice:\n${data.message}`));
                }
                continue;
            }
            if (content.type === 'acp' || content.type === 'codex') {
                const data = asRecord(content.data);
                if (!data || typeof data.type !== 'string') continue;
                if (['reasoning', 'thinking', 'permission-request', 'token_count'].includes(data.type)) continue;
                if (data.type === 'message' && typeof data.message === 'string' && data.message) {
                    out.push(makeItem(0, 'assistant', data.message));
                } else if (data.type === 'turn_aborted') {
                    out.push(makeItem(0, 'event', 'Historical turn was interrupted (legacy provider turn_aborted).'));
                } else if (data.type === 'file-edit' && typeof data.filePath === 'string') {
                    out.push(makeItem(
                        0,
                        'tool',
                        `Historical tool call ${String(data.id ?? row.seq)}: file-edit\n${JSON.stringify({ filePath: data.filePath, description: data.description, diff: data.diff })}`,
                    ));
                } else if (data.type === 'tool-call') {
                    const callId = typeof data.callId === 'string' ? data.callId : typeof data.id === 'string' ? data.id : '';
                    const name = typeof data.name === 'string' ? data.name : 'tool';
                    if (!callId || privateToolIds.has(callId)) continue;
                    const itemId = `${sessionId}/${row.seq}/0`;
                    const blob = buildToolBlobAttachment(data.inputBlob, sessionId, itemId, 'input');
                    out.push(makeItem(
                        0,
                        'tool',
                        `Historical tool call ${callId}: ${name}\n${blob ? '[Inline input preview only; not the complete original.]\n' : ''}${stringify(data.input)}${blob?.notice ?? ''}`,
                        { ...(blob ? { attachments: [blob.attachment] } : {}), nativeToolCallId: callId },
                    ));
                } else if (data.type === 'tool-result' || data.type === 'tool-call-result') {
                    const callId = typeof data.callId === 'string' ? data.callId : '';
                    if (!callId || privateToolIds.has(callId)) continue;
                    const itemId = `${sessionId}/${row.seq}/0`;
                    const blob = buildToolBlobAttachment(data.outputBlob, sessionId, itemId, 'output');
                    const status = data.isError === true ? 'failed' : 'completed';
                    out.push(makeItem(
                        0,
                        'tool',
                        `Historical tool result for ${callId} (${status}):\n${blob ? '[Inline output preview only; not the complete original.]\n' : ''}${stringify(data.output)}${blob?.notice ?? ''}`,
                        { ...(blob ? { attachments: [blob.attachment] } : {}), nativeToolCallId: callId },
                    ));
                }
                continue;
            }
            if (content.type === 'output') {
                const data = asRecord(content.data);
                if (!data || data.isSidechain === true) continue;
                if (data.type === 'summary' && typeof data.summary === 'string') {
                    out.push(makeItem(0, 'event', `Historical compaction summary:\n${data.summary}`));
                    continue;
                }
                const message = asRecord(data.message);
                const blocks = message?.content;
                if (typeof blocks === 'string') {
                    const role = data.type === 'user' ? 'user' : 'assistant';
                    const text = role === 'user' ? cleanUserText(blocks) : blocks;
                    if (text) out.push(makeItem(0, role, text));
                    continue;
                }
                if (Array.isArray(blocks)) {
                    blocks.forEach((rawBlock, index) => {
                        const block = asRecord(rawBlock);
                        if (!block) return;
                        if (block.type === 'text' && typeof block.text === 'string' && block.text) {
                            const role = data.type === 'user' ? 'user' : 'assistant';
                            const text = role === 'user' ? cleanUserText(block.text) : block.text;
                            if (text) out.push(makeItem(index, role, text));
                        } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
                            if (privateToolIds.has(block.id)) return;
                            const itemId = `${sessionId}/${row.seq}/${index}`;
                            const blob = buildToolBlobAttachment(block.inputBlob, sessionId, itemId, 'input');
                            out.push(makeItem(
                                index,
                                'tool',
                                `Historical tool call ${block.id}: ${block.name}\n${blob ? '[Inline input preview only; not the complete original.]\n' : ''}${stringify(block.input)}${blob?.notice ?? ''}`,
                                { ...(blob ? { attachments: [blob.attachment] } : {}), nativeToolCallId: block.id },
                            ));
                        } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
                            if (privateToolIds.has(block.tool_use_id)) return;
                            const itemId = `${sessionId}/${row.seq}/${index}`;
                            const blob = buildToolBlobAttachment(block.outputBlob, sessionId, itemId, 'output');
                            const status = block.is_error === true ? 'failed' : 'completed';
                            out.push(makeItem(
                                index,
                                'tool',
                                `Historical tool result for ${block.tool_use_id} (${status}):\n${blob ? '[Inline output preview only; not the complete original.]\n' : ''}${stringify(block.content)}${blob?.notice ?? ''}`,
                                { ...(blob ? { attachments: [blob.attachment] } : {}), nativeToolCallId: block.tool_use_id },
                            ));
                        }
                    });
                }
            }
        }
    }

    // Filter private reasoning tool calls even if start and end appeared out of order.
    return out
        .filter(item => !item.nativeToolCallId || !privateToolIds.has(item.nativeToolCallId))
        .sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export async function readParentLocalPortableState(options: {
    happyHomeDir: string;
    parentId: string;
    serverUrl: string;
    token: string;
    encryptionKey: Uint8Array;
    metadata: Metadata;
}): Promise<{ savedBoundary?: PortableContextBoundary; publishedDescriptor?: PortableContextDescriptor }> {
    let savedBoundary: PortableContextBoundary | undefined;
    const store = new PortableContextStore({
        directory: join(options.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME),
        sessionId: options.parentId,
        serverUrl: options.serverUrl,
        token: options.token,
        encryptionKey: options.encryptionKey,
        descriptor: () => options.metadata.portableContext,
        boundary: () => options.metadata.portableContextBoundary ?? savedBoundary,
    });
    try {
        await store.initialize();
        savedBoundary = store.getSavedBoundary();
        return {
            savedBoundary,
            publishedDescriptor: store.getPublishedDescriptor(),
        };
    } finally {
        await store.dispose();
    }
}

async function inspectParentPortableStore(options: {
    happyHomeDir: string;
    parentId: string;
    serverUrl: string;
    token: string;
    encryptionKey: Uint8Array;
    metadata: Metadata;
}): Promise<{
    inherited?: PortableContextArchive;
    savedBoundary?: PortableContextBoundary;
    publishedDescriptor?: PortableContextDescriptor;
}> {
    let savedBoundary: PortableContextBoundary | undefined;
    const store = new PortableContextStore({
        directory: join(options.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME),
        sessionId: options.parentId,
        serverUrl: options.serverUrl,
        token: options.token,
        encryptionKey: options.encryptionKey,
        descriptor: () => options.metadata.portableContext,
        boundary: () => options.metadata.portableContextBoundary ?? savedBoundary,
    });
    try {
        await store.initialize();
        savedBoundary = store.getSavedBoundary();
        const publishedDescriptor = store.getPublishedDescriptor();
        // Durable local clear tombstone takes precedence even before server metadata reflects it.
        if (options.metadata.portableContextBoundary || (savedBoundary && !publishedDescriptor)) {
            return { savedBoundary, publishedDescriptor };
        }
        if (!options.metadata.portableContext) {
            return { savedBoundary, publishedDescriptor };
        }
        const expected = PortableContextDescriptorSchema.parse(options.metadata.portableContext);
        const chunks: string[] = [];
        let offset = 0;
        let encoding: 'gzip-base64' | undefined;
        for (;;) {
            const page = await store.exportPage({ textOffset: offset, acceptEncoding: 'gzip-base64' });
            if (page.descriptor.id !== expected.id || page.descriptor.sha256 !== expected.sha256) {
                throw new Error('Parent inherited portable history descriptor changed while freezing');
            }
            if (offset === 0) encoding = page.encoding;
            else if (page.encoding !== encoding) throw new Error('Parent inherited portable history encoding changed mid-export');
            chunks.push(page.chunk);
            if (page.nextTextOffset === null) break;
            offset = page.nextTextOffset;
        }
        const joined = chunks.join('');
        const raw = encoding === 'gzip-base64'
            ? gunzipSync(Buffer.from(joined, 'base64')).toString('utf8')
            : joined;
        if (sha256Hex(raw) !== expected.sha256) {
            throw new Error('Parent inherited portable history digest mismatch');
        }
        return {
            inherited: PortableContextArchiveSchema.parse(JSON.parse(raw)),
            savedBoundary,
            publishedDescriptor,
        };
    } finally {
        await store.dispose();
    }
}

async function fetchDecryptedParentRows(options: {
    serverUrl: string;
    token: string;
    parentId: string;
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    afterSeq: number;
    maxPages?: number;
    assertCurrent?: () => Promise<void> | void;
}): Promise<{ rows: DecryptedSessionRow[]; throughSeq: number }> {
    const rows: DecryptedSessionRow[] = [];
    const maxPages = options.maxPages ?? MAX_FREEZE_HISTORY_PAGES;
    let cursor = options.afterSeq;
    let maxSeq = options.afterSeq;
    let completed = false;
    for (let page = 0; page < maxPages; page += 1) {
        await options.assertCurrent?.();
        const response = await axios.get<{
            messages?: Array<{ seq: number; content?: { t?: string; c?: string } }>;
            hasMore?: boolean;
        }>(`${options.serverUrl}/v3/sessions/${encodeURIComponent(options.parentId)}/messages`, {
            params: { after_seq: cursor, limit: 100 },
            headers: { Authorization: `Bearer ${options.token}` },
            timeout: 30_000,
            maxRedirects: 0,
        });
        await options.assertCurrent?.();
        const messages = response.data?.messages;
        if (!Array.isArray(messages)) {
            throw new Error('Parent session history returned malformed message page');
        }
        const hasMore = response.data?.hasMore === true;
        if (messages.length === 0) {
            if (hasMore) {
                throw new Error('Parent session pagination stalled with empty page while hasMore=true');
            }
            completed = true;
            break;
        }
        let pageMax = cursor;
        for (const message of messages) {
            if (!Number.isSafeInteger(message.seq) || message.seq <= pageMax) {
                throw new Error(`Parent session pagination returned invalid or non-monotonic sequence ${String(message.seq)}`);
            }
            pageMax = message.seq;
            if (message.content?.t !== 'encrypted' || typeof message.content.c !== 'string') {
                throw new Error(`Parent session message seq=${message.seq} is not encrypted`);
            }
            const decrypted = decrypt(options.encryptionKey, options.encryptionVariant, decodeBase64(message.content.c));
            if (decrypted === null || decrypted === undefined) {
                throw new Error(`Failed to decrypt parent session message seq=${message.seq}`);
            }
            rows.push({ seq: message.seq, content: decrypted });
        }
        if (pageMax <= cursor) {
            throw new Error('Parent session pagination did not advance');
        }
        maxSeq = pageMax;
        cursor = pageMax;
        if (!hasMore && (response.data?.hasMore === false || messages.length < 100)) {
            completed = true;
            break;
        }
    }
    if (!completed) {
        throw new Error(`Parent session history exceeded ${maxPages} pages; refusing partial frozen snapshot`);
    }
    return { rows, throughSeq: maxSeq };
}

/**
 * Freeze a complete, immutable PortableContextArchive from a live parent session
 * (merging any already-committed inherited prefix + live encrypted messages while
 * honoring durable clear tombstones and pagination completeness) and generate
 * the zero-LLM deterministic context map preview.
 */
export async function buildFrozenParentArchive(options: {
    happyHomeDir?: string;
    serverUrl: string;
    token: string;
    parentId: string;
    parentMetadata: Metadata;
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    pinnedItemIds?: readonly string[];
    previewByteCap?: number;
    maxPages?: number;
    assertCurrent?: () => Promise<void> | void;
}): Promise<PreparedDelegatedHistory> {
    await options.assertCurrent?.();
    const storeState = options.happyHomeDir
        ? await inspectParentPortableStore({
            happyHomeDir: options.happyHomeDir,
            parentId: options.parentId,
            serverUrl: options.serverUrl,
            token: options.token,
            encryptionKey: options.encryptionKey,
            metadata: options.parentMetadata,
        })
        : {};

    if (!options.happyHomeDir && options.parentMetadata.portableContext && !options.parentMetadata.portableContextBoundary) {
        throw new Error('Cannot freeze parent history: inherited portable history directory is unavailable');
    }

    const inherited = storeState.inherited;
    const afterSeq = Math.max(
        options.parentMetadata.portableContextBoundary?.afterSeq ?? 0,
        storeState.savedBoundary?.afterSeq ?? 0,
    );
    const { rows, throughSeq } = await fetchDecryptedParentRows({
        serverUrl: options.serverUrl,
        token: options.token,
        parentId: options.parentId,
        encryptionKey: options.encryptionKey,
        encryptionVariant: options.encryptionVariant,
        afterSeq,
        maxPages: options.maxPages,
        assertCurrent: options.assertCurrent,
    });
    const liveItems = buildPortableItemsFromDecryptedRows(options.parentId, rows);

    // Re-check local tombstone and parent authority after reading all pages.
    const initialSavedBoundaryJson = JSON.stringify(storeState.savedBoundary ?? null);
    const initialPublishedDescriptorJson = JSON.stringify(storeState.publishedDescriptor ?? null);
    await options.assertCurrent?.();
    if (options.happyHomeDir) {
        const postLocalState = await readParentLocalPortableState({
            happyHomeDir: options.happyHomeDir,
            parentId: options.parentId,
            serverUrl: options.serverUrl,
            token: options.token,
            encryptionKey: options.encryptionKey,
            metadata: options.parentMetadata,
        });
        if (
            JSON.stringify(postLocalState.savedBoundary ?? null) !== initialSavedBoundaryJson
            || JSON.stringify(postLocalState.publishedDescriptor ?? null) !== initialPublishedDescriptorJson
        ) {
            throw new Error('Parent portable history boundary changed while freezing');
        }
    }

    const inheritedHeads = (inherited?.snapshot.heads ?? []).filter(head => head.sessionId !== options.parentId);
    const heads: PortableContextHead[] = [
        ...inheritedHeads,
        { sessionId: options.parentId, afterSeq, throughSeq },
    ];
    const inheritedItems = (inherited?.snapshot.items ?? []).filter(item => item.sourceSessionId !== options.parentId);
    const items: PortableContextItem[] = [...inheritedItems, ...liveItems];

    const blobKeys: Record<string, string> = { ...(inherited?.blobKeys ?? {}) };
    delete blobKeys[options.parentId];
    if (liveItems.some(item => item.attachments?.some(file => file.encrypted))) {
        blobKeys[options.parentId] = encodeBase64(options.encryptionKey);
    }

    const rootSessionId = inherited?.snapshot.rootSessionId
        ?? options.parentMetadata.conversationRootSessionId
        ?? options.parentId;
    const archive = PortableContextArchiveSchema.parse({
        snapshot: {
            version: 1,
            id: randomUUID(),
            rootSessionId,
            sourceSessionId: options.parentId,
            heads,
            items,
        },
        blobKeys,
    });
    const raw = JSON.stringify(archive);
    const sha256 = sha256Hex(raw);
    const attachmentCount = archive.snapshot.items.reduce((sum, item) => sum + (item.attachments?.length ?? 0), 0);
    const previewText = buildPortableContextPreview(
        archive.snapshot,
        [],
        options.previewByteCap ?? DELEGATED_HISTORY_PREVIEW_BYTES,
        { ...(options.pinnedItemIds?.length ? { pinnedItemIds: options.pinnedItemIds } : {}) },
    );

    return {
        archive,
        sha256,
        summary: {
            snapshotId: archive.snapshot.id,
            sha256,
            sourceSessionId: options.parentId,
            itemCount: archive.snapshot.items.length,
            attachmentCount,
        },
        previewText,
        parentId: options.parentId,
        parentAuthority: {
            parentId: options.parentId,
            initialBoundaryJson: JSON.stringify(options.parentMetadata.portableContextBoundary ?? null),
            initialDescriptorJson: JSON.stringify(options.parentMetadata.portableContext ?? null),
            initialSavedBoundaryJson,
            initialPublishedDescriptorJson,
        },
    };
}

async function retainAttachmentBatch(options: {
    serverUrl: string;
    token: string;
    targetSessionId: string;
    batch: Array<{ sourceSessionId: string; ref: string }>;
    assertCurrent?: () => Promise<void> | void;
}): Promise<
    | { ok: true; retained: Map<string, string> }
    | { ok: false; status: number; partialRetained?: Map<string, string> }
> {
    await options.assertCurrent?.();
    const response = await axios.post(
        `${options.serverUrl}/v1/sessions/${encodeURIComponent(options.targetSessionId)}/attachments/retain`,
        { attachments: options.batch },
        {
            headers: {
                Authorization: `Bearer ${options.token}`,
                'Content-Type': 'application/json',
            },
            timeout: 30_000,
            maxRedirects: 0,
            validateStatus: () => true,
        },
    );
    await options.assertCurrent?.();
    if (response.status < 200 || response.status >= 300) {
        if (response.status === 404 && response.data && typeof response.data === 'object' && 'retained' in response.data && (response.data as { retained?: unknown }).retained !== undefined) {
            const rawPartial = (response.data as { retained?: unknown }).retained;
            const parsedPartial = z.array(z.object({
                sourceSessionId: z.string().min(1),
                ref: z.string().min(1),
                retainedRef: z.string().min(1),
            })).safeParse(rawPartial);
            if (!parsedPartial.success) {
                throw new Error('Delegated attachment retention partial receipt was malformed');
            }
            const batchByKey = new Map(options.batch.map(item => [attachmentLocatorKey(item.sourceSessionId, item.ref), item] as const));
            const partialRetained = new Map<string, string>();
            for (const output of parsedPartial.data) {
                const key = attachmentLocatorKey(output.sourceSessionId, output.ref);
                if (!batchByKey.has(key)) {
                    throw new Error('Delegated attachment retention partial receipt mismatch');
                }
                const expectedRef = `sessions/${options.targetSessionId}/attachments/retained-${sha256Hex(`${output.sourceSessionId}\0${output.ref}`)}`;
                if (output.retainedRef !== expectedRef) {
                    throw new Error('Delegated attachment retention partial receipt mismatch');
                }
                partialRetained.set(key, expectedRef);
            }
            return { ok: false, status: response.status, partialRetained };
        }
        return { ok: false, status: response.status };
    }
    const parsed = retainResponseSchema.safeParse(response.data);
    if (!parsed.success || parsed.data.attachments.length !== options.batch.length) {
        throw new Error('Delegated attachment retention receipt was malformed or incomplete');
    }
    const retained = new Map<string, string>();
    for (let i = 0; i < options.batch.length; i += 1) {
        const input = options.batch[i];
        const output = parsed.data.attachments[i];
        const expectedRef = `sessions/${options.targetSessionId}/attachments/retained-${sha256Hex(`${input.sourceSessionId}\0${input.ref}`)}`;
        if (output.sourceSessionId !== input.sourceSessionId || output.ref !== input.ref || output.retainedRef !== expectedRef) {
            throw new Error('Delegated attachment retention receipt mismatch');
        }
        retained.set(attachmentLocatorKey(input.sourceSessionId, input.ref), expectedRef);
    }
    return { ok: true, retained };
}

/**
 * Retain every attachment under the child session's ownership so child thread_attachment
 * reads target-owned ciphertext while preserving original sourceSessionId and blobKeys.
 */
export async function retainArchiveAttachmentsForChild(options: {
    serverUrl: string;
    token: string;
    childId: string;
    parentId: string;
    archive: PortableContextArchive;
    assertCurrent?: () => Promise<void> | void;
}): Promise<{ archive: PortableContextArchive; sha256: string }> {
    const strictPending = new Map<string, { sourceSessionId: string; ref: string }>();
    const legacyBySource = new Map<string, Map<string, {
        key: string;
        primary: { sourceSessionId: string; ref: string };
        parentCopy: { sourceSessionId: string; ref: string };
    }>>();

    for (const item of options.archive.snapshot.items) {
        for (const attachment of item.attachments ?? []) {
            const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
            if (locator.sessionId === options.childId) continue;
            const key = attachmentLocatorKey(locator.sessionId, locator.ref);
            if (!attachment.storage && attachment.sourceSessionId !== options.parentId) {
                let group = legacyBySource.get(attachment.sourceSessionId);
                if (!group) {
                    group = new Map();
                    legacyBySource.set(attachment.sourceSessionId, group);
                }
                group.set(key, {
                    key,
                    primary: { sourceSessionId: attachment.sourceSessionId, ref: attachment.ref },
                    parentCopy: {
                        sourceSessionId: options.parentId,
                        ref: `sessions/${options.parentId}/attachments/retained-${sha256Hex(`${attachment.sourceSessionId}\0${attachment.ref}`)}`,
                    },
                });
            } else {
                strictPending.set(key, { sourceSessionId: locator.sessionId, ref: locator.ref });
            }
        }
    }

    if (!strictPending.size && !legacyBySource.size) {
        return { archive: options.archive, sha256: sha256Hex(JSON.stringify(options.archive)) };
    }

    const retainedByLocator = new Map<string, string>();

    // Retain strict/explicit-storage attachments in batches of 100.
    const strictEntries = [...strictPending.values()];
    for (let offset = 0; offset < strictEntries.length; offset += RETAIN_BATCH_SIZE) {
        const batch = strictEntries.slice(offset, offset + RETAIN_BATCH_SIZE);
        const result = await retainAttachmentBatch({
            serverUrl: options.serverUrl,
            token: options.token,
            targetSessionId: options.childId,
            batch,
            assertCurrent: options.assertCurrent,
        });
        if (!result.ok) {
            throw new Error(`Failed to retain delegated history attachments for child session (HTTP ${result.status})`);
        }
        for (const [k, v] of result.retained) retainedByLocator.set(k, v);
    }

    // Retain legacy manifest-only ancestor attachments in batches of 100 per sourceSessionId.
    // On HTTP 404, absorb per-item partial receipts returned by the server (completing mixed-availability
    // batches in 2 requests total). Only if an older server omits `retained` on mixed-availability 404s,
    // fall back to bounded bisection so a pathological batch cannot exhaust the 60/min upload rate limit.
    type LegacyEntry = {
        key: string;
        primary: { sourceSessionId: string; ref: string };
        parentCopy: { sourceSessionId: string; ref: string };
    };
    const MAX_LEGACY_BISECT_REQUESTS = 40;
    let legacyBisectRequests = 0;
    const retainLegacyChunk = async (chunk: readonly LegacyEntry[], isBisect = false): Promise<void> => {
        if (!chunk.length) return;
        if (isBisect) {
            legacyBisectRequests += 1;
            if (legacyBisectRequests > MAX_LEGACY_BISECT_REQUESTS) {
                throw new Error('Legacy delegated attachment fallback exceeded request budget; server must return partial retained receipts on HTTP 404');
            }
        }
        const primaryResult = await retainAttachmentBatch({
            serverUrl: options.serverUrl,
            token: options.token,
            targetSessionId: options.childId,
            batch: chunk.map(entry => entry.primary),
            assertCurrent: options.assertCurrent,
        });
        if (primaryResult.ok) {
            for (const entry of chunk) {
                retainedByLocator.set(entry.key, primaryResult.retained.get(entry.key)!);
            }
            return;
        }
        if (primaryResult.status !== 404) {
            throw new Error(`Failed to retain legacy delegated attachment (HTTP ${primaryResult.status})`);
        }
        const remaining: LegacyEntry[] = [];
        for (const entry of chunk) {
            const alreadyRetained = primaryResult.partialRetained?.get(entry.key);
            if (alreadyRetained) {
                retainedByLocator.set(entry.key, alreadyRetained);
            } else {
                remaining.push(entry);
            }
        }
        if (!remaining.length) return;
        if (isBisect) {
            legacyBisectRequests += 1;
            if (legacyBisectRequests > MAX_LEGACY_BISECT_REQUESTS) {
                throw new Error('Legacy delegated attachment fallback exceeded request budget; server must return partial retained receipts on HTTP 404');
            }
        }
        const fallbackResult = await retainAttachmentBatch({
            serverUrl: options.serverUrl,
            token: options.token,
            targetSessionId: options.childId,
            batch: remaining.map(entry => entry.parentCopy),
            assertCurrent: options.assertCurrent,
        });
        if (fallbackResult.ok) {
            for (const entry of remaining) {
                const fallbackKey = attachmentLocatorKey(entry.parentCopy.sourceSessionId, entry.parentCopy.ref);
                retainedByLocator.set(entry.key, fallbackResult.retained.get(fallbackKey)!);
            }
            return;
        }
        if (fallbackResult.status === 404 && remaining.length > 1) {
            const unresolved: LegacyEntry[] = [];
            for (const entry of remaining) {
                const fallbackKey = attachmentLocatorKey(entry.parentCopy.sourceSessionId, entry.parentCopy.ref);
                const partial = fallbackResult.partialRetained?.get(fallbackKey);
                if (partial) {
                    retainedByLocator.set(entry.key, partial);
                } else {
                    unresolved.push(entry);
                }
            }
            if (!unresolved.length) return;
            if (unresolved.length === 1) {
                await retainLegacyChunk(unresolved, true);
                return;
            }
            const mid = Math.ceil(unresolved.length / 2);
            await retainLegacyChunk(unresolved.slice(0, mid), true);
            await retainLegacyChunk(unresolved.slice(mid), true);
            return;
        }
        throw new Error(`Failed to retain legacy delegated attachment from parent retained copy (HTTP ${fallbackResult.status})`);
    };
    for (const group of legacyBySource.values()) {
        const entries = [...group.values()];
        for (let offset = 0; offset < entries.length; offset += RETAIN_BATCH_SIZE) {
            await retainLegacyChunk(entries.slice(offset, offset + RETAIN_BATCH_SIZE));
        }
    }

    const rewritten = PortableContextArchiveSchema.parse({
        ...options.archive,
        snapshot: {
            ...options.archive.snapshot,
            items: options.archive.snapshot.items.map(item => ({
                ...item,
                ...(item.attachments ? {
                    attachments: item.attachments.map(attachment => {
                        const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
                        const retainedRef = retainedByLocator.get(attachmentLocatorKey(locator.sessionId, locator.ref));
                        return retainedRef ? { ...attachment, storage: { sessionId: options.childId, ref: retainedRef } } : attachment;
                    }),
                } : {}),
            })),
        },
    });
    return { archive: rewritten, sha256: sha256Hex(JSON.stringify(rewritten)) };
}

/**
 * Retain attachments for target ownership, upload, commit, and explicitly verify via live
 * thread_read probe that a delegated child worker can read the frozen parent snapshot before
 * turn 1 is dispatched. Fails loudly on any mismatch or capability gap; never silently degrades.
 */
export async function mountFrozenArchiveToChild(options: {
    serverUrl: string;
    token: string;
    parentId: string;
    childId: string;
    childPid: number;
    childMetadata: Metadata;
    childEncryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' };
    archive: PortableContextArchive;
    sha256: string;
    callSessionRpc: ApiMachineClient['callSessionRpc'];
    assertCurrent?: () => Promise<void> | void;
}): Promise<{ descriptor: PortableContextDescriptor; sha256: string }> {
    await options.assertCurrent?.();
    if (options.childMetadata.portableContextProtocol !== 1) {
        throw new Error('Delegated worker does not advertise portableContextProtocol=1; cannot mount frozen history');
    }
    const rawOriginal = JSON.stringify(options.archive);
    if (sha256Hex(rawOriginal) !== options.sha256) {
        throw new Error('Frozen parent archive digest mismatch before upload');
    }

    const hasAttachments = options.archive.snapshot.items.some(item => (item.attachments?.length ?? 0) > 0);
    let archiveToUpload = options.archive;
    let uploadSha256 = options.sha256;
    if (hasAttachments) {
        if (options.childMetadata.portableContextAttachmentStorage?.version !== 1
            || options.childMetadata.portableContextAttachmentStorage.hostPid !== options.childPid) {
            throw new Error('Delegated worker does not advertise portableContextAttachmentStorage=1; cannot mount attachments safely');
        }
        const retained = await retainArchiveAttachmentsForChild({
            serverUrl: options.serverUrl,
            token: options.token,
            childId: options.childId,
            parentId: options.parentId,
            archive: options.archive,
            assertCurrent: options.assertCurrent,
        });
        archiveToUpload = retained.archive;
        uploadSha256 = retained.sha256;
    }

    const raw = JSON.stringify(archiveToUpload);
    let payload = raw;
    let encoding: 'gzip-base64' | undefined;
    const supportsGzip = options.childMetadata.portableContextCompression?.gzip === true
        && options.childMetadata.portableContextCompression.hostPid === options.childPid;
    if (supportsGzip && raw.length >= MIN_COMPRESSED_UPLOAD_CHARS) {
        const compressed = gzipSync(raw).toString('base64');
        if (compressed.length < raw.length) {
            payload = compressed;
            encoding = 'gzip-base64';
        }
    }

    const snapshotId = archiveToUpload.snapshot.id;
    const chunkCount = Math.max(1, Math.ceil(payload.length / UPLOAD_CHUNK_CHARS));
    for (let index = 0; index < chunkCount; index += 1) {
        await options.assertCurrent?.();
        const chunk = payload.slice(index * UPLOAD_CHUNK_CHARS, (index + 1) * UPLOAD_CHUNK_CHARS);
        const reply = await options.callSessionRpc<{ success?: boolean }>(
            options.childId,
            options.childEncryption,
            'portable-context-upload',
            { action: 'append', snapshotId, index, chunk },
            30_000,
        );
        if (!reply?.success) {
            throw new Error(`Failed to upload portable history chunk ${index + 1}/${chunkCount} to delegated worker`);
        }
    }

    await options.assertCurrent?.();
    const committed = await options.callSessionRpc<{ success?: boolean; descriptor?: unknown }>(
        options.childId,
        options.childEncryption,
        'portable-context-upload',
        {
            action: 'commit',
            snapshotId,
            chunks: chunkCount,
            sha256: uploadSha256,
            ...(encoding ? { encoding } : {}),
        },
        30_000,
    );
    const parsedDescriptor = PortableContextDescriptorSchema.safeParse(committed?.descriptor);
    if (
        !committed?.success
        || !parsedDescriptor.success
        || parsedDescriptor.data.id !== snapshotId
        || parsedDescriptor.data.sha256 !== uploadSha256
        || parsedDescriptor.data.rootSessionId !== archiveToUpload.snapshot.rootSessionId
        || parsedDescriptor.data.sourceSessionId !== archiveToUpload.snapshot.sourceSessionId
        || !sameHistoryHeads(parsedDescriptor.data.heads, archiveToUpload.snapshot.heads)
    ) {
        throw new Error('Delegated worker did not confirm committed portable history descriptor');
    }

    await options.assertCurrent?.();
    const verifiedRaw = await options.callSessionRpc(
        options.childId,
        options.childEncryption,
        'portable-context-verify',
        { snapshotId, sha256: uploadSha256, ...(hasAttachments ? { attachmentsRetained: true } : {}) },
        30_000,
    );
    const verified = verifyReplySchema.safeParse(verifiedRaw);
    if (
        !verified.success
        || verified.data.snapshotId !== snapshotId
        || verified.data.sha256 !== uploadSha256
        || verified.data.total !== archiveToUpload.snapshot.items.length
    ) {
        throw new Error('Delegated worker failed live thread_read verification for mounted history');
    }

    return { descriptor: parsedDescriptor.data, sha256: uploadSha256 };
}
