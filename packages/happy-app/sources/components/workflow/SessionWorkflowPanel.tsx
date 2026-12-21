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

    const content = (
        <View style={styles.content} testID="session-workflow-panel">
            <View style={styles.summaryHeader}>
                <View style={styles.summaryCopy}>
                    <Text numberOfLines={1} style={styles.summaryTitle}>
                        {localRun.title || t('workflow.headerTitle')}
                    </Text>
                    <Text numberOfLines={1} style={styles.summarySub}>
                        {t('workflow.headerSub')}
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
                    const isExpanded = expandedNodeId === node.id && !isGateWaiting;
                    const badgeLabel = contextBadgeLabel(node.contextMode);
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
                        if (isGateWaiting) return;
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
                                    disabled={isGateWaiting}
                                    onPress={toggleExpand}
                                    style={({ pressed }) => [
                                        styles.nodeHeaderPressable,
                                        !isGateWaiting && pressed && styles.nodePressed,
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
                                                    node.contextMode === 'isolated-blind' && styles.ctxTagBlind,
                                                ]}
                                            >
                                                <Text
                                                    numberOfLines={1}
                                                    style={[
                                                        styles.ctxTagText,
                                                        node.contextMode === 'hot-handoff' && { color: theme.colors.textLink },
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
    ctxTagText: {
        fontSize: 10,
        lineHeight: 13,
        color: theme.colors.textSecondary,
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
