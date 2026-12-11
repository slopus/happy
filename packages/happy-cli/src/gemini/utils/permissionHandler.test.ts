import { describe, expect, it, vi } from 'vitest';
import type { ApiSessionClient } from '@/api/apiSession';
import { GeminiPermissionHandler } from './permissionHandler';

function createHandler() {
    const rpcHandlers = new Map<string, (...args: unknown[]) => unknown>();
    let state: Record<string, unknown> = { requests: {}, completedRequests: {} };
    const session = {
        rpcHandlerManager: {
            registerHandler: vi.fn((name: string, handler: (...args: unknown[]) => unknown) => {
                rpcHandlers.set(name, handler);
            }),
        },
        updateAgentState: vi.fn((updater: (current: Record<string, unknown>) => Record<string, unknown>) => {
            state = updater(state);
        }),
    } as unknown as ApiSessionClient;
    return { handler: new GeminiPermissionHandler(session), getState: () => state };
}

describe('GeminiPermissionHandler start_session auto-approval', () => {
    it.each([
        ['start_session', 'call-1'],
        ['happy__start_session', 'call-2'],
        ['mcp__happy__start_session', 'call-3'],
        ['mcp_happy_start_session', 'call-4'],
        ['other', 'start_session-1765385846663'],
        ['list_linked_sessions', 'call-5'],
        ['happy__list_linked_sessions', 'call-6'],
        ['mcp__happy__list_linked_sessions', 'call-7'],
        ['mcp_happy_list_linked_sessions', 'call-8'],
        ['other', 'list_linked_sessions-1765385846664'],
        ['report_task_done', 'call-9'],
        ['happy__report_task_done', 'call-10'],
        ['mcp__happy__report_task_done', 'call-11'],
        ['mcp_happy_report_task_done', 'call-12'],
        ['other', 'report_task_done-1765385846665'],
        ['send_session_message', 'call-13'],
        ['happy__send_session_message', 'call-14'],
        ['mcp__happy__send_session_message', 'call-15'],
        ['mcp_happy_send_session_message', 'call-16'],
        ['other', 'send_session_message-1765385846666'],
    ])('auto-approves %s (%s) in default permission mode', async (toolName, toolCallId) => {
        const { handler } = createHandler();
        handler.setPermissionMode('default');
        await expect(handler.handleToolCall(toolCallId, toolName, { requestId: 'r1' })).resolves.toEqual({ decision: 'approved' });
    });

    it('does not auto-approve lookalike tool names or prefixes in default mode', async () => {
        const { handler, getState } = createHandler();
        handler.setPermissionMode('default');
        const pending = handler.handleToolCall('start_session_exec-1', 'start_session_exec', {});
        expect(Object.keys((getState().requests as Record<string, unknown>) ?? {})).toContain('start_session_exec-1');
        handler.reset('cleanup');
        await expect(pending).rejects.toThrow('Session reset');
    });
});
