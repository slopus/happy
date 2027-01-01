import { afterEach, describe, expect, it, vi } from 'vitest';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { claudeRemoteLauncher } from './claudeRemoteLauncher';
import type { Session } from './session';
import type { EnhancedMode } from './loop';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
    ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: vi.fn(),
}));
vi.mock('./utils/claudeCheckSession', () => ({ claudeCheckSession: () => true }));

afterEach(() => { vi.clearAllMocks(); });

/** One turn whose provider emits `extra` before its answer. */
async function noticesFor(extra: Record<string, unknown>): Promise<string[]> {
    const queue = new MessageQueue2<EnhancedMode>(hashObject);
    const handlers = new Map<string, () => Promise<unknown>>();
    const client = {
        sessionId: 'happy-session-1',
        rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
        updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
        setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
        setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
        applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        failClaudeLaunchTurn: vi.fn(),
    };
    vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
        yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
        for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
            yield extra;
            yield { type: 'assistant', uuid: 'uuid-1', session_id: 'claude-1', parent_tool_use_id: null,
                message: { id: 'msg-1', role: 'assistant', model: 'claude-opus-4-8', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1, output_tokens: 1 } } };
            yield { type: 'result', subtype: 'success', result: 'hi', is_error: false, uuid: 'result-1', session_id: 'claude-1' };
            void handlers.get('switch')!();
            return;
        }
    })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
    queue.push('hello', { permissionMode: 'default', model: 'claude-opus-5-5' });
    await claudeRemoteLauncher({
        lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
        sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
        api: { push: () => ({ sendSessionNotification: vi.fn() }) },
        consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
    } as unknown as Session);
    return client.sendSessionEvent.mock.calls.map(([event]) => event).filter(event => event.type === 'message').map(event => event.message);
}

// The shape Claude Code 2.1.285 emitted for a `refusal` stop from a local fake API.
const fallback = (overrides: Record<string, unknown> = {}) => ({
    type: 'system', subtype: 'model_refusal_fallback', trigger: 'refusal', direction: 'retry', scope: 'session',
    original_model: 'claude-opus-5-5', fallback_model: 'claude-opus-4-8', request_id: null,
    api_refusal_category: 'cyber', content: "Opus 5.5's safeguards flagged this session.", session_id: 'claude-1', uuid: 'fallback-1', ...overrides,
});

// Saycode specs/safeguard-refusal-guidance R3
describe('a turn the safeguards moved to another model', () => {
    it('tells the conversation which model answers from here on', async () => {
        await expect(noticesFor(fallback())).resolves.toContain(
            "Claude's safeguards flagged this request on Opus 5.5, so Opus 4.8 is answering. It may answer the next messages too.");
    });

    it('names a dated, single-number or unknown model ID without guessing', async () => {
        await expect(noticesFor(fallback({ original_model: 'claude-sonnet-5-20260801', fallback_model: 'vendor/모델-1' }))).resolves.toContain(
            "Claude's safeguards flagged this request on Sonnet 5, so vendor/모델-1 is answering. It may answer the next messages too.");
    });

    it('says nothing when only a subagent fell back, or when no fallback ran', async () => {
        for (const message of [fallback({ scope: 'local' }), { type: 'system', subtype: 'model_refusal_no_fallback', original_model: 'claude-opus-5-5', content: '' }]) {
            expect((await noticesFor(message)).filter(text => text.includes('safeguards'))).toEqual([]);
        }
    });
});
