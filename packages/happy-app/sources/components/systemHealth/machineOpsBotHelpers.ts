import {
    getDiskFreePercent,
    getMemoryUsedPercent,
    type MachineHealthInspectResponse,
} from '@slopus/happy-wire';
import type { MachineHealthRow } from '@/hooks/useSystemHealth';
import { getCurrentLanguage } from '@/text';
import {
    formatBytesCompact,
    formatHealthAlertMessage,
    formatMsCompact,
} from './systemHealthFormat';

export const MACHINE_OPS_BOT_ID = 'infra-ops' as const;

export function canOpenMachineOpsBot(
    row: Pick<MachineHealthRow, 'online' | 'machine'>,
): boolean {
    return Boolean(row.online && row.machine.metadata?.stewardBots === 1);
}

export interface MachineHealthOpsPrompt {
    prompt: string;
    displayText: string;
}

export function buildMachineHealthOpsPrompt(
    row: MachineHealthRow,
    inspection?: MachineHealthInspectResponse,
    language: string = getCurrentLanguage(),
): MachineHealthOpsPrompt {
    const isZh = language.toLowerCase().startsWith('zh');
    const health = row.health;
    const metricLines: string[] = [];

    if (health) {
        const memPct = getMemoryUsedPercent(health);
        const memUsed = Math.max(0, health.memTotalBytes - health.memAvailableBytes);
        const diskFreePct = getDiskFreePercent(health);
        const workerTotal = health.workerProcessCount ?? health.trackedSessions;
        const untrackedEst = Math.max(0, workerTotal - health.trackedSessions);

        metricLines.push(
            isZh
                ? `- CPU 负载：${health.loadAvg1m.toFixed(2)} / ${health.cpuCount}c（5m ${health.loadAvg5m.toFixed(2)}）`
                : `- CPU Load: ${health.loadAvg1m.toFixed(2)} / ${health.cpuCount}c (5m ${health.loadAvg5m.toFixed(2)})`,
        );
        metricLines.push(
            isZh
                ? `- 内存：${memPct.toFixed(0)}%（${formatBytesCompact(memUsed)} / ${formatBytesCompact(health.memTotalBytes)}）`
                : `- Memory: ${memPct.toFixed(0)}% (${formatBytesCompact(memUsed)} / ${formatBytesCompact(health.memTotalBytes)})`,
        );
        if (health.swapUsedBytes !== null) {
            metricLines.push(
                isZh
                    ? `- Swap：${formatBytesCompact(health.swapUsedBytes)}${health.swapTotalBytes ? ` / ${formatBytesCompact(health.swapTotalBytes)}` : ''}`
                    : `- Swap: ${formatBytesCompact(health.swapUsedBytes)}${health.swapTotalBytes ? ` / ${formatBytesCompact(health.swapTotalBytes)}` : ''}`,
            );
        }
        metricLines.push(
            isZh
                ? `- Daemon RSS：${formatBytesCompact(health.daemonRssBytes)} · 事件循环滞后 ${formatMsCompact(health.eventLoopLagMs)}`
                : `- Daemon RSS: ${formatBytesCompact(health.daemonRssBytes)} · event loop lag ${formatMsCompact(health.eventLoopLagMs)}`,
        );
        metricLines.push(
            isZh
                ? `- Workers：总 ${workerTotal}（已追踪 ${health.trackedSessions}，估算未追踪 ${untrackedEst}${health.providerProcessCount !== null ? `，原生进程 ${health.providerProcessCount}` : ''}）`
                : `- Workers: ${workerTotal} total (${health.trackedSessions} tracked, ~${untrackedEst} untracked${health.providerProcessCount !== null ? `, ${health.providerProcessCount} native` : ''})`,
        );
        if (health.diskAvailableBytes !== null) {
            metricLines.push(
                isZh
                    ? `- 磁盘可用：${formatBytesCompact(health.diskAvailableBytes)}${diskFreePct !== null ? `（${diskFreePct.toFixed(0)}%）` : ''}`
                    : `- Disk Free: ${formatBytesCompact(health.diskAvailableBytes)}${diskFreePct !== null ? ` (${diskFreePct.toFixed(0)}%)` : ''}`,
            );
        }
    }

    if (inspection) {
        metricLines.push(
            isZh
                ? `- 深度检查：发现 ${inspection.untrackedWorkerCount} 个未追踪 Worker`
                : `- Deep Inspect: ${inspection.untrackedWorkerCount} untracked workers detected`,
        );
    }

    const alertLines = row.alerts.map((alert) => `- [${alert.level}] ${formatHealthAlertMessage(alert)}`);

    if (isZh) {
        const displayText = row.alerts.length > 0
            ? `请只读排查 ${row.name} 当前系统健康（发现 ${row.alerts.length} 条告警）`
            : `请对 ${row.name} 做一次只读系统健康体检`;
        const sections = [
            `我从「系统健康」面板直接唤起了你，请对主机 **${row.name}**（machineId: \`${row.machine.id}\`）执行一次只读健康诊断：`,
            metricLines.length > 0 ? `\n### 当前实时快照\n${metricLines.join('\n')}` : '',
            alertLines.length > 0 ? `\n### 当前触发告警（${row.alerts.length} 条）\n${alertLines.join('\n')}` : '\n### 当前告警\n- 无活跃告警（例行只读体检）',
            '\n### 严格执行要求',
            '1. **先只读取证并做基线对比**：结合本机实时进程/磁盘/Swap 状态与上次保存的基线快照输出前后 Diff（无历史基线则建立首份基线）。',
            '2. **绝不擅自清理或重启**：禁止自动杀掉任何活跃会话 Worker、Daemon、Server 或业务容器。',
            '3. **多选勾选拍板**：若发现已验证可安全回收的闲置残留项，用 `<options mode="multi">` 列出具体对象、预估释放量与「安全」标注，等我勾选确认后再执行并复验更新基线。',
        ].filter(Boolean);
        return { prompt: sections.join('\n'), displayText };
    }

    const displayText = row.alerts.length > 0
        ? `Run read-only health triage on ${row.name} (${row.alerts.length} alerts)`
        : `Run a read-only health check on ${row.name}`;
    const sections = [
        `Triggered directly from the System Health panel for **${row.name}** (machineId: \`${row.machine.id}\`). Please run a read-only health diagnostic:`,
        metricLines.length > 0 ? `\n### Live Telemetry Snapshot\n${metricLines.join('\n')}` : '',
        alertLines.length > 0 ? `\n### Active Alerts (${row.alerts.length})\n${alertLines.join('\n')}` : '\n### Active Alerts\n- None (routine read-only check)',
        '\n### Strict Operating Rules',
        '1. **Read-only first + baseline diff**: Inspect live processes, swap, and disk and compare against the previous baseline snapshot (or record the first baseline if none exists).',
        '2. **Never auto-kill or restart**: Protect all active session workers, Daemon, Server, and running containers by default.',
        '3. **Multi-select approval card**: Present any verified safe-to-reclaim idle items using `<options mode="multi">` with estimated savings and wait for my explicit selection before reclaiming and re-verifying.',
    ].filter(Boolean);
    return { prompt: sections.join('\n'), displayText };
}
