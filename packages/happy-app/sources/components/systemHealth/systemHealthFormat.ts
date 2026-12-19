import type { HealthAlert, HealthLevel } from '@slopus/happy-wire';
import type { Theme } from '@/theme';
import { t } from '@/text';

export function formatBytesCompact(bytes: number | null | undefined): string {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
    const gib = 1024 ** 3;
    const mib = 1024 ** 2;
    const kib = 1024;
    if (bytes >= gib) {
        const val = bytes / gib;
        return `${val >= 100 ? Math.round(val) : val.toFixed(1)} GB`;
    }
    if (bytes >= mib) {
        const val = bytes / mib;
        return `${val >= 100 ? Math.round(val) : val.toFixed(0)} MB`;
    }
    if (bytes >= kib) {
        return `${Math.round(bytes / kib)} KB`;
    }
    return `${Math.round(bytes)} B`;
}

export function formatMsCompact(ms: number | null | undefined): string {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
    if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
    return `${Math.round(ms)} ms`;
}

export function formatUptimeCompact(seconds: number | null | undefined): string {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
    const total = Math.floor(seconds);
    const days = Math.floor(total / 86_400);
    const hours = Math.floor((total % 86_400) / 3600);
    const mins = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
}

export function formatClockTime(ts: number | null | undefined): string {
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function getHealthLevelColor(level: HealthLevel, colors: Theme['colors']): string {
    if (level === 'critical') return colors.status.error;
    if (level === 'warning') return colors.markdown.alerts.warning.title;
    return colors.markdown.alerts.tip.title;
}

export function getHealthLevelLabel(level: HealthLevel): string {
    if (level === 'critical') return t('systemHealth.statusCritical');
    if (level === 'warning') return t('systemHealth.statusWarning');
    return t('systemHealth.statusHealthy');
}

export function formatHealthAlertMessage(alert: HealthAlert): string {
    const name = alert.targetName || alert.targetId || 'Machine';
    switch (alert.code) {
        case 'machine-swap-high':
            return t('systemHealth.alertMachineSwap', { name, value: formatBytesCompact(alert.value) });
        case 'machine-memory-high':
            return t('systemHealth.alertMachineMemory', { name, value: `${alert.value.toFixed(0)}%` });
        case 'machine-cpu-high':
            return t('systemHealth.alertMachineCpu', { name, value: alert.value.toFixed(1) });
        case 'machine-daemon-rss-high':
            return t('systemHealth.alertMachineDaemonRss', { name, value: formatBytesCompact(alert.value) });
        case 'machine-workers-high':
            return t('systemHealth.alertMachineWorkers', { name, value: String(Math.round(alert.value)) });
        case 'machine-disk-low':
            return t('systemHealth.alertMachineDisk', { name, value: formatBytesCompact(alert.value) });
        case 'machine-event-loop-lag':
            return t('systemHealth.alertMachineEventLoop', { name, value: formatMsCompact(alert.value) });
        case 'server-db-down':
            return t('systemHealth.alertServerDbDown');
        case 'server-db-slow':
            return t('systemHealth.alertServerDbSlow', { value: formatMsCompact(alert.value) });
        case 'server-latency-high':
            return t('systemHealth.alertServerLatency', { value: formatMsCompact(alert.value) });
        case 'server-5xx':
            return t('systemHealth.alertServer5xx', { value: String(Math.round(alert.value)) });
        case 'server-event-loop-lag':
            return t('systemHealth.alertServerEventLoop', { value: formatMsCompact(alert.value) });
        case 'server-rss-high':
            return t('systemHealth.alertServerRss', { value: formatBytesCompact(alert.value) });
        case 'client-disconnected':
            return t('systemHealth.alertClientDisconnected');
        case 'client-rpc-slow':
            return t('systemHealth.alertClientRpcSlow', { value: formatMsCompact(alert.value) });
        case 'client-long-tasks':
            return t('systemHealth.alertClientLongTasks', {
                value: alert.unit === 'count'
                    ? t('systemHealth.unitCountTasks', { count: Math.round(alert.value) })
                    : formatMsCompact(alert.value),
            });
    }
}
