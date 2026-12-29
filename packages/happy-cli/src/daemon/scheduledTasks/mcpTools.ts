/** Common HTTP/stdio MCP tool registrations for Paws scheduled & webhook tasks. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
    MAX_WEBHOOK_FILTERS,
    ScheduledTaskAgentSchema,
    ScheduledTaskPermissionModeSchema,
    ScheduledTaskWebhookFilterSchema,
} from '@slopus/happy-wire';

export const SCHEDULED_TASK_MCP_WRITE_TOOL_NAMES = [
    'schedule_task',
    'delete_scheduled_task',
    'run_scheduled_task_now',
] as const;

export const SCHEDULED_TASK_MCP_TOOL_NAMES = [
    'schedule_task',
    'list_scheduled_tasks',
    'delete_scheduled_task',
    'run_scheduled_task_now',
] as const;

export type ScheduledTaskMcpToolName = typeof SCHEDULED_TASK_MCP_TOOL_NAMES[number];

export const ScheduledTaskMcpPermissionModeSchema = ScheduledTaskPermissionModeSchema;

export const ScheduleTaskMcpInputSchema = z.object({
    taskId: z.string().uuid().optional().describe('Pass an existing taskId on this machine to update/pause/resume it; omit to create a new task.'),
    title: z.string().trim().min(1).max(200).optional().describe('Short display title (defaults to first line of prompt on create).'),
    prompt: z.string().trim().min(1).max(100000).optional().describe('Task instruction. Required on create. For webhook tasks, supports {{body.url}}, {{body.path}}, {{headers.name}}, {{query.name}}, {{body}}, {{request}}.'),
    scheduleType: z.enum(['interval', 'daily', 'weekly', 'once', 'webhook']).optional().describe('Trigger type: interval (every N minutes), daily, weekly, once, or webhook. Required on create.'),
    intervalMinutes: z.number().int().min(1).max(525600).optional().describe('Minutes between runs when scheduleType is interval (min 1, e.g. 5 for every 5 minutes).'),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional().describe('Local HH:mm (24h) when scheduleType is daily or weekly, e.g. 09:00.'),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional().describe('Weekdays for weekly schedule (0=Sun..6=Sat).'),
    runAt: z.string().min(1).max(64).optional().describe('ISO-8601 date-time with offset for once schedule, e.g. 2026-12-11T17:00:00+08:00.'),
    timezone: z.string().min(1).max(100).optional().describe('IANA timezone, e.g. Asia/Shanghai (defaults to machine local timezone).'),
    enabled: z.boolean().optional().describe('Whether the schedule/task is active (default true). Set false to pause.'),
    bindToCurrentSession: z.boolean().optional().describe('When true, runs post into this session (default true for time schedules, false for webhook tasks).'),
    newChatEachRun: z.boolean().optional().describe('When true, each run starts a fresh session.'),
    silentWhenNoop: z.boolean().optional().describe('When true, routine checks with nothing actionable reply with [PAWS_SILENT_NOOP] and stay quiet (no unread noise), surfacing only real findings/deliverables.'),
    directory: z.string().min(1).max(4096).optional().describe('Working directory (defaults to current session directory).'),
    agent: ScheduledTaskAgentSchema.optional().describe('Execution agent (defaults to current session agent).'),
    permissionMode: ScheduledTaskMcpPermissionModeSchema.optional().describe('Permission policy: read-only (default when omitted on create), default (interactive approvals), acceptEdits (not available on Antigravity), plan, or yolo (unattended full access).'),
    webhookFilters: z.array(ScheduledTaskWebhookFilterSchema).max(MAX_WEBHOOK_FILTERS).optional().describe('Optional match rules for webhook tasks; all must match.'),
});
export type ScheduleTaskMcpInput = z.infer<typeof ScheduleTaskMcpInputSchema>;

export const ListScheduledTasksMcpInputSchema = z.object({
    currentSessionOnly: z.boolean().optional(),
    taskId: z.string().uuid().optional(),
});
export type ListScheduledTasksMcpInput = z.infer<typeof ListScheduledTasksMcpInputSchema>;

export const DeleteScheduledTaskMcpInputSchema = z.object({
    taskId: z.string().uuid(),
});
export type DeleteScheduledTaskMcpInput = z.infer<typeof DeleteScheduledTaskMcpInputSchema>;

export const RunScheduledTaskNowMcpInputSchema = z.object({
    taskId: z.string().uuid(),
});
export type RunScheduledTaskNowMcpInput = z.infer<typeof RunScheduledTaskNowMcpInputSchema>;

export const ScheduledTaskMcpLocalRequestSchema = z.object({
    tool: z.enum(SCHEDULED_TASK_MCP_TOOL_NAMES),
    args: z.record(z.string(), z.unknown()),
    sessionId: z.string().min(1).max(200),
    directory: z.string().min(1).max(4096).optional(),
    agent: ScheduledTaskAgentSchema.optional(),
    model: z.string().min(1).max(200).optional(),
});
export type ScheduledTaskMcpLocalRequest = z.infer<typeof ScheduledTaskMcpLocalRequestSchema>;

export function scheduledTaskToolError(error: unknown): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    };
}

export function registerScheduledTaskMcpTools(
    server: McpServer,
    call: (name: ScheduledTaskMcpToolName, args: Record<string, unknown>) => Promise<CallToolResult>,
): void {
    server.registerTool('schedule_task', {
        description: 'Create a Paws scheduled or webhook task, or update/pause an existing task on this machine (except registered local-handler tasks). Time-based tasks support minute intervals (intervalMinutes >= 1), daily, weekly, and once, and bind to the current session by default unless bindToCurrentSession=false or newChatEachRun=true. Webhook tasks (scheduleType="webhook") create a token-free endpoint path; manage and copy the bearer token in Paws Scheduled Tasks Settings. Pass taskId to update or pause (enabled=false) an existing task on this machine while preserving its session binding unless changed.',
        inputSchema: ScheduleTaskMcpInputSchema.shape,
    }, async args => {
        const parsed = ScheduleTaskMcpInputSchema.safeParse(args);
        if (!parsed.success) return scheduledTaskToolError('Invalid schedule_task arguments: ' + parsed.error.issues.map(i => i.message).join('; '));
        try { return await call('schedule_task', parsed.data); }
        catch (error) { return scheduledTaskToolError(error); }
    });

    server.registerTool('list_scheduled_tasks', {
        description: 'List metadata summaries of Paws scheduled tasks (prompts omitted; currentSessionOnly=false for all).',
        inputSchema: ListScheduledTasksMcpInputSchema.shape,
    }, async args => {
        const parsed = ListScheduledTasksMcpInputSchema.safeParse(args);
        if (!parsed.success) return scheduledTaskToolError('Invalid list_scheduled_tasks arguments');
        try { return await call('list_scheduled_tasks', parsed.data); }
        catch (error) { return scheduledTaskToolError(error); }
    });

    server.registerTool('delete_scheduled_task', {
        description: 'Delete a scheduled/webhook task on this machine by taskId (except local-handler).',
        inputSchema: DeleteScheduledTaskMcpInputSchema.shape,
    }, async args => {
        const parsed = DeleteScheduledTaskMcpInputSchema.safeParse(args);
        if (!parsed.success) return scheduledTaskToolError('Invalid delete_scheduled_task arguments');
        try { return await call('delete_scheduled_task', parsed.data); }
        catch (error) { return scheduledTaskToolError(error); }
    });

    server.registerTool('run_scheduled_task_now', {
        description: 'Trigger a non-webhook scheduled task on this machine now (except local-handler).',
        inputSchema: RunScheduledTaskNowMcpInputSchema.shape,
    }, async args => {
        const parsed = RunScheduledTaskNowMcpInputSchema.safeParse(args);
        if (!parsed.success) return scheduledTaskToolError('Invalid run_scheduled_task_now arguments');
        try { return await call('run_scheduled_task_now', parsed.data); }
        catch (error) { return scheduledTaskToolError(error); }
    });
}
