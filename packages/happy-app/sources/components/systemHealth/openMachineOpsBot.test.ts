import { describe, expect, it, vi } from 'vitest';
import type { MachineHealthRow } from '@/hooks/useSystemHealth';
import type { Session } from '@/sync/storageTypes';
import type { StewardBotSummary } from '@slopus/happy-wire';

vi.mock('@/sync/ops', () => ({
    machineListStewardBots: vi.fn(),
    machineCreateStewardBot: vi.fn(),
    machineLaunchStewardBot: vi.fn(),
}));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({
    ensureSessionHydratedWithRetry: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/sync/retiredSessions', () => ({
    isRetiredSession: (session: { metadata?: { flavor?: string | null } | null }) => session.metadata?.flavor === 'retired',
}));
vi.mock('@/sync/storage', () => ({
    storage: { getState: () => ({ sessions: {} }) },
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        ensureSessionHydrated: vi.fn(),
        recordStewardBotOnboarding: vi.fn(),
        sendMessage: vi.fn(),
    },
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string, params?: Record<string, unknown>) => {
        if (key === 'systemHealth.alertMachineSwap') return `${params?.name}：Swap 占用 ${params?.value}`;
        if (key === 'systemHealth.alertMachineWorkers') return `${params?.name}：Worker 进程数 ${params?.value}`;
        return key;
    },
}));

import {
    MACHINE_OPS_BOT_ID,
    buildMachineHealthOpsPrompt,
    canOpenMachineOpsBot,
    openMachineOpsBot,
} from './openMachineOpsBot';

const GIB = 1024 ** 3;

function makeRow(overrides: Partial<MachineHealthRow> = {}): MachineHealthRow {
    return {
        machine: {
            id: 'mac-mini',
            seq: 1,
            createdAt: 1,
            updatedAt: 1,
            active: true,
            activeAt: Date.now(),
            metadata: {
                host: 'Mac-mini',
                displayName: 'Mac mini',
                platform: 'darwin',
                happyCliVersion: '1.3.20',
                happyHomeDir: '/Users/dev/.happy',
                homeDir: '/Users/dev',
                stewardBots: 1,
            },
            metadataVersion: 1,
            daemonState: null,
            daemonStateVersion: 1,
        },
        name: 'Mac mini',
        online: true,
        health: {
            sampledAt: 1_760_000_000_000,
            platform: 'darwin',
            cpuCount: 14,
            loadAvg1m: 3.1,
            loadAvg5m: 2.8,
            memTotalBytes: 64 * GIB,
            memAvailableBytes: 28 * GIB,
            swapTotalBytes: 17 * GIB,
            swapUsedBytes: 16.1 * GIB,
            diskTotalBytes: 460 * GIB,
            diskAvailableBytes: 66 * GIB,
            daemonUptimeSec: 3600,
            daemonRssBytes: 310 * 1024 ** 2,
            daemonHeapUsedBytes: 95 * 1024 ** 2,
            eventLoopLagMs: 2.1,
            trackedSessions: 16,
            workerProcessCount: 55,
            providerProcessCount: 55,
        },
        level: 'warning',
        alerts: [
            {
                code: 'machine-swap-high',
                level: 'warning',
                scope: 'machine',
                targetId: 'mac-mini',
                targetName: 'Mac mini',
                value: 16.1 * GIB,
            },
        ],
        ...overrides,
    };
}

function makeOpsBot(): StewardBotSummary {
    return {
        botId: MACHINE_OPS_BOT_ID,
        scope: 'global',
        name: '运维 & 资产管家',
        avatar: 'cleanup',
        mascot: 'ops',
        templateId: 'multi-model-dev',
        defaultAgent: 'codex',
        scopePath: '/Users/dev/.happy/bots/acct/infra-ops',
        proactivePush: true,
        initialized: true,
        updatedAt: 1_760_000_000_000,
    };
}

function makeBotSession(
    id: string,
    active: boolean,
    metadataOverrides: Partial<NonNullable<Session['metadata']>> = {},
): Session {
    return {
        id,
        seq: 1,
        createdAt: 100,
        updatedAt: 200,
        active,
        activeAt: 200,
        metadata: {
            path: '/Users/dev/.happy/bots/acct/infra-ops',
            host: 'Mac-mini',
            machineId: 'mac-mini',
            stewardBot: {
                botId: MACHINE_OPS_BOT_ID,
                scope: 'global',
                name: '运维 & 资产管家',
                avatar: 'cleanup',
                mascot: 'ops',
                scopePath: '/Users/dev/.happy/bots/acct/infra-ops',
            },
            ...metadataOverrides,
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: active ? 'online' : 200,
    };
}

describe('openMachineOpsBot', () => {
    it('checks online and stewardBots capability', () => {
        expect(canOpenMachineOpsBot(makeRow())).toBe(true);
        expect(canOpenMachineOpsBot(makeRow({ online: false }))).toBe(false);
        const withoutBots = makeRow();
        withoutBots.machine.metadata = { ...withoutBots.machine.metadata!, stewardBots: undefined };
        expect(canOpenMachineOpsBot(withoutBots)).toBe(false);
    });

    it('formats live metrics, alerts, and multi-select safety mandate into prompt', () => {
        const zh = buildMachineHealthOpsPrompt(makeRow(), undefined, 'zh-Hans');
        expect(zh.displayText).toContain('发现 1 条告警');
        expect(zh.prompt).toContain('Mac mini');
        expect(zh.prompt).toContain('16.1 GB');
        expect(zh.prompt).toContain('Workers：总 55');
        expect(zh.prompt).toContain('<options mode="multi">');

        const en = buildMachineHealthOpsPrompt(makeRow({ alerts: [], level: 'healthy' }), undefined, 'en');
        expect(en.displayText).toContain('read-only health check');
        expect(en.prompt).toContain('<options mode="multi">');
    });

    it('creates infra-ops bot when absent, launches a thread, hydrates, suppresses duplicate onboarding with exact version, and sends snapshot', async () => {
        const opsBot = makeOpsBot();
        const hydratedSession = makeBotSession('sess-ops-new', true, {
            stewardBot: {
                botId: MACHINE_OPS_BOT_ID,
                scope: 'global',
                name: '运维 & 资产管家',
                avatar: 'cleanup',
                mascot: 'ops',
                scopePath: '/Users/dev/.happy/bots/acct/infra-ops',
                onboarding: { enabled: true, version: 3, skipMountChecklist: true },
            },
        });
        const sessions: Record<string, Session> = {};
        const listBots = vi.fn().mockResolvedValue({ success: true, bots: [] });
        const createBot = vi.fn().mockResolvedValue({ success: true, created: true, bot: opsBot });
        const launchBot = vi.fn().mockResolvedValue({ success: true, sessionId: 'sess-ops-new', bot: opsBot });
        const ensureSessionHydrated = vi.fn().mockImplementation(async () => {
            sessions['sess-ops-new'] = hydratedSession;
            return true;
        });
        const recordOnboarding = vi.fn().mockResolvedValue(true);
        const sendMessage = vi.fn().mockResolvedValue({ localId: 'loc-1' });
        const notifyBotsChanged = vi.fn();
        const navigateToSession = vi.fn();

        const res = await openMachineOpsBot({
            row: makeRow(),
            navigateToSession,
            deps: {
                listBots,
                createBot,
                launchBot,
                getSessions: () => sessions,
                ensureSessionHydrated,
                recordOnboarding,
                sendMessage,
                notifyBotsChanged,
                getLanguage: () => 'zh-Hans',
                createRequestId: () => 'req-fixed',
            },
        });

        expect(res).toEqual({
            sessionId: 'sess-ops-new',
            botId: 'infra-ops',
            createdBot: true,
            reusedSession: false,
            promptDelivered: true,
        });
        expect(createBot).toHaveBeenCalledWith('mac-mini', {
            requestId: 'req-fixed',
            templateId: 'infra-ops',
            language: 'zh-Hans',
        });
        expect(launchBot).toHaveBeenCalledWith('mac-mini', {
            botId: 'infra-ops',
            requestId: 'req-fixed',
            language: 'zh-Hans',
        });
        expect(ensureSessionHydrated).toHaveBeenCalledWith('sess-ops-new');
        expect(recordOnboarding).toHaveBeenCalledWith('sess-ops-new', expect.objectContaining({
            botId: 'infra-ops',
            version: 3,
            status: 'triggered',
        }));
        expect(sendMessage).toHaveBeenCalledWith(
            'sess-ops-new',
            expect.stringContaining('16.1 GB'),
            expect.objectContaining({
                displayText: expect.stringContaining('发现 1 条告警'),
                skipComposerReferenceResolution: true,
            }),
        );
        expect(navigateToSession).toHaveBeenCalledWith('sess-ops-new');
        expect(notifyBotsChanged).toHaveBeenCalledTimes(2);
    });

    it('reuses createRes.existing on ALREADY_EXISTS when listBots failed or raced', async () => {
        const opsBot = makeOpsBot();
        const navigateToSession = vi.fn();
        const res = await openMachineOpsBot({
            row: makeRow(),
            navigateToSession,
            deps: {
                listBots: vi.fn().mockResolvedValue({ success: false, error: 'transient' }),
                createBot: vi.fn().mockResolvedValue({
                    success: false,
                    code: 'ALREADY_EXISTS',
                    existing: opsBot,
                    error: 'already exists',
                }),
                launchBot: vi.fn().mockResolvedValue({ success: true, sessionId: 'sess-existing-bot', bot: opsBot }),
                getSessions: () => ({}),
                ensureSessionHydrated: vi.fn().mockResolvedValue(true),
                recordOnboarding: vi.fn().mockResolvedValue(true),
                sendMessage: vi.fn().mockResolvedValue({ localId: 'loc-3' }),
                notifyBotsChanged: vi.fn(),
                getLanguage: () => 'zh-Hans',
                createRequestId: () => 'req-fixed',
            },
        });

        expect(res.createdBot).toBe(false);
        expect(res.sessionId).toBe('sess-existing-bot');
        expect(res.promptDelivered).toBe(true);
        expect(navigateToSession).toHaveBeenCalledWith('sess-existing-bot');
    });

    it('reuses existing active sendable infra-ops session, skips unsendable sessions, and skips redundant onboarding write on legacy session', async () => {
        const opsBot = makeOpsBot();
        const supersededSession = makeBotSession('sess-superseded', true, {
            conversationActiveSessionId: 'sess-other',
        });
        supersededSession.updatedAt = 400;
        const deletingSession = makeBotSession('sess-deleting', true, {
            conversationDeletePlan: { rootSessionId: 'sess-deleting', startedAt: 1, sessionIds: ['sess-deleting'] } as any,
        });
        deletingSession.updatedAt = 350;
        const activeSession = makeBotSession('sess-ops-active', true);
        activeSession.updatedAt = 200;

        const listBots = vi.fn().mockResolvedValue({ success: true, bots: [opsBot] });
        const createBot = vi.fn();
        const launchBot = vi.fn();
        const ensureSessionHydrated = vi.fn().mockResolvedValue(true);
        const recordOnboarding = vi.fn().mockResolvedValue(false);
        const sendMessage = vi.fn().mockResolvedValue({ localId: 'loc-2' });
        const navigateToSession = vi.fn();

        const res = await openMachineOpsBot({
            row: makeRow(),
            navigateToSession,
            deps: {
                listBots,
                createBot,
                launchBot,
                getSessions: () => ({
                    [supersededSession.id]: supersededSession,
                    [deletingSession.id]: deletingSession,
                    [activeSession.id]: activeSession,
                }),
                ensureSessionHydrated,
                recordOnboarding,
                sendMessage,
                notifyBotsChanged: vi.fn(),
                getLanguage: () => 'zh-Hans',
                createRequestId: () => 'req-fixed',
            },
        });

        expect(res).toEqual({
            sessionId: 'sess-ops-active',
            botId: 'infra-ops',
            createdBot: false,
            reusedSession: true,
            promptDelivered: true,
        });
        expect(createBot).not.toHaveBeenCalled();
        expect(launchBot).not.toHaveBeenCalled();
        expect(ensureSessionHydrated).toHaveBeenCalledWith('sess-ops-active');
        expect(recordOnboarding).not.toHaveBeenCalled();
        expect(sendMessage).toHaveBeenCalledTimes(1);
        expect(navigateToSession).toHaveBeenCalledWith('sess-ops-active');
    });

    it('still navigates to launched Ops Bot session if automatic message delivery throws, unless shouldNavigate returns false', async () => {
        const opsBot = makeOpsBot();
        const navigateToSession = vi.fn();

        const res = await openMachineOpsBot({
            row: makeRow(),
            navigateToSession,
            deps: {
                listBots: vi.fn().mockResolvedValue({ success: true, bots: [opsBot] }),
                createBot: vi.fn(),
                launchBot: vi.fn().mockResolvedValue({ success: true, sessionId: 'sess-ops-fallback', bot: opsBot }),
                getSessions: () => ({}),
                ensureSessionHydrated: vi.fn().mockResolvedValue(true),
                recordOnboarding: vi.fn().mockResolvedValue(true),
                sendMessage: vi.fn().mockRejectedValue(new Error('transient')),
                notifyBotsChanged: vi.fn(),
                getLanguage: () => 'en',
                createRequestId: () => 'req-fixed',
            },
        });

        expect(res.promptDelivered).toBe(false);
        expect(navigateToSession).toHaveBeenCalledWith('sess-ops-fallback');

        const suppressedNav = vi.fn();
        await openMachineOpsBot({
            row: makeRow(),
            shouldNavigate: () => false,
            navigateToSession: suppressedNav,
            deps: {
                listBots: vi.fn().mockResolvedValue({ success: true, bots: [opsBot] }),
                createBot: vi.fn(),
                launchBot: vi.fn().mockResolvedValue({ success: true, sessionId: 'sess-stale', bot: opsBot }),
                getSessions: () => ({}),
                ensureSessionHydrated: vi.fn().mockResolvedValue(true),
                recordOnboarding: vi.fn().mockResolvedValue(true),
                sendMessage: vi.fn().mockResolvedValue({ localId: 'loc-4' }),
                notifyBotsChanged: vi.fn(),
                getLanguage: () => 'en',
                createRequestId: () => 'req-fixed',
            },
        });
        expect(suppressedNav).not.toHaveBeenCalled();
    });
});
