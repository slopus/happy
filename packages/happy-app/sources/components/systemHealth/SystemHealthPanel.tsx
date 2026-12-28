import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    combineHealthLevels,
    getDiskFreePercent,
    getMemoryUsedPercent,
    HEALTH_THRESHOLDS,
    type HealthLevel,
    type MachineHealthInspectResponse,
} from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import type { MachineHealthRow, SystemHealthController } from '@/hooks/useSystemHealth';
import {
    formatBytesCompact,
    formatClockTime,
    formatHealthAlertMessage,
    formatMsCompact,
    formatUptimeCompact,
    getHealthLevelColor,
    getHealthLevelLabel,
} from './systemHealthFormat';
import { canOpenMachineOpsBot } from './machineOpsBotHelpers';

export type SystemHealthTab = 'overview' | 'machines' | 'runtime';

export interface SystemHealthPanelProps {
    controller: SystemHealthController;
    onClose?: () => void;
    onOpenMachine?: (machineId: string) => void;
    onOpenOpsBot?: (row: MachineHealthRow, inspection?: MachineHealthInspectResponse) => void | Promise<void>;
    openingOpsBotMachineId?: string | null;
    opsBotError?: { machineId: string; message: string } | null;
    firstFocusableRef?: React.RefObject<any>;
}

const InteractiveButton = React.forwardRef<any, {
    accessibilityLabel?: string;
    accessibilityRole?: 'button' | 'tab';
    accessibilityState?: { selected?: boolean; disabled?: boolean };
    disabled?: boolean;
    onPress?: () => void;
    style?: any;
    testID?: string;
    children: React.ReactNode;
}>(function InteractiveButton({
    accessibilityLabel,
    accessibilityRole = 'button',
    accessibilityState,
    disabled,
    onPress,
    style,
    testID,
    children,
}, ref) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            ref={ref}
            accessibilityLabel={accessibilityLabel}
            accessibilityRole={accessibilityRole}
            accessibilityState={{ ...accessibilityState, disabled: Boolean(disabled) }}
            disabled={disabled}
            onBlur={() => setFocused(false)}
            onFocus={() => setFocused(true)}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={onPress}
            style={({ pressed }) => [
                style,
                !disabled && (pressed || hovered) && styles.surfacePressed,
                focused && styles.focusedOutline,
                disabled && styles.disabledOpacity,
            ]}
            testID={testID}
        >
            {children}
        </Pressable>
    );
});

function MeterBar({ percent, level }: { percent: number; level: HealthLevel }) {
    const { theme } = useUnistyles();
    const clamped = Math.max(0, Math.min(100, percent));
    const fillColor = getHealthLevelColor(level, theme.colors);
    return (
        <View style={styles.meterTrack}>
            <View style={[styles.meterFill, { width: `${clamped}%`, backgroundColor: fillColor }]} />
        </View>
    );
}

function MetricRow({ label, value, level }: { label: string; value: string; level?: HealthLevel }) {
    const { theme } = useUnistyles();
    const valueColor = level && level !== 'healthy'
        ? getHealthLevelColor(level, theme.colors)
        : theme.colors.text;
    return (
        <View style={styles.metricRow}>
            <Text style={styles.metricLabel} numberOfLines={1}>{label}</Text>
            <Text style={[styles.metricValue, { color: valueColor }]} numberOfLines={1}>{value}</Text>
        </View>
    );
}

function swapLevel(swapUsedBytes: number | null): HealthLevel {
    if (swapUsedBytes === null) return 'healthy';
    if (swapUsedBytes >= HEALTH_THRESHOLDS.swapCriticalBytes) return 'critical';
    if (swapUsedBytes >= HEALTH_THRESHOLDS.swapWarningBytes) return 'warning';
    return 'healthy';
}

function memLevel(pct: number): HealthLevel {
    if (pct >= HEALTH_THRESHOLDS.memUsedCriticalPct) return 'critical';
    if (pct >= HEALTH_THRESHOLDS.memUsedWarningPct) return 'warning';
    return 'healthy';
}

function rssLevel(rssBytes: number): HealthLevel {
    if (rssBytes >= HEALTH_THRESHOLDS.daemonRssCriticalBytes) return 'critical';
    if (rssBytes >= HEALTH_THRESHOLDS.daemonRssWarningBytes) return 'warning';
    return 'healthy';
}

function serverRssLevel(rssBytes: number): HealthLevel {
    if (rssBytes >= HEALTH_THRESHOLDS.serverRssCriticalBytes) return 'critical';
    if (rssBytes >= HEALTH_THRESHOLDS.serverRssWarningBytes) return 'warning';
    return 'healthy';
}

function eventLoopLevel(lagMs: number): HealthLevel {
    if (lagMs >= HEALTH_THRESHOLDS.eventLoopCriticalMs) return 'critical';
    if (lagMs >= HEALTH_THRESHOLDS.eventLoopWarningMs) return 'warning';
    return 'healthy';
}

function workersLevel(count: number): HealthLevel {
    if (count >= HEALTH_THRESHOLDS.workersCriticalCount) return 'critical';
    if (count >= HEALTH_THRESHOLDS.workersWarningCount) return 'warning';
    return 'healthy';
}

function diskLevel(diskAvailableBytes: number | null, diskFreePct: number | null): HealthLevel {
    if (diskAvailableBytes === null) return 'healthy';
    if (
        diskAvailableBytes < HEALTH_THRESHOLDS.diskAvailCriticalBytes
        || (diskFreePct !== null && diskFreePct < HEALTH_THRESHOLDS.diskAvailCriticalPct)
    ) {
        return 'critical';
    }
    if (
        diskAvailableBytes < HEALTH_THRESHOLDS.diskAvailWarningBytes
        || (diskFreePct !== null && diskFreePct < HEALTH_THRESHOLDS.diskAvailWarningPct)
    ) {
        return 'warning';
    }
    return 'healthy';
}

function MachineHealthCard({
    row,
    inspection,
    isInspecting,
    inspectError,
    onInspect,
    onOpenMachine,
    onOpenOpsBot,
    isOpeningOpsBot,
    isOpsBotBusy,
    opsBotError,
}: {
    row: MachineHealthRow;
    inspection?: MachineHealthInspectResponse;
    isInspecting: boolean;
    inspectError?: string;
    onInspect: () => void;
    onOpenMachine?: () => void;
    onOpenOpsBot?: () => void;
    isOpeningOpsBot?: boolean;
    isOpsBotBusy?: boolean;
    opsBotError?: string | null;
}) {
    const { theme } = useUnistyles();
    const statusColor = row.online
        ? getHealthLevelColor(row.level, theme.colors)
        : theme.colors.status.disconnected;
    const health = row.health;
    const usedPct = health ? getMemoryUsedPercent(health) : 0;
    const swapPct = health && health.swapTotalBytes && health.swapTotalBytes > 0 && health.swapUsedBytes !== null
        ? Math.min(100, (health.swapUsedBytes / health.swapTotalBytes) * 100)
        : 0;
    const diskFreePct = health ? getDiskFreePercent(health) : null;
    const workerCount = health ? (health.workerProcessCount ?? health.trackedSessions) : 0;

    return (
        <View style={styles.card} testID={`system-health-machine-${row.machine.id}`}>
            <View style={styles.cardHeader}>
                <View style={styles.cardTitleRow}>
                    <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                    <Text style={styles.cardTitle} numberOfLines={1}>{row.name}</Text>
                    <Text style={[styles.statusTag, { color: statusColor }]}>
                        {row.online ? getHealthLevelLabel(row.level) : t('systemHealth.offline')}
                    </Text>
                </View>
                <View style={styles.cardActions}>
                    {row.online ? (
                        <InteractiveButton
                            accessibilityLabel={`${t('systemHealth.deepInspect')} ${row.name}`}
                            disabled={isInspecting}
                            onPress={onInspect}
                            style={styles.actionChip}
                            testID={`system-health-inspect-${row.machine.id}`}
                        >
                            {isInspecting ? (
                                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            ) : (
                                <Ionicons name="search-outline" size={13} color={theme.colors.textSecondary} />
                            )}
                            <Text style={styles.actionChipText}>
                                {isInspecting ? t('systemHealth.inspecting') : t('systemHealth.deepInspect')}
                            </Text>
                        </InteractiveButton>
                    ) : null}
                    {onOpenMachine ? (
                        <InteractiveButton
                            accessibilityLabel={`${t('systemHealth.openMachine')} ${row.name}`}
                            onPress={onOpenMachine}
                            style={styles.actionChip}
                            testID={`system-health-open-machine-${row.machine.id}`}
                        >
                            <Text style={styles.actionChipText}>{t('systemHealth.openMachine')}</Text>
                            <Ionicons name="chevron-forward" size={13} color={theme.colors.textSecondary} />
                        </InteractiveButton>
                    ) : null}
                </View>
            </View>

            {!health ? (
                <Text style={styles.mutedHint}>
                    {row.online ? t('systemHealth.waitingTelemetry') : t('systemHealth.offline')}
                </Text>
            ) : (
                <View style={styles.metricsBody}>
                    {!row.online ? (
                        <Text style={styles.mutedHint}>
                            {t('systemHealth.offlineCachedHint', { time: formatClockTime(health.sampledAt) })}
                        </Text>
                    ) : null}
                    <MetricRow
                        label={t('systemHealth.cpuLoad')}
                        value={`${health.loadAvg1m.toFixed(2)} / ${health.cpuCount}c (${health.loadAvg5m.toFixed(2)} 5m)`}
                        level={row.online
                            ? (health.loadAvg1m / health.cpuCount >= HEALTH_THRESHOLDS.cpuLoadRatioCritical
                                ? 'critical'
                                : health.loadAvg1m / health.cpuCount >= HEALTH_THRESHOLDS.cpuLoadRatioWarning
                                    ? 'warning'
                                    : 'healthy')
                            : undefined}
                    />
                    <View style={styles.meterGroup}>
                        <MetricRow
                            label={t('systemHealth.memory')}
                            value={`${usedPct.toFixed(0)}% · ${formatBytesCompact(Math.max(0, health.memTotalBytes - health.memAvailableBytes))} / ${formatBytesCompact(health.memTotalBytes)}`}
                            level={row.online ? memLevel(usedPct) : undefined}
                        />
                        <MeterBar percent={usedPct} level={row.online ? memLevel(usedPct) : 'healthy'} />
                    </View>
                    {health.swapUsedBytes !== null ? (
                        <View style={styles.meterGroup}>
                            <MetricRow
                                label={t('systemHealth.swap')}
                                value={`${formatBytesCompact(health.swapUsedBytes)}${health.swapTotalBytes ? ` / ${formatBytesCompact(health.swapTotalBytes)}` : ''}`}
                                level={row.online ? swapLevel(health.swapUsedBytes) : undefined}
                            />
                            {health.swapTotalBytes ? (
                                <MeterBar percent={swapPct} level={row.online ? swapLevel(health.swapUsedBytes) : 'healthy'} />
                            ) : null}
                        </View>
                    ) : null}
                    <MetricRow
                        label={t('systemHealth.daemonRss')}
                        value={`${formatBytesCompact(health.daemonRssBytes)} · ${t('systemHealth.eventLoop')} ${formatMsCompact(health.eventLoopLagMs)}`}
                        level={row.online
                            ? combineHealthLevels([rssLevel(health.daemonRssBytes), eventLoopLevel(health.eventLoopLagMs)])
                            : undefined}
                    />
                    <MetricRow
                        label={t('systemHealth.workers')}
                        value={`${workerCount} (${t('systemHealth.labelTracked', { count: health.trackedSessions })}${health.providerProcessCount !== null ? ` · ${t('systemHealth.labelCliCount', { count: health.providerProcessCount })}` : ''})`}
                        level={row.online ? workersLevel(workerCount) : undefined}
                    />
                    {health.diskAvailableBytes !== null ? (
                        <MetricRow
                            label={t('systemHealth.diskFree')}
                            value={`${formatBytesCompact(health.diskAvailableBytes)}${diskFreePct !== null ? ` (${diskFreePct.toFixed(0)}%)` : ''}`}
                            level={row.online ? diskLevel(health.diskAvailableBytes, diskFreePct) : undefined}
                        />
                    ) : null}
                </View>
            )}

            {inspectError ? (
                <Text style={[styles.inspectNotice, { color: theme.colors.status.error }]}>
                    {t('systemHealth.inspectFailed')}
                </Text>
            ) : null}

            {inspection ? (
                <View style={styles.inspectBox}>
                    <Text
                        style={[
                            styles.inspectSummary,
                            {
                                color: inspection.untrackedWorkerCount > 0
                                    ? getHealthLevelColor('warning', theme.colors)
                                    : getHealthLevelColor('healthy', theme.colors),
                            },
                        ]}
                    >
                        {inspection.untrackedWorkerCount > 0
                            ? t('systemHealth.untrackedWorkers', { count: inspection.untrackedWorkerCount })
                            : t('systemHealth.allWorkersTracked')}
                    </Text>
                    {inspection.processBreakdown.length > 0 ? (
                        <View style={styles.breakdownList}>
                            {inspection.processBreakdown.slice(0, 5).map((item) => (
                                <View key={item.agent} style={styles.metricRow}>
                                    <Text style={styles.monoSmall}>{item.agent} ×{item.count}</Text>
                                    <Text style={styles.monoSmall}>{formatBytesCompact(item.totalRssBytes)}</Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {inspection.topProcesses.length > 0 ? (
                        <View style={styles.topProcessList}>
                            <Text style={styles.subHeading}>{t('systemHealth.topProcesses')}</Text>
                            {inspection.topProcesses.slice(0, 5).map((proc) => (
                                <View key={proc.pid} style={styles.metricRow}>
                                    <Text style={styles.monoSmall} numberOfLines={1}>
                                        #{proc.pid} {proc.role}
                                        {!proc.tracked ? ` [${t('systemHealth.untrackedBadge')}]` : ''}
                                    </Text>
                                    <Text style={styles.monoSmall}>
                                        {formatBytesCompact(proc.rssBytes)}
                                        {proc.elapsedSec !== null ? ` · ${formatUptimeCompact(proc.elapsedSec)}` : ''}
                                    </Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                </View>
            ) : null}
            {canOpenMachineOpsBot(row) && onOpenOpsBot ? (
                <View style={styles.opsBotFooter}>
                    <InteractiveButton
                        accessibilityLabel={row.alerts.length > 0
                            ? t('systemHealth.openOpsBotAlerts', { count: row.alerts.length })
                            : t('systemHealth.openOpsBotHealthy')}
                        disabled={Boolean(isOpeningOpsBot || isOpsBotBusy)}
                        onPress={onOpenOpsBot}
                        style={[
                            styles.opsBotButton,
                            row.alerts.length > 0 && {
                                borderColor: statusColor,
                                backgroundColor: theme.colors.surfaceHigh,
                            },
                        ]}
                        testID={`system-health-ops-bot-${row.machine.id}`}
                    >
                        <View style={styles.opsBotButtonLeft}>
                            {isOpeningOpsBot ? (
                                <ActivityIndicator size="small" color={row.alerts.length > 0 ? statusColor : theme.colors.textSecondary} />
                            ) : (
                                <Ionicons
                                    name={row.alerts.length > 0 ? 'flash-outline' : 'server-outline'}
                                    size={14}
                                    color={row.alerts.length > 0 ? statusColor : theme.colors.textSecondary}
                                />
                            )}
                            <Text
                                style={[
                                    styles.opsBotButtonText,
                                    row.alerts.length > 0 && { color: statusColor },
                                ]}
                                numberOfLines={1}
                            >
                                {isOpeningOpsBot
                                    ? t('systemHealth.openingOpsBot')
                                    : row.alerts.length > 0
                                        ? t('systemHealth.openOpsBotAlerts', { count: row.alerts.length })
                                        : t('systemHealth.openOpsBotHealthy')}
                            </Text>
                        </View>
                        <Ionicons
                            name="chevron-forward"
                            size={14}
                            color={row.alerts.length > 0 ? statusColor : theme.colors.textSecondary}
                        />
                    </InteractiveButton>
                    {opsBotError ? (
                        <Text style={[styles.inspectNotice, { color: theme.colors.status.error }]}>
                            {opsBotError}
                        </Text>
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

export const SystemHealthPanel = React.memo(function SystemHealthPanel({
    controller,
    onClose,
    onOpenMachine,
    onOpenOpsBot,
    openingOpsBotMachineId,
    opsBotError,
    firstFocusableRef,
}: SystemHealthPanelProps) {
    const { theme } = useUnistyles();
    const [tab, setTab] = React.useState<SystemHealthTab>('overview');
    const [selectedMachineId, setSelectedMachineId] = React.useState<string | null>(null);
    const overallColor = getHealthLevelColor(controller.overallLevel, theme.colors);
    const server = controller.serverHealth;
    const client = controller.clientPerf;

    const activeMachineRow = React.useMemo(() => {
        if (controller.machineRows.length === 0) return null;
        if (selectedMachineId) {
            const matched = controller.machineRows.find((row) => row.machine.id === selectedMachineId);
            if (matched) return matched;
        }
        return controller.machineRows[0];
    }, [controller.machineRows, selectedMachineId]);

    const showMachines = tab === 'overview' || tab === 'machines';
    const showRuntime = tab === 'overview' || tab === 'runtime';

    return (
        <View style={styles.panel} testID="system-health-panel">
            <View style={styles.header}>
                <View style={styles.headerLeft}>
                    <View style={[styles.statusDotLarge, { backgroundColor: overallColor }]} />
                    <View style={styles.headerText}>
                        <Text style={styles.title} numberOfLines={1}>{t('systemHealth.title')}</Text>
                        <Text style={styles.subtitle} numberOfLines={1}>
                            {getHealthLevelLabel(controller.overallLevel)}
                            {controller.alerts.length > 0
                                ? ` · ${t('systemHealth.activeAlerts', { count: controller.alerts.length })}`
                                : ''}
                            {controller.lastRefreshedAt
                                ? ` · ${t('systemHealth.updatedAt', { time: formatClockTime(controller.lastRefreshedAt) })}`
                                : ''}
                        </Text>
                    </View>
                </View>
                <View style={styles.headerActions}>
                    <InteractiveButton
                        accessibilityLabel={t('systemHealth.refresh')}
                        disabled={controller.isRefreshing}
                        onPress={() => { void controller.refresh(); }}
                        style={styles.iconBtn}
                        testID="system-health-refresh-button"
                    >
                        {controller.isRefreshing ? (
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        ) : (
                            <Ionicons name="refresh-outline" size={16} color={theme.colors.textSecondary} />
                        )}
                    </InteractiveButton>
                    {onClose ? (
                        <InteractiveButton
                            ref={firstFocusableRef}
                            accessibilityLabel={t('systemHealth.close')}
                            onPress={onClose}
                            style={styles.iconBtn}
                            testID="system-health-close-button"
                        >
                            <Ionicons name="close-outline" size={18} color={theme.colors.textSecondary} />
                        </InteractiveButton>
                    ) : null}
                </View>
            </View>

            {/* Tabs */}
            <View style={styles.tabs}>
                {(['overview', 'machines', 'runtime'] as const).map((key) => {
                    const active = tab === key;
                    const label = key === 'overview'
                        ? t('systemHealth.tabOverview')
                        : key === 'machines'
                            ? t('systemHealth.tabMachines')
                            : t('systemHealth.tabRuntime');
                    return (
                        <InteractiveButton
                            key={key}
                            ref={!onClose && key === 'overview' ? firstFocusableRef : undefined}
                            accessibilityLabel={label}
                            accessibilityRole="tab"
                            accessibilityState={{ selected: active }}
                            onPress={() => setTab(key)}
                            style={[styles.tab, active && styles.tabActive]}
                            testID={`system-health-tab-${key}`}
                        >
                            <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
                        </InteractiveButton>
                    );
                })}
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                {/* Active alerts card (inside scroll so sub-tabs get full panel height and all alerts stay reachable) */}
                {tab === 'overview' ? (
                    <View style={styles.alertBanner} testID="system-health-alerts-banner">
                        {controller.alerts.length === 0 ? (
                            <View style={styles.alertRow}>
                                <Ionicons name="checkmark-circle-outline" size={15} color={getHealthLevelColor('healthy', theme.colors)} />
                                <Text style={styles.alertOkText}>{t('systemHealth.noAlerts')}</Text>
                            </View>
                        ) : (
                            <View style={styles.alertList}>
                                <Text style={[styles.alertHeading, { color: overallColor }]}>
                                    {t('systemHealth.activeAlerts', { count: controller.alerts.length })}
                                </Text>
                                {controller.alerts.map((alert, idx) => {
                                    const alertColor = getHealthLevelColor(alert.level, theme.colors);
                                    return (
                                        <View key={`${alert.code}-${alert.targetId ?? idx}`} style={styles.alertRow}>
                                            <Ionicons
                                                name={alert.level === 'critical' ? 'alert-circle-outline' : 'warning-outline'}
                                                size={14}
                                                color={alertColor}
                                            />
                                            <Text style={[styles.alertItemText, { color: alertColor }]}>
                                                {formatHealthAlertMessage(alert)}
                                            </Text>
                                        </View>
                                    );
                                })}
                            </View>
                        )}
                    </View>
                ) : null}
                {showMachines ? (
                    <View style={styles.section}>
                        <View style={styles.sectionHeaderRow}>
                            <Text style={styles.sectionHeading}>{t('systemHealth.machinesTitle')}</Text>
                            {controller.machineRows.length > 1 ? (
                                <Text style={styles.sectionCount}>{controller.machineRows.length}</Text>
                            ) : null}
                        </View>
                        {controller.machineRows.length === 0 ? (
                            <Text style={styles.mutedHint}>{t('systemHealth.noMachines')}</Text>
                        ) : (
                            <>
                                {controller.machineRows.length > 1 ? (
                                    <View
                                        accessibilityRole="tablist"
                                        style={styles.machineSwitcher}
                                        testID="system-health-machine-switcher"
                                    >
                                        {controller.machineRows.map((row) => {
                                            const selected = activeMachineRow?.machine.id === row.machine.id;
                                            const dotColor = row.online
                                                ? getHealthLevelColor(row.level, theme.colors)
                                                : theme.colors.status.disconnected;
                                            return (
                                                <InteractiveButton
                                                    key={row.machine.id}
                                                    accessibilityLabel={row.alerts.length > 0
                                                        ? `${row.name} (${t('systemHealth.activeAlerts', { count: row.alerts.length })})`
                                                        : `${row.name} (${row.online ? getHealthLevelLabel(row.level) : t('systemHealth.offline')})`}
                                                    accessibilityRole="tab"
                                                    accessibilityState={{ selected }}
                                                    onPress={() => setSelectedMachineId(row.machine.id)}
                                                    style={[
                                                        styles.machinePill,
                                                        selected && styles.machinePillActive,
                                                    ]}
                                                    testID={`system-health-machine-pill-${row.machine.id}`}
                                                >
                                                    <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                                                    <Text
                                                        style={[
                                                            styles.machinePillText,
                                                            selected && styles.machinePillTextActive,
                                                        ]}
                                                        numberOfLines={1}
                                                    >
                                                        {row.name}
                                                    </Text>
                                                    {!row.online ? (
                                                        <Text style={styles.machinePillMeta}>{t('systemHealth.offline')}</Text>
                                                    ) : row.alerts.length > 0 ? (
                                                        <Text style={[styles.machinePillAlertCount, { color: dotColor }]}>
                                                            {row.alerts.length}
                                                        </Text>
                                                    ) : null}
                                                </InteractiveButton>
                                            );
                                        })}
                                    </View>
                                ) : null}
                                {activeMachineRow ? (
                                    <MachineHealthCard
                                        key={activeMachineRow.machine.id}
                                        row={activeMachineRow}
                                        inspection={controller.inspectionsByMachineId[activeMachineRow.machine.id]}
                                        isInspecting={Boolean(controller.inspectingMachineIds[activeMachineRow.machine.id])}
                                        inspectError={controller.inspectErrorsByMachineId[activeMachineRow.machine.id]}
                                        onInspect={() => { void controller.inspectMachine(activeMachineRow.machine.id); }}
                                        onOpenMachine={onOpenMachine ? () => onOpenMachine(activeMachineRow.machine.id) : undefined}
                                        onOpenOpsBot={onOpenOpsBot
                                            ? () => {
                                                void onOpenOpsBot(
                                                    activeMachineRow,
                                                    controller.inspectionsByMachineId[activeMachineRow.machine.id],
                                                );
                                            }
                                            : undefined}
                                        isOpeningOpsBot={openingOpsBotMachineId === activeMachineRow.machine.id}
                                        isOpsBotBusy={Boolean(openingOpsBotMachineId)}
                                        opsBotError={
                                            !openingOpsBotMachineId && opsBotError?.machineId === activeMachineRow.machine.id
                                                ? opsBotError.message
                                                : null
                                        }
                                    />
                                ) : null}
                            </>
                        )}
                    </View>
                ) : null}

                {showRuntime ? (
                    <>
                        <View style={styles.section}>
                            <Text style={styles.sectionHeading}>{t('systemHealth.serverTitle')}</Text>
                            <View style={styles.card} testID="system-health-server-card">
                                {!server ? (
                                    <Text style={styles.mutedHint}>
                                        {controller.serverError ? t('systemHealth.serverUnavailable') : t('systemHealth.refreshing')}
                                    </Text>
                                ) : (
                                    <View style={styles.metricsBody}>
                                        <MetricRow
                                            label={t('systemHealth.dbPing')}
                                            value={server.dbOk ? formatMsCompact(server.dbPingMs) : t('systemHealth.dbDown')}
                                            level={!server.dbOk
                                                ? 'critical'
                                                : (server.dbPingMs ?? 0) >= HEALTH_THRESHOLDS.serverDbPingCriticalMs
                                                    ? 'critical'
                                                    : (server.dbPingMs ?? 0) >= HEALTH_THRESHOLDS.serverDbPingWarningMs
                                                        ? 'warning'
                                                        : 'healthy'}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.httpRpm')}
                                            value={t('systemHealth.unitReqPerMin', { count: server.requestsPerMin })}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.httpLatency')}
                                            value={`${formatMsCompact(server.latencyP50Ms)} / ${formatMsCompact(server.latencyP95Ms)} (${t('systemHealth.labelMax', { value: formatMsCompact(server.latencyMaxMs) })})`}
                                            level={server.latencyP95Ms >= HEALTH_THRESHOLDS.serverLatencyP95CriticalMs
                                                ? 'critical'
                                                : server.latencyP95Ms >= HEALTH_THRESHOLDS.serverLatencyP95WarningMs
                                                    ? 'warning'
                                                    : 'healthy'}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.httpErrors')}
                                            value={`${server.error5xxCount} / ${server.error4xxCount}`}
                                            level={server.error5xxCount >= HEALTH_THRESHOLDS.server5xxCriticalCount
                                                ? 'critical'
                                                : server.error5xxCount >= HEALTH_THRESHOLDS.server5xxWarningCount
                                                    ? 'warning'
                                                    : 'healthy'}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.serverRss')}
                                            value={`${formatBytesCompact(server.rssBytes)} · ${t('systemHealth.eventLoop')} ${formatMsCompact(server.eventLoopLagMs)}`}
                                            level={combineHealthLevels([serverRssLevel(server.rssBytes), eventLoopLevel(server.eventLoopLagMs)])}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.sockets')}
                                            value={t('systemHealth.socketsBreakdown', {
                                                total: server.sockets.total,
                                                web: server.sockets.userScoped,
                                                machine: server.sockets.machineScoped,
                                                worker: server.sockets.sessionScoped,
                                            })}
                                        />
                                        <MetricRow
                                            label={t('systemHealth.uptime')}
                                            value={formatUptimeCompact(server.uptimeSec)}
                                        />
                                        <View style={styles.routesBox}>
                                            <Text style={styles.subHeading}>{t('systemHealth.topRoutes')}</Text>
                                            {server.topRoutes.length === 0 ? (
                                                <Text style={styles.mutedHint}>{t('systemHealth.noRoutes')}</Text>
                                            ) : (
                                                server.topRoutes.map((r) => (
                                                    <View key={r.route} style={styles.metricRow}>
                                                        <Text style={styles.monoSmall} numberOfLines={1}>{r.route}</Text>
                                                        <Text style={styles.monoSmall}>
                                                            {r.count}/m · p95 {formatMsCompact(r.p95Ms)}
                                                            {r.error5xx > 0 ? ` · ${t('systemHealth.labelErr', { count: r.error5xx })}` : ''}
                                                        </Text>
                                                    </View>
                                                ))
                                            )}
                                        </View>
                                    </View>
                                )}
                            </View>
                        </View>

                        <View style={styles.section}>
                            <Text style={styles.sectionHeading}>{t('systemHealth.clientTitle')}</Text>
                            <View style={styles.card} testID="system-health-client-card">
                                <View style={styles.metricsBody}>
                                    <MetricRow
                                        label={t('systemHealth.socketStatus')}
                                        value={client.socketStatus}
                                        level={client.socketStatus === 'connected' ? 'healthy' : client.socketStatus === 'connecting' ? 'warning' : 'critical'}
                                    />
                                    <MetricRow
                                        label={t('systemHealth.rpcCount')}
                                        value={`${client.rpcCount60s}${client.rpcErrorCount60s > 0 ? ` (${t('systemHealth.labelErr', { count: client.rpcErrorCount60s })})` : ''}`}
                                    />
                                    <MetricRow
                                        label={t('systemHealth.rpcLatency')}
                                        value={client.rpcCount60s > 0
                                            ? `${formatMsCompact(client.rpcP50Ms)} / ${formatMsCompact(client.rpcP95Ms)}`
                                            : '—'}
                                        level={client.rpcCount60s === 0
                                            ? 'healthy'
                                            : client.rpcP95Ms >= HEALTH_THRESHOLDS.clientRpcP95CriticalMs
                                                ? 'critical'
                                                : client.rpcP95Ms >= HEALTH_THRESHOLDS.clientRpcP95WarningMs
                                                    ? 'warning'
                                                    : 'healthy'}
                                    />
                                    {client.slowestRpc ? (
                                        <MetricRow
                                            label={t('systemHealth.slowestRpc')}
                                            value={`${client.slowestRpc.method} (${formatMsCompact(client.slowestRpc.durationMs)})`}
                                        />
                                    ) : null}
                                    {(client.longRpcCount60s ?? 0) > 0 ? (
                                        <MetricRow
                                            label={t('systemHealth.longRpcLatency')}
                                            value={`${client.longRpcCount60s}${(client.longRpcErrorCount60s ?? 0) > 0 ? ` (${t('systemHealth.labelErr', { count: client.longRpcErrorCount60s ?? 0 })})` : ''} · p95 ${formatMsCompact(client.longRpcP95Ms ?? 0)}${client.slowestLongRpc ? ` · ${client.slowestLongRpc.method}` : ''}`}
                                        />
                                    ) : null}
                                    <MetricRow
                                        label={t('systemHealth.longTasks')}
                                        value={`${client.longTaskCount60s}${client.longTaskMaxMs > 0 ? ` (${t('systemHealth.labelMax', { value: formatMsCompact(client.longTaskMaxMs) })})` : ''}`}
                                        level={client.longTaskCount60s >= HEALTH_THRESHOLDS.clientLongTaskCountCritical || client.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxCriticalMs
                                            ? 'critical'
                                            : client.longTaskCount60s >= HEALTH_THRESHOLDS.clientLongTaskCountWarning || client.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxWarningMs
                                                ? 'warning'
                                                : 'healthy'}
                                    />
                                    {client.jsHeapUsedBytes !== null ? (
                                        <MetricRow
                                            label={t('systemHealth.jsHeap')}
                                            value={`${formatBytesCompact(client.jsHeapUsedBytes)}${client.jsHeapLimitBytes ? ` / ${formatBytesCompact(client.jsHeapLimitBytes)}` : ''}`}
                                        />
                                    ) : null}
                                    <MetricRow
                                        label={t('systemHealth.loadedSessions')}
                                        value={String(client.loadedSessions)}
                                    />
                                </View>
                            </View>
                        </View>
                    </>
                ) : null}
            </ScrollView>
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    panel: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
        flexShrink: 1,
        minHeight: 0,
        maxHeight: '100%',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
        gap: 8,
        flexShrink: 0,
    },
    headerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        flex: 1,
        minWidth: 0,
    },
    headerText: {
        flex: 1,
        minWidth: 0,
    },
    title: {
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subtitle: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        marginTop: 1,
        ...Typography.default(),
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    iconBtn: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    alertBanner: {
        paddingHorizontal: 11,
        paddingVertical: 9,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        borderRadius: 10,
    },
    alertList: {
        gap: 4,
    },
    alertHeading: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    alertRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    alertOkText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        flex: 1,
        ...Typography.default(),
    },
    alertItemText: {
        fontSize: 12,
        flex: 1,
        ...Typography.default(),
    },
    tabs: {
        flexDirection: 'row',
        gap: 4,
        marginHorizontal: 12,
        marginTop: 10,
        marginBottom: 4,
        padding: 3,
        borderRadius: 9,
        backgroundColor: theme.colors.surfacePressed,
        flexShrink: 0,
    },
    tab: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: 5,
        paddingHorizontal: 6,
        borderRadius: 7,
    },
    tabActive: {
        backgroundColor: theme.colors.surface,
    },
    tabText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    tabTextActive: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    scroll: {
        flexShrink: 1,
        minHeight: 0,
    },
    scrollContent: {
        padding: 12,
        paddingBottom: 16,
        gap: 12,
    },
    section: {
        gap: 6,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 2,
    },
    sectionHeading: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    sectionCount: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    machineSwitcher: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    machinePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        maxWidth: 190,
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.groupped.background,
    },
    machinePillActive: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.textLink,
    },
    machinePillText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        flexShrink: 1,
        ...Typography.default(),
    },
    machinePillTextActive: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    machinePillMeta: {
        fontSize: 10,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    machinePillAlertCount: {
        fontSize: 11,
        ...Typography.mono('semiBold'),
    },
    card: {
        backgroundColor: theme.colors.groupped.background,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        padding: 10,
        gap: 8,
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    cardTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        minWidth: 0,
    },
    cardTitle: {
        fontSize: 13,
        color: theme.colors.text,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    statusTag: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    cardActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    actionChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingHorizontal: 7,
        paddingVertical: 4,
        borderRadius: 7,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    actionChipText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    metricsBody: {
        gap: 5,
    },
    meterGroup: {
        gap: 3,
    },
    meterTrack: {
        height: 4,
        borderRadius: 2,
        backgroundColor: theme.colors.surfacePressed,
        overflow: 'hidden',
    },
    meterFill: {
        height: 4,
        borderRadius: 2,
    },
    metricRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    metricLabel: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        flexShrink: 0,
        ...Typography.default(),
    },
    metricValue: {
        fontSize: 12,
        color: theme.colors.text,
        flexShrink: 1,
        textAlign: 'right',
        ...Typography.mono(),
    },
    mutedHint: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
    },
    statusDotLarge: {
        width: 9,
        height: 9,
        borderRadius: 5,
    },
    inspectNotice: {
        fontSize: 11,
        ...Typography.default(),
    },
    inspectBox: {
        marginTop: 2,
        paddingTop: 7,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        gap: 6,
    },
    inspectSummary: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    breakdownList: {
        gap: 3,
    },
    topProcessList: {
        gap: 3,
    },
    routesBox: {
        marginTop: 3,
        paddingTop: 6,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        gap: 3,
    },
    subHeading: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    monoSmall: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        flexShrink: 1,
        ...Typography.mono(),
    },
    opsBotFooter: {
        marginTop: 4,
        paddingTop: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        gap: 5,
    },
    opsBotButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    opsBotButtonLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flex: 1,
        minWidth: 0,
    },
    opsBotButtonText: {
        fontSize: 12,
        color: theme.colors.text,
        flex: 1,
        ...Typography.default('semiBold'),
    },
    surfacePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    focusedOutline: {
        borderColor: theme.colors.textLink,
        borderWidth: 1.5,
    },
    disabledOpacity: {
        opacity: 0.6,
    },
}));
