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

    const mountedRef = React.useRef(true);
    const machineIdRef = React.useRef(machine.id);
    machineIdRef.current = machine.id;
    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // Clear stale inspect state when navigating between different machines.
    React.useEffect(() => {
        setInspection(null);
        setInspectError(null);
        setInspecting(false);
    }, [machine.id]);

    const evaluated = React.useMemo(
        () => (online && health ? evaluateMachineHealth(health, { id: machine.id }) : null),
        [online, health, machine.id],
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
