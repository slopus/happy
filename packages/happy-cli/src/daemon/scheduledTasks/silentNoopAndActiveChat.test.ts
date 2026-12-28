import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    isSilentNoopScheduledReply,
    SCHEDULED_SILENT_NOOP_MARKER,
    ScheduledTaskConfigSchema,
    scheduledTaskPrompt,
} from '@slopus/happy-wire';
import { createScheduledRunTracker, scheduledNotificationPolicy } from '@/api/scheduledRun';
import { createScheduledTaskMcpControlHandler, scheduledTaskControlProof } from './mcpControlHandler';

const tempDirs: string[] = [];
afterEach(() => {
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('Scheduled tasks silent-noop contract & Bot chat integration', () => {
    it('detects silent-noop scheduled replies cleanly without false positives on normal deliverables', () => {
        expect(isSilentNoopScheduledReply(SCHEDULED_SILENT_NOOP_MARKER)).toBe(true);
        expect(isSilentNoopScheduledReply('[PAWS_SILENT_NOOP] Disk usage normal (42%)')).toBe(true);
        expect(isSilentNoopScheduledReply('  [paws_silent_noop] - 无新增异常  ')).toBe(true);
        expect(isSilentNoopScheduledReply('今日 AI 速报 EP02 已制作完成！')).toBe(false);
        expect(isSilentNoopScheduledReply('常规说明：如果无事才返回 [PAWS_SILENT_NOOP]')).toBe(false);
        expect(isSilentNoopScheduledReply('')).toBe(false);
    });

    it('appends silent-noop protocol guidance to scheduledTaskPrompt when silentWhenNoop is enabled', () => {
        const cfg = ScheduledTaskConfigSchema.parse({
            title: 'Mac mini 夜间巡检',
            prompt: '检查磁盘与内存，有异常就给清理勾选卡。',
            directory: '/tmp/mac-mini-ops',
            agent: 'antigravity',
            silentWhenNoop: true,
        });
        const prompt = scheduledTaskPrompt(cfg);
        expect(prompt).toContain(SCHEDULED_SILENT_NOOP_MARKER);
        expect(prompt).toContain('Silent-noop mode');

        const noisyCfg = ScheduledTaskConfigSchema.parse({
            title: '每日 AI 速报',
            prompt: '收集最新 AI 新闻并给 3 个选题选项。',
            directory: '/tmp/video-bot',
            agent: 'antigravity',
        });
        expect(scheduledTaskPrompt(noisyCfg)).not.toContain(SCHEDULED_SILENT_NOOP_MARKER);
    });

    it('persists silentWhenNoop through schedule_task MCP and exposes it in summaries', async () => {
        const storedTasks: any[] = [];
        let capturedConfig: any = null;
        const token = 'test-token';
        const auth = `PawsSchedule ${scheduledTaskControlProof(token)}`;

        const handler = createScheduledTaskMcpControlHandler({
            serverUrl: 'https://relay.example',
            token,
            machineId: 'machine-1',
            encryptConfig: cfg => {
                capturedConfig = cfg;
                return JSON.stringify(cfg);
            },
            decryptConfig: raw => JSON.parse(raw),
            findSession: () => ({
                startedBy: 'daemon',
                happySessionId: 'bot-session-1',
                pid: process.pid,
                happySessionMetadataFromLocalWebhook: {
                    path: '/tmp/video-bot',
                    flavor: 'antigravity',
                },
            } as any),
            fetchImpl: vi.fn(async (url: any, init?: RequestInit) => {
                const href = String(url);
                if (!init?.method || init.method === 'GET') {
                    return { ok: true, status: 200, json: async () => ({ tasks: storedTasks }) } as any;
                }
                if (init.method === 'PUT') {
                    const body = JSON.parse(String(init.body));
                    const task = {
                        ...body,
                        version: 1,
                        nextAt: Date.UTC(2026, 11, 29, 0, 30, 0),
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                        activeRunId: null,
                        bindingVersion: 1,
                        conversationSessionId: body.conversationSessionId ?? null,
                    };
                    storedTasks.splice(0, storedTasks.length, task);
                    return { ok: true, status: 200, json: async () => ({ task }) } as any;
                }
                throw new Error(`Unexpected fetch ${href}`);
            }) as any,
        });

        const res = await handler(auth, {
            tool: 'schedule_task',
            sessionId: 'bot-session-1',
            args: {
                title: '每日 AI 速报巡检',
                prompt: '抓一手新闻并生成每日速报选题。',
                scheduleType: 'daily',
                time: '08:30',
                timezone: 'Asia/Shanghai',
                bindToCurrentSession: true,
                silentWhenNoop: true,
            },
        });
        expect(res.status).toBe(200);
        expect(res.result.isError).not.toBe(true);
        expect(capturedConfig?.silentWhenNoop).toBe(true);
        const parsed = JSON.parse((res.result.content[0] as any).text);
        expect(parsed.silentWhenNoop).toBe(true);
        expect(parsed.boundSessionId).toBe('bot-session-1');
        expect(parsed.nextAt).toBeTruthy();
    });

    it('suppresses done push policy to none when a notificationPolicy=all scheduled turn replies with [PAWS_SILENT_NOOP]', () => {
        const dir = mkdtempSync(join(tmpdir(), 'paws-sched-noop-'));
        tempDirs.push(dir);
        const runId = '11111111-1111-4111-8111-111111111111';
        const taskId = '22222222-2222-4222-8222-222222222222';
        const claimId = '33333333-3333-4333-8333-333333333333';
        const tracker = createScheduledRunTracker({
            directory: dir,
            sessionId: 'bot-sess-noop',
            send: vi.fn().mockResolvedValue(undefined),
        });
        tracker.acceptMessage({
            localId: `scheduled:${runId}`,
            meta: { scheduledRun: { taskId, runId, claimId, notificationPolicy: 'all' } },
        });
        tracker.observe({ id: 'e1', time: 1, role: 'agent', turn: 't1', ev: { t: 'turn-start', localIds: [`scheduled:${runId}`] } } as any);
        expect(scheduledNotificationPolicy('bot-sess-noop')).toBe('all');
        tracker.observe({ id: 'e2', time: 2, role: 'agent', turn: 't1', ev: { t: 'text', text: '[PAWS_SILENT_NOOP] 无需处理' } } as any);
        tracker.observe({ id: 'e3', time: 3, role: 'agent', turn: 't1', ev: { t: 'turn-end', status: 'completed' } } as any);
        expect(scheduledNotificationPolicy('bot-sess-noop')).toBe('none');
    });
});
