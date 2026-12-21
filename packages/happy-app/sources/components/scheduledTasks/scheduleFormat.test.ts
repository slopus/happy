import { describe, expect, it, vi } from 'vitest';

vi.mock('@/text', () => ({ t: (key: string) => key }));

import {
    buildScheduledWebhookCurl,
    formatDraftScheduleSummary,
    formatEffortLabel,
    formatRelativeNextRun,
    formatScheduleRule,
    formatScheduledWebhookUrl,
    formatTaskScheduleLine,
    getAgentDisplayName,
    getNotificationPolicyDisplayKey,
    getSessionBindingSummary,
    getTaskStatusBadge,
    getWebhookDeliveryStatusInfo,
    shouldShowEffortSetting,
    shouldShowModelSetting,
} from './scheduleFormat';

const zhMessages: Record<string, string | ((p: Record<string, unknown>) => string)> = {
    'scheduledTasks.webhook': 'Webhook 触发',
    'scheduledTasks.daily': '每天',
    'scheduledTasks.weekdaysWorkdays': '工作日',
    'scheduledTasks.weekdaysShort': '周日 周一 周二 周三 周四 周五 周六',
    'scheduledTasks.everyMinutes': ({ count }) => `每 ${count} 分钟`,
    'scheduledTasks.everyHours': ({ count }) => `每 ${count} 小时`,
    'scheduledTasks.nextInLessThanMinute': '1 分钟内',
    'scheduledTasks.nextInMinutes': ({ count }) => `${count} 分钟后`,
    'scheduledTasks.nextInHours': ({ count }) => `${count} 小时后`,
    'scheduledTasks.nextInDays': ({ count }) => `${count} 天后`,
    'scheduledTasks.nextRunRelative': ({ relative }) => `下次运行 ${relative}`,
    'scheduledTasks.nextShortRelative': ({ relative }) => `下次 ${relative}`,
    'scheduledTasks.paused': '已暂停',
    'scheduledTasks.noNext': '暂无后续运行',
    'scheduledTasks.webhookListening': '监听中',
    'scheduledTasks.webhookInactive': '未启用 Webhook',
    'scheduledTasks.intervalMinutes': '每 N 分钟',
    'scheduledTasks.interval': '每 N 小时',
    'scheduledTasks.weekly': '每周',
    'scheduledTasks.once': '仅一次',
};

function translate(key: string, params?: Record<string, unknown>): string {
    const entry = zhMessages[key];
    if (typeof entry === 'function') return entry(params ?? {});
    return entry ?? key;
}

describe('scheduleFormat', () => {
    it('formats minute intervals, hourly intervals, weekdays, and webhook rules', () => {
        const t = translate as unknown as typeof import('@/text').t;
        expect(formatScheduleRule({ type: 'interval', minutes: 5, anchor: 0, timezone: 'Asia/Shanghai' }, t)).toBe('每 5 分钟');
        expect(formatScheduleRule({ type: 'interval', hours: 2, anchor: 0, timezone: 'Asia/Shanghai' }, t)).toBe('每 2 小时');
        expect(formatScheduleRule({ type: 'daily', time: '09:30', timezone: 'Asia/Shanghai' }, t)).toBe('每天 09:30');
        expect(formatScheduleRule({ type: 'weekly', weekdays: [1, 2, 3, 4, 5], time: '09:00', timezone: 'Asia/Shanghai' }, t)).toBe('工作日 09:00');
        expect(formatScheduleRule({ type: 'webhook', timezone: 'UTC' }, t)).toBe('Webhook 触发');
    });

    it('formats live relative countdown and paused/listening states', () => {
        const t = translate as unknown as typeof import('@/text').t;
        const now = 1_000_000;
        expect(formatRelativeNextRun(now + 20_000, now, t)).toBe('1 分钟内');
        expect(formatRelativeNextRun(now + 350_000, now, t)).toBe('6 分钟后');
        expect(formatRelativeNextRun(now + 7_200_000, now, t)).toBe('2 小时后');

        expect(formatTaskScheduleLine({
            rule: { type: 'interval', minutes: 5, anchor: now + 350_000, timezone: 'UTC' },
            enabled: true,
            nextAt: now + 350_000,
        }, now, t, false)).toBe('每 5 分钟 · 下次运行 6 分钟后');

        expect(formatTaskScheduleLine({
            rule: { type: 'interval', minutes: 5, anchor: now + 350_000, timezone: 'UTC' },
            enabled: true,
            nextAt: now + 350_000,
        }, now, t, true)).toBe('每 5 分钟 · 下次 6 分钟后');

        expect(formatTaskScheduleLine({
            rule: { type: 'interval', minutes: 5, anchor: now, timezone: 'UTC' },
            enabled: false,
            nextAt: null,
        }, now, t, true)).toBe('每 5 分钟 · 已暂停');

        expect(formatTaskScheduleLine({
            rule: { type: 'webhook', timezone: 'UTC' },
            enabled: true,
            nextAt: null,
            webhookEnabled: true,
        }, now, t, true)).toBe('Webhook 触发 · 监听中');
    });

    it('maps task status badges, agent names, token-free webhook URLs, curl headers, and delivery outcomes', () => {
        expect(getTaskStatusBadge({ activeRunId: 'run-1', lastRunStatus: 'completed', enabled: true })?.tone).toBe('running');
        expect(getTaskStatusBadge({ activeRunId: null, lastRunStatus: 'completed', enabled: true })?.tone).toBe('success');
        expect(getTaskStatusBadge({ activeRunId: null, lastRunStatus: 'failed', enabled: true })?.tone).toBe('error');
        expect(getAgentDisplayName('claude')).toBe('Claude Code');
        expect(getAgentDisplayName('antigravity')).toBe('Antigravity');
        expect(getAgentDisplayName('codex')).toBe('Codex');
        expect(getWebhookDeliveryStatusInfo('accepted').tone).toBe('success');
        expect(getWebhookDeliveryStatusInfo('rejected_signature').tone).toBe('error');
        const url = formatScheduledWebhookUrl('https://paws.example/', 'tid');
        expect(url).toBe('https://paws.example/v1/hooks/tid');
        const curl = buildScheduledWebhookCurl(url, 'acc.tok', { header: 'x-paws-sig', encoding: 'hex', prefix: 'sha256=' });
        expect(curl).toContain('Authorization: Bearer acc.tok');
        expect(curl).toContain('x-paws-sig: sha256=<hmac-sha256-hex>');
    });

    it('maps notification policy, 3-state session binding summary, and agent-aware model/effort visibility', () => {
        expect(getNotificationPolicyDisplayKey('all')).toBe('scheduledTasks.notifyAll');
        expect(getNotificationPolicyDisplayKey('important')).toBe('scheduledTasks.notifyImportant');
        expect(getNotificationPolicyDisplayKey('none')).toBe('scheduledTasks.notifyNone');

        expect(getSessionBindingSummary({
            newChatEachRun: true,
            conversationSessionId: 'ignored',
            lastRunSessionId: 'ignored-last',
        })).toEqual({
            mode: 'new-each-run',
            labelKey: 'scheduledTasks.sessionBindingNewEachRun',
            sessionId: null,
        });
        expect(getSessionBindingSummary({
            newChatEachRun: false,
            conversationSessionId: 'existing-1',
            lastRunSessionId: 'last-1',
        })).toEqual({
            mode: 'existing',
            labelKey: 'scheduledTasks.sessionBindingExisting',
            sessionId: 'existing-1',
        });
        expect(getSessionBindingSummary({
            newChatEachRun: false,
            conversationSessionId: null,
            lastRunSessionId: 'dedicated-1',
        })).toEqual({
            mode: 'dedicated',
            labelKey: 'scheduledTasks.sessionBindingDedicated',
            sessionId: 'dedicated-1',
        });

        expect(shouldShowModelSetting({ agent: 'codex' })).toBe(true);
        expect(shouldShowModelSetting({ agent: 'antigravity' })).toBe(true);
        expect(shouldShowModelSetting({ agent: 'claude' })).toBe(false);
        expect(shouldShowModelSetting({ agent: 'claude', model: 'claude-sonnet' })).toBe(true);
        expect(shouldShowEffortSetting({ agent: 'codex' })).toBe(true);
        expect(shouldShowEffortSetting({ agent: 'antigravity' })).toBe(true);
        expect(shouldShowEffortSetting({ agent: 'claude' })).toBe(false);
        expect(shouldShowEffortSetting({ agent: 'claude', effort: 'high' })).toBe(true);

        const t = translate as unknown as typeof import('@/text').t;
        expect(formatEffortLabel('high', t)).toBe('high');
        expect(formatEffortLabel(undefined, t)).toBe('scheduledTasks.defaultModel');
    });

    it('formats editable draft schedule summaries gracefully including partial inputs', () => {
        const t = translate as unknown as typeof import('@/text').t;
        const base = {
            repeat: 'daily' as const,
            intervalUnit: 'hours' as const,
            minutes: '5',
            hours: '2',
            date: '2026-12-20',
            time: '21:00',
            weekdays: [1, 2, 3, 4, 5],
        };
        expect(formatDraftScheduleSummary(base, t)).toBe('每天 21:00');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'daily', time: '  ' }, t)).toBe('每天');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '15' }, t)).toBe('每 15 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '0' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '-5' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '0.5' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: '2.5' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'minutes', minutes: 'abc' }, t)).toBe('每 N 分钟');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'hours', hours: '3' }, t)).toBe('每 3 小时');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'hours', hours: 'Infinity' }, t)).toBe('每 N 小时');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'interval', intervalUnit: 'hours', hours: '0.5' }, t)).toBe('每 N 小时');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'weekly' }, t)).toBe('工作日 21:00');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'weekly', weekdays: [1, 3] }, t)).toBe('周一、周三 21:00');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'weekly', weekdays: [] }, t)).toBe('每周 21:00');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'weekly', weekdays: [], time: '  ' }, t)).toBe('每周');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'once' }, t)).toBe('2026-12-20 21:00');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'once', date: ' ', time: '  ' }, t)).toBe('仅一次');
        expect(formatDraftScheduleSummary({ ...base, repeat: 'webhook' }, t)).toBe('Webhook 触发');
    });
});
