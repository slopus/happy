import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
    machines: [{ id: 'm1', active: true, activeAt: Date.now(), metadata: { host: 'mac', homeDir: '/Users/test', goalAssociations: 1 } }] as any[],
    globalDraft: {
        input: 'global-home-input',
        selectedMachineId: 'm-other',
        selectedPath: '/other/repo',
        agentType: 'antigravity' as 'antigravity' | 'codex' | 'claude' | 'opencode',
        permissionMode: 'default',
        modelMode: 'magpie-x',
        useMagpie: true as boolean | undefined,
        effortLevel: null as string | null,
        permissionSelection: undefined as any,
        modelSelection: { agent: 'codex', defaultValue: 'default' } as any,
        effortSelection: undefined as any,
        fastMode: true,
        sessionType: 'simple' as const,
        worktreeKey: 'wt-1' as string | null,
    },
    lastConfigProps: null as any,
    lastComposerProps: null as any,
    lastActiveStore: null as any,
    setTextAndSelection: vi.fn(),
    focus: vi.fn(),
    modalAlert: vi.fn(),
    machineSpawnNewSession: vi.fn(),
    ensureSessionHydratedWithRetry: vi.fn(),
    sendMessage: vi.fn(),
    awaitLocalMessageProjection: vi.fn(),
    bindGoalSessionAssociation: vi.fn(),
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (map: Record<string, any>) => map.web ?? map.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
}));
vi.mock('react-native-keyboard-controller', () => ({
    KeyboardAvoidingView: ({ children }: any) => children,
}));
vi.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native-unistyles', () => {
    const theme = {
        dark: true,
        colors: {
            surface: 'token-gingham-surface',
            surfaceHigh: 'token-gingham-surfaceHigh',
            surfacePressed: 'token-gingham-pressed',
            surfaceSelected: 'token-gingham-selected',
            text: 'token-gingham-text',
            textSecondary: 'token-gingham-secondary',
            textLink: 'token-gingham-link',
            textDestructive: 'token-gingham-danger',
            divider: 'token-gingham-divider',
            imageOverlay: {
                surface: 'token-gingham-overlay-surface',
                surfacePressed: 'token-gingham-overlay-pressed',
                surfaceSelected: 'token-gingham-overlay-selected',
                text: 'token-gingham-overlay-text',
                destructive: 'token-gingham-overlay-danger',
            },
        },
    };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => (typeof factory === 'function' ? factory(theme) : factory),
        },
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'zh-Hans' }));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('@/components/haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('@/modal', () => ({ Modal: { alert: (...args: any[]) => mock.modalAlert(...args), confirm: vi.fn().mockResolvedValue(false) } }));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('@/auth/accountRuntime', () => ({
    accountRuntimeCurrent: () => true,
    getRuntimeAccountSelection: () => ({ key: 'acc-1', generation: 1, serverUrl: 'https://test.paws' }),
}));
vi.mock('@/sync/serverConfig', () => ({ getServerUrl: () => 'https://test.paws' }));
vi.mock('@/sync/storage', () => ({
    useAllMachines: () => mock.machines,
    useSetting: () => undefined,
    storage: {
        getState: () => ({
            machines: Object.fromEntries(mock.machines.map(m => [m.id, m])),
            sessions: { 'sess-created': { id: 'sess-created', metadata: { path: '/goals/visual-ops', machineId: 'm1' } } },
            settings: { codingAgentMachines: undefined },
            localSettings: { sessionDiscussionModes: {} },
            applyLocalSettings: vi.fn(),
        }),
    },
}));
vi.mock('@/hooks/useNewSessionDraft', () => {
    const ReactMod = require('react');
    const makeStore = (initial: any) => {
        let state = {
            ...initial,
            setAgentType: (agent: any) => {
                state = { ...state, agentType: agent };
                listeners.forEach(l => l());
            },
        };
        const listeners = new Set<() => void>();
        const hook = (selector?: any) => {
            const [, force] = ReactMod.useState(0);
            ReactMod.useEffect(() => {
                const l = () => force((v: number) => v + 1);
                listeners.add(l);
                return () => { listeners.delete(l); };
            }, []);
            return selector ? selector(state) : state;
        };
        return Object.assign(hook, { getState: () => state });
    };
    const defaultStore = Object.assign(
        (selector?: any) => (selector ? selector(mock.globalDraft) : mock.globalDraft),
        { getState: () => mock.globalDraft },
    );
    const Ctx = ReactMod.createContext(defaultStore);
    return {
        createNewSessionDraftStore: (initial: any) => makeStore(initial),
        newSessionDraftSnapshot: (state: any) => ({ ...state, updatedAt: 1 }),
        NewSessionDraftProvider: ({ store, children }: any) => {
            mock.lastActiveStore = store;
            return ReactMod.createElement(Ctx.Provider, { value: store }, children);
        },
        useNewSessionDraftStore: () => ReactMod.useContext(Ctx),
        useNewSessionDraft: Object.assign(
            (selector?: any) => {
                const store = ReactMod.useContext(Ctx);
                return store(selector);
            },
            { getState: () => mock.globalDraft },
        ),
    };
});
vi.mock('@/hooks/useImagePicker', () => ({
    useImagePicker: ({ selection }: any) => ({
        selectedImages: selection?.images ?? [],
        pickImages: vi.fn(),
        pickAttachment: vi.fn(),
        removeImage: vi.fn(),
        addImages: vi.fn(),
        prepareAddImages: vi.fn(),
    }),
}));
vi.mock('@/utils/codingAgentSelection', () => ({
    enabledCodingAgents: (options: any[]) => options,
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (m: any) => Boolean(m?.active),
}));
vi.mock('@/utils/newSessionModeSelection', () => ({
    resolveNewSessionModeSelection: () => ({ permissionMode: 'default', modelMode: 'default', effortLevel: null }),
}));
vi.mock('@/utils/newSessionSpawnSettings', () => ({
    resolveNewSessionSpawnSettings: () => ({ permissionMode: 'default', modelMode: 'gemini-4-neon', effortLevel: 'high', worktreeKey: null }),
}));
vi.mock('@/utils/newSessionExperience', () => ({
    getComposeHomeExperience: () => ({ canAttach: true }),
    isImageOnlyAttachmentAgent: (agent: string) => agent === 'antigravity' || agent === 'opencode',
    supportsAgentAttachments: (agent: string, attachments?: Array<{ kind?: string }>) => {
        if (agent === 'codex' || agent === 'claude') return true;
        return (attachments ?? []).every(a => !a.kind || a.kind === 'image');
    },
}));
vi.mock('@/components/SessionConfigPanel', () => ({
    SessionConfigPanel: React.forwardRef((props: any, ref: any) => {
        mock.lastConfigProps = props;
        React.useImperativeHandle(ref, () => ({
            getSelection: () => ({ permissionKey: 'default', modelKey: 'gemini-4-neon', effortKey: 'high', worktreeKey: '__none__' }),
            closePickers: vi.fn(),
        }));
        return props.renderComposer({ leading: 'leading', trailing: 'trailing', below: null });
    }),
}));
vi.mock('@/components/MessageComposer', () => ({
    MessageComposer: React.forwardRef((props: any, ref: any) => {
        mock.lastComposerProps = props;
        React.useImperativeHandle(ref, () => ({
            setTextAndSelection: mock.setTextAndSelection,
            focus: mock.focus,
        }));
        return React.createElement('MessageComposerMock', props);
    }),
}));
vi.mock('@/components/SubmittedAttachmentPreview', () => ({
    SubmittedAttachmentPreview: (props: any) => React.createElement('SubmittedAttachmentPreviewMock', props),
}));
vi.mock('@/sync/ops', () => ({
    machineSpawnNewSession: (...args: any[]) => mock.machineSpawnNewSession(...args),
}));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({
    ensureSessionHydratedWithRetry: (...args: any[]) => mock.ensureSessionHydratedWithRetry(...args),
}));
vi.mock('@/hooks/useSpawnSession', () => ({
    configureSpawnedSession: vi.fn(),
}));
vi.mock('@/sync/goalSessionAssociation', () => ({
    bindGoalSessionAssociation: (...args: any[]) => mock.bindGoalSessionAssociation(...args),
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        sendMessage: (...args: any[]) => mock.sendMessage(...args),
        awaitLocalMessageProjection: (...args: any[]) => mock.awaitLocalMessageProjection(...args),
    },
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    projectCacheKey: (...parts: string[]) => parts.join(':'),
    projectHistorySchema: {},
    readProjectCache: () => null,
    writeProjectCache: vi.fn(),
}));
vi.mock('@/sync/discussionMode', () => ({
    discussionMessage: (p: string) => p,
    discussionModeMeta: () => ({}),
}));
vi.mock('@/sync/messageMeta', () => ({
    resolveMessageModeMeta: () => ({}),
}));

import { GoalDraftComposer, resetGoalDraftConfigStoresForTests } from './GoalDraftComposer';
import {
    buildGoalDraftScopeKey,
    resetGoalDraftRuntimeForTests,
    setGoalDraftImages,
    type GoalDraftTarget,
} from './goalDraftRuntime';

const target: GoalDraftTarget = {
    kind: 'project',
    projectPath: '/goals/visual-ops',
    projectTitle: '前端视觉 OPS',
    featurePath: '/goals/visual-ops',
    directory: '/goals/visual-ops',
};

describe('GoalDraftComposer', () => {
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        resetGoalDraftRuntimeForTests();
        resetGoalDraftConfigStoresForTests();
        mock.globalDraft = {
            input: 'global-home-input',
            selectedMachineId: 'm-other',
            selectedPath: '/other/repo',
            agentType: 'antigravity',
            permissionMode: 'default',
            modelMode: 'magpie-x',
            useMagpie: true,
            effortLevel: null,
            permissionSelection: undefined,
            modelSelection: { agent: 'codex', defaultValue: 'default' },
            effortSelection: undefined,
            fastMode: true,
            sessionType: 'simple',
            worktreeKey: 'wt-1',
        };
        mock.lastConfigProps = null;
        mock.lastComposerProps = null;
        mock.lastActiveStore = null;
        mock.ensureSessionHydratedWithRetry.mockResolvedValue(true);
        mock.bindGoalSessionAssociation.mockResolvedValue({ bound: true });
        mock.sendMessage.mockResolvedValue({ type: 'queued', sessionId: 'sess-created', localIds: ['loc-1'] });
        mock.awaitLocalMessageProjection.mockResolvedValue(true);
    });

    it('opens instantly with lockedWorkspace, zero extra belowComposer bar, zero eager spawn, and fills quick draft locally', async () => {
        const onNavigateReady = vi.fn();
        let tree: any;
        await act(async () => {
            tree = TestRenderer.create(
                <GoalDraftComposer
                    machineId="m1"
                    target={target}
                    offline={false}
                    readOnly={false}
                    onOpenStewardTemplates={vi.fn()}
                    onNavigateReady={onNavigateReady}
                />,
            );
        });

        expect(mock.machineSpawnNewSession).not.toHaveBeenCalled();
        expect(mock.lastConfigProps.lockedWorkspace).toEqual({ machineId: 'm1', directory: '/goals/visual-ops' });
        expect(mock.lastComposerProps.belowComposer).toBeUndefined();
        expect(mock.lastComposerProps.mode).toBe('home');

        // Clicking a quick-start prompt fills draft locally without spawning any session
        const organizeBtn = tree.root.findByProps({ testID: 'project-empty-organize-archive' });
        await act(async () => {
            organizeBtn.props.onPress();
        });
        expect(mock.setTextAndSelection).toHaveBeenCalled();
        expect(mock.focus).toHaveBeenCalled();
        expect(mock.machineSpawnNewSession).not.toHaveBeenCalled();
    });

    it('renders immediate submission feedback with ginghamDark theme tokens on send and transitions on ready', async () => {
        let resolveSpawn!: (value: any) => void;
        mock.machineSpawnNewSession.mockReturnValueOnce(new Promise(resolve => { resolveSpawn = resolve; }));
        const onNavigateReady = vi.fn();

        let tree: any;
        await act(async () => {
            tree = TestRenderer.create(
                <GoalDraftComposer
                    machineId="m1"
                    target={target}
                    offline={false}
                    readOnly={false}
                    onNavigateReady={onNavigateReady}
                />,
            );
        });

        await act(async () => {
            mock.lastComposerProps.onChangeText('先帮我梳理首页动效清单');
        });
        await act(async () => {
            mock.lastComposerProps.onSend();
        });

        // Immediate feedback card renders BEFORE spawn resolves, using semantic non-default dark theme tokens
        const card = tree.root.findByProps({ testID: 'goal-draft-starting' });
        expect(JSON.stringify(card.props.style)).toContain('token-gingham-surface');
        expect(tree.root.findByProps({ testID: 'goal-draft-starting-text' }).props.children).toBe('先帮我梳理首页动效清单');
        expect(onNavigateReady).not.toHaveBeenCalled();

        await act(async () => {
            resolveSpawn({ type: 'success', sessionId: 'sess-created' });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(onNavigateReady).toHaveBeenCalledWith('sess-created', expect.objectContaining({
            machineId: 'm1',
            session: expect.objectContaining({ sessionId: 'sess-created' }),
        }));
    });

    it('isolates NewSessionDraftProvider per machine, clears cross-machine Magpie, and never mutates global /new draft', async () => {
        await act(async () => {
            TestRenderer.create(
                <GoalDraftComposer
                    machineId="m1"
                    target={target}
                    offline={false}
                    readOnly={false}
                    onNavigateReady={vi.fn()}
                />,
            );
        });

        // Seeded isolated store clears cross-machine Magpie and worktreeKey without touching global /new state
        const isolated = mock.lastActiveStore.getState();
        expect(isolated.selectedMachineId).toBe('m1');
        expect(isolated.selectedPath).toBe('/goals/visual-ops');
        expect(isolated.worktreeKey).toBeNull();
        expect(isolated.useMagpie).toBeUndefined();
        expect(isolated.modelMode).toBe('default');
        expect(isolated.fastMode).toBe(false);

        // Mutating the isolated store does not leak back to global /new draft
        await act(async () => {
            isolated.setAgentType('claude');
        });
        expect(mock.lastActiveStore.getState().agentType).toBe('claude');
        expect(mock.globalDraft.agentType).toBe('antigravity');
        expect(mock.globalDraft.useMagpie).toBe(true);
        expect(mock.globalDraft.selectedMachineId).toBe('m-other');
    });

    it('blocks unsupported document attachments on image-only agents before spawning any session', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', target);
        setGoalDraftImages(scopeKey, [{ id: 'pdf-1', kind: 'file', name: 'spec.pdf', uri: 'file:///spec.pdf' } as any]);

        await act(async () => {
            TestRenderer.create(
                <GoalDraftComposer
                    machineId="m1"
                    target={target}
                    offline={false}
                    readOnly={false}
                    onNavigateReady={vi.fn()}
                />,
            );
        });

        await act(async () => {
            mock.lastComposerProps.onSend();
        });

        expect(mock.modalAlert).toHaveBeenCalledWith('imageUpload.notSupportedTitle', 'imageUpload.notSupportedMessage');
        expect(mock.machineSpawnNewSession).not.toHaveBeenCalled();
    });

    it('hides submitted attachments from composer on failed submission, blocks duplicate spawn, and safely checks session once', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', target);
        const img = { id: 'img-1', kind: 'image', name: 'shot.png', uri: 'file:///shot.png', width: 100, height: 100 } as any;
        setGoalDraftImages(scopeKey, [img]);
        mock.machineSpawnNewSession.mockResolvedValueOnce({ type: 'success', sessionId: 'sess-created' });
        mock.bindGoalSessionAssociation.mockRejectedValueOnce(new Error('bind failed'));

        const onNavigateReady = vi.fn();
        let tree: any;
        await act(async () => {
            tree = TestRenderer.create(
                <GoalDraftComposer
                    machineId="m1"
                    target={target}
                    offline={false}
                    readOnly={false}
                    onNavigateReady={onNavigateReady}
                />,
            );
        });

        await act(async () => {
            mock.lastComposerProps.onChangeText('带图提问');
        });
        await act(async () => {
            mock.lastComposerProps.onSend();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        // Failed submission keeps image in the failure card and hides it from composer to prevent double-render
        expect(tree.root.findByProps({ testID: 'goal-draft-starting-attachments' }).props.images).toHaveLength(1);
        expect(mock.lastComposerProps.selectedImages).toBeUndefined();
        // Send button is disabled while a spawned sessionId exists on a failed submission
        expect(mock.lastComposerProps.isSendDisabled).toBe(true);

        // Clicking Check Session hydrates once and completes recovery cleanly
        mock.ensureSessionHydratedWithRetry.mockClear();
        let resolveCheck!: (v: boolean) => void;
        mock.ensureSessionHydratedWithRetry.mockReturnValueOnce(new Promise<boolean>(r => { resolveCheck = r; }));
        const checkBtn = tree.root.findByProps({ testID: 'goal-draft-check-session' });
        await act(async () => {
            checkBtn.props.onPress();
            checkBtn.props.onPress(); // Second click ignored while in-flight
        });
        expect(mock.ensureSessionHydratedWithRetry).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolveCheck(true);
            await Promise.resolve();
        });
        expect(onNavigateReady).toHaveBeenCalledWith('sess-created', expect.objectContaining({
            session: expect.objectContaining({ sessionId: 'sess-created', executed: false }),
        }));
    });
});
