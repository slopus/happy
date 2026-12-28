import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
    ListLinkedSessionsInputSchema,
    ReportBotMilestoneInputSchema,
    ReportTaskDoneInputSchema,
    SendSessionMessageInputSchema,
    type ListLinkedSessionsResponse,
    type SessionMailSendResponse,
} from '@slopus/happy-wire';

export const SESSION_MAIL_MCP_TOOL_NAMES = [
    'list_linked_sessions',
    'report_task_done',
    'report_bot_milestone',
    'send_session_message',
] as const;
export type SessionMailMcpToolName = typeof SESSION_MAIL_MCP_TOOL_NAMES[number];

type Invoke = (name: SessionMailMcpToolName, args: Record<string, unknown>) => Promise<CallToolResult>;

export function registerSessionMailMcpTools(server: McpServer, invoke: Invoke): void {
    server.registerTool('list_linked_sessions', {
        title: 'List Linked Paws Sessions',
        description: 'List linked parent, child, and sibling Paws sessions visible to this session, including each sessionId, relation, title, agent, status, and keepOpen flag. Use this to discover target session IDs before calling send_session_message.',
        inputSchema: ListLinkedSessionsInputSchema,
    }, async args => invoke('list_linked_sessions', ListLinkedSessionsInputSchema.parse(args)));

    server.registerTool('report_task_done', {
        title: 'Report Task Done to Parent Session',
        description: 'Send a structured task completion receipt to the linked parent session and wake it up. Call once when finishing a delegated or linked child task with a stable requestId, status (succeeded, failed, or blocked), concise summary, and optional details. If omitted on a delegated task, Paws automatically forwards your final reply as a fallback.',
        inputSchema: ReportTaskDoneInputSchema,
    }, async args => invoke('report_task_done', ReportTaskDoneInputSchema.parse(args)));

    server.registerTool('report_bot_milestone', {
        title: 'Report Progress Milestone to Parent Chat',
        description: 'Push a concise non-blocking progress milestone card into the linked parent Bot chat without waking or locking the parent turn. Use at major stages of long background tasks with a stable requestId, short stage label, summary, and optional status (running|done|blocked), details, notify (default true), or linked toSessionId.',
        inputSchema: ReportBotMilestoneInputSchema,
    }, async args => invoke('report_bot_milestone', ReportBotMilestoneInputSchema.parse(args)));

    server.registerTool('send_session_message', {
        title: 'Send Message to Linked Session',
        description: 'Send an asynchronous message, question, or reply to a linked parent, child, or sibling Paws session and wake it up. Supply a stable requestId, target toSessionId (from list_linked_sessions or parent context), optional kind (message, reply, or question; default message), concise subject, body, and optional replyToMailId when replying. Do not send courtesy replies to task_done or reply messages unless concrete follow-up is required.',
        inputSchema: SendSessionMessageInputSchema,
    }, async args => invoke('send_session_message', SendSessionMessageInputSchema.parse(args)));
}

export function sessionMailListToolResponse(response: ListLinkedSessionsResponse): CallToolResult {
    return {
        isError: !response.success,
        content: [{
            type: 'text',
            text: JSON.stringify(response),
        }],
    };
}

export function sessionMailSendToolResponse(response: SessionMailSendResponse): CallToolResult {
    return {
        isError: !response.success || !response.delivered,
        content: [{
            type: 'text',
            text: JSON.stringify(response),
        }],
    };
}
