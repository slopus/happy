import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { GLOBAL_STEWARD_BOT_ID } from '@slopus/happy-wire';
import type { Session } from '@/sync/storageTypes';
import {
    collectBotManagedWorkers,
    collectBotMatters,
    findActiveSessionForBot,
    isStewardBotSession,
} from './stewardBotUtils';
import { StewardBotEmptyState } from './StewardBotEmptyState';
import { SidebarBotsSection } from './SidebarBotsSection';
import { StewardBotWorkbench } from './StewardBotWorkbench';

const mocks = vi.hoisted(() => ({
    pathname: '/',
    push: vi.fn(),
    navigateToSession: vi.fn(),
    machines: [] as any[],
    sessions: {} as Record<string, Session>,
    listBots: vi.fn(),
    launchBot: vi.fn(),
    readConfig: vi.fn(),
    writeConfig: vi.fn(),
}));

vi.mock('react-native', async () => {
    const R = await import('react');
    return {
        Platform: { OS: 'web', select: (values: any) => values.web ?? values.default },
        View: 'View',
        ScrollView: 'ScrollView',
        TextInput: 'TextInput',
        ActivityIndicator: 'ActivityIndicator',
        Pressable: ({ children, ...props }: any) => R.createElement('Pressable', props, typeof children === 'function' ? children({ pressed: false }) : children),
    };
});
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return {
        StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn(appThemes.ginghamDark) },
        useUnistyles: () => ({ theme: appThemes.ginghamDark }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-router', () => ({
    useRouter: () => ({ push: mocks.push }),
    usePathname: () => mocks.pathname,
}));
vi.mock('@/hooks/useNavigateToSession', () => ({
    useNavigateToSession: () => mocks.navigateToSession,
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/scheduledTasks/SessionAutomationsSection', () => ({
    SessionAutomationsSection: 'SessionAutomationsSection',
}));
vi.mock('@/sync/storage', () => ({
    storage: (selector: any) => selector({ sessions: mocks.sessions }),
    useAllMachines: () => mocks.machines,
}));
vi.mock('@/sync/ops', () => ({
    machineListStewardBots: (...args: any[]) => mocks.listBots(...args),
    machineLaunchStewardBot: (...args: any[]) => mocks.launchBot(...args),
    machineReadStewardBotConfig: (...args: any[]) => mocks.readConfig(...args),
    machineWriteStewardBotConfig: (...args: any[]) => mocks.writeConfig(...args),
    machineReadGoalStewardConfig: vi.fn(),
    machineWriteGoalStewardConfig: vi.fn(),
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (m: any) => Boolean(m?.active),
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));

function makeBotSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 'sess-bot-1',
        seq: 1,
        createdAt: 1000,
        updatedAt: 2000,
        active: true,
        activeAt: 2000,
        metadataVersion: 1,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
        agentState: { requests: {} },
        metadata: {
            path: '/workspace/happy',
            host: 'macbook',
            machineId: 'machine-1',
            flavor: 'antigravity',
            stewardBot: {
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
                scopePath: '/home/.happy/bots/global-steward',
            },
            delegationV2: {
                version: 2,
                roles: [],
                tasks: [
                    {
                        id: 'task-run',
                        parentSessionId: 'sess-bot-1',
                        childSessionId: 'child-run',
                        title: 'Codex · 默认路由纠偏',
                        roleName: 'Backend',
                        agent: 'codex',
                        version: 1,
                        status: 'running',
                        startedAt: 1000,
                        updatedAt: 2100,
                        resultAvailable: false,
                    },
                    {
                        id: 'task-gate',
                        parentSessionId: 'sess-bot-1',
                        childSessionId: 'child-gate',
                        title: 'Gemini · 侧栏 Bots 专区',
                        roleName: 'Frontend',
                        agent: 'antigravity',
                        version: 2,
                        status: 'completed',
                        startedAt: 1000,
                        updatedAt: 2200,
                        resultAvailable: true,
                    },
                ],
            },
            delegationGovernanceV1: {
                version: 1,
                tasks: [
                    {
                        taskId: 'task-gate',
                        parentSessionId: 'sess-bot-1',
                        version: 2,
                        maxVersions: 3,
                        maxRevisions: 2,
                        approvedExtraRevisions: 0,
                        severityGate: 'p0-p1-block',
                        awaitingDecision: true,
                        gateId: 'gate-1',
                        gateReason: 'revision-limit-reached',
                        gateHeadline: '需要确认侧栏入口布局',
                        recommendedAction: 'accept',
                        updatedAt: 2300,
                    },
                ],
            },
        },
        ...overrides,
    };
}

describe('Steward Bot UI & utilities (M1)', () => {
    let tree: any;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.pathname = '/';
        mocks.push.mockReset();
        mocks.navigateToSession.mockReset();
        mocks.listBots.mockReset();
        mocks.launchBot.mockReset();
        mocks.readConfig.mockReset();
        mocks.writeConfig.mockReset();
        mocks.machines = [{ id: 'machine-1', active: true, metadata: { stewardBots: 1 } }];
        mocks.sessions = {};
    });

    afterEach(async () => {
        if (tree) await act(async () => tree.unmount());
        tree = null;
    });

    it('identifies Steward Bot sessions and ranks decision gates ahead of running tasks', () => {
        const botSession = makeBotSession();
        expect(isStewardBotSession(botSession)).toBe(true);
        expect(isStewardBotSession({ ...botSession, metadata: { ...botSession.metadata!, parentSessionId: 'other' } })).toBe(false);

        const matched = findActiveSessionForBot(
            { [botSession.id]: botSession },
            'machine-1',
            { botId: GLOBAL_STEWARD_BOT_ID, scope: 'global', scopePath: '' },
        );
        expect(matched?.id).toBe('sess-bot-1');

        const { matters, pendingCount, runningCount } = collectBotMatters(botSession, { [botSession.id]: botSession });
        expect(pendingCount).toBe(1);
        expect(runningCount).toBe(1);
        expect(matters[0].kind).toBe('gate');
        expect(matters[1].kind).toBe('running');

        const workers = collectBotManagedWorkers(botSession, { [botSession.id]: botSession });
        expect(workers).toHaveLength(2);
    });

    it('renders zero-opening-wall StewardBotEmptyState and wires starter chips', async () => {
        const onPickStarter = vi.fn();
        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={makeBotSession()} onPickStarter={onPickStarter} />);
        });
        expect(tree.root.findByProps({ testID: 'steward-bot-empty-state' })).toBeTruthy();
        const starter0 = tree.root.findByProps({ testID: 'steward-bot-starter-0' });
        await act(async () => { starter0.props.onPress(); });
        expect(onPickStarter).toHaveBeenCalledWith('stewardBot.starter1');
    });

    it('loads SidebarBotsSection and launches the Global Steward Bot when clicked without an active session', async () => {
        mocks.listBots.mockResolvedValue({
            success: true,
            botsRoot: '/tmp/bots',
            bots: [{
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                scopePath: '/tmp/bots/global-steward',
                proactivePush: true,
                initialized: true,
                updatedAt: 1000,
            }],
        });
        mocks.launchBot.mockResolvedValue({
            success: true,
            sessionId: 'sess-launched-99',
            bot: {
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                scopePath: '/tmp/bots/global-steward',
                proactivePush: true,
                initialized: true,
                updatedAt: 1000,
            },
        });

        await act(async () => {
            tree = TestRenderer.create(<SidebarBotsSection />);
        });
        const row = tree.root.findByProps({ testID: `sidebar-bot-row-${GLOBAL_STEWARD_BOT_ID}` });
        await act(async () => { await row.props.onPress(); });
        expect(mocks.launchBot).toHaveBeenCalledTimes(1);
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sess-launched-99');
    });

    it('renders StewardBotWorkbench matters and saves MEMORY.md edits with optimistic expectedRevision', async () => {
        const botSession = makeBotSession();
        mocks.sessions = { [botSession.id]: botSession };
        mocks.readConfig.mockResolvedValue({
            success: true,
            initialized: true,
            botId: GLOBAL_STEWARD_BOT_ID,
            scope: 'global',
            avatar: 'steward',
            scopePath: '/tmp/bots/global-steward',
            soulPath: '/tmp/bots/global-steward/.steward/SOUL.md',
            memoryPath: '/tmp/bots/global-steward/.steward/MEMORY.md',
            profilePath: '/tmp/bots/global-steward/.steward/profile.json',
            profile: {
                version: 1,
                name: '大总管',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                avatar: 'steward',
                proactivePush: true,
                updatedAt: 1000,
            },
            soul: '# Soul',
            memory: '# Memory',
            revision: 'rev-1',
        });
        mocks.writeConfig.mockResolvedValue({
            success: true,
            initialized: true,
            botId: GLOBAL_STEWARD_BOT_ID,
            scope: 'global',
            avatar: 'steward',
            scopePath: '/tmp/bots/global-steward',
            soulPath: '/tmp/bots/global-steward/.steward/SOUL.md',
            memoryPath: '/tmp/bots/global-steward/.steward/MEMORY.md',
            profilePath: '/tmp/bots/global-steward/.steward/profile.json',
            profile: {
                version: 1,
                name: '大总管',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                avatar: 'steward',
                proactivePush: true,
                updatedAt: 2000,
            },
            soul: '# Soul',
            memory: '# Updated Memory',
            revision: 'rev-2',
        });

        await act(async () => {
            tree = TestRenderer.create(<StewardBotWorkbench session={botSession} />);
        });
        expect(tree.root.findAllByProps({ testID: 'steward-bot-matter-gate' })).toHaveLength(1);
        expect(tree.root.findAllByProps({ testID: 'steward-bot-matter-running' })).toHaveLength(1);

        const memTab = tree.root.findByProps({ testID: 'steward-bot-tab-memory' });
        await act(async () => { memTab.props.onPress(); });
        const editor = tree.root.findByProps({ testID: 'steward-bot-md-editor' });
        await act(async () => { editor.props.onChangeText('# Updated Memory'); });
        const saveBtn = tree.root.findByProps({ testID: 'steward-bot-save-btn' });
        await act(async () => { await saveBtn.props.onPress(); });

        expect(mocks.writeConfig).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            botId: GLOBAL_STEWARD_BOT_ID,
            expectedRevision: 'rev-1',
            memory: '# Updated Memory',
        }));
    });
});
