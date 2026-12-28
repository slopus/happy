import * as React from 'react';
import { act } from 'react';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_STEWARD_CONFIG,
    STEWARD_PROTOCOL_VERSION,
    createEmptyStewardUsageBucket,
    type StewardJudgmentRecord,
    type StewardStateSnapshot,
} from '@slopus/happy-wire';
import type { Message } from '@/sync/typesMessage';
import { MMKV } from '@/persistence/deviceStorage';

const mockNavigation = vi.hoisted(() => ({
    push: vi.fn(),
    desktop: true,
    confirm: vi.fn(),
}));
vi.mock('@react-navigation/native', () => import('@react-navigation/core'));
vi.mock('@/modal', () => ({ Modal: { confirm: mockNavigation.confirm, show: vi.fn(), hide: vi.fn() } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: mockNavigation.push }) }));
vi.mock('@/utils/responsive', () => ({ useIsTablet: () => mockNavigation.desktop }));

const mockApi = vi.hoisted(() => ({
    fetchStewardState: vi.fn(),
    updateStewardConfig: vi.fn(),
    upsertStewardMemory: vi.fn(),
    toggleStewardMemoryState: vi.fn(),
    deleteStewardMemory: vi.fn(),
    isMachineStewardCapable: vi.fn((machineId?: string | null) => Boolean(machineId && mockStorageState.machines[machineId]?.metadata?.steward === 1)),
    isMachineStewardSupported: vi.fn((machineId?: string | null) => Boolean(machineId && mockStorageState.machines[machineId]?.active && mockStorageState.machines[machineId]?.metadata?.steward === 1)),
    findActiveStewardMachineId: vi.fn((preferred?: string | null) => {
        if (preferred && mockStorageState.machines[preferred]?.active) return preferred;
        const firstActive = Object.values(mockStorageState.machines).find((m: any) => m?.active && m?.metadata?.steward === 1);
        return firstActive?.id ?? null;
    }),
    useStewardCapabilityVersion: vi.fn(() => 0),
    adviseSteward: vi.fn(),
    cancelStewardAdvise: vi.fn(async (..._args: any[]) => true),
    recordStewardFeedback: vi.fn(),
    recordStewardOutcome: vi.fn(),
    setStewardSessionMute: vi.fn(),
    wireIds: {} as Record<string, string>,
    readStewardTail: vi.fn(),
    stagedSession: null as string | null,
    observers: new Set<(state: any, previous: any) => void>(),
}));

const mockStorageState = vi.hoisted(() => ({
    sessions: {} as Record<string, any>,
    socketStatus: 'connected' as 'connected' | 'disconnected',
    socketListeners: new Set<() => void>(),
    storageListeners: new Set<() => void>(),
    machines: {
        'm-a': { id: 'm-a', active: true, metadata: { host: 'mac-a', steward: 1 }, metadataVersion: 1, daemonState: null, daemonStateVersion: 1 },
        'm-b': { id: 'm-b', active: true, metadata: { host: 'mac-b', steward: 1 }, metadataVersion: 1, daemonState: null, daemonStateVersion: 1 },
    } as Record<string, any>,
}));

function setMockSocketStatus(next: 'connected' | 'disconnected') {
    mockStorageState.socketStatus = next;
    mockStorageState.socketListeners.forEach(listener => listener());
}

function setMockMachineActive(machineId: string, active: boolean) {
    mockStorageState.machines = {
        ...mockStorageState.machines,
        [machineId]: { ...mockStorageState.machines[machineId], active },
    };
    mockStorageState.storageListeners.forEach(listener => listener());
}

vi.mock('react-native', () => ({
    useWindowDimensions: () => ({ height: 850, width: 400 }),
    ActivityIndicator: (props: any) => React.createElement('ActivityIndicator', props),
    Platform: { OS: 'web', select: (map: Record<string, unknown>) => map.web ?? map.default },
    Pressable: (props: any) => React.createElement('Pressable', props, props.children),
    ScrollView: (props: any) => React.createElement('ScrollView', props, props.children),
    Text: (props: any) => React.createElement('Text', props, props.children),
    TextInput: (props: any) => React.createElement('TextInput', props),
    View: (props: any) => React.createElement('View', props, props.children),
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({
        theme: {
            colors: {
                surface: '#fff',
                surfaceHigh: '#f8f3ea',
                surfacePressed: '#f0f0f2',
                surfaceSelected: '#eaeaea',
                divider: '#ebe3d6',
                accent: '#c96a3a',
                text: '#3d2e22',
                textSecondary: '#857566',
                textLink: '#3e84b0',
                textDestructive: '#ff3b30',
                button: { primary: { background: '#000', tint: '#fff' } },
                shadow: { color: '#000', opacity: 0.1 },
            },
        },
    }),
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: any) => (typeof factory === 'function' ? factory({
            colors: {
                surface: '#fff',
                surfaceHigh: '#f8f3ea',
                surfacePressed: '#f0f0f2',
                surfaceSelected: '#eaeaea',
                divider: '#ebe3d6',
                accent: '#c96a3a',
                text: '#3d2e22',
                textSecondary: '#857566',
                textLink: '#3e84b0',
                textDestructive: '#ff3b30',
                button: { primary: { background: '#000', tint: '#fff' } },
                shadow: { color: '#000', opacity: 0.1 },
            },
        }) : factory),
    },
}));

vi.mock('@expo/vector-icons', () => ({ Ionicons: (props: any) => React.createElement('Ionicons', props) }));
vi.mock('@/components/codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: (props: any) => React.createElement('CodingAgentIcon', props) }));
vi.mock('@/components/Switch', () => ({ Switch: (props: any) => React.createElement('Switch', props) }));
vi.mock('@/hooks/useCodexAccounts', () => ({ useCodexAccounts: () => ({ bindings: [] }) }));
const localCatalog = vi.hoisted(() => ({ catalog: null as any, refresh: vi.fn(async () => undefined), resolved: true }));
vi.mock('@/hooks/useMagpieModelCatalog', () => ({ useMagpieModelCatalog: () => localCatalog }));
vi.mock('@/sync/apiDelegation', () => ({ dispatchStewardAssignment: vi.fn() }));
vi.mock('@/components/Item', () => ({ Item: (props: any) => React.createElement('Item', props, props.rightElement) }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: (props: any) => React.createElement('ItemGroup', props, props.children) }));
vi.mock('@/components/ItemList', () => ({ ItemList: (props: any) => React.createElement('ItemList', props, props.children) }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}), mono: () => ({}) } }));
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    getCurrentLanguage: () => 'zh-Hans',
}));
vi.mock('@/auth/accountRuntime', () => ({
    accountStorageId: (id: string) => id,
    getRuntimeAccountSelection: () => ({ key: 'acct-1', generation: 1, serverUrl: 'https://test' }),
    assertAccountRuntime: () => undefined,
}));
vi.mock('@/sync/messageStagingQueueRuntime', () => ({
    messageStagingQueue: {
        getSnapshot: () => ({ messages: [{ sessionId: mockApi.stagedSession }], barriers: {} }),
        subscribe: () => () => {},
    },
}));

vi.mock('@/sync/storage', () => ({
    useAllSessions: () => [{ metadata: { path: '/repo/one', machineId: 'm-a' } }],
    storage: Object.assign(
        (selector: (state: any) => any) => React.useSyncExternalStore(
            listener => {
                mockStorageState.storageListeners.add(listener);
                return () => { mockStorageState.storageListeners.delete(listener); };
            },
            () => selector(mockStorageState),
        ),
        { getState: () => mockStorageState, subscribe: (fn: (state: any, previous: any) => void) => {
            mockApi.observers.add(fn);
            return () => mockApi.observers.delete(fn);
        } },
    ),
    useMachine: (machineId: string) => React.useSyncExternalStore(
        listener => {
            mockStorageState.storageListeners.add(listener);
            return () => { mockStorageState.storageListeners.delete(listener); };
        },
        () => mockStorageState.machines[machineId] ?? null,
    ),
    useSocketStatus: () => {
        const status = React.useSyncExternalStore(
            listener => {
                mockStorageState.socketListeners.add(listener);
                return () => { mockStorageState.socketListeners.delete(listener); };
            },
            () => mockStorageState.socketStatus,
        );
        return { status };
    },
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        getMessageWireId: (_sessionId: string, renderedId: string) => mockApi.wireIds[renderedId] ?? null,
        getMessageWireBlockKey: () => 'text:0',
        readStewardTail: (...args: any[]) => mockApi.readStewardTail(...args),
        hasPendingOutboxMessagesForSession: () => false,
    },
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: ({ enabled }: { enabled: boolean }) => ({
        verified: enabled, refresh: vi.fn(), catalog: enabled ? {
            models: [{ code: 'neon', value: 'Neon', supportedEffortLevels: ['deep', 'light'] },
                { code: 'fixed', value: 'Fixed', supportedEffortLevels: [] }],
        } : null,
    }),
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: () => ({ catalog: { models: [{ code: 'live-claude', value: 'Live Claude', supportedEffortLevels: ['max'] }] }, refresh: vi.fn() }),
}));
vi.mock('@/sync/apiSteward', () => ({
    stewardRpc: async () => ({ codexModels: [
        { code: 'future', value: 'Future', isDefault: true, supportedEffortLevels: ['low', 'persistent'] },
    ] }),
    fetchStewardState: (...args: any[]) => mockApi.fetchStewardState(...args),
    updateStewardConfig: (...args: any[]) => mockApi.updateStewardConfig(...args),
    upsertStewardMemory: (...args: any[]) => mockApi.upsertStewardMemory(...args),
    toggleStewardMemoryState: (...args: any[]) => mockApi.toggleStewardMemoryState(...args),
    deleteStewardMemory: (...args: any[]) => mockApi.deleteStewardMemory(...args),
    isMachineStewardCapable: (machineId?: string | null) => mockApi.isMachineStewardCapable(machineId),
    isMachineStewardSupported: (machineId?: string | null) => mockApi.isMachineStewardSupported(machineId),
    findActiveStewardMachineId: (preferred?: string | null) => mockApi.findActiveStewardMachineId(preferred),
    useStewardCapabilityVersion: () => mockApi.useStewardCapabilityVersion(),
    adviseSteward: (...args: any[]) => mockApi.adviseSteward(...args),
    cancelStewardAdvise: (...args: any[]) => mockApi.cancelStewardAdvise(...args),
    recordStewardFeedback: (...args: any[]) => mockApi.recordStewardFeedback(...args),
    recordStewardOutcome: (...args: any[]) => mockApi.recordStewardOutcome(...args),
    setStewardSessionMute: (...args: any[]) => mockApi.setStewardSessionMute(...args),
}));

import { IMAGE_AGENT_STYLE_PRESETS } from '@/components/agents/imageAgentPrompt';
import { formatImageStyleOption } from '@/components/agents/imageStyleOptions';
import { Modal } from '@/modal';
import { dispatchStewardAssignment } from '@/sync/apiDelegation';
import { SessionStewardSuggestion, canRenderSessionStewardSuggestion } from './SessionStewardSuggestion';
import { StewardRouteDialog } from './StewardRouteDialog';
import { StewardSuggestionCapsule } from './StewardSuggestionCapsule';
import { StackActions, type ParamListBase } from '@react-navigation/routers';
import { BaseNavigationContainer, createNavigationContainerRef, createNavigatorFactory, useNavigationBuilder } from '@react-navigation/core';
import { createDesktopModalRouter, getDesktopModalStart } from '@/navigation/desktopModalRouter';
import { DesktopModalSceneContext } from '@/components/DesktopModalScene';
import { DesktopSettingsModalProvider } from '@/components/DesktopSettingsModal';
import { StewardContextMenuSection } from './StewardContextMenuSection';
import { StewardSettingsManager } from './StewardSettingsManager';
import {
    buildConversationSummary,
    extractOptionGroupsFromMarkdown,
    useSessionSteward,
    type SessionStewardController,
    type UseSessionStewardParams,
} from '@/hooks/useSessionSteward';
import {
    applyStewardRecordUpdate,
    applyStewardSnapshot,
    getStewardMachineCache,
    resetStewardStore,
} from '@/sync/stewardStore';

let renderer: TestRenderer.ReactTestRenderer | null = null;

function makeSnapshot(overrides: Partial<StewardStateSnapshot> = {}): StewardStateSnapshot {
    return {
        protocolVersion: STEWARD_PROTOCOL_VERSION,
        revision: 1,
        config: { ...DEFAULT_STEWARD_CONFIG, thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds } },
        sessionMuted: false,
        recentLogs: [],
        memories: [],
        stats: {
            today: createEmptyStewardUsageBucket(),
            last7d: createEmptyStewardUsageBucket(),
            all: createEmptyStewardUsageBucket(),
        },
        ...overrides,
    };
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    resetStewardStore();
    vi.clearAllMocks();
    mockNavigation.push.mockReset();
    mockNavigation.desktop = true;
    mockStorageState.socketStatus = 'connected';
    mockStorageState.machines = {
        'm-a': { id: 'm-a', active: true, metadata: { host: 'mac-a', steward: 1 }, metadataVersion: 1, daemonState: null, daemonStateVersion: 1 },
        'm-b': { id: 'm-b', active: true, metadata: { host: 'mac-b', steward: 1 }, metadataVersion: 1, daemonState: null, daemonStateVersion: 1 },
    };
    mockApi.wireIds = {};
    mockStorageState.sessions = {};
});

afterEach(() => {
    if (renderer) {
        act(() => renderer?.unmount());
        renderer = null;
    }
    vi.unstubAllGlobals();
});

describe('StewardSuggestionCapsule', () => {
    it('renders null (zero height) when no suggestion is active', () => {
        act(() => {
            renderer = TestRenderer.create(
                <StewardSuggestionCapsule suggestion={null} onAccept={vi.fn()} onDismiss={vi.fn()} />,
            );
        });
        expect(renderer!.toJSON()).toBeNull();
        // Legacy handoff/delegate without assignment returns null in SessionStewardSuggestion and must not mask window watch.
        expect(canRenderSessionStewardSuggestion({
            suggestion: { kind: 'handoff', reason: 'legacy', ctaLabel: 'Review' },
            machineId: 'm-a',
            project: '/repo/happy',
            logId: 'log-1',
            canDelegate: true,
        })).toBe(false);
        expect(canRenderSessionStewardSuggestion({
            suggestion: { kind: 'commentary', reason: 'Short note' },
            machineId: 'm-a',
            project: '/repo/happy',
            logId: 'log-2',
            canDelegate: false,
        })).toBe(true);
    });

    it('renders handoff suggestion with reason, CTA, and dismiss actions', () => {
        const onAccept = vi.fn();
        const onDismiss = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <StewardSuggestionCapsule
                    suggestion={{
                        kind: 'handoff',
                        targetAgent: 'codex',
                        reason: '方案已成稿，要不要交给 Codex 独立审一轮？',
                        ctaLabel: '交接给 Codex',
                        prefillText: '请审阅上述方案',
                    }}
                    onAccept={onAccept}
                    onDismiss={onDismiss}
                />,
            );
        });
        expect(renderer!.root.findByProps({ testID: 'steward-suggestion-capsule' })).toBeTruthy();
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-suggestion-accept' }).props.onPress();
        });
        expect(onAccept).toHaveBeenCalledTimes(1);
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-suggestion-dismiss' }).props.onPress();
        });
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('renders button-free commentary with expand toggle and inline thumbs feedback', () => {
        const onAccept = vi.fn();
        const onDismiss = vi.fn();
        const onRate = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <StewardSuggestionCapsule
                    suggestion={{
                        kind: 'commentary',
                        reason: '这三个选项里建议先选第 2 项，能避免直接改脏主干。',
                    }}
                    feedback={null}
                    onAccept={onAccept}
                    onDismiss={onDismiss}
                    onRate={onRate}
                />,
            );
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-suggestion-accept' })).toHaveLength(0);
        const toggle = renderer!.root.findByProps({ testID: 'steward-commentary-toggle' });
        act(() => { toggle.props.onPress(); });
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-suggestion-thumbs-up' }).props.onPress();
            renderer!.root.findByProps({ testID: 'steward-suggestion-thumbs-down' }).props.onPress();
        });
        expect(onRate).toHaveBeenNthCalledWith(1, 'up');
        expect(onRate).toHaveBeenNthCalledWith(2, 'down');
    });
});

describe('StewardContextMenuSection (+ menu integration)', () => {
    const sampleLog: StewardJudgmentRecord = {
        id: 'log-1',
        sessionId: 'sess-1',
        turnId: 'turn-3',
        createdAt: Date.now(),
        durationMs: 920,
        engine: 'codex',
        model: 'gpt-6.3-astra',
        effort: 'low',
        outcome: 'suggested',
        summary: '方案成稿 → 建议交接给 Codex 审阅',
        feedback: null,
        feedbackNote: null,
        memoryKey: 'handoff-codex-review',
        usage: { inputTokens: 1500, cachedInputTokens: 500, outputTokens: 60, reported: true },
    };

    function menu(log: StewardJudgmentRecord, onRateLog: () => void, onBeforeAction: () => void) {
        return (
            <DesktopSettingsModalProvider>
                <StewardContextMenuSection
                    config={DEFAULT_STEWARD_CONFIG}
                    sessionMuted={false}
                    checking={false}
                    recentLogs={[log]}
                    onToggleSessionMute={vi.fn()}
                    onRateLog={onRateLog}
                    machineId="m-b"
                    onBeforeAction={onBeforeAction}
                />
            </DesktopSettingsModalProvider>
        );
    }

    it('preserves the machine and regular navigation on narrow Web', () => {
        mockNavigation.desktop = false;
        act(() => { renderer = TestRenderer.create(menu(sampleLog, vi.fn(), vi.fn())); });
        act(() => renderer!.root.findByProps({ testID: 'steward-menu-open-settings' }).props.onPress());
        expect(mockNavigation.push).toHaveBeenCalledExactlyOnceWith({
            pathname: '/settings/steward', params: { machineId: 'm-b' },
        });
    });

    it('returns to the same conversation on close and protects unsaved edits until discarded', async () => {
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot());
        function Navigator(props: any) {
            const { state, descriptors, NavigationContent } = useNavigationBuilder(createDesktopModalRouter, props);
            const start = getDesktopModalStart(state);
            return <NavigationContent>
                {state.routes.map((route, index) => (
                    <DesktopModalSceneContext.Provider key={route.key} value={start >= 0 && index >= start}>
                        {descriptors[route.key].render()}
                    </DesktopModalSceneContext.Provider>
                ))}
            </NavigationContent>;
        }
        const Stack = createNavigatorFactory(Navigator)();
        const Session = () => menu(sampleLog, vi.fn(), vi.fn());
        const Settings = ({ route }: any) => <StewardSettingsManager initialMachineId={route.params.machineId} />;
        const ref = createNavigationContainerRef<ParamListBase>();
        mockNavigation.push.mockImplementation(({ pathname, params }) => ref.dispatch(StackActions.push(pathname.slice(1), params)));
        await act(async () => {
            renderer = TestRenderer.create(<BaseNavigationContainer ref={ref}>
                <Stack.Navigator>
                    <Stack.Screen name="session/[id]" component={Session} />
                    <Stack.Screen name="settings/steward" component={Settings} />
                </Stack.Navigator>
            </BaseNavigationContainer>);
        });
        const field = (testID: string) => renderer!.root.findByProps({ testID }).props;
        const open = () => act(async () => { field('steward-menu-open-settings').onPress(); });
        const close = () => act(async () => { ref.dispatch({ type: 'CLOSE_DESKTOP_MODAL' }); });
        const conversation = renderer!.root.findByType(Session);
        expect(field('steward-menu-open-settings')['aria-haspopup']).toBe('dialog');
        await open();
        expect(mockApi.fetchStewardState).toHaveBeenCalledWith('m-b');
        expect(renderer!.root.findByType(Session)).toBe(conversation);
        await close();
        expect(renderer!.root.findAllByType(Settings)).toHaveLength(0);
        expect(mockNavigation.confirm).not.toHaveBeenCalled();
        await open();
        const original = field('steward-custom-model-input').value;
        act(() => field('steward-custom-model-input').onChangeText('draft-model'));
        mockNavigation.confirm.mockResolvedValueOnce(false);
        await close();
        expect(mockNavigation.confirm).toHaveBeenCalledOnce();
        expect(field('steward-custom-model-input').value).toBe('draft-model');
        act(() => field('steward-custom-model-input').onChangeText(original));
        act(() => field('steward-memory-add-btn').onPress());
        act(() => field('steward-edit-choice').onChangeText('unsaved choice'));
        mockNavigation.confirm.mockResolvedValueOnce(true);
        await close();
        expect(mockNavigation.confirm).toHaveBeenCalledTimes(2);
        expect(renderer!.root.findAllByType(Settings)).toHaveLength(0);
        expect(renderer!.root.findByType(Session)).toBe(conversation);
        expect(mockApi.updateStewardConfig).not.toHaveBeenCalled();
        expect(mockApi.upsertStewardMemory).not.toHaveBeenCalled();
    });

    it('supports log feedback and dismisses the menu before opening the machine’s desktop settings dialog', () => {
        const onRateLog = vi.fn();
        const onBeforeAction = vi.fn();
        act(() => { renderer = TestRenderer.create(menu(sampleLog, onRateLog, onBeforeAction)); });

        expect(renderer!.root.findAllByProps({ testID: 'steward-menu-logs-list' })).toHaveLength(0);

        act(() => {
            renderer!.root.findByProps({ testID: 'steward-menu-toggle-logs' }).props.onPress();
        });
        expect(renderer!.root.findByProps({ testID: 'steward-log-item-log-1' })).toBeTruthy();

        act(() => {
            renderer!.root.findByProps({ testID: 'steward-log-up-log-1' }).props.onPress();
        });
        expect(onRateLog).toHaveBeenCalledWith('log-1', 'up');

        act(() => {
            renderer!.root.findByProps({ testID: 'steward-log-down-log-1' }).props.onPress();
        });
        expect(onRateLog).toHaveBeenCalledWith('log-1', 'down');
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-log-note-input-log-1' }).props.onChangeText('前端别推 Codex');
        });
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-log-note-save-log-1' }).props.onPress();
        });
        expect(onRateLog).toHaveBeenLastCalledWith('log-1', 'down', '前端别推 Codex');

        // Re-render with log already marked down -> tapping down opens note editor WITHOUT firing redundant RPC (P2-6)
        onRateLog.mockClear();
        act(() => {
            renderer!.update(menu({ ...sampleLog, feedback: 'down', feedbackNote: '前端别推 Codex' }, onRateLog, onBeforeAction));
        });
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-log-down-log-1' }).props.onPress();
        });
        expect(onRateLog).not.toHaveBeenCalled();

        act(() => {
            renderer!.root.findByProps({ testID: 'steward-menu-open-settings' }).props.onPress();
        });
        expect(onBeforeAction).toHaveBeenCalledWith(true);
        expect(mockNavigation.push).toHaveBeenCalledExactlyOnceWith({
            pathname: '/settings/steward', params: { machineId: 'm-b', desktopModal: '1' },
        });
        expect(onBeforeAction).toHaveBeenCalledBefore(mockNavigation.push);
    });
});

describe('buildConversationSummary & extractOptionGroupsFromMarkdown (P1-1, P2-12)', () => {
    it('reads NEWEST-FIRST messages from index 0, skips thinking rows, and reverses digest into chronological order', () => {
        const newestFirst: Message[] = [
            { kind: 'agent-text', id: 'thinking-top', localId: null, createdAt: 500, text: 'internal thought', isThinking: true },
            { kind: 'agent-text', id: 'a-newest', localId: null, createdAt: 400, text: '最新方案回复\n\n<options>\n<option>一</option>\n<option>二</option>\n</options>' },
            { kind: 'user-text', id: 'u-2', localId: null, createdAt: 300, text: '第二问', displayText: '第二问' },
            { kind: 'agent-text', id: 'a-older', localId: null, createdAt: 200, text: '旧回复' },
            { kind: 'user-text', id: 'u-1', localId: null, createdAt: 100, text: '第一问', displayText: '第一问' },
        ];
        const summary = buildConversationSummary(newestFirst, msg => ({
            stableTurnId: `wire:${msg.id}`,
            optionKey: `opt:${msg.id}`,
        }));

        expect(summary.latestAssistantId).toBe('a-newest');
        expect(summary.latestStableTurnId).toBe('wire:a-newest');
        expect(summary.turnCount).toBe(2);
        expect(summary.recentMessages.map(m => `${m.role}:${m.text}`)).toEqual([
            'user:第一问',
            'assistant:旧回复',
            'user:第二问',
            'assistant:最新方案回复',
        ]);
        expect(summary.latestOptionGroups).toEqual([
            { key: 'opt:a-newest:1', items: ['一', '二'] },
        ]);
    });

    it('returns null latestAssistantId when the newest message at index 0 is from the user', () => {
        const newestFirst: Message[] = [
            { kind: 'user-text', id: 'u-newest', localId: null, createdAt: 300, text: '刚发的新问题', displayText: '刚发的新问题' },
            { kind: 'agent-text', id: 'a-prev', localId: null, createdAt: 200, text: '上一轮回答' },
        ];
        const summary = buildConversationSummary(newestFirst);
        expect(summary.latestAssistantId).toBeNull();
        expect(summary.latestStableTurnId).toBeNull();
    });

    it('extracts multiple <options> groups with exact MarkdownView responseKey indices and skips image-style option blocks', () => {
        const md = [
            '第一题？',
            '',
            '<options>\n<option>A</option>\n<option>B</option>\n</options>',
            '',
            '第二题？',
            '',
            '<options>\n<option>C</option>\n<option>D</option>\n</options>',
            '',
            '选图片风格：',
            '',
            `<options>\n<option>${formatImageStyleOption(IMAGE_AGENT_STYLE_PRESETS[0])}</option>\n</options>`,
        ].join('\n');
        expect(extractOptionGroupsFromMarkdown(md, 'wire')).toEqual([
            { key: 'wire:1', items: ['A', 'B'] },
            { key: 'wire:3', items: ['C', 'D'] },
        ]);
    });
});

describe('stewardStore (P2-2)', () => {
    it('tracks snapshots, ignores stale lower-revision snapshots, and applies live record updates', () => {
        applyStewardSnapshot('m-1', makeSnapshot({
            revision: 5,
            sessionMuted: true,
            config: { ...DEFAULT_STEWARD_CONFIG, model: 'gpt-6.3-astra', thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds, minTurns: 4 } },
        }), 'sess-a');

        // Stale older snapshot (revision 4 < 5) must NOT overwrite revision 5!
        applyStewardSnapshot('m-1', makeSnapshot({
            revision: 4,
            sessionMuted: false,
            config: { ...DEFAULT_STEWARD_CONFIG, model: 'stale-model', thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds, minTurns: 2 } },
        }), 'sess-a');

        expect(getStewardMachineCache('m-1')?.snapshot.revision).toBe(5);
        expect(getStewardMachineCache('m-1')?.snapshot.config.thresholds.minTurns).toBe(4);
        expect(getStewardMachineCache('m-1')?.sessionMutedById['sess-a']).toBe(true);

        applyStewardRecordUpdate('m-1', {
            id: 'log-new',
            sessionId: 'sess-a',
            turnId: 't-1',
            createdAt: 1000,
            durationMs: 800,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'silent',
            summary: 'ok',
            usage: { inputTokens: 900, cachedInputTokens: 200, outputTokens: 25, reported: true },
        }, undefined, undefined, 7);
        expect(getStewardMachineCache('m-1')?.snapshot.revision).toBe(7);
        expect(getStewardMachineCache('m-1')?.sessionLogsById['sess-a']).toHaveLength(1);

        // P2-4: Stale get_state snapshot (revision 6 < 7) must NOT wipe live record update!
        applyStewardSnapshot('m-1', makeSnapshot({ revision: 6, recentLogs: [] }), 'sess-a');
        expect(getStewardMachineCache('m-1')?.snapshot.revision).toBe(7);
        expect(getStewardMachineCache('m-1')?.sessionLogsById['sess-a']).toHaveLength(1);

        // P2-4: Stale incremental record update (revision 6 <= 7) must NOT overwrite revision 7 log/memories/stats!
        applyStewardRecordUpdate('m-1', {
            id: 'log-new',
            sessionId: 'sess-a',
            turnId: 't-1',
            createdAt: 1000,
            durationMs: 800,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'accepted',
            summary: 'stale-accepted',
            usage: { inputTokens: 900, cachedInputTokens: 200, outputTokens: 25, reported: true },
        }, undefined, undefined, 6);
        expect(getStewardMachineCache('m-1')?.sessionLogsById['sess-a']?.[0]?.summary).toBe('ok');
    });
});

describe('StewardSettingsManager (P1-4, P2-2, P2-3, P2-10, P2-15)', () => {
    it('uses live catalogs, clears incompatible effort and switches engines atomically', async () => {
        let snapshot = makeSnapshot({ dynamicModels: true });
        mockStorageState.machines['m-a'].metadata.homeDir = '/home/test';
        mockApi.fetchStewardState.mockImplementation(async () => snapshot);
        mockApi.updateStewardConfig.mockImplementation(async (_id: string, patch: any) => {
            snapshot = { ...snapshot, config: { ...snapshot.config, ...patch }, revision: snapshot.revision + 1 };
            return snapshot;
        });
        await act(async () => { renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />); });
        const press = async (id: string) => act(async () => { renderer!.root.findByProps({ testID: 'steward-' + id }).props.onPress(); });
        await press('model-preset-future');
        await press('effort-persistent');
        expect(snapshot.config).toMatchObject({ model: 'future', effort: 'persistent' });
        await press('engine-antigravity');
        expect(snapshot.config).toMatchObject({ engine: 'antigravity', model: 'default', effort: 'default' });
        await press('model-preset-neon');
        await press('effort-deep');
        expect(snapshot.config).toMatchObject({ model: 'neon', effort: 'deep' });
        await press('model-preset-fixed');
        expect(snapshot.config.effort).toBe('default');
        expect(renderer!.root.findAllByProps({ testID: 'steward-effort-deep' })).toHaveLength(0);
        await press('engine-claude');
        await press('model-preset-live-claude');
        await press('effort-max');
        expect(snapshot.config).toMatchObject({ engine: 'claude', model: 'live-claude', effort: 'max' });
    });

    it('updates talkativeness when daemon supports stewardV2 and disables selector on legacy v1 daemons', async () => {
        let snapshot = makeSnapshot({ dynamicModels: true, stewardV2: true });
        mockStorageState.machines['m-a'].metadata.homeDir = '/home/test';
        mockApi.fetchStewardState.mockImplementation(async () => snapshot);
        mockApi.updateStewardConfig.mockImplementation(async (_id: string, patch: any) => {
            snapshot = { ...snapshot, config: { ...snapshot.config, ...patch }, revision: snapshot.revision + 1 };
            return snapshot;
        });
        await act(async () => { renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />); });
        expect(renderer!.root.findByProps({ testID: 'steward-talkativeness-chatty' }).props.disabled).toBe(false);
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-talkativeness-balanced' }).props.onPress();
        });
        expect(snapshot.config.talkativeness).toBe('balanced');

        // Legacy v1 daemon (stewardV2 omitted) disables talkativeness chips so strict v1 daemons never reject patches.
        snapshot = makeSnapshot({ dynamicModels: true, stewardV2: undefined, revision: snapshot.revision + 1 });
        await act(async () => { renderer!.unmount(); });
        await act(async () => { renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />); });
        expect(renderer!.root.findByProps({ testID: 'steward-talkativeness-quiet' }).props.disabled).toBe(true);
    });

    it('closes editor & resets dirty customModelDraft on machine switch and preserves monotonic stepper increments while writes resolve', async () => {
        const ruleA = {
            id: 'rule-a-1',
            key: 'k-a',
            kind: 'preference' as const,
            polarity: 'positive' as const,
            scope: 'global' as const,
            scopeTarget: null,
            trigger: 'trigger A',
            choice: 'choice A',
            state: 'active' as const,
            evidenceCount: 2,
            evidenceLabel: '采纳',
            createdAt: 100,
            updatedAt: 100,
        };
        const snapA = makeSnapshot({
            revision: 2,
            memories: [ruleA],
            stats: {
                today: {
                    ...createEmptyStewardUsageBucket(),
                    runs: 1,
                    byModel: {
                        'Codex · gpt-6.3-astra (low)': {
                            runs: 1,
                            reportedRuns: 1,
                            inputReportedRuns: 1,
                            cachedReportedRuns: 0,
                            outputReportedRuns: 0,
                            inputTokens: 420,
                            cachedInputTokens: 0,
                            outputTokens: 0,
                        },
                    },
                },
                last7d: createEmptyStewardUsageBucket(),
                all: createEmptyStewardUsageBucket(),
            },
        });
        const snapB = makeSnapshot({ revision: 1, memories: [] });

        mockApi.fetchStewardState.mockImplementation(async (machineId: string) => (machineId === 'm-a' ? snapA : snapB));
        let rev = 2;
        const deferredWrites: Array<() => void> = [];
        mockApi.updateStewardConfig.mockImplementation((_machineId: string, patch: any) => new Promise(resolve => {
            deferredWrites.push(() => {
                rev += 1;
                resolve(makeSnapshot({
                    revision: rev,
                    memories: [ruleA],
                    config: {
                        ...DEFAULT_STEWARD_CONFIG,
                        thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds, ...(patch.thresholds ?? {}) },
                    },
                }));
            });
        }));

        await act(async () => {
            renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />);
        });

        // P2-10: Unreported cached/output metrics display '—' instead of '0'
        const tokenTexts = renderer!.root.findAllByType('Text' as any)
            .map((node: any): string => String(node.props.children ?? ''))
            .filter((text: string) => text.includes('steward.tokenBreakdown'));
        expect(tokenTexts[0]).toContain('"input":"420"');
        expect(tokenTexts[0]).toContain('"cached":"—"');
        expect(tokenTexts[0]).toContain('"output":"—"');

        // P2-3: Click + twice on A (2->3->4), switch A -> B -> A while A's writes are still pending,
        // then click + again on A -> MUST send 5 (NOT 3)!
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(deferredWrites).toHaveLength(1);
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-m-b').props.onPress();
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-m-a').props.onPress();
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        await act(async () => {
            deferredWrites.shift()?.();
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(deferredWrites).toHaveLength(1);
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        await act(async () => {
            while (deferredWrites.length > 0) {
                deferredWrites.shift()?.();
                await new Promise(resolve => setTimeout(resolve, 0));
            }
        });
        expect(mockApi.updateStewardConfig).toHaveBeenNthCalledWith(1, 'm-a', { thresholds: { minTurns: 2 } });
        expect(mockApi.updateStewardConfig).toHaveBeenNthCalledWith(2, 'm-a', { thresholds: { minTurns: 3 } });
        expect(mockApi.updateStewardConfig).toHaveBeenNthCalledWith(3, 'm-a', { thresholds: { minTurns: 4 } });

        // P1-4 & P2-15: Edit rule A AND dirty customModelDraft on Machine A, then switch to Machine B (same model) ->
        // BOTH editor closes AND customModelDraft resets back to Machine B's model!
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-custom-model-input' }).props.onChangeText('custom-only-on-a');
            renderer!.root.findByProps({ testID: 'steward-memory-edit-rule-a-1' }).props.onPress();
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-memory-editor' }).length).toBeGreaterThan(0);

        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-m-b').props.onPress();
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-memory-editor' })).toHaveLength(0);
        expect(renderer!.root.findByProps({ testID: 'steward-custom-model-input' }).props.value).toBe('');
    });
});

describe('useSessionSteward (P1-1, P2-2, P2-12)', () => {
    it('waits for verified tail before capturing baseline, survives message reprojection, and validates option responseKey + optionIndex', async () => {
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        mockApi.recordStewardOutcome.mockResolvedValue({ record: null, revision: 3 });

        let latestController!: SessionStewardController;
        function Harness(props: UseSessionStewardParams) {
            latestController = useSessionSteward(props);
            return null;
        }

        const msgA: Message = { kind: 'agent-text', id: 'local-a', localId: null, createdAt: 100, text: '缓存旧回复 A' };
        const msgB: Message = { kind: 'agent-text', id: 'local-b', localId: null, createdAt: 200, text: '服务端已有回复 B' };
        const msgRefocusB2: Message = { kind: 'agent-text', id: 'local-b2', localId: null, createdAt: 250, text: '失焦期间已完成回复 B2' };
        const msgC1: Message = {
            kind: 'agent-text',
            id: 'local-c-1',
            localId: null,
            createdAt: 300,
            text: '最新回复 C\n\n<options>\n<option>同意</option>\n<option>同意</option>\n</options>',
        };
        const msgCReprojected: Message = { ...msgC1, id: 'local-c-reprojected' };
        mockApi.wireIds = {
            'local-a': 'wire-a',
            'local-b': 'wire-b',
            'local-b2': 'wire-b2',
            'local-c-1': 'wire-c',
            'local-c-reprojected': 'wire-c',
        };

        const baseProps: UseSessionStewardParams = {
            sessionId: 'sess-live',
            machineId: 'm-a',
            projectPath: '/repo/happy',
            currentAgent: 'antigravity',
            availableAgents: ['antigravity', 'codex'],
            canOpenSideChat: false,
            messages: [msgA],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: null,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            isTaskRunning: false,
            isTurnCompleted: true,
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };

        // P1-1: Cached reopen (verifiedTailEpoch=null -> 1 with msgB), then refocus under transparent route
        // (verifiedTailEpoch=null -> 2 with already-completed server msgRefocusB2) -> ZERO advise calls!
        await act(async () => {
            renderer = TestRenderer.create(<Harness {...baseProps} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...baseProps} messages={[msgB, msgA]} verifiedTailEpoch={1} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...baseProps} messages={[msgB, msgA]} isFocused={false} verifiedTailEpoch={null} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...baseProps} messages={[msgRefocusB2, msgB, msgA]} isFocused={true} verifiedTailEpoch={2} />);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();

        // Genuinely new live reply C arrives on the SAME verifiedTailEpoch=2 -> advise fires ONCE
        const expectedGroupKey = `${JSON.stringify(['wire-c', 'text:0'])}:1`;
        mockApi.adviseSteward.mockResolvedValueOnce({
            revision: 2,
            record: {
                id: 'log-c',
                sessionId: 'sess-live',
                turnId: 'wire-c:text:0',
                createdAt: 305,
                durationMs: 200,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'option_recommended',
                summary: '推荐第 2 个同意',
                optionRecommendation: {
                    optionGroupKey: expectedGroupKey,
                    optionIndex: 1,
                    optionText: '同意',
                    basis: '偏好第 2 项',
                },
                usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10, reported: true },
            },
        });
        await act(async () => {
            renderer!.update(<Harness {...baseProps} messages={[msgC1, msgRefocusB2, msgB, msgA]} verifiedTailEpoch={2} />);
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(latestController.optionRecommendationForMessage?.stableTurnId).toBe('wire-c:text:0');

        // P2-2: Message reprojection replaces random local msg.id ('local-c-1' -> 'local-c-reprojected') while wireId stays 'wire-c' -> recommendation SURVIVES!
        await act(async () => {
            renderer!.update(<Harness {...baseProps} messages={[msgCReprojected, msgRefocusB2, msgB, msgA]} verifiedTailEpoch={2} />);
        });
        expect(latestController.optionRecommendationForMessage?.stableTurnId).toBe('wire-c:text:0');

        // P2-12: Missing responseKey is ignored (does not falsely dismiss/accept); duplicate-label wrong optionIndex (0 !== 1) records 'dismissed'!
        await act(async () => {
            latestController.notifyOptionAnswered({ answer: '同意' });
        });
        expect(mockApi.recordStewardOutcome).not.toHaveBeenCalled();

        await act(async () => {
            latestController.notifyOptionAnswered({ answer: '同意', responseKey: expectedGroupKey, optionIndex: 0 });
        });
        expect(mockApi.recordStewardOutcome).toHaveBeenCalledWith('m-a', 'log-c', 'dismissed', 'zh-Hans');
    });

    it('covers Round 4 regressions: busy refocus baseline, stale r6 display, per-session r6 mute, 13th image-style item, and cold-machine stepper guard', async () => {
        // R4 P2-5: 12 ordinary options + 13th valid image-style option -> ENTIRE group is skipped!
        const imageOption = formatImageStyleOption(IMAGE_AGENT_STYLE_PRESETS[0]);
        const thirteenOptionsMd = `<options>\n${Array.from({ length: 12 }, (_, i) => `<option>普通选项 ${i + 1}</option>`).join('\n')}\n<option>${imageOption}</option>\n</options>`;
        expect(extractOptionGroupsFromMarkdown(thirteenOptionsMd, 'msg-13')).toEqual([]);

        // R4 P2-2: Session B bumps machine revision to r7 BEFORE Session A's r6 snapshot (sessionMuted=true) lands ->
        // Session A's sessionMuted MUST be preserved AND machine-wide r7 stays intact AND needsSessionRefresh=true!
        applyStewardRecordUpdate('m-r4', {
            id: 'log-b-7',
            sessionId: 'sess-b',
            turnId: 't-b-7',
            createdAt: 700,
            durationMs: 100,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'silent',
            summary: 'B silent',
            usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reported: true },
        }, undefined, undefined, 7);
        const snapApplied = applyStewardSnapshot('m-r4', makeSnapshot({
            revision: 6,
            sessionMuted: true,
            recentLogs: [{
                id: 'log-a-6',
                sessionId: 'sess-a',
                turnId: 't-a-6',
                createdAt: 600,
                durationMs: 100,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'silent',
                summary: 'A silent',
                usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reported: true },
            }],
        }), 'sess-a');
        expect(snapApplied).toEqual({ machineApplied: true, sessionApplied: true, needsRefresh: true, needsSessionRefresh: true });
        expect(getStewardMachineCache('m-r4')?.snapshot.revision).toBe(7);
        expect(getStewardMachineCache('m-r4')?.sessionMutedById['sess-a']).toBe(true);
        expect(getStewardMachineCache('m-r4')?.sessionLogsById['sess-a']?.map(l => l.id)).toEqual(['log-a-6']);

        // R4 P1-1 & P2-1: Busy refocus (queuedMessages / permission / lagging thinking on completed B) MUST NOT spend tokens
        // when busy clears without a new reply; stale r6 advise after r7 snapshot MUST NOT set activeSuggestion!
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 7 }));
        let ctrl!: SessionStewardController;
        function Harness(props: UseSessionStewardParams) {
            ctrl = useSessionSteward(props);
            return null;
        }
        const msgOldB: Message = { kind: 'agent-text', id: 'r4-b', localId: null, createdAt: 100, text: '失焦时已完成回复 B' };
        const msgNewC: Message = { kind: 'agent-text', id: 'r4-c', localId: null, createdAt: 200, text: '真正的新回复 C' };
        mockApi.wireIds = { 'r4-b': 'w-r4-b', 'r4-c': 'w-r4-c' };

        const propsBase: UseSessionStewardParams = {
            sessionId: 'sess-r4',
            machineId: 'm-a',
            projectPath: '/repo/happy',
            currentAgent: 'antigravity',
            availableAgents: ['antigravity', 'codex'],
            canOpenSideChat: false,
            messages: [msgOldB],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: 1,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            // Refocused while queuedMessages / lagging thinking makes isTaskRunning=true on already-completed B!
            isTaskRunning: true,
            isTurnCompleted: false,
            turnStatus: { status: 'completed', updatedAt: 1000, turnId: 'turn-b' },
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };

        await act(async () => {
            renderer = TestRenderer.create(<Harness {...propsBase} />);
        });
        // Queued message fails before starting a new turn -> busy clears, still same completed B -> ZERO advise calls!
        await act(async () => {
            renderer!.update(<Harness {...propsBase} isTaskRunning={false} isTurnCompleted={true} />);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();

        // Stale r6 advise arrives AFTER r7 snapshot is already cached -> MUST NOT display suggestion (R4 P2-1)!
        mockApi.adviseSteward.mockResolvedValueOnce({
            revision: 6,
            record: {
                id: 'log-stale-6',
                sessionId: 'sess-r4',
                turnId: 'w-r4-c:text:0',
                createdAt: 205,
                durationMs: 100,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'suggested',
                summary: '过期建议',
                suggestion: {
                    kind: 'compact',
                    reason: '过期',
                    ctaLabel: '压缩',
                    prefillText: '/compact',
                    memoryKey: 'suggest-compact',
                },
                usage: { inputTokens: 50, cachedInputTokens: 0, outputTokens: 10, reported: true },
            },
        });
        await act(async () => {
            renderer!.update(<Harness
                {...propsBase}
                messages={[msgNewC, msgOldB]}
                isTaskRunning={false}
                isTurnCompleted={true}
                turnStatus={{ status: 'completed', updatedAt: 2000, turnId: 'turn-c' }}
            />);
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(ctrl.activeSuggestion).toBeNull();

        // R4 P2-6: Cold switch to unloaded machine B blocks stepper writes while fetchStewardState(B) is pending!
        renderer!.unmount();
        resetStewardStore();
        mockApi.updateStewardConfig.mockClear();
        let resolveColdB!: (snap: StewardStateSnapshot) => void;
        mockApi.fetchStewardState.mockImplementation(async (machineId: string) => {
            if (machineId === 'm-a') return makeSnapshot({ revision: 1 });
            return await new Promise<StewardStateSnapshot>(resolve => { resolveColdB = resolve; });
        });
        await act(async () => {
            renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />);
        });
        // Switch to cold machine m-b (fetchStewardState pending)
        act(() => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        act(() => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-m-b').props.onPress();
        });
        // Click stepper '+' while m-b has NOT loaded -> MUST be blocked (never send default 2+1=3)!
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
        });
        expect(mockApi.updateStewardConfig).not.toHaveBeenCalled();

        // Once m-b loads with real server minTurns=9, clicking '+' writes 10!
        await act(async () => {
            resolveColdB(makeSnapshot({
                revision: 5,
                config: {
                    ...makeSnapshot().config,
                    thresholds: { ...makeSnapshot().config.thresholds, minTurns: 9 },
                },
            }));
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        mockApi.updateStewardConfig.mockResolvedValueOnce(makeSnapshot({
            revision: 6,
            config: {
                ...makeSnapshot().config,
                thresholds: { ...makeSnapshot().config.thresholds, minTurns: 10 },
            },
        }));
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
        });
        expect(mockApi.updateStewardConfig).toHaveBeenCalledWith('m-b', { thresholds: { minTurns: 10 } });
    });

    it('covers Round 5 regressions: streamKey.turnId proof, matchedPreferenceId & subdir scope, r6 full snapshot after r7 log, reconnect cold-load, and cold memory guard', async () => {
        // R5 P2-3: Warm r5 -> r7 incremental log -> r6 config/memories snapshot MUST apply r6 config/memories AND signal needsRefresh!
        applyStewardSnapshot('m-r5', makeSnapshot({ revision: 5 }));
        applyStewardRecordUpdate('m-r5', {
            id: 'log-other-7',
            sessionId: 'sess-other',
            turnId: 't-other-7',
            createdAt: 700,
            durationMs: 100,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'silent',
            summary: 'Other session log',
            usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reported: true },
        }, undefined, undefined, 7);
        const r6Res = applyStewardSnapshot('m-r5', makeSnapshot({
            revision: 6,
            config: {
                ...makeSnapshot().config,
                thresholds: { ...makeSnapshot().config.thresholds, minTurns: 8 },
            },
        }));
        expect(r6Res).toEqual({ machineApplied: true, sessionApplied: false, needsRefresh: true, needsSessionRefresh: false });
        expect(getStewardMachineCache('m-r5')?.snapshot.revision).toBe(7);
        expect(getStewardMachineCache('m-r5')?.snapshot.config.thresholds.minTurns).toBe(8);
        expect(getStewardMachineCache('m-r5')?.configRevision).toBe(6);

        // R5 P1-1: Refocus while unrelated turn C (turnId='turn-c') is running and tail still holds old B (streamKey.turnId='turn-b') ->
        // completing turn-c without changing B MUST NOT advise on old B!
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        let ctrl!: SessionStewardController;
        function Harness(props: UseSessionStewardParams) {
            ctrl = useSessionSteward(props);
            return null;
        }
        const msgOldB: Message = {
            kind: 'agent-text',
            id: 'r5-b',
            localId: null,
            createdAt: 100,
            text: '旧回复 B',
            streamKey: { turnId: 'turn-b' },
        };
        const msgLiveC: Message = {
            kind: 'agent-text',
            id: 'r5-c',
            localId: null,
            createdAt: 200,
            text: '新回复 C\n\n<options>\n<option>甲</option>\n<option>乙</option>\n</options>',
            streamKey: { turnId: 'turn-c' },
        };
        mockApi.wireIds = { 'r5-b': 'w-r5-b', 'r5-c': 'w-r5-c' };
        const baseR5: UseSessionStewardParams = {
            sessionId: 'sess-r5',
            machineId: 'm-a',
            projectPath: '/repo/happy/packages/happy-app',
            currentAgent: 'antigravity',
            availableAgents: ['antigravity', 'codex'],
            canOpenSideChat: false,
            messages: [msgOldB],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: 1,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            isTaskRunning: true,
            isTurnCompleted: false,
            turnStatus: { status: 'running', updatedAt: 1500, turnId: 'turn-c' },
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };
        await act(async () => {
            renderer = TestRenderer.create(<Harness {...baseR5} />);
        });
        await act(async () => {
            renderer!.update(<Harness
                {...baseR5}
                isTaskRunning={false}
                isTurnCompleted={true}
                turnStatus={{ status: 'completed', updatedAt: 1600, turnId: 'turn-c' }}
            />);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();

        // R5 P2-1 & P2-2: Live optionRecommendation bound to matchedPreferenceId='pref-a' hides immediately on newer
        // snapshot when 'pref-a' is revoked even though same-key 'pref-a2' remains active; and subdir project negative rule hides suggestion!
        mockApi.adviseSteward.mockResolvedValueOnce({
            revision: 2,
            record: {
                id: 'log-opt-2',
                sessionId: 'sess-r5',
                turnId: 'w-r5-c:text:0',
                createdAt: 210,
                durationMs: 100,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'option_recommended',
                summary: '推荐甲',
                memoryKey: 'same-key',
                optionRecommendation: {
                    optionGroupKey: `${JSON.stringify(['w-r5-c', 'text:0'])}:1`,
                    optionIndex: 0,
                    optionText: '甲',
                    basis: '偏好甲',
                    memoryKey: 'same-key',
                    matchedPreferenceId: 'pref-a',
                },
                usage: { inputTokens: 60, cachedInputTokens: 0, outputTokens: 10, reported: true },
            },
        });
        await act(async () => {
            renderer!.update(<Harness
                {...baseR5}
                messages={[msgLiveC, msgOldB]}
                isTaskRunning={false}
                isTurnCompleted={true}
                turnStatus={{ status: 'completed', updatedAt: 2000, turnId: 'turn-c' }}
            />);
        });
        expect(ctrl.optionRecommendationForMessage?.recommendation.matchedPreferenceId).toBe('pref-a');

        // Newer snapshot r3 revokes pref-a while another active rule pref-a2 shares the exact same key 'same-key' -> MUST hide!
        await act(async () => {
            applyStewardSnapshot('m-a', makeSnapshot({
                revision: 3,
                memories: [
                    {
                        id: 'pref-a',
                        key: 'same-key',
                        kind: 'preference',
                        polarity: 'positive',
                        scope: 'project',
                        scopeTarget: '/repo/happy',
                        trigger: 'A',
                        choice: '甲',
                        state: 'revoked',
                        evidenceCount: 1,
                        evidenceLabel: '采纳',
                        createdAt: 1,
                        updatedAt: 2,
                    },
                    {
                        id: 'pref-a2',
                        key: 'same-key',
                        kind: 'preference',
                        polarity: 'positive',
                        scope: 'project',
                        scopeTarget: '/repo/happy',
                        trigger: 'A2',
                        choice: '乙',
                        state: 'active',
                        evidenceCount: 1,
                        evidenceLabel: '采纳',
                        createdAt: 1,
                        updatedAt: 3,
                    },
                ],
            }), 'sess-r5');
        });
        expect(ctrl.optionRecommendationForMessage).toBeNull();

        // R5 P2-2: Project subdirectory '/repo/happy/packages/happy-app' matches negative suppression scoped to '/repo/happy'
        const msgLiveD: Message = { kind: 'agent-text', id: 'r5-d', localId: null, createdAt: 300, text: '新回复 D' };
        mockApi.wireIds['r5-d'] = 'w-r5-d';
        mockApi.adviseSteward.mockResolvedValueOnce({
            revision: 4,
            record: {
                id: 'log-sug-4',
                sessionId: 'sess-r5',
                turnId: 'w-r5-d:text:0',
                createdAt: 310,
                durationMs: 100,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'suggested',
                summary: '建议压缩',
                memoryKey: 'suggest-compact',
                suggestion: { kind: 'compact', reason: '长会话', ctaLabel: '压缩', prefillText: '/compact', memoryKey: 'suggest-compact' },
                usage: { inputTokens: 60, cachedInputTokens: 0, outputTokens: 10, reported: true },
            },
        });
        await act(async () => {
            renderer!.update(<Harness
                {...baseR5}
                messages={[msgLiveD, msgLiveC, msgOldB]}
                isTaskRunning={false}
                isTurnCompleted={true}
                turnStatus={{ status: 'completed', updatedAt: 3000, turnId: 'turn-d' }}
            />);
        });
        expect(ctrl.activeSuggestion?.kind).toBe('compact');
        await act(async () => {
            applyStewardSnapshot('m-a', makeSnapshot({
                revision: 5,
                memories: [{
                    id: 'neg-parent-dir',
                    key: 'suggest-compact',
                    kind: 'preference',
                    polarity: 'negative',
                    scope: 'project',
                    scopeTarget: '/repo/happy',
                    trigger: 'Subdir',
                    choice: 'Do not suggest compact',
                    state: 'active',
                    evidenceCount: 1,
                    evidenceLabel: '点踩纠偏',
                    createdAt: 1,
                    updatedAt: 5,
                }],
            }), 'sess-r5');
        });
        expect(ctrl.activeSuggestion).toBeNull();

        // R5 P2-4 & P2-5: Cold-machine blocks add-memory editor while loading; reconnect auto-recovers failed cold load!
        renderer!.unmount();
        resetStewardStore();
        mockApi.fetchStewardState.mockReset();
        let resolveRetry!: (snap: StewardStateSnapshot) => void;
        mockApi.fetchStewardState
            .mockRejectedValueOnce(new Error('RPC method not available'))
            .mockImplementationOnce(async () => await new Promise<StewardStateSnapshot>(resolve => { resolveRetry = resolve; }));

        await act(async () => {
            renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />);
        });
        expect(mockApi.fetchStewardState).toHaveBeenCalledTimes(1);
        // Cold machine failed load -> clicking Add Preference MUST be blocked (R5 P2-5)!
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-memory-add-btn' }).props.onPress();
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-memory-editor' })).toHaveLength(0);

        // Socket drops then reconnects -> StewardSettingsManager auto-retries cold load (R5 P2-4)!
        await act(async () => {
            setMockSocketStatus('disconnected');
        });
        await act(async () => {
            setMockSocketStatus('connected');
        });
        expect(mockApi.fetchStewardState).toHaveBeenCalledTimes(2);
        await act(async () => {
            resolveRetry(makeSnapshot({ revision: 9 }));
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        // Now loaded -> clicking Add Preference opens the editor cleanly!
        act(() => {
            renderer!.root.findByProps({ testID: 'steward-memory-add-btn' }).props.onPress();
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-memory-editor' }).length).toBeGreaterThan(0);
    });

    it('covers Round 6 regressions: failed B then empty C, capsule matchedPreferenceId, r7 memory surviving r6 snapshot, offline A pinning, cross-session r6 increment, and >400 char option filtering', async () => {
        // R6 P2-7: Options containing >400-char item are skipped so wire validation never fails!
        const longOpt = '超长选项'.repeat(110); // 440 chars > 400
        expect(extractOptionGroupsFromMarkdown(`<options>\n<option>短选项</option>\n<option>${longOpt}</option>\n</options>`, 'msg-long')).toEqual([]);

        // R6 P2-3 & P2-6: Warm r5 -> Session B r7 record_outcome (with memory7) -> Session A r6 advise STILL accepted
        // AND r6 full snapshot preserves r7 memory7!
        applyStewardSnapshot('m-r6', makeSnapshot({ revision: 5 }));
        const mem7 = {
            id: 'mem-r7',
            key: 'opt-r7',
            kind: 'preference' as const,
            polarity: 'positive' as const,
            scope: 'global' as const,
            scopeTarget: null,
            trigger: 'r7 trigger',
            choice: 'r7 choice',
            state: 'active' as const,
            evidenceCount: 1,
            evidenceLabel: '采纳',
            createdAt: 700,
            updatedAt: 700,
        };
        const bApplied = applyStewardRecordUpdate('m-r6', {
            id: 'log-b-7',
            sessionId: 'sess-b',
            turnId: 't-b-7',
            createdAt: 700,
            durationMs: 100,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'accepted',
            summary: 'B accepted',
            usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reported: true },
        }, undefined, mem7, 7);
        expect(bApplied).toBe(true);

        // R6 P2-6: Unrelated Session A's r6 advise arriving AFTER Session B's r7 MUST be accepted!
        const aApplied = applyStewardRecordUpdate('m-r6', {
            id: 'log-a-6',
            sessionId: 'sess-a',
            turnId: 't-a-6',
            createdAt: 600,
            durationMs: 100,
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            outcome: 'suggested',
            summary: 'A suggested',
            usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reported: true },
        }, undefined, undefined, 6);
        expect(aApplied).toBe(true);
        expect(getStewardMachineCache('m-r6')?.sessionLogsById['sess-a']?.map(l => l.id)).toEqual(['log-a-6']);

        // R6 P2-3: r6 full snapshot arriving AFTER r7 memory7 MUST retain mem-r7 overlaid on r6 memories!
        applyStewardSnapshot('m-r6', makeSnapshot({ revision: 6, memories: [] }));
        expect(getStewardMachineCache('m-r6')?.snapshot.memories.some(m => m.id === 'mem-r7')).toBe(true);

        // R6 P1-1: Same-epoch A -> B (running, then failed) -> empty C (running & completed with tail still B) -> ZERO advise(B)!
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        let ctrl!: SessionStewardController;
        function Harness(props: UseSessionStewardParams) {
            ctrl = useSessionSteward(props);
            return null;
        }
        const msgA: Message = { kind: 'agent-text', id: 'r6-a', localId: null, createdAt: 100, text: '初始回复 A', streamKey: { turnId: 'turn-a' } };
        const msgFailedB: Message = { kind: 'agent-text', id: 'r6-b', localId: null, createdAt: 200, text: '失败回复 B', streamKey: { turnId: 'turn-b' } };
        const msgOkD: Message = { kind: 'agent-text', id: 'r6-d', localId: null, createdAt: 300, text: '正常新回复 D', streamKey: { turnId: 'turn-d' } };
        mockApi.wireIds = { 'r6-a': 'w-r6-a', 'r6-b': 'w-r6-b', 'r6-d': 'w-r6-d' };

        const baseR6: UseSessionStewardParams = {
            sessionId: 'sess-r6',
            machineId: 'm-a',
            projectPath: '/repo/happy',
            currentAgent: 'antigravity',
            availableAgents: ['antigravity', 'codex'],
            canOpenSideChat: false,
            messages: [msgA],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: 1,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            isTaskRunning: false,
            isTurnCompleted: true,
            turnStatus: { status: 'completed', updatedAt: 1000, turnId: 'turn-a' },
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };
        await act(async () => {
            renderer = TestRenderer.create(<Harness {...baseR6} />);
        });
        // B streams while running, then fails!
        await act(async () => {
            renderer!.update(<Harness {...baseR6} messages={[msgFailedB, msgA]} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1100, turnId: 'turn-b' }} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...baseR6} messages={[msgFailedB, msgA]} isTaskRunning={false} isTurnCompleted={false} turnStatus={{ status: 'failed', updatedAt: 1200, turnId: 'turn-b' }} />);
        });
        // Empty turn C starts running and completes with tail STILL msgFailedB -> MUST NOT advise on failed B!
        await act(async () => {
            renderer!.update(<Harness {...baseR6} messages={[msgFailedB, msgA]} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1300, turnId: 'turn-c' }} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...baseR6} messages={[msgFailedB, msgA]} isTaskRunning={false} isTurnCompleted={true} turnStatus={{ status: 'completed', updatedAt: 1400, turnId: 'turn-c' }} />);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();

        // R6 P2-1: Active suggestion capsule citing matchedPreferenceId='pref-cap' hides once newer snapshot revokes 'pref-cap'!
        mockApi.adviseSteward.mockResolvedValueOnce({
            revision: 2,
            record: {
                id: 'log-cap-2',
                sessionId: 'sess-r6',
                turnId: 'w-r6-d:text:0',
                createdAt: 310,
                durationMs: 100,
                engine: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'low',
                outcome: 'suggested',
                summary: '建议压缩',
                memoryKey: 'suggest-compact',
                suggestion: {
                    kind: 'compact',
                    reason: '命中偏好',
                    ctaLabel: '压缩',
                    prefillText: '/compact',
                    memoryKey: 'suggest-compact',
                    matchedPreferenceId: 'pref-cap',
                },
                usage: { inputTokens: 60, cachedInputTokens: 0, outputTokens: 10, reported: true },
            },
        });
        await act(async () => {
            renderer!.update(<Harness {...baseR6} messages={[msgOkD, msgFailedB, msgA]} isTaskRunning={false} isTurnCompleted={true} turnStatus={{ status: 'completed', updatedAt: 1500, turnId: 'turn-d' }} />);
        });
        expect(ctrl.activeSuggestion?.matchedPreferenceId).toBe('pref-cap');
        await act(async () => {
            applyStewardSnapshot('m-a', makeSnapshot({
                revision: 3,
                memories: [{
                    id: 'pref-cap',
                    key: 'suggest-compact',
                    kind: 'preference',
                    polarity: 'positive',
                    scope: 'global',
                    scopeTarget: null,
                    trigger: 'Long thread',
                    choice: 'Compact',
                    state: 'revoked',
                    evidenceCount: 1,
                    evidenceLabel: '采纳',
                    createdAt: 1,
                    updatedAt: 3,
                }],
            }), 'sess-r6');
        });
        expect(ctrl.activeSuggestion).toBeNull();

        // R6 P2-4: Machine A goes offline while B is online -> Settings STAYS pinned to A, keeps machine selector visible,
        // shows offline banner, blocks edits, and auto-reloads A when A reconnects!
        renderer!.unmount();
        resetStewardStore();
        mockApi.fetchStewardState.mockReset();
        mockApi.updateStewardConfig.mockReset();
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        await act(async () => {
            renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />);
        });
        expect(mockApi.fetchStewardState).toHaveBeenCalledWith('m-a');

        // A disconnects while B remains online
        await act(async () => {
            setMockMachineActive('m-a', false);
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-machine-offline-banner' }).length).toBeGreaterThan(0);
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        expect(renderer!.root.findAllByProps({ testID: 'steward-machine-m-a' }).length).toBeGreaterThan(0);
        expect(renderer!.root.findAllByProps({ testID: 'steward-machine-m-b' }).length).toBeGreaterThan(0);
        await act(async () => {
            renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-machine-select').props.onPress();
        });
        // Stepper click while A is offline MUST NOT write to A or B!
        await act(async () => {
            renderer!.root.findByProps({ testID: 'steward-minTurns-inc' }).props.onPress();
        });
        expect(mockApi.updateStewardConfig).not.toHaveBeenCalled();

        // A comes back online -> auto-reloads A (NOT B)!
        await act(async () => {
            setMockMachineActive('m-a', true);
        });
        expect(mockApi.fetchStewardState).toHaveBeenCalledTimes(2);
        expect(mockApi.fetchStewardState).toHaveBeenLastCalledWith('m-a');

        // R7 P1 & P2: StreamKey-less Claude messages across transient isSyncingResults (verifiedTailEpoch=null) gaps
        // AND B->C running first frame already carrying new streamKey-less C!
        renderer!.unmount();
        resetStewardStore();
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        mockApi.adviseSteward.mockReset();
        const claudeA: Message = { kind: 'agent-text', id: 'cl-a', localId: null, createdAt: 100, text: 'Claude A' };
        const claudeB: Message = { kind: 'agent-text', id: 'cl-b', localId: null, createdAt: 200, text: 'Claude B (no streamKey)' };
        const claudeC: Message = { kind: 'agent-text', id: 'cl-c', localId: null, createdAt: 300, text: 'Claude C (new on first frame)' };
        mockApi.wireIds = { 'cl-a': 'w-cl-a', 'cl-b': 'w-cl-b', 'cl-c': 'w-cl-c' };

        const claudeBase: UseSessionStewardParams = {
            sessionId: 'sess-r7',
            machineId: 'm-a',
            projectPath: '/repo/happy',
            currentAgent: 'claude',
            availableAgents: ['claude', 'codex'],
            canOpenSideChat: false,
            messages: [claudeA],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: 1,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            isTaskRunning: false,
            isTurnCompleted: true,
            turnStatus: { status: 'completed', updatedAt: 1000, turnId: 'turn-a' },
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };
        await act(async () => {
            renderer = TestRenderer.create(<Harness {...claudeBase} />);
        });
        // B arrives while turn-b is running (no streamKey!)
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeB, claudeA]} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1100, turnId: 'turn-b' }} />);
        });
        // Transient isSyncingResults hides BOTH B failed and C running (verifiedTailEpoch=null)!
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeB, claudeA]} verifiedTailEpoch={null} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1200, turnId: 'turn-c' }} />);
        });
        // Same owner epoch returns with turn-c completed and tail STILL unchanged claudeB -> ZERO advise(B) (R7 P1)!
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeB, claudeA]} verifiedTailEpoch={1} isTaskRunning={false} isTurnCompleted={true} turnStatus={{ status: 'completed', updatedAt: 1300, turnId: 'turn-c' }} />);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();

        // R7 P2: B running -> C running first frame ALREADY carries brand-new streamKey-less claudeC -> MUST NOT swallow C!
        mockApi.adviseSteward.mockResolvedValueOnce({ revision: 2, record: null });
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeB, claudeA]} verifiedTailEpoch={1} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1400, turnId: 'turn-d' }} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeC, claudeB, claudeA]} verifiedTailEpoch={1} isTaskRunning={true} isTurnCompleted={false} turnStatus={{ status: 'running', updatedAt: 1500, turnId: 'turn-e' }} />);
        });
        await act(async () => {
            renderer!.update(<Harness {...claudeBase} messages={[claudeC, claudeB, claudeA]} verifiedTailEpoch={1} isTaskRunning={false} isTurnCompleted={true} turnStatus={{ status: 'completed', updatedAt: 1600, turnId: 'turn-e' }} />);
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(mockApi.adviseSteward).toHaveBeenCalledWith('m-a', expect.objectContaining({ turnId: 'w-cl-c:text:0' }));

        // Live E2E regression: trailing agentState / turn-end / single-frame isSyncingResults flickers
        // MUST NOT cancel an in-flight advise RPC, while genuine invalidation (new running turn / mute)
        // MUST still cancel it cleanly.
        renderer!.unmount();
        resetStewardStore();
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ revision: 1 }));
        mockApi.adviseSteward.mockReset();
        mockApi.cancelStewardAdvise.mockReset();

        let resolveAdvise1!: (value: any) => void;
        let resolveAdvise2!: (value: any) => void;
        mockApi.adviseSteward
            .mockImplementationOnce(() => new Promise(resolve => { resolveAdvise1 = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { resolveAdvise2 = resolve; }));

        const t1Msg: Message = { kind: 'agent-text', id: 'live-1', localId: null, createdAt: 100, text: 'Turn 1 initial outline' };
        const t2User: Message = { kind: 'user-text', id: 'live-u2', localId: null, createdAt: 150, text: 'Finalize plan' };
        const t2Msg: Message = {
            kind: 'agent-text',
            id: 'live-2',
            localId: null,
            createdAt: 200,
            text: 'Complete finalized architecture proposal ready for cross-model review.',
            streamKey: { turnId: 'turn-2' },
        };
        const t3Msg: Message = {
            kind: 'agent-text',
            id: 'live-3',
            localId: null,
            createdAt: 300,
            text: 'Third turn complete answer ready for check.',
            streamKey: { turnId: 'turn-3' },
        };
        mockApi.wireIds = { 'live-1': 'w-live-1', 'live-2': 'w-live-2', 'live-3': 'w-live-3' };

        const liveBase: UseSessionStewardParams = {
            sessionId: 'sess-live-trailing',
            machineId: 'm-a',
            projectPath: '/repo/happy',
            currentAgent: 'codex',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: true,
            messages: [t1Msg],
            isFocused: true,
            isLoaded: true,
            verifiedTailEpoch: 1,
            isAtLatest: true,
            hasMoreNewer: false,
            isDisconnected: false,
            isTaskRunning: false,
            isTurnCompleted: true,
            turnStatus: { status: 'completed', updatedAt: 1000, turnId: 'turn-1' },
            hasDraft: () => false,
            onPrefillPrompt: () => true,
            onOpenSideChat: () => true,
        };
        await act(async () => {
            renderer = TestRenderer.create(<Harness {...liveBase} />);
        });
        // Turn 2 completes -> advise #1 launches and stays in flight
        await act(async () => {
            renderer!.update(
                <Harness
                    {...liveBase}
                    messages={[t2Msg, t2User, t1Msg]}
                    turnStatus={{ status: 'completed', updatedAt: 2000, turnId: 'turn-2' }}
                />,
            );
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(ctrl.checking).toBe(true);

        // Trailing agentState metadata bump (updatedAt 2000 -> 2067) + 1-frame isSyncingResults flicker
        await act(async () => {
            renderer!.update(
                <Harness
                    {...liveBase}
                    messages={[t2Msg, t2User, t1Msg]}
                    verifiedTailEpoch={null}
                    isTurnCompleted={false}
                    turnStatus={{ status: 'completed', updatedAt: 2067, turnId: 'turn-2' }}
                />,
            );
        });
        await act(async () => {
            renderer!.update(
                <Harness
                    {...liveBase}
                    messages={[t2Msg, t2User, t1Msg]}
                    verifiedTailEpoch={1}
                    isTurnCompleted={true}
                    turnStatus={{ status: 'completed', updatedAt: 2067, turnId: 'turn-2' }}
                />,
            );
        });
        expect(mockApi.cancelStewardAdvise).not.toHaveBeenCalled();

        // In-flight advise #1 resolves -> capsule MUST still appear!
        await act(async () => {
            resolveAdvise1({
                revision: 2,
                record: {
                    id: 'log-live-1',
                    sessionId: 'sess-live-trailing',
                    turnId: 'w-live-2:text:0',
                    createdAt: 2500,
                    engine: 'codex',
                    model: 'gpt-6.3-astra',
                    effort: 'low',
                    durationMs: 1200,
                    outcome: 'suggested',
                    summary: 'Suggest cross-model review',
                    suggestion: {
                        kind: 'handoff',
                        targetAgent: 'claude',
                        reason: '方案已定稿，建议切给 Claude 交叉挑刺',
                        ctaLabel: '切给 Claude 审阅',
                        prefillText: '请从架构和边界漏洞角度审查上面的定稿方案。',
                        memoryKey: 'handoff:claude:review',
                    },
                    usage: { inputTokens: 120, cachedInputTokens: 0, outputTokens: 45, reported: true },
                },
            });
            await Promise.resolve();
        });
        expect(ctrl.checking).toBe(false);
        expect(ctrl.activeSuggestion?.ctaLabel).toBe('切给 Claude 审阅');

        // Turn 3 completes -> advise #2 launches, then a new turn starts running -> MUST cancel advise #2!
        await act(async () => {
            renderer!.update(
                <Harness
                    {...liveBase}
                    messages={[t3Msg, t2Msg, t2User, t1Msg]}
                    turnStatus={{ status: 'completed', updatedAt: 3000, turnId: 'turn-3' }}
                />,
            );
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(2);
        const req2Id = mockApi.adviseSteward.mock.calls[1][1].requestId;
        await act(async () => {
            renderer!.update(
                <Harness
                    {...liveBase}
                    messages={[t3Msg, t2Msg, t2User, t1Msg]}
                    isTaskRunning={true}
                    isTurnCompleted={false}
                    turnStatus={{ status: 'running', updatedAt: 3100, turnId: 'turn-4' }}
                />,
            );
        });
        expect(mockApi.cancelStewardAdvise).toHaveBeenCalledWith('m-a', { requestId: req2Id });
        resolveAdvise2({ revision: 3, record: null });
    });
});

describe('Steward model assignments', () => {
    it('keeps the nine task types collapsed until requested and opens a scoped editor', async () => {
        mockApi.fetchStewardState.mockResolvedValue(makeSnapshot({ modelRouting: true, dynamicModels: true }));
        await act(async () => { renderer = TestRenderer.create(<StewardSettingsManager initialMachineId="m-a" />); });
        const options = () => renderer!.root.findAll((node: { type: unknown; props: { testID?: string } }) => node.type === 'Item' && node.props.testID?.startsWith('steward-route-'));
        expect(options()).toHaveLength(0);
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-assignments' }).props.onPress(); });
        expect(options()).toHaveLength(9);
        await act(async () => { renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-assignment-scope-select').props.onPress(); });
        await act(async () => { renderer!.root.find((n: any) => typeof n.type === 'string' && n.props.testID === 'steward-assignment-scope-/repo/one').props.onPress(); });
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-route-backend' }).props.onPress(); });
        expect(Modal.show).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({
            project: '/repo/one', work: 'backend', route: { connection: 'codex', model: 'gpt-6.3-astra', effort: 'max' },
        }) }));
    });
    it('requires a second explicit action, refuses missing efforts and dispatches the edited brief only once', async () => {
        const onAccept = vi.fn();
        const onClose = vi.fn();
        const suggestion = { kind: 'handoff' as const, targetAgent: 'codex' as const, reason: 'Review', ctaLabel: 'Check', prefillText: 'Original',
            assignment: { work: 'review' as const, route: { connection: 'codex' as const, model: 'future', effort: 'unavailable' } } };
        await act(async () => { renderer = TestRenderer.create(<SessionStewardSuggestion sessionId="s" project="/p" machineId="m-a"
            logId="proposal" suggestion={suggestion} onAccept={onAccept} onDismiss={vi.fn()} />); });
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-suggestion-accept' }).props.onPress(); });
        const props = vi.mocked(Modal.show).mock.calls.at(-1)![0].props as any;
        await act(async () => { renderer!.update(<StewardRouteDialog {...props} onClose={onClose} />); });
        const submit = () => renderer!.root.findByProps({ testID: 'steward-route-confirm' });
        expect(submit().props.disabled).toBe(true);
        await act(async () => {
            renderer!.root.findByProps({ label: 'persistent' }).props.onPress();
            renderer!.root.findByProps({ testID: 'steward-route-prompt' }).props.onChangeText('Edited');
        });
        expect(onAccept).not.toHaveBeenCalled();
        expect(dispatchStewardAssignment).not.toHaveBeenCalled();
        expect(submit().props.disabled).toBe(false);
        await act(async () => { submit().props.onPress(); submit().props.onPress(); });
        expect(dispatchStewardAssignment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            prompt: 'Edited', logId: 'proposal', sessionId: 's', project: '/p',
            route: { connection: 'codex', model: 'future', effort: 'persistent' },
            attachParentHistory: true,
        }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(onAccept).toHaveBeenCalledWith('proposal');
    });

    it('defaults review dialog to blind mode when steward proposes isolated review and allows toggling to snapshot', async () => {
        vi.mocked(dispatchStewardAssignment).mockClear();
        const onAccept = vi.fn();
        const onClose = vi.fn();
        const suggestion = {
            kind: 'handoff' as const, targetAgent: 'codex' as const, reason: 'Unresolved P1', ctaLabel: 'Check',
            prefillText: 'Self-contained blind review brief',
            assignment: { work: 'review' as const, isolated: true, route: { connection: 'codex' as const, model: 'future', effort: 'persistent' } },
        };
        await act(async () => {
            renderer = TestRenderer.create(<SessionStewardSuggestion sessionId="s" project="/p" machineId="m-a"
                logId="proposal-blind" suggestion={suggestion} onAccept={onAccept} onDismiss={vi.fn()} />);
        });
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-suggestion-accept' }).props.onPress(); });
        const props = vi.mocked(Modal.show).mock.calls.at(-1)![0].props as any;
        expect(props.dispatch.isolated).toBe(true);
        await act(async () => { renderer!.update(<StewardRouteDialog {...props} onClose={onClose} />); });

        expect(renderer!.root.findByProps({ testID: 'steward-route-review-blind' }).props.selected).toBe(true);
        expect(renderer!.root.findByProps({ testID: 'steward-route-review-snapshot' }).props.selected).toBe(false);
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-route-confirm' }).props.onPress(); });
        expect(dispatchStewardAssignment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            logId: 'proposal-blind', work: 'review', attachParentHistory: false,
        }));

        // User can toggle from blind mode to snapshot mode inside the confirmation dialog.
        vi.mocked(dispatchStewardAssignment).mockClear();
        await act(async () => { renderer!.update(<StewardRouteDialog {...props} onClose={onClose} />); });
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-route-review-snapshot' }).props.onPress(); });
        expect(renderer!.root.findByProps({ testID: 'steward-route-review-snapshot' }).props.selected).toBe(true);
        await act(async () => { renderer!.root.findByProps({ testID: 'steward-route-confirm' }).props.onPress(); });
        expect(dispatchStewardAssignment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            logId: 'proposal-blind', work: 'review', attachParentHistory: true,
        }));

        // Legacy daemon without blindReviewSupported hides the blind toggle when steward did not propose isolated.
        const legacyProps = { ...props, dispatch: { ...props.dispatch, logId: 'proposal-legacy', isolated: undefined } };
        await act(async () => { renderer!.update(<StewardRouteDialog {...legacyProps} onClose={onClose} />); });
        expect(renderer!.root.findAllByProps({ testID: 'steward-route-review-blind' })).toHaveLength(0);
        expect(renderer!.root.findAllByProps({ testID: 'steward-route-review-snapshot' })).toHaveLength(0);
    });
});

it('resolves an unbound local Codex preset to the actual Magpie catalog before confirmation', async () => {
    localCatalog.catalog = { models: [{ code: 'gpt-6.3-astra', value: 'Astra', supportedEffortLevels: ['max'] }] };
    const patch = vi.fn(async () => true);
    try {
        await act(async () => { renderer = TestRenderer.create(<StewardRouteDialog onClose={vi.fn()} onDismiss={vi.fn()}
            machineId="m-a" directory="/home/test" project={null} patch={patch} work="review"
            route={{ connection: 'codex', model: 'gpt-6.3-astra', effort: 'max' }} />); });
        const button = renderer!.root.findByProps({ testID: 'steward-route-confirm' });
        expect(button.props.disabled).toBe(false);
        await act(async () => { button.props.onPress(); });
        expect(patch).toHaveBeenCalledWith({ routingChange: { action: 'set', work: 'review', project: null,
            route: { connection: 'magpie', model: 'gpt-6.3-astra', effort: 'max' } } });
    } finally {
        localCatalog.catalog = null;
    }
});

describe('Steward across navigation and engine changes', () => {
    const running = { status: 'running' as const, updatedAt: 200, turnId: 'turn-b' };
    const completed = { ...running, status: 'completed' as const, updatedAt: 400 };
    const user: Message = { kind: 'user-text', id: 'u', localId: null, createdAt: 100, text: 'question' };
    const answer: Message = { kind: 'agent-text', id: 'b', localId: null, createdAt: 300, text: '文'.repeat(3613) };
    const props = (sessionId: string): UseSessionStewardParams => ({
        sessionId, machineId: 'm-a', projectPath: '/project', currentAgent: 'antigravity',
        availableAgents: ['antigravity', 'codex'], canOpenSideChat: true, messages: [user],
        isFocused: true, isLoaded: true, verifiedTailEpoch: 1, isAtLatest: true, hasMoreNewer: false,
        isDisconnected: false, isTaskRunning: true, isTurnCompleted: false, turnStatus: running,
        hasDraft: () => false, onPrefillPrompt: () => true, onOpenSideChat: () => true,
    });
    const done = { messages: [answer, user], isTaskRunning: false, isTurnCompleted: true,
        turnStatus: completed, verifiedTailEpoch: 2 };
    const record = (sessionId: string, id = 'new') => ({
        sessionId, id, turnId: 'wire-b:text:0', createdAt: 500, outcome: 'suggested',
        suggestion: { kind: 'compact', prefillText: '/compact', ctaLabel: 'Compact', reason: 'Long' },
    } as StewardJudgmentRecord);
    const row = (seq: number, turn: string, ev: object) => ({
        id: seq === 2 ? 'wire-b' : 'row-' + seq, localId: null, seq, createdAt: 100 + seq * 100,
        content: { role: 'session', content: { type: 'session', data: {
            id: 'envelope-' + seq, role: 'agent', time: 100 + seq * 100, turn, ev,
        } } },
    });
    const rows = [
        { id: 'u', seq: 1, localId: null, createdAt: 100,
            content: { role: 'user', content: { type: 'text', text: 'question' } } },
        row(2, 'turn-b', { t: 'text', text: '文'.repeat(3613) }),
        row(3, 'turn-b', { t: 'turn-end', status: 'completed' }),
    ];
    let controller: SessionStewardController;
    function Harness(input: UseSessionStewardParams) {
        controller = useSessionSteward(input);
        return null;
    }
    function publish(id: string, turnStatus: object, seq = 3, extra = {}) {
        const previous = { ...mockStorageState };
        mockStorageState.sessions = { ...previous.sessions, [id]: {
            id, seq, metadata: { machineId: 'm-a', path: '/project' }, agentState: { turnStatus }, ...extra,
        } };
        mockApi.observers.forEach(fn => fn(mockStorageState, previous));
    }
    const mount = async (input: UseSessionStewardParams) => {
        await act(async () => { renderer = TestRenderer.create(<Harness {...input} />); });
    };
    const leave = async () => {
        await act(async () => { renderer!.unmount(); renderer = null; });
    };
    beforeEach(() => {
        mockApi.wireIds = { b: 'wire-b' };
        mockApi.readStewardTail.mockReset().mockResolvedValue(rows);
        mockApi.fetchStewardState.mockReset().mockResolvedValue(makeSnapshot());
        mockApi.adviseSteward.mockReset().mockImplementation(async (_, req) => ({
            revision: 2, record: record(req.sessionId),
        }));
    });

    it('judges after unmount, tolerates a late terminal row, then restores only that suggestion once', async () => {
        const id = 'detached';
        publish(id, running, 1);
        await mount(props(id));
        await leave();
        mockApi.readStewardTail.mockResolvedValueOnce(rows.slice(0, 2));
        await act(async () => publish(id, completed, 2));
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();
        await act(async () => publish(id, completed));
        expect(mockApi.adviseSteward).toHaveBeenCalledWith('m-a', expect.objectContaining({
            sessionId: id, turnId: 'wire-b:text:0', lastAssistantChars: 3613, turnCount: 1,
        }));
        expect(getStewardMachineCache('m-a')?.sessionLogsById[id][0].id).toBe('new');
        await mount({ ...props(id), ...done });
        expect(controller.activeSuggestion?.kind).toBe('compact');
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(mockApi.cancelStewardAdvise).not.toHaveBeenCalled();
        expect(mockApi.observers.size).toBe(0);
    });

    it.each(['codex', 'antigravity'])('judges raw CLI session envelopes before the first projection (%s)', async agent => {
        const id = 'wire-' + agent;
        const raw = (seq: number, ev: object) => {
            const msg = row(seq, 'turn-b', ev);
            return { ...msg, content: { role: 'session', content: {
                ...msg.content.content.data,
                ...(agent === 'codex' && seq === 2 ? { codexItemId: 'item-b' } : {}),
            }, meta: { sentFrom: 'cli' } } };
        };
        mockApi.readStewardTail.mockResolvedValueOnce([
            rows[0], raw(2, { t: 'text', text: '文'.repeat(350) }), raw(3, { t: 'turn-end', status: 'completed' }),
        ]);
        publish(id, running, 1);
        await mount(props(id));
        await leave();
        await act(async () => publish(id, completed));
        expect(mockApi.adviseSteward).toHaveBeenCalledWith('m-a', expect.objectContaining({
            sessionId: id, turnId: 'wire-b:text:0', lastAssistantChars: 350,
        }));
        expect(mockApi.observers.size).toBe(0);
    });

    it('recovers a missed completion on verified return and never replays on a second visit', async () => {
        const id = 'return';
        publish(id, running, 1);
        await mount(props(id));
        await leave();
        mockApi.readStewardTail.mockRejectedValueOnce(new Error('offline'));
        await act(async () => publish(id, completed));
        await mount({ ...props(id), ...done, verifiedTailEpoch: null });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();
        await act(async () => { renderer!.update(<Harness {...props(id)} {...done} />); });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        await leave();
        await mount({ ...props(id), ...done });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
    });

    it('keeps the in-flight RPC across a session switch, without leaking the hint to the other session', async () => {
        const id = 'pending';
        publish(id, running, 1);
        let finish!: (r: unknown) => void;
        mockApi.adviseSteward.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await mount(props(id));
        await act(async () => {
            publish(id, completed);
            renderer!.update(<Harness {...props(id)} {...done} verifiedTailEpoch={1} />);
        });
        expect(controller.checking).toBe(true);
        await act(async () => { renderer!.update(<Harness {...props('elsewhere')} {...done} />); });
        expect(mockApi.cancelStewardAdvise).not.toHaveBeenCalled();
        await act(async () => finish({ revision: 2, record: record(id) }));
        expect(controller.activeSuggestion).toBeNull();
        await act(async () => { renderer!.update(<Harness {...props(id)} {...done} />); });
        expect(controller.activeSuggestion?.kind).toBe('compact');
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
    });

    it.each(['failed', 'cancelled', 'empty', 'queued', 'staged', 'wrong-turn', 'deleted'])('ignores %s background completions', async kind => {
        const id = 'blocked-' + kind;
        mockApi.stagedSession = kind === 'staged' ? id : null;
        publish(id, running, 1);
        await mount(props(id));
        await leave();
        if (kind === 'empty') mockApi.readStewardTail.mockResolvedValueOnce([rows[0], rows[2]]);
        if (kind === 'wrong-turn') mockApi.readStewardTail.mockResolvedValueOnce([
            rows[0], row(2, 'old', { t: 'text', text: 'unrelated' }), rows[2],
        ]);
        await act(async () => publish(id, {
            ...completed, status: ['failed', 'cancelled'].includes(kind) ? kind : 'completed',
        }, 3, { hasPendingLocalMessages: kind === 'queued', ...(kind === 'deleted' ? { metadata: null } : {}) }));
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();
        await act(async () => publish(id, { ...completed, status: 'cancelled' }));
        expect(mockApi.observers.size).toBe(0);
    });

    it('tracks a send even if navigation wins the race with the running event', async () => {
        const id = 'quick-send';
        const before = { ...completed, turnId: 'turn-a', updatedAt: 50 };
        publish(id, before, 1);
        await mount({ ...props(id), ...done, messages: [], turnStatus: before });
        await act(async () => controller.notifyUserSent());
        await leave();
        expect(mockApi.readStewardTail).not.toHaveBeenCalled();
        await act(async () => publish(id, running, 1));
        await act(async () => publish(id, completed));
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(mockApi.observers.size).toBe(0);
    });

    it('preserves a pending turn while offline, skips duplicate events and respects mute', async () => {
        const id = 'offline';
        publish(id, running, 1);
        await mount(props(id));
        await leave();
        mockStorageState.socketStatus = 'disconnected';
        await act(async () => publish(id, completed));
        expect(mockApi.readStewardTail).not.toHaveBeenCalled();
        await act(async () => {
            applyStewardSnapshot('m-a', makeSnapshot({ revision: 2, sessionMuted: true }), id);
            mockStorageState.socketStatus = 'connected';
            publish(id, completed);
            publish(id, completed);
        });
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();
        expect(mockApi.observers.size).toBe(0);
    });

    it.each(['turn-b', 'different'])('recovers a reload marker only for its verified turn (%s)', async runningId => {
        const id = 'reload-' + runningId;
        const read = vi.spyOn(MMKV.prototype, 'getString').mockReturnValueOnce(JSON.stringify({
            runningId, previousTail: null, expires: Date.now() + 10000,
        }));
        try {
            await mount({ ...props(id), ...done });
            expect(read).toHaveBeenCalledWith(encodeURIComponent(JSON.stringify(['acct-1', 1, 'm-a', id])));
            expect(mockApi.adviseSteward).toHaveBeenCalledTimes(runningId === completed.turnId ? 1 : 0);
        } finally { read.mockRestore(); }
    });

    it('merges only linked logs and sends feedback to its real owner without reviving old suggestions', async () => {
        const old = record('root', 'old');
        const current = { ...record('gemini'), createdAt: 600, outcome: 'silent' as const, suggestion: null };
        mockApi.fetchStewardState.mockImplementation(async (_, id) => makeSnapshot({
            recentLogs: [id === 'root' ? old : current],
        }));
        await mount({ ...props('gemini'), ...done, conversationSessionIds: ['gemini', 'root'] });
        expect(controller.recentLogs.map(l => l.id)).toEqual(['new', 'old']);
        expect(controller.activeSuggestion).toBeNull();
        mockApi.recordStewardFeedback.mockResolvedValueOnce({ state: makeSnapshot({
            revision: 3, recentLogs: [{ ...old, feedback: 'up' }], sessionMuted: true,
        }) });
        await act(async () => controller.rateLog('old', 'up'));
        expect(mockApi.recordStewardFeedback).toHaveBeenCalledWith('m-a', 'old', 'up', undefined,
            expect.objectContaining({ sessionId: 'root' }));
        expect(controller.recentLogs[1].feedback).toBe('up');
        expect(controller.sessionMuted).toBe(false);
        expect(mockApi.adviseSteward).not.toHaveBeenCalled();
    });

    it('keeps watching while waiting for a delegated review after leaving and judges the background follow-up turn', async () => {
        const id = 'wait-review-after-idle';
        const t1Completed = { status: 'completed' as const, updatedAt: 100, turnId: 'turn-a' };
        const t1Msg: Message = { kind: 'agent-text', id: 'a', localId: null, createdAt: 90, text: '已派发 Codex 独立评审。' };
        mockApi.wireIds = { a: 'wire-a', b: 'wire-b' };
        publish(id, t1Completed, 1, {
            metadata: {
                machineId: 'm-a',
                path: '/project',
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [{
                        id: 'task-rev', parentSessionId: id, title: '独立评审', roleName: 'Reviewer',
                        agent: 'codex', version: 1, status: 'running', startedAt: 80, updatedAt: 95, resultAvailable: false,
                    }],
                },
            },
        });
        await mount({
            ...props(id),
            messages: [t1Msg, user],
            isTaskRunning: false,
            isWaitingForDelegation: true,
            isTurnCompleted: true,
            turnStatus: t1Completed,
        });
        await leave();
        // Background: delegation finishes, wakes main session into turn-b, then turn-b completes.
        await act(async () => publish(id, running, 2));
        await act(async () => publish(id, completed, 3));
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        expect(mockApi.adviseSteward).toHaveBeenCalledWith('m-a', expect.objectContaining({
            sessionId: id,
            turnId: 'wire-b:text:0',
        }));
        expect(mockApi.observers.size).toBe(0);
    });

    it('re-arms after T1 advise finishes while detached during waiting_review and judges T2 when delegation wakes the session', async () => {
        const id = 'wait-review-inflight-t1';
        const t1Running = { status: 'running' as const, updatedAt: 80, turnId: 'turn-a' };
        const t1Completed = { status: 'completed' as const, updatedAt: 100, turnId: 'turn-a' };
        const t1Msg: Message = { kind: 'agent-text', id: 'a', localId: null, createdAt: 90, text: '已派发 Codex 评审，等待回信。'.repeat(10) };
        mockApi.wireIds = { a: 'wire-a', b: 'wire-b' };
        const waitingMetadata = {
            machineId: 'm-a',
            path: '/project',
            delegationV2: {
                version: 2,
                roles: [],
                tasks: [{
                    id: 'task-rev', parentSessionId: id, title: '独立评审', roleName: 'Reviewer',
                    agent: 'codex', version: 1, status: 'running', startedAt: 85, updatedAt: 95, resultAvailable: false,
                }],
            },
        };
        let resolveT1!: (r: unknown) => void;
        mockApi.adviseSteward
            .mockImplementationOnce(() => new Promise(resolve => { resolveT1 = resolve; }))
            .mockImplementationOnce(async (_, req) => ({ revision: 3, record: record(req.sessionId, 't2-rec') }));

        publish(id, t1Running, 1, { metadata: waitingMetadata });
        await mount({ ...props(id), turnStatus: t1Running });
        await act(async () => {
            publish(id, t1Completed, 2, { metadata: waitingMetadata });
            renderer!.update(<Harness
                {...props(id)}
                messages={[t1Msg, user]}
                isTaskRunning={false}
                isWaitingForDelegation={true}
                isTurnCompleted={true}
                turnStatus={t1Completed}
                verifiedTailEpoch={1}
            />);
        });
        expect(controller.checking).toBe(true);
        // User leaves while T1 advise is still running.
        await leave();
        // T1 advise finishes while delegation is still running -> watch must stay armed instead of clearing.
        await act(async () => resolveT1({ revision: 2, record: { ...record(id, 't1-rec'), turnId: 'wire-a:text:0' } }));
        expect(mockApi.observers.size).toBeGreaterThan(0);

        // Later, delegation completes and wakes main session into turn-b -> completes in background.
        await act(async () => publish(id, running, 2));
        await act(async () => publish(id, completed, 3));
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(2);
        expect(mockApi.adviseSteward).toHaveBeenLastCalledWith('m-a', expect.objectContaining({
            sessionId: id,
            turnId: 'wire-b:text:0',
        }));
        expect(mockApi.observers.size).toBe(0);
    });

    it('aborts stale T1 advise if delegation wakes T2 early while detached, and still judges T2 on completion', async () => {
        const id = 'wait-review-early-wake';
        const t1Running = { status: 'running' as const, updatedAt: 80, turnId: 'turn-a' };
        const t1Completed = { status: 'completed' as const, updatedAt: 100, turnId: 'turn-a' };
        const t1Msg: Message = { kind: 'agent-text', id: 'a', localId: null, createdAt: 90, text: '已派发独立评审。'.repeat(10) };
        mockApi.wireIds = { a: 'wire-a', b: 'wire-b' };
        let resolveStaleT1!: (r: unknown) => void;
        mockApi.adviseSteward
            .mockImplementationOnce(() => new Promise(resolve => { resolveStaleT1 = resolve; }))
            .mockImplementationOnce(async (_, req) => ({ revision: 3, record: record(req.sessionId, 't2-rec') }));

        publish(id, t1Running, 1);
        await mount({ ...props(id), turnStatus: t1Running });
        await act(async () => {
            publish(id, t1Completed, 2);
            renderer!.update(<Harness
                {...props(id)}
                messages={[t1Msg, user]}
                isTaskRunning={false}
                isWaitingForDelegation={true}
                isTurnCompleted={true}
                turnStatus={t1Completed}
                verifiedTailEpoch={1}
            />);
        });
        await leave();
        // Delegation wakes T2 BEFORE T1 advise returns -> T1 advise is cancelled, watch stays alive for T2.
        await act(async () => publish(id, running, 2));
        expect(mockApi.cancelStewardAdvise).toHaveBeenCalledTimes(1);
        // Late resolution of stale T1 must not corrupt T2 watch.
        await act(async () => resolveStaleT1({ revision: 2, record: record(id, 'stale-t1') }));
        await act(async () => publish(id, completed, 3));
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(2);
        expect(mockApi.adviseSteward).toHaveBeenLastCalledWith('m-a', expect.objectContaining({
            sessionId: id,
            turnId: 'wire-b:text:0',
        }));
        expect(mockApi.observers.size).toBe(0);
    });

    it('preserves missed-turn recovery on return during waiting_review and clears leaked watchers when delegation cancels or coalesced T2 completes', async () => {
        // P1-1: User leaves while turn-b is running; turn-b finishes with waiting_review while offline;
        // returning must NOT let passive delegation-wait arming clobber missed() recovery.
        const id1 = 'wait-review-missed-recovery';
        publish(id1, running, 1);
        await mount(props(id1));
        await leave();
        mockApi.readStewardTail.mockRejectedValueOnce(new Error('offline'));
        await act(async () => publish(id1, completed, 3));
        await mount({
            ...props(id1),
            ...done,
            isWaitingForDelegation: true,
        });
        expect(mockApi.adviseSteward).toHaveBeenCalledTimes(1);
        await leave();

        // P1-2: Cancelled delegation while detached cleans up subscriptions immediately (no 24h leak).
        const id2 = 'wait-review-cancelled-cleanup';
        const t1Completed = { status: 'completed' as const, updatedAt: 100, turnId: 'turn-a' };
        const t1Msg: Message = { kind: 'agent-text', id: 'a', localId: null, createdAt: 90, text: '已派发独立评审。' };
        mockApi.wireIds = { a: 'wire-a', b: 'wire-b' };
        publish(id2, t1Completed, 1, {
            metadata: {
                machineId: 'm-a',
                path: '/project',
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [{
                        id: 'task-cancel', parentSessionId: id2, title: '独立评审', roleName: 'Reviewer',
                        agent: 'codex', version: 1, status: 'running', startedAt: 80, updatedAt: 95, resultAvailable: false,
                    }],
                },
            },
        });
        await mount({
            ...props(id2),
            messages: [t1Msg, user],
            isTaskRunning: false,
            isWaitingForDelegation: true,
            isTurnCompleted: true,
            turnStatus: t1Completed,
        });
        await leave();
        expect(mockApi.observers.size).toBeGreaterThan(0);
        // Delegation is cancelled without waking the parent -> observer must unsubscribe cleanly.
        await act(async () => publish(id2, t1Completed, 1, {
            metadata: {
                machineId: 'm-a',
                path: '/project',
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [{
                        id: 'task-cancel', parentSessionId: id2, title: '独立评审', roleName: 'Reviewer',
                        agent: 'codex', version: 1, status: 'cancelled', startedAt: 80, updatedAt: 110, resultAvailable: false,
                    }],
                },
            },
        }));
        expect(mockApi.observers.size).toBe(0);

        // P2-1 + P1-3: Coalesced T2 completion while T1 advise is in-flight aborts T1 and judges T2 immediately,
        // and non-running transitions clear stale MMKV reload markers.
        const id3 = 'wait-review-coalesced-t2';
        mockApi.adviseSteward.mockReset();
        mockApi.cancelStewardAdvise.mockReset();
        let resolveT1!: (r: unknown) => void;
        mockApi.adviseSteward
            .mockImplementationOnce(() => new Promise(resolve => { resolveT1 = resolve; }))
            .mockImplementationOnce(async (_, req) => ({ revision: 3, record: record(req.sessionId, 't2-coalesced') }));
        const t1Running = { status: 'running' as const, updatedAt: 80, turnId: 'turn-a' };
        const delSpy = vi.spyOn(MMKV.prototype, 'delete');
        try {
            publish(id3, t1Running, 1);
            await mount({ ...props(id3), turnStatus: t1Running });
            await act(async () => {
                publish(id3, t1Completed, 2);
                renderer!.update(<Harness
                    {...props(id3)}
                    messages={[t1Msg, user]}
                    isTaskRunning={false}
                    isWaitingForDelegation={true}
                    isTurnCompleted={true}
                    turnStatus={t1Completed}
                    verifiedTailEpoch={1}
                />);
            });
            await leave();
            // T2 completes directly without an intermediate running event observed.
            await act(async () => publish(id3, completed, 3));
            expect(mockApi.cancelStewardAdvise).toHaveBeenCalledTimes(1);
            expect(mockApi.adviseSteward).toHaveBeenCalledTimes(2);
            expect(mockApi.adviseSteward).toHaveBeenLastCalledWith('m-a', expect.objectContaining({
                sessionId: id3,
                turnId: 'wire-b:text:0',
            }));
            expect(delSpy).toHaveBeenCalled();
            await act(async () => resolveT1({ revision: 2, record: { ...record(id3, 'stale-t1'), turnId: 'wire-a:text:0' } }));
            expect(mockApi.observers.size).toBe(0);
        } finally {
            delSpy.mockRestore();
        }
    });
});
