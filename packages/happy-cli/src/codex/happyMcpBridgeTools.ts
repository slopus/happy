/**
 * Happy MCP bridge tools.
 *
 * Registers first-party Happy MCP tools on the stdio bridge and forwards
 * invocations to the per-session HTTP MCP server.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { INDEPENDENT_TASK_DESCRIPTION, independentTaskSchema } from '@/daemon/independentSessions';
import { BROWSER_STEP_TOOL_DESCRIPTION } from '@/browser/browserStepReportingPrompt';
import { DELEGATION_MCP_TOOL_NAMES, DELEGATION_MCP_TIMEOUT_MS, registerDelegationMcpTools } from '@/delegation/mcpTools';
import { SESSION_MAIL_MCP_TOOL_NAMES, registerSessionMailMcpTools } from '@/delegation/sessionMailMcpTools';
import { PROJECT_CANVAS_MCP_TOOLS, projectCanvasMcpCall, registerProjectCanvasTools } from '@/modules/goalBoard/projectCanvasTools';
import { registerMotionProjectContextTool } from '@/modules/motionWorkbench/contextTools';
import { PORTABLE_CONTEXT_TOOL_NAMES, registerPortableContextTools } from '@/continuation/portableContextTools';
import { SCHEDULED_TASK_MCP_TOOL_NAMES, registerScheduledTaskMcpTools } from '@/daemon/scheduledTasks/mcpTools';
import { PR_WATCH_MCP_TOOL_NAMES, registerPrWatchMcpTools } from '@/daemon/prWatchMcpTools';
import { WORKFLOW_MCP_TOOL_NAMES, registerWorkflowMcpTools } from '@/daemon/workflow/workflowMcpTools';
import {
  HTML_PREVIEW_TOOL_NAME,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_LAYOUT_GUIDE,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MIN_HEIGHT,
  HTML_RENDER_THEME_GUIDE,
  HTML_RENDER_TOOL_NAME,
} from '@slopus/happy-wire';

export const HAPPY_MCP_BRIDGE_TOOL_NAMES = ['start_session', ...DELEGATION_MCP_TOOL_NAMES, ...SESSION_MAIL_MCP_TOOL_NAMES, ...PROJECT_CANVAS_MCP_TOOLS, 'motion_project_context', ...PORTABLE_CONTEXT_TOOL_NAMES, ...SCHEDULED_TASK_MCP_TOOL_NAMES, ...PR_WATCH_MCP_TOOL_NAMES, ...WORKFLOW_MCP_TOOL_NAMES, 'change_title', 'send_image', 'send_file', 'report_browser_step', 'archive_session', 'finance_chart', 'create_preview', 'publish_preview', 'list_previews', 'close_preview', HTML_PREVIEW_TOOL_NAME, HTML_RENDER_TOOL_NAME] as const;

type HappyMcpBridgeToolName = typeof HAPPY_MCP_BRIDGE_TOOL_NAMES[number];

async function forwardHappyToolCall(
  name: HappyMcpBridgeToolName,
  args: Record<string, unknown>,
  ensureHttpClient: () => Promise<Client>,
  failurePrefix: string
): Promise<CallToolResult> {
  try {
    const client = await ensureHttpClient();
    return await (name === 'delegate_task'
      ? client.callTool({ name, arguments: args }, undefined, { timeout: DELEGATION_MCP_TIMEOUT_MS })
      : PROJECT_CANVAS_MCP_TOOLS.some(tool => tool === name) || name === 'thread_attachment' || name === 'motion_project_context' || name === 'delegation_batch'
        ? client.callTool({ name, arguments: args }, undefined, { timeout: 125_000 })
        : client.callTool({ name, arguments: args })) as CallToolResult;
  } catch (error) {
    return {
      content: [
        { type: 'text', text: `${failurePrefix}: ${error instanceof Error ? error.message : String(error)}` },
      ],
      isError: true,
    };
  }
}

export function registerHappyBridgeTools(
  server: McpServer,
  ensureHttpClient: () => Promise<Client>
): void {
  server.registerTool('start_session', {
    title: 'Start Independent Session',
    description: INDEPENDENT_TASK_DESCRIPTION,
    inputSchema: independentTaskSchema.shape,
  }, async args => forwardHappyToolCall('start_session', args, ensureHttpClient, 'Failed to start independent session'));

  registerDelegationMcpTools(server, (name, args) => forwardHappyToolCall(name, args, ensureHttpClient,
    'Delegation request failed; keep the same taskId/requestId to recover instead of creating replacement work'));

  registerSessionMailMcpTools(server, (name, args) => forwardHappyToolCall(name, args, ensureHttpClient,
    'Session mail request failed; keep the same requestId to retry safely'));

  registerProjectCanvasTools(server, input => {
    const { name, args } = projectCanvasMcpCall(input);
    return forwardHappyToolCall(name, args, ensureHttpClient, 'Project canvas request failed');
  }, true);
  registerMotionProjectContextTool(server, input => forwardHappyToolCall('motion_project_context', input, ensureHttpClient, 'Film context request failed'));
  registerPortableContextTools(server, (name, args) => forwardHappyToolCall(name, args, ensureHttpClient, 'Portable history request failed'));
  registerScheduledTaskMcpTools(server, (name, args) => forwardHappyToolCall(name, args, ensureHttpClient, 'Scheduled task request failed'));
  registerPrWatchMcpTools(server, args => forwardHappyToolCall('watch_pr', args, ensureHttpClient, 'PR watch request failed'));
  registerWorkflowMcpTools(server, args => forwardHappyToolCall('workflow_run', args, ensureHttpClient, 'Workflow request failed'));

  server.registerTool(
    'change_title',
    {
      description: 'Change the title of the current chat session',
      title: 'Change Chat Title',
      inputSchema: {
        title: z.string().describe('The new title for the chat session'),
      },
    },
    async (args) => forwardHappyToolCall(
      'change_title',
      { title: args.title },
      ensureHttpClient,
      'Failed to change chat title'
    )
  );

  server.registerTool(
    'send_image',
    {
      description: 'Send a local image file into the current chat so the user sees it inline (works on phone and desktop). Use after generating or editing an image. Provide an absolute path to a PNG/JPEG.',
      title: 'Send Image To Chat',
      inputSchema: {
        path: z.string().describe('Absolute path to the local image file (PNG/JPEG)'),
        prompt: z.string().optional().describe('Prompt used to generate this image. Required for GPT Image 2 gallery records when available.'),
        batchId: z.string().optional().describe('Stable id shared by images from the same generation batch.'),
      },
    },
    async (args) => forwardHappyToolCall(
      'send_image',
      {
        path: args.path,
        ...(args.prompt ? { prompt: args.prompt } : {}),
        ...(args.batchId ? { batchId: args.batchId } : {}),
      },
      ensureHttpClient,
      'Failed to send image'
    )
  );

  server.registerTool(
    'send_file',
    {
      description: 'Send a locally generated audio or video file into the current chat as a playable media card. Provide an absolute local path.',
      title: 'Send File To Chat',
      inputSchema: {
        path: z.string().describe('Absolute path to the local audio/video file'),
        mimeType: z.string().optional().describe('Optional audio/* or video/* MIME type override'),
      },
    },
    async (args) => forwardHappyToolCall(
      'send_file',
      {
        path: args.path,
        ...(args.mimeType ? { mimeType: args.mimeType } : {}),
      },
      ensureHttpClient,
      'Failed to send file'
    )
  );

  server.registerTool(
    'report_browser_step',
    {
      description: BROWSER_STEP_TOOL_DESCRIPTION,
      title: 'Report Browser Step',
      inputSchema: {
        path: z.string().describe('Absolute path to the browser screenshot (PNG/JPEG)'),
        label: z.string().trim().min(1).describe('Short description of the browser operation that just completed'),
        runId: z.string().trim().min(1).max(128).describe('Unique task identifier reused across Ego commands in this session'),
        skillName: z.enum(['ego-browser', 'ego-ops']).describe('Ego skill associated with this browser task'),
      },
    },
    async (args) => forwardHappyToolCall(
      'report_browser_step',
      {
        path: args.path,
        label: args.label,
        ...(args.runId ? { runId: args.runId } : {}),
        ...(args.skillName ? { skillName: args.skillName } : {}),
      },
      ensureHttpClient,
      'Failed to report browser step'
    )
  );

  server.registerTool(
    'archive_session',
    {
      description: 'Archive and stop the current Happy chat session. Only use this when the user explicitly asks to archive, close, or end the current session after finishing the task.',
      title: 'Archive Current Chat Session',
      inputSchema: {
        reason: z.string().optional().describe('Optional short reason for archiving the session'),
      },
    },
    async (args) => forwardHappyToolCall(
      'archive_session',
      args.reason ? { reason: args.reason } : {},
      ensureHttpClient,
      'Failed to archive chat session'
    )
  );

  server.registerTool(
    'finance_chart',
    {
      description: 'Fetch real market OHLC chart data for a stock, index, ETF, or crypto symbol and return a Happy finance chart block for chat rendering.',
      title: 'Fetch Finance Chart',
      inputSchema: {
        query: z.string().describe('Stock/index query or symbol, such as 上证指数, 000001.SS, AAPL, or 0700.HK'),
        range: z.enum(['5d', '1mo', '3mo', '6mo', '1y']).optional().describe('Chart range. Defaults to 1mo.'),
        interval: z.enum(['1d']).optional().describe('Chart interval. Defaults to 1d.'),
      },
    },
    async (args) => forwardHappyToolCall(
      'finance_chart',
      {
        query: args.query,
        ...(args.range ? { range: args.range } : {}),
        ...(args.interval ? { interval: args.interval } : {}),
      },
      ensureHttpClient,
      'Failed to fetch finance chart'
    )
  );

  server.registerTool(
    'create_preview',
    {
      description: 'Create a Happy-managed static interaction-preview workspace. Only files in this issued workspace can be published.',
      title: 'Create Interactive Preview',
      inputSchema: { title: z.string().trim().min(1).max(160) },
    },
    async (args) => forwardHappyToolCall('create_preview', { title: args.title }, ensureHttpClient, 'Failed to create preview')
  );

  server.registerTool(
    'publish_preview',
    {
      description: 'Publish a managed static preview. Cloudflare mode: tunnel (default, no login, requires cloudflared, session lifetime up to 24 hours) or hosted (connected Cloudflare Pages account, 24 hours, survives local shutdown). Links are public.',
      title: 'Publish Interactive Preview',
      inputSchema: { previewId: z.string().uuid(), mode: z.enum(['tunnel', 'hosted']).optional() },
    },
    async (args) => forwardHappyToolCall('publish_preview', { previewId: args.previewId, ...(args.mode ? { mode: args.mode } : {}) }, ensureHttpClient, 'Failed to publish preview')
  );

  server.registerTool(
    'list_previews',
    {
      description: 'List active Cloudflare tunnel previews in this Happy session and show the remaining slots.',
      title: 'List Session Previews',
      inputSchema: {},
    },
    async () => forwardHappyToolCall('list_previews', {}, ensureHttpClient, 'Failed to list previews')
  );

  server.registerTool(
    'close_preview',
    {
      description: 'Stop one active tunnel preview in this Happy session and release its slot. The public link stops working immediately. Use only when the user asks to close it.',
      title: 'Close Session Preview',
      inputSchema: { previewId: z.string().uuid() },
    },
    async (args) => forwardHappyToolCall('close_preview', { previewId: args.previewId }, ensureHttpClient, 'Failed to close preview')
  );

  server.registerTool(
    HTML_PREVIEW_TOOL_NAME,
    {
      description: `Inspect a self-contained HTML page before html_render. Returns PNG screenshot, contentHeight, heights, console output, and missingImages. ${HTML_RENDER_LAYOUT_GUIDE}`,
      title: 'Preview Inline HTML',
      inputSchema: {
        html: z.string().min(1).max(10_000_000).optional(),
        path: z.string().min(1).optional(),
        width: z.number().int().min(240).max(1600).optional().describe(`Viewport width (default ${HTML_RENDER_COLUMN_WIDTH}).`),
        appearance: z.enum(['light', 'dark']).optional(),
      },
    },
    async (args) => forwardHappyToolCall(
      HTML_PREVIEW_TOOL_NAME,
      {
        ...(args.html !== undefined ? { html: args.html } : {}),
        ...(args.path !== undefined ? { path: args.path } : {}),
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.appearance !== undefined ? { appearance: args.appearance } : {}),
      },
      ensureHttpClient,
      'Failed to preview HTML',
    )
  );

  server.registerTool(
    HTML_RENDER_TOOL_NAME,
    {
      description: `Render a self-contained HTML page inline directly above your final reply. ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE}`,
      title: 'Render Inline HTML',
      inputSchema: {
        html: z.string().min(1).max(10_000_000).optional(),
        path: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(HTML_RENDER_MAX_TITLE_LENGTH),
        height: z.number().int().min(HTML_RENDER_MIN_HEIGHT).max(HTML_RENDER_MAX_HEIGHT),
        // Use homogeneous 2-element integer arrays instead of z.tuple so the emitted JSON Schema
        // uses object-form `items` (Codex/OpenAI drops tools with tuple array-form `items: [...]`).
        heights: z.array(z.array(z.number().int().min(1).max(10_000)).min(2).max(2)).max(24).optional().describe('Optional [width, height] breakpoint pairs returned by html_preview.'),
      },
    },
    async (args) => forwardHappyToolCall(
      HTML_RENDER_TOOL_NAME,
      {
        ...(args.html !== undefined ? { html: args.html } : {}),
        ...(args.path !== undefined ? { path: args.path } : {}),
        title: args.title,
        height: args.height,
        ...(args.heights !== undefined ? { heights: args.heights } : {}),
      },
      ensureHttpClient,
      'Failed to render HTML',
    )
  );
}
