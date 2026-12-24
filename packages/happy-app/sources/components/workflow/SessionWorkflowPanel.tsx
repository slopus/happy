import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    findActiveWorkflowGateNode,
    GOAL_NODE_IDS,
    HANDOFF_NODE_IDS,
    hasDistinctWorkflowPhases,
    resolveWorkflowGatePhase,
    resolveWorkflowPhaseRound,
    supportedCodingAgentIds,
    WORKFLOW_MAX_NODES,
    type WorkflowGateDecision,
    type WorkflowNodeContextMode,
    type WorkflowNodeDispatchV1,
    type WorkflowNodeStatus,
    type WorkflowNodeV1,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { useMachine } from '@/sync/storage';
import { machineWorkflowInsertNode, machineWorkflowResolveGate } from '@/sync/ops';

type SupportedReviewAgentId = typeof supportedCodingAgentIds[number];

function contextBadgeLabel(mode: WorkflowNodeContextMode): string | null {
    switch (mode) {
        case 'hot-handoff':
            return t('workflow.contextHot');
        case 'isolated-blind':
            return t('workflow.contextBlind');
        case 'human-gate':
            return null;
    }
}

function dispatchAgentLabel(agent: string): string {
    const normalized = agent.trim().toLowerCase();
    if (normalized === 'codex' || normalized === 'openai' || normalized === 'gpt') return 'Codex';
    if (normalized === 'antigravity' || normalized === 'gemini') return 'Gemini';
    if (normalized === 'claude') return 'Claude';
    if (normalized === 'opencode') return 'OpenCode';
    return agent.trim() || 'Agent';
}

function pickDefaultExtraReviewAgent(nodes: WorkflowNodeV1[]): SupportedReviewAgentId {
    const lastReview = [...nodes]
        .reverse()
        .find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW || Boolean(n.insertedAt));
    const lastEngine = (lastReview?.dispatch?.agent ?? lastReview?.engine ?? '').toLowerCase();
    if (lastEngine.includes('codex')) return 'claude';
    if (lastEngine.includes('claude')) return 'antigravity';
    if (lastEngine.includes('gemini') || lastEngine.includes('antigravity')) return 'codex';
    return 'claude';
}

interface NodeRoundView {
    round: number;
    isLatest: boolean;
    status: WorkflowNodeStatus;
    summary?: string;
    output?: string;
    error?: string;
    dispatch?: WorkflowNodeDispatchV1;
    shortTag: string;
    tone: 'pass' | 'block' | 'running' | 'neutral';
}

function classifyRoundTag(input: {
    status: WorkflowNodeStatus;
    dispatch?: WorkflowNodeDispatchV1;
}): { shortTag: string; tone: 'pass' | 'block' | 'running' | 'neutral' } {
    if (input.dispatch?.verdict) {
        if (input.dispatch.verdict.passed) {
            return { shortTag: t('workflow.roundHistoryPassed'), tone: 'pass' };
        }
        return { shortTag: t('workflow.roundHistoryBlocked'), tone: 'block' };
    }
    if (input.status === 'failed') {
        return { shortTag: t('workflow.roundHistoryBlocked'), tone: 'block' };
    }
    if (input.status === 'done') {
        return { shortTag: t('workflow.roundHistoryDone'), tone: 'pass' };
    }
    if (input.status === 'skipped') {
        return { shortTag: t('workflow.roundHistorySkipped'), tone: 'neutral' };
    }
    if (input.status === 'running') {
        return { shortTag: t('workflow.roundHistoryRunning'), tone: 'running' };
    }
    return { shortTag: t('workflow.roundHistoryPending'), tone: 'neutral' };
}

function buildNodeRoundViews(node: WorkflowNodeV1): NodeRoundView[] {
    const history = node.history ?? [];
    if (history.length === 0) return [];
    const archived: NodeRoundView[] = history.map(item => {
        const { shortTag, tone } = classifyRoundTag({ status: item.status, dispatch: item.dispatch });
        return {
            round: item.round,
            isLatest: false,
            status: item.status,
            summary: item.summary,
            output: item.output,
            error: item.error,
            dispatch: item.dispatch,
            shortTag,
            tone,
        };
    });
    const latestRound = Math.max(
        node.dispatch?.round ?? 1,
        history[history.length - 1].round + 1,
    );
    const latestMeta = classifyRoundTag({ status: node.status, dispatch: node.dispatch });
    return [
        ...archived,
        {
            round: latestRound,
            isLatest: true,
            status: node.status,
            summary: node.summary,
            output: node.output,
            error: node.error,
            dispatch: node.dispatch,
            shortTag: latestMeta.shortTag,
            tone: latestMeta.tone,
        },
    ];
}

function formatDispatchTarget(dispatch: NonNullable<WorkflowNodeV1['dispatch']>): string {
    const agentLabel = dispatchAgentLabel(dispatch.agent);
    const role = dispatch.roleName?.trim();
    const target = role
        ? (role.toLowerCase().includes(agentLabel.toLowerCase()) ? role : `${agentLabel} · ${role}`)
        : agentLabel;
    const roundLabel = dispatch.maxRounds
        ? t('workflow.dispatchRound', { round: dispatch.round, maxRounds: dispatch.maxRounds })
        : t('workflow.dispatchRoundSingle', { round: dispatch.round });
    return `${target} · ${roundLabel}`;
}

function statusGlyph(status: WorkflowNodeStatus): { name: React.ComponentProps<typeof Ionicons>['name']; tone: 'done' | 'running' | 'human' | 'failed' | 'pending' } {
    switch (status) {
        case 'done':
            return { name: 'checkmark', tone: 'done' };
        case 'running':
            return { name: 'ellipse', tone: 'running' };
        case 'awaiting-human':
            return { name: 'alert', tone: 'human' };
        case 'failed':
            return { name: 'close', tone: 'failed' };
        case 'skipped':
        case 'pending':
        default:
            return { name: 'ellipse-outline', tone: 'pending' };
    }
}

function GateActionButton({
    label,
    onPress,
    disabled,
    primary,
    ghost,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    primary?: boolean;
    ghost?: boolean;
    testID: string;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onBlur={() => setFocused(false)}
            onFocus={() => setFocused(true)}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={onPress}
            style={({ pressed }) => [
                styles.actionButton,
                primary && styles.actionButtonPrimary,
                ghost && styles.actionButtonGhost,
                (pressed || hovered) && !primary && styles.actionButtonPressed,
                (pressed || hovered) && primary && styles.actionButtonPrimaryPressed,
                focused && styles.actionButtonFocused,
                disabled && styles.actionButtonDisabled,
            ]}
            testID={testID}
        >
            <Text
                numberOfLines={1}
                style={[
                    styles.actionButtonText,
                    primary && styles.actionButtonPrimaryText,
                    ghost && styles.actionButtonGhostText,
                ]}
            >
                {label}
            </Text>
        </Pressable>
    );
}

export const SessionWorkflowPanel = React.memo(function SessionWorkflowPanel({
    run,
    machineId,
    embedded = false,
    transparentBackground = false,
    onRunUpdated,
}: {
    run: WorkflowRunV1;
    machineId?: string;
    embedded?: boolean;
    transparentBackground?: boolean;
    onRunUpdated?: (nextRun: WorkflowRunV1) => void;
}) {
    const { theme } = useUnistyles();
    const machine = useMachine(machineId ?? '');
    const machineOnline = Boolean(machine?.active);

    const [localRun, setLocalRun] = React.useState<WorkflowRunV1>(run);
    const [expandedNodeId, setExpandedNodeId] = React.useState<string | null>(null);
    const [expandedLaneKey, setExpandedLaneKey] = React.useState<string | null>(null);
    const [expandedJudgeNodeId, setExpandedJudgeNodeId] = React.useState<string | null>(null);
    const [selectedRoundByNodeId, setSelectedRoundByNodeId] = React.useState<Record<string, number>>({});
    const [insertFormOpen, setInsertFormOpen] = React.useState(false);
    const [insertTitle, setInsertTitle] = React.useState('');
    const [insertEngine, setInsertEngine] = React.useState<SupportedReviewAgentId>(() => pickDefaultExtraReviewAgent(run.nodes));
    const [insertNote, setInsertNote] = React.useState('');
    const [insertError, setInsertError] = React.useState<string | null>(null);
    const [note, setNote] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);

    const mountedRef = React.useRef(true);
    const inFlightRef = React.useRef(false);
    const activeRunRef = React.useRef({ sessionId: run.sessionId, runId: run.runId });
    activeRunRef.current = { sessionId: run.sessionId, runId: run.runId };

    React.useEffect(() => () => {
        mountedRef.current = false;
    }, []);

    React.useEffect(() => {
        setLocalRun(current => {
            if (run.sessionId !== current.sessionId || run.runId !== current.runId) {
                return run;
            }
            return run.updatedAt >= current.updatedAt ? run : current;
        });
    }, [run]);

    React.useEffect(() => {
        setExpandedNodeId(null);
        setExpandedLaneKey(null);
        setExpandedJudgeNodeId(null);
        setSelectedRoundByNodeId({});
        setInsertFormOpen(false);
        setInsertTitle('');
        setInsertNote('');
        setInsertError(null);
        setInsertEngine(pickDefaultExtraReviewAgent(run.nodes));
        setError(null);
        setNote('');
    }, [run.sessionId, run.runId]);

    const activeGateNode = React.useMemo(() => findActiveWorkflowGateNode(localRun), [localRun]);
    const activeGateId = activeGateNode?.gate?.gateId;
    React.useEffect(() => {
        setError(null);
        setNote('');
    }, [activeGateId]);

    const handleResolveGate = React.useCallback(async (node: WorkflowNodeV1, decision: WorkflowGateDecision) => {
        if (!node.gate || busy || inFlightRef.current) return;
        if (!machineId || !machineOnline) {
            setError(t('workflow.machineOffline'));
            return;
        }
        const requestSessionId = localRun.sessionId;
        const requestRunId = localRun.runId;
        inFlightRef.current = true;
        setBusy(true);
        setError(null);
        try {
            const trimmed = note.trim();
            const response = await machineWorkflowResolveGate(machineId, {
                sessionId: requestSessionId,
                runId: requestRunId,
                gateId: node.gate.gateId,
                decision,
                ...(trimmed ? { note: trimmed } : {}),
            });
            if (!mountedRef.current || activeRunRef.current.sessionId !== requestSessionId) {
                return;
            }
            const returnedRun = response.run;
            if (returnedRun && returnedRun.sessionId === requestSessionId) {
                setLocalRun(current => {
                    if (current.sessionId !== requestSessionId) return current;
                    if (returnedRun.runId !== current.runId || returnedRun.updatedAt >= current.updatedAt) {
                        return returnedRun;
                    }
                    return current;
                });
                onRunUpdated?.(returnedRun);
            }
            if (!response.success) {
                setError(response.error || t('workflow.resolveFailed'));
                return;
            }
            setNote('');
            setInsertFormOpen(false);
            setInsertError(null);
        } catch (err) {
            if (!mountedRef.current || activeRunRef.current.sessionId !== requestSessionId) {
                return;
            }
            setError(err instanceof Error ? err.message : t('workflow.resolveFailed'));
        } finally {
            inFlightRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
            }
        }
    }, [busy, localRun.runId, localRun.sessionId, machineId, machineOnline, note, onRunUpdated]);

    const openInsertForm = React.useCallback(() => {
        setInsertEngine(pickDefaultExtraReviewAgent(localRun.nodes));
        setInsertError(null);
        setInsertFormOpen(true);
    }, [localRun.nodes]);

    const handleInsertReview = React.useCallback(async (afterNodeId?: string) => {
        if (busy || inFlightRef.current) return;
        if (!machineId || !machineOnline) {
            setInsertError(t('workflow.machineOffline'));
            return;
        }
        const requestSessionId = localRun.sessionId;
        const requestRunId = localRun.runId;
        const finalTitle = insertTitle.trim() || t('workflow.addReviewDefaultTitle');
        const trimmedNote = insertNote.trim();
        inFlightRef.current = true;
        setBusy(true);
        setInsertError(null);
        try {
            const response = await machineWorkflowInsertNode(machineId, {
                sessionId: requestSessionId,
                runId: requestRunId,
                title: finalTitle,
                engine: insertEngine,
                contextMode: 'isolated-blind',
                ...(afterNodeId ? { afterNodeId } : {}),
                ...(trimmedNote ? { note: trimmedNote } : {}),
            });
            if (!mountedRef.current || activeRunRef.current.sessionId !== requestSessionId) {
                return;
            }
            const returnedRun = response.run;
            if (returnedRun && returnedRun.sessionId === requestSessionId) {
                setLocalRun(current => {
                    if (current.sessionId !== requestSessionId) return current;
                    if (returnedRun.runId !== current.runId || returnedRun.updatedAt >= current.updatedAt) {
                        return returnedRun;
                    }
                    return current;
                });
                onRunUpdated?.(returnedRun);
            }
            if (!response.success) {
                setInsertError(response.error || t('workflow.addReviewFailed'));
                return;
            }
            setInsertFormOpen(false);
            setInsertTitle('');
            setInsertNote('');
            setInsertError(null);
        } catch (err) {
            if (!mountedRef.current || activeRunRef.current.sessionId !== requestSessionId) {
                return;
            }
            setInsertError(err instanceof Error ? err.message : t('workflow.addReviewFailed'));
        } finally {
            inFlightRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
            }
        }
    }, [busy, insertEngine, insertNote, insertTitle, localRun.runId, localRun.sessionId, machineId, machineOnline, onRunUpdated]);

    const headerFallbackTitle = localRun.mode === 'goal'
        ? t('workflow.goalHeaderTitle')
        : localRun.mode === 'council'
            ? t('workflow.councilHeaderTitle')
            : t('workflow.headerTitle');
    const headerSubText = localRun.mode === 'goal'
        ? t('workflow.goalHeaderSub')
        : localRun.mode === 'council'
            ? t('workflow.councilHeaderSub')
            : t('workflow.headerSub');

    const roundPillText = hasDistinctWorkflowPhases(localRun)
        ? t('workflow.roundBadgePlanDelivery', {
            planRound: resolveWorkflowPhaseRound(localRun, 'plan'),
            deliveryRound: resolveWorkflowPhaseRound(localRun, 'delivery'),
            maxRounds: localRun.maxRounds,
        })
        : t('workflow.roundBadge', { round: localRun.round, maxRounds: localRun.maxRounds });

    const devIdx = localRun.nodes.findIndex(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY);
    const finalGateIdx = localRun.nodes.findIndex(
        n => n.id === HANDOFF_NODE_IDS.GATE_FINAL || n.id === GOAL_NODE_IDS.GATE_FINAL,
    );
    const hasDeliverySlice = devIdx >= 0 && finalGateIdx > devIdx + 1;
    const deliverySlice = hasDeliverySlice ? localRun.nodes.slice(devIdx, finalGateIdx) : [];
    const showLoopZone = hasDeliverySlice && (
        deliverySlice.some(n => (n.history?.length ?? 0) > 0)
        || deliverySlice.slice(1).some(n => n.status === 'failed')
    );
    const loopIsActive = deliverySlice.some(n => n.status === 'running' || n.status === 'failed');

    const insertSlotIdx = finalGateIdx >= 0 ? finalGateIdx : localRun.nodes.length;
    const earlierNonFinalGatesApproved = localRun.nodes
        .slice(0, insertSlotIdx)
        .every(n => n.contextMode !== 'human-gate' || (n.status === 'done' && n.gate?.resolution?.decision === 'approve'));
    const reviewStageReached = activeGateNode?.gate?.kind === 'final'
        || localRun.nodes
            .slice(devIdx >= 0 ? devIdx + 1 : 0, insertSlotIdx)
            .some(n => (n.id === HANDOFF_NODE_IDS.CODE_REVIEW || Boolean(n.insertedAt)) && (n.status === 'done' || n.status === 'failed'));
    const noInsertedReviewRunning = !localRun.nodes.some(n => Boolean(n.insertedAt) && n.status === 'running');
    const canAddExtraReview = localRun.status !== 'completed'
        && localRun.status !== 'stopped'
        && localRun.nodes.length < WORKFLOW_MAX_NODES
        && !(activeGateNode && activeGateNode.gate?.kind !== 'final')
        && earlierNonFinalGatesApproved
        && reviewStageReached
        && noInsertedReviewRunning;
    const insertAfterNodeId = (() => {
        for (let i = insertSlotIdx - 1; i >= 0; i--) {
            if (localRun.nodes[i].contextMode !== 'human-gate') {
                return localRun.nodes[i].id;
            }
        }
        return undefined;
    })();

    const renderInsertSlot = () => {
        if (!canAddExtraReview) return null;
        if (!insertFormOpen) {
            return (
                <View style={styles.insertSlotWrap} testID="workflow-add-review-slot">
                    <View style={[styles.connectorLine, { backgroundColor: theme.colors.divider }]} />
                    <Pressable
                        accessibilityLabel={t('workflow.addReviewTriggerHint')}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={openInsertForm}
                        style={({ pressed }) => [
                            styles.insertTriggerButton,
                            pressed && styles.nodePressed,
                            busy && styles.actionButtonDisabled,
                        ]}
                        testID="workflow-add-review-trigger"
                    >
                        <Text numberOfLines={1} style={styles.insertTriggerText}>
                            {t('workflow.addReviewTriggerHint')}
                        </Text>
                    </Pressable>
                    <View style={[styles.connectorLine, { backgroundColor: theme.colors.divider }]} />
                </View>
            );
        }

        return (
            <View style={styles.insertFormWrap}>
                <View style={styles.connectorWrap}>
                    <View style={[styles.connectorLine, { backgroundColor: theme.colors.textLink ?? theme.colors.accent }]} />
                </View>
                <View style={styles.insertFormCard} testID="workflow-add-review-form">
                    <View style={styles.insertFormHeader}>
                        <Text style={styles.insertFormTitle}>{t('workflow.addReviewFormTitle')}</Text>
                        <Text style={styles.insertFormSub}>{t('workflow.addReviewFormSub')}</Text>
                    </View>
                    <TextInput
                        accessibilityLabel={t('workflow.addReviewTitlePlaceholder')}
                        editable={!busy}
                        maxLength={120}
                        onChangeText={setInsertTitle}
                        placeholder={t('workflow.addReviewTitlePlaceholder')}
                        placeholderTextColor={theme.colors.input?.placeholder ?? theme.colors.textSecondary}
                        style={styles.gateInput}
                        testID="workflow-add-review-title-input"
                        value={insertTitle}
                    />
                    <View style={styles.insertEngineRow}>
                        <Text style={styles.insertEngineLabel}>{t('workflow.addReviewEngineLabel')}</Text>
                        <View style={styles.insertEngineChips}>
                            {supportedCodingAgentIds.map(agentId => {
                                const selected = insertEngine === agentId;
                                return (
                                    <Pressable
                                        key={agentId}
                                        accessibilityLabel={dispatchAgentLabel(agentId)}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected }}
                                        disabled={busy}
                                        onPress={() => setInsertEngine(agentId)}
                                        style={({ pressed }) => [
                                            styles.engineChip,
                                            selected && styles.engineChipSelected,
                                            pressed && !selected && styles.nodePressed,
                                        ]}
                                        testID={`workflow-add-review-engine-${agentId}`}
                                    >
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.engineChipText,
                                                selected && { color: theme.colors.textLink ?? theme.colors.accent },
                                            ]}
                                        >
                                            {dispatchAgentLabel(agentId)}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>
                    <TextInput
                        accessibilityLabel={t('workflow.addReviewNotePlaceholder')}
                        editable={!busy}
                        maxLength={2000}
                        onChangeText={setInsertNote}
                        placeholder={t('workflow.addReviewNotePlaceholder')}
                        placeholderTextColor={theme.colors.input?.placeholder ?? theme.colors.textSecondary}
                        style={styles.gateInput}
                        testID="workflow-add-review-note-input"
                        value={insertNote}
                    />
                    {insertError ? (
                        <Text accessibilityRole="alert" style={styles.gateError} testID="workflow-add-review-error">
                            {insertError}
                        </Text>
                    ) : null}
                    <View style={styles.gateActions}>
                        <GateActionButton
                            disabled={busy}
                            label={t('workflow.addReviewSubmit')}
                            onPress={() => { void handleInsertReview(insertAfterNodeId); }}
                            primary
                            testID="workflow-add-review-submit"
                        />
                        <GateActionButton
                            disabled={busy}
                            ghost
                            label={t('workflow.addReviewCancel')}
                            onPress={() => {
                                setInsertFormOpen(false);
                                setInsertError(null);
                            }}
                            testID="workflow-add-review-cancel"
                        />
                    </View>
                </View>
                <View style={styles.connectorWrap}>
                    <View style={[styles.connectorLine, { backgroundColor: theme.colors.divider }]} />
                </View>
            </View>
        );
    };

    const renderNodeCard = (node: WorkflowNodeV1) => {
        const roundViews = buildNodeRoundViews(node);
        const selectedRoundNum = selectedRoundByNodeId[node.id];
        const activeRoundView = roundViews.length > 0
            ? (roundViews.find(rv => rv.round === selectedRoundNum) ?? roundViews[roundViews.length - 1])
            : undefined;
        const viewingArchivedRound = Boolean(activeRoundView && !activeRoundView.isLatest);

        const effectiveStatus = activeRoundView ? activeRoundView.status : node.status;
        const effectiveSummary = activeRoundView ? activeRoundView.summary : node.summary;
        const effectiveOutput = activeRoundView ? activeRoundView.output : node.output;
        const effectiveError = activeRoundView ? activeRoundView.error : node.error;
        const effectiveDispatch = activeRoundView ? activeRoundView.dispatch : node.dispatch;

        const glyph = statusGlyph(effectiveStatus);
        const isGateWaiting = node.status === 'awaiting-human' && Boolean(node.gate && !node.gate.resolution);
        const hasCouncil = Boolean(node.council && node.council.lanes.length > 0);
        const isGoalTaskNode = Boolean(node.goalTaskId);
        const canToggleNode = !isGateWaiting && (!hasCouncil || Boolean(effectiveOutput));
        const isExpanded = (expandedNodeId === node.id && canToggleNode) || viewingArchivedRound;
        const badgeLabel = isGoalTaskNode
            ? ((node.goalRolloverCount ?? 0) > 0
                ? t('workflow.contextFileMemoryCount', { count: node.goalRolloverCount! })
                : t('workflow.contextFileMemory'))
            : hasCouncil
                ? t('workflow.contextCouncil', { count: node.council!.lanes.length })
                : contextBadgeLabel(node.contextMode);

        const gatePhase = resolveWorkflowGatePhase(node.gate?.kind);
        const gatePhaseRound = resolveWorkflowPhaseRound(localRun, gatePhase);
        const canRevise = gatePhaseRound < localRun.maxRounds;

        const statusColor = glyph.tone === 'done'
            ? (theme.colors.success ?? theme.colors.text)
            : glyph.tone === 'running'
                ? (theme.colors.textLink ?? theme.colors.accent)
                : glyph.tone === 'human'
                    ? (theme.colors.box?.warning?.text ?? theme.colors.text)
                    : glyph.tone === 'failed'
                        ? (theme.colors.textDestructive ?? theme.colors.text)
                        : theme.colors.textSecondary;

        const toggleExpand = () => {
            if (!canToggleNode) return;
            if (viewingArchivedRound) {
                setSelectedRoundByNodeId(prev => {
                    const next = { ...prev };
                    delete next[node.id];
                    return next;
                });
                return;
            }
            setExpandedNodeId(current => (current === node.id ? null : node.id));
        };

        return (
            <View
                style={[
                    styles.nodeCard,
                    effectiveStatus === 'pending' && styles.nodeCardPending,
                    effectiveStatus === 'running' && styles.nodeCardRunning,
                    isGateWaiting && styles.nodeCardGate,
                    effectiveStatus === 'failed' && styles.nodeCardFailed,
                    isExpanded && !viewingArchivedRound && styles.nodeCardSelected,
                ]}
                testID={`workflow-node-${node.id}`}
            >
                <Pressable
                    accessibilityLabel={node.title}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isExpanded }}
                    disabled={!canToggleNode}
                    onPress={toggleExpand}
                    style={({ pressed }) => [
                        styles.nodeHeaderPressable,
                        canToggleNode && pressed && styles.nodePressed,
                    ]}
                    testID={`workflow-node-toggle-${node.id}`}
                >
                    <View style={styles.nodeTopRow}>
                        <View style={styles.nodeTitleGroup}>
                            <View style={[styles.statusBadge, { borderColor: statusColor }]}>
                                {effectiveStatus === 'running' ? (
                                    <ActivityIndicator color={statusColor} size="small" />
                                ) : (
                                    <Ionicons color={statusColor} name={glyph.name} size={11} />
                                )}
                            </View>
                            <Text numberOfLines={1} style={styles.nodeTitle}>
                                {node.title}
                            </Text>
                        </View>
                        <View style={styles.tagCluster}>
                            {node.insertedAt !== undefined ? (
                                <View style={styles.ctxTagInserted} testID={`workflow-node-inserted-${node.id}`}>
                                    <Text numberOfLines={1} style={[styles.ctxTagText, { color: theme.colors.textLink ?? theme.colors.accent }]}>
                                        {t('workflow.insertedBadge')}
                                    </Text>
                                </View>
                            ) : null}
                            {badgeLabel ? (
                                <View
                                    style={[
                                        styles.ctxTag,
                                        isGoalTaskNode
                                            ? styles.ctxTagMemory
                                            : node.contextMode === 'isolated-blind' && styles.ctxTagBlind,
                                    ]}
                                    testID={`workflow-node-badge-${node.id}`}
                                >
                                    <Text
                                        numberOfLines={1}
                                        style={[
                                            styles.ctxTagText,
                                            isGoalTaskNode
                                                ? { color: theme.colors.success ?? theme.colors.text }
                                                : node.contextMode === 'hot-handoff' && { color: theme.colors.textLink ?? theme.colors.accent },
                                        ]}
                                    >
                                        {badgeLabel}
                                    </Text>
                                </View>
                            ) : null}
                        </View>
                    </View>
                    {effectiveSummary ? (
                        <Text
                            numberOfLines={isGateWaiting || isExpanded ? 3 : 1}
                            style={styles.nodeSummary}
                        >
                            {effectiveSummary}
                        </Text>
                    ) : null}
                    {effectiveError ? (
                        <Text numberOfLines={3} style={styles.nodeError}>
                            {effectiveError}
                        </Text>
                    ) : null}
                </Pressable>

                {effectiveDispatch ? (() => {
                    const dispatch = effectiveDispatch;
                    const isHandoff = dispatch.channel === 'handoff-context';
                    const channelLabel = isHandoff
                        ? t('workflow.dispatchHandoff')
                        : t('workflow.dispatchMailbox');
                    const targetLabel = formatDispatchTarget(dispatch);
                    let statusLabel: string;
                    let statusTone: 'pass' | 'block' | 'waiting' | 'neutral';
                    if (dispatch.verdict) {
                        if (dispatch.verdict.passed) {
                            statusLabel = t('workflow.dispatchVerdictPass', {
                                p0: dispatch.verdict.p0,
                                p1: dispatch.verdict.p1,
                                p2: dispatch.verdict.p2,
                            });
                            statusTone = 'pass';
                        } else if (dispatch.verdict.p0 > 0 || dispatch.verdict.p1 > 0) {
                            statusLabel = t('workflow.dispatchVerdictBlock', {
                                p0: dispatch.verdict.p0,
                                p1: dispatch.verdict.p1,
                            });
                            statusTone = 'block';
                        } else if (dispatch.verdict.awaitingDecision || dispatch.awaitingDecision) {
                            statusLabel = t('workflow.dispatchAwaitingDecision');
                            statusTone = 'block';
                        } else {
                            statusLabel = t('workflow.dispatchVerdictBlockGeneric');
                            statusTone = 'block';
                        }
                    } else if (dispatch.awaitingDecision) {
                        statusLabel = t('workflow.dispatchAwaitingDecision');
                        statusTone = 'block';
                    } else if (dispatch.status === 'completed' && effectiveStatus === 'failed') {
                        statusLabel = t('workflow.dispatchVerdictBlockGeneric');
                        statusTone = 'block';
                    } else if (dispatch.status === 'completed') {
                        statusLabel = t('workflow.dispatchReturned');
                        statusTone = 'pass';
                    } else if (dispatch.status === 'waiting-for-input') {
                        statusLabel = t('workflow.dispatchWaitingInput');
                        statusTone = 'waiting';
                    } else if (dispatch.status === 'cancelled') {
                        statusLabel = t('workflow.dispatchCancelled');
                        statusTone = 'neutral';
                    } else if (dispatch.status === 'failed' || dispatch.status === 'interrupted') {
                        statusLabel = t('workflow.dispatchFailed');
                        statusTone = 'block';
                    } else {
                        statusLabel = t('workflow.dispatchWaiting');
                        statusTone = 'waiting';
                    }

                    const verdictPillStyle = statusTone === 'pass'
                        ? styles.dispatchStatusPass
                        : statusTone === 'block'
                            ? styles.dispatchStatusBlock
                            : statusTone === 'waiting'
                                ? styles.dispatchStatusWaiting
                                : styles.dispatchStatusNeutral;
                    const verdictTextColor = statusTone === 'pass'
                        ? (theme.colors.success ?? theme.colors.text)
                        : statusTone === 'block'
                            ? (theme.colors.textDestructive ?? theme.colors.text)
                            : statusTone === 'waiting'
                                ? (theme.colors.box?.warning?.text ?? theme.colors.textSecondary)
                                : theme.colors.textSecondary;

                    return (
                        <View style={styles.dispatchWrap} testID={`workflow-dispatch-${node.id}`}>
                            <View
                                style={[
                                    styles.dispatchBar,
                                    isHandoff ? styles.dispatchBarHandoff : styles.dispatchBarMailbox,
                                ]}
                            >
                                <View style={styles.dispatchLeft}>
                                    <View
                                        style={[
                                            styles.dispatchChip,
                                            isHandoff ? styles.dispatchChipHandoff : styles.dispatchChipMailbox,
                                        ]}
                                        testID={`workflow-dispatch-channel-${node.id}`}
                                    >
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.dispatchChipText,
                                                isHandoff
                                                    ? { color: theme.colors.textLink ?? theme.colors.accent }
                                                    : { color: theme.colors.textSecondary },
                                            ]}
                                        >
                                            {channelLabel}
                                        </Text>
                                    </View>
                                    <Text numberOfLines={1} style={styles.dispatchTarget}>
                                        {targetLabel}
                                    </Text>
                                </View>
                                <View
                                    style={[styles.dispatchStatusPill, verdictPillStyle]}
                                    testID={`workflow-dispatch-verdict-${node.id}`}
                                >
                                    <Text
                                        numberOfLines={1}
                                        style={[styles.dispatchStatusText, { color: verdictTextColor }]}
                                    >
                                        {statusLabel}
                                    </Text>
                                </View>
                            </View>
                        </View>
                    );
                })() : null}

                {roundViews.length > 0 ? (
                    <View style={styles.historyWrap} testID={`workflow-node-history-${node.id}`}>
                        <Text style={styles.historyLabel}>{t('workflow.roundHistoryLabel')}</Text>
                        <View style={styles.historyPills}>
                            {roundViews.map(rv => {
                                const isActiveTab = activeRoundView?.round === rv.round;
                                const dotColor = rv.tone === 'pass'
                                    ? (theme.colors.success ?? theme.colors.text)
                                    : rv.tone === 'block'
                                        ? (theme.colors.textDestructive ?? theme.colors.text)
                                        : rv.tone === 'running'
                                            ? (theme.colors.textLink ?? theme.colors.accent)
                                            : theme.colors.textSecondary;
                                return (
                                    <Pressable
                                        key={rv.round}
                                        accessibilityLabel={t('workflow.roundHistoryTab', { round: rv.round, tag: rv.shortTag })}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: isActiveTab }}
                                        onPress={() => {
                                            setSelectedRoundByNodeId(prev => {
                                                if (rv.isLatest) {
                                                    if (!(node.id in prev)) return prev;
                                                    const next = { ...prev };
                                                    delete next[node.id];
                                                    return next;
                                                }
                                                return { ...prev, [node.id]: rv.round };
                                            });
                                        }}
                                        style={({ pressed }) => [
                                            styles.historyPill,
                                            isActiveTab && styles.historyPillActive,
                                            pressed && !isActiveTab && styles.nodePressed,
                                        ]}
                                        testID={`workflow-node-round-${node.id}-${rv.round}`}
                                    >
                                        <View style={[styles.historyDot, { backgroundColor: dotColor }]} />
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.historyPillText,
                                                isActiveTab && { color: theme.colors.textLink ?? theme.colors.accent },
                                            ]}
                                        >
                                            {t('workflow.roundHistoryTab', { round: rv.round, tag: rv.shortTag })}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>
                ) : null}

                {!viewingArchivedRound && hasCouncil && node.council ? (() => {
                    const council = node.council!;
                    const sealedCount = council.lanes.filter(l => l.includedInSeal).length;
                    const sealUnlocked = council.sealed && sealedCount > 0;
                    const batchCancelled = council.batchStatus === 'cancelled';
                    const batchFailedWithoutSeal = council.batchStatus === 'failed' && sealedCount === 0;
                    const bannerIcon: React.ComponentProps<typeof Ionicons>['name'] = sealUnlocked
                        ? 'checkmark-circle-outline'
                        : batchCancelled
                            ? 'close-circle-outline'
                            : batchFailedWithoutSeal
                                ? 'alert-circle-outline'
                                : 'lock-closed-outline';
                    const bannerColor = sealUnlocked
                        ? (theme.colors.success ?? theme.colors.text)
                        : batchFailedWithoutSeal
                            ? (theme.colors.textDestructive ?? theme.colors.text)
                            : theme.colors.textSecondary;
                    const bannerText = sealUnlocked
                        ? t('workflow.councilSealUnlocked', { count: sealedCount })
                        : batchCancelled
                            ? t('workflow.councilSealCancelled')
                            : batchFailedWithoutSeal
                                ? t('workflow.councilSealFailed')
                                : t('workflow.councilSealLocked');

                    return (
                    <View style={styles.councilWrap} testID={`workflow-council-${node.id}`}>
                        <View
                            style={[
                                styles.sealBanner,
                                sealUnlocked && styles.sealBannerUnlocked,
                                batchFailedWithoutSeal && styles.sealBannerFailed,
                            ]}
                            testID={`workflow-council-seal-${node.id}`}
                        >
                            <Ionicons
                                color={bannerColor}
                                name={bannerIcon}
                                size={12}
                            />
                            <Text
                                numberOfLines={2}
                                style={[
                                    styles.sealBannerText,
                                    (sealUnlocked || batchFailedWithoutSeal) && { color: bannerColor },
                                ]}
                            >
                                {bannerText}
                            </Text>
                        </View>

                        {council.lanes.map(lane => {
                            const laneKey = `${node.id}:${council.batchId}:${lane.slotId}`;
                            const laneExpanded = expandedLaneKey === laneKey;
                            const isSealed = council.sealed;
                            const laneRevealed = isSealed && Boolean(lane.includedInSeal);
                            const laneOutput = laneRevealed ? lane.output : undefined;
                            const isLaneErrorStatus = lane.status === 'failed' || lane.status === 'timed-out' || lane.status === 'cancelled';
                            const laneStatusText = lane.status === 'completed'
                                ? (laneRevealed
                                    ? t('workflow.councilLaneDone')
                                    : isSealed
                                        ? t('workflow.councilLaneExcluded')
                                        : t('workflow.councilLaneLocked'))
                                : lane.status === 'timed-out'
                                    ? t('workflow.councilLaneTimedOut')
                                    : lane.status === 'cancelled'
                                        ? t('workflow.councilLaneCancelled')
                                        : lane.status === 'failed'
                                            ? t('workflow.councilLaneFailed')
                                            : t('workflow.councilLaneRunning');
                            const laneDotColor = lane.status === 'completed'
                                ? (laneRevealed
                                    ? (theme.colors.success ?? theme.colors.text)
                                    : (theme.colors.box?.warning?.text ?? theme.colors.textSecondary))
                                : lane.status === 'failed' || lane.status === 'timed-out'
                                    ? (theme.colors.textDestructive ?? theme.colors.text)
                                    : lane.status === 'cancelled'
                                        ? theme.colors.textSecondary
                                        : (theme.colors.textLink ?? theme.colors.accent);

                            return (
                                <View
                                    key={lane.slotId}
                                    style={[styles.laneCard, laneExpanded && styles.laneCardExpanded]}
                                >
                                    <Pressable
                                        accessibilityLabel={lane.label}
                                        accessibilityRole="button"
                                        accessibilityState={{ expanded: laneExpanded }}
                                        onPress={() => setExpandedLaneKey(curr => (curr === laneKey ? null : laneKey))}
                                        style={({ pressed }) => [
                                            styles.laneRow,
                                            pressed && styles.nodePressed,
                                        ]}
                                        testID={`workflow-council-lane-${lane.slotId}`}
                                    >
                                        <View style={styles.laneLeft}>
                                            <View style={[styles.laneDot, { backgroundColor: laneDotColor }]} />
                                            <Text numberOfLines={1} style={styles.laneName}>
                                                {lane.label}
                                            </Text>
                                        </View>
                                        <Text
                                            numberOfLines={1}
                                            style={[styles.laneStatus, { color: laneDotColor }]}
                                        >
                                            {laneStatusText}
                                        </Text>
                                    </Pressable>

                                    {laneExpanded ? (
                                        !isSealed ? (
                                            <View
                                                style={styles.laneLockedBox}
                                                testID={`workflow-council-lane-locked-${lane.slotId}`}
                                            >
                                                <Text
                                                    style={isLaneErrorStatus && lane.status !== 'cancelled' ? styles.laneErrorText : styles.laneLockedText}
                                                >
                                                    {isLaneErrorStatus
                                                        ? (lane.error || laneStatusText)
                                                        : lane.status === 'completed'
                                                            ? t('workflow.councilLaneLockedTip')
                                                            : t('workflow.councilLaneRunningTip')}
                                                </Text>
                                            </View>
                                        ) : (laneOutput || lane.error) ? (
                                            <View
                                                style={styles.laneOutputBox}
                                                testID={`workflow-council-lane-output-${lane.slotId}`}
                                            >
                                                <Text
                                                    selectable
                                                    style={lane.error && !laneOutput ? styles.laneErrorText : styles.outputText}
                                                >
                                                    {laneOutput ?? lane.error}
                                                </Text>
                                            </View>
                                        ) : !lane.includedInSeal ? (
                                            <View
                                                style={styles.laneLockedBox}
                                                testID={`workflow-council-lane-locked-${lane.slotId}`}
                                            >
                                                <Text style={styles.laneLockedText}>
                                                    {laneStatusText}
                                                </Text>
                                            </View>
                                        ) : null
                                    ) : null}
                                </View>
                            );
                        })}

                        {council.judge ? (() => {
                            const judge = council.judge!;
                            const judgeKey = `${node.id}:${council.batchId}`;
                            const judgeExpanded = expandedJudgeNodeId === judgeKey;
                            const judgeDone = judge.status === 'completed';
                            const judgeFailed = judge.status === 'failed' || judge.status === 'cancelled' || judge.status === 'interrupted';
                            // UI defense-in-depth: never render judge synthesis unless batch is sealed and judge completed.
                            const judgeOutput = council.sealed && judgeDone ? judge.output : undefined;
                            const judgeError = judgeFailed ? judge.error : undefined;
                            const hasJudgeDetail = Boolean(judgeOutput || judgeError);
                            const judgeColor = judgeDone
                                ? (theme.colors.success ?? theme.colors.text)
                                : judgeFailed
                                    ? (theme.colors.textDestructive ?? theme.colors.text)
                                    : (theme.colors.box?.warning?.text ?? theme.colors.textSecondary);
                            const judgeStatusLabel = judgeDone
                                ? t('workflow.councilJudgeDone')
                                : judgeFailed
                                    ? t('workflow.councilJudgeFailed')
                                    : t('workflow.councilJudgeRunning');

                            return (
                                <View style={styles.judgeCard}>
                                    <Pressable
                                        accessibilityLabel={t('workflow.councilJudgeTitle', { label: judge.label })}
                                        accessibilityRole="button"
                                        accessibilityState={{ expanded: judgeExpanded }}
                                        disabled={!hasJudgeDetail}
                                        onPress={() => setExpandedJudgeNodeId(curr => (curr === judgeKey ? null : judgeKey))}
                                        style={({ pressed }) => [
                                            styles.laneRow,
                                            hasJudgeDetail && pressed && styles.nodePressed,
                                        ]}
                                        testID={`workflow-council-judge-${node.id}`}
                                    >
                                        <View style={styles.laneLeft}>
                                            <View style={[styles.laneDot, { backgroundColor: judgeColor }]} />
                                            <Text numberOfLines={1} style={styles.laneName}>
                                                {t('workflow.councilJudgeTitle', { label: judge.label })}
                                            </Text>
                                        </View>
                                        <Text numberOfLines={1} style={[styles.laneStatus, { color: judgeColor }]}>
                                            {judgeStatusLabel}
                                        </Text>
                                    </Pressable>
                                    {judgeExpanded && hasJudgeDetail ? (
                                        <View
                                            style={styles.laneOutputBox}
                                            testID={`workflow-council-judge-output-${node.id}`}
                                        >
                                            <Text
                                                selectable
                                                style={judgeError && !judgeOutput ? styles.laneErrorText : styles.outputText}
                                            >
                                                {judgeOutput ?? judgeError}
                                            </Text>
                                        </View>
                                    ) : null}
                                </View>
                            );
                        })() : null}
                    </View>
                    );
                })() : null}

                {isExpanded && effectiveOutput ? (
                    <View style={styles.outputBox} testID={`workflow-node-output-${node.id}`}>
                        {activeRoundView ? (
                            <Text style={styles.outputRoundTag}>
                                {t('workflow.roundHistoryTab', {
                                    round: activeRoundView.round,
                                    tag: activeRoundView.isLatest ? t('workflow.roundHistoryLatest') : t('workflow.roundHistoryPast'),
                                })}
                            </Text>
                        ) : null}
                        <Text selectable style={styles.outputText}>
                            {effectiveOutput}
                        </Text>
                    </View>
                ) : null}

                {isGateWaiting && node.gate ? (
                    <View style={styles.gateSection} testID={`workflow-gate-${node.id}`}>
                        <Text style={styles.gatePrompt}>
                            {node.gate.prompt}
                        </Text>
                        <TextInput
                            accessibilityLabel={t('workflow.gateNotePlaceholder')}
                            editable={!busy}
                            maxLength={2000}
                            onChangeText={setNote}
                            placeholder={t('workflow.gateNotePlaceholder')}
                            placeholderTextColor={theme.colors.input?.placeholder ?? theme.colors.textSecondary}
                            style={styles.gateInput}
                            testID="workflow-gate-note-input"
                            value={note}
                        />
                        {!canRevise ? (
                            <Text style={styles.gateHint}>
                                {hasDistinctWorkflowPhases(localRun)
                                    ? t('workflow.reviseLimitReachedPhase', { maxRounds: localRun.maxRounds })
                                    : t('workflow.reviseLimitReached', { maxRounds: localRun.maxRounds })}
                            </Text>
                        ) : null}
                        {error ? (
                            <Text accessibilityRole="alert" style={styles.gateError} testID="workflow-gate-error">
                                {error}
                            </Text>
                        ) : null}
                        <View style={styles.gateActions}>
                            <GateActionButton
                                disabled={busy}
                                label={node.gate.kind === 'final' ? t('workflow.approveFinal') : t('workflow.approvePlan')}
                                onPress={() => { void handleResolveGate(node, 'approve'); }}
                                primary
                                testID="workflow-gate-approve"
                            />
                            <GateActionButton
                                disabled={busy || !canRevise}
                                label={t('workflow.revise', { round: gatePhaseRound, maxRounds: localRun.maxRounds })}
                                onPress={() => { void handleResolveGate(node, 'revise'); }}
                                testID="workflow-gate-revise"
                            />
                            {node.gate.kind === 'final' && canAddExtraReview && !insertFormOpen ? (
                                <GateActionButton
                                    disabled={busy}
                                    ghost
                                    label={t('workflow.addReviewTrigger')}
                                    onPress={openInsertForm}
                                    testID="workflow-gate-add-review"
                                />
                            ) : null}
                            <GateActionButton
                                disabled={busy}
                                ghost
                                label={t('workflow.stopHere')}
                                onPress={() => { void handleResolveGate(node, 'stop'); }}
                                testID="workflow-gate-stop"
                            />
                        </View>
                    </View>
                ) : null}
            </View>
        );
    };

    const connectorColorFor = (node: WorkflowNodeV1) => (
        node.status === 'done'
            ? (theme.colors.success ?? theme.colors.text)
            : node.status === 'awaiting-human' || node.status === 'running'
                ? (theme.colors.box?.warning?.border ?? theme.colors.divider)
                : theme.colors.divider
    );

    const renderFlatSlice = (nodes: WorkflowNodeV1[], startIdx: number, includeLeadingConnector: boolean) => (
        nodes.map((node, offset) => {
            const absoluteIdx = startIdx + offset;
            const showConnector = includeLeadingConnector || offset > 0;
            const renderSlotBefore = !showLoopZone && canAddExtraReview && absoluteIdx === insertSlotIdx;
            return (
                <React.Fragment key={node.id}>
                    {renderSlotBefore ? (
                        renderInsertSlot()
                    ) : showConnector ? (
                        <View style={styles.connectorWrap}>
                            <View style={[styles.connectorLine, { backgroundColor: connectorColorFor(node) }]} />
                        </View>
                    ) : null}
                    {renderNodeCard(node)}
                </React.Fragment>
            );
        })
    );

    const content = (
        <View style={styles.content} testID="session-workflow-panel">
            <View style={styles.summaryHeader}>
                <View style={styles.summaryCopy}>
                    <Text numberOfLines={1} style={styles.summaryTitle}>
                        {localRun.title || headerFallbackTitle}
                    </Text>
                    <Text numberOfLines={1} style={styles.summarySub} testID="workflow-header-sub">
                        {headerSubText}
                    </Text>
                </View>
                <View style={styles.roundPill} testID="workflow-round-pill">
                    <Text numberOfLines={1} style={styles.roundPillText}>
                        {roundPillText}
                    </Text>
                </View>
            </View>

            <View style={styles.flowList}>
                {showLoopZone ? (
                    <>
                        {renderFlatSlice(localRun.nodes.slice(0, devIdx), 0, false)}
                        {devIdx > 0 ? (
                            <View style={styles.connectorWrap}>
                                <View style={[styles.connectorLine, { backgroundColor: connectorColorFor(localRun.nodes[devIdx]) }]} />
                            </View>
                        ) : null}
                        <View style={styles.loopZone} testID="workflow-loop-zone">
                            <View style={[styles.loopRail, loopIsActive && styles.loopRailActive]} />
                            <View style={styles.loopContent}>
                                <View
                                    style={[styles.loopBanner, loopIsActive && styles.loopBannerActive]}
                                    testID="workflow-loop-banner"
                                >
                                    <Text
                                        numberOfLines={2}
                                        style={[
                                            styles.loopBannerText,
                                            {
                                                color: loopIsActive
                                                    ? (theme.colors.textDestructive ?? theme.colors.text)
                                                    : (theme.colors.textLink ?? theme.colors.accent),
                                            },
                                        ]}
                                    >
                                        {loopIsActive ? t('workflow.loopActiveBanner') : t('workflow.loopCompletedBanner')}
                                    </Text>
                                </View>
                                {deliverySlice.map((node, offset) => (
                                    <React.Fragment key={node.id}>
                                        {offset > 0 ? (
                                            <View style={styles.connectorWrap}>
                                                <View style={[styles.connectorLine, { backgroundColor: connectorColorFor(node) }]} />
                                            </View>
                                        ) : null}
                                        {renderNodeCard(node)}
                                    </React.Fragment>
                                ))}
                            </View>
                        </View>
                        {canAddExtraReview ? renderInsertSlot() : (
                            finalGateIdx < localRun.nodes.length ? (
                                <View style={styles.connectorWrap}>
                                    <View style={[styles.connectorLine, { backgroundColor: connectorColorFor(localRun.nodes[finalGateIdx]) }]} />
                                </View>
                            ) : null
                        )}
                        {renderFlatSlice(localRun.nodes.slice(finalGateIdx), finalGateIdx, false)}
                    </>
                ) : (
                    <>
                        {renderFlatSlice(localRun.nodes, 0, false)}
                        {canAddExtraReview && insertSlotIdx === localRun.nodes.length ? renderInsertSlot() : null}
                    </>
                )}
            </View>
        </View>
    );

    if (embedded) {
        return <View style={styles.embeddedRoot}>{content}</View>;
    }

    return (
        <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={[styles.scroll, transparentBackground && styles.transparentBg]}
            testID="session-workflow-scroll"
        >
            {content}
        </ScrollView>
    );
});

const styles = StyleSheet.create(theme => ({
    scroll: {
        flex: 1,
        minHeight: 0,
        backgroundColor: theme.colors.surface,
    },
    transparentBg: {
        backgroundColor: 'transparent',
    },
    scrollContent: {
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 24,
    },
    embeddedRoot: {
        marginBottom: 12,
    },
    content: {
        gap: 10,
    },
    summaryHeader: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    summaryCopy: {
        flex: 1,
        minWidth: 140,
        gap: 2,
    },
    summaryTitle: {
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    summarySub: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    roundPill: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    roundPillText: {
        fontSize: 11,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    flowList: {
        gap: 0,
    },
    connectorWrap: {
        height: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    connectorLine: {
        width: 1.5,
        height: 10,
    },
    nodeCard: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
    },
    nodeCardPending: {
        opacity: 0.72,
    },
    nodeCardRunning: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceHigh,
    },
    nodeCardGate: {
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh,
    },
    nodeCardFailed: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.error?.background ?? theme.colors.surfaceHigh,
    },
    nodeCardSelected: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
    },
    nodeHeaderPressable: {
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 4,
    },
    nodePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    nodeTopRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    nodeTitleGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flex: 1,
        minWidth: 130,
    },
    statusBadge: {
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    nodeTitle: {
        fontSize: 12.5,
        lineHeight: 17,
        color: theme.colors.text,
        flex: 1,
        ...Typography.default('semiBold'),
    },
    ctxTag: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        flexShrink: 0,
    },
    ctxTagBlind: {
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
    },
    ctxTagMemory: {
        borderColor: theme.colors.success ?? theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    ctxTagText: {
        fontSize: 10,
        lineHeight: 13,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    dispatchWrap: {
        paddingHorizontal: 10,
        paddingBottom: 8,
    },
    dispatchBar: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    dispatchBarHandoff: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
    },
    dispatchBarMailbox: {
        borderStyle: 'dashed',
        borderColor: theme.colors.divider,
    },
    dispatchLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 1,
        minWidth: 0,
        maxWidth: '100%',
    },
    dispatchChip: {
        paddingHorizontal: 5,
        paddingVertical: 2,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        flexShrink: 0,
    },
    dispatchChipHandoff: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surface,
    },
    dispatchChipMailbox: {
        borderStyle: 'dashed',
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    dispatchChipText: {
        fontSize: 10,
        lineHeight: 13,
        ...Typography.default('semiBold'),
    },
    dispatchTarget: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.text,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    dispatchStatusPill: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 0,
    },
    dispatchStatusPass: {
        borderColor: theme.colors.success ?? theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    dispatchStatusBlock: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.textDestructive ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.error?.background ?? theme.colors.surface,
    },
    dispatchStatusWaiting: {
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surface,
    },
    dispatchStatusNeutral: {
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    dispatchStatusText: {
        fontSize: 10,
        lineHeight: 13,
        ...Typography.default('semiBold'),
    },
    nodeSummary: {
        paddingLeft: 25,
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    nodeError: {
        paddingLeft: 25,
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textDestructive ?? theme.colors.text,
        ...Typography.default(),
    },
    outputBox: {
        marginHorizontal: 10,
        marginBottom: 9,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    outputText: {
        fontSize: 11.5,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default(),
    },
    councilWrap: {
        paddingHorizontal: 10,
        paddingBottom: 9,
        gap: 6,
    },
    sealBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    sealBannerUnlocked: {
        borderStyle: 'solid',
        borderColor: theme.colors.success ?? theme.colors.divider,
    },
    sealBannerFailed: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.textDestructive ?? theme.colors.divider,
    },
    laneErrorText: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textDestructive ?? theme.colors.text,
        ...Typography.default(),
    },
    sealBannerText: {
        flex: 1,
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    laneCard: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        overflow: 'hidden',
    },
    laneCardExpanded: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surface,
    },
    judgeCard: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh,
        overflow: 'hidden',
    },
    laneRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 8,
        paddingVertical: 7,
    },
    laneLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        minWidth: 0,
    },
    laneDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        flexShrink: 0,
    },
    laneName: {
        flex: 1,
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    laneStatus: {
        fontSize: 10.5,
        lineHeight: 14,
        flexShrink: 0,
        ...Typography.default('semiBold'),
    },
    laneLockedBox: {
        marginHorizontal: 8,
        marginBottom: 7,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    laneLockedText: {
        fontSize: 11,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    laneOutputBox: {
        marginHorizontal: 8,
        marginBottom: 7,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    gateSection: {
        paddingHorizontal: 10,
        paddingBottom: 10,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        gap: 8,
    },
    gatePrompt: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.box?.warning?.text ?? theme.colors.text,
        ...Typography.default('semiBold'),
    },
    gateInput: {
        minHeight: 34,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.input?.background ?? theme.colors.surface,
        color: theme.colors.input?.text ?? theme.colors.text,
        paddingHorizontal: 9,
        paddingVertical: 6,
        fontSize: 12,
        lineHeight: 17,
        ...Typography.default(),
    },
    gateHint: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    gateError: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textDestructive ?? theme.colors.text,
        ...Typography.default(),
    },
    gateActions: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
    },
    actionButton: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        justifyContent: 'center',
    },
    actionButtonPrimary: {
        borderColor: theme.colors.button?.primary?.background ?? theme.colors.accent,
        backgroundColor: theme.colors.button?.primary?.background ?? theme.colors.accent,
    },
    actionButtonGhost: {
        borderColor: 'transparent',
        backgroundColor: 'transparent',
    },
    actionButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    actionButtonPrimaryPressed: {
        opacity: 0.86,
    },
    actionButtonFocused: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
    },
    actionButtonDisabled: {
        opacity: 0.45,
    },
    actionButtonText: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    actionButtonPrimaryText: {
        color: theme.colors.button?.primary?.tint ?? theme.colors.text,
    },
    actionButtonGhostText: {
        color: theme.colors.textSecondary,
    },
    tagCluster: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    ctxTagInserted: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        flexShrink: 0,
    },
    loopZone: {
        flexDirection: 'row',
        alignItems: 'stretch',
        gap: 8,
    },
    loopRail: {
        width: 10,
        marginVertical: 14,
        borderLeftWidth: 1.5,
        borderTopWidth: 1.5,
        borderBottomWidth: 1.5,
        borderStyle: 'dashed',
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderColor: theme.colors.textLink ?? theme.colors.accent,
    },
    loopRailActive: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.textDestructive ?? theme.colors.divider,
    },
    loopContent: {
        flex: 1,
        minWidth: 0,
    },
    loopBanner: {
        marginBottom: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
    },
    loopBannerActive: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.textDestructive ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.error?.background ?? theme.colors.surfaceHigh,
    },
    loopBannerText: {
        fontSize: 10.5,
        lineHeight: 14,
        ...Typography.default('semiBold'),
    },
    historyWrap: {
        paddingHorizontal: 10,
        paddingBottom: 8,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
    },
    historyLabel: {
        fontSize: 10,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    historyPills: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 5,
        flexShrink: 1,
    },
    historyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 7,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    historyPillActive: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
    },
    historyDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    historyPillText: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    outputRoundTag: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        marginBottom: 4,
        ...Typography.default('semiBold'),
    },
    insertSlotWrap: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    insertTriggerButton: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surface,
    },
    insertTriggerText: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textLink ?? theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    insertFormWrap: {
        width: '100%',
    },
    insertFormCard: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceHigh,
        padding: 10,
        gap: 8,
    },
    insertFormHeader: {
        gap: 2,
    },
    insertFormTitle: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    insertFormSub: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    insertEngineRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
    },
    insertEngineLabel: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    insertEngineChips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 5,
    },
    engineChip: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    engineChipSelected: {
        borderColor: theme.colors.textLink ?? theme.colors.accent,
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfaceHigh,
    },
    engineChipText: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
}));
