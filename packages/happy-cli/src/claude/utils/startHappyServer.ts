/**
 * Happy MCP server
 * Provides Happy CLI specific tools including chat session title management
 * and current-session lifecycle actions.
 *
 * Uses stateless StreamableHTTP: each request gets a fresh McpServer + transport.
 * This is required by MCP SDK >=1.27 which rejects reuse of an already-connected transport.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { z } from "zod";
import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from 'node:os';
import { readBrowserStepEvidence } from '@/browser/browserStepEvidence';
import { BROWSER_STEP_TOOL_DESCRIPTION, BROWSER_STEP_CAPTURE_MODULE_URL, browserCaptureSessionInstruction } from "@/browser/browserStepReportingPrompt";
import { configuration } from "@/configuration";
import { PreviewWorkspaceRegistry } from "@/previews/previewWorkspace";
import { startCloudflarePreview } from '@/previews/cloudflarePreview';
import { SessionPreviewSlots, type SessionPreviewStatus } from '@/previews/sessionPreviewSlots';
import { prepareHtmlRender } from '@/htmlRender/prepareHtmlRender';
import { previewHtmlRender, type HtmlPreviewResult } from '@/htmlRender/previewHtmlRender';
import {
    clampHtmlRenderHeight,
    HTML_PREVIEW_TOOL_NAME,
    HTML_RENDER_COLUMN_WIDTH,
    HTML_RENDER_LAYOUT_GUIDE,
    HTML_RENDER_MAX_HEIGHT,
    HTML_RENDER_MAX_TITLE_LENGTH,
    HTML_RENDER_MIN_HEIGHT,
    HTML_RENDER_THEME_GUIDE,
    HTML_RENDER_TOOL_NAME,
    type HtmlRenderEvent,
} from '@slopus/happy-wire';

import {
    callDaemonMotionProjectContext,
    callDaemonPrWatch,
    callDaemonWorkflow,
    callDaemonProjectCanvas,
    callDaemonScheduledTasksMcp,
    callDelegationBatchDaemon,
    launchDelegationDaemonSession,
    launchIndependentDaemonSession,
    listLinkedDaemonSessions,
    reportDaemonBotMilestone,
    reportDaemonTaskDone,
    sendDaemonSessionMessage,
} from '@/daemon/controlClient';
import { PR_WATCH_MCP_TOOL_NAMES, prWatchToolError, registerPrWatchMcpTools, type WatchPrMcpInput } from '@/daemon/prWatchMcpTools';
import { WORKFLOW_MCP_TOOL_NAMES, registerWorkflowMcpTools, workflowToolError, type WorkflowRunMcpInput } from '@/daemon/workflow/workflowMcpTools';
import { PROJECT_CANVAS_MCP_TOOLS, registerProjectCanvasTools, type ProjectCanvasLocalRequest } from '@/modules/goalBoard/projectCanvasTools';
import { registerMotionProjectContextTool, motionContextToolError, type MotionProjectContextInput } from '@/modules/motionWorkbench/contextTools';
import { SCHEDULED_TASK_MCP_TOOL_NAMES, registerScheduledTaskMcpTools, scheduledTaskToolError, type ScheduledTaskMcpToolName } from '@/daemon/scheduledTasks/mcpTools';
import { SCHEDULED_PERMISSION_ENV } from '@/daemon/scheduledTasks/permissions';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { INDEPENDENT_TASK_DESCRIPTION, independentTaskSchema, type DelegationContext, type IndependentContext, type IndependentTask, type IndependentTaskResult } from '@/daemon/independentSessions';
import {
    AgentRolesInputSchema,
    DelegateTaskInputSchema,
    DelegatedTaskTargetInputSchema,
    DelegationBatchToolInputSchema,
    ReportBotMilestoneInputSchema,
    ReportTaskDoneInputSchema,
    SendSessionMessageInputSchema,
    type DelegationAction,
    type DelegationBatchRequest,
    type DelegationBatchResponse,
    type DelegationResponse,
    type ListLinkedSessionsResponse,
    type ReportBotMilestoneInput,
    type ReportTaskDoneInput,
    type SendSessionMessageInput,
    type SessionMailSendResponse,
} from '@slopus/happy-wire';
import { DELEGATION_MCP_TOOL_NAMES, delegationBatchToolResponse, delegationToolResponse, registerDelegationMcpTools } from '@/delegation/mcpTools';
import {
    SESSION_MAIL_MCP_TOOL_NAMES,
    registerSessionMailMcpTools,
    sessionMailListToolResponse,
    sessionMailSendToolResponse,
} from '@/delegation/sessionMailMcpTools';
import { boundedRoleSaveInput, roleFromSaveReceipt, roleSaveReceipt, type RoleSaveObserver } from '@/delegation/roleSaveReceipt';
import { PORTABLE_CONTEXT_TOOL_NAMES, registerPortableContextTools, type PortableContextToolName } from '@/continuation/portableContextTools';
import { PortableThreadReadSchema, PortableThreadAttachmentSchema } from '@slopus/happy-wire';

type DelegationBatchAction = DelegationBatchRequest extends infer R ? (R extends { parentSessionId: string } ? Omit<R, 'parentSessionId'> : never) : never;

type HappyMcpHandlers = {
    portableContext: (name: PortableContextToolName, args: Record<string, unknown>) => Promise<CallToolResult>;
    scheduledTasks: (name: ScheduledTaskMcpToolName, args: Record<string, unknown>) => Promise<CallToolResult>;
    watchPr: (input: WatchPrMcpInput) => Promise<CallToolResult>;
    workflowRun: (input: WorkflowRunMcpInput) => Promise<CallToolResult>;
    startSession: (task: IndependentTask) => Promise<IndependentTaskResult>;
    delegation: (action: DelegationAction) => Promise<DelegationResponse>;
    delegationBatch: (action: DelegationBatchAction) => Promise<DelegationBatchResponse>;
    listLinkedSessions: () => Promise<ListLinkedSessionsResponse>;
    reportTaskDone: (input: ReportTaskDoneInput) => Promise<SessionMailSendResponse>;
    reportBotMilestone: (input: ReportBotMilestoneInput) => Promise<SessionMailSendResponse>;
    sendSessionMessage: (input: SendSessionMessageInput) => Promise<SessionMailSendResponse>;
    motionProjectContext?: (input: MotionProjectContextInput) => Promise<CallToolResult>;
    projectCanvas: (command: ProjectCanvasLocalRequest['command']) => Promise<CallToolResult>;
    browserSessionId: string;
    changeTitle: (title: string) => Promise<{ success: boolean; error?: string }>;
    sendImage: (input: SendImageInput) => Promise<{ success: boolean; error?: string }>;
    sendFile: (input: SendFileInput) => Promise<{ success: boolean; error?: string }>;
    reportBrowserStep: (input: BrowserStepInput) => Promise<{ success: boolean; error?: string }>;
    archiveSession: (reason?: string) => Promise<{ success: boolean; error?: string }>;
    createPreview: (title: string) => Promise<{ success: boolean; previewId?: string; path?: string; error?: string }>;
    publishPreview: (previewId: string, mode?: 'tunnel' | 'hosted') => Promise<{ success: boolean; url?: string; expiresAt?: number; provider?: 'cloudflare'; mode?: 'tunnel' | 'hosted'; lifetime?: string; error?: string }>;
    listPreviews: () => Promise<SessionPreviewStatus>;
    closePreview: (previewId: string) => Promise<{ success: boolean; status: SessionPreviewStatus; error?: string }>;
    htmlPreview: (input: {
        html?: string;
        path?: string;
        width?: number;
        appearance?: 'light' | 'dark';
    }) => Promise<{ success: boolean; result?: HtmlPreviewResult; error?: string }>;
    htmlRender: (input: {
        html?: string;
        path?: string;
        title: string;
        height: number;
        heights?: Array<[number, number]>;
    }) => Promise<{ success: boolean; htmlRender?: HtmlRenderEvent; error?: string }>;
};

type SendImageInput = {
    path: string;
    prompt?: string;
    batchId?: string;
};

type SendFileInput = {
    path: string;
    mimeType?: string;
};

export type BrowserStepInput = {
    path: string;
    label: string;
    runId: string;
    skillName: 'ego-browser' | 'ego-ops';
};

type BrowserStepReporter = (input: BrowserStepInput) => Promise<{ success: boolean; error?: string }>;

export function registerBrowserStepTool(mcp: McpServer, reportBrowserStep: BrowserStepReporter, sessionId?: string): void {
    mcp.registerTool('report_browser_step', {
        description: BROWSER_STEP_TOOL_DESCRIPTION + (sessionId ? '\n' + browserCaptureSessionInstruction(sessionId) : ''),
        title: 'Report Browser Step',
        inputSchema: {
            path: z.string().describe('Absolute path to the browser screenshot (PNG/JPEG)'),
            label: z.string().trim().min(1).describe('Short description of the operation that just completed'),
            runId: z.string().trim().min(1).max(128).describe('Unique task identifier reused across Ego commands in this session'),
            skillName: z.enum(['ego-browser', 'ego-ops']).describe('Ego skill associated with this browser task'),
        },
    }, async (args) => {
        const response = await reportBrowserStep({
            path: args.path,
            label: args.label,
            runId: args.runId,
            skillName: args.skillName,
        });
        logger.debug('[happyMCP] Response:', response);
        return response.success
            ? { content: [{ type: 'text', text: `Reported browser step: ${args.label}` }], isError: false }
            : { content: [{ type: 'text', text: `Failed to report browser step: ${response.error || 'Unknown error'}` }], isError: true };
    });
}

export function createBrowserStepReporter(client: Pick<ApiSessionClient, 'sessionId' | 'uploadImageAttachment' | 'sendFileEvent'>): BrowserStepReporter {
    const taskByRun = new Map<string, string>();
    const reportedPaths = new Set<string>();
    return async (input) => {
        logger.debug('[happyMCP] Reporting browser step:', input.label, input.path);
        let uploadDirectory: string | undefined;
        let reserved = false;
        try {
            if (/^ego-browser-shot-\d+-\d+\.(png|jpe?g)$/i.test(basename(input.path))) {
                throw new Error('Shared Ego screenshot files can be overwritten by another task. Recapture with captureVerifiedBrowserStep from ' + BROWSER_STEP_CAPTURE_MODULE_URL + ' inside the same Ego round; report its unique path. Do not rename or copy the shared file.');
            }
            const { bytes, evidence } = await readBrowserStepEvidence(input, client.sessionId);
            const taskKey = JSON.stringify([evidence.taskSpaceId, evidence.skillName]);
            const existing = taskByRun.get(input.runId);
            if (existing && existing !== taskKey) throw new Error('This runId is already bound to another Ego task space');
            if (reportedPaths.has(input.path)) throw new Error('This browser frame was already reported; capture a new key step');
            taskByRun.set(input.runId, taskKey);
            reportedPaths.add(input.path);
            reserved = true;
            // Upload the verified bytes, never re-open an agent-controlled path after validation.
            uploadDirectory = await fs.mkdtemp(join(tmpdir(), 'paws-browser-upload-'));
            const uploadPath = join(uploadDirectory, 'screenshot.png');
            await fs.writeFile(uploadPath, bytes, { flag: 'wx', mode: 0o600 });
            const uploaded = await client.uploadImageAttachment(uploadPath);
            client.sendFileEvent(uploaded.ref, uploaded.name, uploaded.size, uploaded.dims, {
                source: 'browser_step',
                browserStep: {
                    label: input.label.trim(),
                    ...(input.runId ? { runId: input.runId } : {}),
                    ...(input.skillName ? { skillName: input.skillName } : {}),
                },
            });
            return { success: true };
        } catch (error) {
            if (reserved) reportedPaths.delete(input.path);
            return { success: false, error: String(error) };
        } finally {
            if (uploadDirectory) await fs.rm(uploadDirectory, { recursive: true, force: true });
        }
    };
}

function createMcpServer(handlers: HappyMcpHandlers): McpServer {
    const mcp = new McpServer({
        name: "Happy MCP",
        version: "1.0.0",
    });

    mcp.registerTool('start_session', {
        title: 'Start Independent Session',
        description: INDEPENDENT_TASK_DESCRIPTION,
        inputSchema: independentTaskSchema.shape,
    }, async task => {
        const result = await handlers.startSession(task);
        return { isError: !result.success, content: [{ type: 'text', text: JSON.stringify(result) +
            (result.sessionId ? '\n<happy-session>\n' + JSON.stringify({ sessionId: result.sessionId, title: result.title }) + '\n</happy-session>' : '') }] };
    });

    registerDelegationMcpTools(mcp, async (name, args) => {
        if (name === 'delegation_batch') {
            const input = DelegationBatchToolInputSchema.parse(args);
            return delegationBatchToolResponse(await handlers.delegationBatch(input));
        }
        let action: DelegationAction;
        if (name === 'agent_roles') {
            const input = AgentRolesInputSchema.parse(args);
            action = input.action === 'list' ? { action: 'roles-list', includeBots: true }
                : input.action === 'create' ? { action: 'roles-create', role: input.role }
                    : input.action === 'update' ? { action: 'roles-update', roleId: input.roleId, patch: input.patch }
                : input.action === 'save' ? { action: 'roles-save', role: input.role }
                    : { action: 'roles-delete', roleId: input.roleId };
        } else if (name === 'delegate_task') {
            action = { ...DelegateTaskInputSchema.parse(args), action: 'start', wait: false };
        } else {
            action = { ...DelegatedTaskTargetInputSchema.parse(args), action: name === 'read_delegated_task' ? 'read' : 'cancel' };
        }
        return delegationToolResponse(await handlers.delegation({ ...action, protocolVersion: 4 }));
    });

    registerSessionMailMcpTools(mcp, async (name, args) => {
        if (name === 'list_linked_sessions') {
            return sessionMailListToolResponse(await handlers.listLinkedSessions());
        }
        if (name === 'report_task_done') {
            return sessionMailSendToolResponse(await handlers.reportTaskDone(ReportTaskDoneInputSchema.parse(args)));
        }
        if (name === 'report_bot_milestone') {
            return sessionMailSendToolResponse(await handlers.reportBotMilestone(ReportBotMilestoneInputSchema.parse(args)));
        }
        return sessionMailSendToolResponse(await handlers.sendSessionMessage(SendSessionMessageInputSchema.parse(args)));
    });

    registerProjectCanvasTools(mcp, handlers.projectCanvas, true);
    registerMotionProjectContextTool(mcp, handlers.motionProjectContext ?? (async () => motionContextToolError(new Error('The film context service is unavailable'))));
    registerPortableContextTools(mcp, handlers.portableContext);
    registerScheduledTaskMcpTools(mcp, handlers.scheduledTasks);
    registerPrWatchMcpTools(mcp, handlers.watchPr);
    registerWorkflowMcpTools(mcp, handlers.workflowRun);

    mcp.registerTool('change_title', {
        description: 'Change the title of the current chat session',
        title: 'Change Chat Title',
        inputSchema: {
            title: z.string().describe('The new title for the chat session'),
        },
    }, async (args) => {
        const response = await handlers.changeTitle(args.title);
        logger.debug('[happyMCP] Response:', response);

        if (response.success) {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Successfully changed chat title to: "${args.title}"`,
                    },
                ],
                isError: false,
            };
        } else {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Failed to change chat title: ${response.error || 'Unknown error'}`,
                    },
                ],
                isError: true,
            };
        }
    });

    mcp.registerTool('send_image', {
        description: 'Send a local image file into the current chat so the user sees it inline (works on phone and desktop). Use after generating or editing an image. Provide an absolute path to a PNG/JPEG. Include prompt and batchId when this is a GPT Image 2 output so it appears in the generated image gallery with its prompt.',
        title: 'Send Image To Chat',
        inputSchema: {
            path: z.string().describe('Absolute path to the local image file (PNG/JPEG)'),
            prompt: z.string().optional().describe('Prompt used to generate this image. Required for GPT Image 2 gallery records when available.'),
            batchId: z.string().optional().describe('Stable id shared by images from the same generation batch.'),
        },
    }, async (args) => {
        const response = await handlers.sendImage({
            path: args.path,
            ...(args.prompt ? { prompt: args.prompt } : {}),
            ...(args.batchId ? { batchId: args.batchId } : {}),
        });
        logger.debug('[happyMCP] Response:', response);

        if (response.success) {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Sent image to chat: ${args.path}`,
                    },
                ],
                isError: false,
            };
        } else {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Failed to send image: ${response.error || 'Unknown error'}`,
                    },
                ],
                isError: true,
            };
        }
    });

    mcp.registerTool('send_file', {
        description: 'Send a locally generated audio or video file into the current chat. Phone and desktop clients render a playable media card. Provide an absolute path to MP4/MOV/WebM/MP3/M4A/WAV or another supported media file.',
        title: 'Send File To Chat',
        inputSchema: {
            path: z.string().describe('Absolute path to the local audio/video file'),
            mimeType: z.string().optional().describe('Optional audio/* or video/* MIME type override'),
        },
    }, async (args) => {
        const response = await handlers.sendFile({
            path: args.path,
            ...(args.mimeType ? { mimeType: args.mimeType } : {}),
        });
        logger.debug('[happyMCP] Response:', response);
        return response.success
            ? {
                content: [{ type: 'text', text: `Sent file to chat: ${args.path}` }],
                isError: false,
            }
            : {
                content: [{ type: 'text', text: `Failed to send file: ${response.error || 'Unknown error'}` }],
                isError: true,
            };
    });

    registerBrowserStepTool(mcp, handlers.reportBrowserStep, handlers.browserSessionId);

    mcp.registerTool('archive_session', {
        description: 'Archive and stop the current Happy chat session. Only use this when the user explicitly asks to archive, close, or end the current session after finishing the task.',
        title: 'Archive Current Chat Session',
        inputSchema: {
            reason: z.string().optional().describe('Optional short reason for archiving the session'),
        },
    }, async (args) => {
        const response = await handlers.archiveSession(args.reason);

        logger.debug('[happyMCP] Response:', response);

        if (response.success) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Archived current chat session',
                    },
                ],
                isError: false,
            };
        } else {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Failed to archive chat session: ${response.error || 'Unknown error'}`,
                    },
                ],
                isError: true,
            };
        }
    });

    mcp.registerTool('create_preview', {
        description: 'Create an empty, Happy-managed workspace for a static HTML/CSS/JS interaction draft. Write only public, non-sensitive preview files into the returned directory, then call publish_preview.',
        title: 'Create Interactive Preview',
        inputSchema: { title: z.string().trim().min(1).max(160) },
    }, async ({ title }) => {
        const response = await handlers.createPreview(title);
        return response.success
            ? { content: [{ type: 'text', text: JSON.stringify({ previewId: response.previewId, workspacePath: response.path, next: 'Write the static files, then call publish_preview with previewId.' }) }] }
            : { content: [{ type: 'text', text: `Failed to create preview: ${response.error}` }], isError: true };
    });

    mcp.registerTool('publish_preview', {
        description: 'Publish a Happy-managed static preview. Cloudflare mode: tunnel (default, no login, requires cloudflared, session lifetime up to 24 hours) or hosted (connected Cloudflare Pages account, 24 hours, survives local shutdown). Links are public.',
        title: 'Publish Interactive Preview',
        inputSchema: { previewId: z.string().uuid(), mode: z.enum(['tunnel', 'hosted']).optional() },
    }, async ({ previewId, mode }) => {
        const response = await handlers.publishPreview(previewId, mode);
        return response.success
            ? { content: [{ type: 'text', text: JSON.stringify({ url: response.url, expiresAt: response.expiresAt, provider: 'cloudflare', mode: response.mode ?? mode ?? 'tunnel', lifetime: response.lifetime ?? '24 hours' }) }] }
            : { content: [{ type: 'text', text: `Failed to publish preview: ${response.error}` }], isError: true };
    });

    mcp.registerTool('list_previews', {
        description: 'List active Cloudflare tunnel previews owned by this Happy session and show used, remaining, and maximum tunnel slots. Cloud-hosted previews do not occupy these slots.',
        title: 'List Session Previews',
        inputSchema: {},
    }, async () => ({ content: [{ type: 'text', text: JSON.stringify(await handlers.listPreviews()) }] }));

    mcp.registerTool('close_preview', {
        description: 'Stop one active Cloudflare tunnel preview in this Happy session and release its slot. This immediately invalidates its public link. Use only when the user asks to close that preview.',
        title: 'Close Session Preview',
        inputSchema: { previewId: z.string().uuid() },
    }, async ({ previewId }) => {
        const response = await handlers.closePreview(previewId);
        return response.success
            ? { content: [{ type: 'text', text: JSON.stringify({ closed: previewId, ...response.status }) }] }
            : { content: [{ type: 'text', text: `Failed to close preview: ${response.error}` }], isError: true };
    });

    mcp.registerTool(HTML_PREVIEW_TOOL_NAME, {
        description: `Inspect a self-contained HTML page before html_render. Returns PNG screenshot, measured contentHeight, multi-breakpoint heights, console output, and missing images. Self-contained: inline <style> and <script>; local absolute image paths are safely inlined. ${HTML_RENDER_LAYOUT_GUIDE}`,
        title: 'Preview Inline HTML',
        inputSchema: {
            html: z.string().min(1).max(10_000_000).optional().describe('Full self-contained HTML document starting with <!doctype html> or <html>.'),
            path: z.string().min(1).optional().describe('Absolute path to a local .html document.'),
            width: z.number().int().min(240).max(1600).optional().describe(`Viewport CSS width (default ${HTML_RENDER_COLUMN_WIDTH}, use ~375 for phones).`),
            appearance: z.enum(['light', 'dark']).optional().describe('Preview color scheme (default light).'),
        },
    }, async (args) => {
        const response = await handlers.htmlPreview(args);
        if (!response.success || !response.result) {
            return { content: [{ type: 'text', text: `Failed to preview HTML: ${response.error || 'Unknown error'}` }], isError: true };
        }
        const res = response.result;
        if (!res.available) {
            return {
                content: [{
                    type: 'text',
                    text: JSON.stringify({ available: false, reason: res.reason, missingImages: res.missingImages }),
                }],
            };
        }
        const meta = {
            available: true,
            width: res.width,
            contentHeight: res.contentHeight,
            capturedHeight: res.capturedHeight,
            heights: res.heights,
            consoleMessages: res.consoleMessages,
            missingImages: res.missingImages,
        };
        const content: CallToolResult['content'] = [
            { type: 'text', text: JSON.stringify(meta) },
        ];
        if (res.screenshotBase64) {
            content.push({ type: 'image', data: res.screenshotBase64, mimeType: res.screenshotMimeType });
        }
        return { content };
    });

    mcp.registerTool(HTML_RENDER_TOOL_NAME, {
        description: `Render a finished self-contained HTML page (interactive prototype, comparison, chart, or diagram) inline directly above your final reply in this chat. Do not restate the full visual in your reply. ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE}`,
        title: 'Render Inline HTML',
        inputSchema: {
            html: z.string().min(1).max(10_000_000).optional().describe('Full self-contained HTML document starting with <!doctype html> or <html>.'),
            path: z.string().min(1).optional().describe('Absolute path to a local .html document.'),
            title: z.string().trim().min(1).max(HTML_RENDER_MAX_TITLE_LENGTH).describe('Concise title for the inline visual.'),
            height: z.number().int().min(HTML_RENDER_MIN_HEIGHT).max(HTML_RENDER_MAX_HEIGHT).describe(`Initial frame height in CSS pixels (${HTML_RENDER_MIN_HEIGHT}-${HTML_RENDER_MAX_HEIGHT}). Use contentHeight from html_preview.`),
            // Use homogeneous 2-element integer arrays instead of z.tuple so OpenAI/Codex MCP tool converters accept the schema.
            heights: z.array(z.array(z.number().int().min(1).max(10_000)).min(2).max(2)).max(24).optional().describe('Optional [width, height] breakpoint pairs returned by html_preview.'),
        },
    }, async (args) => {
        const { heights, ...rest } = args;
        const normalizedHeights = heights?.map(
            ([w, h]): [number, number] => [w, clampHtmlRenderHeight(h)],
        );
        const response = await handlers.htmlRender({
            ...rest,
            ...(normalizedHeights ? { heights: normalizedHeights } : {}),
        });
        if (!response.success || !response.htmlRender) {
            return { content: [{ type: 'text', text: `Failed to render HTML: ${response.error || 'Unknown error'}` }], isError: true };
        }
        return {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    htmlRender: response.htmlRender,
                    message: 'Shown inline above your final reply. Only add concise takeaways not already shown in the visual.',
                }),
            }],
        };
    });

    return mcp;
}

export async function startHappyServer(
    client: ApiSessionClient,
    options?: {
        delegationContext?: () => DelegationContext;
        independentSettings?: () => Pick<IndependentContext, 'currentModel' | 'currentEffort'>;
        currentDelegationSessionId?: () => string;
        currentDelegationClient?: () => Pick<ApiSessionClient, 'sessionId' | 'getDelegationBatchControlProof'> & Partial<Pick<ApiSessionClient, 'getPrWatchControlProof' | 'getWorkflowControlProof' | 'isHandlingScheduledRun'>>;
        onDelegationWait?: () => (() => void);
        observeRoleSave?: RoleSaveObserver;
        archiveSession?: (reason?: string) => Promise<{ success: boolean; error?: string }>;
    },
) {
    logger.debug(`[happyMCP] server:start sessionId=${client.sessionId}`);
    const previewWorkspaces = new PreviewWorkspaceRegistry();
    const previewSlots = new SessionPreviewSlots((expired) => client.reportInteractivePreview(expired));
    const hostedPreviews = new Map<string, { url: string; expiresAt?: number }>();
    const previewAbort = new AbortController();
    let previewCloseRegistered = false;
    const stopCloudflarePreviews = (): void => {
        previewAbort.abort();
        previewSlots.stopAll();
        if (previewCloseRegistered) client.removeListener('before-close', stopCloudflarePreviews);
        previewCloseRegistered = false;
    };

    const isAutomatedScheduledTurn = (activeClient?: { isHandlingScheduledRun?: () => boolean }) =>
        Boolean(process.env[SCHEDULED_PERMISSION_ENV])
        || Boolean(activeClient?.isHandlingScheduledRun?.())
        || Boolean(client.isHandlingScheduledRun?.());

    const handlers: HappyMcpHandlers = {
        portableContext: (name, args) => name === 'thread_read'
            ? client.readPortableContext(PortableThreadReadSchema.parse(args))
            : client.readPortableContextAttachment(PortableThreadAttachmentSchema.parse(args)),
        scheduledTasks: (name, args) => {
            const activeClient = options?.currentDelegationClient?.() ?? client;
            const automatedTurn = isAutomatedScheduledTurn(activeClient);
            const isWriteTool = name !== 'list_scheduled_tasks';
            if (isWriteTool && automatedTurn) {
                return Promise.resolve(scheduledTaskToolError(new Error('Scheduled task write tools are disabled during automated or webhook runs.')));
            }
            const proof = client.getScheduledTaskControlProof?.();
            if (!proof) {
                return Promise.resolve(scheduledTaskToolError(new Error('Session authentication proof is unavailable for scheduled task control.')));
            }
            // Prevent automated/webhook runs from enumerating other sessions' task metadata on the machine.
            const effectiveArgs = !isWriteTool && automatedTurn
                ? { ...args, currentSessionOnly: true }
                : args;
            return callDaemonScheduledTasksMcp({
                tool: name,
                args: effectiveArgs,
                sessionId: options?.currentDelegationSessionId?.() ?? client.sessionId,
                directory: process.cwd(),
            }, proof);
        },
        watchPr: async input => {
            const activeClient = options?.currentDelegationClient?.() ?? client;
            if (isAutomatedScheduledTurn(activeClient) && input.action !== 'status') {
                return prWatchToolError(new Error('PR Watch bind/unbind actions are disabled during automated or webhook runs.'));
            }
            const sessionId = options?.currentDelegationSessionId?.() ?? activeClient.sessionId;
            const proof = activeClient.getPrWatchControlProof?.(sessionId);
            const request = input.action === 'bind'
                ? {
                    action: 'bind' as const,
                    sessionId,
                    workerPid: process.pid,
                    prUrl: input.prUrl!,
                    ...(input.autoFixCi !== undefined ? { autoFixCi: input.autoFixCi } : {}),
                    ...(input.maxFixRounds !== undefined ? { maxFixRounds: input.maxFixRounds } : {}),
                }
                : {
                    action: input.action,
                    sessionId,
                    workerPid: process.pid,
                };
            const result = await callDaemonPrWatch(request, proof);
            if (!result.success) {
                return prWatchToolError(new Error(result.error));
            }
            return {
                isError: false,
                content: [{ type: 'text', text: JSON.stringify(result) }],
            };
        },
        workflowRun: async input => {
            const activeClient = options?.currentDelegationClient?.() ?? client;
            if (isAutomatedScheduledTurn(activeClient) && input.action !== 'status' && input.action !== 'brief') {
                return workflowToolError(new Error('Workflow mutations are disabled during automated or webhook runs.'));
            }
            const sessionId = options?.currentDelegationSessionId?.() ?? activeClient.sessionId;
            const proof = activeClient.getWorkflowControlProof?.(sessionId);
            const request = input.action === 'start'
                ? {
                    action: 'start' as const,
                    sessionId,
                    mode: input.mode ?? 'handoff' as const,
                    title: input.title!,
                    ...(input.maxRounds !== undefined ? { maxRounds: input.maxRounds } : {}),
                    ...(input.primaryAgent ? { primaryAgent: input.primaryAgent } : {}),
                    ...(input.peerAgent ? { peerAgent: input.peerAgent } : {}),
                    ...(input.initialSummary ? { initialSummary: input.initialSummary } : {}),
                    ...(input.initialOutput ? { initialOutput: input.initialOutput } : {}),
                    ...(input.peerTaskId ? { peerTaskId: input.peerTaskId } : {}),
                    ...(input.batchId ? { batchId: input.batchId } : {}),
                    ...(input.featurePath ? { featurePath: input.featurePath } : {}),
                    ...(input.resumeTaskId ? { resumeTaskId: input.resumeTaskId } : {}),
                    ...(input.nodes ? { nodes: input.nodes } : {}),
                }
                : input.action === 'step'
                    ? {
                        action: 'step' as const,
                        sessionId,
                        nodeId: input.nodeId!,
                        status: input.status as 'pending' | 'running' | 'done' | 'failed' | 'skipped',
                        ...(input.summary !== undefined ? { summary: input.summary } : {}),
                        ...(input.output !== undefined ? { output: input.output } : {}),
                        ...(input.delegatedTaskId !== undefined ? { delegatedTaskId: input.delegatedTaskId } : {}),
                        ...(input.delegationBatchId !== undefined ? { delegationBatchId: input.delegationBatchId } : {}),
                        ...(input.error !== undefined ? { error: input.error } : {}),
                    }
                    : input.action === 'insert'
                        ? {
                            action: 'insert' as const,
                            sessionId,
                            title: input.title!,
                            contextMode: input.contextMode ?? 'isolated-blind' as const,
                            ...(input.nodeId ? { nodeId: input.nodeId } : {}),
                            ...(input.afterNodeId ? { afterNodeId: input.afterNodeId } : {}),
                            ...(input.engine ? { engine: input.engine } : {}),
                            ...(input.summary !== undefined ? { summary: input.summary } : {}),
                            ...(input.delegatedTaskId !== undefined ? { delegatedTaskId: input.delegatedTaskId } : {}),
                            ...(input.delegationBatchId !== undefined ? { delegationBatchId: input.delegationBatchId } : {}),
                        }
                        : input.action === 'gate'
                        ? {
                            action: 'gate' as const,
                            sessionId,
                            nodeId: input.nodeId!,
                            ...(input.kind ? { kind: input.kind } : {}),
                            prompt: input.prompt!,
                            ...(input.summary !== undefined ? { summary: input.summary } : {}),
                            ...(input.output !== undefined ? { output: input.output } : {}),
                        }
                        : input.action === 'sync'
                            ? {
                                action: 'sync' as const,
                                sessionId,
                            }
                            : input.action === 'checkpoint'
                                ? {
                                    action: 'checkpoint' as const,
                                    sessionId,
                                    ...(input.nodeId ? { nodeId: input.nodeId } : {}),
                                    ...(input.goalTaskId ? { goalTaskId: input.goalTaskId } : {}),
                                    checkpoint: input.checkpoint!,
                                }
                                : input.action === 'brief'
                                    ? {
                                        action: 'brief' as const,
                                        sessionId,
                                        ...(input.nodeId ? { nodeId: input.nodeId } : {}),
                                        ...(input.goalTaskId ? { goalTaskId: input.goalTaskId } : {}),
                                    }
                                    : input.action === 'complete'
                                        ? {
                                            action: 'complete' as const,
                                            sessionId,
                                            status: (input.status ?? 'completed') as 'completed' | 'stopped' | 'failed',
                                            ...(input.summary !== undefined ? { summary: input.summary } : {}),
                                        }
                                        : {
                                            action: 'status' as const,
                                            sessionId,
                                        };
            const result = await callDaemonWorkflow(request, proof);
            if (!result.success) {
                return workflowToolError(new Error(result.error ?? 'Workflow request failed'));
            }
            return {
                isError: false,
                content: [{ type: 'text', text: JSON.stringify(result) }],
            };
        },
        motionProjectContext: input => callDaemonMotionProjectContext({ sessionId: client.sessionId, ...input }),
        projectCanvas: command => callDaemonProjectCanvas({ sessionId: client.sessionId, command }),
        startSession: task => {
            // Prevent scheduled/webhook runs inside a bound session from spawning child sessions with the user's interactive permissionMode.
            if (isAutomatedScheduledTurn()) {
                return Promise.resolve({
                    success: false,
                    title: task.title,
                    error: 'Spawning independent sessions is disabled during automated or webhook runs.',
                });
            }
            const context = options?.delegationContext?.();
            const settings = options?.independentSettings?.();
            return launchIndependentDaemonSession(options?.currentDelegationSessionId?.() ?? client.sessionId, task,
                settings ? { ...context, ...settings } : context);
        },
        listLinkedSessions: () => listLinkedDaemonSessions(options?.currentDelegationSessionId?.() ?? client.sessionId),
        reportTaskDone: input => reportDaemonTaskDone({ ...input, fromSessionId: options?.currentDelegationSessionId?.() ?? client.sessionId }),
        reportBotMilestone: input => {
            if (isAutomatedScheduledTurn()) {
                return Promise.resolve({
                    success: false,
                    delivered: false,
                    reason: 'invalid_request' as const,
                    error: 'Milestone reporting is disabled during automated or webhook runs.',
                });
            }
            return reportDaemonBotMilestone({ ...input, fromSessionId: options?.currentDelegationSessionId?.() ?? client.sessionId });
        },
        sendSessionMessage: input => sendDaemonSessionMessage({ ...input, fromSessionId: options?.currentDelegationSessionId?.() ?? client.sessionId }),
        delegation: async action => {
            if (isAutomatedScheduledTurn() && action.action !== 'read' && action.action !== 'roles-list') {
                return {
                    success: false,
                    error: 'Delegation write and launch actions are disabled during automated or webhook runs.',
                };
            }
            const parentSessionId = options?.currentDelegationSessionId?.() ?? client.sessionId;
            const release = action.action === 'start' && action.wait === true ? options?.onDelegationWait?.() : undefined;
            const roleInput = options?.observeRoleSave ? boundedRoleSaveInput(action.action === 'roles-create'
                ? { action: 'create', role: action.role }
                : action.action === 'roles-update' ? { action: 'update', roleId: action.roleId, patch: action.patch } : null) : undefined;
            let observe: ReturnType<RoleSaveObserver> = undefined;
            if (roleInput && options?.observeRoleSave) {
                try { observe = options.observeRoleSave(parentSessionId, roleInput); }
                catch { logger.debug('[happyMCP] Role save observer could not start'); }
            }
            try {
                const response = await launchDelegationDaemonSession(parentSessionId, action, options?.delegationContext?.());
                const savedRole = observe && roleInput ? roleFromSaveReceipt(roleSaveReceipt('happy', 'agent_roles', roleInput, response)) : undefined;
                if (savedRole && observe) {
                    try { await observe(savedRole); }
                    catch { logger.debug('[happyMCP] Saved role receipt could not be observed'); }
                }
                return response;
            } finally {
                release?.();
            }
        },
        delegationBatch: async action => {
            if (isAutomatedScheduledTurn() && action.action !== 'read' && action.action !== 'list') {
                return {
                    success: false,
                    error: 'Delegation batch launch, seal, and cancel actions are disabled during automated or webhook runs.',
                };
            }
            const activeClient = options?.currentDelegationClient?.() ?? client;
            const parentSessionId = options?.currentDelegationSessionId?.() ?? activeClient.sessionId;
            const proof = activeClient.getDelegationBatchControlProof?.(parentSessionId);
            return callDelegationBatchDaemon(parentSessionId, action, proof);
        },
        changeTitle: async (title: string) => {
            logger.debug('[happyMCP] Changing title to:', title);
            try {
                client.sendClaudeSessionMessage({
                    type: 'summary',
                    summary: title,
                    leafUuid: randomUUID()
                });
                return { success: true };
            } catch (error) {
                return { success: false, error: String(error) };
            }
        },
        sendImage: async (input: SendImageInput) => {
            logger.debug('[happyMCP] Sending image:', input.path);
            try {
                const batchId = input.batchId?.trim() || randomUUID();
                const archive = await archiveGeneratedImage({
                    path: input.path,
                    prompt: input.prompt,
                    batchId,
                    sessionId: client.sessionId,
                });
                const { ref, name, size, dims, motionPhoto } = await client.uploadImageAttachment(input.path);
                client.sendFileEvent(ref, name, size, dims, {
                    source: 'generated',
                    ...(input.prompt ? { prompt: input.prompt } : {}),
                    batchId,
                    localPath: archive.imagePath,
                    ...(motionPhoto ? { motionPhoto } : {}),
                });
                return { success: true };
            } catch (error) {
                return { success: false, error: String(error) };
            }
        },
        sendFile: async (input: SendFileInput) => {
            logger.debug('[happyMCP] Sending file:', input.path);
            try {
                const uploaded = await client.uploadMediaAttachment(input.path, input.mimeType);
                client.sendFileEvent(uploaded.ref, uploaded.name, uploaded.size, null, {
                    source: 'generated',
                    kind: uploaded.kind,
                    mimeType: uploaded.mimeType,
                    encrypted: false,
                    localPath: input.path,
                });
                return { success: true };
            } catch (error) {
                return { success: false, error: String(error) };
            }
        },
        browserSessionId: client.sessionId,
        reportBrowserStep: createBrowserStepReporter(client),
        archiveSession: async (reason?: string) => {
            logger.debug('[happyMCP] Archiving current session:', reason);
            if (!options?.archiveSession) {
                return { success: false, error: 'Archive handler is not configured' };
            }
            return options.archiveSession(reason);
        },
        createPreview: async (title) => {
            try {
                const workspace = await previewWorkspaces.create(client.sessionId, title);
                return { success: true, previewId: workspace.previewId, path: workspace.path };
            } catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        publishPreview: async (previewId, mode = 'tunnel') => {
            const hosted = hostedPreviews.get(previewId);
            if (hosted) {
                if (mode !== 'hosted') return { success: false, error: 'This preview is cloud hosted. Create a new workspace for a tunnel.' };
                if (hosted.expiresAt && hosted.expiresAt <= Date.now()) return { success: false, error: 'Preview expired. Create a new workspace.' };
                return { success: true, ...hosted, provider: 'cloudflare', mode, lifetime: '24 hours (cloud hosted)' };
            }
            const existing = previewSlots.get(previewId);
            if (existing) return mode === 'tunnel'
                ? { success: true, url: existing.preview.url, expiresAt: existing.preview.expiresAt, provider: 'cloudflare', mode, lifetime: 'session (at most 24 hours)' }
                : { success: false, error: 'This preview already uses a tunnel. Create a new workspace for cloud hosting.' };
            if (previewSlots.hasPublication(previewId)) return { success: false, error: 'Preview publication is already in progress' };
            if (previewAbort.signal.aborted) return { success: false, error: 'Preview session has stopped' };
            if (!previewSlots.reserve(previewId, mode)) {
                const { used, limit, publishing } = previewSlots.status();
                const pending = publishing ? ` ${publishing} publication${publishing === 1 ? ' is' : 's are'} still starting; wait for ${publishing === 1 ? 'it' : 'them'} to finish.` : '';
                return { success: false, error: `${used}/${limit} Cloudflare tunnel preview slots are in use.${pending} Use list_previews to see active previews and close_preview to close one when the user asks.` };
            }
            try {
                const workspace = await previewWorkspaces.resolveForPublish(client.sessionId, previewId);
                if (mode === 'tunnel') {
                    const running = await startCloudflarePreview(workspace, (expired) => previewSlots.expired(previewId, expired), previewAbort.signal);
                    previewSlots.add(previewId, running);
                    if (!previewCloseRegistered) {
                        client.once('before-close', stopCloudflarePreviews);
                        previewCloseRegistered = true;
                    }
                    client.reportInteractivePreview(running.preview);
                    await previewWorkspaces.remove(client.sessionId, previewId);
                    return { success: true, url: running.preview.url, expiresAt: running.preview.expiresAt, provider: 'cloudflare', mode, lifetime: 'session (at most 24 hours)' };
                }
                const preview = await client.publishInteractivePreview(workspace);
                if (preview.state !== 'ready' || !preview.url) {
                    return { success: false, error: 'Cloud hosting has not become ready. Retry this preview to check its publication; do not create another deployment.' };
                }
                hostedPreviews.set(previewId, { url: preview.url, expiresAt: preview.expiresAt });
                await previewWorkspaces.remove(client.sessionId, previewId);
                return { success: true, url: preview.url, expiresAt: preview.expiresAt, provider: 'cloudflare', mode, lifetime: '24 hours (cloud hosted)' };
            } catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            } finally {
                previewSlots.finishPublication(previewId);
            }
        },
        listPreviews: async () => previewSlots.status(),
        closePreview: async (previewId) => {
            const closed = previewSlots.close(previewId);
            return closed
                ? { success: true, status: previewSlots.status() }
                : { success: false, status: previewSlots.status(), error: 'No active tunnel preview with this ID belongs to this session.' };
        },
        htmlPreview: async (input) => {
            logger.debug('[happyMCP] Previewing inline HTML');
            try {
                const result = await previewHtmlRender({
                    ...(input.html !== undefined ? { html: input.html } : {}),
                    ...(input.path !== undefined ? { path: input.path } : {}),
                    ...(input.width !== undefined ? { width: input.width } : {}),
                    ...(input.appearance !== undefined ? { appearance: input.appearance } : {}),
                });
                return { success: true, result };
            } catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        htmlRender: async (input) => {
            logger.debug('[happyMCP] Rendering inline HTML:', input.title);
            try {
                const prepared = await prepareHtmlRender({
                    ...(input.html !== undefined ? { html: input.html } : {}),
                    ...(input.path !== undefined ? { path: input.path } : {}),
                    allowMissingImages: false,
                });
                const safeTitle = input.title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || 'Interactive Visual';
                const fileName = `${sanitizeFileName(safeTitle).slice(0, 80) || 'visual'}.html`;
                const uploaded = await client.uploadHtmlRenderAttachment(prepared.bytes, fileName);
                const event: HtmlRenderEvent = {
                    version: 1,
                    id: randomUUID(),
                    ref: uploaded.ref,
                    title: safeTitle,
                    height: clampHtmlRenderHeight(input.height),
                    ...(input.heights && input.heights.length > 0 ? { heights: input.heights } : {}),
                    size: uploaded.size,
                    encrypted: true,
                };
                client.reportHtmlRender(event);
                return { success: true, htmlRender: event };
            } catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
    };

    const sessionMcpPath = `/mcp/${randomBytes(32).toString('hex')}`;
    const expectedPathBytes = Buffer.from(sessionMcpPath, 'utf8');
    const server = createServer(async (req, res) => {
        const pathname = (req.url ?? '').split('?', 1)[0];
        const actualPathBytes = Buffer.from(pathname, 'utf8');
        if (actualPathBytes.length !== expectedPathBytes.length || !timingSafeEqual(actualPathBytes, expectedPathBytes)) {
            res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'unauthorized' }));
            return;
        }
        const mcp = createMcpServer(handlers);
        try {
            const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: undefined
            });
            await mcp.connect(transport);
            await transport.handleRequest(req, res);
            res.on('close', () => {
                transport.close();
                mcp.close();
            });
        } catch (error) {
            logger.debug("Error handling request:", error);
            if (!res.headersSent) {
                res.writeHead(500).end();
            }
            mcp.close();
        }
    });

    const baseUrl = await new Promise<URL>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address() as AddressInfo;
            resolve(new URL(`http://127.0.0.1:${addr.port}${sessionMcpPath}`));
        });
    });

    logger.debug(`[happyMCP] server:ready sessionId=${client.sessionId} port=${baseUrl.port}`);
    try { await client.enablePortableContext?.(); }
    catch (error) { server.close(); throw error; }

    return {
        url: baseUrl.toString(),
        toolNames: [
            'start_session',
            ...DELEGATION_MCP_TOOL_NAMES,
            ...SESSION_MAIL_MCP_TOOL_NAMES,
            ...PROJECT_CANVAS_MCP_TOOLS,
            'motion_project_context',
            ...PORTABLE_CONTEXT_TOOL_NAMES,
            ...SCHEDULED_TASK_MCP_TOOL_NAMES,
            ...PR_WATCH_MCP_TOOL_NAMES,
            ...WORKFLOW_MCP_TOOL_NAMES,
            'change_title',
            'send_image',
            'send_file',
            'report_browser_step',
            'archive_session',
            'create_preview',
            'publish_preview',
            'list_previews',
            'close_preview',
            HTML_PREVIEW_TOOL_NAME,
            HTML_RENDER_TOOL_NAME,
        ],
        stop: () => {
            logger.debug(`[happyMCP] server:stop sessionId=${client.sessionId}`);
            stopCloudflarePreviews();
            server.close();
        }
    }
}

async function archiveGeneratedImage(input: {
    path: string;
    prompt?: string;
    batchId: string;
    sessionId: string;
}): Promise<{ imagePath: string; manifestPath: string }> {
    const day = new Date().toISOString().slice(0, 10);
    const batchDir = join(configuration.generatedImagesDir, day, sanitizePathSegment(input.batchId));
    const outputDir = join(batchDir, 'outputs');
    await fs.mkdir(outputDir, { recursive: true });

    const originalName = basename(input.path);
    const imageName = `${Date.now()}-${sanitizeFileName(originalName || 'image.png')}`;
    const imagePath = join(outputDir, imageName);
    await fs.copyFile(input.path, imagePath);

    if (input.prompt?.trim()) {
        await fs.writeFile(join(batchDir, 'prompt.md'), input.prompt.trim() + '\n', 'utf8');
    }

    const manifestPath = join(batchDir, 'manifest.json');
    const existing = await readGeneratedImageManifest(manifestPath);
    const now = new Date().toISOString();
    const manifest = {
        version: 1,
        batchId: input.batchId,
        sessionId: input.sessionId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        prompt: input.prompt ?? existing?.prompt,
        outputs: [
            ...(Array.isArray(existing?.outputs) ? existing.outputs : []),
            {
                path: imagePath,
                originalPath: input.path,
                filename: imageName,
                createdAt: now,
            },
        ],
    };
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    return { imagePath, manifestPath };
}

async function readGeneratedImageManifest(path: string): Promise<any | null> {
    try {
        return JSON.parse(await fs.readFile(path, 'utf8'));
    } catch {
        return null;
    }
}

function sanitizePathSegment(value: string): string {
    return sanitizeFileName(value).replace(/^\.+$/, 'batch');
}

function sanitizeFileName(value: string): string {
    return value.replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'image';
}
