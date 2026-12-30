import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { GLOBAL_STEWARD_BOT_ID } from '@slopus/happy-wire';
import type { Session } from '@/sync/storageTypes';
import {
    canHandoffSessionToStewardBot,
    collectActiveDelegatedTasksForBot,
    collectAttachableOrdinarySessions,
    collectBotManagedWorkers,
    collectBotMatters,
    collectProjectBotsFromSessions,
    collectSessionsForBot,
    findActiveSessionForBot,
    isDelegatedStewardBotSession,
    isStewardBotSession,
    subscribeStewardBotsChanged,
} from './stewardBotUtils';
import { StewardBotEmptyState } from './StewardBotEmptyState';
import { SidebarBotsSection } from './SidebarBotsSection';
import { StewardBotsHubScreen } from './StewardBotsHubScreen';
import { StewardBotWorkbench } from './StewardBotWorkbench';
import { BotTemplateGalleryModal } from './BotTemplateGalleryModal';
import { handoffSessionToStewardBot, matchGoalProjectForDirectory } from './stewardBotHandoff';
import { deleteStewardBot } from './stewardBotDeletion';
import { resetStewardBotThreadContextCacheForTest } from './useStewardBotThreadContext';
import { clearStewardBotsListCache, resetStewardBotsListCacheForTest } from './useStewardBotsList';

const mocks = vi.hoisted(() => ({
    pathname: '/',
    expansion: {} as Record<string, boolean>,
    unread: new Set<string>(),
    windowWidth: 1280,
    push: vi.fn(),
    replace: vi.fn(),
    navigateToSession: vi.fn(),
    machines: [] as any[],
    sessions: {} as Record<string, Session>,
    profileId: 'acct-1' as string,
    platformOS: 'web' as 'web' | 'ios' | 'android',
    appStateListeners: new Set<(state: string) => void>(),
    appStateRemove: vi.fn(),
    socketStatus: 'connected' as 'disconnected' | 'connecting' | 'connected' | 'error',
    socketLastConnectedAt: 1000 as number | null,
    storageListeners: new Set<() => void>(),
    notifyStorage: () => {
        for (const fn of mocks.storageListeners) fn();
    },
    listBots: vi.fn(),
    createBot: vi.fn(),
    launchBot: vi.fn(),
    deleteBot: vi.fn(),
    archiveMetadata: vi.fn(),
    killSession: vi.fn(),
    archiveSession: vi.fn(),
    readConfig: vi.fn(),
    writeConfig: vi.fn(),
    readGoalConfig: vi.fn(),
    writeGoalConfig: vi.fn(),
    skillCatalog: vi.fn(),
    readThreadContext: vi.fn(),
    writeThreadContext: vi.fn(),
    loadGoalProjects: vi.fn(),
}));

vi.mock('react-native', async () => {
    const R = await import('react');
    return {
        Platform: {
            get OS() { return mocks.platformOS; },
            select: (values: any) => values[mocks.platformOS] ?? values.default,
        },
        AppState: {
            addEventListener: (_event: string, listener: (state: string) => void) => {
                mocks.appStateListeners.add(listener);
                return {
                    remove: () => {
                        mocks.appStateListeners.delete(listener);
                        mocks.appStateRemove();
                    },
                };
            },
        },
        View: 'View',
        KeyboardAvoidingView: 'KeyboardAvoidingView',
        Image: 'Image',
        ScrollView: 'ScrollView',
        TextInput: 'TextInput',
        ActivityIndicator: 'ActivityIndicator',
        useWindowDimensions: () => ({ width: mocks.windowWidth, height: 800 }),
        Modal: ({ visible, children }: any) => (visible ? R.createElement('Modal', null, children) : null),
        Pressable: ({ children, ...props }: any) => R.createElement('Pressable', props, typeof children === 'function' ? children({ pressed: false }) : children),
    };
});
vi.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return {
        StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn(appThemes.ginghamDark) },
        useUnistyles: () => ({ theme: appThemes.ginghamDark }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@react-navigation/native', () => ({
    DrawerActions: { openDrawer: () => ({ type: 'OPEN_DRAWER' }) },
}));
vi.mock('@/utils/responsive', () => ({
    useIsTablet: () => false,
}));
vi.mock('expo-router', () => ({
    useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
    usePathname: () => mocks.pathname,
    useNavigation: () => ({ dispatch: vi.fn() }),
}));
vi.mock('@/hooks/useNavigateToSession', () => ({
    useNavigateToSession: () => mocks.navigateToSession,
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/components/settings/SettingsSelect', () => ({ SettingsSelect: 'SettingsSelect' }));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: () => ({ catalog: null, verified: false, loading: false, error: false, refresh: vi.fn(async () => {}), ensureFresh: vi.fn(async () => {}) }),
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: () => ({ catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn(async () => {}) }),
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn(async () => {}) }),
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => ({ profiles: [], bindings: [], migration: 'none', loading: false, busy: false, error: null }),
}));
vi.mock('@/components/mascots', () => ({
    getMascotImage: (id: string) => ({ uri: `mascot://${id}` }),
    getStewardMascotImage: () => ({ uri: 'mascot://paws-steward' }),
}));
vi.mock('@/components/codingAgents/CodingAgentIcon', () => ({
    CodingAgentIcon: 'CodingAgentIcon',
}));
vi.mock('@/components/scheduledTasks/SessionAutomationsSection', () => ({
    SessionAutomationsSection: 'SessionAutomationsSection',
}));
vi.mock('@/sync/storage', () => ({
    useUnreadSessionIds: () => mocks.unread,
    useLocalSetting: () => mocks.expansion,
    useLocalSettingUpdater: () => {
        const [, setExpansion] = React.useState(mocks.expansion);
        return (update: (current: typeof mocks.expansion) => typeof mocks.expansion) => {
            mocks.expansion = update(mocks.expansion);
            setExpansion(mocks.expansion);
        };
    },
    storage: (selector: any) => {
        const [, forceRender] = React.useState(0);
        React.useEffect(() => {
            const listener = () => forceRender(v => v + 1);
            mocks.storageListeners.add(listener);
            return () => { mocks.storageListeners.delete(listener); };
        }, []);
        return selector({
            sessions: mocks.sessions,
            profile: { id: mocks.profileId },
            socketStatus: mocks.socketStatus,
            socketLastConnectedAt: mocks.socketLastConnectedAt,
        });
    },
    useAllMachines: () => mocks.machines,
}));
vi.mock('@/sync/ops', () => ({
    machineListStewardBots: (...args: any[]) => mocks.listBots(...args),
    machineCreateStewardBot: (...args: any[]) => mocks.createBot(...args),
    machineLaunchStewardBot: (...args: any[]) => mocks.launchBot(...args),
    machineDeleteStewardBot: (...args: any[]) => mocks.deleteBot(...args),
    sessionRequestArchiveMetadata: (...args: any[]) => mocks.archiveMetadata(...args),
    sessionKill: (...args: any[]) => mocks.killSession(...args),
    sessionArchive: (...args: any[]) => mocks.archiveSession(...args),
    machineReadStewardBotConfig: (...args: any[]) => mocks.readConfig(...args),
    machineWriteStewardBotConfig: (...args: any[]) => mocks.writeConfig(...args),
    machineStewardBotSkillCatalog: (...args: any[]) => mocks.skillCatalog(...args),
    machineReadStewardBotThreadContext: (...args: any[]) => mocks.readThreadContext(...args),
    machineWriteStewardBotThreadContext: (...args: any[]) => mocks.writeThreadContext(...args),
    machineReadGoalStewardConfig: (...args: any[]) => mocks.readGoalConfig(...args),
    machineWriteGoalStewardConfig: (...args: any[]) => mocks.writeGoalConfig(...args),
}));
vi.mock('@/sync/projectGoals', () => ({
    loadGoalProjects: (...args: any[]) => mocks.loadGoalProjects(...args),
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
        resetStewardBotThreadContextCacheForTest();
        resetStewardBotsListCacheForTest();
        mocks.profileId = 'acct-1';
        mocks.platformOS = 'web';
        mocks.appStateListeners.clear();
        mocks.appStateRemove.mockReset();
        mocks.socketStatus = 'connected';
        mocks.socketLastConnectedAt = 1000;
        mocks.pathname = '/';
        mocks.expansion = {};
        mocks.unread.clear();
        mocks.push.mockReset();
        mocks.replace.mockReset();
        mocks.navigateToSession.mockReset();
        mocks.listBots.mockReset();
        mocks.launchBot.mockReset();
        mocks.deleteBot.mockReset();
        mocks.archiveMetadata.mockReset().mockResolvedValue({ version: 2, metadata: {} });
        mocks.killSession.mockReset().mockResolvedValue({ success: true });
        mocks.archiveSession.mockReset().mockResolvedValue({ success: true });
        mocks.readConfig.mockReset();
        mocks.writeConfig.mockReset();
        mocks.readGoalConfig.mockReset();
        mocks.writeGoalConfig.mockReset();
        mocks.readThreadContext.mockReset().mockResolvedValue({
            success: true,
            context: {
                sessionId: 'sess-bot-1',
                goalProject: null,
                attachedSessions: [],
                updatedAt: 0,
            },
        });
        mocks.writeThreadContext.mockReset();
        mocks.loadGoalProjects.mockReset().mockResolvedValue([]);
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

    it('renders zero-opening-wall StewardBotEmptyState with full-width Android-safe layout and wires starter chips', async () => {
        const onPickStarter = vi.fn();
        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={makeBotSession()} onPickStarter={onPickStarter} />);
        });
        const rootNode = tree.root.findByProps({ testID: 'steward-bot-empty-state' });
        expect(rootNode).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-empty-avatar' })).toBeTruthy();
        // Root must stretch horizontally without flex: 1 so Android Yoga never collapses the checklist card or clips top/bottom.
        expect(rootNode.props.style).toMatchObject({ alignSelf: 'stretch', width: '100%' });
        expect(rootNode.props.style.flex).toBeUndefined();

        const cardNode = tree.root.findByProps({ testID: 'steward-bot-empty-card' });
        const cardStyles = Array.isArray(cardNode.props.style) ? Object.assign({}, ...cardNode.props.style) : cardNode.props.style;
        expect(cardStyles).toMatchObject({ width: '100%', alignSelf: 'center' });
        for (const textNode of cardNode.findAllByType('Text')) {
            const flat = Array.isArray(textNode.props.style) ? Object.assign({}, ...textNode.props.style.filter(Boolean)) : (textNode.props.style ?? {});
            expect(flat.flex).toBeUndefined();
        }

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

    it('folds the entire section independently of its thread rows and other sidebar groups', async () => {
        const current = makeBotSession();
        const newer = makeBotSession({ id: 'newer', updatedAt: 5000 });
        mocks.sessions = { [current.id]: current, [newer.id]: newer };
        mocks.pathname = `/session/${current.id}`;
        mocks.expansion = { 'projects:abc': false };
        mocks.listBots.mockResolvedValue({ success: true, bots: [] });
        await act(async () => { tree = TestRenderer.create(<SidebarBotsSection />); });

        const button = (testID: string) => tree.root.findByProps({ testID });
        const toggle = () => button('sidebar-bots-toggle');
        const row = () => button(`sidebar-bot-row-${GLOBAL_STEWARD_BOT_ID}`);
        expect(toggle().props.accessibilityState.expanded).toBe(true);
        expect(toggle().props['aria-expanded']).toBe(true);
        await act(async () => { row().props.onPress(); });
        expect(row().props.accessibilityState.expanded).toBe(false);
        await act(async () => { toggle().props.onPress(); });
        expect(toggle().props.accessibilityState.expanded).toBe(false);
        expect(mocks.expansion).toEqual({ 'projects:abc': false, 'sections:bots': false });
        for (const testID of ['sidebar-bots-create', 'sidebar-bots-open-hub', `sidebar-bot-row-${GLOBAL_STEWARD_BOT_ID}`, 'sidebar-bot-thread-newer']) {
            expect(tree.root.findAllByProps({ testID })).toHaveLength(0);
        }
        expect(mocks.navigateToSession).not.toHaveBeenCalled();
        const face = button(`sidebar-bot-preview-${GLOBAL_STEWARD_BOT_ID}`);
        expect(face.props.accessibilityState.selected).toBe(true);
        expect(face.props['aria-current']).toBe(true);
        expect(toggle().props['aria-expanded']).toBe(false);
        await act(async () => { face.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledWith(current.id);
        expect(mocks.launchBot).not.toHaveBeenCalled();
        expect(toggle().props.accessibilityState.expanded).toBe(false);

        await act(async () => { toggle().props.onPress(); });
        expect(row().props.accessibilityState.expanded).toBe(false);
        expect(tree.root.findAllByProps({ testID: 'sidebar-bots-preview' })).toHaveLength(0);
        expect(button('sidebar-bots-create')).toBeTruthy();
        expect(button('sidebar-bots-open-hub')).toBeTruthy();
        expect(mocks.expansion).toEqual({ 'projects:abc': false });
        expect(mocks.listBots).toHaveBeenCalledTimes(1);
    });

    it('restores a folded section, prioritizes attention and unread threads and opens the chosen Bot', async () => {
        mocks.expansion = { 'sections:bots': false };
        const pending = makeBotSession();
        const unread = makeBotSession({
            id: 'unread',
            metadata: {
                ...pending.metadata!,
                stewardBot: { ...pending.metadata!.stewardBot!, botId: 'review' },
                delegationV2: undefined,
                delegationGovernanceV1: undefined,
            },
        });
        mocks.unread.add(unread.id);
        mocks.sessions = { [pending.id]: pending, [unread.id]: unread };
        mocks.listBots.mockResolvedValue({ success: true, bots: [
            { scope: 'global', botId: 'empty', name: 'Empty' },
            { scope: 'global', botId: 'review', name: 'Review' },
            { scope: 'global', botId: GLOBAL_STEWARD_BOT_ID, name: 'Steward' },
        ] });
        mocks.launchBot.mockResolvedValue({ success: true, sessionId: 'launched' });
        await act(async () => { tree = TestRenderer.create(<SidebarBotsSection />); });
        const strip = tree.root.findByProps({ testID: 'sidebar-bots-preview' });
        expect(strip.props.horizontal).toBe(true);
        const faces = strip.findAllByType('Pressable');
        expect(faces.map((face: any) => face.props.testID)).toEqual([
            `sidebar-bot-preview-${GLOBAL_STEWARD_BOT_ID}`, 'sidebar-bot-preview-review', 'sidebar-bot-preview-empty',
        ]);
        expect(faces[1].props.accessibilityLabel).toContain('sessionSearch.status.unread');
        await act(async () => { faces[1].props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledWith(unread.id);
        expect(mocks.launchBot).not.toHaveBeenCalled();
        await act(async () => { faces[2].props.onPress(); });
        expect(mocks.launchBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({ botId: 'empty' }));
        expect(mocks.navigateToSession).toHaveBeenLastCalledWith('launched');
        expect(mocks.expansion).toEqual({ 'sections:bots': false });
    });

    it('requires confirmation, archives the selected Bot thread, and leaves its thread route after deletion', async () => {
        const customBot = {
            botId: 'custom-reviewer',
            scope: 'global' as const,
            name: '开源雷达',
            avatar: 'reviewer' as const,
            templateId: 'multi-model-dev' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/custom-reviewer',
            proactivePush: true,
            initialized: true,
            updatedAt: 1000,
        };
        const botSession = makeBotSession({
            id: 'sess-custom-reviewer',
            metadata: {
                ...makeBotSession().metadata!,
                stewardBot: {
                    botId: customBot.botId,
                    scope: 'global',
                    name: customBot.name,
                    avatar: customBot.avatar,
                    scopePath: customBot.scopePath,
                },
            },
        });
        mocks.pathname = `/session/${botSession.id}`;
        mocks.sessions = { [botSession.id]: botSession };
        mocks.listBots.mockResolvedValue({ success: true, botsRoot: '/tmp/bots', bots: [customBot] });
        mocks.deleteBot.mockResolvedValue({ success: true, deleted: true, botId: customBot.botId });

        await act(async () => { tree = TestRenderer.create(<SidebarBotsSection />); });
        const deleteButton = tree.root.findByProps({ testID: `sidebar-bot-delete-${customBot.botId}` });
        await act(async () => { deleteButton.props.onPress({ stopPropagation: vi.fn() }); });
        expect(tree.root.findByProps({ testID: 'steward-bot-delete-dialog' })).toBeTruthy();
        expect(mocks.deleteBot).not.toHaveBeenCalled();

        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-delete-confirm' }).props.onPress();
        });
        expect(mocks.archiveMetadata).toHaveBeenCalledWith(botSession);
        expect(mocks.killSession).toHaveBeenCalledWith('child-run');
        expect(mocks.archiveSession).toHaveBeenCalledWith('child-gate');
        expect(mocks.killSession).toHaveBeenCalledWith(botSession.id);
        expect(mocks.deleteBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({ botId: customBot.botId }));
        expect(mocks.replace).toHaveBeenCalledWith('/bots');
    });

    it('retries a thread already marked archiveRequested instead of skipping it', async () => {
        const customBot = {
            botId: 'custom-retry',
            scope: 'global' as const,
            name: 'Retry Bot',
            avatar: 'reviewer' as const,
            templateId: 'multi-model-dev' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/custom-retry',
            proactivePush: true,
            initialized: true,
            updatedAt: 1000,
        };
        const retrySession = makeBotSession({
            id: 'sess-custom-retry',
            metadata: {
                ...makeBotSession().metadata!,
                lifecycleState: 'archiveRequested',
                delegationV2: undefined,
                delegatedTasks: undefined,
                stewardBot: {
                    botId: customBot.botId,
                    scope: 'global',
                    name: customBot.name,
                    avatar: customBot.avatar,
                    scopePath: customBot.scopePath,
                },
            },
        });
        mocks.archiveMetadata.mockResolvedValue({ version: 2, metadata: {} });
        mocks.killSession.mockResolvedValue({ success: false, message: 'offline' });
        mocks.archiveSession
            .mockResolvedValueOnce({ success: false, message: 'temporary failure' })
            .mockResolvedValue({ success: true });
        mocks.deleteBot.mockResolvedValue({ success: true, deleted: true, botId: customBot.botId });

        await expect(deleteStewardBot({
            machine: mocks.machines[0],
            bot: customBot,
            sessions: { [retrySession.id]: retrySession },
        })).rejects.toThrow('temporary failure');

        await deleteStewardBot({
            machine: mocks.machines[0],
            bot: customBot,
            sessions: { [retrySession.id]: retrySession },
        });
        expect(mocks.archiveMetadata).not.toHaveBeenCalled();
        expect(mocks.archiveSession).toHaveBeenCalledTimes(2);
        expect(mocks.deleteBot).toHaveBeenCalledTimes(1);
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

    it('renders clickable requirement threads and + New thread without legacy static Main chat row, plus folded project bots', async () => {
        const thread1 = makeBotSession({
            id: 'sess-thread-1',
            updatedAt: 3000,
            metadata: {
                ...makeBotSession().metadata!,
                summary: { text: '修复默认工作目录', updatedAt: 3000 },
            },
        });
        const thread2 = makeBotSession({
            id: 'sess-thread-2',
            updatedAt: 2500,
            metadata: {
                ...makeBotSession().metadata!,
                summary: { text: '规划大总管 M2b 模板', updatedAt: 2500 },
            },
        });
        const projectBotSession: Session = {
            ...makeBotSession(),
            id: 'sess-proj-bot-1',
            metadata: {
                path: '/code/podcast',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'codex',
                goalBoard: {
                    featurePath: '/goals/projects/podcast-studio',
                    stewardBot: true,
                },
            },
        };
        mocks.sessions = {
            [thread1.id]: thread1,
            [thread2.id]: thread2,
            [projectBotSession.id]: projectBotSession,
        };
        mocks.pathname = '/session/sess-thread-1';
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
            sessionId: 'sess-thread-3',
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

        expect(collectSessionsForBot(mocks.sessions, 'machine-1', { botId: GLOBAL_STEWARD_BOT_ID, scope: 'global', scopePath: '' }).map(s => s.id))
            .toEqual(['sess-thread-1', 'sess-thread-2']);
        const foldedProjectBots = collectProjectBotsFromSessions(mocks.sessions, 'machine-1');
        expect(foldedProjectBots).toHaveLength(1);
        expect(foldedProjectBots[0].name).toBe('podcast-studio');

        await act(async () => {
            tree = TestRenderer.create(<SidebarBotsSection />);
        });

        // Legacy non-clickable subrow is gone; real clickable threads and + New thread exist.
        expect(tree.root.findAllByProps({ testID: `sidebar-bot-subrow-${GLOBAL_STEWARD_BOT_ID}` })).toHaveLength(0);
        const thread2Row = tree.root.findByProps({ testID: 'sidebar-bot-thread-sess-thread-2' });
        await act(async () => { thread2Row.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sess-thread-2');

        const newThreadBtn = tree.root.findByProps({ testID: `sidebar-bot-new-thread-${GLOBAL_STEWARD_BOT_ID}` });
        await act(async () => { await newThreadBtn.props.onPress(); });
        expect(mocks.launchBot).toHaveBeenCalledTimes(1);
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sess-thread-3');

        // Folded project bot is visible directly inside Bots section.
        expect(tree.root.findByProps({ testID: `sidebar-bot-row-${foldedProjectBots[0].botId}` })).toBeTruthy();
        await act(async () => { tree.root.findByProps({ testID: 'sidebar-bots-toggle' }).props.onPress(); });
        const projectFace = tree.root.findByProps({ testID: `sidebar-bot-preview-${foldedProjectBots[0].botId}` });
        await act(async () => { projectFace.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenLastCalledWith(projectBotSession.id);
        expect(mocks.launchBot).toHaveBeenCalledTimes(1);
    });

    it('supports Layer 2 project binding, session attachment, and 2-layer memory transparency in StewardBotWorkbench', async () => {
        const botSession = makeBotSession();
        const ordinarySession: Session = {
            ...makeBotSession(),
            id: 'sess-ordinary-1',
            metadata: {
                path: '/code/happy',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                summary: { text: '原型对齐讨论', updatedAt: 4000 },
            },
        };
        mocks.sessions = {
            [botSession.id]: botSession,
            [ordinarySession.id]: ordinarySession,
        };
        expect(collectAttachableOrdinarySessions(mocks.sessions, botSession.id, 'machine-1').map(s => s.id))
            .toEqual(['sess-ordinary-1']);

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
        mocks.loadGoalProjects.mockResolvedValue([
            {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
                features: [],
            },
        ]);
        mocks.writeThreadContext.mockImplementation(async (_machineId: string, req: any) => ({
            success: true,
            context: {
                sessionId: botSession.id,
                goalProject: req.goalProject !== undefined ? req.goalProject : null,
                attachedSessions: req.attachedSessions ?? [],
                updatedAt: 5000,
            },
        }));

        await act(async () => {
            tree = TestRenderer.create(<StewardBotWorkbench session={botSession} />);
        });

        // Switch to Context (关联) tab and bind a goal-first-ops project.
        const linksTab = tree.root.findByProps({ testID: 'steward-bot-tab-links' });
        await act(async () => { linksTab.props.onPress(); });
        const pickProjectBtn = tree.root.findByProps({ testID: 'steward-bot-links-pick-project' });
        await act(async () => { pickProjectBtn.props.onPress(); });
        const projectOpt = tree.root.findByProps({ testID: 'steward-bot-project-option-happy' });
        await act(async () => { await projectOpt.props.onPress(); });

        expect(mocks.writeThreadContext).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            sessionId: botSession.id,
            botId: GLOBAL_STEWARD_BOT_ID,
            goalProject: {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
            },
        }));

        // Attach an existing ordinary session.
        const attachBtn = tree.root.findByProps({ testID: 'steward-bot-links-attach-sessions' });
        await act(async () => { attachBtn.props.onPress(); });
        const sessionOpt = tree.root.findByProps({ testID: 'steward-bot-session-option-sess-ordinary-1' });
        await act(async () => { sessionOpt.props.onPress(); });
        const confirmBtn = tree.root.findByProps({ testID: 'steward-bot-sessions-confirm' });
        await act(async () => { await confirmBtn.props.onPress(); });

        expect(mocks.writeThreadContext).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            sessionId: botSession.id,
            botId: GLOBAL_STEWARD_BOT_ID,
            attachedSessions: [{ sessionId: 'sess-ordinary-1', title: '原型对齐讨论' }],
        }));

        // Memory tab clearly renders both Layer 1 and Layer 2 separation cards.
        const memTab = tree.root.findByProps({ testID: 'steward-bot-tab-memory' });
        await act(async () => { memTab.props.onPress(); });
        expect(tree.root.findByProps({ testID: 'steward-bot-memory-layer1-banner' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-memory-layer2-card' })).toBeTruthy();
    });

    it('opens Orca 5+1 BotTemplateGalleryModal from SidebarBotsSection +, creates specialist & blank bots, and launches immediately', async () => {
        mocks.windowWidth = 1280;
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
        mocks.createBot.mockResolvedValue({
            success: true,
            created: true,
            bot: {
                botId: 'arch-reviewer',
                scope: 'global',
                name: '架构审稿 & 排障官',
                avatar: 'reviewer',
                templateId: 'multi-model-dev',
                defaultAgent: 'codex',
                scopePath: '/tmp/bots/arch-reviewer',
                proactivePush: true,
                initialized: true,
                updatedAt: 2000,
            },
        });
        mocks.launchBot.mockResolvedValue({
            success: true,
            sessionId: 'sess-arch-rev-1',
            bot: {
                botId: 'arch-reviewer',
                scope: 'global',
                name: '架构审稿 & 排障官',
                avatar: 'reviewer',
                templateId: 'multi-model-dev',
                defaultAgent: 'codex',
                scopePath: '/tmp/bots/arch-reviewer',
                proactivePush: true,
                initialized: true,
                updatedAt: 2000,
            },
        });

        await act(async () => {
            tree = TestRenderer.create(<SidebarBotsSection />);
        });

        const addBtn = tree.root.findByProps({ testID: 'sidebar-bots-create' });
        await act(async () => { addBtn.props.onPress(); });

        expect(tree.root.findByProps({ testID: 'steward-bot-template-modal' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-template-row-arch-reviewer' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-template-row-ui-designer' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-template-row-knowledge-sec' })).toBeTruthy();

        const useBtn = tree.root.findByProps({ testID: 'steward-bot-template-cta-arch-reviewer' });
        await act(async () => { await useBtn.props.onPress(); });

        expect(mocks.createBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            templateId: 'arch-reviewer',
            language: 'zh-Hans',
        }));
        expect(mocks.launchBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            botId: 'arch-reviewer',
        }));
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sess-arch-rev-1');

        // Also test standalone + Blank Bot creation & mobile drill-in view.
        const onCreated = vi.fn();
        const onOpenExisting = vi.fn();
        const onClose = vi.fn();
        mocks.windowWidth = 390;
        mocks.createBot.mockResolvedValueOnce({
            success: true,
            created: true,
            bot: {
                botId: 'custom-12345678',
                scope: 'global',
                name: '值班管家',
                avatar: 'release',
                mascot: 'ops',
                templateId: 'blank',
                defaultAgent: 'codex',
                scopePath: '/tmp/bots/custom-12345678',
                proactivePush: true,
                initialized: true,
                updatedAt: 3000,
            },
        });

        await act(async () => {
            tree.update(
                <BotTemplateGalleryModal
                    visible
                    machineId="machine-1"
                    supportsStewardBots
                    existingBots={[]}
                    onBotCreated={onCreated}
                    onOpenExistingBot={onOpenExisting}
                    onClose={onClose}
                />,
            );
        });

        const blankBtn = tree.root.findByProps({ testID: 'steward-bot-open-blank' });
        await act(async () => { blankBtn.props.onPress(); });
        expect(tree.root.findByProps({ testID: 'steward-bot-blank-form' })).toBeTruthy();

        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-blank-name-input' }).props.onChangeText('值班管家');
            tree.root.findByProps({ testID: 'steward-bot-blank-avatar-ops' }).props.onPress();
            tree.root.findByProps({ testID: 'steward-bot-blank-engine-codex' }).props.onPress();
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-blank-submit' }).props.onPress();
        });
        expect(mocks.createBot).toHaveBeenLastCalledWith('machine-1', expect.objectContaining({
            name: '值班管家',
            avatar: 'release',
            mascot: 'ops',
            defaultAgent: 'codex',
        }));
        expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ botId: 'custom-12345678' }));
    });

    it('supports one-click ordinary session lossless handoff with goal-first-ops auto-matching and empty-state handoff status', async () => {
        const machine = { id: 'machine-1', active: true, metadata: { stewardBots: 1 } } as any;
        const ordinarySession: Session = {
            ...makeBotSession(),
            id: 'sess-ordinary-handoff',
            metadata: {
                path: '/code/happy--feature-branch',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                summary: { text: '修复侧栏交互方案', updatedAt: 4000 },
            },
        };
        const botSession = makeBotSession();

        expect(canHandoffSessionToStewardBot(ordinarySession, machine)).toBe(true);
        expect(canHandoffSessionToStewardBot(botSession, machine)).toBe(false);
        expect(canHandoffSessionToStewardBot(ordinarySession, { ...machine, active: false })).toBe(false);

        const projects = [
            {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
                features: [],
            },
        ] as any[];
        expect(matchGoalProjectForDirectory(projects, '/code/happy--feature-branch')).toEqual({
            projectPath: '/goals/projects/happy',
            title: 'Happy / Paws',
            engineeringPath: '/code/happy',
        });
        expect(matchGoalProjectForDirectory(projects, '/other/repo')).toBeNull();

        mocks.loadGoalProjects.mockResolvedValue(projects);
        mocks.launchBot.mockResolvedValue({
            success: true,
            sessionId: 'sess-steward-handoff-1',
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
                updatedAt: 5000,
            },
            handoff: {
                sourceSessionId: 'sess-ordinary-handoff',
                status: 'mounted',
                snapshotId: 'snap-1',
                itemCount: 14,
                attachmentCount: 2,
                mountedAt: 5000,
            },
        });

        const handoffResult = await handoffSessionToStewardBot(ordinarySession, machine);
        expect(handoffResult.sessionId).toBe('sess-steward-handoff-1');
        expect(handoffResult.handoff?.status).toBe('mounted');
        expect(mocks.launchBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            botId: GLOBAL_STEWARD_BOT_ID,
            handoffSourceSessionId: 'sess-ordinary-handoff',
            goalProject: {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
            },
            attachedSessions: [{ sessionId: 'sess-ordinary-handoff', title: '修复侧栏交互方案' }],
        }));

        // Session titles > 256 chars must be clamped so StewardBotAttachedSessionSchema never rejects handoff.
        const longTitleSession: Session = {
            ...ordinarySession,
            id: 'sess-long-title',
            metadata: {
                ...ordinarySession.metadata!,
                summary: { text: '长'.repeat(320), updatedAt: 4500 },
            },
        };
        await handoffSessionToStewardBot(longTitleSession, machine);
        expect(mocks.launchBot).toHaveBeenLastCalledWith('machine-1', expect.objectContaining({
            attachedSessions: [{ sessionId: 'sess-long-title', title: '长'.repeat(256) }],
            threadTitle: expect.any(String),
        }));

        // Empty state shows truthful lossless handoff status caption when mounted.
        mocks.readThreadContext.mockResolvedValue({
            success: true,
            context: {
                sessionId: 'sess-bot-handoff-ui',
                goalProject: {
                    projectPath: '/goals/projects/happy',
                    title: 'Happy / Paws',
                    engineeringPath: '/code/happy',
                },
                attachedSessions: [{ sessionId: 'sess-ordinary-handoff', title: '修复侧栏交互方案' }],
                handoffSnapshot: {
                    sourceSessionId: 'sess-ordinary-handoff',
                    status: 'mounted',
                    snapshotId: 'snap-1',
                    itemCount: 14,
                    attachmentCount: 2,
                    mountedAt: 5000,
                },
                updatedAt: 5000,
            },
        });
        const onPickStarter = vi.fn();
        await act(async () => {
            tree = TestRenderer.create(
                <StewardBotEmptyState
                    session={makeBotSession({ id: 'sess-bot-handoff-ui' })}
                    onPickStarter={onPickStarter}
                />,
            );
        });
        expect(tree.root.findByProps({ testID: 'steward-bot-empty-handoff-status' })).toBeTruthy();
        const firstStarter = tree.root.findByProps({ testID: 'steward-bot-starter-0' });
        await act(async () => { firstStarter.props.onPress(); });
        expect(onPickStarter).toHaveBeenCalledWith('stewardBot.handoffStarter');
    });

    it('keeps desktop BotTemplateGalleryModal panes non-collapsed on web (no flex: 0 overriding width) and avoids duplicate + prefix on blank button', async () => {
        const flattenStyle = (style: unknown): Record<string, unknown> => {
            if (!style) return {};
            if (Array.isArray(style)) {
                return style.reduce<Record<string, unknown>>((acc, item) => Object.assign(acc, flattenStyle(item)), {});
            }
            return typeof style === 'object' ? { ...(style as Record<string, unknown>) } : {};
        };

        mocks.windowWidth = 1280;
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <BotTemplateGalleryModal
                    visible
                    machineId="machine-1"
                    supportsStewardBots
                    existingBots={[]}
                    onBotCreated={vi.fn()}
                    onOpenExistingBot={vi.fn()}
                    onClose={vi.fn()}
                />,
            );
        });

        const leftStyle = flattenStyle(tree.root.findByProps({ testID: 'steward-bot-template-left-pane' }).props.style);
        const rightStyle = flattenStyle(tree.root.findByProps({ testID: 'steward-bot-template-right-pane' }).props.style);
        expect(Number(leftStyle.flex)).toBeGreaterThan(0);
        expect(Number(rightStyle.flex)).toBeGreaterThan(0);
        expect(leftStyle.minWidth).toBe(0);
        expect(rightStyle.minWidth).toBe(0);

        const searchStyle = flattenStyle(tree.root.findByProps({ testID: 'steward-bot-template-search' }).props.style);
        expect(searchStyle.minWidth).toBe(0);

        const { zhHans } = await import('@/text/translations/zh-Hans');
        const { en } = await import('@/text/translations/en');
        expect(zhHans.stewardBot.templateBlankButton.startsWith('+')).toBe(false);
        expect(en.stewardBot.templateBlankButton.startsWith('+')).toBe(false);
    });

    it('omits cached defaultAgent when launching from SidebarBotsSection / StewardBotsHubScreen and refreshes sidebar after workbench save', async () => {
        const customBot = {
            botId: 'custom-qa-bot',
            scope: 'global' as const,
            name: 'QA Bot',
            avatar: 'bug' as const,
            mascot: 'bug' as const,
            templateId: 'blank' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/custom-qa-bot',
            proactivePush: true,
            initialized: true,
            updatedAt: 1000,
        };
        mocks.listBots.mockResolvedValue({
            success: true,
            botsRoot: '/tmp/bots',
            bots: [customBot],
        });
        mocks.launchBot.mockResolvedValue({
            success: true,
            sessionId: 'sess-fresh-codex',
            bot: { ...customBot, defaultAgent: 'codex' },
        });
        mocks.readConfig.mockResolvedValue({
            success: true,
            initialized: true,
            scopePath: '/tmp/bots/custom-qa-bot',
            soulPath: '/tmp/bots/custom-qa-bot/.steward/SOUL.md',
            memoryPath: '/tmp/bots/custom-qa-bot/.steward/MEMORY.md',
            profilePath: '/tmp/bots/custom-qa-bot/.steward/profile.json',
            profile: {
                version: 1,
                name: 'QA Bot',
                templateId: 'blank',
                defaultAgent: 'antigravity',
                avatar: 'bug',
                mascot: 'bug',
                proactivePush: true,
                memoryEnabled: true,
                createdAt: 1000,
                updatedAt: 1000,
            },
            soul: '# SOUL',
            memory: '# MEMORY',
            revision: 'rev-1',
        });
        mocks.writeConfig.mockImplementation(async (_machineId: string, req: any) => ({
            success: true,
            initialized: true,
            scopePath: '/tmp/bots/custom-qa-bot',
            soulPath: '/tmp/bots/custom-qa-bot/.steward/SOUL.md',
            memoryPath: '/tmp/bots/custom-qa-bot/.steward/MEMORY.md',
            profilePath: '/tmp/bots/custom-qa-bot/.steward/profile.json',
            profile: {
                version: 1,
                ...req.profile,
                createdAt: 1000,
                updatedAt: 2000,
            },
            soul: req.soul,
            memory: req.memory,
            revision: 'rev-2',
        }));

        const botSession = makeBotSession({
            id: 'sess-custom-qa-1',
            metadata: {
                ...makeBotSession().metadata!,
                stewardBot: {
                    ...makeBotSession().metadata!.stewardBot!,
                    botId: 'custom-qa-bot',
                    name: 'QA Bot',
                },
            },
        });
        mocks.sessions = { [botSession.id]: botSession };
        mocks.pathname = `/session/${botSession.id}`;

        await act(async () => {
            tree = TestRenderer.create(
                <>
                    <SidebarBotsSection />
                    <StewardBotWorkbench session={botSession} />
                </>,
            );
        });
        expect(mocks.listBots).toHaveBeenCalledTimes(1);

        // Switch defaultAgent to codex in workbench and save -> sidebar list refreshes immediately.
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-tab-memory' }).props.onPress();
        });
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-engine-codex' }).props.onPress();
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
        });
        expect(mocks.listBots).toHaveBeenCalledTimes(2);

        // Launching a new thread from sidebar does not pass stale `agent` override.
        const newThreadBtn = tree.root.findByProps({ testID: 'sidebar-bot-new-thread-custom-qa-bot' });
        await act(async () => { await newThreadBtn.props.onPress(); });
        expect(mocks.launchBot).toHaveBeenLastCalledWith('machine-1', expect.objectContaining({
            botId: 'custom-qa-bot',
        }));
        expect(mocks.launchBot.mock.calls.at(-1)?.[1]).not.toHaveProperty('agent');

        // Hub screen also refreshes on workbench save and omits cached `agent` override when launching.
        mocks.sessions = {};
        let hubTree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            hubTree = TestRenderer.create(<StewardBotsHubScreen />);
        });
        const listCountBeforeHubSave = mocks.listBots.mock.calls.length;
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-engine-antigravity' }).props.onPress();
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
        });
        // Both mounted SidebarBotsSection and StewardBotsHubScreen share 1 coalesced refresh and update together.
        expect(mocks.listBots.mock.calls.length).toBe(listCountBeforeHubSave + 1);
        expect(tree.root.findByProps({ testID: 'sidebar-bot-row-custom-qa-bot' })).toBeTruthy();
        expect(hubTree.root.findByProps({ testID: 'steward-hub-card-custom-qa-bot' })).toBeTruthy();

        const hubLaunchBtn = hubTree.root.findByProps({ testID: 'steward-hub-launch-custom-qa-bot' });
        await act(async () => { await hubLaunchBtn.props.onPress(); });
        expect(mocks.launchBot.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({
            botId: 'custom-qa-bot',
        }));
        expect(mocks.launchBot.mock.calls.at(-1)?.[1]).not.toHaveProperty('agent');
        await act(async () => { hubTree.unmount(); });

        // Unmounting workbench while a global Bot save is still in flight still notifies subscribers on success.
        let resolveInFlight!: (value: any) => void;
        mocks.writeConfig.mockImplementationOnce(() => new Promise(resolve => { resolveInFlight = resolve; }));
        const onChanged = vi.fn();
        const unsubscribe = subscribeStewardBotsChanged(onChanged);
        try {
            let wbTree!: TestRenderer.ReactTestRenderer;
            await act(async () => {
                wbTree = TestRenderer.create(<StewardBotWorkbench session={botSession} />);
            });
            await act(async () => {
                wbTree.root.findByProps({ testID: 'steward-bot-tab-memory' }).props.onPress();
            });
            await act(async () => {
                wbTree.root.findByProps({ testID: 'steward-bot-engine-codex' }).props.onPress();
            });
            let savePromise!: Promise<void>;
            await act(async () => {
                savePromise = wbTree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
            });
            await act(async () => {
                wbTree.unmount();
            });
            await act(async () => {
                resolveInFlight({
                    success: true,
                    initialized: true,
                    scopePath: '/tmp/bots/custom-qa-bot',
                    soulPath: '/tmp/bots/custom-qa-bot/.steward/SOUL.md',
                    memoryPath: '/tmp/bots/custom-qa-bot/.steward/MEMORY.md',
                    profilePath: '/tmp/bots/custom-qa-bot/.steward/profile.json',
                    profile: {
                        version: 1,
                        name: 'QA Bot',
                        templateId: 'blank',
                        defaultAgent: 'codex',
                        avatar: 'bug',
                        mascot: 'bug',
                        proactivePush: true,
                        createdAt: 1000,
                        updatedAt: 3000,
                    },
                    soul: '# SOUL',
                    memory: '# MEMORY',
                    revision: 'rev-3',
                });
                await savePromise;
            });
            expect(onChanged).toHaveBeenCalledTimes(1);

            // Project-scoped Steward Bot save does not spuriously fire global Bot list notifications.
            const projectBotSession = makeBotSession({
                id: 'sess-proj-steward-1',
                metadata: {
                    ...makeBotSession().metadata!,
                    stewardBot: undefined,
                    goalBoard: { stewardBot: true, featurePath: '/tmp/proj-a', title: 'Proj A' } as any,
                },
            });
            mocks.readGoalConfig.mockResolvedValueOnce({
                success: true,
                initialized: true,
                scopePath: '/tmp/proj-a',
                soulPath: '/tmp/proj-a/.steward/SOUL.md',
                memoryPath: '/tmp/proj-a/.steward/MEMORY.md',
                profilePath: '/tmp/proj-a/.steward/profile.json',
                profile: {
                    version: 1,
                    name: 'Proj A',
                    templateId: 'blank',
                    defaultAgent: 'antigravity',
                    avatar: 'project',
                    proactivePush: true,
                    createdAt: 1000,
                    updatedAt: 1000,
                },
                soul: '# SOUL',
                memory: '# MEMORY',
                revision: 'rev-p1',
            });
            mocks.writeGoalConfig.mockResolvedValueOnce({
                success: true,
                initialized: true,
                scopePath: '/tmp/proj-a',
                soulPath: '/tmp/proj-a/.steward/SOUL.md',
                memoryPath: '/tmp/proj-a/.steward/MEMORY.md',
                profilePath: '/tmp/proj-a/.steward/profile.json',
                profile: {
                    version: 1,
                    name: 'Proj A',
                    templateId: 'blank',
                    defaultAgent: 'codex',
                    avatar: 'project',
                    proactivePush: true,
                    createdAt: 1000,
                    updatedAt: 2000,
                },
                soul: '# SOUL',
                memory: '# MEMORY',
                revision: 'rev-p2',
            });
            let projTree!: TestRenderer.ReactTestRenderer;
            await act(async () => {
                projTree = TestRenderer.create(<StewardBotWorkbench session={projectBotSession} />);
            });
            await act(async () => {
                projTree.root.findByProps({ testID: 'steward-bot-tab-memory' }).props.onPress();
            });
            await act(async () => {
                projTree.root.findByProps({ testID: 'steward-bot-engine-codex' }).props.onPress();
            });
            await act(async () => {
                await projTree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
            });
            expect(mocks.writeGoalConfig).toHaveBeenCalledTimes(1);
            expect(onChanged).toHaveBeenCalledTimes(1);
            await act(async () => { projTree.unmount(); });
        } finally {
            unsubscribe();
        }
    });

    it('renders stateless empty-state Layer 1 copy and refreshes live when memoryEnabled is saved in workbench', async () => {
        const statelessSession = makeBotSession({
            id: 'sess-stateless-1',
            metadata: {
                ...makeBotSession().metadata!,
                stewardBot: {
                    ...makeBotSession().metadata!.stewardBot!,
                    memoryEnabled: false,
                },
            },
        });
        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={statelessSession} />);
        });
        const statelessRow = tree.root.findByProps({ testID: 'steward-bot-empty-check-layer1' });
        const statelessTexts = statelessRow.findAllByType('Text').map((node: any) => node.props.children);
        expect(statelessTexts).toContain('stewardBot.emptyCheckLayer1Stateless');
        expect(statelessTexts).not.toContain('stewardBot.emptyCheckLayer1');

        const memoryOnSession = makeBotSession({ id: 'sess-memory-on-1' });
        mocks.readConfig.mockResolvedValueOnce({
            success: true,
            initialized: true,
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
                memoryEnabled: true,
                createdAt: 1000,
                updatedAt: 1000,
            },
            soul: '# SOUL',
            memory: '# MEMORY',
            revision: 'rev-1',
        });
        mocks.writeConfig.mockResolvedValueOnce({
            success: true,
            initialized: true,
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
                memoryEnabled: false,
                createdAt: 1000,
                updatedAt: 2000,
            },
            soul: '# SOUL',
            memory: '# MEMORY',
            revision: 'rev-2',
        });
        // Second read triggered live by StewardBotEmptyState when notifyStewardBotsChanged fires.
        mocks.readConfig.mockResolvedValueOnce({
            success: true,
            initialized: true,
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
                memoryEnabled: false,
                createdAt: 1000,
                updatedAt: 2000,
            },
            soul: '# SOUL',
            memory: '# MEMORY',
            revision: 'rev-2',
        });
        await act(async () => {
            tree.update(
                <>
                    <StewardBotEmptyState session={memoryOnSession} />
                    <StewardBotWorkbench session={memoryOnSession} />
                </>,
            );
        });
        const memoryRowBefore = tree.root.findByProps({ testID: 'steward-bot-empty-check-layer1' });
        expect(memoryRowBefore.findAllByType('Text').map((node: any) => node.props.children)).toContain('stewardBot.emptyCheckLayer1');

        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-tab-memory' }).props.onPress();
        });
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-memory-enabled-switch' }).props.onValueChange(false);
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
        });
        const memoryRowAfter = tree.root.findByProps({ testID: 'steward-bot-empty-check-layer1' });
        const afterTexts = memoryRowAfter.findAllByType('Text').map((node: any) => node.props.children);
        expect(afterTexts).toContain('stewardBot.emptyCheckLayer1Stateless');
        expect(afterTexts).not.toContain('stewardBot.emptyCheckLayer1');
    });

    it('waits for socket connected, retries transient list failures, hydrates across route remounts, and refreshes on window focus', async () => {
        const globalBot = {
            botId: GLOBAL_STEWARD_BOT_ID,
            scope: 'global' as const,
            name: '大总管',
            avatar: 'steward' as const,
            mascot: 'steward' as const,
            templateId: 'multi-model-dev' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/global-steward',
            proactivePush: true,
            initialized: true,
            updatedAt: 1000,
        };
        const videoBot = {
            botId: 'visual-creator',
            scope: 'global' as const,
            name: 'Jacky 视频工作室',
            avatar: 'project' as const,
            mascot: 'creator' as const,
            templateId: 'staged-creation' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/visual-creator',
            proactivePush: true,
            initialized: true,
            updatedAt: 2000,
        };
        const opsBot = {
            botId: 'infra-ops',
            scope: 'global' as const,
            name: '运维 & 资产管家',
            avatar: 'release' as const,
            mascot: 'ops' as const,
            templateId: 'multi-model-dev' as const,
            defaultAgent: 'codex' as const,
            scopePath: '/tmp/bots/infra-ops',
            proactivePush: true,
            initialized: true,
            updatedAt: 3000,
        };

        vi.useFakeTimers();
        try {
            // 1. Pre-connect mount must NOT fire a doomed RPC while socket is disconnected.
            mocks.socketStatus = 'disconnected';
            mocks.socketLastConnectedAt = null;
            mocks.listBots
                .mockResolvedValueOnce({ success: false, error: 'Daemon RPC not ready' })
                .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });

            await act(async () => {
                tree = TestRenderer.create(<SidebarBotsSection />);
            });
            expect(mocks.listBots).not.toHaveBeenCalled();

            // 2. Socket connects -> first RPC transiently fails -> backoff retry recovers visual-creator automatically.
            mocks.socketStatus = 'connected';
            mocks.socketLastConnectedAt = 2000;
            await act(async () => {
                mocks.notifyStorage();
            });
            expect(mocks.listBots).toHaveBeenCalledTimes(1);
            expect(tree.root.findAllByProps({ testID: 'sidebar-bot-row-visual-creator' })).toHaveLength(0);

            await act(async () => {
                await vi.advanceTimersByTimeAsync(1_500);
            });
            expect(mocks.listBots).toHaveBeenCalledTimes(2);
            expect(tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' })).toBeTruthy();

            // 3. Remounting SidebarBotsSection (e.g., route change `/` -> `/new`) renders cached Bots on Frame 0 before RPC resolves.
            let resolveRemount!: (value: any) => void;
            mocks.listBots.mockImplementationOnce(() => new Promise(resolve => { resolveRemount = resolve; }));
            await act(async () => {
                tree.unmount();
            });
            await act(async () => {
                tree = TestRenderer.create(<SidebarBotsSection />);
            });
            expect(tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' })).toBeTruthy();
            await act(async () => {
                resolveRemount({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });
            });

            // 4. Returning to the window after cooldown silently refreshes and surfaces Bots created in the background.
            const focusListeners: Array<() => void> = [];
            const prevWindow = (globalThis as any).window;
            (globalThis as any).window = {
                addEventListener: (event: string, fn: () => void) => {
                    if (event === 'focus') focusListeners.push(fn);
                },
                removeEventListener: vi.fn(),
            };
            try {
                await act(async () => {
                    tree.unmount();
                });
                mocks.listBots
                    .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] })
                    .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot, opsBot] });
                await act(async () => {
                    tree = TestRenderer.create(<SidebarBotsSection />);
                });
                expect(tree.root.findAllByProps({ testID: 'sidebar-bot-row-infra-ops' })).toHaveLength(0);

                // Within cooldown -> ignored.
                vi.advanceTimersByTime(1_000);
                await act(async () => {
                    for (const fn of focusListeners) fn();
                });
                expect(tree.root.findAllByProps({ testID: 'sidebar-bot-row-infra-ops' })).toHaveLength(0);

                // Past 3s cooldown -> focus triggers silent refresh and surfaces newly added Bot.
                vi.advanceTimersByTime(3_000);
                await act(async () => {
                    for (const fn of focusListeners) fn();
                });
                expect(tree.root.findByProps({ testID: 'sidebar-bot-row-infra-ops' })).toBeTruthy();

                // Unmount cleans up window focus listener.
                const removeSpy = (globalThis as any).window.removeEventListener;
                await act(async () => {
                    tree.unmount();
                });
                expect(removeSpy).toHaveBeenCalledWith('focus', expect.any(Function));
            } finally {
                if (prevWindow === undefined) {
                    delete (globalThis as any).window;
                } else {
                    (globalThis as any).window = prevWindow;
                }
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it('covers visibilitychange, native AppState resume, disconnect invalidation, full backoff + catch, out-of-order rejection, mid-delete machine isolation, and account logout reset', async () => {
        const makeBot = (botId: string, name: string, updatedAt = 1000) => ({
            botId,
            scope: 'global' as const,
            name,
            avatar: 'project' as const,
            mascot: 'creator' as const,
            templateId: 'staged-creation' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: `/tmp/bots/${botId}`,
            proactivePush: true,
            initialized: true,
            updatedAt,
        });
        const globalBot = makeBot(GLOBAL_STEWARD_BOT_ID, '大总管', 1000);
        const videoBot = makeBot('visual-creator', 'Jacky 视频工作室', 2000);
        const opsBot = makeBot('infra-ops', '运维 & 资产管家', 3000);

        vi.useFakeTimers();
        try {
            // A. Full backoff [1500, 3000, 6000] + catch branch + disconnect cancelling retry & dropping stale pre-disconnect RPC.
            let resolveStalePreDisconnect!: (value: any) => void;
            mocks.listBots
                .mockRejectedValueOnce(new Error('network blip'))
                .mockResolvedValueOnce({ success: false, error: 'rpc-fail-1' })
                .mockResolvedValueOnce({ success: false, error: 'rpc-fail-2' })
                .mockResolvedValueOnce({ success: false, error: 'rpc-fail-3' })
                .mockImplementationOnce(() => new Promise(resolve => { resolveStalePreDisconnect = resolve; }))
                .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });

            await act(async () => {
                tree = TestRenderer.create(<StewardBotsHubScreen />);
            });
            expect(mocks.listBots).toHaveBeenCalledTimes(1);
            await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
            expect(mocks.listBots).toHaveBeenCalledTimes(2);
            await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
            expect(mocks.listBots).toHaveBeenCalledTimes(3);
            await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
            expect(mocks.listBots).toHaveBeenCalledTimes(4);
            // Exhausted retries -> no further automatic retries.
            await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
            expect(mocks.listBots).toHaveBeenCalledTimes(4);

            // Manual refresh starts RPC #5, then socket disconnects before RPC #5 settles -> late response must be ignored!
            const refreshBtn = tree.root.findByProps({ testID: 'steward-bots-hub-refresh' });
            await act(async () => { void refreshBtn.props.onPress(); });
            expect(mocks.listBots).toHaveBeenCalledTimes(5);
            mocks.socketStatus = 'disconnected';
            await act(async () => { mocks.notifyStorage(); });
            await act(async () => {
                resolveStalePreDisconnect({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, opsBot] });
            });
            expect(tree.root.findAllByProps({ testID: 'steward-hub-card-infra-ops' })).toHaveLength(0);

            // Reconnect with new socketLastConnectedAt triggers clean fetch #6 and clears prior error.
            mocks.socketStatus = 'connected';
            mocks.socketLastConnectedAt = 5000;
            await act(async () => { mocks.notifyStorage(); });
            expect(mocks.listBots).toHaveBeenCalledTimes(6);
            expect(tree.root.findByProps({ testID: 'steward-hub-card-visual-creator' })).toBeTruthy();

            // B. Concurrent Sidebar + Hub out-of-order response rejection: forced refresh #8 finishes before slower #7.
            let resolveSlowOld!: (value: any) => void;
            let resolveFastNew!: (value: any) => void;
            mocks.listBots.mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });

            let sidebarTree!: TestRenderer.ReactTestRenderer;
            await act(async () => {
                sidebarTree = TestRenderer.create(<SidebarBotsSection />);
            });
            mocks.listBots
                .mockImplementationOnce(() => new Promise(resolve => { resolveSlowOld = resolve; }))
                .mockImplementationOnce(() => new Promise(resolve => { resolveFastNew = resolve; }));
            // Hub refresh starts slow #7, then another refresh starts forced #8.
            await act(async () => { void tree.root.findByProps({ testID: 'steward-bots-hub-refresh' }).props.onPress(); });
            await act(async () => { void tree.root.findByProps({ testID: 'steward-bots-hub-refresh' }).props.onPress(); });
            await act(async () => {
                resolveFastNew({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot, opsBot] });
            });
            expect(sidebarTree.root.findByProps({ testID: 'sidebar-bot-row-infra-ops' })).toBeTruthy();
            expect(tree.root.findByProps({ testID: 'steward-hub-card-infra-ops' })).toBeTruthy();

            // Older #7 resolves later with stale subset -> MUST NOT revert Sidebar or Hub!
            await act(async () => {
                resolveSlowOld({ success: true, botsRoot: '/tmp/bots', bots: [globalBot] });
            });
            expect(sidebarTree.root.findByProps({ testID: 'sidebar-bot-row-infra-ops' })).toBeTruthy();
            expect(tree.root.findByProps({ testID: 'steward-hub-card-infra-ops' })).toBeTruthy();

            // C. Multi-account isolation & production clearStewardBotsListCache() without breaking mounted listeners.
            await act(async () => { clearStewardBotsListCache(); });
            expect(sidebarTree.root.findAllByProps({ testID: 'sidebar-bot-row-visual-creator' })).toHaveLength(0);
            expect(tree.root.findAllByProps({ testID: 'steward-hub-card-visual-creator' })).toHaveLength(0);

            // Switch to Account B -> Account A's bots never bleed; Account B loads its own bots cleanly.
            mocks.profileId = 'acct-2';
            mocks.listBots.mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });
            await act(async () => { mocks.notifyStorage(); });
            expect(sidebarTree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' })).toBeTruthy();
            expect(sidebarTree.root.findAllByProps({ testID: 'sidebar-bot-row-infra-ops' })).toHaveLength(0);
            await act(async () => { sidebarTree.unmount(); });

            // D. Mid-delete machine switch: deleting visual-creator on machine-1 while switching to machine-2 must NOT corrupt machine-2!
            let resolveDelete!: (value: any) => void;
            mocks.deleteBot.mockImplementationOnce(() => new Promise(resolve => { resolveDelete = resolve; }));
            mocks.listBots.mockResolvedValue({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });
            await act(async () => {
                tree.root.findByProps({ testID: 'steward-hub-delete-visual-creator' }).props.onPress({ stopPropagation: vi.fn() });
            });
            const confirmBtn = tree.root.findByProps({ testID: 'steward-bot-delete-confirm' });
            await act(async () => { void confirmBtn.props.onPress(); });
            // Switch active online machine from machine-1 -> machine-2 while delete on machine-1 is still in flight.
            mocks.machines = [{ id: 'machine-2', active: true, metadata: { stewardBots: 1 } }];
            await act(async () => { tree.update(<StewardBotsHubScreen />); });
            expect(tree.root.findByProps({ testID: 'steward-hub-card-visual-creator' })).toBeTruthy();
            await act(async () => {
                resolveDelete({ success: true, botId: 'visual-creator' });
            });
            // machine-2's visual-creator must still remain intact!
            expect(tree.root.findByProps({ testID: 'steward-hub-card-visual-creator' })).toBeTruthy();

            // E. Web document.visibilitychange ('hidden' ignored, 'visible' refreshes after cooldown) + cleanup.
            const docListeners: Array<() => void> = [];
            const docRemove = vi.fn();
            const prevWin = (globalThis as any).window;
            const prevDoc = (globalThis as any).document;
            (globalThis as any).window = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
            (globalThis as any).document = {
                visibilityState: 'hidden',
                addEventListener: (ev: string, fn: () => void) => { if (ev === 'visibilitychange') docListeners.push(fn); },
                removeEventListener: docRemove,
            };
            try {
                await act(async () => { tree.unmount(); });
                mocks.listBots
                    .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot] })
                    .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, opsBot] });
                await act(async () => { tree = TestRenderer.create(<SidebarBotsSection />); });
                vi.advanceTimersByTime(4_000);
                // Hidden -> ignored
                await act(async () => { for (const fn of docListeners) fn(); });
                expect(tree.root.findAllByProps({ testID: 'sidebar-bot-row-infra-ops' })).toHaveLength(0);
                // Visible -> refreshes silently
                (globalThis as any).document.visibilityState = 'visible';
                await act(async () => { for (const fn of docListeners) fn(); });
                expect(tree.root.findByProps({ testID: 'sidebar-bot-row-infra-ops' })).toBeTruthy();
                await act(async () => { tree.unmount(); });
                expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
            } finally {
                if (prevWin === undefined) delete (globalThis as any).window; else (globalThis as any).window = prevWin;
                if (prevDoc === undefined) delete (globalThis as any).document; else (globalThis as any).document = prevDoc;
            }

            // F. React Native AppState 'active' foreground refresh + sub.remove() cleanup on unmount.
            mocks.platformOS = 'android';
            mocks.listBots
                .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot] })
                .mockResolvedValueOnce({ success: true, botsRoot: '/tmp/bots', bots: [globalBot, videoBot] });
            await act(async () => { tree = TestRenderer.create(<SidebarBotsSection />); });
            vi.advanceTimersByTime(4_000);
            await act(async () => { for (const fn of mocks.appStateListeners) fn('background'); });
            expect(tree.root.findAllByProps({ testID: 'sidebar-bot-row-visual-creator' })).toHaveLength(0);
            await act(async () => { for (const fn of mocks.appStateListeners) fn('active'); });
            expect(tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' })).toBeTruthy();
            await act(async () => { tree.unmount(); });
            expect(mocks.appStateRemove).toHaveBeenCalled();
            tree = null;
        } finally {
            vi.useRealTimers();
        }
    });

    it('surfaces live delegated bot tasks in sidebar and hub with terminal/offline/self-delegation guards and clean post-completion collapse', async () => {
        const videoBot = {
            botId: 'visual-creator',
            scope: 'global' as const,
            name: 'Jacky 视频工作室',
            avatar: 'steward' as const,
            mascot: 'creator' as const,
            templateId: 'staged-creation' as const,
            defaultAgent: 'antigravity' as const,
            scopePath: '/tmp/bots/visual-creator',
            proactivePush: true,
            initialized: true,
            updatedAt: 2000,
        };
        const parentSession: Session = {
            ...makeBotSession({ id: 'parent-main' }),
            metadata: {
                path: '/workspace/happy',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [
                        {
                            id: 'task-video-run',
                            parentSessionId: 'parent-main',
                            childSessionId: 'child-video-run',
                            title: '制作《清北PhD与县城老板》',
                            roleName: 'Jacky 视频工作室',
                            agent: 'antigravity',
                            version: 1,
                            status: 'running',
                            startedAt: 1000,
                            updatedAt: 3000,
                            resultAvailable: false,
                        },
                        {
                            id: 'task-video-done',
                            parentSessionId: 'parent-main',
                            childSessionId: 'child-video-done',
                            title: '已完成但尚在休眠窗口',
                            roleName: 'Jacky 视频工作室',
                            agent: 'antigravity',
                            version: 1,
                            status: 'completed',
                            startedAt: 500,
                            updatedAt: 1500,
                            finishedAt: 1500,
                            resultAvailable: true,
                        },
                        {
                            id: 'task-video-cancelled',
                            parentSessionId: 'parent-main',
                            childSessionId: 'child-video-cancelled',
                            title: '已取消残留审批请求',
                            roleName: 'Jacky 视频工作室',
                            agent: 'antigravity',
                            version: 1,
                            status: 'cancelled',
                            startedAt: 400,
                            updatedAt: 1400,
                            finishedAt: 1400,
                            resultAvailable: false,
                        },
                        {
                            id: 'task-video-gate',
                            parentSessionId: 'parent-main',
                            childSessionId: 'child-video-gate',
                            title: '成片待拍板',
                            roleName: 'Jacky 视频工作室',
                            agent: 'antigravity',
                            version: 3,
                            status: 'completed',
                            startedAt: 800,
                            updatedAt: 2800,
                            finishedAt: 2800,
                            resultAvailable: true,
                        },
                    ],
                },
                delegationGovernanceV1: {
                    version: 1,
                    tasks: [
                        {
                            taskId: 'task-video-gate',
                            parentSessionId: 'parent-main',
                            version: 3,
                            maxVersions: 3,
                            maxRevisions: 2,
                            approvedExtraRevisions: 0,
                            severityGate: 'p0-p1-block',
                            awaitingDecision: true,
                            gateId: 'gate-video',
                            gateReason: 'revision-limit-reached',
                            gateHeadline: 'Needs decision',
                            recommendedAction: 'accept',
                            updatedAt: 2900,
                        },
                    ],
                },
            },
        };
        const archivedParent: Session = {
            ...makeBotSession({ id: 'parent-archived' }),
            metadata: {
                path: '/workspace/happy',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                lifecycleState: 'archived',
            },
        };
        const makeDelegatedChild = (id: string, taskId: string, parentId: string, overrides: Partial<Session> = {}): Session => ({
            ...makeBotSession({ id, active: true, thinking: false, updatedAt: 3100, ...overrides }),
            metadata: {
                path: '/tmp/bots/visual-creator',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                parentSessionId: parentId,
                delegatedTask: { parentSessionId: parentId, taskId },
                stewardBot: {
                    botId: 'visual-creator',
                    scope: 'global',
                    name: 'Jacky 视频工作室',
                    avatar: 'steward',
                    mascot: 'creator',
                    scopePath: '/tmp/bots/visual-creator',
                    delegatedBot: true,
                },
            },
        });

        const runningChild = makeDelegatedChild('child-video-run', 'task-video-run', 'parent-main', { thinking: true });
        const completedIdleChild = makeDelegatedChild('child-video-done', 'task-video-done', 'parent-main', { updatedAt: 1600 });
        const cancelledStaleReqChild = makeDelegatedChild('child-video-cancelled', 'task-video-cancelled', 'parent-main', {
            agentState: { requests: { 'req-stale': { tool: 'Bash', arguments: {}, createdAt: 1300 } } },
        });
        const gateChild = makeDelegatedChild('child-video-gate', 'task-video-gate', 'parent-main', { updatedAt: 2800 });
        const offlineOrphanChild = makeDelegatedChild('child-offline-orphan', 'task-missing', 'parent-missing', {
            active: false,
            presence: 100,
            thinking: true,
            agentState: { requests: { 'req-offline': { tool: 'Bash', arguments: {}, createdAt: 1200 } } },
        });
        const archivedParentChild = makeDelegatedChild('child-archived-parent', 'task-arch', 'parent-archived', { thinking: true });
        // Forked session (has parentSessionId only, no delegatedTask/delegatedBot) must NOT be misclassified as delegated.
        const forkedBotSession: Session = {
            ...makeBotSession({ id: 'forked-bot', active: true, thinking: true }),
            metadata: {
                path: '/tmp/bots/visual-creator',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                parentSessionId: 'some-origin',
                stewardBot: {
                    botId: 'visual-creator',
                    scope: 'global',
                    name: 'Jacky 视频工作室',
                    avatar: 'steward',
                    mascot: 'creator',
                    scopePath: '/tmp/bots/visual-creator',
                },
            },
        };

        mocks.machines = [{ id: 'machine-1', active: true, metadata: { stewardBots: 1 } }];
        mocks.sessions = {
            [parentSession.id]: parentSession,
            [archivedParent.id]: archivedParent,
            [runningChild.id]: runningChild,
            [completedIdleChild.id]: completedIdleChild,
            [cancelledStaleReqChild.id]: cancelledStaleReqChild,
            [gateChild.id]: gateChild,
            [offlineOrphanChild.id]: offlineOrphanChild,
            [archivedParentChild.id]: archivedParentChild,
            [forkedBotSession.id]: forkedBotSession,
        };
        mocks.listBots.mockResolvedValue({ success: true, botsRoot: '/tmp/bots', bots: [videoBot] });

        // Ownership & classification invariants.
        expect(isStewardBotSession(runningChild)).toBe(false);
        expect(isDelegatedStewardBotSession(runningChild)).toBe(true);
        expect(isDelegatedStewardBotSession(forkedBotSession)).toBe(false);
        expect(collectSessionsForBot(mocks.sessions, 'machine-1', videoBot)).toEqual([]);

        // Only live running + awaitingDecision gate are collected; completed idle, cancelled stale-request, offline orphan, archived parent, and forked sessions are excluded.
        const activeDelegated = collectActiveDelegatedTasksForBot(mocks.sessions, 'machine-1', videoBot, 'fallback');
        expect(activeDelegated).toEqual([
            expect.objectContaining({
                childSessionId: 'child-video-gate',
                taskId: 'task-video-gate',
                title: '成片待拍板',
                needsAttention: true,
            }),
            expect.objectContaining({
                childSessionId: 'child-video-run',
                taskId: 'task-video-run',
                title: '制作《清北PhD与县城老板》',
                needsAttention: false,
            }),
        ]);

        // 1. SidebarBotsSection reflects both running & pending delegated tasks and auto-expands.
        await act(async () => {
            tree = TestRenderer.create(<SidebarBotsSection />);
        });

        const botRow = tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' });
        const rowTexts = botRow.findAllByType('Text').map((n: any) => n.children.join(''));
        expect(rowTexts).toContain('stewardBot.statusRunningAndNeedsYou');
        expect(botRow.findAllByType('ActivityIndicator')).toHaveLength(1);

        const delegatedRow = tree.root.findByProps({ testID: 'sidebar-bot-delegated-child-video-run' });
        const delegatedTexts = delegatedRow.findAllByType('Text').map((n: any) => n.children.join(''));
        expect(delegatedTexts).toContain('制作《清北PhD与县城老板》');
        expect(delegatedTexts).toContain('stewardBot.delegatedBadge');
        expect(tree.root.findAllByProps({ testID: 'sidebar-bot-delegated-child-video-done' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'sidebar-bot-delegated-child-video-cancelled' })).toHaveLength(0);

        // Clicking delegated row navigates directly to the child session.
        await act(async () => { delegatedRow.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('child-video-run');

        // Clicking Bot row with 0 direct threads opens highest-priority delegated task (needsAttention first) and never calls launchBot.
        mocks.navigateToSession.mockClear();
        await act(async () => { botRow.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('child-video-gate');
        expect(mocks.launchBot).not.toHaveBeenCalled();

        // 2. Hub screen reflects the same running + pending delegated counts.
        let hubTree: any;
        try {
            await act(async () => { hubTree = TestRenderer.create(<StewardBotsHubScreen />); });
            const hubCard = hubTree.root.findByProps({ testID: 'steward-hub-card-visual-creator' });
            const hubTexts = hubCard.findAllByType('Text').map((n: any) => n.children.join(''));
            expect(hubTexts.some((txt: string) => txt.includes('stewardBot.statusRunningAndNeedsYou'))).toBe(true);
        } finally {
            if (hubTree) await act(async () => { hubTree.unmount(); });
        }

        // 3. Mixed idle direct thread + live delegated task: clicking Bot row prioritizes the active delegated task, and self-delegation is not double-counted.
        const idleDirectThread: Session = {
            ...makeBotSession({ id: 'direct-video-1', active: false, thinking: false, updatedAt: 500 }),
            metadata: {
                path: '/tmp/bots/visual-creator',
                host: 'macbook',
                machineId: 'machine-1',
                flavor: 'antigravity',
                stewardBot: {
                    botId: 'visual-creator',
                    scope: 'global',
                    name: 'Jacky 视频工作室',
                    avatar: 'steward',
                    mascot: 'creator',
                    scopePath: '/tmp/bots/visual-creator',
                },
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [{
                        id: 'task-self-run',
                        parentSessionId: 'direct-video-1',
                        childSessionId: 'child-self-run',
                        title: 'Self delegated worker',
                        roleName: 'Jacky 视频工作室',
                        agent: 'antigravity',
                        version: 1,
                        status: 'running',
                        startedAt: 2000,
                        updatedAt: 3200,
                        resultAvailable: false,
                    }],
                },
            },
        };
        const selfDelegatedChild = makeDelegatedChild('child-self-run', 'task-self-run', 'direct-video-1', { thinking: true });
        mocks.sessions = {
            ...mocks.sessions,
            [idleDirectThread.id]: idleDirectThread,
            [selfDelegatedChild.id]: selfDelegatedChild,
        };
        await act(async () => { mocks.notifyStorage(); });
        // Self-delegated child must NOT appear as a duplicate external delegated row.
        expect(tree.root.findAllByProps({ testID: 'sidebar-bot-delegated-child-self-run' })).toHaveLength(0);
        // With direct thread having no pending matters and external gate needing attention, clicking Bot row opens the gate.
        mocks.navigateToSession.mockClear();
        await act(async () => {
            tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' }).props.onPress();
        });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('child-video-gate');

        // 4. Once all delegated tasks complete on a delegated-only Bot (no direct threads), the sidebar returns to idle AND collapses cleanly (no dangling + New thread).
        mocks.sessions = {
            [parentSession.id]: {
                ...parentSession,
                metadata: {
                    ...parentSession.metadata!,
                    delegationV2: {
                        version: 2,
                        roles: [],
                        tasks: parentSession.metadata!.delegationV2!.tasks.map(item => ({ ...item, status: 'completed' as const, finishedAt: 4000 })),
                    },
                    delegationGovernanceV1: { version: 1, tasks: [] },
                },
            },
            [runningChild.id]: { ...runningChild, thinking: false },
            [gateChild.id]: { ...gateChild, thinking: false },
        };
        await act(async () => { mocks.notifyStorage(); });
        const updatedRowTexts = tree.root.findByProps({ testID: 'sidebar-bot-row-visual-creator' })
            .findAllByType('Text').map((n: any) => n.children.join(''));
        expect(updatedRowTexts).toContain('stewardBot.statusIdle');
        expect(tree.root.findAllByProps({ testID: 'sidebar-bot-threads-visual-creator' })).toHaveLength(0);
    });
});
