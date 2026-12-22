import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    findActiveWorkflowGateNode,
    type WorkflowGateDecision,
    type WorkflowNodeContextMode,
    type WorkflowNodeStatus,
    type WorkflowNodeV1,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { useMachine } from '@/sync/storage';
import { machineWorkflowResolveGate } from '@/sync/ops';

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
    return agent.trim() || 'Agent';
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
                <View style={styles.roundPill}>
                    <Text style={styles.roundPillText}>
                        {t('workflow.roundBadge', { round: localRun.round, maxRounds: localRun.maxRounds })}
                    </Text>
                </View>
            </View>

            <View style={styles.flowList}>
                {localRun.nodes.map((node, index) => {
                    const glyph = statusGlyph(node.status);
                    const isGateWaiting = node.status === 'awaiting-human' && Boolean(node.gate && !node.gate.resolution);
                    const hasCouncil = Boolean(node.council && node.council.lanes.length > 0);
                    const isGoalTaskNode = Boolean(node.goalTaskId);
                    const canToggleNode = !isGateWaiting && (!hasCouncil || Boolean(node.output));
                    const isExpanded = expandedNodeId === node.id && canToggleNode;
                    const badgeLabel = isGoalTaskNode
                        ? ((node.goalRolloverCount ?? 0) > 0
                            ? t('workflow.contextFileMemoryCount', { count: node.goalRolloverCount! })
                            : t('workflow.contextFileMemory'))
                        : hasCouncil
                            ? t('workflow.contextCouncil', { count: node.council!.lanes.length })
                            : contextBadgeLabel(node.contextMode);
                    const canRevise = localRun.round < localRun.maxRounds;

                    const connectorColor = node.status === 'done'
                        ? (theme.colors.success ?? theme.colors.text)
                        : node.status === 'awaiting-human' || node.status === 'running'
                            ? (theme.colors.box?.warning?.border ?? theme.colors.divider)
                            : theme.colors.divider;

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
                        setExpandedNodeId(current => (current === node.id ? null : node.id));
                    };

                    return (
                        <React.Fragment key={node.id}>
                            {index > 0 ? (
                                <View style={styles.connectorWrap}>
                                    <View style={[styles.connectorLine, { backgroundColor: connectorColor }]} />
                                </View>
                            ) : null}

                            <View
                                style={[
                                    styles.nodeCard,
                                    node.status === 'pending' && styles.nodeCardPending,
                                    node.status === 'running' && styles.nodeCardRunning,
                                    isGateWaiting && styles.nodeCardGate,
                                    node.status === 'failed' && styles.nodeCardFailed,
                                    isExpanded && styles.nodeCardSelected,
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
                                                {node.status === 'running' ? (
                                                    <ActivityIndicator color={statusColor} size="small" />
                                                ) : (
                                                    <Ionicons color={statusColor} name={glyph.name} size={11} />
                                                )}
                                            </View>
                                            <Text numberOfLines={1} style={styles.nodeTitle}>
                                                {node.title}
                                            </Text>
                                        </View>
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
                                    {node.summary ? (
                                        <Text
                                            numberOfLines={isGateWaiting || isExpanded ? 3 : 1}
                                            style={styles.nodeSummary}
                                        >
                                            {node.summary}
                                        </Text>
                                    ) : null}
                                    {node.error ? (
                                        <Text numberOfLines={3} style={styles.nodeError}>
                                            {node.error}
                                        </Text>
                                    ) : null}
                                </Pressable>

                                {node.dispatch ? (() => {
                                    const dispatch = node.dispatch!;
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
                                    } else if (dispatch.status === 'completed' && node.status === 'failed') {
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

                                {hasCouncil && node.council ? (() => {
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

                                {isExpanded && node.output ? (
                                    <View style={styles.outputBox} testID={`workflow-node-output-${node.id}`}>
                                        <Text selectable style={styles.outputText}>
                                            {node.output}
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
                                                {t('workflow.reviseLimitReached', { maxRounds: localRun.maxRounds })}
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
                                                label={t('workflow.revise', { round: localRun.round, maxRounds: localRun.maxRounds })}
                                                onPress={() => { void handleResolveGate(node, 'revise'); }}
                                                testID="workflow-gate-revise"
                                            />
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
                        </React.Fragment>
                    );
                })}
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
        minWidth: 0,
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
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    nodeTitleGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flex: 1,
        minWidth: 0,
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
}));
