import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { noteInputControlReportTarget, resetInputControlReportForTest } from '@/inputControl/report';
import { recordInputControlPolicy, resetInputControlPolicyForTest } from '@/inputControl/rule';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';
import { claudeRemoteLauncher } from './claudeRemoteLauncher';
import type { EnhancedMode } from './loop';
import type { Session } from './session';

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
    ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: vi.fn(),
}));

/*
 * The organization's input control at the remote launcher's turn boundary (aplus-dev-studio-desktop
 * specs/org-input-control R9): a person's message holding what the rule blocks never reaches Claude. It still
 * ends as a turn — the reason, then `failed` — like an organization requirements refusal, and the next message
 * runs. A steer into the running turn is refused with the same sentence.
 */

const REFUSAL = '조직 보안 정책(입력 통제)으로 이 메시지를 AI에 보내지 않았어요. '
    + '찾은 항목: 주민·외국인등록번호 1건(900101-1••••••). 해당 내용을 지우고 다시 보내 주세요.';

let home: string;
/** What the organization was told this session refused (R20·R21). */
const reports: unknown[] = [];
beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'launcher-input-control-'));
    resetInputControlPolicyForTest();
    const body = { inputControl: { version: 1, categories: ['rrn'], keywords: [] } };
    recordInputControlPolicy('token-a', { kind: 'response', body }, join(home, 'policy'));
    reports.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
        reports.push(JSON.parse(String(init.body)).items);
        return new Response(null, { status: 204 });
    }));
    noteInputControlReportTarget(body, { configUrl: 'https://saycode.ai/api/me/mcp-config', token: 'token-a', machineId: 'pc-1' });
});
afterEach(() => {
    vi.unstubAllGlobals();
    resetInputControlReportForTest();
    resetInputControlPolicyForTest();
    rmSync(home, { recursive: true, force: true });
});

function harness(onMessage: (content: unknown, handlers: Map<string, (params?: unknown) => Promise<unknown>>) => Promise<void> | void = () => {}) {
    const queue = new MessageQueue2<EnhancedMode>(hashObject);
    const handlers = new Map<string, (params?: unknown) => Promise<unknown>>();
    const order: string[] = [];
    const received: unknown[] = [];
    const client = {
        sessionId: 'input-control-test',
        rpcHandlerManager: { registerHandler: (name: string, handler: (params?: unknown) => Promise<unknown>) => handlers.set(name, handler) },
        updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
        setClaudeRuntimeAccount: vi.fn(),
        sendClaudeSessionMessage: vi.fn((record: { type?: string; message?: { content?: Array<{ text?: string }> } }) => {
            if (record.type === 'assistant') order.push(`assistant:${record.message?.content?.[0]?.text ?? ''}`);
        }),
        sendStreamDelta: vi.fn(),
        setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
        applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(),
        closeClaudeSessionTurn: vi.fn((status: string) => order.push(`turn-end:${status}`)),
        sendSessionEvent: vi.fn(),
    };
    vi.mocked(query).mockImplementation(({ prompt }) => {
        const response = (async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                received.push(message.message.content);
                order.push(`provider:${String(message.message.content)}`);
                await onMessage(message.message.content, handlers);
                yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received.length}` };
                void handlers.get('switch')!();
                return;
            }
        })();
        return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
    });
    const session = {
        lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
        cancelLessonReview: vi.fn(),
        sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
        api: { push: () => ({ sendSessionNotification: vi.fn() }) },
        consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
    } as unknown as Session;
    return { queue, order, received, session };
}

describe('remote launcher under organization input control', () => {
    it('refuses a message holding what the rule blocks and runs the next one', async () => {
        const { queue, order, received, session } = harness();
        queue.push('고객 주민번호는 900101-1234567 입니다', { permissionMode: 'default' });
        queue.push('다음 질문', { permissionMode: 'default', model: 'other' });

        await claudeRemoteLauncher(session);

        expect(received).toEqual(['다음 질문']);
        const transcript = order.filter((entry) => !entry.startsWith('provider:'));
        expect(transcript).toEqual([`assistant:${REFUSAL}`, 'turn-end:failed', 'turn-end:completed']);
        expect(reports).toEqual([[{ kind: 'rrn', count: 1 }]]);
    });

    it('judges the person\'s own text, not the continuation or title instruction runClaude added to it', async () => {
        const { queue, order, received, session } = harness();
        const queued = '<saycode_continuation_context>고객 주민번호는 900101-1234567</saycode_continuation_context>\n이어서 정리해 줘';
        queue.push(queued, { permissionMode: 'default' }, undefined, undefined, undefined, undefined, undefined, '이어서 정리해 줘');

        await claudeRemoteLauncher(session);

        expect(received).toEqual([queued]);
        expect(order.filter((entry) => !entry.startsWith('provider:'))).toEqual(['turn-end:completed']);
        expect(reports).toEqual([]);
    });

    it('refuses a message runClaude queued isolated alone, so the next one in the same mode still runs with its continuation', async () => {
        const { queue, order, received, session } = harness();
        const refused = '고객 주민번호는 900101-1234567';
        const queued = '<saycode_continuation_context>이전 대화</saycode_continuation_context>\n이어서 정리해 줘';
        queue.push(refused, { permissionMode: 'default' }, undefined, undefined, undefined, undefined, undefined, refused, true);
        queue.push(queued, { permissionMode: 'default' }, undefined, undefined, undefined, undefined, undefined, '이어서 정리해 줘');

        await claudeRemoteLauncher(session);

        expect(received).toEqual([queued]);
        expect(order.filter((entry) => !entry.startsWith('provider:'))).toEqual([`assistant:${REFUSAL}`, 'turn-end:failed', 'turn-end:completed']);
    });

    it('refuses a steer holding what the rule blocks before it reaches the running turn', async () => {
        const steers: unknown[] = [];
        const { queue, received, session } = harness(async (_content, handlers) => {
            steers.push(await handlers.get('steer')!({ text: '이것도 900101-1234567' }));
        });
        queue.push('첫 질문', { permissionMode: 'default' });

        await claudeRemoteLauncher(session);

        expect(steers).toEqual([{ success: false, error: REFUSAL }]);
        expect(received).toEqual(['첫 질문']);
        expect(reports).toEqual([[{ kind: 'rrn', count: 1 }]]);
    });
});
