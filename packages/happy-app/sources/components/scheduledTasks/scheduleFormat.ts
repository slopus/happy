/** Formatting, status badges, and minute-tick countdown helpers for scheduled tasks. */
import * as React from 'react';
import type {
    ScheduleRule,
    ScheduledRunStatus,
    ScheduledTask,
    ScheduledTaskAgent,
    ScheduledTaskConfig,
    ScheduledTaskWebhookDelivery,
    ScheduledTaskWebhookSignature,
} from '@slopus/happy-wire';
import { t as defaultT } from '@/text';

export type ScheduledTaskStatusTone = 'success' | 'running' | 'warning' | 'error' | 'idle';

/**
 * Pure minute-boundary clock hook used only to refresh relative countdown labels
 * ("Next run in 6m" -> "Next run in 5m") without polling the server.
 */
export function useNowMinute(active = true): number {
    const [now, setNow] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (!active) return;
        let interval: ReturnType<typeof setInterval> | null = null;
        const alignMs = Math.max(1000, 60_000 - (Date.now() % 60_000));
        const timeout = setTimeout(() => {
            setNow(Date.now());
            interval = setInterval(() => setNow(Date.now()), 60_000);
        }, alignMs);
        return () => {
            clearTimeout(timeout);
            if (interval) clearInterval(interval);
        };
    }, [active]);
    return now;
}

export function formatScheduleRule(rule: ScheduleRule, translate: typeof defaultT = defaultT): string {
    if (rule.type === 'webhook') {
        return translate('scheduledTasks.webhook');
    }
    if (rule.type === 'interval') {
        if ('minutes' in rule) {
            return translate('scheduledTasks.everyMinutes', { count: rule.minutes });
        }
        return translate('scheduledTasks.everyHours', { count: rule.hours });
    }
    if (rule.type === 'daily') {
        return `${translate('scheduledTasks.daily')} ${rule.time}`;
    }
    if (rule.type === 'weekly') {
        const sorted = [...new Set(rule.weekdays)].sort((a, b) => a - b);
        if (sorted.length === 5 && sorted.every((day, idx) => day === idx + 1)) {
            return `${translate('scheduledTasks.weekdaysWorkdays')} ${rule.time}`;
        }
        const dayNames = translate('scheduledTasks.weekdaysShort').split(' ');
        const label = sorted.map(day => dayNames[day] ?? String(day)).join('、');
        return `${label} ${rule.time}`;
    }
    return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: rule.timezone,
    }).format(rule.at);
}

export function formatRelativeNextRun(at: number, nowMs: number, translate: typeof defaultT = defaultT): string {
    const deltaMs = at - nowMs;
    if (deltaMs < 60_000) {
        return translate('scheduledTasks.nextInLessThanMinute');
    }
    if (deltaMs < 3_600_000) {
        return translate('scheduledTasks.nextInMinutes', { count: Math.ceil(deltaMs / 60_000) });
    }
    if (deltaMs < 86_400_000) {
        return translate('scheduledTasks.nextInHours', { count: Math.round(deltaMs / 3_600_000) });
    }
    return translate('scheduledTasks.nextInDays', { count: Math.round(deltaMs / 86_400_000) });
}

export function formatTaskScheduleLine(
    task: Pick<ScheduledTask, 'rule' | 'enabled' | 'nextAt' | 'executionKind' | 'webhookEnabled'>,
    nowMs: number,
    translate: typeof defaultT = defaultT,
    compact = false,
): string {
    const ruleLabel = formatScheduleRule(task.rule, translate);
    if (task.rule.type === 'webhook') {
        if (!task.enabled) return `${ruleLabel} · ${translate('scheduledTasks.paused')}`;
        const state = task.webhookEnabled ? translate('scheduledTasks.webhookListening') : translate('scheduledTasks.webhookInactive');
        return `${ruleLabel} · ${state}`;
    }
    if (!task.enabled) {
        if (task.executionKind === 'local-handler') {
            return `${ruleLabel} · ${translate('scheduledTasks.audit.timePlanOff')}`;
        }
        if (task.rule.type === 'once' && task.rule.at <= nowMs) {
            return `${ruleLabel} · ${translate('scheduledTasks.noNext')}`;
        }
        return `${ruleLabel} · ${translate('scheduledTasks.paused')}`;
    }
    if (task.nextAt === null) {
        return `${ruleLabel} · ${translate('scheduledTasks.noNext')}`;
    }
    const relative = formatRelativeNextRun(task.nextAt, nowMs, translate);
    const nextText = compact
        ? translate('scheduledTasks.nextShortRelative', { relative })
        : translate('scheduledTasks.nextRunRelative', { relative });
    return `${ruleLabel} · ${nextText}`;
}

export function getTaskStatusBadge(
    task: Pick<ScheduledTask, 'activeRunId' | 'lastRunStatus' | 'enabled'>,
): { labelKey: 'scheduledTasks.running' | 'scheduledTasks.statusSuccess' | 'scheduledTasks.failed' | 'scheduledTasks.uncertain' | 'scheduledTasks.waitingForInput' | 'scheduledTasks.cancelled' | 'scheduledTasks.skipped'; tone: ScheduledTaskStatusTone } | null {
    if (task.lastRunStatus === 'waiting-for-input') {
        return { labelKey: 'scheduledTasks.waitingForInput', tone: 'warning' };
    }
    if (task.lastRunStatus === 'uncertain') {
        return { labelKey: 'scheduledTasks.uncertain', tone: 'warning' };
    }
    if (task.activeRunId) {
        return { labelKey: 'scheduledTasks.running', tone: 'running' };
    }
    switch (task.lastRunStatus) {
        case 'completed':
            return { labelKey: 'scheduledTasks.statusSuccess', tone: 'success' };
        case 'running':
        case 'claimed':
        case 'pending':
            return { labelKey: 'scheduledTasks.running', tone: 'running' };
        case 'failed':
            return { labelKey: 'scheduledTasks.failed', tone: 'error' };
        case 'cancelled':
            return { labelKey: 'scheduledTasks.cancelled', tone: 'idle' };
        case 'skipped':
            return { labelKey: 'scheduledTasks.skipped', tone: 'idle' };
        default:
            return null;
    }
}

export function getTaskDotTone(task: Pick<ScheduledTask, 'activeRunId' | 'lastRunStatus' | 'enabled'>): ScheduledTaskStatusTone {
    if (task.lastRunStatus === 'waiting-for-input' || task.lastRunStatus === 'uncertain') return 'warning';
    if (task.activeRunId) return 'running';
    if (task.lastRunStatus === 'failed') return 'error';
    if (task.lastRunStatus === 'completed') return 'success';
    return task.enabled ? 'success' : 'idle';
}

export function getAgentDisplayName(agent?: ScheduledTaskAgent | null): string {
    switch (agent) {
        case 'claude':
            return 'Claude Code';
        case 'antigravity':
            return 'Antigravity';
        case 'codex':
        default:
            return 'Codex';
    }
}

// Mirrors the scheduled ACP fallback. Keep the raw value for unrelated edits.
export function displayedSchedulePermission(agent: ScheduledTaskAgent, mode: ScheduledTaskConfig['permissionMode']) {
    return agent === 'antigravity' && mode === 'acceptEdits' ? 'default' : mode;
}

export function getPermissionDisplayKey(mode?: string | null):
    | 'scheduledTasks.readOnly'
    | 'scheduledTasks.standard'
    | 'scheduledTasks.acceptEdits'
    | 'scheduledTasks.plan'
    | 'scheduledTasks.permissionYolo' {
    switch (mode) {
        case 'default':
            return 'scheduledTasks.standard';
        case 'acceptEdits':
            return 'scheduledTasks.acceptEdits';
        case 'plan':
            return 'scheduledTasks.plan';
        case 'yolo':
            return 'scheduledTasks.permissionYolo';
        case 'read-only':
        default:
            return 'scheduledTasks.readOnly';
    }
}

export function getNotificationPolicyDisplayKey(policy?: ScheduledTask['notificationPolicy'] | null):
    | 'scheduledTasks.notifyAll'
    | 'scheduledTasks.notifyImportant'
    | 'scheduledTasks.notifyNone' {
    switch (policy) {
        case 'all':
            return 'scheduledTasks.notifyAll';
        case 'important':
            return 'scheduledTasks.notifyImportant';
        case 'none':
        default:
            return 'scheduledTasks.notifyNone';
    }
}

export function getSessionBindingSummary(
    task: Pick<ScheduledTask, 'newChatEachRun' | 'conversationSessionId' | 'lastRunSessionId'>,
): {
    mode: 'new-each-run' | 'existing' | 'dedicated';
    labelKey:
        | 'scheduledTasks.sessionBindingNewEachRun'
        | 'scheduledTasks.sessionBindingExisting'
        | 'scheduledTasks.sessionBindingDedicated';
    sessionId: string | null;
} {
    if (task.newChatEachRun) {
        return {
            mode: 'new-each-run',
            labelKey: 'scheduledTasks.sessionBindingNewEachRun',
            sessionId: null,
        };
    }
    if (task.conversationSessionId) {
        return {
            mode: 'existing',
            labelKey: 'scheduledTasks.sessionBindingExisting',
            sessionId: task.conversationSessionId,
        };
    }
    return {
        mode: 'dedicated',
        labelKey: 'scheduledTasks.sessionBindingDedicated',
        sessionId: task.lastRunSessionId ?? null,
    };
}

export function shouldShowModelSetting(config?: Pick<ScheduledTaskConfig, 'agent' | 'model'> | null): boolean {
    return Boolean(config && (config.agent === 'codex' || config.agent === 'antigravity' || config.model));
}

export function shouldShowEffortSetting(config?: Pick<ScheduledTaskConfig, 'agent' | 'effort'> | null): boolean {
    return Boolean(config && (config.agent === 'codex' || config.agent === 'antigravity' || config.effort));
}

export function formatEffortLabel(
    effort?: string | null,
    translate: typeof defaultT = defaultT,
): string {
    return effort ? effort : translate('scheduledTasks.defaultModel');
}

export function getWebhookDeliveryStatusInfo(outcome: ScheduledTaskWebhookDelivery['outcome']): {
    labelKey:
        | 'scheduledTasks.webhookDeliveryStatusTriggered'
        | 'scheduledTasks.webhookDeliveryStatusQueued'
        | 'scheduledTasks.webhookDeliveryStatusFiltered'
        | 'scheduledTasks.webhookDeliveryStatusDuplicate'
        | 'scheduledTasks.webhookDeliveryStatusUnauthorized'
        | 'scheduledTasks.webhookDeliveryStatusDisabled'
        | 'scheduledTasks.webhookDeliveryStatusRateLimited'
        | 'scheduledTasks.webhookDeliveryStatusQueueFull'
        | 'scheduledTasks.webhookDeliveryStatusRejected';
    tone: ScheduledTaskStatusTone;
} {
    switch (outcome) {
        case 'accepted':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusTriggered', tone: 'success' };
        case 'queued':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusQueued', tone: 'running' };
        case 'filtered':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusFiltered', tone: 'idle' };
        case 'duplicate':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusDuplicate', tone: 'idle' };
        case 'rejected_signature':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusUnauthorized', tone: 'error' };
        case 'disabled':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusDisabled', tone: 'warning' };
        case 'rate_limited':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusRateLimited', tone: 'warning' };
        case 'queue_full':
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusQueueFull', tone: 'warning' };
        case 'expired':
        case 'dispatch_failed':
        default:
            return { labelKey: 'scheduledTasks.webhookDeliveryStatusRejected', tone: 'error' };
    }
}

export function formatScheduledWebhookUrl(baseUrl: string, taskId: string, hookPath?: string | null): string {
    const base = baseUrl.replace(/\/$/, '');
    if (hookPath) return `${base}${hookPath}`;
    return `${base}/v1/hooks/${taskId}`;
}

export function buildScheduledWebhookCurl(
    url: string,
    token: string,
    signature?: ScheduledTaskWebhookSignature | null,
): string {
    const sigHeader = signature
        ? ` -H "${signature.header}: ${signature.prefix}<hmac-sha256-${signature.encoding}>"`
        : '';
    return `curl -X POST "${url}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json"${sigHeader} -d '{"url":"https://example.com/video"}'`;
}

export function formatRunStatusTone(status: ScheduledRunStatus): ScheduledTaskStatusTone {
    if (status === 'completed') return 'success';
    if (status === 'failed') return 'error';
    if (status === 'waiting-for-input' || status === 'uncertain') return 'warning';
    if (status === 'running' || status === 'claimed' || status === 'pending') return 'running';
    return 'idle';
}

export function formatDraftScheduleSummary(
    draft: {
        repeat: ScheduleRule['type'];
        intervalUnit: 'minutes' | 'hours';
        minutes: string;
        hours: string;
        date: string;
        time: string;
        weekdays: number[];
    },
    translate: typeof defaultT = defaultT,
): string {
    if (draft.repeat === 'webhook') {
        return translate('scheduledTasks.webhook');
    }
    if (draft.repeat === 'interval') {
        const raw = (draft.intervalUnit === 'minutes' ? draft.minutes : draft.hours).trim();
        const count = Number(raw);
        const valid = raw !== '' && Number.isInteger(count) && count >= 1;
        if (draft.intervalUnit === 'minutes') {
            return valid
                ? translate('scheduledTasks.everyMinutes', { count })
                : translate('scheduledTasks.intervalMinutes');
        }
        return valid
            ? translate('scheduledTasks.everyHours', { count })
            : translate('scheduledTasks.interval');
    }
    const time = draft.time.trim();
    if (draft.repeat === 'daily') {
        return time ? `${translate('scheduledTasks.daily')} ${time}` : translate('scheduledTasks.daily');
    }
    if (draft.repeat === 'weekly') {
        const sorted = [...new Set(draft.weekdays)].sort((a, b) => a - b);
        if (sorted.length === 0) {
            return time ? `${translate('scheduledTasks.weekly')} ${time}` : translate('scheduledTasks.weekly');
        }
        if (sorted.length === 5 && sorted.every((day, idx) => day === idx + 1)) {
            return time ? `${translate('scheduledTasks.weekdaysWorkdays')} ${time}` : translate('scheduledTasks.weekdaysWorkdays');
        }
        const dayNames = translate('scheduledTasks.weekdaysShort').split(' ');
        const label = sorted.map(day => dayNames[day] ?? String(day)).join('、');
        return time ? `${label} ${time}` : label;
    }
    const date = draft.date.trim();
    const combined = [date, time].filter(Boolean).join(' ');
    return combined || translate('scheduledTasks.once');
}
