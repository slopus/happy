import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator, Platform, type TextStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { t } from '@/text';
import { isMachineOnline } from '@/utils/machineUtils';
import type { Machine } from '@/sync/storageTypes';
import type { ScheduledRun, ScheduledRunStatus } from '@slopus/happy-wire';
import type { DecryptedScheduledTask } from '@/sync/scheduledTasks';
import {
    formatEffortLabel,
    formatRelativeNextRun,
    formatRunStatusTone,
    formatScheduleRule,
    formatTaskScheduleLine,
    getAgentDisplayName,
    getNotificationPolicyDisplayKey,
    displayedSchedulePermission,
    getPermissionDisplayKey,
    getSessionBindingSummary,
    shouldShowEffortSetting,
    shouldShowModelSetting,
    type ScheduledTaskStatusTone,
} from './scheduleFormat';

const LONG_PROMPT_CHAR_LIMIT = 900;
const LONG_PROMPT_LINE_LIMIT = 14;
const DETAIL_MAX_WIDTH = 1120;
const DETAIL_HORIZONTAL_PADDING = 40;
const RUNS_RAIL_WIDTH = 320;
const MAIN_GRID_GAP = 16;
const auditTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });

const webWrapText: TextStyle = Platform.OS === 'web'
    ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as unknown as TextStyle)
    : {};

export function resolveToneColor(
    theme: ReturnType<typeof useUnistyles>['theme'],
    tone: ScheduledTaskStatusTone,
): string {
    if (tone === 'success') return theme.colors.success ?? theme.colors.textLink;
    if (tone === 'running') return theme.colors.textLink;
    if (tone === 'error') return theme.colors.textDestructive;
    if (tone === 'warning') {
        return theme.colors.box?.warning?.border ?? theme.colors.warning ?? theme.colors.textSecondary;
    }
    return theme.colors.textSecondary;
}

export function formatRunStatusLabel(status: ScheduledRunStatus): string {
    const keys = {
        pending: 'pending',
        claimed: 'claimed',
        running: 'running',
        'waiting-for-input': 'waitingForInput',
        uncertain: 'uncertain',
        completed: 'completed',
        failed: 'failed',
        cancelled: 'cancelled',
        skipped: 'skipped',
    } as const;
    return t(`scheduledTasks.${keys[status]}`);
}

export function formatInstant(at: number | null, timezone?: string): string {
    return at === null
        ? '—'
        : new Intl.DateTimeFormat(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short',
            ...(timezone ? { timeZone: timezone } : {}),
        }).format(at);
}

export function formatRunReason(run: Pick<ScheduledRun, 'reason' | 'status' | 'executionKind'>): string | undefined {
    if (!run.reason) return undefined;
    if (run.reason === 'configuration-invalid') return t('scheduledTasks.invalid');
    if (run.reason === 'binding-unavailable') return t('scheduledTasks.bindingUnavailable');
    if (run.reason === 'task-paused') return t('scheduledTasks.paused');
    if (run.reason === 'previous-run-active') return `${t('scheduledTasks.skipped')} · ${t('scheduledTasks.running')}`;
    if (run.reason === 'tracking-ended') return t('scheduledTasks.abandon');
    if (run.reason === 'processor-startup-failed') return t('scheduledTasks.startupFailed');
    if (run.reason === 'startup-deadline-exceeded') return t('scheduledTasks.startupTimeout');
    if (run.status === 'failed') {
        return t(run.executionKind === 'local-handler' ? 'scheduledTasks.audit.localFailed' : 'scheduledTasks.runFailed');
    }
    return t('scheduledTasks.uncertain');
}

function triggerLabel(run: ScheduledRun): string {
    const source = run.trigger ?? (run.webhookRequestId ? 'webhook' : 'unknownSource');
    return t(`scheduledTasks.audit.${source}`);
}

function auditStatus(status: ScheduledRunStatus): string {
    if (status === 'pending') return t('scheduledTasks.audit.received');
    if (status === 'claimed') return t('scheduledTasks.audit.machineClaimed');
    return formatRunStatusLabel(status);
}

export function WorkspaceButton({
    label,
    onPress,
    disabled,
    testID,
    icon,
    primary = false,
    destructive = false,
    compact = false,
    expanded,
    selected,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    primary?: boolean;
    destructive?: boolean;
    compact?: boolean;
    expanded?: boolean;
    selected?: boolean;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const tint = destructive ? theme.colors.textDestructive : theme.colors.text;

    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ disabled, expanded, selected }}
            disabled={disabled}
            onPress={onPress}
            testID={testID}
            {...(Platform.OS === 'web' && selected !== undefined ? { 'aria-pressed': selected } : {})}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.button,
                compact && styles.buttonCompact,
                primary && styles.selected,
                !disabled && (hovered || pressed) && styles.pressed,
                selected && styles.selected,
                (focused || selected) && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            {icon && <Ionicons name={icon} size={compact ? 14 : 16} color={tint} />}
            <Text style={[styles.buttonText, compact && styles.buttonTextCompact, destructive && styles.destructiveText]}>
                {label}
            </Text>
        </Pressable>
    );
}

function CardHeaderAction({
    label,
    icon,
    onPress,
    disabled,
    onElevatedSurface = false,
    testID,
}: {
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    onPress: () => void;
    disabled?: boolean;
    onElevatedSurface?: boolean;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={6}
            onPress={onPress}
            testID={testID}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.cardHeaderAction,
                !disabled && (hovered || pressed) && (onElevatedSurface ? styles.elevatedPressed : styles.pressed),
                focused && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            <Ionicons name={icon} size={13} color={theme.colors.textSecondary} />
            <Text style={styles.cardHeaderActionText}>{label}</Text>
        </Pressable>
    );
}

function DetailCard({
    title,
    badge,
    headerAction,
    testID,
    children,
}: {
    title: string;
    badge?: string;
    headerAction?: React.ReactNode;
    testID?: string;
    children: React.ReactNode;
}) {
    return (
        <View style={styles.card} testID={testID}>
            <View style={styles.cardHeader}>
                <View style={styles.cardHeaderTitleRow}>
                    <Text style={styles.cardHeaderTitle} numberOfLines={1}>{title}</Text>
                    {badge !== undefined ? (
                        <View style={styles.cardHeaderBadge}>
                            <Text style={styles.cardHeaderBadgeText}>{badge}</Text>
                        </View>
                    ) : null}
                </View>
                {headerAction}
            </View>
            <View style={styles.cardBody}>{children}</View>
        </View>
    );
}

function DetailPropertyRow({
    label,
    children,
    isFirst = false,
    stacked = false,
    testID,
}: {
    label: string;
    children: React.ReactNode;
    isFirst?: boolean;
    stacked?: boolean;
    testID?: string;
}) {
    return (
        <View
            testID={testID}
            style={[
                styles.propertyRow,
                stacked && styles.propertyRowStacked,
                !isFirst && styles.propertyRowBorder,
            ]}
        >
            <Text style={[styles.propertyLabel, stacked && styles.propertyLabelStacked]}>
                {label}
            </Text>
            <View
                style={[
                    styles.propertyValueContainer,
                    stacked ? styles.propertyValueContainerStacked : styles.propertyValueContainerRow,
                ]}
            >
                {children}
            </View>
        </View>
    );
}

function HealthCell({
    label,
    value,
    detail,
    tone,
    icon,
    trailingIcon,
    link,
    expanded,
    onPress,
    showDivider,
    stacked,
    testID,
}: {
    label: string;
    value: string;
    detail?: string;
    tone?: ScheduledTaskStatusTone;
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    trailingIcon?: React.ComponentProps<typeof Ionicons>['name'];
    link?: boolean;
    expanded?: boolean;
    onPress?: () => void;
    showDivider: boolean;
    stacked: boolean;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const dotColor = tone && tone !== 'idle' ? resolveToneColor(theme, tone) : undefined;
    const isError = tone === 'error';

    const inner = (
        <>
            <View style={styles.healthLabelRow}>
                <Text style={styles.healthLabel} numberOfLines={1}>{label}</Text>
                {trailingIcon ? (
                    <Ionicons
                        name={trailingIcon}
                        size={13}
                        color={link ? theme.colors.textLink : theme.colors.textSecondary}
                    />
                ) : null}
            </View>
            <View style={styles.healthValueRow}>
                {dotColor ? <View style={[styles.statusDot, { backgroundColor: dotColor }]} /> : null}
                {icon ? (
                    <Ionicons
                        name={icon}
                        size={14}
                        color={link ? theme.colors.textLink : theme.colors.textSecondary}
                    />
                ) : null}
                <Text
                    style={[
                        styles.healthValue,
                        link && styles.healthLinkText,
                        isError && styles.destructiveText,
                    ]}
                    numberOfLines={1}
                >
                    {value}
                </Text>
            </View>
            {detail ? (
                <Text style={styles.healthDetail} numberOfLines={1}>{detail}</Text>
            ) : null}
        </>
    );

    const layoutStyle = stacked ? styles.healthCellStacked : styles.healthCellRow;
    const dividerStyle = showDivider
        ? (stacked ? styles.healthCellTopDivider : styles.healthCellLeftDivider)
        : undefined;

    if (onPress) {
        return (
            <Pressable
                accessibilityRole={link ? 'link' : 'button'}
                accessibilityLabel={`${label}: ${value}`}
                accessibilityState={expanded !== undefined ? { expanded } : undefined}
                onPress={onPress}
                testID={testID}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={({ pressed }) => [
                    styles.healthCell,
                    layoutStyle,
                    dividerStyle,
                    styles.healthCellInteractive,
                    (hovered || pressed) && styles.pressed,
                    focused && styles.healthCellFocused,
                ]}
            >
                {inner}
            </Pressable>
        );
    }

    return (
        <View style={[styles.healthCell, layoutStyle, dividerStyle]} testID={testID}>
            {inner}
        </View>
    );
}

function RunAudit({ run, machineName }: { run: ScheduledRun; machineName: string }) {
    const audit = run.audit ?? [];
    const legacy = !audit.length || audit[0].status !== 'pending';
    const recorded = audit.length
        ? audit
        : [
            { at: run.createdAt, status: 'pending' as const, reason: null },
            ...(run.startedAt === null ? [] : [{ at: run.startedAt, status: 'running' as const, reason: null }]),
            ...(run.finishedAt === null ? [] : [{ at: run.finishedAt, status: run.status, reason: null }]),
        ];

    return (
        <View style={styles.audit} testID={`scheduled-run-audit-${run.id}`}>
            <Text style={styles.auditTitle}>{t('scheduledTasks.audit.timeline')}</Text>
            {legacy && <Text style={styles.meta}>{t('scheduledTasks.audit.legacy')}</Text>}
            <View style={styles.auditTimeline}>
                {recorded.map((event, index) => (
                    <View key={index} style={styles.auditEvent}>
                        <View style={styles.auditDot} />
                        <View style={styles.auditEventText}>
                            <Text style={styles.auditEventLabel}>{auditStatus(event.status)}</Text>
                            <Text style={styles.meta}>{auditTime.format(event.at)}</Text>
                            {event.reason && <Text selectable style={[styles.meta, webWrapText]}>{event.reason}</Text>}
                        </View>
                    </View>
                ))}
            </View>
            <Text style={[styles.meta, webWrapText]}>
                {t('scheduledTasks.audit.source')} · {triggerLabel(run)}
                {run.executionKind === 'local-handler' ? ` · ${t('scheduledTasks.audit.fixedProgram')}` : ''}
            </Text>
            <Text selectable style={[styles.meta, webWrapText]}>{t('scheduledTasks.machine')} · {machineName}</Text>
            <Text selectable style={[styles.meta, webWrapText]}>{t('scheduledTasks.audit.runId')} · {run.id}</Text>
            {run.webhookRequestId && (
                <Text selectable style={[styles.meta, webWrapText]}>
                    {t('scheduledTasks.audit.requestId')} · {run.webhookRequestId}
                </Text>
            )}
        </View>
    );
}

export interface ScheduledTaskDetailProps {
    task: DecryptedScheduledTask;
    wide: boolean;
    detailWidth: number;
    nowMs: number;
    busy: boolean;
    machine?: Machine;
    machines: Machine[];
    runs: ScheduledRun[];
    runsLoaded: boolean;
    orderedRuns: ScheduledRun[];
    visibleRuns: ScheduledRun[];
    activeRun?: ScheduledRun;
    pendingRun?: ScheduledRun;
    auditRunId: string | null;
    canResume: boolean;
    launchActive: boolean;
    error: string | null;
    selectedBoundSessionId: string | null;
    selectedBoundSessionName: string | null;
    selectedWebhookEnabled: boolean;
    selectedWebhookUrl: string;
    selectedIssuedWebhook?: { token: string; hookPath?: string };
    selectedCurl: string;
    canConfigureWebhook: boolean;
    copiedKey: string | null;
    onBack: () => void;
    onRunNow: () => void;
    onToggleEnabled: () => void;
    onEdit: () => void;
    onDelete: () => void;
    onOpenSession: (sessionId: string) => void;
    onSelectAudit: (runId: string | null) => void;
    onShowMoreRuns: () => void;
    onAbandonRun: (run: ScheduledRun) => void;
    onCopyText: (key: string, value: string) => void;
    onConfigureWebhook: (enabled: boolean, rotate?: boolean) => void;
    onOpenDeliveries: () => void;
}

export const ScheduledTaskDetail = React.memo(function ScheduledTaskDetail(props: ScheduledTaskDetailProps) {
    const {
        task,
        wide,
        detailWidth,
        nowMs,
        busy,
        machine,
        machines,
        runs,
        runsLoaded,
        orderedRuns,
        visibleRuns,
        activeRun,
        pendingRun,
        auditRunId,
        canResume,
        launchActive,
        error,
        selectedBoundSessionId,
        selectedBoundSessionName,
        selectedWebhookEnabled,
        selectedWebhookUrl,
        selectedIssuedWebhook,
        selectedCurl,
        canConfigureWebhook,
        copiedKey,
        onBack,
        onRunNow,
        onToggleEnabled,
        onEdit,
        onDelete,
        onOpenSession,
        onSelectAudit,
        onShowMoreRuns,
        onAbandonRun,
        onCopyText,
        onConfigureWebhook,
        onOpenDeliveries,
    } = props;

    const { theme } = useUnistyles();
    const [promptExpanded, setPromptExpanded] = React.useState(false);
    const [promptToggleHovered, setPromptToggleHovered] = React.useState(false);
    const [promptToggleFocused, setPromptToggleFocused] = React.useState(false);
    const [sessionLinkHovered, setSessionLinkHovered] = React.useState(false);
    const [sessionLinkFocused, setSessionLinkFocused] = React.useState(false);

    React.useEffect(() => {
        setPromptExpanded(false);
    }, [task.id]);

    const fixed = task.executionKind === 'local-handler';
    const isWebhookOnly = task.rule.type === 'webhook';
    const isExpiredOnce = !fixed && !task.enabled && task.rule.type === 'once' && task.rule.at <= nowMs;
    const machineSupportsWebhook = machine?.metadata?.scheduledTasksGenericWebhook === 1;
    const machineOnline = machine ? isMachineOnline(machine) : false;
    const machineName = machine?.metadata?.displayName ?? machine?.metadata?.host ?? task.machineId;

    const contentWidth = Math.max(0, Math.min(detailWidth, DETAIL_MAX_WIDTH) - DETAIL_HORIZONTAL_PADDING);
    const detailTwoColumn = contentWidth >= 820;
    const primaryColumnWidth = detailTwoColumn
        ? contentWidth - RUNS_RAIL_WIDTH - MAIN_GRID_GAP
        : contentWidth;
    const stackHealthStrip = contentWidth < 520;
    const stackLongRows = primaryColumnWidth < 460;

    const sessionSummary = getSessionBindingSummary(task);
    const showModel = !fixed && shouldShowModelSetting(task.config);
    const showEffort = !fixed && shouldShowEffortSetting(task.config);
    const totalRunCount = Math.max(task.runCount ?? 0, orderedRuns.length);
    const latestRun = orderedRuns[0];

    const headerStatusTone: ScheduledTaskStatusTone = fixed && !task.enabled
        ? 'idle'
        : task.enabled
            ? 'success'
            : 'idle';
    const headerStatusLabel = fixed && !task.enabled
        ? t('scheduledTasks.audit.timePlanOff')
        : isExpiredOnce
            ? t('scheduledTasks.noNext')
            : task.enabled
                ? t('scheduledTasks.enabled')
                : t('scheduledTasks.paused');
    const headerStatusColor = resolveToneColor(theme, headerStatusTone);

    const scheduleLineTask = { ...task, webhookEnabled: selectedWebhookEnabled };
    const subtitleParts = [
        fixed && !task.enabled
            ? t('scheduledTasks.audit.timePlanOff')
            : formatTaskScheduleLine(scheduleLineTask, nowMs, t, false),
        machineName,
        fixed
            ? t('scheduledTasks.audit.fixedProgram')
            : !task.config
                ? undefined
                : task.config.model
                    ? `${getAgentDisplayName(task.config.agent)} (${task.config.model})`
                    : getAgentDisplayName(task.config.agent),
    ].filter(Boolean);

    // Health strip cell 1: Latest run
    const latestRunStatusValue = latestRun
        ? formatRunStatusLabel(latestRun.status)
        : task.lastRunStatus
            ? formatRunStatusLabel(task.lastRunStatus)
            : t('scheduledTasks.noRuns');
    const latestRunTone: ScheduledTaskStatusTone = latestRun
        ? formatRunStatusTone(latestRun.status)
        : task.lastRunStatus
            ? formatRunStatusTone(task.lastRunStatus)
            : 'idle';
    const latestRunDetail = latestRun
        ? `${triggerLabel(latestRun)} · ${formatInstant(latestRun.createdAt)}`
        : task.lastRunAt
            ? formatInstant(task.lastRunAt)
            : undefined;
    const latestRunOpensSession = Boolean(latestRun?.sessionId);
    const handlePressLatestRun = latestRun
        ? () => {
            if (latestRun.sessionId) {
                onOpenSession(latestRun.sessionId);
            } else {
                onSelectAudit(auditRunId === latestRun.id ? null : latestRun.id);
            }
        }
        : undefined;

    // Health strip cell 2: Next run / trigger state
    let nextRunValue: string;
    let nextRunDetail: string | undefined;
    let nextRunTone: ScheduledTaskStatusTone | undefined;
    if (fixed && !task.enabled) {
        nextRunValue = t('scheduledTasks.audit.timePlanOff');
        nextRunDetail = formatScheduleRule(task.rule, t);
    } else if (isWebhookOnly) {
        if (!task.enabled) {
            nextRunValue = t('scheduledTasks.paused');
        } else if (selectedWebhookEnabled) {
            nextRunValue = t('scheduledTasks.webhookListening');
            nextRunTone = 'success';
        } else {
            nextRunValue = t('scheduledTasks.webhookInactive');
        }
        nextRunDetail = t('scheduledTasks.webhook');
    } else if (isExpiredOnce) {
        nextRunValue = t('scheduledTasks.noNext');
        nextRunDetail = formatScheduleRule(task.rule, t);
    } else if (!task.enabled) {
        nextRunValue = t('scheduledTasks.paused');
        nextRunDetail = formatScheduleRule(task.rule, t);
    } else if (task.nextAt !== null) {
        nextRunValue = formatRelativeNextRun(task.nextAt, nowMs, t);
        nextRunDetail = formatInstant(task.nextAt, task.rule.timezone);
    } else {
        nextRunValue = t('scheduledTasks.noNext');
        nextRunDetail = formatScheduleRule(task.rule, t);
    }

    // Health strip cell 3: Target session & run count
    const runCountText = totalRunCount > 0 ? t('scheduledTasks.runCountTotal', { count: totalRunCount }) : undefined;
    const sessionHealthValue = fixed
        ? t('scheduledTasks.audit.fixedProgram')
        : selectedBoundSessionId && selectedBoundSessionName
            ? selectedBoundSessionName
            : t(sessionSummary.labelKey);
    const sessionHealthDetail = fixed
        ? runCountText
        : selectedBoundSessionId && selectedBoundSessionName
            ? [t(sessionSummary.labelKey), runCountText].filter(Boolean).join(' · ')
            : (runCountText ?? t('scheduledTasks.noRuns'));

    // Prompt disclosure
    const promptText = fixed
        ? t('scheduledTasks.audit.fixedProgramHint')
        : task.config?.prompt ?? t('scheduledTasks.operationError');
    const isLongPrompt = !fixed && Boolean(
        task.config?.prompt &&
        (task.config.prompt.length > LONG_PROMPT_CHAR_LIMIT ||
            task.config.prompt.split('\n').length > LONG_PROMPT_LINE_LIMIT),
    );

    // Webhook section:
    // - Pure webhook task: shown prominently above Instructions.
    // - Timed task: shown in one stable slot below Schedule & triggers and expands in place when toggled.
    const showWebhookCard = !fixed && (
        isWebhookOnly ||
        selectedWebhookEnabled ||
        (machineSupportsWebhook && canConfigureWebhook)
    );

    const webhookCard = showWebhookCard ? (
        <DetailCard title={t('scheduledTasks.webhookTitle')} testID="scheduled-task-webhook-card">
            {machineSupportsWebhook ? (
                <View style={styles.webhookCardBody} testID="scheduled-task-webhook-panel">
                    <View style={styles.webhookToggleRow}>
                        <View style={styles.webhookToggleCopy}>
                            <Text style={styles.webhookToggleTitle}>{t('scheduledTasks.webhookEnable')}</Text>
                            <Text style={styles.meta}>{t('scheduledTasks.webhookEnableHint')}</Text>
                        </View>
                        <Switch
                            accessibilityLabel={t('scheduledTasks.webhookEnable')}
                            disabled={busy || !canConfigureWebhook}
                            value={selectedWebhookEnabled}
                            onValueChange={next => onConfigureWebhook(next, next)}
                            testID="scheduled-task-webhook-toggle"
                        />
                    </View>
                    {selectedWebhookEnabled && (
                        <View style={styles.webhookUrlBlock}>
                            <View style={styles.webhookField}>
                                <Text style={styles.meta}>{t('scheduledTasks.webhookUrl')}</Text>
                                <Text selectable style={[styles.webhookCode, webWrapText]} testID="scheduled-task-webhook-url">
                                    {selectedWebhookUrl}
                                </Text>
                            </View>
                            {selectedIssuedWebhook?.token ? (
                                <Text selectable style={[styles.webhookCode, webWrapText]} testID="scheduled-task-webhook-bearer">
                                    {`Authorization: Bearer ${selectedIssuedWebhook.token}`}
                                </Text>
                            ) : (
                                <Text style={styles.meta}>{t('scheduledTasks.webhookUrlTokenHidden')}</Text>
                            )}
                            <View style={styles.actions}>
                                <WorkspaceButton
                                    label={t(copiedKey === 'url' ? 'scheduledTasks.webhookCopied' : 'scheduledTasks.webhookCopyUrl')}
                                    icon="copy-outline"
                                    compact
                                    disabled={busy}
                                    onPress={() => onCopyText('url', selectedWebhookUrl)}
                                    testID="scheduled-task-webhook-copy-url"
                                />
                                <WorkspaceButton
                                    label={t(copiedKey === 'curl' ? 'scheduledTasks.webhookCopied' : 'scheduledTasks.webhookCopyCurl')}
                                    icon="terminal-outline"
                                    compact
                                    disabled={busy || !selectedIssuedWebhook?.token}
                                    onPress={() => { if (selectedCurl) onCopyText('curl', selectedCurl); }}
                                    testID="scheduled-task-webhook-copy-curl"
                                />
                                <WorkspaceButton
                                    label={t('scheduledTasks.webhookRotate')}
                                    icon="key-outline"
                                    compact
                                    disabled={busy || !canConfigureWebhook}
                                    onPress={() => void (async () => {
                                        if (await Modal.confirm(t('scheduledTasks.webhookRotate'), t('scheduledTasks.webhookRotateConfirm'), { destructive: true })) {
                                            onConfigureWebhook(true, true);
                                        }
                                    })()}
                                    testID="scheduled-task-webhook-rotate"
                                />
                                <WorkspaceButton
                                    label={t('scheduledTasks.webhookDeliveries')}
                                    icon="list-outline"
                                    compact
                                    disabled={busy}
                                    onPress={onOpenDeliveries}
                                    testID="scheduled-task-webhook-deliveries"
                                />
                            </View>
                        </View>
                    )}
                </View>
            ) : (
                <View style={styles.cardEmptyBody}>
                    <Text style={styles.meta}>{t('scheduledTasks.upgradeRequired')}</Text>
                </View>
            )}
        </DetailCard>
    ) : null;

    const renderRun = (run: ScheduledRun, index: number) => {
        const toneColor = resolveToneColor(theme, formatRunStatusTone(run.status));
        const runReason = formatRunReason(run);
        const runMachine = machines.find(item => item.id === run.machineId);
        const runMachineName = runMachine?.metadata?.displayName ?? runMachine?.metadata?.host ?? run.machineId;

        return (
            <View
                key={run.id}
                style={[styles.runItem, index > 0 && styles.runItemBorder]}
                testID={`scheduled-run-${run.id}`}
            >
                <View style={styles.runHeaderRow}>
                    <View style={styles.runStatusRow}>
                        <Ionicons
                            name={
                                run.status === 'completed'
                                    ? 'checkmark-circle-outline'
                                    : run.status === 'failed' || run.status === 'uncertain'
                                        ? 'alert-circle-outline'
                                        : 'time-outline'
                            }
                            size={16}
                            color={toneColor}
                        />
                        <Text style={[styles.runTitle, run.status === 'failed' && styles.destructiveText]}>
                            {formatRunStatusLabel(run.status)}
                        </Text>
                    </View>
                    <Text style={styles.runMetaInline} numberOfLines={1}>
                        {triggerLabel(run)} · {formatInstant(run.createdAt)}
                    </Text>
                </View>
                {run.startedAt !== null && (
                    <Text style={styles.meta}>{t('scheduledTasks.startedAt')} · {formatInstant(run.startedAt)}</Text>
                )}
                {run.finishedAt !== null && (
                    <Text style={styles.meta}>{t('scheduledTasks.finishedAt')} · {formatInstant(run.finishedAt)}</Text>
                )}
                {run.status === 'pending' && machine && !machineOnline && (
                    <Text style={styles.meta}>{t('scheduledTasks.offlineHint')}</Text>
                )}
                {run.missedUntil && <Text style={styles.meta}>{t('scheduledTasks.missed')}</Text>}
                {runReason && (
                    <Text style={run.status === 'failed' ? styles.failureText : styles.meta}>{runReason}</Text>
                )}
                <View style={styles.runActions}>
                    <WorkspaceButton
                        label={t('scheduledTasks.audit.details')}
                        icon={auditRunId === run.id ? 'chevron-up' : 'chevron-down'}
                        compact
                        expanded={auditRunId === run.id}
                        onPress={() => onSelectAudit(auditRunId === run.id ? null : run.id)}
                        testID={`scheduled-run-inspect-${run.id}`}
                    />
                    {run.sessionId && (
                        <WorkspaceButton
                            label={t('scheduledTasks.openResult')}
                            icon="chatbubble-outline"
                            compact
                            primary
                            onPress={() => onOpenSession(run.sessionId!)}
                            testID="scheduled-run-open-result"
                        />
                    )}
                    {(run.status === 'uncertain' || run.status === 'waiting-for-input') && (
                        <WorkspaceButton
                            label={t('scheduledTasks.abandon')}
                            compact
                            disabled={busy}
                            onPress={() => onAbandonRun(run)}
                        />
                    )}
                </View>
                {auditRunId === run.id && <RunAudit run={run} machineName={runMachineName} />}
            </View>
        );
    };

    const canEdit = !fixed && Boolean(task.config);
    const directory = task.config?.directory;
    const displayPermission = task.config && displayedSchedulePermission(task.config.agent, task.config.permissionMode);
    const isYoloPermission = displayPermission === 'yolo';
    const hasMoreRuns = visibleRuns.length < orderedRuns.length;

    const runsCard = (
        <DetailCard
            title={t('scheduledTasks.history')}
            badge={runsLoaded ? String(totalRunCount) : undefined}
            testID="scheduled-task-runs-card"
        >
            {!runsLoaded && !error ? (
                <ActivityIndicator color={theme.colors.textSecondary} style={styles.loading} />
            ) : !runs.length ? (
                <View style={styles.cardEmptyBody}>
                    <Text style={error ? styles.failureText : styles.meta}>
                        {error ? t('scheduledTasks.operationError') : t('scheduledTasks.noRuns')}
                    </Text>
                </View>
            ) : (
                <>
                    {visibleRuns.map(renderRun)}
                    {hasMoreRuns && (
                        <View style={styles.showMoreRow}>
                            <WorkspaceButton
                                label={t('scheduledTasks.audit.showMore')}
                                icon="chevron-down"
                                compact
                                onPress={onShowMoreRuns}
                                testID="scheduled-task-runs-show-more"
                            />
                        </View>
                    )}
                </>
            )}
        </DetailCard>
    );

    return (
        <View style={styles.detailRoot} testID="scheduled-task-detail">
            {!wide && (
                <View style={styles.backRow}>
                    <WorkspaceButton label={t('common.back')} icon="arrow-back" compact onPress={onBack} />
                </View>
            )}

            <View style={styles.detailHeader}>
                <View style={styles.headingRow}>
                    <Text style={[styles.heading, webWrapText]}>
                        {task.config?.title ?? t('scheduledTasks.title')}
                    </Text>
                    <View style={[styles.headerStatusPill, { borderColor: headerStatusColor }]}>
                        <View style={[styles.statusDot, { backgroundColor: headerStatusColor }]} />
                        <Text style={[styles.headerStatusPillText, { color: headerStatusColor }]}>
                            {headerStatusLabel}
                        </Text>
                    </View>
                </View>
                <Text style={styles.headerSubtitle}>{subtitleParts.join(' · ')}</Text>
                <View style={styles.actions}>
                    {!isWebhookOnly && (
                        <WorkspaceButton
                            label={t(launchActive ? 'scheduledTasks.openingSession' : 'scheduledTasks.runNow')}
                            icon="play-outline"
                            primary
                            onPress={onRunNow}
                            disabled={busy || launchActive || Boolean(activeRun) || Boolean(task.activeRunId) || !task.config}
                            testID="scheduled-task-run-now"
                        />
                    )}
                    {(task.enabled || pendingRun || canResume) && (
                        <WorkspaceButton
                            label={
                                fixed
                                    ? t(task.enabled || pendingRun ? 'scheduledTasks.audit.pausePlan' : 'scheduledTasks.audit.resumePlan')
                                    : t(task.enabled || pendingRun ? 'scheduledTasks.pause' : 'scheduledTasks.resume')
                            }
                            icon={task.enabled || pendingRun ? 'pause-outline' : 'play-circle-outline'}
                            onPress={onToggleEnabled}
                            disabled={busy}
                            testID="scheduled-task-toggle"
                        />
                    )}
                    {!fixed && (
                        <WorkspaceButton
                            label={t('scheduledTasks.edit')}
                            icon="create-outline"
                            onPress={onEdit}
                            disabled={busy || !task.config}
                            testID="scheduled-task-edit"
                        />
                    )}
                    <WorkspaceButton
                        label={t('scheduledTasks.remove')}
                        icon="trash-outline"
                        destructive
                        disabled={busy}
                        onPress={onDelete}
                        testID="scheduled-task-delete"
                    />
                </View>
                {launchActive && (
                    <View style={styles.launchStatusRow} accessibilityLiveRegion="polite">
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        <Text style={styles.meta}>{t('scheduledTasks.openingSession')}</Text>
                    </View>
                )}
            </View>

            <View
                style={[styles.healthStrip, stackHealthStrip && styles.healthStripStacked]}
                testID="scheduled-task-health-strip"
            >
                <HealthCell
                    label={t('scheduledTasks.currentRun')}
                    value={latestRunStatusValue}
                    detail={latestRunDetail}
                    tone={latestRunTone}
                    link={latestRunOpensSession}
                    expanded={latestRun && !latestRunOpensSession ? auditRunId === latestRun.id : undefined}
                    trailingIcon={
                        latestRun
                            ? (latestRunOpensSession
                                ? 'open-outline'
                                : (auditRunId === latestRun.id ? 'chevron-up' : 'chevron-down'))
                            : undefined
                    }
                    onPress={handlePressLatestRun}
                    showDivider={false}
                    stacked={stackHealthStrip}
                    testID="scheduled-task-health-latest-run"
                />
                <HealthCell
                    label={t('scheduledTasks.nextRun')}
                    value={nextRunValue}
                    detail={nextRunDetail}
                    tone={nextRunTone}
                    showDivider
                    stacked={stackHealthStrip}
                    testID="scheduled-task-health-next-run"
                />
                <HealthCell
                    label={t('scheduledTasks.sessionBindingMode')}
                    value={sessionHealthValue}
                    detail={sessionHealthDetail}
                    icon={!fixed && selectedBoundSessionId && selectedBoundSessionName ? 'chatbubble-outline' : undefined}
                    trailingIcon={!fixed && selectedBoundSessionId && selectedBoundSessionName ? 'open-outline' : undefined}
                    link={!fixed && Boolean(selectedBoundSessionId && selectedBoundSessionName)}
                    onPress={!fixed && selectedBoundSessionId && selectedBoundSessionName
                        ? () => onOpenSession(selectedBoundSessionId)
                        : undefined}
                    showDivider
                    stacked={stackHealthStrip}
                    testID={!fixed && selectedBoundSessionId && selectedBoundSessionName
                        ? 'scheduled-task-detail-bound-session'
                        : 'scheduled-task-health-session'}
                />
            </View>

            <View style={[styles.mainGrid, detailTwoColumn && styles.mainGridTwoColumn]}>
                <View style={detailTwoColumn ? styles.primaryColumnTwoColumn : styles.primaryColumnStacked}>
                    {isWebhookOnly && webhookCard}

                    <DetailCard
                        title={fixed ? t('scheduledTasks.audit.fixedProgram') : t('scheduledTasks.instruction')}
                        headerAction={
                            !fixed && task.config?.prompt ? (
                                <CardHeaderAction
                                    label={t(copiedKey === 'prompt' ? 'common.copied' : 'common.copy')}
                                    icon={copiedKey === 'prompt' ? 'checkmark-outline' : 'copy-outline'}
                                    onElevatedSurface
                                    onPress={() => onCopyText('prompt', task.config!.prompt)}
                                    testID="scheduled-task-copy-prompt"
                                />
                            ) : undefined
                        }
                        testID="scheduled-task-prompt-card"
                    >
                        <View style={styles.promptBody}>
                            <Text
                                selectable
                                numberOfLines={isLongPrompt && !promptExpanded ? 10 : undefined}
                                style={[styles.promptText, webWrapText]}
                            >
                                {promptText}
                            </Text>
                            {isLongPrompt && (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: promptExpanded }}
                                    hitSlop={6}
                                    onPress={() => setPromptExpanded(value => !value)}
                                    onHoverIn={() => setPromptToggleHovered(true)}
                                    onHoverOut={() => setPromptToggleHovered(false)}
                                    onFocus={() => setPromptToggleFocused(true)}
                                    onBlur={() => setPromptToggleFocused(false)}
                                    testID="scheduled-task-prompt-toggle"
                                    style={({ pressed }) => [
                                        styles.promptToggle,
                                        (promptToggleHovered || pressed) && styles.pressed,
                                        promptToggleFocused && styles.focused,
                                    ]}
                                >
                                    <Text style={styles.promptToggleText}>
                                        {t(promptExpanded ? 'scheduledTasks.collapsePrompt' : 'scheduledTasks.expandPrompt')}
                                    </Text>
                                    <Ionicons
                                        name={promptExpanded ? 'chevron-up' : 'chevron-down'}
                                        size={14}
                                        color={theme.colors.textLink}
                                    />
                                </Pressable>
                            )}
                        </View>
                    </DetailCard>

                    <DetailCard
                        title={t('scheduledTasks.executionSection')}
                        headerAction={
                            canEdit ? (
                                <CardHeaderAction
                                    label={t('scheduledTasks.edit')}
                                    icon="create-outline"
                                    disabled={busy}
                                    onElevatedSurface
                                    onPress={onEdit}
                                    testID="scheduled-task-execution-edit"
                                />
                            ) : undefined
                        }
                        testID="scheduled-task-execution-card"
                    >
                        <DetailPropertyRow label={t('scheduledTasks.machine')} isFirst>
                            <View style={styles.inlineValueRow}>
                                <Text style={[styles.propertyValue, webWrapText]}>{machineName}</Text>
                                {machine ? (
                                    <View style={styles.machineStatusPill}>
                                        <View
                                            style={[
                                                styles.statusDot,
                                                {
                                                    backgroundColor: resolveToneColor(
                                                        theme,
                                                        machineOnline ? 'success' : 'idle',
                                                    ),
                                                },
                                            ]}
                                        />
                                        <Text style={styles.machineStatusText}>
                                            {t(machineOnline ? 'status.online' : 'status.offline')}
                                        </Text>
                                    </View>
                                ) : null}
                            </View>
                        </DetailPropertyRow>

                        {fixed ? null : !task.config ? (
                            <DetailPropertyRow label={t('scheduledTasks.executionSettings')}>
                                <Text style={styles.meta}>{t('scheduledTasks.operationError')}</Text>
                            </DetailPropertyRow>
                        ) : (
                            <>
                                <DetailPropertyRow label={t('scheduledTasks.engine')}>
                                    <Text style={styles.propertyValue}>
                                        {getAgentDisplayName(task.config.agent)}
                                    </Text>
                                </DetailPropertyRow>

                                {showModel && (
                                    <DetailPropertyRow label={t('scheduledTasks.model')} testID="scheduled-task-model-row">
                                        <Text
                                            selectable={Boolean(task.config.model)}
                                            style={task.config.model ? [styles.monoValue, webWrapText] : styles.propertyValue}
                                        >
                                            {task.config.model ?? t('scheduledTasks.defaultModel')}
                                        </Text>
                                    </DetailPropertyRow>
                                )}

                                {showEffort && (
                                    <DetailPropertyRow label={t('scheduledTasks.effort')} testID="scheduled-task-effort-row">
                                        <Text style={styles.propertyValue}>
                                            {formatEffortLabel(task.config.effort, t)}
                                        </Text>
                                    </DetailPropertyRow>
                                )}

                                <DetailPropertyRow label={t('scheduledTasks.permissions')} testID="scheduled-task-permissions-row">
                                    {isYoloPermission ? (
                                        <View
                                            style={[
                                                styles.permissionPill,
                                                { borderColor: resolveToneColor(theme, 'warning') },
                                            ]}
                                            testID="scheduled-task-permission-yolo"
                                        >
                                            <Ionicons
                                                name="flash-outline"
                                                size={13}
                                                color={resolveToneColor(theme, 'warning')}
                                            />
                                            <Text style={styles.permissionPillText}>
                                                {t(getPermissionDisplayKey(displayPermission))}
                                            </Text>
                                        </View>
                                    ) : (
                                        <Text style={styles.propertyValue}>
                                            {t(getPermissionDisplayKey(displayPermission))}
                                        </Text>
                                    )}
                                </DetailPropertyRow>

                                <DetailPropertyRow
                                    label={t('scheduledTasks.sessionBindingMode')}
                                    stacked={stackLongRows}
                                    testID="scheduled-task-session-row"
                                >
                                    <View style={styles.sessionValueStack}>
                                        <Text style={styles.propertyValue}>{t(sessionSummary.labelKey)}</Text>
                                        {selectedBoundSessionId && selectedBoundSessionName ? (
                                            <Pressable
                                                accessibilityRole="link"
                                                hitSlop={6}
                                                onPress={() => onOpenSession(selectedBoundSessionId)}
                                                onHoverIn={() => setSessionLinkHovered(true)}
                                                onHoverOut={() => setSessionLinkHovered(false)}
                                                onFocus={() => setSessionLinkFocused(true)}
                                                onBlur={() => setSessionLinkFocused(false)}
                                                testID="scheduled-task-execution-session-link"
                                                style={({ pressed }) => [
                                                    styles.inlineLinkButton,
                                                    (sessionLinkHovered || pressed) && styles.pressed,
                                                    sessionLinkFocused && styles.focused,
                                                ]}
                                            >
                                                <Ionicons name="chatbubble-outline" size={13} color={theme.colors.textLink} />
                                                <Text style={styles.inlineLinkText} numberOfLines={1}>
                                                    {selectedBoundSessionName}
                                                </Text>
                                            </Pressable>
                                        ) : null}
                                    </View>
                                </DetailPropertyRow>
                            </>
                        )}

                        {directory ? (
                            <DetailPropertyRow
                                label={t('scheduledTasks.directory')}
                                stacked={stackLongRows}
                                testID="scheduled-task-directory-row"
                            >
                                <View style={styles.directoryValueRow}>
                                    <Text selectable style={[styles.directoryValue, webWrapText]} testID="scheduled-task-directory-value">
                                        {directory}
                                    </Text>
                                    <CardHeaderAction
                                        label={t(copiedKey === 'directory' ? 'common.copied' : 'common.copy')}
                                        icon={copiedKey === 'directory' ? 'checkmark-outline' : 'copy-outline'}
                                        onPress={() => onCopyText('directory', directory)}
                                        testID="scheduled-task-copy-directory"
                                    />
                                </View>
                            </DetailPropertyRow>
                        ) : null}
                    </DetailCard>

                    <DetailCard
                        title={t('scheduledTasks.scheduleSection')}
                        headerAction={
                            canEdit ? (
                                <CardHeaderAction
                                    label={t('scheduledTasks.edit')}
                                    icon="create-outline"
                                    disabled={busy}
                                    onElevatedSurface
                                    onPress={onEdit}
                                    testID="scheduled-task-schedule-edit"
                                />
                            ) : undefined
                        }
                        testID="scheduled-task-schedule-card"
                    >
                        <DetailPropertyRow label={t('scheduledTasks.audit.schedule')} isFirst>
                            <Text style={styles.propertyValue}>
                                {fixed && !task.enabled
                                    ? t('scheduledTasks.audit.timePlanOff')
                                    : formatScheduleRule(task.rule, t)}
                            </Text>
                        </DetailPropertyRow>
                        {!isWebhookOnly && (
                            <DetailPropertyRow label={t('scheduledTasks.timezone')} testID="scheduled-task-timezone-row">
                                <Text style={[styles.monoValue, webWrapText]}>{task.rule.timezone}</Text>
                            </DetailPropertyRow>
                        )}
                        <DetailPropertyRow label={t('scheduledTasks.notification')} testID="scheduled-task-notification-row">
                            <Text style={styles.propertyValue}>
                                {t(getNotificationPolicyDisplayKey(task.notificationPolicy))}
                            </Text>
                        </DetailPropertyRow>
                    </DetailCard>

                    {!isWebhookOnly && webhookCard}
                </View>

                <View style={detailTwoColumn ? styles.runsRailColumn : styles.runsStackedColumn}>
                    {runsCard}
                </View>
            </View>
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    detailRoot: { gap: 16 },
    backRow: { alignItems: 'flex-start' },
    detailHeader: { gap: 10 },
    headingRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
    heading: {
        color: theme.colors.text,
        fontSize: 22,
        lineHeight: 28,
        flexShrink: 1,
        maxWidth: '100%',
        ...Typography.default('semiBold'),
    },
    headerStatusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 3,
        paddingHorizontal: 9,
        borderRadius: 999,
        borderWidth: 1,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    headerStatusPillText: { fontSize: 12, ...Typography.default('semiBold') },
    headerSubtitle: { color: theme.colors.textSecondary, fontSize: 13.5, lineHeight: 20 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 2 },
    launchStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    button: {
        minHeight: 38,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 9,
        backgroundColor: theme.colors.surface,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },
    buttonCompact: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
    },
    buttonText: { color: theme.colors.text, fontSize: 13.5, ...Typography.default('semiBold') },
    buttonTextCompact: { fontSize: 12.5 },
    destructiveText: { color: theme.colors.textDestructive },
    selected: { backgroundColor: theme.colors.surfaceSelected },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    elevatedPressed: { backgroundColor: theme.colors.surfaceSelected },
    focused: { borderColor: theme.colors.textLink },
    disabled: { opacity: 0.45 },
    statusDot: { width: 7, height: 7, borderRadius: 4, flexShrink: 0 },

    healthStrip: {
        flexDirection: 'row',
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
    },
    healthStripStacked: { flexDirection: 'column' },
    healthCell: {
        minWidth: 0,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 4,
    },
    healthCellRow: { flex: 1 },
    healthCellStacked: { width: '100%' },
    healthCellInteractive: { borderWidth: 1, borderColor: 'transparent' },
    healthCellFocused: {
        borderColor: theme.colors.textLink,
        borderLeftColor: theme.colors.textLink,
        borderTopColor: theme.colors.textLink,
    },
    healthCellLeftDivider: {
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.divider,
    },
    healthCellTopDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    healthLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    healthLabel: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 16, flexShrink: 1 },
    healthValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    healthValue: { color: theme.colors.text, fontSize: 14.5, lineHeight: 20, flexShrink: 1, ...Typography.default('semiBold') },
    healthLinkText: { color: theme.colors.textLink, textDecorationLine: 'underline' },
    healthDetail: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 17 },

    mainGrid: { gap: MAIN_GRID_GAP },
    mainGridTwoColumn: { flexDirection: 'row', alignItems: 'flex-start' },
    primaryColumnTwoColumn: { flex: 1, minWidth: 0, gap: 16 },
    primaryColumnStacked: { width: '100%', gap: 16 },
    runsRailColumn: { width: RUNS_RAIL_WIDTH, flexShrink: 0 },
    runsStackedColumn: { width: '100%' },

    card: {
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    cardHeaderTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
    cardHeaderTitle: {
        color: theme.colors.textSecondary,
        fontSize: 12.5,
        lineHeight: 18,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    cardHeaderBadge: {
        flexShrink: 0,
        paddingHorizontal: 7,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    cardHeaderBadgeText: { color: theme.colors.textSecondary, fontSize: 11.5, ...Typography.default('semiBold') },
    cardHeaderAction: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: 'transparent',
        flexShrink: 0,
    },
    cardHeaderActionText: { color: theme.colors.textSecondary, fontSize: 12, ...Typography.default('semiBold') },
    cardBody: { backgroundColor: theme.colors.surface },
    cardEmptyBody: { paddingHorizontal: 16, paddingVertical: 14 },

    promptBody: { paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
    promptText: { color: theme.colors.text, fontSize: 14.5, lineHeight: 22 },
    promptToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingVertical: 4,
        paddingHorizontal: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    promptToggleText: { color: theme.colors.textLink, fontSize: 13, ...Typography.default('semiBold') },

    propertyRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 16,
        paddingHorizontal: 16,
        paddingVertical: 11,
    },
    propertyRowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 5 },
    propertyRowBorder: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    propertyLabel: {
        width: 116,
        flexShrink: 0,
        color: theme.colors.textSecondary,
        fontSize: 13,
        lineHeight: 19,
    },
    propertyLabelStacked: { width: 'auto' },
    propertyValueContainer: { minWidth: 0 },
    propertyValueContainerRow: { flex: 1 },
    propertyValueContainerStacked: { width: '100%' },
    propertyValue: { color: theme.colors.text, fontSize: 13.5, lineHeight: 19 },
    monoValue: {
        color: theme.colors.text,
        fontSize: 12.5,
        lineHeight: 19,
        ...Typography.mono(),
    },
    inlineValueRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    machineStatusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    machineStatusText: { color: theme.colors.textSecondary, fontSize: 11.5 },
    permissionPill: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        maxWidth: '100%',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 7,
        borderWidth: 1,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    permissionPillText: { color: theme.colors.text, fontSize: 13.5, lineHeight: 19, flexShrink: 1 },
    sessionValueStack: { gap: 4, minWidth: 0 },
    inlineLinkButton: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 5,
        paddingVertical: 2,
        paddingHorizontal: 4,
        marginLeft: -4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'transparent',
        maxWidth: '100%',
    },
    inlineLinkText: { color: theme.colors.textLink, fontSize: 13, textDecorationLine: 'underline', flexShrink: 1 },
    directoryValueRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minWidth: 0 },
    directoryValue: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.text,
        fontSize: 12.5,
        lineHeight: 19,
        ...Typography.mono(),
    },

    webhookCardBody: { paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
    webhookToggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    webhookToggleCopy: { flex: 1, minWidth: 0, gap: 2 },
    webhookToggleTitle: { color: theme.colors.text, fontSize: 13.5, ...Typography.default('semiBold') },
    webhookUrlBlock: {
        gap: 10,
        paddingTop: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    webhookField: { gap: 4 },
    webhookCode: {
        color: theme.colors.text,
        backgroundColor: theme.colors.input.background,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 8,
        padding: 10,
        fontSize: 12,
        lineHeight: 18,
        ...Typography.mono(),
    },

    runItem: { paddingHorizontal: 14, paddingVertical: 12, gap: 6 },
    runItemBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.divider },
    runHeaderRow: { gap: 2 },
    runStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    runTitle: { color: theme.colors.text, fontSize: 13.5, ...Typography.default('semiBold') },
    runMetaInline: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 17 },
    runActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingTop: 4 },
    showMoreRow: {
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        alignItems: 'center',
    },
    meta: { color: theme.colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
    failureText: { color: theme.colors.textDestructive, fontSize: 12.5, lineHeight: 18 },
    audit: {
        marginTop: 6,
        padding: 10,
        gap: 6,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    auditTitle: { color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') },
    auditTimeline: { paddingVertical: 2, gap: 8 },
    auditEvent: { flexDirection: 'row', gap: 8 },
    auditDot: { marginTop: 6, height: 7, width: 7, borderRadius: 4, backgroundColor: theme.colors.textSecondary },
    auditEventText: { flex: 1, minWidth: 0 },
    auditEventLabel: { color: theme.colors.text, fontSize: 13 },
    loading: { padding: 20 },
}));
