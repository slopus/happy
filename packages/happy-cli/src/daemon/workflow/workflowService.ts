import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    buildGoalWorkflowNodes,
    COUNCIL_NODE_IDS,
    effectiveDelegatedTaskMaxVersions,
    findActiveWorkflowGateNode,
    formatWorkflowGateWakePrompt,
    formatWorkflowInsertNodeWakePrompt,
    GOAL_NODE_IDS,
    goalTaskNodeId,
    HANDOFF_NODE_IDS,
    mapGoalTaskStatusToWorkflowNodeStatus,
    resolveHandoffEngineLabels,
    resolveWorkflowGatePhase,
    resolveWorkflowPhaseRound,
    truncateWorkflowText,
    WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS,
    WORKFLOW_DEFAULT_MAX_ROUNDS,
    WORKFLOW_GATE_NOTE_MAX_CHARS,
    WORKFLOW_GOAL_MAX_TASKS,
    WORKFLOW_MAX_NODES,
    WORKFLOW_MAX_ROUNDS_HARD_CAP,
    WORKFLOW_MCP_BRIEF_MAX_CHARS,
    WORKFLOW_NODE_HISTORY_MAX_ITEMS,
    WORKFLOW_NODE_OUTPUT_MAX_CHARS,
    WORKFLOW_NODE_SUMMARY_MAX_CHARS,
    WORKFLOW_NODE_TITLE_MAX_CHARS,
    WORKFLOW_RUN_VERSION,
    WorkflowInsertNodeRpcRequestSchema,
    WorkflowMcpRequestSchema,
    WorkflowResolveGateRpcRequestSchema,
    WorkflowRunV1Schema,
    type DelegatedTask,
    type DelegationBatch,
    type WorkflowCouncilBatchV1,
    type WorkflowDispatchChannel,
    type WorkflowDispatchVerdictV1,
    type WorkflowInsertNodeRpcRequest,
    type WorkflowInsertNodeRpcResponse,
    type WorkflowMcpRequest,
    type WorkflowMcpResponse,
    type WorkflowNodeDispatchV1,
    type WorkflowNodeRoundRecordV1,
    type WorkflowNodeV1,
    type WorkflowResolveGateRpcRequest,
    type WorkflowResolveGateRpcResponse,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import type { DelegationTaskEventInfo } from '../delegation/service';
import {
    createWorkflowGoalBridge,
    type GoalWorkflowFeatureSnapshot,
    type WorkflowGoalBridge,
} from './workflowGoalBridge';

const CONTROL_AUTH_PREFIX = 'PawsWorkflow ';
const HEX_SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_PERSISTED_RUNS = 200;

const PersistedWorkflowStoreSchema = z.object({
    version: z.literal(1),
    runs: z.record(z.string(), WorkflowRunV1Schema),
}).strict();

export interface WorkflowSessionAuth {
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    controlSecret?: string;
    ineligible?: boolean;
    scheduledTurnActive?: boolean;
}

export function workflowSessionControlProof(input: {
    token: string;
    sessionId: string;
    encryptionVariant: 'legacy' | 'dataKey';
    sessionEncryptionKey?: Uint8Array;
    controlSecret?: string;
}): string | undefined {
    let principalMaterial: Buffer;
    if (input.encryptionVariant === 'legacy') {
        if (!input.controlSecret || !HEX_SHA256_RE.test(input.controlSecret)) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.controlSecret, 'hex');
    } else {
        if (!input.sessionEncryptionKey || input.sessionEncryptionKey.length === 0) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.sessionEncryptionKey);
    }

    return createHmac(
        'sha256',
        Buffer.concat([
            Buffer.from(input.token, 'utf8'),
            Buffer.from([0]),
            Buffer.from(input.encryptionVariant, 'utf8'),
            Buffer.from([0]),
            principalMaterial,
        ]),
    )
        .update(`paws-workflow-v1:${input.sessionId}`)
        .digest('hex');
}

export function createWorkflowControlHandler(options: {
    token: string;
    resolveSessionAuth: (sessionId: string) => WorkflowSessionAuth | null;
    handle: (request: WorkflowMcpRequest) => Promise<WorkflowMcpResponse>;
}) {
    return async (
        authorization: string | undefined,
        body: unknown,
    ): Promise<{ status: number; result: WorkflowMcpResponse }> => {
        if (!authorization || !authorization.startsWith(CONTROL_AUTH_PREFIX)) {
            return { status: 401, result: { success: false, error: 'Workflow authentication failed' } };
        }
        const providedHex = authorization.slice(CONTROL_AUTH_PREFIX.length);
        if (!HEX_SHA256_RE.test(providedHex)) {
            return { status: 401, result: { success: false, error: 'Workflow authentication failed' } };
        }

        const parsed = WorkflowMcpRequestSchema.safeParse(body);
        if (!parsed.success) {
            return { status: 400, result: { success: false, error: 'Invalid workflow request payload' } };
        }

        const sessionAuth = options.resolveSessionAuth(parsed.data.sessionId);
        if (!sessionAuth) {
            return { status: 401, result: { success: false, error: 'Workflow authentication failed' } };
        }

        const expectedProof = workflowSessionControlProof({
            token: options.token,
            sessionId: parsed.data.sessionId,
            encryptionVariant: sessionAuth.encryptionVariant,
            sessionEncryptionKey: sessionAuth.encryptionKey,
            controlSecret: sessionAuth.controlSecret,
        });
        if (!expectedProof) {
            return { status: 401, result: { success: false, error: 'Workflow authentication failed' } };
        }

        const providedBuf = Buffer.from(providedHex, 'hex');
        const expectedBuf = Buffer.from(expectedProof, 'hex');
        if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
            return { status: 401, result: { success: false, error: 'Workflow authentication failed' } };
        }

        if (sessionAuth.ineligible) {
            return {
                status: 401,
                result: { success: false, error: 'Workflow control is only allowed from an active parent session on this daemon' },
            };
        }
        if (sessionAuth.scheduledTurnActive && parsed.data.action !== 'status' && parsed.data.action !== 'brief') {
            return {
                status: 403,
                result: { success: false, error: 'Workflow mutations are disabled during automated or webhook runs' },
            };
        }

        const result = await options.handle(parsed.data);
        return { status: result.success ? 200 : 400, result };
    };
}

export interface WorkflowCoordinatorDeps {
    stateFilePath: string;
    now?: () => number;
    resolveSessionFlavor?: (sessionId: string) => string | undefined;
    resolveSessionDirectory?: (sessionId: string) => string | undefined;
    isWorkerAlive?: (sessionId: string) => boolean;
    resumeSession?: (sessionId: string) => Promise<boolean>;
    readTaskView?: (parentSessionId: string, taskId: string) => { task: DelegatedTask; attachParentHistory?: boolean } | undefined;
    readBatchView?: (parentSessionId: string, batchId: string) => DelegationBatch | undefined;
    goalBridge?: WorkflowGoalBridge;
    publishWorkflowRun: (sessionId: string, run: WorkflowRunV1) => Promise<void>;
    deliverSessionMessage: (input: {
        sessionId: string;
        localId: string;
        text: string;
        displayText: string;
    }) => Promise<boolean>;
    onGateWaitingPush?: (input: { sessionId: string; run: WorkflowRunV1; node: WorkflowNodeV1 }) => void;
}

export interface WorkflowCoordinator {
    load(): Promise<void>;
    dispose(): void;
    getRun(sessionId: string): WorkflowRunV1 | undefined;
    getBoundBatchIds(sessionId: string): string[];
    handleMcp(raw: unknown): Promise<WorkflowMcpResponse>;
    resolveGate(raw: unknown): Promise<WorkflowResolveGateRpcResponse>;
    insertNode(raw: unknown): Promise<WorkflowInsertNodeRpcResponse>;
    onDelegatedTaskEvent(info: DelegationTaskEventInfo): Promise<void>;
    onDelegationBatchUpdated(batch: DelegationBatch): Promise<void>;
    republishSession(sessionId: string): Promise<void>;
    republishAll(): Promise<void>;
}

function isCouncilBatchInFlight(status: DelegationBatch['status']): boolean {
    return status === 'running' || status === 'sealed' || status === 'judging';
}

function projectCouncilBatch(batch: DelegationBatch): {
    council: WorkflowCouncilBatchV1;
    nodeStatus: 'running' | 'done' | 'failed';
    summary: string;
    error?: string;
} {
    // Defense-in-depth anti-anchoring guard: NEVER expose member proposal bodies before atomic seal.
    const sealed = batch.sealedRevision > 0;
    const exposeJudgeOutput = batch.status === 'completed' && batch.judge?.status === 'completed';

    const lanes = batch.members.map(member => {
        const label = (member.label?.trim() || `${member.anonymousLabel} · ${member.roleName}`).slice(0, 120);
        const output = sealed && member.includedInSeal
            ? truncateWorkflowText(member.result?.text, WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS)
            : undefined;
        const error = member.error ? truncateWorkflowText(member.error, 400) : undefined;
        return {
            slotId: member.slotId,
            label,
            agent: member.agent,
            status: member.status,
            ...(member.includedInSeal ? { includedInSeal: true } : {}),
            ...(output ? { output } : {}),
            ...(error ? { error } : {}),
        };
    });

    const judge = batch.judge
        ? {
            label: batch.judge.roleName.slice(0, 120),
            agent: batch.judge.agent,
            status: batch.judge.status,
            ...(exposeJudgeOutput && batch.judge.result?.text
                ? { output: truncateWorkflowText(batch.judge.result.text, WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS) }
                : {}),
            ...(batch.judge.error ? { error: truncateWorkflowText(batch.judge.error, 400) } : {}),
        }
        : undefined;

    const council: WorkflowCouncilBatchV1 = {
        batchId: batch.id,
        batchMode: batch.mode,
        batchStatus: batch.status,
        sealed,
        sealedRevision: batch.sealedRevision,
        lanes,
        ...(judge ? { judge } : {}),
    };

    const total = lanes.length;
    const completedCount = lanes.filter(l => l.status === 'completed').length;
    const activeCount = lanes.filter(l => l.status === 'starting' || l.status === 'running' || l.status === 'waiting-for-input').length;
    const sealedCount = lanes.filter(l => l.includedInSeal).length;

    if (batch.status === 'completed' || batch.status === 'sealed-no-judge') {
        const summary = batch.judge?.status === 'completed'
            ? `${sealedCount}/${total} 已原子封口 · 匿名裁判已汇合`
            : `${sealedCount}/${total} 已原子封口 · 点下方泳道对比`;
        return { council, nodeStatus: 'done', summary };
    }

    if (batch.status === 'failed' || batch.status === 'cancelled') {
        const error = truncateWorkflowText(batch.error?.trim() || `并发盲审批次未完成（${batch.status}）`, 500)!;
        return {
            council,
            nodeStatus: 'failed',
            summary: truncateWorkflowText(error, WORKFLOW_NODE_SUMMARY_MAX_CHARS)!,
            error,
        };
    }

    if (batch.status === 'sealed' || batch.status === 'judging') {
        const summary = batch.judge
            ? `${sealedCount}/${total} 已原子封口 · 匿名裁判汇合中…`
            : `${sealedCount}/${total} 已原子封口 · 整理结果中`;
        return { council, nodeStatus: 'running', summary };
    }

    const summary = completedCount > 0
        ? `${completedCount}/${total} 已交卷（盲锁中）· ${activeCount} 路思考中`
        : `${total} 路正在空白沙箱并行思考（封口前互不可见）`;
    return { council, nodeStatus: 'running', summary };
}

function applyCouncilBatchToNode(node: WorkflowNodeV1, batch: DelegationBatch, ts: number): boolean {
    const projected = projectCouncilBatch(batch);
    const beforeFingerprint = JSON.stringify({
        status: node.status,
        summary: node.summary,
        error: node.error,
        council: node.council,
    });

    node.delegationBatchId = batch.id;
    node.council = projected.council;
    if (node.goalTaskId) {
        // Disk-backed GFT nodes stay authoritative on disk; finishing an inner council batch
        // must not prematurely mark the outer GFT task 'done' while index.md is still in progress.
        if (projected.nodeStatus === 'failed') {
            node.status = 'failed';
        } else if (projected.nodeStatus === 'running') {
            node.status = 'running';
        } else if (node.goalTaskStatus === 'done') {
            node.status = 'done';
        } else if (node.status === 'failed') {
            node.status = node.goalTaskStatus === 'blocked' ? 'failed' : 'running';
        } else if (node.status === 'pending') {
            node.status = 'running';
        }
    } else {
        node.status = projected.nodeStatus;
    }
    node.summary = projected.summary;
    if (projected.error) {
        node.error = projected.error;
    } else {
        delete node.error;
    }
    if (node.status === 'running') {
        node.startedAt = node.startedAt ?? ts;
        delete node.finishedAt;
    } else {
        node.startedAt = node.startedAt ?? ts;
        node.finishedAt = node.finishedAt ?? ts;
    }

    const afterFingerprint = JSON.stringify({
        status: node.status,
        summary: node.summary,
        error: node.error,
        council: node.council,
    });
    return beforeFingerprint !== afterFingerprint;
}

function isDispatchInFlight(status: WorkflowNodeDispatchV1['status']): boolean {
    return status === 'starting' || status === 'running' || status === 'waiting-for-input';
}

function isDispatchTerminal(status: WorkflowNodeDispatchV1['status']): boolean {
    return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function resolveCurrentVersionDecisionGate(
    task: DelegatedTask,
    round: number,
): DelegatedTask['decisionGate'] | undefined {
    const gate = task.decisionGate;
    if (!gate) return undefined;
    if (typeof task.startedAt === 'number') {
        if (gate.createdAt < task.startedAt) return undefined;
        if (round > 1 && gate.resolvedAt !== undefined && gate.resolvedAt < task.startedAt) return undefined;
    }
    return gate;
}

function projectDelegatedTaskDispatch(
    task: DelegatedTask,
    options?: {
        status?: DelegatedTask['status'];
        version?: number;
        attachParentHistory?: boolean;
    },
): WorkflowNodeDispatchV1 {
    const status = options?.status ?? task.status;
    const round = Math.max(1, Math.trunc(options?.version ?? task.version ?? 1));
    const hasSharedHistory = options?.attachParentHistory !== undefined
        ? options.attachParentHistory
        : Boolean(
            task.attachedHistory
            || task.history?.some(item => Boolean(item.attachedHistory)),
        );
    const channel: WorkflowDispatchChannel = hasSharedHistory ? 'handoff-context' : 'mailbox-blind';
    const rawMaxRounds = typeof task.effectiveMaxVersions === 'number' && task.effectiveMaxVersions > 0
        ? task.effectiveMaxVersions
        : task.budget
            ? effectiveDelegatedTaskMaxVersions(task.budget)
            : undefined;
    const maxRounds = rawMaxRounds ? Math.max(round, rawMaxRounds) : undefined;
    const roleName = truncateWorkflowText(task.roleName, 120);

    const currentGate = status === 'completed' ? resolveCurrentVersionDecisionGate(task, round) : undefined;
    const awaitingDecision = Boolean(currentGate && !currentGate.resolvedAt);
    const humanAcceptedGate = Boolean(currentGate?.resolvedAt && currentGate.resolution?.action === 'accept');

    let verdict: WorkflowDispatchVerdictV1 | undefined;
    if (status === 'completed' && task.verdict) {
        const findings = task.verdict.findings ?? [];
        let p0 = 0;
        let p1 = 0;
        let p2 = 0;
        for (const finding of findings) {
            if (finding.severity === 'P0') p0 += 1;
            else if (finding.severity === 'P1') p1 += 1;
            else p2 += 1;
        }
        const effectiveDecision = task.verdict.effectiveDecision ?? task.verdict.decision;
        const severityGate = task.budget?.severityGate ?? 'p0-p1-block';
        const hasBlocking = severityGate === 'advisory-only'
            ? false
            : severityGate === 'p0-only'
                ? p0 > 0
                : (p0 > 0 || p1 > 0);
        const checksFailed = task.verdict.checks?.build === 'fail'
            || task.verdict.checks?.typecheck === 'fail'
            || task.verdict.checks?.tests === 'fail';
        const decisionApproved = effectiveDecision === 'approve' || effectiveDecision === 'approve-with-notes';
        // If a decision gate opened on this version, ONLY explicit human 'accept' passes it;
        // unresolved gates and 'cancel'/'grant-revision' resolutions remain blocked until a new revision passes.
        const passed = currentGate
            ? humanAcceptedGate
            : (decisionApproved && !hasBlocking && !checksFailed);
        verdict = {
            p0,
            p1,
            p2,
            passed,
            ...(task.verdict.p2OnlyAutoApproved ? { autoApproved: true } : {}),
            ...(awaitingDecision ? { awaitingDecision: true } : {}),
        };
    }

    return {
        taskId: task.id,
        channel,
        agent: (task.agent || 'codex').trim().slice(0, 64),
        ...(roleName ? { roleName } : {}),
        status,
        round,
        ...(maxRounds ? { maxRounds } : {}),
        ...(awaitingDecision ? { awaitingDecision: true } : {}),
        ...(verdict ? { verdict } : {}),
    };
}

function archiveNodeRoundIfTerminal(node: WorkflowNodeV1, ts: number): void {
    if (node.status !== 'done' && node.status !== 'failed') return;
    if (!node.summary && !node.output && !node.error && !node.dispatch) return;
    const existingHistory = node.history ?? [];
    const lastArchivedRound = existingHistory.length > 0
        ? existingHistory[existingHistory.length - 1].round
        : 0;
    const recordedRound = Math.max(node.dispatch?.round ?? 1, lastArchivedRound + 1);
    const record: WorkflowNodeRoundRecordV1 = {
        round: recordedRound,
        status: node.status,
        ...(node.summary ? { summary: node.summary } : {}),
        ...(node.output ? { output: node.output } : {}),
        ...(node.error ? { error: node.error } : {}),
        ...(node.dispatch ? { dispatch: structuredClone(node.dispatch) } : {}),
        recordedAt: node.finishedAt ?? ts,
    };
    node.history = [...existingHistory, record].slice(-WORKFLOW_NODE_HISTORY_MAX_ITEMS);
}

function formatEngineDisplayLabel(engine?: string): string | undefined {
    const trimmed = engine?.trim();
    if (!trimmed) return undefined;
    const lower = trimmed.toLowerCase();
    if (lower === 'codex' || lower === 'openai' || lower === 'gpt') return 'Codex';
    if (lower === 'antigravity' || lower === 'gemini') return 'Gemini';
    if (lower === 'claude') return 'Claude';
    if (lower === 'opencode') return 'OpenCode';
    return trimmed.slice(0, 64);
}

function applyDelegatedTaskToNode(
    node: WorkflowNodeV1,
    info: DelegationTaskEventInfo,
    ts: number,
    options?: {
        preserveSummary?: boolean;
        preserveOutput?: boolean;
        preserveLegacyDone?: boolean;
        skipArchive?: boolean;
    },
): boolean {
    if (node.status === 'skipped') return false;

    const prevDispatch = node.dispatch;
    const isSameTask = Boolean(prevDispatch && prevDispatch.taskId === info.task.id);
    const currentRound = isSameTask ? prevDispatch!.round : 0;
    if (isSameTask && info.version < currentRound) return false;

    const isNewRevision = !isSameTask || info.version > currentRound;
    if (!isNewRevision && prevDispatch && isDispatchTerminal(prevDispatch.status)) {
        // Once a version reaches a terminal dispatch status, ignore delayed non-terminal/conflicting events;
        // allow completed -> completed refreshes (e.g., async bloat-warning gate or human decisionGate resolution).
        if (!(prevDispatch.status === 'completed' && info.status === 'completed')) {
            return false;
        }
    }

    const beforeFingerprint = JSON.stringify({
        status: node.status,
        summary: node.summary,
        output: node.output,
        error: node.error,
        dispatch: node.dispatch,
        history: node.history,
    });

    if (!options?.skipArchive && isNewRevision && (node.status === 'done' || node.status === 'failed')) {
        archiveNodeRoundIfTerminal(node, ts);
    }

    const dispatch = projectDelegatedTaskDispatch(info.task, {
        status: info.status,
        version: info.version,
        attachParentHistory: info.attachParentHistory,
    });
    const currentGate = info.status === 'completed'
        ? resolveCurrentVersionDecisionGate(info.task, dispatch.round)
        : undefined;
    const humanAcceptedGate = Boolean(currentGate?.resolvedAt && currentGate.resolution?.action === 'accept');
    const blockedByGate = Boolean(currentGate && !humanAcceptedGate);

    node.delegatedTaskId = info.task.id;
    node.dispatch = dispatch;

    if (isDispatchInFlight(info.status)) {
        const keepLegacyDone = Boolean(options?.preserveLegacyDone && node.status === 'done');
        if (!keepLegacyDone) {
            node.status = 'running';
            node.startedAt = node.startedAt ?? ts;
            delete node.finishedAt;
            delete node.error;
            if (isNewRevision) {
                if (!options?.preserveOutput) delete node.output;
                if (!options?.preserveSummary) {
                    node.summary = truncateWorkflowText(
                        `第 ${dispatch.round} 轮派发执行中…`,
                        WORKFLOW_NODE_SUMMARY_MAX_CHARS,
                    );
                }
            }
        }
    } else if (info.status === 'completed') {
        const extracted = summarizeTaskOutput(info);
        const blockedByVerdict = Boolean(dispatch.verdict && !dispatch.verdict.passed);
        if (blockedByVerdict || blockedByGate) {
            node.status = 'failed';
            node.startedAt = node.startedAt ?? ts;
            node.finishedAt = ts;
            node.error = truncateWorkflowText(
                currentGate?.headline || info.task.verdict?.summary || 'Code Review 存在阻断问题待修改',
                500,
            );
        } else if (node.goalTaskId) {
            if (node.goalTaskStatus === 'done') {
                node.status = 'done';
            } else if (node.status === 'failed') {
                node.status = node.goalTaskStatus === 'blocked' ? 'failed' : 'running';
            }
            if (node.status === 'done') {
                node.startedAt = node.startedAt ?? ts;
                node.finishedAt = node.finishedAt ?? ts;
            } else {
                delete node.finishedAt;
            }
            delete node.error;
        } else {
            node.status = 'done';
            node.startedAt = node.startedAt ?? ts;
            node.finishedAt = ts;
            delete node.error;
        }
        if (!options?.preserveSummary && extracted.summary) node.summary = extracted.summary;
        if (!options?.preserveOutput && extracted.output) node.output = extracted.output;
    } else if (info.status === 'failed' || info.status === 'interrupted' || info.status === 'cancelled') {
        const extracted = summarizeTaskOutput(info);
        node.status = 'failed';
        node.startedAt = node.startedAt ?? ts;
        node.finishedAt = ts;
        if (isNewRevision && !options?.preserveOutput) delete node.output;
        if (!options?.preserveSummary && extracted.summary) node.summary = extracted.summary;
        if (extracted.error) node.error = extracted.error;
    }

    const afterFingerprint = JSON.stringify({
        status: node.status,
        summary: node.summary,
        output: node.output,
        error: node.error,
        dispatch: node.dispatch,
        history: node.history,
    });
    return beforeFingerprint !== afterFingerprint;
}

function summarizeTaskOutput(info: DelegationTaskEventInfo): { summary?: string; output?: string; error?: string } {
    const verdict = info.task.verdict;
    const rawText = (info.resultText ?? info.task.result?.text)?.trim();
    const error = (info.error ?? info.task.error)?.trim();

    if (info.status === 'completed') {
        let summary: string | undefined;
        if (verdict) {
            const p0 = verdict.findings.filter(f => f.severity === 'P0').length;
            const p1 = verdict.findings.filter(f => f.severity === 'P1').length;
            const p2 = verdict.findings.filter(f => f.severity === 'P2').length;
            const suffix = verdict.p2OnlyAutoApproved ? '（已自动放行）' : '';
            summary = truncateWorkflowText(`P0=${p0} · P1=${p1} · P2=${p2}${suffix} · ${verdict.summary}`, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
        } else if (rawText) {
            const firstLine = rawText.split('\n').map(l => l.trim()).find(Boolean);
            summary = truncateWorkflowText(firstLine, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
        }
        return {
            summary: summary ?? '子任务已完成并回传结果',
            output: truncateWorkflowText(rawText, WORKFLOW_NODE_OUTPUT_MAX_CHARS),
        };
    }

    if (info.status === 'failed' || info.status === 'interrupted' || info.status === 'cancelled') {
        const reason = truncateWorkflowText(error || `子任务结束状态：${info.status}`, 400);
        return {
            summary: truncateWorkflowText(reason, WORKFLOW_NODE_SUMMARY_MAX_CHARS),
            error: reason,
        };
    }

    return {};
}

function cloneRun(run: WorkflowRunV1): WorkflowRunV1 {
    return structuredClone(run);
}

function boundWorkflowBrief(
    brief: string | null | undefined,
    checkpointPath: string | null | undefined,
): string | undefined {
    if (!brief) return undefined;
    if (brief.length <= WORKFLOW_MCP_BRIEF_MAX_CHARS) return brief;
    const suffix = checkpointPath
        ? `\n\n…（完整交接记录已截断，请读取磁盘原件：${checkpointPath}）`
        : '\n\n…（完整交接记录已截断，请读取磁盘 rollovers/ 原件）';
    const maxHead = Math.max(0, WORKFLOW_MCP_BRIEF_MAX_CHARS - suffix.length);
    return `${brief.slice(0, maxHead).trimEnd()}${suffix}`.slice(0, WORKFLOW_MCP_BRIEF_MAX_CHARS);
}

export function createWorkflowCoordinator(deps: WorkflowCoordinatorDeps): WorkflowCoordinator {
    const now = deps.now ?? (() => Date.now());
    const goalBridge = deps.goalBridge ?? createWorkflowGoalBridge();
    const runs = new Map<string, WorkflowRunV1>();
    const goalWatchers = new Map<string, { watchers: Map<string, FSWatcher>; timer?: ReturnType<typeof setTimeout> }>();
    const resolvingGateSessions = new Set<string>();
    const deferredGoalSyncSessions = new Set<string>();
    let disposed = false;
    let opQueue = Promise.resolve();

    const serialize = <T>(fn: () => Promise<T> | T): Promise<T> => {
        const next = opQueue.then(fn, fn);
        opQueue = next.then(() => undefined, () => undefined);
        return next;
    };

    async function persist(): Promise<void> {
        const entries = [...runs.entries()]
            .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
            .slice(0, MAX_PERSISTED_RUNS);
        const payload = {
            version: 1 as const,
            runs: Object.fromEntries(entries),
        };
        await mkdir(dirname(deps.stateFilePath), { recursive: true, mode: 0o700 });
        const tmp = `${deps.stateFilePath}.${randomUUID()}.tmp`;
        try {
            const handle = await open(tmp, 'wx', 0o600);
            try {
                await handle.writeFile(JSON.stringify(payload), 'utf8');
                await handle.sync();
            } finally {
                await handle.close();
            }
            await rename(tmp, deps.stateFilePath);
        } catch (error) {
            await unlink(tmp).catch(() => undefined);
            throw error;
        }
    }

    async function publishSafely(sessionId: string, run: WorkflowRunV1): Promise<void> {
        try {
            await deps.publishWorkflowRun(sessionId, cloneRun(run));
        } catch {
            // Persisted locally; reconnect / next republish will reconcile metadata.
        }
    }

    function updateRunStatusFromNodes(run: WorkflowRunV1): void {
        if (run.status === 'stopped') return;
        const activeGate = findActiveWorkflowGateNode(run);
        if (activeGate) {
            run.status = 'awaiting-human';
            run.activeNodeId = activeGate.id;
            return;
        }
        const runningNode = run.nodes.find(node => node.status === 'running');
        if (runningNode) {
            run.status = 'running';
            run.activeNodeId = runningNode.id;
            return;
        }
        const failedNode = run.nodes.find(node => node.status === 'failed');
        if (failedNode) {
            run.status = 'failed';
            run.activeNodeId = failedNode.id;
            return;
        }
        const allTerminal = run.nodes.every(node => node.status === 'done' || node.status === 'skipped');
        if (allTerminal) {
            run.status = 'completed';
            run.activeNodeId = run.nodes.at(-1)?.id;
            return;
        }
        const nextPending = run.nodes.find(node => node.status === 'pending');
        run.status = 'running';
        run.activeNodeId = nextPending?.id;
    }

    const hasResolvedLaterGate = (run: WorkflowRunV1, nodeIdx: number): boolean =>
        run.nodes
            .slice(nodeIdx + 1)
            .some(n => n.contextMode === 'human-gate' && (n.status === 'done' || Boolean(n.gate?.resolution)));

    const syncBoundCouncilNode = (sessionId: string, node: WorkflowNodeV1, ts: number): boolean => {
        if (!node.delegationBatchId || !deps.readBatchView) return false;
        if (node.status === 'done' || node.status === 'skipped') return false;
        const latest = deps.readBatchView(sessionId, node.delegationBatchId);
        if (!latest) return false;
        return applyCouncilBatchToNode(node, latest, ts);
    };

    const isSameCompletedDispatchVersion = (
        node: WorkflowNodeV1,
        task: DelegatedTask,
        version: number,
        status: DelegatedTask['status'],
    ): boolean => Boolean(
        node.dispatch
        && node.dispatch.taskId === task.id
        && node.dispatch.round === version
        && node.dispatch.status === 'completed'
        && status === 'completed',
    );

    const isDecisionGateRefreshCandidate = (
        node: WorkflowNodeV1,
        task: DelegatedTask,
        version: number,
        status: DelegatedTask['status'],
    ): boolean => {
        if (!isSameCompletedDispatchVersion(node, task, version, status)) return false;
        return Boolean(node.dispatch?.awaitingDecision || resolveCurrentVersionDecisionGate(task, version));
    };

    const syncBoundDispatchNode = (
        sessionId: string,
        node: WorkflowNodeV1,
        ts: number,
        options?: { onlyDecisionGateRefresh?: boolean },
    ): boolean => {
        if (!node.delegatedTaskId || !deps.readTaskView) return false;
        if (node.status === 'skipped') return false;
        const latest = deps.readTaskView(sessionId, node.delegatedTaskId);
        if (!latest) return false;
        const isSameCompletedVersion = isSameCompletedDispatchVersion(node, latest.task, latest.task.version, latest.task.status);
        if (
            options?.onlyDecisionGateRefresh
            && !isDecisionGateRefreshCandidate(node, latest.task, latest.task.version, latest.task.status)
        ) {
            return false;
        }
        const isUnprojectedLegacyDone = node.status === 'done' && !node.dispatch;
        return applyDelegatedTaskToNode(
            node,
            {
                task: latest.task,
                version: latest.task.version,
                status: latest.task.status,
                attachParentHistory: latest.attachParentHistory,
                resultText: latest.task.result?.text,
                error: latest.task.error,
            },
            ts,
            isUnprojectedLegacyDone
                ? { preserveLegacyDone: true, preserveSummary: Boolean(node.summary), preserveOutput: Boolean(node.output), skipArchive: true }
                : isSameCompletedVersion
                    ? { preserveSummary: Boolean(node.summary), preserveOutput: Boolean(node.output) }
                    : undefined,
        );
    };

    const syncRunBoundCouncilNodes = (sessionId: string, run: WorkflowRunV1, ts: number): boolean => {
        if (run.status === 'stopped' || run.status === 'completed') return false;
        const awaitingHuman = run.status === 'awaiting-human';
        let changed = false;
        for (let idx = 0; idx < run.nodes.length; idx++) {
            const node = run.nodes[idx];
            if (node.contextMode === 'human-gate') continue;
            if (hasResolvedLaterGate(run, idx)) continue;
            if (!awaitingHuman && node.delegationBatchId && syncBoundCouncilNode(sessionId, node, ts)) {
                changed = true;
            }
            if (node.delegatedTaskId && syncBoundDispatchNode(sessionId, node, ts, awaitingHuman ? { onlyDecisionGateRefresh: true } : undefined)) {
                changed = true;
            }
        }
        if (changed) {
            run.updatedAt = ts;
            updateRunStatusFromNodes(run);
        }
        return changed;
    };

    const clearGoalWatchers = (sessionId: string): void => {
        const entry = goalWatchers.get(sessionId);
        if (!entry) return;
        if (entry.timer) clearTimeout(entry.timer);
        for (const watcher of entry.watchers.values()) {
            try { watcher.close(); } catch { /* ignore */ }
        }
        entry.watchers.clear();
        goalWatchers.delete(sessionId);
    };

    const scheduleGoalSync = (sessionId: string): void => {
        if (disposed) return;
        if (resolvingGateSessions.has(sessionId)) {
            deferredGoalSyncSessions.add(sessionId);
            return;
        }
        const entry = goalWatchers.get(sessionId);
        if (!entry) return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
            entry.timer = undefined;
            if (disposed) return;
            if (resolvingGateSessions.has(sessionId)) {
                deferredGoalSyncSessions.add(sessionId);
                return;
            }
            void serialize(async () => {
                if (disposed) return;
                if (resolvingGateSessions.has(sessionId)) {
                    deferredGoalSyncSessions.add(sessionId);
                    return;
                }
                const run = runs.get(sessionId);
                if (!run || !run.goal || isTerminalRunStatus(run.status)) {
                    clearGoalWatchers(sessionId);
                    return;
                }
                if (run.status === 'failed' && !run.nodes.some(n => Boolean(n.goalTaskId) && n.status === 'failed')) {
                    clearGoalWatchers(sessionId);
                    return;
                }
                try {
                    const changed = await syncGoalRunFromDisk(sessionId, run, now());
                    if (disposed) return;
                    if (changed) {
                        await persist();
                        await publishSafely(sessionId, run);
                    }
                } catch {
                    // Transient disk write or missing archive while user edits; next event or explicit sync recovers.
                }
            });
        }, 150);
        entry.timer.unref?.();
    };

    const armGoalWatchers = (sessionId: string, directories: string[]): void => {
        if (disposed) return;
        let entry = goalWatchers.get(sessionId);
        if (!entry) {
            entry = { watchers: new Map<string, FSWatcher>() };
            goalWatchers.set(sessionId, entry);
        }
        const desired = new Set(directories);
        for (const [dir, watcher] of entry.watchers) {
            if (!desired.has(dir)) {
                try { watcher.close(); } catch { /* ignore */ }
                entry.watchers.delete(dir);
            }
        }
        for (const dir of desired) {
            if (entry.watchers.has(dir)) continue;
            try {
                const watcher = watch(dir, { persistent: false }, () => {
                    scheduleGoalSync(sessionId);
                });
                watcher.on('error', () => {
                    try { watcher.close(); } catch { /* ignore */ }
                    if (entry!.watchers.get(dir) === watcher) entry!.watchers.delete(dir);
                });
                entry.watchers.set(dir, watcher);
            } catch {
                // Unwatchable directory (e.g. removed mid-sync); explicit sync still works.
            }
        }
    };

    const isGateApproved = (candidate: WorkflowNodeV1): boolean =>
        candidate.status === 'done' && candidate.gate?.resolution?.decision === 'approve';

    const planInsertedNode = (
        run: WorkflowRunV1,
        input: {
            requestedNodeId?: string;
            afterNodeId?: string;
            title: string;
            engine?: string;
            contextMode: 'hot-handoff' | 'isolated-blind';
            summary?: string;
            insertedBy: 'agent' | 'human-app';
            status: 'pending' | 'running';
            ts: number;
        },
    ): { error: string } | { insertIndex: number; node: WorkflowNodeV1 } => {
        if (run.nodes.length >= WORKFLOW_MAX_NODES) {
            return { error: `已达到单流程最大节点数上限（${WORKFLOW_MAX_NODES}），无法继续追加节点。` };
        }
        if (run.mode === 'goal') {
            const breakdownGate = run.nodes.find(n => n.id === GOAL_NODE_IDS.GATE_BREAKDOWN);
            if (breakdownGate && !isGateApproved(breakdownGate)) {
                return {
                    error: `Cannot insert extra steps in goal mode before breakdown gate (${breakdownGate.id}) is approved.`,
                };
            }
        }
        let insertIndex: number;
        if (input.afterNodeId) {
            const anchorIdx = run.nodes.findIndex(n => n.id === input.afterNodeId);
            if (anchorIdx < 0) {
                return { error: `Unknown afterNodeId: ${input.afterNodeId}` };
            }
            const anchorNode = run.nodes[anchorIdx];
            if (
                anchorNode.id === HANDOFF_NODE_IDS.GATE_FINAL
                || anchorNode.id === GOAL_NODE_IDS.GATE_FINAL
                || anchorNode.gate?.kind === 'final'
            ) {
                return { error: 'Cannot insert a step after the final confirmation gate.' };
            }
            insertIndex = anchorIdx + 1;
        } else {
            const finalGateIdx = run.nodes.findIndex(
                n => n.id === HANDOFF_NODE_IDS.GATE_FINAL || n.id === GOAL_NODE_IDS.GATE_FINAL || n.gate?.kind === 'final',
            );
            insertIndex = finalGateIdx >= 0 ? finalGateIdx : run.nodes.length;
        }

        const approvedLaterGate = run.nodes
            .slice(insertIndex)
            .find(item => item.contextMode === 'human-gate' && isGateApproved(item));
        if (approvedLaterGate) {
            return { error: `Cannot insert a step before already-approved human gate (${approvedLaterGate.id}).` };
        }

        const earlierUnapprovedGate = run.nodes
            .slice(0, insertIndex)
            .find(item => item.contextMode === 'human-gate' && !isGateApproved(item));
        if (earlierUnapprovedGate) {
            return {
                error: `Cannot insert a step before earlier human gate (${earlierUnapprovedGate.id}) is approved.`,
            };
        }

        const existingIds = new Set(run.nodes.map(n => n.id));
        let nodeId: string;
        if (input.requestedNodeId) {
            if (existingIds.has(input.requestedNodeId)) {
                return { error: `Workflow nodeId "${input.requestedNodeId}" already exists.` };
            }
            nodeId = input.requestedNodeId;
        } else {
            let seq = 1;
            while (existingIds.has(`extra_review_${seq}`)) {
                seq += 1;
            }
            nodeId = `extra_review_${seq}`;
        }

        const rawTitle = input.title.trim();
        const codeReviewIdx = run.nodes.findIndex(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW);
        const finalGateIdx = run.nodes.findIndex(
            n => n.id === HANDOFF_NODE_IDS.GATE_FINAL || n.id === GOAL_NODE_IDS.GATE_FINAL,
        );
        let displayTitle = rawTitle;
        if (
            codeReviewIdx >= 0
            && insertIndex > codeReviewIdx
            && (finalGateIdx < 0 || insertIndex <= finalGateIdx)
            && !/^\d+[a-z]?\./i.test(rawTitle)
        ) {
            const priorExtras = run.nodes
                .slice(codeReviewIdx + 1, finalGateIdx >= 0 ? finalGateIdx : run.nodes.length)
                .filter(n => n.contextMode !== 'human-gate').length;
            const suffix = priorExtras < 25 ? String.fromCharCode(98 + priorExtras) : `+${priorExtras + 1}`;
            displayTitle = `6${suffix}. ${rawTitle}`;
        }
        const safeTitle = truncateWorkflowText(displayTitle, WORKFLOW_NODE_TITLE_MAX_CHARS) ?? rawTitle.slice(0, WORKFLOW_NODE_TITLE_MAX_CHARS);

        const baseEngine = formatEngineDisplayLabel(input.engine);
        const rawEngineLabel = baseEngine
            ? (input.contextMode === 'isolated-blind' && !baseEngine.includes('只读')
                ? `${baseEngine.slice(0, 61).trimEnd()} 只读`
                : baseEngine)
            : undefined;
        const engineLabel = rawEngineLabel ? truncateWorkflowText(rawEngineLabel, 64) : undefined;
        const fallbackSummary = input.contextMode === 'isolated-blind'
            ? `等待 ${baseEngine ?? '新评审'} 以空白视角独立复核`
            : `等待 ${baseEngine ?? '搭档引擎'} 在同上下文接力复核`;

        const node: WorkflowNodeV1 = {
            id: nodeId,
            title: safeTitle,
            ...(engineLabel ? { engine: engineLabel } : {}),
            contextMode: input.contextMode,
            status: input.status,
            summary: truncateWorkflowText(input.summary || fallbackSummary, WORKFLOW_NODE_SUMMARY_MAX_CHARS),
            insertedAt: input.ts,
            insertedBy: input.insertedBy,
            ...(input.status === 'running' ? { startedAt: input.ts } : {}),
        };
        return { insertIndex, node };
    };

    const formatGoalTaskNodeMeta = (
        task: GoalWorkflowFeatureSnapshot['tasks'][number],
        stepNumber: number,
    ): { title: string; summary?: string } => {
        const idTag = /^GFT-[a-z0-9]{8}$/.test(task.taskId) ? ` [${task.taskId}]` : '';
        const title = truncateWorkflowText(`${stepNumber}. ${task.title}${idTag}`, WORKFLOW_NODE_TITLE_MAX_CHARS)!;
        const statusPrefix = task.status === 'review'
            ? '待验收 · '
            : task.status === 'blocked'
                ? '已阻塞 · '
                : '';
        const rolloverPrefix = task.rolloverCount > 0 ? `文件记忆 ${task.rolloverCount} 次沉淀 · ` : '';
        const fallbackSummary = task.status === 'done'
            ? '磁盘档案已标记完成'
            : task.status === 'running'
                ? '进行中（磁盘档案驱动）'
                : task.status === 'review'
                    ? '待核验交付物'
                    : task.status === 'blocked'
                        ? '任务在磁盘档案中标记为 blocked'
                        : '待推进（靠文件记忆轻装接续）';
        const summary = truncateWorkflowText(
            `${statusPrefix}${rolloverPrefix}${task.summary || fallbackSummary}`,
            WORKFLOW_NODE_SUMMARY_MAX_CHARS,
        );
        return { title, summary };
    };

    const applyGoalSnapshotToRun = (run: WorkflowRunV1, snapshot: GoalWorkflowFeatureSnapshot, ts: number): boolean => {
        if (!run.goal) return false;
        const beforeFingerprint = JSON.stringify({
            status: run.status,
            activeNodeId: run.activeNodeId,
            nodes: run.nodes,
            projectTitle: run.goal.projectTitle,
            featureTitle: run.goal.featureTitle,
            truncatedTaskCount: run.goal.truncatedTaskCount,
        });

        run.goal.projectTitle = snapshot.projectTitle;
        run.goal.featureTitle = snapshot.featureTitle;
        if (snapshot.tasks.length > WORKFLOW_GOAL_MAX_TASKS) {
            run.goal.truncatedTaskCount = snapshot.tasks.length - WORKFLOW_GOAL_MAX_TASKS;
        } else {
            delete run.goal.truncatedTaskCount;
        }

        const cappedTasks = snapshot.tasks.slice(0, WORKFLOW_GOAL_MAX_TASKS);
        const gateBreakdown = run.nodes.find(n => n.id === GOAL_NODE_IDS.GATE_BREAKDOWN);
        const beforeBreakdownApproved = Boolean(gateBreakdown && !isGateApproved(gateBreakdown));

        if (beforeBreakdownApproved) {
            // Breakdown is still being drafted/revised before approval: rebuild the GFT task slice cleanly from disk,
            // preserving existing task timestamps so unchanged syncs remain strictly idempotent.
            const prevByTaskId = new Map(
                run.nodes.filter(n => Boolean(n.goalTaskId)).map(n => [n.goalTaskId!, n]),
            );
            const breakdownNode = run.nodes.find(n => n.id === GOAL_NODE_IDS.BREAKDOWN);
            const finalGateNode = run.nodes.find(n => n.id === GOAL_NODE_IDS.GATE_FINAL);
            const freshNodes = buildGoalWorkflowNodes({
                primaryAgent: run.primaryAgent,
                tasks: cappedTasks,
                totalTaskCount: snapshot.tasks.length,
                now: ts,
            });
            const freshTasks = freshNodes.filter(n => Boolean(n.goalTaskId)).map(node => {
                const prev = node.goalTaskId ? prevByTaskId.get(node.goalTaskId) : undefined;
                if (!prev) return node;
                return {
                    ...node,
                    ...(node.startedAt !== undefined ? { startedAt: prev.startedAt ?? node.startedAt } : {}),
                    ...(node.finishedAt !== undefined ? { finishedAt: prev.finishedAt ?? node.finishedAt } : {}),
                };
            });
            const nextNodes: WorkflowNodeV1[] = [];
            if (breakdownNode) {
                breakdownNode.summary = truncateWorkflowText(
                    `已落盘 ${snapshot.tasks.length} 项 GFT 任务（problem.md + PROMPT.md）${snapshot.tasks.length > cappedTasks.length ? `（仅展示前 ${cappedTasks.length}/${snapshot.tasks.length} 项）` : ''}`,
                    WORKFLOW_NODE_SUMMARY_MAX_CHARS,
                );
                nextNodes.push(breakdownNode);
            } else {
                nextNodes.push(freshNodes[0]);
            }
            if (gateBreakdown) {
                if (gateBreakdown.status === 'pending') {
                    gateBreakdown.summary = `确认这 ${snapshot.tasks.length} 项任务拆解无偏后，再逐项推进`;
                }
                nextNodes.push(gateBreakdown);
            }
            for (const taskNode of freshTasks) nextNodes.push(taskNode);
            if (finalGateNode) {
                finalGateNode.title = `${nextNodes.length + 1}. 最终验收确认`;
                nextNodes.push(finalGateNode);
            } else {
                nextNodes.push(freshNodes[freshNodes.length - 1]);
            }
            run.nodes = nextNodes;
        } else {
            // Breakdown already approved (or resumed run): merge disk state into existing nodes in place
            // without losing delegatedTaskId / delegationBatchId / council / active step status.
            const byTaskId = new Map(cappedTasks.map(task => [task.taskId, task]));
            const seenTaskIds = new Set<string>();
            const finalGateIdx = run.nodes.findIndex(n => n.id === GOAL_NODE_IDS.GATE_FINAL);
            let stepIdx = 0;

            for (const node of run.nodes) {
                stepIdx++;
                if (!node.goalTaskId) continue;
                const diskTask = byTaskId.get(node.goalTaskId);
                if (!diskTask) {
                    // Archived or removed from active tasks/ on disk. Clear goalTaskStatus so restoration recovers cleanly.
                    if (node.status !== 'done' && node.status !== 'skipped') {
                        node.status = 'skipped';
                        delete node.goalTaskStatus;
                        node.finishedAt = node.finishedAt ?? ts;
                        node.summary = '该任务已从磁盘活动列表归档或移除';
                    }
                    continue;
                }
                seenTaskIds.add(diskTask.taskId);
                const meta = formatGoalTaskNodeMeta(diskTask, stepIdx);
                node.title = meta.title;
                const statusChangedOnDisk = node.goalTaskStatus !== diskTask.status || node.status === 'skipped';
                const rolloverChanged = (node.goalRolloverCount ?? 0) !== diskTask.rolloverCount;

                node.goalTaskStatus = diskTask.status;
                if (diskTask.rolloverCount > 0) {
                    node.goalRolloverCount = diskTask.rolloverCount;
                } else {
                    delete node.goalRolloverCount;
                }
                if (diskTask.output) {
                    node.output = diskTask.output;
                }

                const councilInFlight = Boolean(node.delegationBatchId && node.council && isCouncilBatchInFlight(node.council.batchStatus));
                const dispatchInFlight = Boolean(node.delegatedTaskId && node.dispatch && isDispatchInFlight(node.dispatch.status));
                const dispatchBlocked = Boolean(
                    node.delegatedTaskId
                    && node.dispatch
                    && (node.dispatch.awaitingDecision || node.dispatch.verdict?.passed === false),
                );
                if (!councilInFlight && !dispatchInFlight && statusChangedOnDisk) {
                    const mappedStatus = mapGoalTaskStatusToWorkflowNodeStatus(diskTask.status);
                    if (dispatchBlocked && mappedStatus !== 'done') {
                        node.status = 'failed';
                    } else {
                        node.status = mappedStatus;
                        if (mappedStatus === 'running') {
                            node.startedAt = node.startedAt ?? ts;
                            delete node.finishedAt;
                        } else if (mappedStatus === 'pending') {
                            delete node.finishedAt;
                        } else if (mappedStatus === 'done' || mappedStatus === 'failed') {
                            node.startedAt = node.startedAt ?? ts;
                            node.finishedAt = node.finishedAt ?? ts;
                        }
                    }
                }
                if (statusChangedOnDisk || rolloverChanged || !node.summary) {
                    node.summary = meta.summary;
                }
                if (diskTask.error) {
                    node.error = truncateWorkflowText(diskTask.error, 500);
                } else if (node.status !== 'failed') {
                    delete node.error;
                }
            }

            // Append newly added active tasks on disk before gate_final (respecting both WORKFLOW_GOAL_MAX_TASKS and WORKFLOW_MAX_NODES).
            const currentGoalNodes = run.nodes.filter(n => Boolean(n.goalTaskId)).length;
            let remainingBudget = Math.max(
                0,
                Math.min(WORKFLOW_GOAL_MAX_TASKS - currentGoalNodes, WORKFLOW_MAX_NODES - run.nodes.length),
            );
            const insertAt = finalGateIdx >= 0 ? finalGateIdx : run.nodes.length;
            const appended: WorkflowNodeV1[] = [];
            for (const diskTask of cappedTasks) {
                if (seenTaskIds.has(diskTask.taskId) || remainingBudget <= 0) continue;
                const nodeId = goalTaskNodeId(diskTask.taskId);
                if (run.nodes.some(n => n.id === nodeId)) continue;
                const mappedStatus = mapGoalTaskStatusToWorkflowNodeStatus(diskTask.status);
                const meta = formatGoalTaskNodeMeta(diskTask, insertAt + appended.length + 1);
                appended.push({
                    id: nodeId,
                    title: meta.title,
                    engine: '文件记忆',
                    contextMode: 'isolated-blind',
                    status: mappedStatus,
                    summary: meta.summary,
                    ...(diskTask.output ? { output: diskTask.output } : {}),
                    goalTaskId: diskTask.taskId,
                    goalTaskStatus: diskTask.status,
                    ...(diskTask.rolloverCount > 0 ? { goalRolloverCount: diskTask.rolloverCount } : {}),
                    ...(diskTask.error ? { error: truncateWorkflowText(diskTask.error, 500) } : {}),
                    ...(mappedStatus === 'running' ? { startedAt: ts } : mappedStatus === 'done' ? { startedAt: ts, finishedAt: ts } : {}),
                });
                remainingBudget--;
            }
            if (appended.length > 0) {
                run.nodes.splice(insertAt, 0, ...appended);
                const finalGate = run.nodes.find(n => n.id === GOAL_NODE_IDS.GATE_FINAL);
                if (finalGate) {
                    finalGate.title = `${run.nodes.length}. 最终验收确认`;
                }
            }
            const renderedGoalCount = run.nodes.filter(n => Boolean(n.goalTaskId) && byTaskId.has(n.goalTaskId!)).length;
            if (snapshot.tasks.length > renderedGoalCount) {
                run.goal.truncatedTaskCount = snapshot.tasks.length - renderedGoalCount;
            } else {
                delete run.goal.truncatedTaskCount;
            }
        }

        updateRunStatusFromNodes(run);

        const afterFingerprint = JSON.stringify({
            status: run.status,
            activeNodeId: run.activeNodeId,
            nodes: run.nodes,
            projectTitle: run.goal.projectTitle,
            featureTitle: run.goal.featureTitle,
            truncatedTaskCount: run.goal.truncatedTaskCount,
        });
        run.goal.lastSyncedAt = ts;
        if (beforeFingerprint === afterFingerprint) return false;
        run.updatedAt = ts;
        return true;
    };

    const isTerminalRunStatus = (status: WorkflowRunV1['status']): boolean =>
        status === 'stopped' || status === 'completed';

    const shouldSyncGoalRun = (run: WorkflowRunV1): boolean =>
        Boolean(run.goal) && (
            run.status === 'running'
            || run.status === 'awaiting-human'
            || (run.status === 'failed' && run.nodes.some(n => Boolean(n.goalTaskId) && n.status === 'failed'))
        );

    const syncGoalRunFromDisk = async (sessionId: string, run: WorkflowRunV1, ts: number): Promise<boolean> => {
        if (!run.goal?.featurePath) return false;
        if (isTerminalRunStatus(run.status)) {
            clearGoalWatchers(sessionId);
            return false;
        }
        const snapshot = await goalBridge.readFeature({
            featurePath: run.goal.featurePath,
            workingDirectory: deps.resolveSessionDirectory?.(sessionId),
        });
        if (disposed) return false;
        const changed = applyGoalSnapshotToRun(run, snapshot, ts);
        if (isTerminalRunStatus(run.status)) {
            clearGoalWatchers(sessionId);
        } else {
            armGoalWatchers(sessionId, snapshot.watchDirectories);
        }
        return changed;
    };

    const resolveGoalTaskTarget = (
        run: WorkflowRunV1,
        input: { nodeId?: string; goalTaskId?: string },
    ): { taskId: string; node?: WorkflowNodeV1 } | { error: string } => {
        if (input.nodeId) {
            const node = run.nodes.find(n => n.id === input.nodeId);
            if (!node) return { error: `Unknown workflow nodeId: ${input.nodeId}` };
            if (!node.goalTaskId) return { error: `Workflow node ${input.nodeId} is not bound to a GFT task.` };
            if (input.goalTaskId && input.goalTaskId !== node.goalTaskId) {
                return { error: `nodeId ${input.nodeId} is bound to ${node.goalTaskId}, which does not match goalTaskId ${input.goalTaskId}.` };
            }
            return { taskId: node.goalTaskId, node };
        }
        if (input.goalTaskId) {
            const node = run.nodes.find(n => n.goalTaskId === input.goalTaskId);
            return { taskId: input.goalTaskId, node };
        }
        const activeNode = run.nodes.find(n => n.id === run.activeNodeId && Boolean(n.goalTaskId))
            ?? run.nodes.find(n => n.status === 'running' && Boolean(n.goalTaskId));
        if (activeNode?.goalTaskId) {
            return { taskId: activeNode.goalTaskId, node: activeNode };
        }
        return { error: 'Specify nodeId or goalTaskId to target a GFT task for file-memory checkpoint/brief.' };
    };

    return {
        async load(): Promise<void> {
            try {
                const raw = await readFile(deps.stateFilePath, 'utf8');
                const parsed = PersistedWorkflowStoreSchema.safeParse(JSON.parse(raw));
                if (!parsed.success) return;
                runs.clear();
                for (const [sessionId, run] of Object.entries(parsed.data.runs)) {
                    if (run.sessionId === sessionId) {
                        runs.set(sessionId, run);
                    }
                }
                for (const [sessionId, run] of runs.entries()) {
                    if (shouldSyncGoalRun(run)) {
                        try {
                            const changed = await syncGoalRunFromDisk(sessionId, run, now());
                            if (changed) await persist();
                        } catch {
                            // Keep persisted run; next sync/republish can recover.
                        }
                    }
                }
            } catch (error) {
                if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                    // Corrupt store does not crash daemon startup.
                }
            }
        },

        dispose(): void {
            disposed = true;
            for (const sessionId of [...goalWatchers.keys()]) {
                clearGoalWatchers(sessionId);
            }
        },

        getRun(sessionId: string): WorkflowRunV1 | undefined {
            const existing = runs.get(sessionId);
            return existing ? cloneRun(existing) : undefined;
        },

        getBoundBatchIds(sessionId: string): string[] {
            const existing = runs.get(sessionId);
            if (!existing || existing.status === 'stopped' || existing.status === 'completed') return [];
            const ids: string[] = [];
            for (let idx = 0; idx < existing.nodes.length; idx++) {
                const n = existing.nodes[idx];
                if (!n.delegationBatchId || n.status === 'done' || n.status === 'skipped') continue;
                if (n.council && !isCouncilBatchInFlight(n.council.batchStatus)) continue;
                if (hasResolvedLaterGate(existing, idx)) continue;
                ids.push(n.delegationBatchId);
            }
            return ids;
        },

        async republishSession(sessionId: string): Promise<void> {
            await serialize(async () => {
                const latest = runs.get(sessionId);
                if (!latest) return;
                let changed = syncRunBoundCouncilNodes(sessionId, latest, now());
                if (shouldSyncGoalRun(latest)) {
                    try {
                        if (await syncGoalRunFromDisk(sessionId, latest, now())) changed = true;
                    } catch { /* ignore transient read error */ }
                }
                if (changed) {
                    await persist();
                }
                if (deps.isWorkerAlive && !deps.isWorkerAlive(sessionId)) return;
                await publishSafely(sessionId, latest);
            });
        },

        async republishAll(): Promise<void> {
            const sessionIds = [...runs.keys()];
            for (const sessionId of sessionIds) {
                await serialize(async () => {
                    const latest = runs.get(sessionId);
                    if (!latest) return;
                    let changed = syncRunBoundCouncilNodes(sessionId, latest, now());
                    if (shouldSyncGoalRun(latest)) {
                        try {
                            if (await syncGoalRunFromDisk(sessionId, latest, now())) changed = true;
                        } catch { /* ignore transient read error */ }
                    }
                    if (changed) {
                        await persist();
                    }
                    if (deps.isWorkerAlive && !deps.isWorkerAlive(sessionId)) return;
                    await publishSafely(sessionId, latest);
                });
            }
        },

        async handleMcp(raw: unknown): Promise<WorkflowMcpResponse> {
            const parsed = WorkflowMcpRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, error: `Invalid workflow_run arguments: ${parsed.error.issues.map(i => i.message).join('; ')}` };
            }
            const req = parsed.data;

            if (req.action === 'status') {
                const existing = runs.get(req.sessionId);
                return { success: true, run: existing ? cloneRun(existing) : null };
            }

            return serialize(async (): Promise<WorkflowMcpResponse> => {
                const ts = now();

                if (req.action === 'start') {
                    const currentRun = runs.get(req.sessionId);
                    if (currentRun && (currentRun.status === 'running' || currentRun.status === 'awaiting-human')) {
                        return {
                            success: false,
                            error: `Cannot start a new workflow while run ${currentRun.runId} is still ${currentRun.status}.`,
                        };
                    }

                    const detectedPrimary = req.primaryAgent ?? deps.resolveSessionFlavor?.(req.sessionId) ?? 'antigravity';
                    const labels = resolveHandoffEngineLabels(detectedPrimary, req.peerAgent);
                    const maxRounds = Math.min(WORKFLOW_MAX_ROUNDS_HARD_CAP, req.maxRounds ?? WORKFLOW_DEFAULT_MAX_ROUNDS);

                    if (req.nodes) {
                        if (new Set(req.nodes.map(n => n.id)).size !== req.nodes.length) {
                            return { success: false, error: 'Workflow custom node ids must be unique.' };
                        }
                        if (req.nodes[0]?.contextMode === 'human-gate') {
                            return { success: false, error: 'The first workflow node cannot be a human-gate.' };
                        }
                    }

                    if (req.peerTaskId && req.batchId) {
                        return {
                            success: false,
                            error: 'Cannot pass both peerTaskId and batchId in workflow_run start.',
                        };
                    }

                    if (req.mode === 'goal') {
                        if (!req.featurePath) {
                            return {
                                success: false,
                                error: 'featurePath is required when starting a goal-first-ops workflow (mode="goal").',
                            };
                        }
                        if (req.nodes) {
                            return {
                                success: false,
                                error: 'Custom nodes cannot be passed with mode="goal"; tasks are projected directly from the goal-first-ops feature on disk.',
                            };
                        }
                        if (req.peerTaskId || req.batchId) {
                            return {
                                success: false,
                                error: 'Cannot pass peerTaskId or batchId on mode="goal" start; bind tasks or council batches to individual GFT nodes via action="step".',
                            };
                        }

                        let snapshot: GoalWorkflowFeatureSnapshot;
                        try {
                            snapshot = await goalBridge.readFeature({
                                featurePath: req.featurePath,
                                workingDirectory: deps.resolveSessionDirectory?.(req.sessionId),
                            });
                        } catch (error) {
                            return {
                                success: false,
                                error: error instanceof Error ? error.message : String(error),
                            };
                        }

                        if (snapshot.tasks.length === 0) {
                            return {
                                success: false,
                                error: 'No active GFT tasks found in this featurePath. Create tasks via goal-first-ops first before starting mode="goal".',
                            };
                        }

                        let resumedBrief: {
                            brief: string | null;
                            checkpointPath: string | null;
                            readyForContinuation: boolean;
                            missingRequirements: string[];
                        } | undefined;
                        if (req.resumeTaskId) {
                            const target = snapshot.tasks.find(t => t.taskId === req.resumeTaskId);
                            if (!target) {
                                return {
                                    success: false,
                                    error: `resumeTaskId ${req.resumeTaskId} was not found among active tasks in ${snapshot.featurePath}.`,
                                };
                            }
                            // Security invariant: require positive disk progress or a verified rollover checkpoint;
                            // never treat 'unknown' (missing/malformed status) as prior progress.
                            const hasPriorEvidence = snapshot.tasks.some(t =>
                                t.status === 'done' || t.status === 'running' || t.status === 'review' || t.hasSubstantiveRollover);
                            if (!hasPriorEvidence) {
                                return {
                                    success: false,
                                    error: 'Cannot resume an unstarted goal feature without prior task progress or a verified rollover checkpoint; start without resumeTaskId and confirm at gate_breakdown first.',
                                };
                            }
                            try {
                                const briefRes = await goalBridge.readBrief({
                                    featurePath: snapshot.featurePath,
                                    taskId: req.resumeTaskId,
                                    workingDirectory: deps.resolveSessionDirectory?.(req.sessionId),
                                });
                                resumedBrief = {
                                    brief: briefRes.brief,
                                    checkpointPath: briefRes.checkpointPath,
                                    readyForContinuation: briefRes.readyForContinuation,
                                    missingRequirements: briefRes.missingRequirements,
                                };
                            } catch {
                                // Rollover brief is optional on resume (e.g. resuming a running task before its first checkpoint).
                            }
                        }

                        const nodes = buildGoalWorkflowNodes({
                            primaryAgent: labels.primaryKey,
                            tasks: snapshot.tasks,
                            initialSummary: req.initialSummary,
                            initialOutput: req.initialOutput,
                            resumedFromTaskId: req.resumeTaskId,
                            totalTaskCount: snapshot.tasks.length,
                            now: ts,
                        });
                        const run: WorkflowRunV1 = {
                            version: WORKFLOW_RUN_VERSION,
                            runId: randomUUID(),
                            sessionId: req.sessionId,
                            mode: 'goal',
                            title: req.title,
                            status: 'running',
                            round: 1,
                            maxRounds,
                            planRound: 1,
                            deliveryRound: 1,
                            primaryAgent: labels.primaryLabel,
                            peerAgent: labels.peerLabel,
                            goal: {
                                featurePath: snapshot.featurePath,
                                ...(snapshot.projectTitle ? { projectTitle: snapshot.projectTitle } : {}),
                                ...(snapshot.featureTitle ? { featureTitle: snapshot.featureTitle } : {}),
                                ...(req.resumeTaskId ? { resumedFromTaskId: req.resumeTaskId } : {}),
                                ...(snapshot.tasks.length > WORKFLOW_GOAL_MAX_TASKS
                                    ? { truncatedTaskCount: snapshot.tasks.length - WORKFLOW_GOAL_MAX_TASKS }
                                    : {}),
                                lastSyncedAt: ts,
                            },
                            activeNodeId: req.resumeTaskId
                                ? goalTaskNodeId(req.resumeTaskId)
                                : GOAL_NODE_IDS.GATE_BREAKDOWN,
                            nodes,
                            createdAt: ts,
                            updatedAt: ts,
                        };
                        updateRunStatusFromNodes(run);
                        if (req.resumeTaskId) {
                            const resumedNode = run.nodes.find(n => n.id === goalTaskNodeId(req.resumeTaskId!));
                            if (resumedNode && resumedNode.status !== 'done' && resumedNode.status !== 'skipped') {
                                run.activeNodeId = resumedNode.id;
                            }
                        }

                        clearGoalWatchers(req.sessionId);
                        runs.set(req.sessionId, run);
                        armGoalWatchers(req.sessionId, snapshot.watchDirectories);
                        await persist();
                        await publishSafely(req.sessionId, run);
                        const boundedResumedBrief = boundWorkflowBrief(resumedBrief?.brief, resumedBrief?.checkpointPath);
                        return {
                            success: true,
                            run: cloneRun(run),
                            ...(boundedResumedBrief ? { brief: boundedResumedBrief } : {}),
                            ...(resumedBrief ? {
                                checkpointPath: resumedBrief.checkpointPath,
                                readyForContinuation: resumedBrief.readyForContinuation,
                                missingRequirements: resumedBrief.missingRequirements,
                            } : {}),
                            message: req.resumeTaskId
                                ? `Resumed goal-first-ops workflow from ${req.resumeTaskId} (${snapshot.tasks.length} GFT tasks synced from disk).`
                                : `Goal workflow started (${snapshot.tasks.length} GFT tasks projected from disk). Call workflow_run(action="gate", nodeId="${GOAL_NODE_IDS.GATE_BREAKDOWN}", kind="plan", prompt=...) and yield for human breakdown confirmation before running tasks.`,
                        };
                    }

                    if (req.resumeTaskId || req.featurePath) {
                        return {
                            success: false,
                            error: 'featurePath and resumeTaskId are only supported when mode="goal".',
                        };
                    }

                    let initialTaskView: { task: DelegatedTask; attachParentHistory?: boolean } | undefined;
                    if (req.peerTaskId && deps.readTaskView) {
                        initialTaskView = deps.readTaskView(req.sessionId, req.peerTaskId);
                        if (!initialTaskView) {
                            return {
                                success: false,
                                error: `Delegated task ${req.peerTaskId} was not found for this session.`,
                            };
                        }
                    }

                    let initialBatchView: DelegationBatch | undefined;
                    if (req.batchId && deps.readBatchView) {
                        initialBatchView = deps.readBatchView(req.sessionId, req.batchId);
                        if (!initialBatchView) {
                            return {
                                success: false,
                                error: `Delegation batch ${req.batchId} was not found for this session.`,
                            };
                        }
                    }

                    const nodes: WorkflowNodeV1[] = req.nodes
                        ? req.nodes.map((node, index) => {
                            const status = index === 0
                                ? 'done'
                                : index === 1 && node.contextMode !== 'human-gate'
                                    ? 'running'
                                    : 'pending';
                            return {
                                id: node.id,
                                title: node.title,
                                ...(node.engine ? { engine: node.engine } : {}),
                                contextMode: node.contextMode,
                                status,
                                ...(node.summary ? { summary: node.summary } : {}),
                                ...(status === 'done' ? { startedAt: ts, finishedAt: ts } : status === 'running' ? { startedAt: ts } : {}),
                            };
                        })
                        : req.mode === 'council'
                            ? buildDefaultCouncilNodes({
                                primaryAgent: labels.primaryKey,
                                peerAgent: labels.peerKey,
                                initialSummary: req.initialSummary,
                                initialOutput: req.initialOutput,
                                now: ts,
                            })
                            : buildDefaultHandoffNodes({
                                primaryAgent: labels.primaryKey,
                                peerAgent: labels.peerKey,
                                initialSummary: req.initialSummary,
                                initialOutput: req.initialOutput,
                                now: ts,
                            });

                    if (req.peerTaskId) {
                        const target = nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW && n.contextMode !== 'human-gate')
                            ?? nodes.find((n, idx) => idx > 0 && n.contextMode !== 'human-gate');
                        if (target) {
                            target.delegatedTaskId = req.peerTaskId;
                            if (initialTaskView) {
                                applyDelegatedTaskToNode(
                                    target,
                                    {
                                        task: initialTaskView.task,
                                        version: initialTaskView.task.version,
                                        status: initialTaskView.task.status,
                                        attachParentHistory: initialTaskView.attachParentHistory,
                                        resultText: initialTaskView.task.result?.text,
                                        error: initialTaskView.task.error,
                                    },
                                    ts,
                                    { skipArchive: true },
                                );
                            } else {
                                target.status = 'running';
                                target.startedAt = ts;
                            }
                        }
                    }

                    if (req.batchId) {
                        const target = nodes.find(n => n.id === COUNCIL_NODE_IDS.COUNCIL_PARALLEL && n.contextMode !== 'human-gate')
                            ?? nodes.find((n, idx) => idx > 0 && n.contextMode !== 'human-gate');
                        if (target) {
                            target.delegationBatchId = req.batchId;
                            if (initialBatchView) {
                                applyCouncilBatchToNode(target, initialBatchView, ts);
                            } else {
                                target.status = 'running';
                                target.startedAt = ts;
                            }
                        }
                    }

                    const run: WorkflowRunV1 = {
                        version: WORKFLOW_RUN_VERSION,
                        runId: randomUUID(),
                        sessionId: req.sessionId,
                        mode: req.mode,
                        title: req.title,
                        status: 'running',
                        round: 1,
                        maxRounds,
                        planRound: 1,
                        deliveryRound: 1,
                        primaryAgent: labels.primaryLabel,
                        peerAgent: labels.peerLabel,
                        activeNodeId: nodes.find(n => n.status === 'running')?.id ?? nodes[0]?.id,
                        nodes,
                        createdAt: ts,
                        updatedAt: ts,
                    };
                    updateRunStatusFromNodes(run);

                    clearGoalWatchers(req.sessionId);
                    runs.set(req.sessionId, run);
                    await persist();
                    await publishSafely(req.sessionId, run);
                    return {
                        success: true,
                        run: cloneRun(run),
                        message: `Workflow started (${run.nodes.length} steps, max ${run.maxRounds} review rounds). Right-panel Flow tab is now live.`,
                    };
                }

                const existing = runs.get(req.sessionId);
                if (!existing) {
                    return { success: false, error: 'No active workflow run in this session. Call workflow_run(action="start", ...) first.' };
                }

                // Read-only continuation brief is allowed in any run state (including awaiting-human or terminal).
                if (req.action === 'brief') {
                    if (!existing.goal?.featurePath) {
                        return {
                            success: false,
                            error: 'No goal-first-ops feature is bound to this workflow run.',
                        };
                    }
                    const target = resolveGoalTaskTarget(existing, { nodeId: req.nodeId, goalTaskId: req.goalTaskId });
                    if ('error' in target) {
                        return { success: false, error: target.error };
                    }
                    try {
                        const result = await goalBridge.readBrief({
                            featurePath: existing.goal.featurePath,
                            taskId: target.taskId,
                            workingDirectory: deps.resolveSessionDirectory?.(req.sessionId),
                        });
                        const boundedBrief = boundWorkflowBrief(result.brief, result.checkpointPath);
                        return {
                            success: true,
                            run: cloneRun(existing),
                            checkpointPath: result.checkpointPath,
                            readyForContinuation: result.readyForContinuation,
                            missingRequirements: result.missingRequirements,
                            ...(boundedBrief ? { brief: boundedBrief } : {}),
                        };
                    } catch (error) {
                        return {
                            success: false,
                            error: error instanceof Error ? error.message : String(error),
                        };
                    }
                }

                if (existing.status === 'stopped' || existing.status === 'completed') {
                    return {
                        success: false,
                        error: `Workflow run ${existing.runId} is already terminal (${existing.status}) and cannot be modified.`,
                    };
                }

                if (req.action === 'sync') {
                    if (!existing.goal?.featurePath) {
                        return {
                            success: false,
                            error: 'No goal-first-ops feature is bound to this workflow run.',
                        };
                    }
                    try {
                        const changed = await syncGoalRunFromDisk(req.sessionId, existing, ts);
                        if (changed) {
                            await persist();
                            await publishSafely(req.sessionId, existing);
                        }
                        return {
                            success: true,
                            run: cloneRun(existing),
                            message: changed
                                ? 'Synced goal-first-ops tasks and file-memory rollovers from disk.'
                                : 'Goal workflow is already up to date with disk.',
                        };
                    } catch (error) {
                        return {
                            success: false,
                            error: error instanceof Error ? error.message : String(error),
                        };
                    }
                }

                if (req.action === 'checkpoint') {
                    if (!existing.goal?.featurePath) {
                        return {
                            success: false,
                            error: 'No goal-first-ops feature is bound to this workflow run.',
                        };
                    }
                    const activeGate = findActiveWorkflowGateNode(existing);
                    if (activeGate) {
                        return {
                            success: false,
                            error: `Human gate (${activeGate.id}) is awaiting confirmation; yield and wait for the human decision before writing rollover checkpoints.`,
                        };
                    }
                    const target = resolveGoalTaskTarget(existing, { nodeId: req.nodeId, goalTaskId: req.goalTaskId });
                    if ('error' in target) {
                        return { success: false, error: target.error };
                    }
                    if (target.node) {
                        const nodeIdx = existing.nodes.findIndex(n => n.id === target.node!.id);
                        const blockingGate = nodeIdx >= 0
                            ? existing.nodes.slice(0, nodeIdx).find(item => item.contextMode === 'human-gate' && !isGateApproved(item))
                            : undefined;
                        if (blockingGate) {
                            return {
                                success: false,
                                error: `Cannot write rollover checkpoint for ${target.taskId} before earlier human gate (${blockingGate.id}) is approved.`,
                            };
                        }
                    } else {
                        // Even when goalTaskId is not projected into run.nodes (e.g. >20th task or unsynced disk task),
                        // NEVER allow writing a rollover checkpoint before any non-final human gate (such as gate_breakdown) is approved.
                        const unapprovedPlanGate = existing.nodes.find(
                            item => item.contextMode === 'human-gate' && item.id !== GOAL_NODE_IDS.GATE_FINAL && !isGateApproved(item),
                        );
                        if (unapprovedPlanGate) {
                            return {
                                success: false,
                                error: `Cannot write rollover checkpoint for ${target.taskId} before human gate (${unapprovedPlanGate.id}) is approved.`,
                            };
                        }
                    }
                    try {
                        const result = await goalBridge.writeCheckpoint({
                            featurePath: existing.goal.featurePath,
                            taskId: target.taskId,
                            checkpoint: req.checkpoint,
                            workingDirectory: deps.resolveSessionDirectory?.(req.sessionId),
                            nowIso: new Date(ts).toISOString(),
                        });
                        if (target.node) {
                            target.node.goalRolloverCount = result.rolloverCount;
                            if (result.nodeOutput) target.node.output = result.nodeOutput;
                            target.node.summary = truncateWorkflowText(
                                `文件记忆 ${result.rolloverCount} 次沉淀 · ${req.checkpoint.reason}`,
                                WORKFLOW_NODE_SUMMARY_MAX_CHARS,
                            );
                        }
                        existing.goal.lastSyncedAt = ts;
                        existing.updatedAt = ts;
                        await persist();
                        await publishSafely(req.sessionId, existing);
                        const boundedBrief = boundWorkflowBrief(result.brief, result.checkpointPath);
                        return {
                            success: true,
                            run: cloneRun(existing),
                            checkpointPath: result.checkpointPath,
                            rolloverKey: result.rolloverKey,
                            replayed: result.replayed,
                            readyForContinuation: result.readyForContinuation,
                            missingRequirements: result.missingRequirements,
                            ...(boundedBrief ? { brief: boundedBrief } : {}),
                            message: result.replayed
                                ? `Replayed existing immutable rollover checkpoint ${result.rolloverKey}.md (index.md untouched).`
                                : `Saved immutable rollover checkpoint ${result.rolloverKey}.md (index.md untouched).`,
                        };
                    } catch (error) {
                        return {
                            success: false,
                            error: error instanceof Error ? error.message : String(error),
                        };
                    }
                }

                if (req.action === 'step') {
                    const activeGate = findActiveWorkflowGateNode(existing);
                    if (activeGate) {
                        return {
                            success: false,
                            error: `Human gate (${activeGate.id}) is awaiting confirmation; yield and wait for the human decision before updating steps.`,
                        };
                    }
                    const nodeIdx = existing.nodes.findIndex(item => item.id === req.nodeId);
                    const node = nodeIdx >= 0 ? existing.nodes[nodeIdx] : undefined;
                    if (!node) {
                        return { success: false, error: `Unknown workflow nodeId: ${req.nodeId}` };
                    }
                    // Security invariant: agents can never mutate, skip, or approve human-gate nodes via step.
                    if (node.contextMode === 'human-gate' || node.status === 'awaiting-human') {
                        return {
                            success: false,
                            error: 'Human gate nodes require human confirmation in the Paws UI; agents cannot mutate, skip, or bypass them.',
                        };
                    }
                    const blockingGate = existing.nodes
                        .slice(0, nodeIdx)
                        .find(item => item.contextMode === 'human-gate' && !isGateApproved(item));
                    if (blockingGate) {
                        return {
                            success: false,
                            error: `Cannot update step ${node.id} before earlier human gate (${blockingGate.id}) is approved.`,
                        };
                    }

                    if (req.delegatedTaskId !== undefined && req.delegationBatchId !== undefined) {
                        return {
                            success: false,
                            error: 'Cannot bind both delegatedTaskId and delegationBatchId to the same workflow node.',
                        };
                    }

                    // Security invariant: cannot manually finish, skip, or overwrite/replace a blind-council step
                    // while its bound batch is still in progress or has no sealed proposals.
                    if (node.delegationBatchId) {
                        syncBoundCouncilNode(req.sessionId, node, ts);
                        const councilInFlight = !node.council || isCouncilBatchInFlight(node.council.batchStatus);
                        const hasSealedProposals = Boolean(node.council?.sealed && node.council.lanes.some(l => l.includedInSeal));
                        const replacingWithTask = req.delegatedTaskId !== undefined;
                        const replacingWithOtherBatch = req.delegationBatchId !== undefined && req.delegationBatchId !== node.delegationBatchId;
                        if (councilInFlight && (req.status === 'done' || req.status === 'skipped' || replacingWithTask || replacingWithOtherBatch)) {
                            return {
                                success: false,
                                error: `Cannot mutate or replace blind-council step ${node.id} while delegation batch (${node.delegationBatchId}) is still running, judging, or unsealed.`,
                            };
                        }
                        if (req.delegationBatchId === undefined && !replacingWithTask && req.status === 'done' && !hasSealedProposals) {
                            return {
                                success: false,
                                error: `Cannot mark blind-council step ${node.id} done because delegation batch (${node.delegationBatchId}) has no sealed proposals.`,
                            };
                        }
                    }

                    let boundTaskView: { task: DelegatedTask; attachParentHistory?: boolean } | undefined;
                    if (req.delegatedTaskId !== undefined && deps.readTaskView) {
                        boundTaskView = deps.readTaskView(req.sessionId, req.delegatedTaskId);
                        if (!boundTaskView) {
                            return {
                                success: false,
                                error: `Delegated task ${req.delegatedTaskId} was not found for this session.`,
                            };
                        }
                    }

                    let boundBatchView: DelegationBatch | undefined;
                    if (req.delegationBatchId !== undefined && deps.readBatchView) {
                        boundBatchView = deps.readBatchView(req.sessionId, req.delegationBatchId);
                        if (!boundBatchView) {
                            return {
                                success: false,
                                error: `Delegation batch ${req.delegationBatchId} was not found for this session.`,
                            };
                        }
                    }

                    const prevDelegatedTaskId = node.delegatedTaskId;
                    const prevDispatchRound = node.dispatch?.round ?? 0;
                    const prevDispatchStatus = node.dispatch?.status;
                    const isStaleSameTaskRebind = Boolean(
                        req.delegatedTaskId !== undefined
                        && req.delegatedTaskId === prevDelegatedTaskId
                        && boundTaskView
                        && boundTaskView.task.version <= prevDispatchRound
                        && boundTaskView.task.status === prevDispatchStatus,
                    );
                    const isNewerTaskVersion = Boolean(
                        req.delegatedTaskId !== undefined
                        && req.delegatedTaskId === prevDelegatedTaskId
                        && boundTaskView
                        && boundTaskView.task.version > prevDispatchRound,
                    );
                    const isSwitchingTask = req.delegatedTaskId !== undefined && req.delegatedTaskId !== prevDelegatedTaskId;
                    const isSwitchingBatch = req.delegationBatchId !== undefined && req.delegationBatchId !== node.delegationBatchId;
                    const isReopeningRound = (node.status === 'done' || node.status === 'failed')
                        && !isStaleSameTaskRebind
                        && (req.status === 'running' || isSwitchingTask || isNewerTaskVersion || isSwitchingBatch);
                    if (isReopeningRound) {
                        archiveNodeRoundIfTerminal(node, ts);
                        delete node.finishedAt;
                        delete node.error;
                        if (req.output === undefined) delete node.output;
                        if (req.delegatedTaskId === undefined && req.delegationBatchId === undefined) {
                            delete node.delegatedTaskId;
                            delete node.dispatch;
                        }
                    }

                    node.status = req.status;
                    if (req.summary !== undefined) node.summary = truncateWorkflowText(req.summary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    if (req.output !== undefined) node.output = truncateWorkflowText(req.output, WORKFLOW_NODE_OUTPUT_MAX_CHARS);
                    if (req.delegatedTaskId !== undefined) {
                        node.delegatedTaskId = req.delegatedTaskId;
                        delete node.dispatch;
                        delete node.delegationBatchId;
                        delete node.council;
                        if (boundTaskView) {
                            applyDelegatedTaskToNode(
                                node,
                                {
                                    task: boundTaskView.task,
                                    version: boundTaskView.task.version,
                                    status: boundTaskView.task.status,
                                    attachParentHistory: boundTaskView.attachParentHistory,
                                    resultText: boundTaskView.task.result?.text,
                                    error: boundTaskView.task.error,
                                },
                                ts,
                                {
                                    preserveSummary: req.summary !== undefined,
                                    preserveOutput: req.output !== undefined,
                                    skipArchive: true,
                                },
                            );
                        }
                    }
                    if (req.delegationBatchId !== undefined) {
                        delete node.delegatedTaskId;
                        delete node.dispatch;
                        node.delegationBatchId = req.delegationBatchId;
                        if (boundBatchView) {
                            applyCouncilBatchToNode(node, boundBatchView, ts);
                        } else {
                            delete node.council;
                        }
                    }
                    if (req.error !== undefined) node.error = truncateWorkflowText(req.error, 500);
                    else if (node.status !== 'failed') delete node.error;

                    if (node.status === 'running' && !node.startedAt) node.startedAt = ts;
                    if (node.status === 'done' || node.status === 'failed' || node.status === 'skipped') {
                        node.finishedAt = node.finishedAt ?? ts;
                    }

                    existing.updatedAt = ts;
                    updateRunStatusFromNodes(existing);
                    await persist();
                    await publishSafely(req.sessionId, existing);
                    return { success: true, run: cloneRun(existing) };
                }

                if (req.action === 'insert') {
                    const activeGate = findActiveWorkflowGateNode(existing);
                    if (activeGate) {
                        return {
                            success: false,
                            error: `Human gate (${activeGate.id}) is awaiting confirmation; agents cannot insert steps to bypass a human gate. Ask the user to click "+ 追加评审" in the Flow panel or resolve the gate first.`,
                        };
                    }
                    if (req.delegatedTaskId !== undefined && req.delegationBatchId !== undefined) {
                        return {
                            success: false,
                            error: 'Cannot bind both delegatedTaskId and delegationBatchId to an inserted workflow node.',
                        };
                    }

                    let boundTaskView: { task: DelegatedTask; attachParentHistory?: boolean } | undefined;
                    if (req.delegatedTaskId !== undefined && deps.readTaskView) {
                        boundTaskView = deps.readTaskView(req.sessionId, req.delegatedTaskId);
                        if (!boundTaskView) {
                            return {
                                success: false,
                                error: `Delegated task ${req.delegatedTaskId} was not found for this session.`,
                            };
                        }
                    }

                    let boundBatchView: DelegationBatch | undefined;
                    if (req.delegationBatchId !== undefined && deps.readBatchView) {
                        boundBatchView = deps.readBatchView(req.sessionId, req.delegationBatchId);
                        if (!boundBatchView) {
                            return {
                                success: false,
                                error: `Delegation batch ${req.delegationBatchId} was not found for this session.`,
                            };
                        }
                    }

                    const planned = planInsertedNode(existing, {
                        requestedNodeId: req.nodeId,
                        afterNodeId: req.afterNodeId,
                        title: req.title,
                        engine: req.engine,
                        contextMode: req.contextMode,
                        summary: req.summary,
                        insertedBy: 'agent',
                        status: req.delegatedTaskId || req.delegationBatchId ? 'running' : 'pending',
                        ts,
                    });
                    if ('error' in planned) {
                        return { success: false, error: planned.error };
                    }

                    const newNode = planned.node;
                    if (req.delegatedTaskId !== undefined) {
                        newNode.delegatedTaskId = req.delegatedTaskId;
                        if (boundTaskView) {
                            applyDelegatedTaskToNode(
                                newNode,
                                {
                                    task: boundTaskView.task,
                                    version: boundTaskView.task.version,
                                    status: boundTaskView.task.status,
                                    attachParentHistory: boundTaskView.attachParentHistory,
                                    resultText: boundTaskView.task.result?.text,
                                    error: boundTaskView.task.error,
                                },
                                ts,
                                { preserveSummary: req.summary !== undefined, skipArchive: true },
                            );
                        }
                    }
                    if (req.delegationBatchId !== undefined) {
                        newNode.delegationBatchId = req.delegationBatchId;
                        if (boundBatchView) {
                            applyCouncilBatchToNode(newNode, boundBatchView, ts);
                        }
                    }

                    existing.nodes.splice(planned.insertIndex, 0, newNode);
                    existing.updatedAt = ts;
                    updateRunStatusFromNodes(existing);
                    await persist();
                    await publishSafely(req.sessionId, existing);
                    return {
                        success: true,
                        run: cloneRun(existing),
                        insertedNodeId: newNode.id,
                        message: `Inserted workflow step "${newNode.title}" (${newNode.id}).`,
                    };
                }

                if (req.action === 'gate') {
                    const gateIdx = existing.nodes.findIndex(item => item.id === req.nodeId);
                    const node = gateIdx >= 0 ? existing.nodes[gateIdx] : undefined;
                    if (!node) {
                        return { success: false, error: `Unknown workflow nodeId: ${req.nodeId}` };
                    }
                    if (node.contextMode !== 'human-gate') {
                        return { success: false, error: `Node ${req.nodeId} is not a human-gate node.` };
                    }
                    const currentActiveGate = findActiveWorkflowGateNode(existing);
                    if (currentActiveGate) {
                        return {
                            success: false,
                            error: `Human gate (${currentActiveGate.id}) is already awaiting decision.`,
                        };
                    }
                    if (node.gate?.resolution || node.status === 'done') {
                        return {
                            success: false,
                            error: `Human gate (${node.id}) has already been resolved.`,
                        };
                    }
                    const earlierUnapprovedGate = existing.nodes
                        .slice(0, gateIdx)
                        .find(item => item.contextMode === 'human-gate' && !isGateApproved(item));
                    if (earlierUnapprovedGate) {
                        return {
                            success: false,
                            error: `Cannot activate gate ${node.id} before earlier human gate (${earlierUnapprovedGate.id}) is approved.`,
                        };
                    }

                    let syncedFromDisk = false;
                    if (existing.goal?.featurePath) {
                        try {
                            syncedFromDisk = await syncGoalRunFromDisk(req.sessionId, existing, ts);
                        } catch { /* keep current state if disk temporarily unavailable */ }
                    }

                    // Re-resolve gateIdx/node after optional goal sync.
                    const syncedGateIdx = existing.nodes.findIndex(item => item.id === req.nodeId);
                    const syncedGateNode = syncedGateIdx >= 0 ? existing.nodes[syncedGateIdx] : undefined;
                    if (!syncedGateNode || syncedGateNode.contextMode !== 'human-gate') {
                        if (syncedFromDisk) {
                            await persist();
                            await publishSafely(req.sessionId, existing);
                        }
                        return { success: false, error: `Unknown human-gate nodeId: ${req.nodeId}` };
                    }

                    // Refresh any earlier bound blind-council batches and delegated tasks (only after the last
                    // resolved human gate) so sealed outputs and verdicts are never dropped by event ordering,
                    // and reject if any earlier batch is still in progress.
                    let dirty = syncedFromDisk;
                    for (let i = 0; i < syncedGateIdx; i++) {
                        if (hasResolvedLaterGate(existing, i)) continue;
                        const earlier = existing.nodes[i];
                        if (earlier.delegatedTaskId && earlier.status !== 'skipped') {
                            if (syncBoundDispatchNode(req.sessionId, earlier, ts)) dirty = true;
                        }
                        if (!earlier.delegationBatchId || earlier.status === 'done' || earlier.status === 'skipped') continue;
                        if (syncBoundCouncilNode(req.sessionId, earlier, ts)) dirty = true;
                        const councilInFlight = !earlier.council || isCouncilBatchInFlight(earlier.council.batchStatus);
                        const unsealed = !earlier.council?.sealed;
                        if (councilInFlight || unsealed) {
                            if (dirty) {
                                existing.updatedAt = ts;
                                updateRunStatusFromNodes(existing);
                                await persist();
                                await publishSafely(req.sessionId, existing);
                            }
                            return {
                                success: false,
                                error: `Cannot activate human gate ${syncedGateNode.id} while blind-council step ${earlier.id} (${earlier.delegationBatchId}) is still running, judging, or unsealed.`,
                            };
                        }
                    }

                    // Reject activating the gate if any human-inserted extra review step before it has not been executed yet.
                    for (let i = 0; i < syncedGateIdx; i++) {
                        if (hasResolvedLaterGate(existing, i)) continue;
                        const earlier = existing.nodes[i];
                        if (
                            earlier.insertedBy === 'human-app'
                            && (earlier.status === 'running' || earlier.status === 'pending')
                        ) {
                            if (dirty) {
                                existing.updatedAt = ts;
                                updateRunStatusFromNodes(existing);
                                await persist();
                                await publishSafely(req.sessionId, existing);
                            }
                            return {
                                success: false,
                                error: `Cannot activate human gate ${syncedGateNode.id} while human-inserted review step ${earlier.id} (${earlier.title}) is still ${earlier.status}. Dispatch and finish it before re-opening the gate.`,
                            };
                        }
                    }

                    // Mark any earlier running non-gate step done if not already finished,
                    // EXCEPT disk-backed GFT task nodes, human-inserted review steps, and nodes with an in-flight delegated dispatch.
                    for (let i = 0; i < syncedGateIdx; i++) {
                        const earlier = existing.nodes[i];
                        const hasInFlightDispatch = Boolean(
                            earlier.delegatedTaskId && earlier.dispatch && isDispatchInFlight(earlier.dispatch.status),
                        );
                        if (
                            earlier.contextMode !== 'human-gate'
                            && !earlier.goalTaskId
                            && earlier.insertedBy !== 'human-app'
                            && !hasInFlightDispatch
                            && earlier.status === 'running'
                        ) {
                            earlier.status = 'done';
                            earlier.finishedAt = ts;
                        }
                    }

                    const inferredKind = req.kind
                        ?? (syncedGateNode.id === HANDOFF_NODE_IDS.GATE_PLAN || syncedGateNode.id === GOAL_NODE_IDS.GATE_BREAKDOWN ? 'plan'
                            : syncedGateNode.id === HANDOFF_NODE_IDS.GATE_FINAL ? 'final'
                                : 'custom');
                    const gatePhase = resolveWorkflowGatePhase(inferredKind);
                    const gatePhaseRound = resolveWorkflowPhaseRound(existing, gatePhase);

                    syncedGateNode.status = 'awaiting-human';
                    syncedGateNode.startedAt = syncedGateNode.startedAt ?? ts;
                    if (req.summary !== undefined) {
                        syncedGateNode.summary = truncateWorkflowText(req.summary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    } else {
                        syncedGateNode.summary = truncateWorkflowText(req.prompt, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    }
                    if (req.output !== undefined) {
                        syncedGateNode.output = truncateWorkflowText(req.output, WORKFLOW_NODE_OUTPUT_MAX_CHARS);
                    }
                    syncedGateNode.gate = {
                        gateId: randomUUID(),
                        kind: inferredKind,
                        prompt: req.prompt,
                        round: gatePhaseRound,
                        maxRounds: existing.maxRounds,
                        createdAt: ts,
                    };

                    existing.round = gatePhaseRound;
                    existing.status = 'awaiting-human';
                    existing.activeNodeId = syncedGateNode.id;
                    existing.updatedAt = ts;

                    await persist();
                    await publishSafely(req.sessionId, existing);
                    deps.onGateWaitingPush?.({ sessionId: req.sessionId, run: cloneRun(existing), node: structuredClone(syncedGateNode) });

                    return {
                        success: true,
                        run: cloneRun(existing),
                        message: 'Human gate activated. Yield your turn now and wait for the human to click Approve, Revise, or Stop in the Paws Flow panel.',
                    };
                }

                // action === 'complete'
                const activeGate = findActiveWorkflowGateNode(existing);
                if (activeGate) {
                    return {
                        success: false,
                        error: `Cannot complete or terminate workflow while human gate (${activeGate.id}) is awaiting decision.`,
                    };
                }
                if (req.status === 'completed') {
                    const unapprovedGate = existing.nodes.find(
                        item => item.contextMode === 'human-gate' && !isGateApproved(item),
                    );
                    if (unapprovedGate) {
                        return {
                            success: false,
                            error: `Cannot mark workflow completed before human gate (${unapprovedGate.id}) is approved.`,
                        };
                    }
                }

                existing.status = req.status;
                existing.updatedAt = ts;
                if (req.summary && existing.activeNodeId) {
                    const current = existing.nodes.find(n => n.id === existing.activeNodeId);
                    if (current) current.summary = truncateWorkflowText(req.summary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                }
                // Release fs.watch handles on every explicit completion/termination (including failed).
                clearGoalWatchers(req.sessionId);

                await persist();
                await publishSafely(req.sessionId, existing);
                return { success: true, run: cloneRun(existing) };
            });
        },

        async resolveGate(raw: unknown): Promise<WorkflowResolveGateRpcResponse> {
            const parsed = WorkflowResolveGateRpcRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, error: 'Invalid workflow gate resolution request' };
            }
            const req: WorkflowResolveGateRpcRequest = parsed.data;

            if (resolvingGateSessions.has(req.sessionId)) {
                return { success: false, error: '当前会话已有进行中的流程操作，请稍候重试。' };
            }
            resolvingGateSessions.add(req.sessionId);
            try {
            // Pre-flight check before mutating state so offline sessions never silently burn a round.
            const preflight = await serialize((): {
                error?: string;
                needsWake?: boolean;
            } => {
                const run = runs.get(req.sessionId);
                if (!run || run.runId !== req.runId) {
                    return { error: 'Workflow run was not found for this session' };
                }
                const gateNode = findActiveWorkflowGateNode(run);
                if (!gateNode || !gateNode.gate || gateNode.gate.gateId !== req.gateId) {
                    return { error: 'This decision gate is no longer active or does not match' };
                }
                const preflightPhase = resolveWorkflowGatePhase(gateNode.gate.kind);
                const preflightPhaseRound = resolveWorkflowPhaseRound(run, preflightPhase);
                if (req.decision === 'revise' && preflightPhaseRound >= run.maxRounds) {
                    return { error: `当前阶段已达到最大审校轮次上限（${preflightPhaseRound}/${run.maxRounds}），无法再自动打回。` };
                }
                const gateIdx = run.nodes.findIndex(n => n.id === gateNode.id);
                const nextNode = gateIdx >= 0 ? run.nodes[gateIdx + 1] : undefined;
                const needsWake = req.decision === 'revise'
                    || (req.decision === 'approve' && gateNode.gate.kind !== 'final' && Boolean(nextNode));
                return { needsWake };
            });

            if (preflight.error) {
                return { success: false, error: preflight.error };
            }

            if (preflight.needsWake && deps.isWorkerAlive && !deps.isWorkerAlive(req.sessionId)) {
                const resumed = deps.resumeSession
                    ? await deps.resumeSession(req.sessionId).catch(() => false)
                    : false;
                if (!resumed && !deps.isWorkerAlive(req.sessionId)) {
                    return {
                        success: false,
                        wokeSession: false,
                        error: '当前主会话已离线且未能自动恢复，尚未消耗审校轮次。请先打开或恢复该会话后再点击确认。',
                    };
                }
            }

            const outcome = await serialize(async (): Promise<{
                response: WorkflowResolveGateRpcResponse;
                previousRun?: WorkflowRunV1;
                committedUpdatedAt?: number;
                wake?: { sessionId: string; localId: string; text: string; displayText: string };
            }> => {
                const run = runs.get(req.sessionId);
                if (!run || run.runId !== req.runId) {
                    return { response: { success: false, error: 'Workflow run was not found for this session' } };
                }

                const gateNode = findActiveWorkflowGateNode(run);
                if (!gateNode || !gateNode.gate || gateNode.gate.gateId !== req.gateId) {
                    return { response: { success: false, error: 'This decision gate is no longer active or does not match' } };
                }

                const ts = Math.max(now(), run.updatedAt + 1);
                const cleanNote = truncateWorkflowText(req.note, WORKFLOW_GATE_NOTE_MAX_CHARS);
                const gateKind = gateNode.gate.kind;
                const gatePhase = resolveWorkflowGatePhase(gateKind);
                const currentPhaseRound = resolveWorkflowPhaseRound(run, gatePhase);

                if (req.decision === 'revise' && currentPhaseRound >= run.maxRounds) {
                    return {
                        response: {
                            success: false,
                            error: `当前阶段已达到最大审校轮次上限（${currentPhaseRound}/${run.maxRounds}），无法再自动打回。`,
                        },
                    };
                }

                if (req.decision === 'approve' || req.decision === 'stop') {
                    // Reconcile any already-resolved delegation Decision Gates (under onlyDecisionGateRefresh)
                    // before locking the phase or completing the run.
                    syncRunBoundCouncilNodes(req.sessionId, run, ts);
                }

                const previousRun = cloneRun(run);

                if (req.decision === 'approve') {
                    gateNode.status = 'done';
                    gateNode.finishedAt = ts;
                    gateNode.gate = {
                        ...gateNode.gate,
                        resolution: {
                            decision: 'approve',
                            ...(cleanNote ? { note: cleanNote } : {}),
                            resolvedBy: 'human-app',
                            resolvedAt: ts,
                        },
                    };

                    const gateIdx = run.nodes.findIndex(n => n.id === gateNode.id);
                    const nextNode = gateIdx >= 0
                        ? run.nodes.slice(gateIdx + 1).find(n => n.status !== 'done' && n.status !== 'skipped')
                        : undefined;

                    if (gateKind === 'final' || !nextNode) {
                        gateNode.summary = cleanNote ? `已确认收口：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS) : '已验收通过并收口';
                        run.status = 'completed';
                        run.activeNodeId = gateNode.id;
                        run.updatedAt = ts;
                        clearGoalWatchers(req.sessionId);
                        await persist();
                        await publishSafely(req.sessionId, run);
                        return { response: { success: true, run: cloneRun(run), wokeSession: false } };
                    }

                    gateNode.summary = cleanNote ? `已拍板通过：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS) : '已拍板通过，进入下一阶段';
                    if (nextNode.contextMode !== 'human-gate') {
                        nextNode.status = 'running';
                        nextNode.startedAt = nextNode.startedAt ?? ts;
                    }
                    if (gateKind === 'plan' && run.deliveryRound !== undefined) {
                        run.round = run.deliveryRound;
                    }
                    run.status = 'running';
                    run.activeNodeId = nextNode.id;
                    run.updatedAt = ts;

                    const wakePrompt = formatWorkflowGateWakePrompt({
                        run: cloneRun(run),
                        node: structuredClone(gateNode),
                        decision: 'approve',
                        note: cleanNote,
                    });

                    await persist();
                    await publishSafely(req.sessionId, run);
                    return {
                        response: { success: true, run: cloneRun(run) },
                        previousRun,
                        committedUpdatedAt: ts,
                        wake: {
                            sessionId: req.sessionId,
                            localId: `workflow-gate:${req.gateId}:approve`,
                            text: wakePrompt.text,
                            displayText: wakePrompt.displayText,
                        },
                    };
                }

                if (req.decision === 'revise') {
                    const nextPhaseRound = Math.min(run.maxRounds, currentPhaseRound + 1);
                    if (gatePhase === 'delivery') {
                        run.planRound = run.planRound ?? run.round;
                        run.deliveryRound = nextPhaseRound;
                    } else {
                        run.planRound = nextPhaseRound;
                        run.deliveryRound = run.deliveryRound ?? 1;
                    }
                    run.round = nextPhaseRound;
                    const snapshotGateNode = structuredClone(gateNode);
                    const gateIdx = run.nodes.findIndex(n => n.id === gateNode.id);

                    const findFallbackNode = (): WorkflowNodeV1 | undefined => {
                        for (let i = gateIdx - 1; i >= 0; i--) {
                            if (run.nodes[i].contextMode !== 'human-gate') {
                                return run.nodes[i];
                            }
                        }
                        return undefined;
                    };

                    if (gateKind === 'final') {
                        const devNode = run.nodes.find(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY) ?? findFallbackNode();
                        const devIdx = devNode ? run.nodes.findIndex(n => n.id === devNode.id) : -1;
                        const reviewNodesToReset = devIdx >= 0 && gateIdx > devIdx
                            ? run.nodes
                                .slice(devIdx + 1, gateIdx)
                                .filter(n => n.contextMode !== 'human-gate' && n.status !== 'skipped')
                            : run.nodes.filter(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW && n.id !== devNode?.id);

                        if (devNode) {
                            archiveNodeRoundIfTerminal(devNode, ts);
                            devNode.status = 'running';
                            devNode.startedAt = ts;
                            delete devNode.finishedAt;
                            delete devNode.delegatedTaskId;
                            delete devNode.dispatch;
                            delete devNode.delegationBatchId;
                            delete devNode.council;
                            delete devNode.output;
                            delete devNode.error;
                            devNode.summary = cleanNote
                                ? `按你的意见补改（验收第 ${nextPhaseRound}/${run.maxRounds} 轮）：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                : `进入验收第 ${nextPhaseRound}/${run.maxRounds} 轮补改`;
                        }
                        for (const revNode of reviewNodesToReset) {
                            archiveNodeRoundIfTerminal(revNode, ts);
                            revNode.status = 'pending';
                            delete revNode.startedAt;
                            delete revNode.finishedAt;
                            delete revNode.delegatedTaskId;
                            delete revNode.dispatch;
                            delete revNode.delegationBatchId;
                            delete revNode.council;
                            delete revNode.output;
                            delete revNode.error;
                            revNode.summary = `等待补改后进行第 ${nextPhaseRound}/${run.maxRounds} 轮复审`;
                        }
                        gateNode.status = 'pending';
                        delete gateNode.startedAt;
                        delete gateNode.finishedAt;
                        delete gateNode.output;
                        delete gateNode.gate;
                        gateNode.summary = '等待补改与复审完成后再次确认';
                        run.activeNodeId = devNode?.id ?? gateNode.id;
                    } else if (run.mode === 'goal' && gateNode.id === GOAL_NODE_IDS.GATE_BREAKDOWN) {
                        const breakdownNode = run.nodes.find(n => n.id === GOAL_NODE_IDS.BREAKDOWN) ?? findFallbackNode();
                        if (breakdownNode) {
                            archiveNodeRoundIfTerminal(breakdownNode, ts);
                            breakdownNode.status = 'running';
                            breakdownNode.startedAt = ts;
                            delete breakdownNode.finishedAt;
                            delete breakdownNode.delegatedTaskId;
                            delete breakdownNode.dispatch;
                            delete breakdownNode.delegationBatchId;
                            delete breakdownNode.council;
                            delete breakdownNode.error;
                            breakdownNode.summary = cleanNote
                                ? `第 ${nextPhaseRound}/${run.maxRounds} 轮调整拆解：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                : `进入第 ${nextPhaseRound}/${run.maxRounds} 轮任务拆解调整`;
                        }
                        gateNode.status = 'pending';
                        delete gateNode.startedAt;
                        delete gateNode.finishedAt;
                        delete gateNode.output;
                        delete gateNode.gate;
                        gateNode.summary = '等待调整磁盘任务拆解并 sync 后再次拍板';
                        run.activeNodeId = breakdownNode?.id ?? gateNode.id;
                    } else {
                        const councilNode = run.nodes.find(n => n.id === COUNCIL_NODE_IDS.COUNCIL_PARALLEL);
                        const peerNode = councilNode ?? run.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW) ?? findFallbackNode();
                        const masterNode = run.nodes.find(n => n.id === HANDOFF_NODE_IDS.MASTER_FINAL);
                        if (peerNode) {
                            archiveNodeRoundIfTerminal(peerNode, ts);
                            peerNode.status = 'running';
                            peerNode.startedAt = ts;
                            delete peerNode.finishedAt;
                            delete peerNode.delegatedTaskId;
                            delete peerNode.dispatch;
                            delete peerNode.delegationBatchId;
                            delete peerNode.council;
                            delete peerNode.output;
                            delete peerNode.error;
                            peerNode.summary = councilNode
                                ? (cleanNote
                                    ? `第 ${nextPhaseRound}/${run.maxRounds} 轮多视角复议：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                    : `正在启动第 ${nextPhaseRound}/${run.maxRounds} 轮多视角并发盲评`)
                                : (cleanNote
                                    ? `第 ${nextPhaseRound}/${run.maxRounds} 轮复审：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                    : `正在进行第 ${nextPhaseRound}/${run.maxRounds} 轮工程复审`);
                        }
                        if (masterNode && masterNode.id !== peerNode?.id) {
                            archiveNodeRoundIfTerminal(masterNode, ts);
                            masterNode.status = 'pending';
                            delete masterNode.startedAt;
                            delete masterNode.finishedAt;
                            delete masterNode.delegatedTaskId;
                            delete masterNode.dispatch;
                            delete masterNode.delegationBatchId;
                            delete masterNode.council;
                            delete masterNode.output;
                            delete masterNode.error;
                            masterNode.summary = councilNode
                                ? `等待第 ${nextPhaseRound}/${run.maxRounds} 轮并发盲评封口后汇总`
                                : `等待第 ${nextPhaseRound}/${run.maxRounds} 轮审校意见回传`;
                        }
                        gateNode.status = 'pending';
                        delete gateNode.startedAt;
                        delete gateNode.finishedAt;
                        delete gateNode.output;
                        delete gateNode.gate;
                        gateNode.summary = '等待新一轮终稿后再次拍板';
                        run.activeNodeId = peerNode?.id ?? gateNode.id;
                    }

                    run.status = 'running';
                    run.updatedAt = ts;

                    const wakePrompt = formatWorkflowGateWakePrompt({
                        run: cloneRun(run),
                        node: snapshotGateNode,
                        decision: 'revise',
                        note: cleanNote,
                    });

                    await persist();
                    await publishSafely(req.sessionId, run);
                    return {
                        response: { success: true, run: cloneRun(run) },
                        previousRun,
                        committedUpdatedAt: ts,
                        wake: {
                            sessionId: req.sessionId,
                            localId: `workflow-gate:${req.gateId}:revise`,
                            text: wakePrompt.text,
                            displayText: wakePrompt.displayText,
                        },
                    };
                }

                // decision === 'stop'
                gateNode.status = 'done';
                gateNode.finishedAt = ts;
                gateNode.summary = cleanNote
                    ? `已停在此节点：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                    : '你选择先停在此阶段，未继续改动代码';
                gateNode.gate = {
                    ...gateNode.gate,
                    resolution: {
                        decision: 'stop',
                        ...(cleanNote ? { note: cleanNote } : {}),
                        resolvedBy: 'human-app',
                        resolvedAt: ts,
                    },
                };
                run.status = 'stopped';
                run.activeNodeId = gateNode.id;
                run.updatedAt = ts;
                clearGoalWatchers(req.sessionId);
                await persist();
                await publishSafely(req.sessionId, run);
                return { response: { success: true, run: cloneRun(run), wokeSession: false } };
            });

            if (!outcome.response.success || !outcome.wake) {
                return outcome.response;
            }

            let wokeSession = false;
            try {
                wokeSession = await deps.deliverSessionMessage(outcome.wake);
            } catch {
                wokeSession = false;
            }

            if (!wokeSession && outcome.previousRun && outcome.committedUpdatedAt !== undefined) {
                const rolledBack = await serialize(async () => {
                    const current = runs.get(req.sessionId);
                    if (current && current.runId === req.runId && current.updatedAt === outcome.committedUpdatedAt) {
                        const restored: WorkflowRunV1 = {
                            ...cloneRun(outcome.previousRun!),
                            updatedAt: Math.max(now(), outcome.committedUpdatedAt + 1),
                        };
                        runs.set(req.sessionId, restored);
                        await persist();
                        await publishSafely(req.sessionId, restored);
                        return cloneRun(restored);
                    }
                    return current ? cloneRun(current) : cloneRun(outcome.previousRun!);
                });
                return {
                    success: false,
                    run: rolledBack,
                    wokeSession: false,
                    error: '唤醒主会话失败，已自动回滚本次拍板且未消耗审校轮次。请确认会话在线后重试。',
                };
            }

            return {
                ...outcome.response,
                wokeSession,
            };
            } finally {
                resolvingGateSessions.delete(req.sessionId);
                if (deferredGoalSyncSessions.delete(req.sessionId)) {
                    scheduleGoalSync(req.sessionId);
                }
            }
        },

        async insertNode(raw: unknown): Promise<WorkflowInsertNodeRpcResponse> {
            const parsed = WorkflowInsertNodeRpcRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, error: 'Invalid workflow insert node request' };
            }
            const req: WorkflowInsertNodeRpcRequest = parsed.data;

            if (resolvingGateSessions.has(req.sessionId)) {
                return { success: false, error: '当前会话已有进行中的流程操作，请稍候重试。' };
            }
            resolvingGateSessions.add(req.sessionId);
            try {
                // Pre-flight check before mutating state so offline sessions never leave orphaned inserted nodes.
                const preflight = await serialize((): { error?: string } => {
                    const run = runs.get(req.sessionId);
                    if (!run || run.runId !== req.runId) {
                        return { error: 'Workflow run was not found for this session' };
                    }
                    if (run.status === 'completed' || run.status === 'stopped') {
                        return { error: `流程已${run.status === 'completed' ? '完成' : '停止'}，无法继续追加评审节点。` };
                    }
                    const activeGate = findActiveWorkflowGateNode(run);
                    if (activeGate && activeGate.gate?.kind !== 'final') {
                        return { error: `请先完成当前门禁「${activeGate.title}」的拍板，再追加评审节点。` };
                    }
                    const check = planInsertedNode(run, {
                        afterNodeId: req.afterNodeId,
                        title: req.title,
                        engine: req.engine,
                        contextMode: req.contextMode,
                        insertedBy: 'human-app',
                        status: 'running',
                        ts: now(),
                    });
                    return 'error' in check ? { error: check.error } : {};
                });

                if (preflight.error) {
                    return { success: false, error: preflight.error };
                }

                if (deps.isWorkerAlive && !deps.isWorkerAlive(req.sessionId)) {
                    const resumed = deps.resumeSession
                        ? await deps.resumeSession(req.sessionId).catch(() => false)
                        : false;
                    if (!resumed && !deps.isWorkerAlive(req.sessionId)) {
                        return {
                            success: false,
                            wokeSession: false,
                            error: '当前主会话已离线且未能自动恢复，尚未插入评审节点。请先打开或恢复该会话后再试。',
                        };
                    }
                }

                const outcome = await serialize(async (): Promise<{
                    response: WorkflowInsertNodeRpcResponse;
                    previousRun?: WorkflowRunV1;
                    committedUpdatedAt?: number;
                    wake?: { sessionId: string; localId: string; text: string; displayText: string };
                }> => {
                    const run = runs.get(req.sessionId);
                    if (!run || run.runId !== req.runId) {
                        return { response: { success: false, error: 'Workflow run was not found for this session' } };
                    }
                    if (run.status === 'completed' || run.status === 'stopped') {
                        return {
                            response: {
                                success: false,
                                error: `流程已${run.status === 'completed' ? '完成' : '停止'}，无法继续追加评审节点。`,
                            },
                        };
                    }
                    const activeGate = findActiveWorkflowGateNode(run);
                    if (activeGate && activeGate.gate?.kind !== 'final') {
                        return {
                            response: {
                                success: false,
                                error: `请先完成当前门禁「${activeGate.title}」的拍板，再追加评审节点。`,
                            },
                        };
                    }

                    const ts = Math.max(now(), run.updatedAt + 1);
                    const cleanNote = truncateWorkflowText(req.note, WORKFLOW_GATE_NOTE_MAX_CHARS);
                    if (activeGate) {
                        syncRunBoundCouncilNodes(req.sessionId, run, ts);
                    }

                    const planned = planInsertedNode(run, {
                        afterNodeId: req.afterNodeId,
                        title: req.title,
                        engine: req.engine,
                        contextMode: req.contextMode,
                        summary: cleanNote
                            ? `追加评审重点：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                            : undefined,
                        insertedBy: 'human-app',
                        status: 'running',
                        ts,
                    });
                    if ('error' in planned) {
                        return { response: { success: false, error: planned.error } };
                    }

                    const previousRun = cloneRun(run);

                    if (activeGate) {
                        activeGate.status = 'pending';
                        delete activeGate.startedAt;
                        delete activeGate.finishedAt;
                        delete activeGate.output;
                        delete activeGate.gate;
                        activeGate.summary = '等待追加评审完成后再次确认';
                    }

                    run.nodes.splice(planned.insertIndex, 0, planned.node);
                    run.status = 'running';
                    run.activeNodeId = planned.node.id;
                    run.updatedAt = ts;

                    const wakePrompt = formatWorkflowInsertNodeWakePrompt({
                        run: cloneRun(run),
                        node: structuredClone(planned.node),
                        engine: req.engine,
                        note: cleanNote,
                    });

                    await persist();
                    await publishSafely(req.sessionId, run);
                    return {
                        response: {
                            success: true,
                            run: cloneRun(run),
                            insertedNodeId: planned.node.id,
                        },
                        previousRun,
                        committedUpdatedAt: ts,
                        wake: {
                            sessionId: req.sessionId,
                            localId: `workflow-insert:${planned.node.id}:${ts}`,
                            text: wakePrompt.text,
                            displayText: wakePrompt.displayText,
                        },
                    };
                });

                if (!outcome.response.success || !outcome.wake) {
                    return outcome.response;
                }

                let wokeSession = false;
                try {
                    wokeSession = await deps.deliverSessionMessage(outcome.wake);
                } catch {
                    wokeSession = false;
                }

                if (!wokeSession && outcome.previousRun && outcome.committedUpdatedAt !== undefined) {
                    const rolledBack = await serialize(async () => {
                        const current = runs.get(req.sessionId);
                        if (current && current.runId === req.runId && current.updatedAt === outcome.committedUpdatedAt) {
                            const restored: WorkflowRunV1 = {
                                ...cloneRun(outcome.previousRun!),
                                updatedAt: Math.max(now(), outcome.committedUpdatedAt + 1),
                            };
                            runs.set(req.sessionId, restored);
                            await persist();
                            await publishSafely(req.sessionId, restored);
                            return cloneRun(restored);
                        }
                        return current ? cloneRun(current) : cloneRun(outcome.previousRun!);
                    });
                    return {
                        success: false,
                        run: rolledBack,
                        wokeSession: false,
                        error: '唤醒主会话派发追加评审失败，已自动回滚。请确认会话在线后重试。',
                    };
                }

                return {
                    ...outcome.response,
                    wokeSession,
                };
            } finally {
                resolvingGateSessions.delete(req.sessionId);
                if (deferredGoalSyncSessions.delete(req.sessionId)) {
                    scheduleGoalSync(req.sessionId);
                }
            }
        },

        async onDelegatedTaskEvent(info: DelegationTaskEventInfo): Promise<void> {
            // Security invariant: never expose unsealed blind-review batch member results via workflow state.
            if (info.batchId || info.suppressParentMail) return;

            await serialize(async () => {
                const parentSessionId = info.task.parentSessionId;
                const run = runs.get(parentSessionId);
                if (!run || run.status === 'stopped' || run.status === 'completed') return;

                const boundNodeIdx = run.nodes.findIndex(node => node.delegatedTaskId === info.task.id);
                if (boundNodeIdx < 0) return;
                const boundNode = run.nodes[boundNodeIdx];
                if (boundNode.contextMode === 'human-gate') return;
                if (hasResolvedLaterGate(run, boundNodeIdx)) return;

                const isSameCompletedVersion = isSameCompletedDispatchVersion(
                    boundNode,
                    info.task,
                    info.version,
                    info.status,
                );
                const isDecisionGateRefresh = isDecisionGateRefreshCandidate(
                    boundNode,
                    info.task,
                    info.version,
                    info.status,
                );
                // While paused at a human gate (e.g. gate_final), ignore unrelated background task transitions,
                // but allow same-version completed Decision Gate refreshes (e.g. human clicking Accept on code_review).
                if (run.status === 'awaiting-human' && !isDecisionGateRefresh) return;

                const ts = now();
                const changed = applyDelegatedTaskToNode(
                    boundNode,
                    info,
                    ts,
                    isSameCompletedVersion
                        ? { preserveSummary: Boolean(boundNode.summary), preserveOutput: Boolean(boundNode.output) }
                        : undefined,
                );
                if (!changed) return;

                run.updatedAt = ts;
                updateRunStatusFromNodes(run);
                await persist();
                await publishSafely(parentSessionId, run);
            });
        },

        async onDelegationBatchUpdated(batch: DelegationBatch): Promise<void> {
            await serialize(async () => {
                const parentSessionId = batch.parentSessionId;
                const run = runs.get(parentSessionId);
                if (!run || run.status === 'stopped' || run.status === 'completed' || run.status === 'awaiting-human') return;

                const boundNodeIdx = run.nodes.findIndex(node => node.delegationBatchId === batch.id);
                if (boundNodeIdx < 0) return;
                const boundNode = run.nodes[boundNodeIdx];
                if (boundNode.contextMode === 'human-gate') return;
                if (boundNode.status === 'done' || boundNode.status === 'skipped') return;
                if (hasResolvedLaterGate(run, boundNodeIdx)) return;

                const ts = now();
                const changed = applyCouncilBatchToNode(boundNode, batch, ts);
                if (!changed) return;

                run.updatedAt = ts;
                updateRunStatusFromNodes(run);
                await persist();
                await publishSafely(parentSessionId, run);
            });
        },
    };
}
