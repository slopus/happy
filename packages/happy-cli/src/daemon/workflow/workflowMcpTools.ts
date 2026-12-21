/** Common HTTP/stdio MCP tool registration for Paws session handoff workflow. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
    WORKFLOW_GATE_PROMPT_MAX_CHARS,
    WORKFLOW_MAX_NODES,
    WORKFLOW_MAX_ROUNDS_HARD_CAP,
    WORKFLOW_NODE_OUTPUT_MAX_CHARS,
    WORKFLOW_NODE_SUMMARY_MAX_CHARS,
    WorkflowCustomNodeInputSchema,
    WorkflowGateKindSchema,
    WorkflowModeSchema,
} from '@slopus/happy-wire';

export const WORKFLOW_MCP_TOOL_NAMES = ['workflow_run'] as const;
export type WorkflowMcpToolName = typeof WORKFLOW_MCP_TOOL_NAMES[number];

export const WorkflowRunMcpInputSchema = z.object({
    action: z.enum(['start', 'step', 'gate', 'complete', 'status']).describe(
        'Action: start a handoff workflow, update a step (optionally binding delegatedTaskId), pause at a human gate, complete, or read status.',
    ),
    mode: WorkflowModeSchema.optional().describe('Workflow mode: "handoff" (default) or "council" (parallel blind proposals via delegation_batch).'),
    title: z.string().trim().min(1).max(160).optional().describe('Short workflow title. Required for action="start".'),
    maxRounds: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP).optional().describe('Max review/revision rounds (1-2, default 2).'),
    primaryAgent: z.string().trim().min(1).max(64).optional().describe('Primary orchestrating agent label/flavor.'),
    peerAgent: z.string().trim().min(1).max(64).optional().describe('Peer handoff agent label/flavor (e.g. codex or antigravity).'),
    initialSummary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional().describe('Short summary for step 1 on start.'),
    initialOutput: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional().describe('Detailed output for step 1 on start.'),
    peerTaskId: z.string().trim().min(1).max(128).optional().describe('Optional delegatedTaskId to bind immediately to peer_review on start.'),
    batchId: z.string().trim().min(1).max(128).optional().describe('Optional delegation_batch batchId to bind immediately to council_parallel on start (mode="council").'),
    nodes: z.array(WorkflowCustomNodeInputSchema).min(2).max(WORKFLOW_MAX_NODES).optional().describe('Optional custom step list overriding the default 7-step template.'),
    nodeId: z.string().trim().min(1).max(64).optional().describe('Target step id (e.g. clarify, peer_review, council_parallel, master_final, gate_plan, dev_relay, code_review, gate_final). Required for step/gate.'),
    status: z.enum(['pending', 'running', 'done', 'failed', 'skipped', 'completed', 'stopped']).optional().describe('Node status for step, or run terminal status for complete.'),
    summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional().describe('Short 1-line summary shown on the flowchart node.'),
    output: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional().describe('Detailed step output shown when the user clicks the node.'),
    delegatedTaskId: z.string().trim().min(1).max(128).optional().describe('Bind a delegate_task taskId so Paws daemon updates this node automatically on completion.'),
    delegationBatchId: z.string().trim().min(1).max(128).optional().describe('Bind a delegation_batch batchId so Paws daemon streams parallel blind lanes & unlocks outputs after atomic seal.'),
    error: z.string().trim().max(500).optional().describe('Failure reason when status="failed".'),
    kind: WorkflowGateKindSchema.optional().describe('Human gate kind ("plan" | "final" | "custom") for action="gate".'),
    prompt: z.string().trim().min(1).max(WORKFLOW_GATE_PROMPT_MAX_CHARS).optional().describe('Clear instruction telling the human what to confirm at this gate. Required for action="gate".'),
});
export type WorkflowRunMcpInput = z.infer<typeof WorkflowRunMcpInputSchema>;

export function workflowToolError(error: unknown): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    };
}

export function registerWorkflowMcpTools(
    server: McpServer,
    call: (args: WorkflowRunMcpInput) => Promise<CallToolResult>,
): void {
    server.registerTool('workflow_run', {
        title: 'Session Handoff Workflow',
        description: 'Drive the live session flowchart & human decision gates for multi-engine handoff workflows (start, step, gate, complete, status). Never self-approves human gates; after action="gate", yield your turn for the user.',
        inputSchema: WorkflowRunMcpInputSchema.shape,
    }, async args => {
        const parsed = WorkflowRunMcpInputSchema.safeParse(args);
        if (!parsed.success) {
            return workflowToolError('Invalid workflow_run arguments: ' + parsed.error.issues.map(i => i.message).join('; '));
        }
        if (parsed.data.action === 'start' && !parsed.data.title) {
            return workflowToolError('title is required when action="start".');
        }
        if (parsed.data.action === 'step') {
            if (!parsed.data.nodeId || !parsed.data.status) {
                return workflowToolError('nodeId and status are required when action="step".');
            }
            if (!['pending', 'running', 'done', 'failed', 'skipped'].includes(parsed.data.status)) {
                return workflowToolError(`Invalid step status "${parsed.data.status}". Expected one of: pending, running, done, failed, skipped.`);
            }
        }
        if (parsed.data.action === 'complete' && parsed.data.status !== undefined) {
            if (!['completed', 'stopped', 'failed'].includes(parsed.data.status)) {
                return workflowToolError(`Invalid complete status "${parsed.data.status}". Expected one of: completed, stopped, failed.`);
            }
        }
        if (parsed.data.action === 'gate' && (!parsed.data.nodeId || !parsed.data.prompt)) {
            return workflowToolError('nodeId and prompt are required when action="gate".');
        }
        try {
            return await call(parsed.data);
        } catch (error) {
            return workflowToolError(error);
        }
    });
}
