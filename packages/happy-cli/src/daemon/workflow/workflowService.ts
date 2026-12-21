import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    COUNCIL_NODE_IDS,
    findActiveWorkflowGateNode,
    formatWorkflowGateWakePrompt,
    HANDOFF_NODE_IDS,
    resolveHandoffEngineLabels,
    truncateWorkflowText,
    WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS,
    WORKFLOW_DEFAULT_MAX_ROUNDS,
    WORKFLOW_GATE_NOTE_MAX_CHARS,
    WORKFLOW_MAX_ROUNDS_HARD_CAP,
    WORKFLOW_NODE_OUTPUT_MAX_CHARS,
    WORKFLOW_NODE_SUMMARY_MAX_CHARS,
    WORKFLOW_RUN_VERSION,
    WorkflowMcpRequestSchema,
    WorkflowResolveGateRpcRequestSchema,
    WorkflowRunV1Schema,
    type DelegationBatch,
    type WorkflowCouncilBatchV1,
    type WorkflowMcpRequest,
    type WorkflowMcpResponse,
    type WorkflowNodeV1,
    type WorkflowResolveGateRpcRequest,
    type WorkflowResolveGateRpcResponse,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import type { DelegationTaskEventInfo } from '../delegation/service';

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
        if (sessionAuth.scheduledTurnActive && parsed.data.action !== 'status') {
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
    isWorkerAlive?: (sessionId: string) => boolean;
    resumeSession?: (sessionId: string) => Promise<boolean>;
    readBatchView?: (parentSessionId: string, batchId: string) => DelegationBatch | undefined;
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
    getRun(sessionId: string): WorkflowRunV1 | undefined;
    getBoundBatchIds(sessionId: string): string[];
    handleMcp(raw: unknown): Promise<WorkflowMcpResponse>;
    resolveGate(raw: unknown): Promise<WorkflowResolveGateRpcResponse>;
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
    node.status = projected.nodeStatus;
    node.summary = projected.summary;
    if (projected.error) {
        node.error = projected.error;
    } else {
        delete node.error;
    }
    if (projected.nodeStatus === 'running') {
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

export function createWorkflowCoordinator(deps: WorkflowCoordinatorDeps): WorkflowCoordinator {
    const now = deps.now ?? (() => Date.now());
    const runs = new Map<string, WorkflowRunV1>();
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

    const syncRunBoundCouncilNodes = (sessionId: string, run: WorkflowRunV1, ts: number): boolean => {
        if (run.status === 'stopped' || run.status === 'completed' || run.status === 'awaiting-human') return false;
        let changed = false;
        for (let idx = 0; idx < run.nodes.length; idx++) {
            const node = run.nodes[idx];
            if (!node.delegationBatchId || node.contextMode === 'human-gate') continue;
            if (hasResolvedLaterGate(run, idx)) continue;
            if (syncBoundCouncilNode(sessionId, node, ts)) {
                changed = true;
            }
        }
        if (changed) {
            run.updatedAt = ts;
            updateRunStatusFromNodes(run);
        }
        return changed;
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
            } catch (error) {
                if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                    // Corrupt store does not crash daemon startup.
                }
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
                if (n.status === 'failed' && n.council && !isCouncilBatchInFlight(n.council.batchStatus)) continue;
                if (hasResolvedLaterGate(existing, idx)) continue;
                ids.push(n.delegationBatchId);
            }
            return ids;
        },

        async republishSession(sessionId: string): Promise<void> {
            await serialize(async () => {
                const latest = runs.get(sessionId);
                if (!latest) return;
                if (syncRunBoundCouncilNodes(sessionId, latest, now())) {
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
                    if (syncRunBoundCouncilNodes(sessionId, latest, now())) {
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
                            target.status = 'running';
                            target.startedAt = ts;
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
                        primaryAgent: labels.primaryLabel,
                        peerAgent: labels.peerLabel,
                        activeNodeId: nodes.find(n => n.status === 'running')?.id ?? nodes[0]?.id,
                        nodes,
                        createdAt: ts,
                        updatedAt: ts,
                    };
                    updateRunStatusFromNodes(run);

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
                if (existing.status === 'stopped' || existing.status === 'completed') {
                    return {
                        success: false,
                        error: `Workflow run ${existing.runId} is already terminal (${existing.status}) and cannot be modified.`,
                    };
                }

                const isGateApproved = (candidate: WorkflowNodeV1): boolean =>
                    candidate.status === 'done' && candidate.gate?.resolution?.decision === 'approve';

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

                    // Security invariant: cannot manually finish or skip a blind-council step while its batch is still in progress or has no sealed proposals.
                    if (req.delegationBatchId === undefined && node.delegationBatchId) {
                        syncBoundCouncilNode(req.sessionId, node, ts);
                        const councilInFlight = !node.council || isCouncilBatchInFlight(node.council.batchStatus);
                        const hasSealedProposals = Boolean(node.council?.sealed && node.council.lanes.some(l => l.includedInSeal));
                        if ((req.status === 'done' || req.status === 'skipped') && councilInFlight) {
                            return {
                                success: false,
                                error: `Cannot mark blind-council step ${node.id} ${req.status} while delegation batch (${node.delegationBatchId}) is still running, judging, or unsealed.`,
                            };
                        }
                        if (req.status === 'done' && !hasSealedProposals) {
                            return {
                                success: false,
                                error: `Cannot mark blind-council step ${node.id} done because delegation batch (${node.delegationBatchId}) has no sealed proposals.`,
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

                    node.status = req.status;
                    if (req.summary !== undefined) node.summary = truncateWorkflowText(req.summary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    if (req.output !== undefined) node.output = truncateWorkflowText(req.output, WORKFLOW_NODE_OUTPUT_MAX_CHARS);
                    if (req.delegatedTaskId !== undefined) {
                        node.delegatedTaskId = req.delegatedTaskId;
                        delete node.delegationBatchId;
                        delete node.council;
                    }
                    if (req.delegationBatchId !== undefined) {
                        delete node.delegatedTaskId;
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

                    // Refresh any earlier bound blind-council batches first so sealed outputs & judge synthesis
                    // are never dropped by a race with publishBatches, and reject if any earlier batch is still in progress.
                    for (let i = 0; i < gateIdx; i++) {
                        const earlier = existing.nodes[i];
                        if (!earlier.delegationBatchId || earlier.status === 'done' || earlier.status === 'skipped') continue;
                        syncBoundCouncilNode(req.sessionId, earlier, ts);
                        const councilInFlight = !earlier.council || isCouncilBatchInFlight(earlier.council.batchStatus);
                        const unsealed = !earlier.council?.sealed;
                        if (councilInFlight || unsealed) {
                            return {
                                success: false,
                                error: `Cannot activate human gate ${node.id} while blind-council step ${earlier.id} (${earlier.delegationBatchId}) is still running, judging, or unsealed.`,
                            };
                        }
                    }

                    // Mark any earlier running non-gate step done if not already finished.
                    for (let i = 0; i < gateIdx; i++) {
                        if (existing.nodes[i].contextMode !== 'human-gate' && existing.nodes[i].status === 'running') {
                            existing.nodes[i].status = 'done';
                            existing.nodes[i].finishedAt = ts;
                        }
                    }

                    const inferredKind = req.kind
                        ?? (node.id === HANDOFF_NODE_IDS.GATE_PLAN ? 'plan'
                            : node.id === HANDOFF_NODE_IDS.GATE_FINAL ? 'final'
                                : 'custom');

                    node.status = 'awaiting-human';
                    node.startedAt = node.startedAt ?? ts;
                    if (req.summary !== undefined) {
                        node.summary = truncateWorkflowText(req.summary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    } else {
                        node.summary = truncateWorkflowText(req.prompt, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                    }
                    if (req.output !== undefined) {
                        node.output = truncateWorkflowText(req.output, WORKFLOW_NODE_OUTPUT_MAX_CHARS);
                    }
                    node.gate = {
                        gateId: randomUUID(),
                        kind: inferredKind,
                        prompt: req.prompt,
                        round: existing.round,
                        maxRounds: existing.maxRounds,
                        createdAt: ts,
                    };

                    existing.status = 'awaiting-human';
                    existing.activeNodeId = node.id;
                    existing.updatedAt = ts;

                    await persist();
                    await publishSafely(req.sessionId, existing);
                    deps.onGateWaitingPush?.({ sessionId: req.sessionId, run: cloneRun(existing), node: structuredClone(node) });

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
                if (req.decision === 'revise' && run.round >= run.maxRounds) {
                    return { error: `已达到本流程最大审校轮次上限（${run.round}/${run.maxRounds}），无法再自动打回。` };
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

                if (req.decision === 'revise' && run.round >= run.maxRounds) {
                    return {
                        response: {
                            success: false,
                            error: `已达到本流程最大审校轮次上限（${run.round}/${run.maxRounds}），无法再自动打回。`,
                        },
                    };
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
                    const nextNode = gateIdx >= 0 ? run.nodes[gateIdx + 1] : undefined;

                    if (gateKind === 'final' || !nextNode) {
                        gateNode.summary = cleanNote ? `已确认收口：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS) : '已验收通过并收口';
                        run.status = 'completed';
                        run.activeNodeId = gateNode.id;
                        run.updatedAt = ts;
                        await persist();
                        await publishSafely(req.sessionId, run);
                        return { response: { success: true, run: cloneRun(run), wokeSession: false } };
                    }

                    gateNode.summary = cleanNote ? `已拍板通过：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS) : '已拍板通过，进入下一阶段';
                    nextNode.status = 'running';
                    nextNode.startedAt = ts;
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
                    run.round = Math.min(run.maxRounds, run.round + 1);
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
                        const revNode = run.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW);
                        if (devNode) {
                            devNode.status = 'running';
                            devNode.startedAt = ts;
                            delete devNode.finishedAt;
                            delete devNode.delegatedTaskId;
                            delete devNode.delegationBatchId;
                            delete devNode.council;
                            delete devNode.output;
                            delete devNode.error;
                            devNode.summary = cleanNote
                                ? `按你的意见补改（第 ${run.round}/${run.maxRounds} 轮）：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                : `进入第 ${run.round}/${run.maxRounds} 轮补改`;
                        }
                        if (revNode && revNode.id !== devNode?.id) {
                            revNode.status = 'pending';
                            delete revNode.startedAt;
                            delete revNode.finishedAt;
                            delete revNode.delegatedTaskId;
                            delete revNode.delegationBatchId;
                            delete revNode.council;
                            delete revNode.output;
                            delete revNode.error;
                        }
                        gateNode.status = 'pending';
                        delete gateNode.startedAt;
                        delete gateNode.finishedAt;
                        delete gateNode.output;
                        delete gateNode.gate;
                        gateNode.summary = '等待补改与复审完成后再次确认';
                        run.activeNodeId = devNode?.id ?? gateNode.id;
                    } else {
                        const councilNode = run.nodes.find(n => n.id === COUNCIL_NODE_IDS.COUNCIL_PARALLEL);
                        const peerNode = councilNode ?? run.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW) ?? findFallbackNode();
                        const masterNode = run.nodes.find(n => n.id === HANDOFF_NODE_IDS.MASTER_FINAL);
                        if (peerNode) {
                            peerNode.status = 'running';
                            peerNode.startedAt = ts;
                            delete peerNode.finishedAt;
                            delete peerNode.delegatedTaskId;
                            delete peerNode.delegationBatchId;
                            delete peerNode.council;
                            delete peerNode.output;
                            delete peerNode.error;
                            peerNode.summary = councilNode
                                ? (cleanNote
                                    ? `第 ${run.round}/${run.maxRounds} 轮多视角复议：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                    : `正在启动第 ${run.round}/${run.maxRounds} 轮多视角并发盲评`)
                                : (cleanNote
                                    ? `第 ${run.round}/${run.maxRounds} 轮复审：${cleanNote}`.slice(0, WORKFLOW_NODE_SUMMARY_MAX_CHARS)
                                    : `正在进行第 ${run.round}/${run.maxRounds} 轮工程复审`);
                        }
                        if (masterNode && masterNode.id !== peerNode?.id) {
                            masterNode.status = 'pending';
                            delete masterNode.startedAt;
                            delete masterNode.finishedAt;
                            delete masterNode.delegatedTaskId;
                            delete masterNode.delegationBatchId;
                            delete masterNode.council;
                            delete masterNode.output;
                            delete masterNode.error;
                            masterNode.summary = councilNode
                                ? `等待第 ${run.round}/${run.maxRounds} 轮并发盲评封口后汇总`
                                : `等待第 ${run.round}/${run.maxRounds} 轮审校意见回传`;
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
        },

        async onDelegatedTaskEvent(info: DelegationTaskEventInfo): Promise<void> {
            // Security invariant: never expose unsealed blind-review batch member results via workflow state.
            if (info.batchId || info.suppressParentMail) return;

            await serialize(async () => {
                const parentSessionId = info.task.parentSessionId;
                const run = runs.get(parentSessionId);
                if (!run || run.status === 'stopped' || run.status === 'completed' || run.status === 'awaiting-human') return;

                const boundNode = run.nodes.find(node => node.delegatedTaskId === info.task.id);
                if (!boundNode || boundNode.contextMode === 'human-gate') return;
                if (boundNode.status === 'done' || boundNode.status === 'failed' || boundNode.status === 'skipped') return;

                const ts = now();
                let changed = false;

                if (info.status === 'starting' || info.status === 'running') {
                    if (boundNode.status !== 'running') {
                        boundNode.status = 'running';
                        boundNode.startedAt = boundNode.startedAt ?? ts;
                        changed = true;
                    }
                } else if (info.status === 'completed') {
                    const extracted = summarizeTaskOutput(info);
                    boundNode.status = 'done';
                    boundNode.finishedAt = ts;
                    if (extracted.summary) boundNode.summary = extracted.summary;
                    if (extracted.output) boundNode.output = extracted.output;
                    delete boundNode.error;
                    changed = true;
                } else if (info.status === 'failed' || info.status === 'interrupted' || info.status === 'cancelled') {
                    const extracted = summarizeTaskOutput(info);
                    boundNode.status = 'failed';
                    boundNode.finishedAt = ts;
                    if (extracted.summary) boundNode.summary = extracted.summary;
                    if (extracted.error) boundNode.error = extracted.error;
                    changed = true;
                }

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
