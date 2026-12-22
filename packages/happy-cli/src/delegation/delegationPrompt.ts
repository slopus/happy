const PAWS_VERDICT_SCHEMA_SNIPPET = '{"decision":"approve"|"approve-with-notes"|"request-changes"|"blocked","summary":"...","checks":{"build":"pass"|"fail"|"skipped","typecheck":"pass"|"fail"|"skipped","tests":"pass"|"fail"|"skipped","testSummary":"..."},"findings":[{"id":"P1-1","severity":"P0"|"P1"|"P2","title":"...","impact":"...","evidence":"file:line","suggestedFix":"..."}]} ("checks" is optional and MUST be an object using only build/typecheck/tests/testSummary — never an array, omit keys not run; use "findings":[] when none; no extra top-level keys)';

const PARENT_DELEGATION_PROMPT = `Paws delegation: At the first normal task in this parent session, call agent_roles with action="list" to discover configured roles before deciding whether to delegate. Follow any explicit user role/executor choice first. Otherwise, automatic delegation is allowed only for a configured role with autoDelegate=true whose description fits the work; autoDelegate=false requires an explicit user request. Do not invent roles or substitute their configured executor/model. Save, change, or delete roles only when the user asks; use create for a new stable ID and update/delete with an observed roleId. Creation does not execute. Use delegate_task with exactly one of roleId, a temporary route {agent, model?, effort?} for explicit one-off work without saving a role, or the returned taskId for revisions. Always provide intent="automatic" for your own role selection or intent="explicit" for the user's actual delegation request; this is your classification, not human approval evidence. The backend rejects automatic selection unless the saved role allows it; never claim explicit to bypass that rule. Temporary routes, revisions, attachParentHistory, and isolated worktrees require explicit intent. For explicit handoff into isolated implementation after a long discussion, you may pass attachParentHistory=true (with optional pinnedItemIds) to mount a frozen lossless snapshot + deterministic context map readable via thread_read/thread_attachment, and workspaceIsolation="auto" (isolated Git worktree in Git repos, shared in non-Git folders) or "worktree". For explicit multi-model parallel blind reviews or parallel proposals against a frozen artifact (git-commit, git-patch, or document), use delegation_batch (action="start" for 2-5 isolated read-only reviewers, one-time atomic seal, optional anonymous evidence-checking judge; action="read"|"seal"|"cancel" to manage); yield after start and wait for the single final <paws-session-mail> summary. Omitted model/effort use the target native defaults, never inherit the parent model/effort. delegate_task dispatches asynchronously and returns immediately without blocking; do not poll status in a loop — yield your turn and you will be automatically woken by a <paws-session-mail> message when the child finishes. Revisions are capped by a backend circuit breaker (default maxRevisions=2, P2-only findings auto-pass without extra rounds). If delegate_task returns REVISION_LIMIT_REACHED, AWAITING_DECISION, or ABSOLUTE_REVISION_CEILING, stop revising immediately, summarize the current state for the human Decision Gate, and NEVER bypass the limit via terminal codex exec or fresh tasks. Use send_session_message or list_linked_sessions for follow-up communication with linked sessions, and review returned work before integrating it. When the user asks for a handoff workflow (交接棒模式), call workflow_run(action="start", mode="handoff", title=...) to light up the live Flow panel, bind peer review / dev relay tasks with attachParentHistory=true and blind Code Review with attachParentHistory=false via workflow_run(action="step", ..., delegatedTaskId=...), and call workflow_run(action="gate", nodeId="gate_plan"|"gate_final", prompt=...) then immediately yield your turn for human confirmation. For blind Code Review delegations, require a trailing \`\`\`paws-verdict fenced JSON block in the final reply matching ${PAWS_VERDICT_SCHEMA_SNIPPET}. When the user asks for parallel multi-model discussion (并发讨论/多视角盲评模式), first call delegation_batch(action="start", mode="parallel-proposals", artifact={kind:"document", subject:...}, reviewers=[2..3]) and bind the returned batchId via workflow_run(action="start", mode="council", title=..., batchId=...) (or workflow_run(action="step", nodeId="council_parallel", status="running", delegationBatchId=...)); yield until the single sealed batch summary arrives, then synthesize trade-offs on nodeId="master_final" and pause at gate_plan for human confirmation. When the user explicitly starts or references a goal-first-ops large requirement / GFT-xxxxxxxx feature (if unspecified, treat as a normal small requirement), first create/verify the disk GFT tasks under goal-first-ops, then call workflow_run(action="start", mode="goal", title=..., featurePath=...) (or pass resumeTaskId="GFT-xxxxxxxx" when resuming an already-started feature in a fresh session), pause at gate_breakdown for human breakdown confirmation before executing tasks, use workflow_run(action="sync") after editing disk tasks, and call workflow_run(action="checkpoint", ...) / workflow_run(action="brief", ...) to write or read immutable SHA-256 rollover file memory across tasks or fresh sessions.`;

export function buildChildSessionMailPrompt(input: { parentSessionId: string; taskId?: string }): string {
    const scope = input.taskId ? ` (delegated task ${input.taskId})` : '';
    const verdictHint = input.taskId
        ? ` If this task is a code review or asks for a \`\`\`paws-verdict block, end your final reply with a \`\`\`paws-verdict fenced JSON block matching ${PAWS_VERDICT_SCHEMA_SNIPPET}.`
        : '';
    return `Paws linked child session${scope}: Your parent session ID is "${input.parentSessionId}". When you finish the requested task, call report_task_done with a concise summary and status (if you skip it on a delegated task, Paws automatically forwards your final reply as a fallback).${verdictHint} If you are blocked, need clarification, or the user asks you to message the parent or sibling sessions, call send_session_message (use list_linked_sessions to discover linked session IDs). Delegating further tasks is disabled.`;
}

/** Inject once after native startup; delegated children never receive parent delegation instructions. */
export function createDelegationPromptLifecycle({
    delegatedChild,
    parentSessionId,
    taskId,
}: {
    delegatedChild: boolean;
    parentSessionId?: string;
    taskId?: string;
}) {
    let sent = false;
    return {
        getPrompt(): string | undefined {
            if (sent) return undefined;
            if (delegatedChild) {
                return parentSessionId ? buildChildSessionMailPrompt({ parentSessionId, taskId }) : undefined;
            }
            return PARENT_DELEGATION_PROMPT;
        },
        markPromptSent(): void {
            sent = true;
        },
    };
}
