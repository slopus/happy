import * as React from 'react';
import { ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useUnistyles } from 'react-native-unistyles';
import {
    evaluateMachineHealth,
    getDiskFreePercent,
    getMemoryUsedPercent,
    type MachineHealthInspectResponse,
} from '@slopus/happy-wire';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { storage, useMachineHealth } from '@/sync/storage';
import { machineInspectHealth } from '@/sync/ops';
import type { Machine } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { t } from '@/text';
import {
    formatBytesCompact,
    formatClockTime,
    formatMsCompact,
    formatUptimeCompact,
    getHealthLevelColor,
    getHealthLevelLabel,
} from '@/components/systemHealth/systemHealthFormat';
import { openMachineOpsBot } from '@/components/systemHealth/openMachineOpsBot';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';

export const MachineHealthSection = React.memo(function MachineHealthSection({
    machine,
}: {
    machine: Machine;
}) {
    const { theme } = useUnistyles();
    const health = useMachineHealth(machine.id);
    const online = isMachineOnline(machine);
    const [inspecting, setInspecting] = React.useState(false);
    const [inspection, setInspection] = React.useState<MachineHealthInspectResponse | null>(null);
    const [inspectError, setInspectError] = React.useState<string | null>(null);
    const [openingOpsBot, setOpeningOpsBot] = React.useState(false);
    const [opsBotError, setOpsBotError] = React.useState<string | null>(null);
    const navigateToSession = useNavigateToSession();

    const mountedRef = React.useRef(true);
    const machineIdRef = React.useRef(machine.id);
    machineIdRef.current = machine.id;
    const openingOpsBotRef = React.useRef(false);
    const launchSeqRef = React.useRef(0);
    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            launchSeqRef.current += 1;
            openingOpsBotRef.current = false;
        };
    }, []);

    // Clear stale inspect and launch state when navigating between different machines.
    React.useEffect(() => {
        launchSeqRef.current += 1;
        openingOpsBotRef.current = false;
        setInspection(null);
        setInspectError(null);
        setInspecting(false);
        setOpeningOpsBot(false);
        setOpsBotError(null);
    }, [machine.id]);

    const machineName = machine.metadata?.displayName || machine.metadata?.host || machine.id.slice(0, 8);
    const evaluated = React.useMemo(
        () => (online && health ? evaluateMachineHealth(health, { id: machine.id, name: machineName }) : null),
        [online, health, machine.id, machineName],
    );

    const handleInspect = React.useCallback(async () => {
        if (!online || inspecting) return;
        const targetId = machine.id;
        setInspecting(true);
        setInspectError(null);
        try {
            const res = await machineInspectHealth(targetId);
            storage.getState().applyMachineHealth({ [targetId]: res.health });
            if (!mountedRef.current || machineIdRef.current !== targetId) return;
            setInspection(res);
        } catch (error) {
            if (!mountedRef.current || machineIdRef.current !== targetId) return;
            setInspectError(error instanceof Error ? error.message : 'failed');
        } finally {
            if (mountedRef.current && machineIdRef.current === targetId) {
                setInspecting(false);
            }
        }
    }, [inspecting, machine.id, online]);

    const supportsOpsBot = online && machine.metadata?.stewardBots === 1;
    const alertCount = evaluated?.alerts.length ?? 0;

    const handleOpenOpsBot = React.useCallback(async () => {
        if (!supportsOpsBot || openingOpsBotRef.current) return;
        const targetId = machine.id;
        const seq = ++launchSeqRef.current;
        const isCurrentLaunch = () => mountedRef.current && machineIdRef.current === targetId && launchSeqRef.current === seq;
        openingOpsBotRef.current = true;
        setOpeningOpsBot(true);
        setOpsBotError(null);
        try {
            await openMachineOpsBot({
                row: {
                    machine,
                    name: machineName,
                    online,
                    health: health ?? null,
                    level: evaluated?.level ?? 'healthy',
                    alerts: evaluated?.alerts ?? [],
                },
                inspection: inspection ?? undefined,
                shouldNavigate: isCurrentLaunch,
                navigateToSession: (sessionId) => {
                    if (!isCurrentLaunch()) return;
                    navigateToSession(sessionId);
                },
            });
        } catch {
            if (!isCurrentLaunch()) return;
            setOpsBotError(t('systemHealth.openOpsBotFailed'));
        } finally {
            if (launchSeqRef.current === seq) {
                openingOpsBotRef.current = false;
            }
            if (isCurrentLaunch()) {
                setOpeningOpsBot(false);
            }
        }
    }, [evaluated, health, inspection, machine, machineName, navigateToSession, online, supportsOpsBot]);

    const levelColor = online && evaluated
        ? getHealthLevelColor(evaluated.level, theme.colors)
        : theme.colors.status.disconnected;

    const usedPct = health ? getMemoryUsedPercent(health) : null;
    const diskFreePct = health ? getDiskFreePercent(health) : null;

    return (
        <ItemGroup
            title={t('systemHealth.machineSectionTitle')}
            footer={t('systemHealth.machineSectionFooter')}
        >
            {!health ? (
                <Item
                    title={t('machine.status')}
                    subtitle={online ? t('systemHealth.waitingTelemetry') : t('systemHealth.offline')}
                    icon={<Ionicons name="pulse-outline" size={22} color={theme.colors.textSecondary} />}
                    showChevron={false}
                />
            ) : (
                <>
                    <Item
                        title={t('machine.status')}
                        detail={online
                            ? (evaluated ? getHealthLevelLabel(evaluated.level) : t('systemHealth.statusHealthy'))
                            : t('systemHealth.offline')}
                        subtitle={online
                            ? t('systemHealth.updatedAt', { time: formatClockTime(health.sampledAt) })
                            : t('systemHealth.offlineCachedHint', { time: formatClockTime(health.sampledAt) })}
                        icon={<Ionicons name="pulse-outline" size={22} color={levelColor} />}
                        showChevron={false}
                    />
                    <Item
                        title={t('systemHealth.cpuLoad')}
                        detail={`${health.loadAvg1m.toFixed(2)} / ${health.cpuCount}c`}
                        subtitle={`5m ${health.loadAvg5m.toFixed(2)} · ${t('systemHealth.eventLoop')} ${formatMsCompact(health.eventLoopLagMs)}`}
                        showChevron={false}
                    />
                    <Item
                        title={t('systemHealth.memory')}
                        detail={usedPct !== null ? `${usedPct.toFixed(0)}%` : '—'}
                        subtitle={`${formatBytesCompact(Math.max(0, health.memTotalBytes - health.memAvailableBytes))} / ${formatBytesCompact(health.memTotalBytes)}`}
                        showChevron={false}
                    />
                    {health.swapUsedBytes !== null ? (
                        <Item
                            title={t('systemHealth.swap')}
                            detail={formatBytesCompact(health.swapUsedBytes)}
                            subtitle={health.swapTotalBytes ? `/ ${formatBytesCompact(health.swapTotalBytes)}` : undefined}
                            showChevron={false}
                        />
                    ) : null}
                    <Item
                        title={t('systemHealth.daemonRss')}
                        detail={formatBytesCompact(health.daemonRssBytes)}
                        subtitle={`${t('systemHealth.labelHeap', { value: formatBytesCompact(health.daemonHeapUsedBytes) })} · ${t('systemHealth.uptime')} ${formatUptimeCompact(health.daemonUptimeSec)}`}
                        showChevron={false}
                    />
                    <Item
                        title={t('systemHealth.workers')}
                        detail={String(health.workerProcessCount ?? health.trackedSessions)}
                        subtitle={`${t('systemHealth.labelTracked', { count: health.trackedSessions })}${health.providerProcessCount !== null ? ` · ${t('systemHealth.labelCliCount', { count: health.providerProcessCount })}` : ''}`}
                        showChevron={false}
                    />
                    {health.diskAvailableBytes !== null ? (
                        <Item
                            title={t('systemHealth.diskFree')}
                            detail={formatBytesCompact(health.diskAvailableBytes)}
                            subtitle={diskFreePct !== null ? `${diskFreePct.toFixed(0)}% / ${formatBytesCompact(health.diskTotalBytes)}` : undefined}
                            showChevron={false}
                        />
                    ) : null}
                </>
            )}

            {online ? (
                <Item
                    title={inspecting ? t('systemHealth.inspecting') : t('systemHealth.deepInspect')}
                    subtitle={
                        inspectError
                            ? t('systemHealth.inspectFailed')
                            : inspection
                                ? (inspection.untrackedWorkerCount > 0
                                    ? t('systemHealth.untrackedWorkers', { count: inspection.untrackedWorkerCount })
                                    : t('systemHealth.allWorkersTracked'))
                                : undefined
                    }
                    icon={
                        inspecting
                            ? <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            : <Ionicons name="search-outline" size={20} color={theme.colors.textLink} />
                    }
                    onPress={handleInspect}
                    disabled={inspecting}
                    showChevron={false}
                />
            ) : null}

            {supportsOpsBot ? (
                <Item
                    title={openingOpsBot
                        ? t('systemHealth.openingOpsBot')
                        : alertCount > 0
                            ? t('systemHealth.openOpsBotAlerts', { count: alertCount })
                            : t('systemHealth.openOpsBotHealthy')}
                    subtitle={opsBotError ?? t('systemHealth.openOpsBotSubtitle')}
                    icon={
                        openingOpsBot
                            ? <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            : <Ionicons
                                name={alertCount > 0 ? 'flash-outline' : 'server-outline'}
                                size={20}
                                color={alertCount > 0 ? levelColor : theme.colors.textLink}
                            />
                    }
                    onPress={handleOpenOpsBot}
                    disabled={openingOpsBot}
                    testID="machine-health-ops-bot-item"
                />
            ) : null}

            {inspection && inspection.processBreakdown.length > 0 ? (
                <Item
                    title={t('systemHealth.processBreakdown')}
                    subtitle={inspection.processBreakdown
                        .slice(0, 6)
                        .map((b) => `${b.agent} ×${b.count} (${formatBytesCompact(b.totalRssBytes)})`)
                        .join(' · ')}
                    subtitleLines={0}
                    showChevron={false}
                />
            ) : null}
        </ItemGroup>
    );
});
