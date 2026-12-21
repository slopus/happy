import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    STEWARD_BOT_UNINITIALIZED_REVISION,
    STEWARD_PRESET_CHECKIN_MARKER,
    STEWARD_PRESET_MEMORY_MARKER,
} from '@slopus/happy-wire';

const routerPushMock = vi.fn();
const readConfigMock = vi.fn();
const writeConfigMock = vi.fn();
const scheduledSaveMock = vi.fn();
const scheduledToggleMock = vi.fn();
const scheduledRunNowMock = vi.fn();
let sessionsState: Record<string, any> = {};
let machinesState: Record<string, any> = {};
let scheduledSnapshotState: any = {
    tasks: [],
    loading: false,
    error: null,
    revision: 1,
    accountGeneration: 1,
    histories: {},
};
const scheduledListeners = new Set<() => void>();

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const create = (name: string) => (props: any) => ReactModule.createElement(name, props, props.children);
    return {
        ActivityIndicator: create('ActivityIndicator'),
        Platform: { OS: 'web', select: (v: any) => v.web ?? v.default },
        Pressable: create('Pressable'),
        ScrollView: create('ScrollView'),
        Text: create('Text'),
        TextInput: create('TextInput'),
        View: create('View'),
    };
});

vi.mock('@expo/vector-icons', async () => {
    const ReactModule = await import('react');
    return {
        Ionicons: (props: any) => ReactModule.createElement('Ionicons', props),
    };
});

vi.mock('expo-router', () => ({
    useRouter: () => ({ push: routerPushMock }),
}));

vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return {
        StyleSheet: {
            create: (factory: any) => factory(appThemes.ginghamDark),
            hairlineWidth: 1,
        },
        useUnistyles: () => ({ theme: appThemes.ginghamDark }),
    };
});

vi.mock('@/constants/Typography', () => ({
    Typography: {
        default: () => ({}),
        mono: () => ({}),
    },
}));

vi.mock('@/modal', () => ({
    Modal: { alert: vi.fn(), confirm: vi.fn() },
}));

vi.mock('@/components/scheduledTasks/SessionAutomationsSection', async () => {
    const ReactModule = await import('react');
    return {
        SessionAutomationsSection: () => ReactModule.createElement('SessionAutomationsSection', { testID: 'mock-session-automations' }),
    };
});

vi.mock('@/components/scheduledTasks/draft', () => ({
    isCompatibleScheduledSessionFlavor: (flavor?: string) => flavor === 'codex' || flavor === 'claude' || flavor === 'antigravity' || flavor === undefined,
    mapSessionFlavorToScheduledAgent: (flavor?: string) => flavor === 'claude' ? 'claude' : flavor === 'antigravity' ? 'antigravity' : 'codex',
}));

vi.mock('@/auth/accountRuntime', () => ({
    getRuntimeAccountSelection: () => ({ key: 'acc-1', generation: 1, serverUrl: 'https://test.paws' }),
    accountRuntimeCurrent: () => true,
}));

vi.mock('@/sync/storage', () => ({
    storage: (selector: any) => selector({ sessions: sessionsState, machines: machinesState }),
}));

vi.mock('@/sync/ops', () => ({
    machineReadGoalStewardConfig: (...args: any[]) => readConfigMock(...args),
    machineWriteGoalStewardConfig: (...args: any[]) => writeConfigMock(...args),
}));

vi.mock('@/sync/sync', () => ({
    sync: {
        scheduledTasks: {
            subscribe: (listener: () => void) => {
                scheduledListeners.add(listener);
                return () => scheduledListeners.delete(listener);
            },
            getSnapshot: () => scheduledSnapshotState,
            retainVisible: () => () => {},
            save: (...args: any[]) => scheduledSaveMock(...args),
            toggle: (...args: any[]) => scheduledToggleMock(...args),
            runNow: (...args: any[]) => scheduledRunNowMock(...args),
            getOrCreateRunRequestId: (taskId: string) => `run-req-${taskId}`,
            clearRunRequestId: vi.fn(),
        },
    },
}));

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string, params?: Record<string, any>) => {
        if (key === 'projectGoals.stewardManagedCount' && params) {
            return `共 ${params.total} 个 · 运行中 ${params.running} · 等你拍板 ${params.waiting}`;
        }
        return key;
    },
}));

import { ProjectStewardBotPanel, __resetStewardPendingPresetIdsForTest } from './ProjectStewardBotPanel';

function makeConfig(overrides: Partial<any> = {}) {
    return {
        success: true,
        initialized: true,
        scopePath: '/goals/projects/podcast',
        soulPath: '/goals/projects/podcast/.steward/SOUL.md',
        memoryPath: '/goals/projects/podcast/.steward/MEMORY.md',
        profilePath: '/goals/projects/podcast/.steward/profile.json',
        profile: {
            version: 1,
            name: '播客工坊 小总管',
            templateId: 'multi-model-dev',
            defaultAgent: 'codex',
            proactivePush: true,
            updatedAt: 1000,
        },
        soul: '# SOUL.md\n初始人设',
        memory: '# MEMORY.md\n初始记忆',
        revision: 'rev-1',
        ...overrides,
    };
}

function makeBotSession(overrides: Partial<any> = {}) {
    return {
        id: 'bot-1',
        updatedAt: 500,
        metadata: {
            machineId: 'mac-1',
            flavor: 'codex',
            path: '/goals/projects/podcast',
            goalBoard: {
                featurePath: '/goals/projects/podcast',
                stewardBot: true,
            },
            delegationV2: {
                version: 2,
                roles: [],
                tasks: [],
            },
            ...(overrides.metadata ?? {}),
        },
        agentState: { turnStatus: { status: 'completed' } },
        ...overrides,
    };
}

describe('ProjectStewardBotPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        __resetStewardPendingPresetIdsForTest();
        sessionsState = {};
        machinesState = {
            'mac-1': {
                id: 'mac-1',
                metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1 },
            },
        };
        scheduledSnapshotState = {
            tasks: [],
            loading: false,
            error: null,
            revision: 1,
            accountGeneration: 1,
            histories: {},
        };
        readConfigMock.mockResolvedValue(makeConfig());
        writeConfigMock.mockResolvedValue(makeConfig({ soul: '# SOUL.md\n已修改', revision: 'rev-2' }));
        scheduledSaveMock.mockResolvedValue({ id: 'sched-1' });
        scheduledToggleMock.mockResolvedValue(undefined);
        scheduledRunNowMock.mockResolvedValue({ id: 'run-1' });
    });

    it('merges delegationV2 and independent start_session children, sorts waiting-for-input first, navigates on click, and creates memory preset with exact marker', async () => {
        const activeSession = makeBotSession({
            metadata: {
                machineId: 'mac-1',
                flavor: 'codex',
                path: '/goals/projects/podcast',
                goalBoard: { featurePath: '/goals/projects/podcast', stewardBot: true },
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [
                        {
                            id: 't-run',
                            title: '生成音频切片',
                            status: 'running',
                            agent: 'codex',
                            roleName: 'AudioWorker',
                            parentSessionId: 'bot-1',
                            childSessionId: 'child-run',
                            version: 1,
                            startedAt: 100,
                            updatedAt: 200,
                        },
                        {
                            id: 't-wait',
                            title: '确认片头风格',
                            status: 'waiting-for-input',
                            agent: 'antigravity',
                            roleName: 'Creative',
                            parentSessionId: 'bot-1',
                            childSessionId: 'child-wait',
                            version: 1,
                            startedAt: 100,
                            updatedAt: 150,
                        },
                        {
                            id: 't-foreign',
                            title: '不属于本 Bot 的子会话',
                            status: 'running',
                            agent: 'codex',
                            roleName: 'Other',
                            parentSessionId: 'other-bot',
                            childSessionId: 'child-other',
                            version: 1,
                            startedAt: 100,
                            updatedAt: 300,
                        },
                    ],
                },
            },
        });
        sessionsState = {
            'bot-1': activeSession,
            'child-independent': {
                id: 'child-independent',
                updatedAt: 260,
                thinking: true,
                metadata: {
                    parentSessionId: 'bot-1',
                    linkedChildSession: true,
                    flavor: 'antigravity',
                    name: '独立子会话视频剪辑',
                },
                agentState: { turnStatus: { status: 'running' } },
            },
            // Ordinary user fork (parentSessionId without linkedChildSession: true) must NOT be counted as managed.
            'user-fork-1': {
                id: 'user-fork-1',
                updatedAt: 270,
                metadata: {
                    parentSessionId: 'bot-1',
                    forkedFromMessageId: 'msg-1',
                    flavor: 'codex',
                    name: '普通分支会话',
                },
            },
            // Duplicate of child-run should not be added twice.
            'child-run': {
                id: 'child-run',
                updatedAt: 250,
                metadata: { parentSessionId: 'bot-1', linkedChildSession: true, flavor: 'codex', name: 'dup' },
            },
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeSession as any}
                    offline={false}
                    readOnly={false}
                />,
            );
        });

        const managedSection = tree.root.findByProps({ testID: 'steward-managed-sessions' });
        const managedRows = managedSection.findAll((node: any) => typeof node.type === 'string' && typeof node.props.testID === 'string' && node.props.testID.startsWith('steward-managed-task-'));
        expect(managedRows.map((node: any) => node.props.testID)).toEqual([
            'steward-managed-task-t-wait',
            'steward-managed-task-independent:child-independent',
            'steward-managed-task-t-run',
        ]);

        // Clicking a managed session navigates straight into that worker.
        await act(async () => {
            managedRows[0].props.onPress();
        });
        expect(routerPushMock).toHaveBeenCalledWith('/session/child-wait');

        // Unrelated user task with "整理记忆" in its title (no marker) must NOT hijack the preset button.
        scheduledSnapshotState = {
            ...scheduledSnapshotState,
            tasks: [{
                id: 'user-custom-task',
                enabled: true,
                version: 2,
                conversationSessionId: 'bot-1',
                config: { title: '整理记忆 · 个人脚本', prompt: 'custom user task without marker' },
            }],
        };

        const memoryPresetBtn = tree.root.findByProps({ testID: 'steward-preset-memory-btn' });
        await act(async () => {
            await memoryPresetBtn.props.onPress();
        });
        expect(scheduledRunNowMock).not.toHaveBeenCalled();
        expect(scheduledSaveMock).toHaveBeenCalledTimes(1);
        const [taskInput, taskConfig, expectedVersion] = scheduledSaveMock.mock.calls[0];
        expect(taskInput.conversationSessionId).toBe('bot-1');
        expect(taskInput.newChatEachRun).toBe(false);
        expect(taskInput.notificationPolicy).toBe('all');
        expect(taskInput.rule.type).toBe('daily');
        expect(taskConfig.permissionMode).toBe('acceptEdits');
        expect(taskConfig.prompt).toContain(STEWARD_PRESET_MEMORY_MARKER);
        expect(taskConfig.prompt).toContain('/goals/projects/podcast/.steward/MEMORY.md');
        expect(expectedVersion).toBe(-1);
    });

    it('never binds Bot automations to an ordinary non-Bot session', async () => {
        const ordinarySession: any = {
            id: 'ordinary-1',
            metadata: {
                machineId: 'mac-1',
                flavor: 'codex',
                path: '/goals/projects/podcast',
                goalBoard: { featurePath: '/goals/projects/podcast' }, // stewardBot is NOT true
            },
        };
        sessionsState = { 'ordinary-1': ordinarySession };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={ordinarySession}
                    offline={false}
                    readOnly={false}
                />,
            );
        });

        expect(tree.root.findAll((n: any) => n.props?.testID === 'steward-preset-memory-btn')).toHaveLength(0);
        const texts = tree.root.findAll((n: any) => n.type === 'Text').map((n: any) => n.props.children);
        expect(texts).toContain('projectGoals.stewardNonBotSessionHint');

        // A session missing machineId must ALSO be rejected even if stewardBot=true.
        const missingMachineSession: any = {
            id: 'bot-nomachine',
            metadata: {
                flavor: 'codex',
                path: '/goals/projects/podcast',
                goalBoard: { featurePath: '/goals/projects/podcast', stewardBot: true },
            },
        };
        sessionsState = { 'bot-nomachine': missingMachineSession };
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={missingMachineSession}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        expect(tree.root.findAll((n: any) => n.props?.testID === 'steward-preset-memory-btn')).toHaveLength(0);
    });

    it('never creates a recurring schedule from one-shot consolidate button and ignores ambiguous dual-marker tasks', async () => {
        const activeSession = makeBotSession();
        sessionsState = { 'bot-1': activeSession };
        scheduledSnapshotState = {
            ...scheduledSnapshotState,
            revision: 2,
            tasks: [{
                id: 'ambiguous-dual',
                enabled: true,
                version: 1,
                conversationSessionId: 'bot-1',
                config: {
                    title: 'Dual Marker',
                    prompt: `${STEWARD_PRESET_MEMORY_MARKER}\n${STEWARD_PRESET_CHECKIN_MARKER}`,
                },
            }],
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeSession as any}
                    offline={false}
                    readOnly={false}
                />,
            );
        });

        // Switch to MEMORY sub-tab: without onDraftPrompt and without an enabled unambiguous memory task, button is disabled and never creates a recurring task.
        act(() => { tree.root.findByProps({ testID: 'steward-subtab-memory' }).props.onPress(); });
        const consolidateBtn = tree.root.findByProps({ testID: 'steward-consolidate-now-btn' });
        expect(consolidateBtn.props.disabled).toBe(true);
        await act(async () => { await consolidateBtn.props.onPress(); });
        expect(scheduledSaveMock).not.toHaveBeenCalled();
        expect(scheduledToggleMock).not.toHaveBeenCalled();
        expect(scheduledRunNowMock).not.toHaveBeenCalled();

        // In read-only preview mode, SessionAutomationsSection must NOT be rendered even when a live Steward Bot exists.
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeSession as any}
                    offline={false}
                    readOnly={true}
                />,
            );
        });
        expect(tree.root.findAll((n: any) => n.props?.testID === 'mock-session-automations')).toHaveLength(0);
    });

    it('resumes paused preset via toggle instead of runNow, blocks before scheduled load, and reuses sticky UUID across failed create + remount', async () => {
        const activeSession = makeBotSession();
        sessionsState = { 'bot-1': activeSession };
        scheduledSnapshotState = {
            ...scheduledSnapshotState,
            revision: 0,
            loading: false,
            tasks: [],
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeSession as any}
                    offline={false}
                    readOnly={false}
                />,
            );
        });

        // Before initial scheduledTasks fetch completes (revision === 0), preset button is disabled.
        expect(tree.root.findByProps({ testID: 'steward-preset-memory-btn' }).props.disabled).toBe(true);

        // Now mark loaded with a paused check-in preset (exact marker) and absent memory preset.
        const pausedCheckin = {
            id: 'sched-checkin',
            enabled: false,
            version: 3,
            conversationSessionId: 'bot-1',
            config: {
                title: '主动巡检 · 播客工坊',
                prompt: `${STEWARD_PRESET_CHECKIN_MARKER}\n请汇报进展`,
            },
        };
        scheduledSnapshotState = {
            ...scheduledSnapshotState,
            revision: 2,
            loading: false,
            tasks: [pausedCheckin],
        };
        await act(async () => {
            scheduledListeners.forEach(fn => fn());
        });

        // Clicking paused check-in preset resumes via toggle(task, true), NOT runNow.
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-preset-checkin-btn' }).props.onPress();
        });
        expect(scheduledToggleMock).toHaveBeenCalledWith(pausedCheckin, true);
        expect(scheduledRunNowMock).not.toHaveBeenCalled();

        // Simulate failed create (lost response) -> unmount -> remount -> retry must reuse exact same UUID!
        scheduledSaveMock.mockRejectedValueOnce(new Error('network timeout'));
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-preset-memory-btn' }).props.onPress();
        });
        const firstId = scheduledSaveMock.mock.calls[0][0].id;
        act(() => { tree.unmount(); });

        scheduledSaveMock.mockResolvedValueOnce({ id: firstId });
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeSession as any}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-preset-memory-btn' }).props.onPress();
        });
        expect(scheduledSaveMock.mock.calls[1][0].id).toBe(firstId);
    });

    it('passes uninitialized sentinel on first save, tracks dirty state, and handles optimistic revision conflicts cleanly', async () => {
        readConfigMock.mockResolvedValueOnce(makeConfig({
            initialized: false,
            revision: STEWARD_BOT_UNINITIALIZED_REVISION,
        }));
        const dirtyChanges: boolean[] = [];

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    offline={false}
                    readOnly={false}
                    onDirtyChange={dirty => dirtyChanges.push(dirty)}
                />,
            );
        });

        const soulTab = tree.root.findByProps({ testID: 'steward-subtab-soul' });
        act(() => { soulTab.props.onPress(); });

        const soulInput = tree.root.findByProps({ testID: 'steward-soul-textarea' });
        act(() => { soulInput.props.onChangeText('# SOUL.md\n已修改'); });
        expect(dirtyChanges[dirtyChanges.length - 1]).toBe(true);

        const saveBtn = tree.root.findByProps({ testID: 'steward-soul-save-btn' });
        await act(async () => {
            await saveBtn.props.onPress();
        });
        expect(writeConfigMock).toHaveBeenCalledWith('mac-1', expect.objectContaining({
            scopePath: '/goals/projects/podcast',
            expectedRevision: STEWARD_BOT_UNINITIALIZED_REVISION,
            soul: '# SOUL.md\n已修改',
        }));
        expect(dirtyChanges[dirtyChanges.length - 1]).toBe(false);

        // Simulate conflict when disk file changed concurrently.
        writeConfigMock.mockResolvedValueOnce({
            success: false,
            code: 'CONFLICT',
            error: 'Changed on disk',
            current: makeConfig({ soul: '# SOUL.md\n最新磁盘内容', revision: 'rev-3' }),
        });
        act(() => { tree.root.findByProps({ testID: 'steward-soul-textarea' }).props.onChangeText('# SOUL.md\n冲突内容'); });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-soul-save-btn' }).props.onPress();
        });
        const reloadBtn = tree.root.findByProps({ testID: 'steward-bot-reload-conflict' });
        act(() => { reloadBtn.props.onPress(); });
        expect(tree.root.findByProps({ testID: 'steward-soul-textarea' }).props.value).toBe('# SOUL.md\n最新磁盘内容');
    });

    it('creates Antigravity Steward Bot presets with agent=antigravity and conservative default permission for active sessions, and disables inactive ones', async () => {
        const activeAgyBot: any = {
            id: 'bot-agy-1',
            active: true,
            metadata: {
                machineId: 'mac-1',
                flavor: 'antigravity',
                path: '/goals/projects/podcast',
                goalBoard: { featurePath: '/goals/projects/podcast', stewardBot: true },
            },
        };
        sessionsState = { 'bot-agy-1': activeAgyBot };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeAgyBot}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        const memoryPresetBtn = tree.root.findByProps({ testID: 'steward-preset-memory-btn' });
        await act(async () => {
            await memoryPresetBtn.props.onPress();
        });
        expect(scheduledSaveMock).toHaveBeenCalledTimes(1);
        expect(scheduledSaveMock.mock.calls[0][1]).toMatchObject({
            agent: 'antigravity',
            permissionMode: 'default',
        });

        // Inactive Antigravity session cannot schedule presets because Antigravity cannot cold-resume.
        scheduledSaveMock.mockClear();
        const stoppedAgyBot: any = { ...activeAgyBot, id: 'bot-agy-stopped', active: false };
        sessionsState = { 'bot-agy-stopped': stoppedAgyBot };
        await act(async () => {
            tree.update(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={stoppedAgyBot}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        // Inactive Antigravity session hides preset buttons because Antigravity cannot cold-resume.
        expect(tree.root.findAllByProps({ testID: 'steward-preset-memory-btn' })).toHaveLength(0);
    });

    it('fails closed for Antigravity Steward Bot presets when machine record or scheduledTasksAntigravity capability is missing, and hides the Antigravity note when offline', async () => {
        const activeAgyBot: any = {
            id: 'bot-agy-cap',
            active: true,
            metadata: {
                machineId: 'mac-1',
                flavor: 'Antigravity',
                path: '/goals/projects/podcast',
                goalBoard: { featurePath: '/goals/projects/podcast', stewardBot: true },
            },
        };
        sessionsState = { 'bot-agy-cap': activeAgyBot };
        machinesState = {};

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeAgyBot}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        expect(tree.root.findAllByProps({ testID: 'steward-preset-memory-btn' })).toHaveLength(0);
        const textNodes = tree.root.findAll((node: any) => node.type === 'Text').map((n: any) => String(n.props.children));
        expect(textNodes).toContain('projectGoals.stewardAntigravityScheduleNote');

        // Old daemon without scheduledTasksAntigravity: 1 also fails closed.
        machinesState = { 'mac-1': { id: 'mac-1', metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1 } } };
        await act(async () => {
            tree.update(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeAgyBot}
                    offline={false}
                    readOnly={false}
                />,
            );
        });
        expect(tree.root.findAllByProps({ testID: 'steward-preset-memory-btn' })).toHaveLength(0);

        // When offline, do not display the Antigravity-specific upgrade/session note.
        await act(async () => {
            tree.update(
                <ProjectStewardBotPanel
                    machineId="mac-1"
                    scopePath="/goals/projects/podcast"
                    projectTitle="播客工坊"
                    activeSession={activeAgyBot}
                    offline={true}
                    readOnly={false}
                />,
            );
        });
        const offlineTextNodes = tree.root.findAll((node: any) => node.type === 'Text').map((n: any) => String(n.props.children));
        expect(offlineTextNodes).not.toContain('projectGoals.stewardAntigravityScheduleNote');
    });
});
