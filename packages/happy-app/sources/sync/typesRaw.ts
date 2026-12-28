import * as z from 'zod';
import { isCuid } from '@paralleldrive/cuid2';
import {
    ToolPayloadBlobRefSchema,
    type ToolPayloadBlobRef,
    type McpAppPresentationV1,
    type McpAppResultV1,
    sessionToolCallEndEventSchema,
    sessionToolCallStartEventSchema,
    interactivePreviewEventSchema,
    htmlRenderEventSchema,
    asyncQuestionsSchema,
    getAsyncQuestions,
    type AsyncQuestion,
} from '@slopus/happy-wire';
import { MessageMetaSchema, MessageMeta } from './typesMessageMeta';

//
// Raw types
//

// Usage data type from Claude API
const usageDataSchema = z.object({
    input_tokens: z.number(),
    cache_creation_input_tokens: z.number().optional(),
    cache_read_input_tokens: z.number().optional(),
    output_tokens: z.number(),
    service_tier: z.string().optional(),
});

export type UsageData = z.infer<typeof usageDataSchema>;

const agentEventSchema = z.discriminatedUnion('type', [z.object({
    type: z.literal('switch'),
    mode: z.enum(['local', 'remote'])
}), z.object({
    type: z.literal('message'),
    message: z.string(),
}), z.object({
    type: z.literal('limit-reached'),
    endsAt: z.number(),
}), z.object({
    type: z.literal('ready'),
    terminal: z.literal(true).optional(),
}), z.object({
    type: z.literal('subagent-status'),
    subagent: z.string(),
    title: z.string().optional(),
    status: z.enum(['running', 'completed', 'failed', 'cancelled']),
})]);
export type AgentEvent = z.infer<typeof agentEventSchema>;

const sessionTextEventSchema = z.object({
    t: z.literal('text'),
    text: z.string(),
    thinking: z.boolean().optional(),
    delivery: z.literal('async').optional().catch(undefined),
    questions: asyncQuestionsSchema.optional().catch(undefined),
});

const sessionServiceMessageEventSchema = z.object({
    t: z.literal('service'),
    text: z.string(),
});

const sessionFileEventSchema = z.object({
    t: z.literal('file'),
    ref: z.string(),
    name: z.string(),
    size: z.number(),
    // Non-image attachments tag kind + mimeType so the chat bubble renders a
    // media/document card instead of an image thumbnail. Absent → image.
    kind: z.enum(['image', 'audio', 'video', 'file']).optional(),
    mimeType: z.string().optional(),
    encrypted: z.boolean().optional(),
    source: z.enum(['user', 'generated', 'browser_step']).optional(),
    browserStep: z.object({
        label: z.string().min(1),
        runId: z.string().min(1).optional(),
        skillName: z.enum(['ego-browser', 'ego-ops']).optional(),
    }).optional(),
    prompt: z.string().optional(),
    batchId: z.string().optional(),
    localPath: z.string().optional(),
    motionPhoto: z.object({
        videoOffset: z.number().int().nonnegative(),
        videoLength: z.number().int().positive(),
        mimeType: z.literal('video/mp4'),
    }).optional(),
    image: z.object({
        width: z.number(),
        height: z.number(),
        // Optional — native iOS image-picker has no Canvas to compute it.
        // FileView falls back to no blurry placeholder; the real picture
        // is decrypted on render anyway.
        thumbhash: z.string().optional(),
    }).optional(),
});

const sessionTurnStartEventSchema = z.object({
    t: z.literal('turn-start'),
});

const sessionStartEventSchema = z.object({
    t: z.literal('start'),
    title: z.string().optional(),
});

const sessionTurnEndEventSchema = z.object({
    t: z.literal('turn-end'),
    status: z.enum(['completed', 'failed', 'cancelled']),
});

const sessionStopEventSchema = z.object({
    t: z.literal('stop'),
    status: z.enum(['completed', 'failed', 'cancelled']).optional(),
});

// `deleting` is an internal cleanup transition. Old and current clients must
// present it as expired and must never retain a link while deletion is due.
const interactivePreviewMessageEventSchema = z.union([
    interactivePreviewEventSchema,
    interactivePreviewEventSchema.extend({ state: z.literal('deleting') }),
]).transform((preview): z.infer<typeof interactivePreviewEventSchema> => {
    if (preview.state !== 'deleting') return preview;
    const { url: _url, ...expired } = preview;
    return { ...expired, state: 'expired' };
});

const sessionInteractivePreviewEventSchema = z.object({
    t: z.literal('interactive-preview'),
    preview: interactivePreviewMessageEventSchema,
});

const sessionHtmlRenderEventSchema = z.object({
    t: z.literal('html-render'),
    htmlRender: htmlRenderEventSchema,
});

const sessionEventSchema = z.discriminatedUnion('t', [
    sessionTextEventSchema,
    sessionServiceMessageEventSchema,
    sessionToolCallStartEventSchema,
    sessionToolCallEndEventSchema,
    sessionFileEventSchema,
    sessionTurnStartEventSchema,
    sessionStartEventSchema,
    sessionTurnEndEventSchema,
    sessionStopEventSchema,
    sessionInteractivePreviewEventSchema,
    sessionHtmlRenderEventSchema,
]);

const sessionEnvelopeSchema = z.object({
    id: z.string(),
    time: z.number(),
    role: z.enum(['user', 'agent']),
    turn: z.string().optional(),
    subagent: z.string().refine((value) => isCuid(value), {
        message: 'subagent must be a cuid2 value',
    }).optional(),
    // Underlying agent-protocol message id (Claude's `uuid` in the JSONL)
    // — used as the rewind point for fork / duplicate. Optional for back-
    // compat with envelopes emitted before this field was wired through.
    claudeUuid: z.string().min(1).optional(),
    // Codex app-server item id for precise thread rollback points.
    codexItemId: z.string().min(1).optional(),
    ev: sessionEventSchema,
}).superRefine((envelope, ctx) => {
    if (envelope.ev.t === 'service' && envelope.role !== 'agent') {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'service events must use role "agent"',
            path: ['role'],
        });
    }
    if ((envelope.ev.t === 'start' || envelope.ev.t === 'stop') && envelope.role !== 'agent') {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${envelope.ev.t} events must use role "agent"`,
            path: ['role'],
        });
    }
});
type SessionEnvelope = z.infer<typeof sessionEnvelopeSchema>;

const rawTextContentSchema = z.object({
    type: z.literal('text'),
    text: z.string(),
}).passthrough();  // ROBUST: Accept unknown fields for future API compatibility
export type RawTextContent = z.infer<typeof rawTextContentSchema>;

const rawToolUseContentSchema = z.object({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(),
    input: z.any(),
    inputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
}).passthrough();  // ROBUST: Accept unknown fields preserved by transform
export type RawToolUseContent = z.infer<typeof rawToolUseContentSchema>;

const rawToolResultContentSchema = z.object({
    type: z.literal('tool_result'),
    tool_use_id: z.string(),
    outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
    content: z.union([z.array(z.object({ type: z.literal('text'), text: z.string() })), z.string()]),
    is_error: z.boolean().optional(),
    permissions: z.object({
        date: z.number(),
        result: z.enum(['approved', 'denied']),
        mode: z.enum(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo']).optional(),
        allowedTools: z.array(z.string()).optional(),
        decision: z.enum(['approved', 'approved_for_session', 'denied', 'abort']).optional(),
    }).optional(),
}).passthrough();  // ROBUST: Accept unknown fields for future API compatibility
export type RawToolResultContent = z.infer<typeof rawToolResultContentSchema>;

/**
 * Extended thinking content from Claude API
 * Contains model's reasoning process before generating the final response
 * Uses .passthrough() to preserve signature and other unknown fields
 */
const rawThinkingContentSchema = z.object({
    type: z.literal('thinking'),
    thinking: z.string(),
}).passthrough();  // ROBUST: Accept signature and future fields
export type RawThinkingContent = z.infer<typeof rawThinkingContentSchema>;

// ============================================================================
// WOLOG: Type-Safe Content Normalization via Zod Transform
// ============================================================================
// Accepts both hyphenated (Codex/Gemini) and underscore (Claude) formats
// Transforms all to canonical underscore format during validation
// Full type safety - no `unknown` types
// Source: Part D of the Expo Mobile Testing & Package Manager Agnostic System plan
// ============================================================================

/**
 * Hyphenated tool-call format from Codex/Gemini agents
 * Transforms to canonical tool_use format during validation
 * Uses .passthrough() to preserve unknown fields for future API compatibility
 */
const rawHyphenatedToolCallSchema = z.object({
    type: z.literal('tool-call'),
    callId: z.string(),
    id: z.string().optional(), // Some messages have both
    name: z.string(),
    input: z.any(),
    inputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
}).passthrough();  // ROBUST: Accept and preserve unknown fields
type RawHyphenatedToolCall = z.infer<typeof rawHyphenatedToolCallSchema>;

/**
 * Hyphenated tool-call-result format from Codex/Gemini agents
 * Transforms to canonical tool_result format during validation
 * Uses .passthrough() to preserve unknown fields for future API compatibility
 */
const rawHyphenatedToolResultSchema = z.object({
    type: z.literal('tool-call-result'),
    callId: z.string(),
    tool_use_id: z.string().optional(), // Some messages have both
    output: z.any(),
    outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
    content: z.any().optional(), // Some messages have both
    is_error: z.boolean().optional(),
}).passthrough();  // ROBUST: Accept and preserve unknown fields
type RawHyphenatedToolResult = z.infer<typeof rawHyphenatedToolResultSchema>;

/**
 * Input schema accepting ALL formats (both hyphenated and canonical)
 * Including Claude's extended thinking content type
 */
const rawAgentContentInputSchema = z.discriminatedUnion('type', [
    rawTextContentSchema,           // type: 'text' (canonical)
    rawToolUseContentSchema,        // type: 'tool_use' (canonical)
    rawToolResultContentSchema,     // type: 'tool_result' (canonical)
    rawThinkingContentSchema,       // type: 'thinking' (canonical)
    rawHyphenatedToolCallSchema,    // type: 'tool-call' (hyphenated)
    rawHyphenatedToolResultSchema,  // type: 'tool-call-result' (hyphenated)
]);
type RawAgentContentInput = z.infer<typeof rawAgentContentInputSchema>;

/**
 * Type-safe transform: Hyphenated tool-call → Canonical tool_use
 * ROBUST: Unknown fields preserved via object spread and .passthrough()
 */
function normalizeToToolUse(input: RawHyphenatedToolCall) {
    // Spread preserves all fields from input (passthrough fields included)
    return {
        ...input,
        type: 'tool_use' as const,
        id: input.callId,  // Codex uses callId, canonical uses id
    };
}

/**
 * Type-safe transform: Hyphenated tool-call-result → Canonical tool_result
 * ROBUST: Unknown fields preserved via object spread and .passthrough()
 */
function normalizeToToolResult(input: RawHyphenatedToolResult) {
    // Spread preserves all fields from input (passthrough fields included)
    return {
        ...input,
        type: 'tool_result' as const,
        tool_use_id: input.callId,  // Codex uses callId, canonical uses tool_use_id
        content: input.output ?? input.content ?? '',  // Codex uses output, canonical uses content
        is_error: input.is_error ?? false,
    };
}

/**
 * Schema that accepts both hyphenated and canonical formats.
 * Normalization happens via .preprocess() at root level to avoid Zod v4 "unmergable intersection" issue.
 * See: https://github.com/colinhacks/zod/discussions/2100
 *
 * Accepts: 'text' | 'tool_use' | 'tool_result' | 'thinking' | 'tool-call' | 'tool-call-result'
 * All types validated by their respective schemas with .passthrough() for unknown fields
 */
const rawAgentContentSchema = z.union([
    rawTextContentSchema,
    rawToolUseContentSchema,
    rawToolResultContentSchema,
    rawThinkingContentSchema,
    rawHyphenatedToolCallSchema,
    rawHyphenatedToolResultSchema,
]);
export type RawAgentContent = z.infer<typeof rawAgentContentSchema>;

const rawAgentRecordSchema = z.discriminatedUnion('type', [z.object({
    type: z.literal('output'),
    data: z.intersection(z.discriminatedUnion('type', [
        z.object({ type: z.literal('system') }),
        z.object({ type: z.literal('result'), result: z.string().nullish(), subtype: z.string().nullish(), is_error: z.boolean().nullish() }),
        z.object({ type: z.literal('summary'), summary: z.string() }),
        z.object({ type: z.literal('assistant'), message: z.object({ role: z.literal('assistant'), model: z.string(), content: z.array(rawAgentContentSchema), usage: usageDataSchema.optional() }), parent_tool_use_id: z.string().nullable().optional() }),
        z.object({ type: z.literal('user'), message: z.object({ role: z.literal('user'), content: z.union([z.string(), z.array(rawAgentContentSchema)]) }), parent_tool_use_id: z.string().nullable().optional(), toolUseResult: z.any().nullable().optional() }),
    ]), z.object({
        isSidechain: z.boolean().nullish(),
        isCompactSummary: z.boolean().nullish(),
        isMeta: z.boolean().nullish(),
        uuid: z.string().nullish(),
        parentUuid: z.string().nullish(),
    }).passthrough()),  // ROBUST: Accept CLI metadata fields (userType, cwd, sessionId, version, gitBranch, slug, requestId, timestamp)
}), z.object({
    type: z.literal('event'),
    id: z.string(),
    data: agentEventSchema
}), z.object({
    type: z.literal('codex'),
    data: z.discriminatedUnion('type', [
        z.object({ type: z.literal('reasoning'), message: z.string() }),
        z.object({ type: z.literal('message'), message: z.string() }),
        z.object({
            type: z.literal('tool-call'),
            callId: z.string(),
            input: z.any(),
            inputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            name: z.string(),
            id: z.string()
        }),
        z.object({
            type: z.literal('tool-call-result'),
            callId: z.string(),
            output: z.any(),
            outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            id: z.string()
        })
    ])
}), z.object({
    type: z.literal('session'),
    data: sessionEnvelopeSchema
}), z.object({
    // ACP (Agent Communication Protocol) - unified format for all agent providers
    type: z.literal('acp'),
    provider: z.enum(['gemini', 'codex', 'claude', 'opencode']),
    data: z.discriminatedUnion('type', [
        // Core message types
        z.object({ type: z.literal('reasoning'), message: z.string() }),
        z.object({ type: z.literal('message'), message: z.string() }),
        z.object({ type: z.literal('thinking'), text: z.string() }),
        // Tool interactions
        z.object({
            type: z.literal('tool-call'),
            callId: z.string(),
            input: z.any(),
            inputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            name: z.string(),
            id: z.string()
        }),
        z.object({
            type: z.literal('tool-result'),
            callId: z.string(),
            output: z.any(),
            outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            id: z.string(),
            isError: z.boolean().optional()
        }),
        // Hyphenated tool-call-result (for backwards compatibility with CLI)
        z.object({
            type: z.literal('tool-call-result'),
            callId: z.string(),
            output: z.any(),
            outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            id: z.string()
        }),
        // File operations
        z.object({
            type: z.literal('file-edit'),
            description: z.string(),
            filePath: z.string(),
            diff: z.string().optional(),
            oldContent: z.string().optional(),
            newContent: z.string().optional(),
            id: z.string()
        }),
        // Terminal/command output
        z.object({
            type: z.literal('terminal-output'),
            data: z.string(),
            outputBlob: ToolPayloadBlobRefSchema.optional().catch(undefined),
            callId: z.string()
        }),
        // Task lifecycle events
        z.object({ type: z.literal('task_started'), id: z.string() }),
        z.object({ type: z.literal('task_complete'), id: z.string() }),
        z.object({ type: z.literal('turn_aborted'), id: z.string() }),
        // Permissions
        z.object({
            type: z.literal('permission-request'),
            permissionId: z.string(),
            toolName: z.string(),
            description: z.string(),
            options: z.any().optional()
        }),
        // Usage/metrics
        z.object({ type: z.literal('token_count') }).passthrough()
    ])
})]);

/**
 * Preprocessor: Normalizes hyphenated content types to canonical before validation
 * This avoids Zod v4's "unmergable intersection" issue with transforms inside complex schemas
 * See: https://github.com/colinhacks/zod/discussions/2100
 */
function preprocessMessageContent(data: any): any {
    if (!data || typeof data !== 'object') return data;

    // Helper: normalize a single content item
    const normalizeContent = (item: any): any => {
        if (!item || typeof item !== 'object') return item;

        if (item.type === 'tool-call') {
            return normalizeToToolUse(item);
        }
        if (item.type === 'tool-call-result') {
            return normalizeToToolResult(item);
        }
        return item;
    };

    // Normalize assistant message content
    if (data.role === 'agent' && data.content?.type === 'output' && data.content?.data?.message?.content) {
        if (Array.isArray(data.content.data.message.content)) {
            data.content.data.message.content = data.content.data.message.content.map(normalizeContent);
        }
    }

    // Normalize user message content
    if (data.role === 'agent' && data.content?.type === 'output' && data.content?.data?.type === 'user' && Array.isArray(data.content.data.message?.content)) {
        data.content.data.message.content = data.content.data.message.content.map(normalizeContent);
    }

    // Accept new session wrapper shape and normalize to canonical wrapped shape.
    // New shape:
    // { role: 'session', content: { id, role, turn?, subagent?, ev }, meta? }
    if (data.role === 'session' && data.content && typeof data.content === 'object') {
        const content = data.content as Record<string, unknown>;
        const looksLikeEnvelope = content.type !== 'session'
            && typeof content.id === 'string'
            && typeof content.role === 'string'
            && content.ev !== undefined;
        if (looksLikeEnvelope) {
            data.content = {
                type: 'session',
                data: content,
            };
        }
    }

    return data;
}

const rawRecordSchema = z.preprocess(
    preprocessMessageContent,
    z.discriminatedUnion('role', [
        z.object({
            role: z.literal('agent'),
            content: rawAgentRecordSchema,
            meta: MessageMetaSchema.optional()
        }),
        z.object({
            role: z.literal('user'),
            content: z.object({
                type: z.literal('text'),
                text: z.string()
            }),
            meta: MessageMetaSchema.optional()
        }),
        z.object({
            role: z.literal('session'),
            content: z.object({
                type: z.literal('session'),
                data: sessionEnvelopeSchema
            }),
            meta: MessageMetaSchema.optional()
        })
    ])
);

export type RawRecord = z.infer<typeof rawRecordSchema>;

// Export schemas for validation
export const RawRecordSchema = rawRecordSchema;


//
// Normalized types
//

type NormalizedAgentContent =
    {
        type: 'text';
        text: string;
        uuid: string;
        parentUUID: string | null;
    } | {
        type: 'thinking';
        thinking: string;
        uuid: string;
        parentUUID: string | null;
    } | {
        type: 'tool-call';
        id: string;
        name: string;
        input: any;
        inputBlob?: ToolPayloadBlobRef;
        description: string | null;
        mcpApp?: McpAppPresentationV1;
        uuid: string;
        parentUUID: string | null;
    } | {
        type: 'tool-result'
        tool_use_id: string;
        content: any;
        outputBlob?: ToolPayloadBlobRef;
        is_error: boolean;
        status?: 'completed' | 'failed' | 'cancelled';
        exitCode?: number;
        failure?: {
            code?: string;
            summary: string;
            detail?: string;
        };
        mcpAppResult?: McpAppResultV1;
        uuid: string;
        parentUUID: string | null;
        permissions?: {
            date: number;
            result: 'approved' | 'denied';
            mode?: string;
            allowedTools?: string[];
            decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort';
        };
    } | {
        type: 'summary',
        summary: string;
    } | {
        type: 'sidechain'
        uuid: string;
        prompt: string
    } | {
        type: 'subagent-status';
        uuid: string;
        parentUUID: string;
        subagent: string;
        title?: string;
        status: 'running' | 'completed' | 'failed' | 'cancelled';
    };

export type NormalizedMessage = ({
    role: 'user'
    content: {
        type: 'text';
        text: string;
    }
} | {
    role: 'agent'
    content: NormalizedAgentContent[]
} | {
    role: 'event'
    content: AgentEvent
}) & {
    id: string,
    localId: string | null,
    createdAt: number,
    isSidechain: boolean,
    meta?: MessageMeta,
    usage?: UsageData,
    /**
     * Underlying Claude `uuid` for this message — used as the rewind point
     * for the session fork / duplicate flow. Optional because some message
     * sources (legacy events, server-emitted control messages) have none.
     */
    claudeUuid?: string,
    codexItemId?: string,
    asyncQuestion?: { id: string; questions: AsyncQuestion[] },
    /** Display-only correlation with transient root-agent text; never a cursor. */
    streamKey?: { turnId: string; itemId?: string },
};

function normalizeSessionEnvelope(
    envelope: SessionEnvelope,
    localId: string | null,
    createdAt: number,
    meta: MessageMeta | undefined,
): NormalizedMessage | null {
    // Session protocol requires turn id on all agent-originated envelopes.
    // Drop malformed agent events without turn to avoid attaching stray messages.
    const isBotMilestoneEnvelope = envelope.ev.t === 'text'
        && envelope.ev.delivery === 'async'
        && Boolean(meta?.botMilestone);
    if (envelope.role === 'agent' && !envelope.turn && envelope.ev.t !== 'interactive-preview' && envelope.ev.t !== 'html-render' && !isBotMilestoneEnvelope) {
        return null;
    }

    const messageId = envelope.id;
    const messageCreatedAt = envelope.time;
    const parentUUID = envelope.subagent ?? null;
    const isSidechain = parentUUID !== null;
    const contentUUID = envelope.id;

    if (envelope.ev.t === 'turn-start') {
        return null;
    }

    if (envelope.ev.t === 'start' || envelope.ev.t === 'stop') {
        if (!envelope.subagent) {
            return null;
        }

        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain: true,
            content: [{
                type: 'subagent-status',
                uuid: contentUUID,
                parentUUID: envelope.subagent,
                subagent: envelope.subagent,
                ...(envelope.ev.t === 'start' && envelope.ev.title ? { title: envelope.ev.title } : {}),
                status: envelope.ev.t === 'start' ? 'running' : (envelope.ev.status ?? 'completed'),
            }],
            meta,
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'turn-end') {
        // A child's terminal event must not become the parent session's ready
        // signal. Child presentation is handled by its start/stop envelopes.
        if (envelope.subagent) return null;
        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'event',
            isSidechain: false,
            content: { type: 'ready', terminal: true },
            meta,
            ...(!envelope.subagent && envelope.turn ? { streamKey: { turnId: envelope.turn } } : {}),
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'service') {
        if (envelope.role !== 'agent') {
            return null;
        }

        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain,
            content: [{
                type: 'text',
                text: envelope.ev.text,
                uuid: contentUUID,
                parentUUID
            }],
            meta
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'interactive-preview') {
        if (envelope.role !== 'agent') return null;
        const callId = `interactive-preview-${envelope.ev.preview.id}`;
        return {
            id: messageId, localId, createdAt: messageCreatedAt, role: 'agent', isSidechain: false,
            content: [
                { type: 'tool-call', id: callId, name: 'interactive-preview', input: envelope.ev.preview, description: null, uuid: contentUUID, parentUUID: null },
                { type: 'tool-result', tool_use_id: callId, content: null, is_error: envelope.ev.preview.state === 'failed', status: envelope.ev.preview.state === 'failed' ? 'failed' : 'completed', uuid: `${contentUUID}-result`, parentUUID: null },
            ],
            meta,
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'html-render') {
        if (envelope.role !== 'agent') return null;
        const callId = `html-render-${envelope.ev.htmlRender.id}`;
        return {
            id: messageId, localId, createdAt: messageCreatedAt, role: 'agent', isSidechain: false,
            content: [
                { type: 'tool-call', id: callId, name: 'html-render', input: envelope.ev.htmlRender, description: null, uuid: contentUUID, parentUUID: null },
                { type: 'tool-result', tool_use_id: callId, content: null, is_error: false, status: 'completed', uuid: `${contentUUID}-result`, parentUUID: null },
            ],
            meta,
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'text') {
        if (envelope.role === 'user') {
            return {
                id: messageId,
                localId,
                createdAt: messageCreatedAt,
                role: 'user',
                isSidechain: false,
                content: {
                    type: 'text',
                    text: envelope.ev.text
                },
                meta,
                claudeUuid: envelope.claudeUuid,
                codexItemId: envelope.codexItemId,
            } satisfies NormalizedMessage;
        }

        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain,
            content: [
                envelope.ev.thinking ? {
                    type: 'thinking',
                    thinking: envelope.ev.text,
                    uuid: contentUUID,
                    parentUUID
                } : {
                    type: 'text',
                    text: envelope.ev.text,
                    uuid: contentUUID,
                    parentUUID
                }
            ],
            meta,
            claudeUuid: envelope.claudeUuid,
            codexItemId: envelope.codexItemId,
            ...(!isSidechain && !envelope.ev.thinking && envelope.codexItemId && getAsyncQuestions(envelope.ev.delivery, envelope.ev.questions)
                ? { asyncQuestion: { id: envelope.codexItemId, questions: envelope.ev.questions! } } : {}),
            ...(!isSidechain && !envelope.ev.thinking && envelope.turn && envelope.codexItemId
                ? { streamKey: { turnId: envelope.turn, itemId: envelope.codexItemId } } : {}),
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'tool-call-start') {
        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain,
            content: [{
                type: 'tool-call',
                id: envelope.ev.call,
                name: envelope.ev.name || 'unknown',
                input: envelope.ev.args,
                ...(envelope.ev.argsBlob ? { inputBlob: envelope.ev.argsBlob } : {}),
                description: envelope.ev.description,
                ...(envelope.ev.mcpApp ? { mcpApp: envelope.ev.mcpApp } : {}),
                uuid: contentUUID,
                parentUUID
            }],
            meta
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'tool-call-end') {
        const status = envelope.ev.status === 'cancelled'
            ? 'cancelled'
            : envelope.ev.error ? 'failed' : envelope.ev.status;
        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain,
            content: [{
                type: 'tool-result',
                tool_use_id: envelope.ev.call,
                ...(envelope.ev.outputBlob ? { outputBlob: envelope.ev.outputBlob } : {}),
                content: Object.hasOwn(envelope.ev, 'output') ? envelope.ev.output : envelope.ev.error?.detail ?? envelope.ev.error?.summary ?? null,
                is_error: status === 'failed',
                ...(envelope.ev.exitCode === undefined ? {} : { exitCode: envelope.ev.exitCode }),
                ...(status ? { status } : {}),
                ...(envelope.ev.error ? { failure: envelope.ev.error } : {}),
                ...(envelope.ev.mcpAppResult ? { mcpAppResult: envelope.ev.mcpAppResult } : {}),
                uuid: contentUUID,
                parentUUID
            }],
            meta
        } satisfies NormalizedMessage;
    }

    if (envelope.ev.t === 'file') {
        const maybeImageMetadata = envelope.ev.image
            ? {
                image: {
                    width: envelope.ev.image.width,
                    height: envelope.ev.image.height,
                    thumbhash: envelope.ev.image.thumbhash
                }
            }
            : {};

        // File events carry no separate "completed" wire signal — the upload
        // is already finished by the time the event is sent. Emit the
        // tool-call AND a paired tool-result in the same message so the
        // reducer's Phase 2 + Phase 3 see both halves and the tool flips
        // straight to "completed". Without this the chat bubble shows a
        // forever-spinning indicator next to the attachment.
        return {
            id: messageId,
            localId,
            createdAt: messageCreatedAt,
            role: 'agent',
            isSidechain,
            content: [
                {
                    type: 'tool-call',
                    id: messageId,
                    name: 'file',
                    input: {
                        ref: envelope.ev.ref,
                        name: envelope.ev.name,
                        size: envelope.ev.size,
                        ...(envelope.ev.kind ? { kind: envelope.ev.kind } : {}),
                        ...(envelope.ev.mimeType ? { mimeType: envelope.ev.mimeType } : {}),
                        ...(envelope.ev.encrypted !== undefined ? { encrypted: envelope.ev.encrypted } : {}),
                        ...(envelope.ev.source ? { source: envelope.ev.source } : {}),
                        ...(envelope.ev.browserStep ? { browserStep: envelope.ev.browserStep } : {}),
                        ...(envelope.ev.prompt ? { prompt: envelope.ev.prompt } : {}),
                        ...(envelope.ev.batchId ? { batchId: envelope.ev.batchId } : {}),
                        ...(envelope.ev.localPath ? { localPath: envelope.ev.localPath } : {}),
                        ...(envelope.ev.motionPhoto ? { motionPhoto: envelope.ev.motionPhoto } : {}),
                        ...maybeImageMetadata
                    },
                    description: envelope.ev.source === 'browser_step'
                        ? `Browser step: ${envelope.ev.browserStep?.label ?? envelope.ev.name}`
                        : envelope.ev.kind === 'audio' || envelope.ev.kind === 'video'
                        ? `Attached ${envelope.ev.kind}: ${envelope.ev.name}`
                        : envelope.ev.image
                            ? `${envelope.ev.source === 'generated' ? 'Generated image' : 'Attached image'}: ${envelope.ev.name} (${envelope.ev.image.width}x${envelope.ev.image.height})`
                            : `Attached file: ${envelope.ev.name}`,
                    uuid: contentUUID,
                    parentUUID
                },
                {
                    type: 'tool-result',
                    tool_use_id: messageId,
                    content: null,
                    is_error: false,
                    uuid: `${contentUUID}:result`,
                    parentUUID: contentUUID
                }
            ],
            meta
        } satisfies NormalizedMessage;
    }

    return null;
}

export function normalizeRawMessage(id: string, localId: string | null, createdAt: number, raw: RawRecord): NormalizedMessage | null {
    // Zod transform handles normalization during validation
    let parsed = rawRecordSchema.safeParse(raw);
    if (!parsed.success) {
        const rawObj = raw as any;
        const msgType = rawObj?.content?.data?.type ?? rawObj?.content?.type ?? 'unknown';
        console.warn(`Unrecognized message type: ${msgType} (id: ${id})`);
        return null;
    }
    raw = parsed.data;
    if (raw.role === 'user') {
        return {
            id,
            localId,
            createdAt,
            role: 'user',
            content: raw.content,
            isSidechain: false,
            meta: raw.meta,
        };
    }
    if (raw.role === 'session') {
        return normalizeSessionEnvelope(
            raw.content.data,
            localId,
            createdAt,
            raw.meta,
        );
    }
    if (raw.role === 'agent') {
        if (raw.content.type === 'output') {

            // Skip Meta messages
            if (raw.content.data.isMeta) {
                return null;
            }

            // Skip compact summary messages
            if (raw.content.data.isCompactSummary) {
                return null;
            }

            // Handle Result messages (e.g. slash command errors like "Unknown skill: mcp")
            if (raw.content.data.type === 'result') {
                const resultText = raw.content.data.result;
                if (resultText) {
                    return {
                        id,
                        localId,
                        createdAt,
                        role: 'agent',
                        content: [{
                            type: 'text' as const,
                            text: resultText,
                            uuid: raw.content.data.uuid ?? id,
                            parentUUID: raw.content.data.parentUuid ?? null,
                        }],
                        isSidechain: false,
                        meta: raw.meta,
                    } satisfies NormalizedMessage;
                }
                return null;
            }

            // Handle Assistant messages (including sidechains)
            if (raw.content.data.type === 'assistant') {
                if (!raw.content.data.uuid) {
                    return null;
                }
                let content: NormalizedAgentContent[] = [];
                for (let c of raw.content.data.message.content) {
                    if (c.type === 'text') {
                        content.push({
                            ...c,  // WOLOG: Preserve all fields including unknown ones
                            uuid: raw.content.data.uuid,
                            parentUUID: raw.content.data.parentUuid ?? null
                        } as NormalizedAgentContent);
                    } else if (c.type === 'thinking') {
                        content.push({
                            ...c,  // WOLOG: Preserve all fields including unknown ones (signature, etc.)
                            uuid: raw.content.data.uuid,
                            parentUUID: raw.content.data.parentUuid ?? null
                        } as NormalizedAgentContent);
                    } else if (c.type === 'tool_use') {
                        let description: string | null = null;
                        if (typeof c.input === 'object' && c.input !== null && 'description' in c.input && typeof c.input.description === 'string') {
                            description = c.input.description;
                        }
                        content.push({
                            ...c,  // WOLOG: Preserve all fields including unknown ones
                            type: 'tool-call',
                            description,
                            uuid: raw.content.data.uuid,
                            parentUUID: raw.content.data.parentUuid ?? null
                        } as NormalizedAgentContent);
                    }
                }
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: raw.content.data.isSidechain ?? false,
                    content,
                    meta: raw.meta,
                    usage: raw.content.data.message.usage
                };
            } else if (raw.content.data.type === 'user') {
                if (!raw.content.data.uuid) {
                    return null;
                }

                // Handle sidechain user messages
                if (raw.content.data.isSidechain && raw.content.data.message && typeof raw.content.data.message.content === 'string') {
                    // Return as a special agent message with sidechain content
                    return {
                        id,
                        localId,
                        createdAt,
                        role: 'agent',
                        isSidechain: true,
                        content: [{
                            type: 'sidechain',
                            uuid: raw.content.data.uuid,
                            prompt: raw.content.data.message.content
                        }]
                    };
                }

                // Handle regular user messages
                if (raw.content.data.message && typeof raw.content.data.message.content === 'string') {
                    return {
                        id,
                        localId,
                        createdAt,
                        role: 'user',
                        isSidechain: false,
                        content: {
                            type: 'text',
                            text: raw.content.data.message.content
                        },
                        claudeUuid: raw.content.data.uuid,
                    };
                }

                // Handle tool results
                let content: NormalizedAgentContent[] = [];
                if (typeof raw.content.data.message.content === 'string') {
                    content.push({
                        type: 'text',
                        text: raw.content.data.message.content,
                        uuid: raw.content.data.uuid,
                        parentUUID: raw.content.data.parentUuid ?? null
                    });
                } else {
                    for (let c of raw.content.data.message.content) {
                        if (c.type === 'tool_result') {
                            content.push({
                                ...c,  // WOLOG: Preserve all fields including unknown ones
                                type: 'tool-result',
                                content: raw.content.data.toolUseResult ? raw.content.data.toolUseResult : (typeof c.content === 'string' ? c.content : c.content?.[0]?.text ?? ''),
                                is_error: c.is_error || false,
                                uuid: raw.content.data.uuid,
                                parentUUID: raw.content.data.parentUuid ?? null,
                                permissions: c.permissions ? {
                                    date: c.permissions.date,
                                    result: c.permissions.result,
                                    mode: c.permissions.mode,
                                    allowedTools: c.permissions.allowedTools,
                                    decision: c.permissions.decision
                                } : undefined
                            } as NormalizedAgentContent);
                        }
                    }
                }
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: raw.content.data.isSidechain ?? false,
                    content,
                    meta: raw.meta
                };
            }
        }
        if (raw.content.type === 'event') {
            return {
                id,
                localId,
                createdAt,
                role: 'event',
                content: raw.content.data,
                isSidechain: false,
            };
        }
        if (raw.content.type === 'codex') {
            if (raw.content.data.type === 'message') {
                // Cast codex messages to agent text messages
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'text',
                        text: raw.content.data.message,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                };
            }
            if (raw.content.data.type === 'reasoning') {
                // Cast codex messages to agent text messages
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'text',
                        text: raw.content.data.message,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'tool-call') {
                // Cast tool calls to agent tool-call messages
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-call',
                        id: raw.content.data.callId,
                        name: raw.content.data.name || 'unknown',
                        input: raw.content.data.input,
                        ...(raw.content.data.inputBlob ? { inputBlob: raw.content.data.inputBlob } : {}),
                        description: null,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'tool-call-result') {
                // Cast tool call results to agent tool-result messages
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-result',
                        tool_use_id: raw.content.data.callId,
                        content: raw.content.data.output,
                        ...(raw.content.data.outputBlob ? { outputBlob: raw.content.data.outputBlob } : {}),
                        is_error: false,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
        }
        if (raw.content.type === 'session') {
            return normalizeSessionEnvelope(raw.content.data, localId, createdAt, raw.meta);
        }
        // ACP (Agent Communication Protocol) - unified format for all agent providers
        if (raw.content.type === 'acp') {
            if (raw.content.data.type === 'message') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'text',
                        text: raw.content.data.message,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'reasoning') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'text',
                        text: raw.content.data.message,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'tool-call') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-call',
                        id: raw.content.data.callId,
                        name: raw.content.data.name || 'unknown',
                        input: raw.content.data.input,
                        ...(raw.content.data.inputBlob ? { inputBlob: raw.content.data.inputBlob } : {}),
                        description: null,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'tool-result') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-result',
                        tool_use_id: raw.content.data.callId,
                        content: raw.content.data.output,
                        ...(raw.content.data.outputBlob ? { outputBlob: raw.content.data.outputBlob } : {}),
                        is_error: raw.content.data.isError ?? false,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            // Handle hyphenated tool-call-result (backwards compatibility)
            if (raw.content.data.type === 'tool-call-result') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-result',
                        tool_use_id: raw.content.data.callId,
                        content: raw.content.data.output,
                        ...(raw.content.data.outputBlob ? { outputBlob: raw.content.data.outputBlob } : {}),
                        is_error: false,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'thinking') {
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'thinking',
                        thinking: raw.content.data.text,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'file-edit') {
                // Map file-edit to tool-call for UI rendering
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-call',
                        id: raw.content.data.id,
                        name: 'file-edit',
                        input: {
                            filePath: raw.content.data.filePath,
                            description: raw.content.data.description,
                            diff: raw.content.data.diff,
                            oldContent: raw.content.data.oldContent,
                            newContent: raw.content.data.newContent
                        },
                        description: raw.content.data.description,
                        uuid: raw.content.data.id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'terminal-output') {
                // Map terminal-output to tool-result
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-result',
                        tool_use_id: raw.content.data.callId,
                        content: raw.content.data.data,
                        ...(raw.content.data.outputBlob ? { outputBlob: raw.content.data.outputBlob } : {}),
                        is_error: false,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            if (raw.content.data.type === 'permission-request') {
                // Map permission-request to tool-call for UI to show permission dialog
                return {
                    id,
                    localId,
                    createdAt,
                    role: 'agent',
                    isSidechain: false,
                    content: [{
                        type: 'tool-call',
                        id: raw.content.data.permissionId,
                        name: raw.content.data.toolName,
                        input: raw.content.data.options ?? {},
                        description: raw.content.data.description,
                        uuid: id,
                        parentUUID: null
                    }],
                    meta: raw.meta
                } satisfies NormalizedMessage;
            }
            // Task lifecycle events (task_started, task_complete, turn_aborted) and token_count
            // are status/metrics - skip normalization, they don't need UI rendering
        }
    }
    return null;
}
