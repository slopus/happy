import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
    AgentRolesInputSchema,
    DelegateTaskToolInputSchema,
    DelegatedTaskTargetInputSchema,
    DelegationBatchArtifactInputSchema,
    DelegationBatchJudgeSpecSchema,
    DelegationBatchModeSchema,
    DelegationBatchReviewerSpecSchema,
    DelegationBatchToolInputSchema,
    DelegationRoleCreateInputSchema,
    DelegationRolePatchSchema,
    type DelegationBatchResponse,
    type DelegationResponse,
} from '@slopus/happy-wire';

export const DELEGATION_MCP_TOOL_NAMES = [
    'agent_roles',
    'delegate_task',
    'read_delegated_task',
    'cancel_delegated_task',
    'delegation_batch',
] as const;
export type DelegationMcpToolName = typeof DELEGATION_MCP_TOOL_NAMES[number];
/** The daemon's ten minute event wait expires before either MCP transport does. */
export const DELEGATION_MCP_TIMEOUT_MS = 11 * 60_000;

type Invoke = (name: DelegationMcpToolName, args: Record<string, unknown>) => Promise<CallToolResult>;

export function registerDelegationMcpTools(server: McpServer, invoke: Invoke): void {
    // Keep the JSON Schema root an object for native MCP clients. The full
    // discriminated contract is also checked in the handler before dispatch.
    server.registerTool('agent_roles', {
        title: 'Manage Delegation Roles',
        description: 'List the configured roles reusable by this account on the current machine before choosing automatic delegation. Create/update/delete roles only when the user asks; creation never executes a task. create accepts an optional stable id (otherwise one is generated) and defaults autoDelegate=false; update requires the exact existing roleId and patch, and cannot change its ID; delete uses roleId. Never guess a role ID from its name. save is legacy upsert compatibility only; prefer create/update. Model and effort may be omitted to use the target native defaults, or supplied as native codes/uniquely advertised labels such as Neon and High. Never invent a model alias or silently substitute another model. Settings and these tools use the same role store. Never include credentials, shell commands or environment variables.',
        inputSchema: z.object({
            action: z.enum(['list', 'create', 'update', 'save', 'delete']),
            role: DelegationRoleCreateInputSchema.optional(),
            roleId: DelegatedTaskTargetInputSchema.shape.taskId.optional(),
            patch: DelegationRolePatchSchema.optional(),
        }).strict(),
    }, async args => invoke('agent_roles', AgentRolesInputSchema.parse(args)));

    server.registerTool('delegate_task', {
        title: 'Delegate a Linked Agent Task',
        description: 'Keep the current agent in control and supply exactly one of roleId (saved role), botId (delegatable Steward Bot with hard-isolated skills and SOUL/MEMORY — inspect available bots via agent_roles action="list"), taskId (revise the same task — reuses the live worker while online, or spawns a fresh worker with saved context if it already slept), or route {agent, model?, effort?} for a one-off task without saving a role. Dispatches asynchronously and returns immediately with taskId and status without blocking; do not poll in a loop — yield your turn and you will be woken automatically by a <paws-session-mail> message when the child finishes. Completed workers stay open for follow-up or revision until idle sleep (default 5 minutes). Revisions are bounded by a backend circuit breaker (default maxRevisions=2, configurable 0..5, severityGate default p0-p1-block where P2-only findings auto-pass). If rejected with REVISION_LIMIT_REACHED, AWAITING_DECISION, or ABSOLUTE_REVISION_CEILING, yield to the human Decision Gate immediately and never bypass via shell commands or fresh tasks. Always classify intent: automatic requires a saved role whose autoDelegate is true or a delegatable bot whose allowDelegation is true; explicit means the user actually requested this delegation. Intent is your classification, not proof of separately collected human approval. Never mark an automatic choice explicit to bypass the policy. Temporary routes, revisions, attachParentHistory, and isolated worktrees require explicit intent. Optional attachParentHistory=true freezes the parent conversation history, injects a deterministic context map (attachments, touched files, omitted items, optional pinnedItemIds), and verifies live thread_read access on the child before turn 1 (fails loudly if mounting fails). Optional workspaceIsolation: "shared" (default), "worktree" (requires Git repo, creates isolated sibling worktree), or "auto" (uses isolated Git worktree inside a Git repo, stays shared for non-Git directories). Follow the user\'s current executor/model choice first. Omitted model/effort use the target native defaults, not this parent\'s model or reasoning effort. Include task requirements, verified facts, constraints, context and expected output. Use a stable requestId for retries. Do not let concurrent agents write the same authoritative file; ask for drafts/patches and review before integrating. A worker finishing does not prove parent review or file save.',
        inputSchema: DelegateTaskToolInputSchema,
    }, async args => invoke('delegate_task', DelegateTaskToolInputSchema.parse(args)));

    server.registerTool('read_delegated_task', {
        title: 'Read a Linked Delegated Task',
        description: 'Read one current status/result snapshot of a delegated task owned by this parent session. Use an actual returned taskId, including after an uncertain wait, to recover the result or inspect an explicit user request. This is a single read; do not repeatedly query status in a loop. It cannot read arbitrary sessions or another parent\'s tasks.',
        inputSchema: DelegatedTaskTargetInputSchema,
    }, async args => invoke('read_delegated_task', DelegatedTaskTargetInputSchema.parse(args)));

    server.registerTool('cancel_delegated_task', {
        title: 'Cancel a Linked Delegated Task',
        description: 'Request cancellation of a delegated task owned by this parent session. Use the taskId returned by delegate_task. Keep draft/result history; a cancellation request is not a confirmed stop until the executor reports a terminal lifecycle. Do not silently switch executor or model on cancellation or failure.',
        inputSchema: DelegatedTaskTargetInputSchema,
    }, async args => invoke('cancel_delegated_task', DelegatedTaskTargetInputSchema.parse(args)));

    server.registerTool('delegation_batch', {
        title: 'Run or Manage Parallel Blind Review Batch',
        description: 'Run or manage a 2-5 reviewer isolated read-only blind review or parallel proposal batch against one frozen artifact (git-commit, git-patch, or document). action="start" (requires intent="explicit") freezes the artifact, launches independent reviewers without parent history or sibling visibility, seals results once at completion or deadline, and dispatches at most one anonymous evidence-checking judge (set judge="none" to skip); yield after start and wait for the single final <paws-session-mail> summary. action="read" inspects status/results once (never poll); action="seal" seals completed reviewers early; action="cancel" cancels one slot (with slotId="reviewer-A") or the entire batch (without slotId).',
        inputSchema: z.object({
            action: z.enum(['start', 'read', 'seal', 'cancel']),
            requestId: DelegatedTaskTargetInputSchema.shape.taskId.optional(),
            intent: z.literal('explicit').optional(),
            title: z.string().trim().min(1).max(200).optional(),
            mode: DelegationBatchModeSchema.optional(),
            artifact: DelegationBatchArtifactInputSchema.optional(),
            reviewers: z.array(DelegationBatchReviewerSpecSchema).min(2).max(5).optional(),
            judge: DelegationBatchJudgeSpecSchema.optional(),
            deadlineMs: z.number().int().min(30_000).max(1_800_000).optional(),
            minCompleted: z.number().int().min(1).max(5).optional(),
            batchId: DelegatedTaskTargetInputSchema.shape.taskId.optional(),
            slotId: z.string().regex(/^reviewer-[A-E]$/).optional(),
        }).strict(),
    }, async args => invoke('delegation_batch', DelegationBatchToolInputSchema.parse(args)));
}

export function delegationBatchToolResponse(response: DelegationBatchResponse): CallToolResult {
    const failed = !response.success || response.batch?.status === 'failed';
    return {
        isError: failed,
        content: [{
            type: 'text',
            text: JSON.stringify(response),
        }],
    };
}

/** Return the current artifact without copying every historical prompt/result into the parent context. */
export function delegationToolResponse(response: DelegationResponse): CallToolResult {
    const { task, ...rest } = response;
    const payload = task ? (() => {
        const { prompt: _prompt, context: _context, history, result, ...summary } = task;
        return {
            ...rest,
            task: summary,
            ...(result ? { result } : {}),
            versions: history.map(version => ({
                version: version.version, status: version.status, intent: version.intent, resultAvailable: Boolean(version.result),
                ...(version.finishedAt === undefined ? {} : { finishedAt: version.finishedAt }),
            })),
        };
    })() : rest;
    const failed = !response.success || task?.status === 'failed' || task?.status === 'interrupted';
    return {
        isError: failed,
        content: [{
            type: 'text',
            text: JSON.stringify(payload) + (task?.childSessionId
                ? '\n<happy-session>\n' + JSON.stringify({ sessionId: task.childSessionId, title: task.title }) + '\n</happy-session>'
                : ''),
        }],
    };
}
