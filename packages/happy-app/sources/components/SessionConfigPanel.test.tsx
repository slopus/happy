vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-native-svg', () => ({ SvgXml: 'SvgXml', default: 'Svg', Path: 'Path', Rect: 'Rect', Circle: 'Circle' }));
import * as React from 'react';
import { act } from 'react';
import { Platform } from 'react-native';
import { appThemes } from '@/themePacks';
import { clearCodexModelCatalogCache } from '@/sync/codexModelCatalogPersistence';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    openSettingsRoute: vi.fn(),
    browseDirectory: vi.fn(),
    confirm: vi.fn(),
    readClaudeModels: vi.fn(),
    readAntigravityModels: vi.fn(),
    readCodexModels: vi.fn(),
    magpieCatalog: null as any,
    discoverMagpie: false,
    discoverCodex: false,
    listWorktrees: vi.fn().mockResolvedValue([]),
    modelTriggerFocus: vi.fn(),
    pickerCloseFocus: vi.fn(),
    setEffortLevel: vi.fn(),
    setFastMode: vi.fn(),
    setModelMode: vi.fn(),
    setPermissionMode: vi.fn(),
    setPath: vi.fn(),
    setSessionType: vi.fn(),
    setWorktreeKey: vi.fn(),
    viewport: { width: 390, height: 900 },
    codexAccounts: { loading: false, error: null as string | null, bindings: [] as Array<{ machineId: string; profileId: string | null }> },
    sessionsOverride: null as unknown[] | null,
    cliAvailability: { codex: true } as Record<string, boolean>,
    draftStore: null as any,
    configuredAgents: { mac: ['codex', 'claude'], 'other-mac': ['codex'] } as Record<string, string[]>,
    agentDefaultOverrides: {} as Record<string, { permissionMode?: string; modelMode?: string; effortLevel?: string }>,
}));

vi.mock('./DesktopSettingsModal', () => ({ useDesktopSettingsModal: () => ({ openRoute: mocks.openSettingsRoute }) }));
vi.mock('@/modal', () => ({ Modal: { confirm: mocks.confirm } }));

vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({top:0,bottom:0,left:0,right:0}) }));

vi.mock('@/hooks/useMagpieModelCatalog', () => ({ useMagpieModelCatalog: () => ({ catalog: mocks.magpieCatalog, refresh: async () => {} }) }));

vi.mock('@/hooks/useCodexAccounts', () => ({ useCodexAccounts: () => mocks.codexAccounts }));

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const Pressable = ReactModule.forwardRef<any, any>(({ children, ...props }, ref) => {
        const node = ReactModule.useMemo(() => {
            const HTMLElementClass = globalThis.HTMLElement as unknown as new () => object;
            return Object.assign(new HTMLElementClass(), {
                focus: props.testID === 'session-config-picker-close'
                    ? mocks.pickerCloseFocus
                    : props.testID === 'session-config-model-trigger'
                        ? mocks.modelTriggerFocus
                        : vi.fn(),
                isConnected: true,
                measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => {
                    callback(40, 700, 120, 32);
                },
            });
        }, [props.testID]);
        ReactModule.useImperativeHandle(ref, () => node);
        return ReactModule.createElement(
            'Pressable',
            props,
            typeof children === 'function' ? children({ pressed: false }) : children,
        );
    });
    const Modal = ({ visible, children, ...props }: any) => visible
        ? ReactModule.createElement('Modal', props, children)
        : null;

    return {
        Animated: { Value: class { setValue() {} interpolate() { return 1; } }, View: 'AnimatedView', loop: () => ({ start() {}, stop() {} }), sequence: () => ({}), timing: () => ({}) },
        Easing: { linear: () => ({}) },
        ActivityIndicator: 'ActivityIndicator',
        Image: 'Image',
        KeyboardAvoidingView: 'KeyboardAvoidingView',
        Keyboard: { addListener: () => ({ remove() {} }) },
        LayoutAnimation: { configureNext: vi.fn(), Presets: { easeInEaseOut: {} } },
        Modal,
        Platform: { OS: 'web', select: (options: any) => options.web ?? options.default },
        Pressable,
        ScrollView: 'ScrollView',
        Text: 'Text',
        TextInput: 'TextInput',
        View: 'View',
        useWindowDimensions: () => mocks.viewport,
    };
});
vi.mock('expo-glass-effect', () => ({ GlassView: 'GlassView' }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
    MaterialCommunityIcons: 'MaterialCommunityIcons',
    Octicons: 'Octicons',
}));
vi.mock('@/components/haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/sync/storage', () => {
    const machines = [{
        id: 'mac',
        active: true,
        activeAt: Date.now(),
        metadata: {
            displayName: 'Mac mini',
            homeDir: '/Users/test',
            cliAvailability: mocks.cliAvailability,
            get magpieModelCatalog() { return mocks.discoverMagpie ? 1 : undefined; },
            get codexModelCatalog() { return mocks.discoverCodex ? 1 : undefined; },
        },
    }, {
        id: 'other-mac',
        active: true,
        activeAt: Date.now(),
        metadata: {
            displayName: 'Other Mac',
            homeDir: '/Users/other',
            cliAvailability: { codex: true },
            get codexModelCatalog() { return mocks.discoverCodex ? 1 : undefined; },
        },
    }];
    const sessions: unknown[] = [{
        id: 'session-1',
        activeAt: 1,
        metadata: {
            flavor: 'codex',
            machineId: 'mac',
            currentModelCode: 'gpt-5.6-sol',
            models: [
                { code: 'gpt-5.6-sol', value: 'gpt-5.6-sol', serviceTiers: [{ id: 'priority', name: 'priority' }] },
                { code: 'gpt-5.6-terra', value: 'gpt-5.6-terra', serviceTiers: [{ id: 'priority', name: 'priority' }] },
            ],
        },
    }];
    const settings = {};
    return {
        useAllMachines: () => machines,
        useLocalSetting: () => null,
        useSessions: () => mocks.sessionsOverride ?? sessions,
        useSetting: (name: string) => name === 'codingAgentMachines' ? mocks.configuredAgents
            : name === 'agentDefaultOverrides' ? mocks.agentDefaultOverrides : settings,
    };
});
vi.mock('@/hooks/useNewSessionDraft', async () => {
    const { create } = await import('zustand');
    const { resolveAgentDefaultConfig } = await import('@/sync/agentDefaults');
    const store = create<any>((set, get) => ({
        input: '', selectedMachineId: 'mac', selectedPath: '~/happy', agentType: 'codex',
        permissionMode: 'yolo', modelMode: 'gpt-5.6-sol', effortLevel: 'high', fastMode: false,
        modelSelection: { agent: 'codex', defaultValue: 'default' },
        effortSelection: { agent: 'codex', defaultValue: 'medium' },
        sessionType: 'simple', worktreeKey: null,
        setMachineId: (selectedMachineId: string) => set({ selectedMachineId }),
        setPath: mocks.setPath,
        setAgentType: (agentType: string) => {
            if (agentType !== get().agentType) set({ agentType, useMagpie: undefined, permissionSelection: undefined, modelSelection: undefined, effortSelection: undefined });
        },
        setPermissionMode: (permissionMode: string) => {
            mocks.setPermissionMode(permissionMode);
            const agent = get().agentType;
            set({ permissionMode, permissionSelection: agent === 'antigravity' ? { agent, defaultValue: resolveAgentDefaultConfig(mocks.agentDefaultOverrides, agent).permissionMode } : undefined });
        },
        setModelMode: (modelMode: string, useMagpie?: boolean) => {
            mocks.setModelMode(modelMode);
            const agent = get().agentType;
            const defaults = resolveAgentDefaultConfig(mocks.agentDefaultOverrides, agent);
            set({ modelMode, useMagpie, modelSelection: { agent, defaultValue: defaults.modelMode } });
        },
        setEffortLevel: (effortLevel: string | null) => {
            mocks.setEffortLevel(effortLevel);
            const agent = get().agentType;
            const defaults = resolveAgentDefaultConfig(mocks.agentDefaultOverrides, agent);
            set({ effortLevel, effortSelection: { agent, defaultValue: defaults.effortLevel } });
        },
        reconcileCodexDefaults: () => {
            const state = get();
            if (state.agentType !== 'codex') return;
            const defaults = resolveAgentDefaultConfig(mocks.agentDefaultOverrides, 'codex');
            const patch: Record<string, unknown> = {};
            if (state.modelSelection && (state.modelSelection.agent !== 'codex'
                || state.modelSelection.defaultValue !== defaults.modelMode)) {
                patch.modelSelection = undefined;
                patch.modelMode = 'default';
            }
            if (state.effortSelection && (state.effortSelection.agent !== 'codex'
                || state.effortSelection.defaultValue !== defaults.effortLevel)) {
                patch.effortSelection = undefined;
                patch.effortLevel = null;
            }
            if (Object.keys(patch).length > 0) set(patch);
        },
        setFastMode: (fastMode: boolean) => { mocks.setFastMode(fastMode); set({ fastMode }); },
        setSessionType: mocks.setSessionType, setWorktreeKey: mocks.setWorktreeKey,
    }));
    mocks.draftStore = store;
    return { useNewSessionDraft: store };
});
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => true }));
vi.mock('@/utils/worktree', () => ({ listWorktrees: mocks.listWorktrees }));
vi.mock('@/sync/ops', () => ({ machineBrowseDirectory: mocks.browseDirectory, machineGetClaudeModelCatalog: mocks.readClaudeModels, machineGetAntigravityModelCatalog: mocks.readAntigravityModels, machineGetCodexModelCatalog: mocks.readCodexModels }));
vi.mock('@/utils/pathUtils', () => ({ resolveAbsolutePath: (path: string) => path }));
vi.mock('@/utils/sessionUtils', () => ({
    formatLastSeen: () => 'now',
    formatPathRelativeToHome: (path: string) => path,
}));
vi.mock('@/utils/platform', () => ({ isRunningOnMac: () => false }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    const theme = appThemes.ginghamDark;
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => factory(theme),
        },
        useUnistyles: () => ({ theme }),
    };
});

let SessionConfigPanel: typeof import('./SessionConfigPanel').SessionConfigPanel;
let PathPickerContent: typeof import('./SessionConfigPanel').PathPickerContent;
let SessionComposerDirectorySelector: typeof import('./SessionComposerDirectorySelector').SessionComposerDirectorySelector;
let restoreModuleLoad: (() => void) | null = null;

beforeAll(async () => {
    vi.stubGlobal('HTMLElement', class MockHTMLElement {});
    vi.stubGlobal('window', {
        addEventListener: vi.fn(),
        cancelAnimationFrame: vi.fn(),
        removeEventListener: vi.fn(),
        requestAnimationFrame: (callback: FrameRequestCallback) => {
            callback(0);
            return 1;
        },
    });
    const NodeModule = (await import('node:module')).default as any;
    const originalLoad = NodeModule._load;
    NodeModule._load = function load(request: string, ...args: unknown[]) {
        if (request.startsWith('@/assets/images/icon-') || request === '@/assets/images/paws-mascot.png') return {};
        return originalLoad.call(this, request, ...args);
    };
    restoreModuleLoad = () => { NodeModule._load = originalLoad; };
    ({ SessionConfigPanel, PathPickerContent } = await import('./SessionConfigPanel'));
    ({ SessionComposerDirectorySelector } = await import('./SessionComposerDirectorySelector'));
});

afterAll(() => {
    restoreModuleLoad?.();
    vi.unstubAllGlobals();
});

describe('SessionConfigPanel composer layout', () => {
    let renderer: any;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        (Platform as { OS: string }).OS = 'web';
        mocks.viewport.width = 1440;
        mocks.viewport.height = 900;
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.readClaudeModels.mockReset().mockRejectedValue(new Error('Old runtime'));
        mocks.readAntigravityModels.mockReset().mockRejectedValue(new Error('Old runtime'));
        mocks.readCodexModels.mockReset().mockRejectedValue(new Error('Old runtime'));
        clearCodexModelCatalogCache();
        mocks.codexAccounts = { loading: false, error: null, bindings: [] };
        mocks.sessionsOverride = null;
        mocks.magpieCatalog = null;
        mocks.discoverMagpie = false;
        mocks.discoverCodex = false;
        for (const key of Object.keys(mocks.cliAvailability)) delete mocks.cliAvailability[key];
        mocks.cliAvailability.codex = true;
        mocks.configuredAgents = { mac: ['codex', 'claude'], 'other-mac': ['codex'] };
        mocks.agentDefaultOverrides = {};
        mocks.draftStore.setState({ useMagpie: undefined, modelSelection: { agent: 'codex', defaultValue: 'default' },
            effortSelection: { agent: 'codex', defaultValue: 'medium' }, input: '', selectedMachineId: 'mac', selectedPath: '~/happy', agentType: 'codex', permissionMode: 'yolo', modelMode: 'gpt-5.6-sol', effortLevel: 'high', fastMode: false, sessionType: 'simple', worktreeKey: null });
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        (Platform as { OS: string }).OS = 'web';
        if (renderer) act(() => renderer.unmount());
        renderer = undefined;
        consoleErrorSpy.mockRestore();
        vi.useRealTimers();
    });

    it('discovers Antigravity on first use and preserves explicit choices while the catalog is pending or fails', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.sessionsOverride = [];
        let reject!: (error: Error) => void;
        mocks.readAntigravityModels.mockReturnValue(
            new Promise((_resolve, fail) => {
                reject = fail;
            }),
        );
        mocks.draftStore.setState({
            selectedPath: '/Users/test/happy',
            agentType: 'antigravity',
            modelMode: 'neon',
            effortLevel: 'xhigh',
            permissionMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        expect(mocks.readAntigravityModels).toHaveBeenCalledWith('mac', '/Users/test/happy');
        expect(mocks.draftStore.getState()).toMatchObject({ modelMode: 'neon', effortLevel: 'xhigh' });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'neon', effortKey: 'xhigh' });
        await act(async () => {
            reject(new Error('offline'));
        });
        expect(mocks.draftStore.getState()).toMatchObject({ modelMode: 'neon', effortLevel: 'xhigh' });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-refresh-error' }).length).toBeGreaterThan(0);
    });

    it('blocks a confirmed removed Antigravity model until the user selects an available model', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.sessionsOverride = [];
        mocks.readAntigravityModels.mockResolvedValue({
            source: 'antigravity-native',
            observedAt: 1,
            currentModelCode: 'argon',
            models: [{ code: 'argon', value: 'Argon', supportedEffortLevels: ['high'] }],
        });
        mocks.draftStore.setState({
            agentType: 'antigravity',
            modelMode: 'removed',
            effortLevel: 'high',
            permissionMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        expect(mocks.draftStore.getState().modelMode).toBe('removed');
        expect(ref.current.getSelection()).toMatchObject({ modelUnavailable: true, modelKey: 'removed' });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-antigravity::argon' }).props.onPress());
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'argon', effortKey: 'high' });
        expect(ref.current.getSelection().modelUnavailable).toBeUndefined();
    });

    it('starts an Antigravity selection with its own native model instead of carrying a Codex model and effort', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['codex', 'antigravity'];
        mocks.readAntigravityModels.mockResolvedValue({
            source: 'antigravity-native',
            observedAt: 1,
            currentModelCode: 'neon',
            models: [{ code: 'neon', value: 'Neon', supportedEffortLevels: ['high'] }],
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-agent-cycle' }).props.onPress();
        });
        expect(mocks.draftStore.getState()).toMatchObject({ agentType: 'antigravity', effortLevel: null });
        expect(ref.current.getSelection().modelKey).toBe('neon');
        expect(ref.current.getSelection().modelUnavailable).toBeUndefined();
    });

    it.each([
        { supportedEffortLevels: undefined },
        { supportedEffortLevels: [] },
        { supportedEffortLevels: ['low', 'high'] },
    ])(
        'clears previous-model effort on an explicit Antigravity model change when the target range is %j',
        async ({ supportedEffortLevels }) => {
            mocks.cliAvailability.antigravity = true;
            mocks.configuredAgents.mac = ['antigravity'];
            mocks.sessionsOverride = [];
            mocks.readAntigravityModels.mockResolvedValue({
                source: 'antigravity-native',
                observedAt: 1,
                currentModelCode: 'neon',
                thoughtLevels: [{ code: 'xhigh', value: 'Extra' }],
                models: [
                    { code: 'neon', value: 'Neon', supportedEffortLevels: ['xhigh'] },
                    { code: 'other', value: 'Other', supportedEffortLevels },
                ],
            });
            mocks.draftStore.setState({
                agentType: 'antigravity',
                modelMode: 'neon',
                effortLevel: 'xhigh',
                permissionMode: 'default',
                modelSelection: undefined,
                effortSelection: undefined,
            });
            const ref = React.createRef<any>();
            await act(async () => {
                renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
            });
            act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
            act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
            act(() => renderer.root.findByProps({ testID: 'session-composer-model-antigravity::other' }).props.onPress());
            expect(mocks.draftStore.getState().effortLevel).toBeNull();
            expect(ref.current.getSelection()).toMatchObject({ modelKey: 'other', effortKey: null });
            expect(ref.current.getSelection().modelUnavailable).toBeUndefined();
        },
    );

    it.each([
        { draft: 'xhigh', levels: ['high'], blocked: false },
        { draft: 'low', levels: ['low'], blocked: true },
    ])(
        'validates the resolved Antigravity effort after a configured default changes: %j',
        async ({ draft, levels, blocked }) => {
            mocks.cliAvailability.antigravity = true;
            mocks.configuredAgents.mac = ['antigravity'];
            mocks.sessionsOverride = [];
            mocks.agentDefaultOverrides = { antigravity: { effortLevel: 'high' } };
            mocks.readAntigravityModels.mockResolvedValue({
                source: 'antigravity-native',
                observedAt: 1,
                currentModelCode: 'neon',
                models: [{ code: 'neon', value: 'Neon', supportedEffortLevels: levels }],
            });
            mocks.draftStore.setState({
                agentType: 'antigravity',
                modelMode: 'neon',
                effortLevel: draft,
                permissionMode: 'default',
                effortSelection: { agent: 'antigravity', defaultValue: draft },
            });
            const ref = React.createRef<any>();
            await act(async () => {
                renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
            });
            expect(ref.current.getSelection().effortKey).toBe('high');
            expect(ref.current.getSelection().modelUnavailable).toBe(blocked ? true : undefined);
        },
    );

    it('shows a confirmed empty Antigravity catalog without offering a fake default', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.sessionsOverride = [];
        mocks.readAntigravityModels.mockResolvedValue({ source: 'antigravity-native', observedAt: 1, models: [] });
        mocks.draftStore.setState({
            agentType: 'antigravity',
            modelMode: 'default',
            effortLevel: null,
            permissionMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        expect(ref.current.getSelection().modelUnavailable).toBe(true);
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-antigravity::default' })).toHaveLength(0);
        expect(
            renderer.root.findAllByType('Text').some((node: any) => node.props.children === 'composerContext.empty'),
        ).toBe(true);
        expect(renderer.root.findByProps({ testID: 'session-composer-refresh-models' })).toBeDefined();
    });

    it.each([
        { range: [] as string[], expectedEffort: null },
        { range: ['high'], expectedEffort: null },
        { range: ['xhigh'], expectedEffort: 'xhigh' },
    ])('recovers an unsupported effort by reselecting the sole current model: %j', async ({ range, expectedEffort }) => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.sessionsOverride = [];
        mocks.readAntigravityModels.mockResolvedValue({
            source: 'antigravity-native',
            observedAt: 1,
            currentModelCode: 'neon',
            thoughtLevels: range.map((code) => ({ code, value: code })),
            models: [{ code: 'neon', value: 'Neon', supportedEffortLevels: range }],
        });
        mocks.draftStore.setState({
            agentType: 'antigravity',
            modelMode: 'neon',
            effortLevel: 'xhigh',
            permissionMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        expect(ref.current.getSelection().modelUnavailable).toBe(range.includes('xhigh') ? undefined : true);
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-antigravity::neon' }).props.onPress());
        expect(mocks.draftStore.getState().effortLevel).toBe(expectedEffort);
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'neon', effortKey: expectedEffort });
        expect(ref.current.getSelection().modelUnavailable).toBeUndefined();
    });

    it('offers same-machine Antigravity history immediately while automatic launch follows the active directory', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['codex', 'antigravity'];
        mocks.sessionsOverride = [
            {
                id: 'old-agy',
                activeAt: 1,
                metadata: {
                    machineId: 'mac',
                    flavor: 'antigravity',
                    path: '/a',
                    currentModelCode: 'neon',
                    models: [{ code: 'neon', value: 'Neon' }],
                },
            },
        ];
        mocks.draftStore.setState({ selectedPath: '/b' });
        let resolve!: (catalog: any) => void;
        mocks.readAntigravityModels.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            }),
        );
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-agent-cycle' }).props.onPress();
        });
        expect(mocks.readAntigravityModels).toHaveBeenCalledWith('mac', '/b');
        expect(renderer.root.findAll((node: any) => node.props.modelOptions?.some((model: any) => model.key === 'antigravity::neon')).length > 0).toBe(true);
        expect(mocks.draftStore.getState().modelMode).toBe('default');
        expect(ref.current.getSelection().modelKey).toBeUndefined();
        await act(async () => {
            resolve({
                source: 'antigravity-native',
                observedAt: 2,
                currentModelCode: 'argon',
                models: [
                    { code: 'neon', value: 'Neon' },
                    { code: 'argon', value: 'Argon' },
                ],
            });
        });
        expect(mocks.draftStore.getState().modelMode).toBe('default');
        expect(ref.current.getSelection().modelKey).toBe('argon');
        expect(ref.current.getSelection().modelUnavailable).toBeUndefined();
    });

    it('dismisses sidebar pickers outside while allowing the current trigger to toggle closed', async () => {
        const listeners = new Map<string, (event: any) => void>();
        const ElementClass = globalThis.HTMLElement as any;
        ElementClass.prototype.contains = function(target: unknown) { return this === target; };
        vi.stubGlobal('Node', ElementClass);
        vi.stubGlobal('document', {
            addEventListener: (name: string, listener: any) => listeners.set(name, listener),
            removeEventListener: (name: string) => listeners.delete(name),
        });
        try {
            await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="sidebar" collapsible={false} />); });
            const trigger = Object.assign(new ElementClass(), { contains: (target: any) => target === trigger });
            const findTrigger = () => renderer.root.findByProps({ testID: 'session-config-path-trigger' });
            act(() => findTrigger().props.onPress({ currentTarget: trigger }));
            expect(renderer.root.findAllByProps({ testID: 'session-config-inline-picker-path' })).toHaveLength(1);
            act(() => listeners.get('pointerdown')?.({ button: 0, target: trigger }));
            expect(renderer.root.findAllByProps({ testID: 'session-config-inline-picker-path' })).toHaveLength(1);
            act(() => findTrigger().props.onPress({ currentTarget: trigger }));
            expect(renderer.root.findAllByProps({ testID: 'session-config-inline-picker-path' })).toHaveLength(0);
            act(() => findTrigger().props.onPress({ currentTarget: trigger }));
            act(() => listeners.get('pointerdown')?.({ button: 0, target: new ElementClass() }));
            expect(renderer.root.findAllByProps({ testID: 'session-config-inline-picker-path' })).toHaveLength(0);
        } finally {
            if (renderer) act(() => renderer.unmount()); renderer = undefined;
            delete ElementClass.prototype.contains;
            vi.stubGlobal('document', undefined); vi.stubGlobal('Node', undefined);
        }
    });

    it('keeps agent settings out of the model popup while retaining direct agent selection', async () => {
        mocks.cliAvailability.claude = true;
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="composer" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-agent-manage' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-agent-menu' })).toHaveLength(0);
        await act(async () => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'session-composer-agent-menu' })).toBeDefined();
        expect(mocks.openSettingsRoute).not.toHaveBeenCalled();
    });

    it('shows configuration instead of a disabled model picker when no agents are enabled', async () => {
        mocks.configuredAgents = { mac: [] };
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="composer" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-configure-agents' }).props.onPress());
        expect(mocks.openSettingsRoute).toHaveBeenCalledWith('/settings/coding-agents', { machineId: 'mac' });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-mode-selector' })).toHaveLength(0);
    });

    it('uses the actual worktree and keeps CLI automatic as an explicit send choice', async () => {
        mocks.cliAvailability.claude = true;
        mocks.draftStore.setState({ agentType: 'claude', modelMode: 'sonnet', selectedPath: '/parent', worktreeKey: '/parent--task' });
        mocks.readClaudeModels.mockResolvedValue({ source: 'claude-native', observedAt: 1, models: [
            { code: 'default', value: 'CLI automatic' }, { code: 'opus', value: 'Live Opus' }, { code: 'sonnet', value: 'Live Sonnet' },
        ] });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        expect(mocks.readClaudeModels).toHaveBeenCalledWith('mac', '/parent--task');
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => { renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress(); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-claude::default' }).props.onPress());
        expect(ref.current.getSelection().modelKey).toBeUndefined();
    });

    it('retains a verified explicit choice only on its original connection when a catalog removes it', async () => {
        mocks.cliAvailability.claude = true;
        mocks.draftStore.setState({ agentType: 'claude', modelMode: 'vendor/custom', selectedPath: '/one' });
        mocks.readClaudeModels.mockResolvedValueOnce({ source: 'claude-native', observedAt: 1, models: [{ code: 'vendor/custom', value: 'Custom' }] })
            .mockResolvedValue({ source: 'claude-native', observedAt: 2, models: [{ code: 'opus', value: 'Live Opus' }] });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => { renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress(); });
        expect(ref.current.getSelection().modelKey).toBe('vendor/custom');
        await act(async () => { mocks.draftStore.setState({ selectedPath: '/two' }); });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-claude::vendor/custom' })).toHaveLength(0);
        expect(ref.current.getSelection().modelKey).toBe('opus');
        expect(ref.current.getSelection().modelUnavailable).toBe(true);
    });

    it('discovers native Claude models without an earlier session and refreshes the displayed catalog', async () => {
        mocks.cliAvailability.claude = true;
        mocks.draftStore.setState({ agentType: 'claude', modelMode: 'opus', selectedPath: '/Users/test/happy' });
        mocks.readClaudeModels.mockResolvedValueOnce({ source: 'claude-native', observedAt: 1, models: [
            { code: 'opus', value: 'Live Opus', supportedEffortLevels: ['medium'] },
        ] }).mockResolvedValueOnce({ source: 'claude-native', observedAt: 2, models: [
            { code: 'opus', value: 'New Opus', supportedEffortLevels: ['medium'] },
            { code: 'vendor/future', value: 'Future model', supportedEffortLevels: ['high'] },
        ] });
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="composer" collapsible={false} />); });
        expect(mocks.readClaudeModels).toHaveBeenCalledWith('mac', '/Users/test/happy');
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => { renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress(); });
        expect(renderer.root.findByProps({ testID: 'session-composer-model-claude::vendor/future' }).props.accessibilityLabel).toBe('Future model');
        expect(renderer.root.findByProps({ testID: 'session-composer-model-claude::opus' }).props.accessibilityLabel).toBe('New Opus');
    });

    it('selects available coding agents directly, scopes models, and updates live send settings', async () => {
        mocks.cliAvailability.claude = true;
        mocks.cliAvailability.gemini = false;
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        const modelList = () => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
        const agentMenu = () => renderer.root.findByProps({ testID: 'session-composer-agent-menu' });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-effort-reset' })).toHaveLength(0);
        await act(async () => modelList());
        expect(agentMenu().props.accessibilityHint).toBe('Codex');
        act(() => agentMenu().props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-agent-gemini' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-composer-agent-claude' }).props.onPress());
        expect(mocks.draftStore.getState().agentType).toBe('claude');
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'opus', effortKey: 'high', fastMode: false });
        await act(async () => modelList());
        expect(agentMenu().props.accessibilityHint).toBe('Claude Code');
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-5.6-sol' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-claude::sonnet' }).props.onPress());
        expect(mocks.draftStore.getState().agentType).toBe('claude');
        expect(ref.current.getSelection().modelKey).toBe('sonnet');
        await act(async () => modelList());
        act(() => agentMenu().props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-agent-codex' }).props.onPress());
        expect(mocks.draftStore.getState().agentType).toBe('codex');
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-sol');
        await act(async () => modelList());
        expect(agentMenu().props.accessibilityHint).toBe('Codex');
    });

    it('round trips a picked Magpie model and effort instead of inheriting the previous Codex session', async () => {
        mocks.discoverMagpie = true;
        mocks.cliAvailability.claude = true;
        const stale = 'deepseek/DeepSeek-V4.1-Flash';
        const astra = 'gpt-6.3-astra';
        mocks.sessionsOverride = [{ id: 'old', createdAt: 1, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: stale, models: [{ code: stale, value: 'DeepSeek' }],
        } }];
        mocks.magpieCatalog = { modelsUpdatedAt: 1, models: [
            { code: stale, value: 'DeepSeek', supportedEffortLevels: ['low'] },
            { code: astra, value: 'Astra', isDefault: true, supportedEffortLevels: ['low', 'high'] },
        ] };
        mocks.draftStore.setState({ modelMode: astra, useMagpie: true, effortLevel: 'high' });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        const press = (id: string) => renderer.root.findByProps({ testID: 'session-composer-' + id }).props.onPress();
        await act(async () => press('mode-trigger'));
        const change = async (target: string) => {
            await act(async () => press('open-models'));
            act(() => press('agent-menu'));
            await act(async () => press('agent-' + target));
        };
        await change('claude');
        await change('codex');
        expect(ref.current.getSelection()).toMatchObject({ modelKey: astra, magpieModel: astra, effortKey: 'high' });
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.accessibilityLabel).not.toContain('DeepSeek');
        await change('claude');
        mocks.codexAccounts.bindings = [{ machineId: 'mac', profileId: 'managed' }];
        await act(async () => { renderer.update(<SessionConfigPanel ref={ref} layout="composer" />); });
        await act(async () => press('mode-trigger'));
        await change('codex');
        expect(ref.current.getSelection().magpieModel).toBeUndefined();
        expect(ref.current.getSelection().expectedCodexAccountProfileId).toBe('managed');
    });

    it('uses the live unbound catalog default, never a historical Magpie alias', async () => {
        mocks.discoverMagpie = true;
        mocks.draftStore.setState({ modelMode: 'default', modelSelection: undefined, effortSelection: undefined });
        const stale = 'deepseek/DeepSeek-V4.1-Flash';
        mocks.sessionsOverride = [{ id: 'old', createdAt: 1, metadata: { machineId: 'mac', flavor: 'codex',
            currentModelCode: stale, models: [{ code: stale, value: 'DeepSeek' }] } }];
        mocks.magpieCatalog = { modelsUpdatedAt: 2, models: [
            { code: stale, value: 'DeepSeek' },
            { code: 'gpt-6.3-astra', value: 'Astra', isDefault: true, supportedEffortLevels: ['medium'] },
        ] };
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-6.3-astra', effortKey: 'medium' });
        expect(mocks.draftStore.getState().modelSelection).toBeUndefined();
    });

    it('preserves a Magpie model shared by two agents without changing agent from model selection', async () => {
        mocks.discoverMagpie = true;
        mocks.magpieCatalog = { modelsUpdatedAt: 1, models: [{ code: 'foreign-gateway', value: 'Foreign Gateway' }] };
        mocks.cliAvailability.claude = true;
        mocks.readClaudeModels.mockResolvedValue({ source: 'claude-native', observedAt: 1,
            models: [{ code: 'gpt-5.6-sol', value: 'Magpie GPT' }, { code: 'opus', value: 'Opus' }] });
        mocks.sessionsOverride = [{ id: 'claude-session', activeAt: 2, metadata: {
            flavor: 'claude', machineId: 'mac', currentModelCode: 'gpt-5.6-sol',
            models: [{ code: 'gpt-5.6-sol', value: 'Magpie GPT' }, { code: 'opus', value: 'Opus' }],
        } }];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-agent-menu' }).props.onPress());
        await act(async () => { renderer.root.findByProps({ testID: 'session-composer-agent-claude' }).props.onPress(); });
        expect(mocks.draftStore.getState().agentType).toBe('claude');
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-sol');
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-magpie::foreign-gateway' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-claude::gpt-5.6-sol' }).props.onPress());
        expect(mocks.draftStore.getState().agentType).toBe('claude');
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-sol');
    });

    it('opens one grouped list and retains the Magpie route and model during a directory change', async () => {
        mocks.discoverMagpie = true;
        mocks.codexAccounts.bindings = [{ machineId: 'mac', profileId: 'managed' }];
        mocks.sessionsOverride = [{ id: 'managed', activeAt: 10, metadata: { machineId: 'mac', flavor: 'codex',
            codexAccountProfileId: 'managed', models: [{ code: 'gpt-5.6-sol', value: 'GPT-5.6 Sol' }] } }];
        const gateway = { code: 'openrouter/google/gemini-4-argon', value: 'Gemini 4 Argon', supportedEffortLevels: ['high'], serviceTiers: [] };
        mocks.magpieCatalog = { models: [gateway], modelsUpdatedAt: 1 };
        const ref = React.createRef<any>();
        const tree = () => <SessionConfigPanel ref={ref} layout="composer" />;
        await act(async () => { renderer = TestRenderer.create(tree()); });
        await act(async () => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-search' })).toHaveLength(0);
        await act(async () => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'session-composer-model-group-GPT' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'session-composer-model-group-Gemini' })).toBeDefined();
        act(() => renderer.root.findByProps({ testID: `session-composer-model-magpie::${gateway.code}` }).props.onPress());
        expect(ref.current.getSelection()).toMatchObject({ modelKey: gateway.code, magpieModel: gateway.code, effortKey: 'high', expectedCodexAccountProfileId: null });
        mocks.magpieCatalog = null;
        await act(async () => { renderer.update(tree()); });
        expect(ref.current.getSelection()).toMatchObject({ modelUnavailable: true, modelKey: gateway.code });
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.accessibilityLabel).toContain(gateway.code);
        expect(mocks.draftStore.getState().modelMode).toBe(gateway.code);
    });

    it('keeps the selected model identity when the connection catalog is reordered', async () => {
        const models = [
            { code: 'gpt-5.6-sol', value: 'Sol' },
            { code: 'gpt-5.6-terra', value: 'Terra' },
        ];
        mocks.sessionsOverride = [{ id: 'native', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', models,
        } }];
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::default' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-codex::gpt-5.6-terra' }).props.onPress());
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-terra');
        mocks.sessionsOverride = [{ id: 'native', activeAt: 21, metadata: {
            machineId: 'mac', flavor: 'codex', models: [...models].reverse(),
        } }];
        act(() => renderer.update(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />));
        // Persisted user intent and the visible selection must keep the model code
        // rather than following its old array position.
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-terra');
    });

    it.each(['low', 'high', 'xhigh', 'max'])('preserves %s effort while the Codex connection catalog hydrates', async (effort) => {
        mocks.draftStore.setState({ effortLevel: effort });
        mocks.sessionsOverride = [];
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />);
        });
        expect(mocks.draftStore.getState().effortLevel).toBe(effort);
        expect(ref.current.getSelection().effortKey).toBeNull();
        mocks.sessionsOverride = [{ id: 'hydrated', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: 'gpt-5.6-sol',
            models: [{ code: 'gpt-5.6-sol', value: 'Sol' }],
            thoughtLevels: ['low', 'medium', 'high', 'xhigh', 'max'].map(code => ({ code, value: code })),
        } }];
        await act(async () => renderer.update(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />));
        expect(ref.current.getSelection().effortKey).toBe(effort);
    });

    it('ignores legacy Codex model and effort values without user-selection snapshots', async () => {
        mocks.agentDefaultOverrides = { codex: { modelMode: 'gpt-6-astra', effortLevel: 'ultra' } };
        mocks.draftStore.setState({ modelMode: 'gpt-5.6-sol', effortLevel: 'high',
            modelSelection: undefined, effortSelection: undefined });
        mocks.sessionsOverride = [{ id: 'catalog', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: 'gpt-6-astra',
            models: [{ code: 'gpt-5.6-sol', value: 'Sol' }, { code: 'gpt-6-astra', value: 'Astra' }],
            thoughtLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(code => ({ code, value: code })),
        } }];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-6-astra', effortKey: 'ultra' });
        expect(mocks.draftStore.getState()).toMatchObject({ modelMode: 'gpt-5.6-sol', effortLevel: 'high' });
        expect(mocks.draftStore.getState().modelSelection).toBeUndefined();
        expect(mocks.draftStore.getState().effortSelection).toBeUndefined();
        expect(mocks.setModelMode).not.toHaveBeenCalled();
        expect(mocks.setEffortLevel).not.toHaveBeenCalled();
    });

    it('follows changed defaults at send time and preserves fresh user picks across remounts', async () => {
        mocks.sessionsOverride = [{ id: 'catalog', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: 'gpt-6-astra',
            models: [{ code: 'gpt-5.6-sol', value: 'Sol' }, { code: 'gpt-6-astra', value: 'Astra' }],
            thoughtLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(code => ({ code, value: code })),
        } }];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-5.6-sol', effortKey: 'high' });

        mocks.agentDefaultOverrides = { codex: { modelMode: 'gpt-6-astra', effortLevel: 'ultra' } };
        await act(async () => renderer.update(<SessionConfigPanel ref={ref} layout="composer" />));
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-6-astra', effortKey: 'ultra' });
        expect(mocks.setModelMode).not.toHaveBeenCalled();
        expect(mocks.setEffortLevel).not.toHaveBeenCalled();

        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-codex::gpt-5.6-sol' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-effort-low' }).props.onPress());
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-5.6-sol', effortKey: 'low' });
        expect(mocks.draftStore.getState()).toMatchObject({
            modelSelection: { agent: 'codex', defaultValue: 'gpt-6-astra' },
            effortSelection: { agent: 'codex', defaultValue: 'ultra' },
        });
        expect(mocks.setModelMode).toHaveBeenCalledTimes(1);
        expect(mocks.setEffortLevel).toHaveBeenCalledTimes(1);
        await act(async () => renderer.unmount());
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-5.6-sol', effortKey: 'low' });

        // A change to only the effort default must not erase the independent model pick.
        mocks.agentDefaultOverrides = { codex: { modelMode: 'gpt-6-astra', effortLevel: 'medium' } };
        await act(async () => renderer.update(<SessionConfigPanel ref={ref} layout="composer" />));
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-5.6-sol', effortKey: 'medium' });
        expect(mocks.setModelMode).toHaveBeenCalledTimes(1);
        expect(mocks.setEffortLevel).toHaveBeenCalledTimes(1);
    });

    it('retains the explicit CLI model reset label and send sentinel after catalog hydration', async () => {
        mocks.draftStore.setState({ modelMode: 'default', effortLevel: 'default' });
        mocks.sessionsOverride = [];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection().modelKey).toBeUndefined();
        mocks.sessionsOverride = [{ id: 'catalog', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: 'gpt-6-astra',
            models: [{ code: 'gpt-5.6-sol', value: 'Sol' }, { code: 'gpt-6-astra', value: 'Astra' }],
            thoughtLevels: ['medium', 'high', 'ultra'].map(code => ({ code, value: code })),
        } }];
        await act(async () => renderer.update(<SessionConfigPanel ref={ref} layout="composer" />));
        expect(ref.current.getSelection().modelKey).toBeUndefined();
        expect(ref.current.getSelection().effortKey).toBe('default');
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.accessibilityLabel)
            .toContain('agentInput.model.cliAutomatic');
        expect(mocks.setModelMode).not.toHaveBeenCalled();
        expect(mocks.setEffortLevel).not.toHaveBeenCalled();
    });

    it('keeps an explicit native effort reset with a concrete selected model', async () => {
        mocks.draftStore.setState({ effortLevel: 'default' });
        mocks.sessionsOverride = [{ id: 'catalog', activeAt: 20, metadata: {
            machineId: 'mac', flavor: 'codex', currentModelCode: 'gpt-5.6-sol',
            models: [{ code: 'gpt-5.6-sol', value: 'Sol' }],
            thoughtLevels: ['low', 'medium', 'high', 'ultra'].map(code => ({ code, value: code })),
        } }];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection()).toMatchObject({ modelKey: 'gpt-5.6-sol', effortKey: 'default' });
        expect(mocks.setModelMode).not.toHaveBeenCalled();
        expect(mocks.setEffortLevel).not.toHaveBeenCalled();
    });

    it('retains an explicit agent launch entry when no model catalog exists', async () => {
        mocks.sessionsOverride = [];
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        const launch = renderer.root.findByProps({ testID: 'session-composer-model-codex::default' });
        expect(launch.props.accessibilityLabel).toContain('agentInput.model.cliAutomatic');
        expect(launch.props.accessibilityLabel).not.toContain('default model');
        act(() => launch.props.onPress());
        expect(mocks.setModelMode).toHaveBeenCalledWith('default');
        expect(ref.current.getSelection().modelKey).toBeUndefined();
        expect(ref.current.getSelection().effortKey).toBeNull();
    });

    it('keeps every editable new-session setting in the composer footer', async () => {
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(
                <SessionConfigPanel ref={ref} layout="composer" collapsible={false} />,
            );
            await Promise.resolve();
        });

        expect(renderer.root.findByProps({ testID: 'new-session-composer-config' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'session-config-machine-trigger' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'session-config-path-trigger' })).toBeDefined();
        expect(renderer.root.findAllByProps({ testID: 'session-config-agent-trigger' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-config-worktree-trigger' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-trigger' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' })).toBeDefined();
        expect(renderer.root.findAllByProps({ testID: 'session-config-model-trigger' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-config-effort-trigger' })).toHaveLength(0);
        expect(mocks.listWorktrees).not.toHaveBeenCalled();
        const controls = renderer.root.findByProps({ testID: 'new-session-composer-config-controls' });
        expect(controls.props.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-model-codex::gpt-5.6-terra' }).props.onPress());
        expect(mocks.setModelMode).toHaveBeenCalledWith('gpt-5.6-terra');
        expect(mocks.setEffortLevel).not.toHaveBeenCalledWith(null);
        expect(ref.current.getSelection().effortKey).toBe('high');
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-terra');
        act(() => renderer.root.findByProps({ testID: 'session-composer-fast-toggle' }).props.onPress());
        expect(ref.current.getSelection().fastMode).toBe(true);
        expect(mocks.setFastMode).toHaveBeenCalledWith(true);
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-picker-scrim' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-option-automatic' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-option-confirm' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-trigger-label' }).props.children).toBe('agentInput.taskPermission.fullAccessShort');
        expect(ref.current.getSelection().permissionKey).toBe('yolo');
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-more' })).toHaveLength(0);


    });

    it('retains a historical automatic new-session draft until the user explicitly chooses a supported mode', async () => {
        mocks.draftStore.setState({ agentType: 'codex', permissionMode: 'safe-yolo' });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        expect(ref.current.getSelection().permissionKey).toBe('safe-yolo');
        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.accessibilityLabel).toContain('agentInput.taskPermission.unavailable');
        act(() => trigger.props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-option-automatic' })).toHaveLength(0);
        expect(mocks.draftStore.getState().permissionMode).toBe('safe-yolo');
        expect(mocks.setPermissionMode).not.toHaveBeenCalled();
    });

    it('resets a source Claude grant when the regular Agent picker creates an agy draft', async () => {
        mocks.agentDefaultOverrides = { antigravity: { permissionMode: 'default' } };
        mocks.cliAvailability.claude = true;
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['claude', 'antigravity'];
        mocks.draftStore.setState({ agentType: 'claude', permissionMode: 'bypassPermissions', modelMode: 'default' });
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="inline" collapsible={false} />); });
        act(() => renderer.root.findByProps({ testID: 'session-config-agent-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ accessibilityLabel: 'Antigravity' }).props.onPress());
        expect(mocks.draftStore.getState().agentType).toBe('antigravity');
        expect(mocks.draftStore.getState().permissionMode).toBe('bypassPermissions');
    });

    it('also resets source permissions when machine availability automatically falls back to agy', async () => {
        mocks.agentDefaultOverrides = { antigravity: { permissionMode: 'default' } };
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.draftStore.setState({ agentType: 'claude', permissionMode: 'bypassPermissions', modelMode: 'default' });
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel layout="inline" collapsible={false} />); });
        expect(mocks.draftStore.getState().agentType).toBe('antigravity');
        expect(mocks.draftStore.getState().permissionMode).toBe('bypassPermissions');
    });

    it('does not expose a removed confirmation picker for a new agy draft', async () => {
        mocks.agentDefaultOverrides = { antigravity: { permissionMode: 'default' } };
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.draftStore.setState({ agentType: 'antigravity', permissionMode: 'default', modelMode: 'default' });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" collapsible={false} />); });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-trigger' })).toHaveLength(0);
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(ref.current.getSelection().permissionKey).toBe('bypassPermissions');
    });

    it('retains full access in the launch receipt and after remount', async () => {
        mocks.cliAvailability.antigravity = true;
        mocks.configuredAgents.mac = ['antigravity'];
        mocks.draftStore.setState({ agentType: 'antigravity', permissionMode: 'default', modelMode: 'default' });
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection().permissionKey).toBe('bypassPermissions');
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-trigger' })).toHaveLength(0);
        expect(ref.current.getSelection().permissionKey).toBe('bypassPermissions');
        act(() => renderer.unmount());
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(ref.current.getSelection().permissionKey).toBe('bypassPermissions');
    });

    it('scopes both the picker and send selection to the machine account binding', async () => {
        mocks.sessionsOverride = [
            { id: 'account', activeAt: 10, metadata: { machineId: 'mac', flavor: 'codex',
                codexAccountProfileId: 'account-a', models: [{ code: 'gpt-5.6-sol', value: 'Sol' }] } },
            { id: 'native', activeAt: 20, metadata: { machineId: 'mac', flavor: 'codex',
                models: [{ code: 'deepseek/DeepSeek-V4.1-Flash', value: 'DeepSeek' }] } },
        ];
        mocks.codexAccounts.bindings = [{ machineId: 'mac', profileId: 'account-a' }];
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::deepseek/DeepSeek-V4.1-Flash' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-5.6-sol' }).length).toBeGreaterThan(0);
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-sol');
        expect(ref.current.getSelection().expectedCodexAccountProfileId).toBe('account-a');

        mocks.codexAccounts.bindings = [];
        await act(async () => { renderer.update(<SessionConfigPanel ref={ref} layout="composer" />); });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-mode-panel' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::deepseek/DeepSeek-V4.1-Flash' }).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-5.6-sol' })).toHaveLength(0);
        expect(ref.current.getSelection().expectedCodexAccountProfileId).toBeNull();
    });

    it.each([
        { loading: true, error: null },
        { loading: false, error: 'network-error' },
    ])('does not offer native models while the binding is unknown: %j', async (status) => {
        mocks.sessionsOverride = [{ id: 'native', activeAt: 20, metadata: { machineId: 'mac', flavor: 'codex',
            models: [{ code: 'deepseek/DeepSeek-V4.1-Flash', value: 'DeepSeek' }] } }];
        mocks.codexAccounts = { ...status, bindings: [] };
        const ref = React.createRef<any>();
        await act(async () => { renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::deepseek/DeepSeek-V4.1-Flash' })).toHaveLength(0);
        expect(ref.current.getSelection().modelKey).toBeUndefined();
        expect(ref.current.getSelection().effortKey).toBeNull();
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-6.1-sol' })).toHaveLength(0);
    });

    it('keeps the current model label when it is the only model but effort is editable', async () => {
        // Exercised through a single-option selector because the provider controls the catalog.
        const { SessionComposerModeSelector } = await import('./SessionComposerModeSelector');
        act(() => { renderer = TestRenderer.create(<SessionComposerModeSelector online
            model={{ key: 'only', name: 'Only model' }} modelOptions={[{ key: 'only', name: 'Only model' }]}
            effort={{ key: 'high', name: 'high' }} effortOptions={[{ key: 'high', name: 'high' }, { key: 'low', name: 'low' }]}
            onModelChange={vi.fn()} onEffortChange={vi.fn()} />); });
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.accessibilityLabel).toContain('Only model');
    });

    it('opens the Android folder browser in a modal and closes it after choosing a folder', async () => {
        (Platform as { OS: string }).OS = 'android';
        mocks.viewport.width = 390;
        mocks.viewport.height = 420;
        mocks.browseDirectory.mockResolvedValue({
            success: true,
            path: '/Users/test/happy',
            home: '/Users/test',
            directories: [{ name: 'app', path: '/Users/test/happy/app', isProjectRoot: false }],
        });
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel layout="composer" collapsible={false} />);
            await Promise.resolve();
        });

        act(() => renderer.root.findByProps({ testID: 'session-config-path-trigger' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'session-config-picker-path' }).props.accessibilityViewIsModal).toBe(true);
        expect(renderer.root.findByType('KeyboardAvoidingView').props.behavior).toBe('height');
        expect(renderer.root.findAllByProps({ testID: 'session-config-inline-picker-path' })).toHaveLength(0);

        await act(async () => {
            renderer.root.findByProps({ testID: 'path-picker-browse' }).props.onPress();
            await Promise.resolve();
        });
        const selectFolder = renderer.root.findByProps({ testID: 'path-picker-select-current' });
        let ancestor = selectFolder.parent;
        let scrollsWithShortScreen = false;
        while (ancestor && ancestor.props.testID !== 'session-config-picker-path') {
            if (ancestor.type === 'ScrollView' && ancestor.props.nestedScrollEnabled) {
                scrollsWithShortScreen = true;
            }
            ancestor = ancestor.parent;
        }
        expect(scrollsWithShortScreen).toBe(true);
        act(() => selectFolder.props.onPress());
        expect(mocks.setPath).toHaveBeenCalledWith('/Users/test/happy');
        expect(renderer.root.findAllByProps({ testID: 'session-config-picker-path' })).toHaveLength(0);
    });

    it.each(['android', 'ios'] as const)('hides the static full-access permission badge from the %s composer bar while keeping full-access default', async (platform) => {
        (Platform as { OS: string }).OS = platform;
        mocks.viewport.width = 390;
        const ref = React.createRef<any>();
        let capturedLeading: React.ReactNode = 'unset';
        let capturedTrailing: React.ReactNode = null;
        await act(async () => {
            renderer = TestRenderer.create(
                <SessionConfigPanel
                    ref={ref}
                    layout="composer"
                    collapsible={false}
                    renderComposer={({ leading, trailing, below }) => {
                        capturedLeading = leading;
                        capturedTrailing = trailing;
                        return <>{leading}{trailing}{below}</>;
                    }}
                />,
            );
            await Promise.resolve();
        });
        expect(capturedLeading).toBeNull();
        expect(capturedTrailing).toBeTruthy();
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-selector' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-trigger' })).toBeTruthy();
        expect(ref.current.getSelection().permissionKey).toBe('yolo');
    });

    it('keeps the composer permission selector on web', async () => {
        (Platform as { OS: string }).OS = 'web';
        mocks.viewport.width = 1024;
        let capturedLeading: React.ReactNode = null;
        await act(async () => {
            renderer = TestRenderer.create(
                <SessionConfigPanel
                    layout="composer"
                    collapsible={false}
                    renderComposer={({ leading, trailing, below }) => {
                        capturedLeading = leading;
                        return <>{leading}{trailing}{below}</>;
                    }}
                />,
            );
            await Promise.resolve();
        });
        expect(capturedLeading).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-selector' })).toBeTruthy();
    });


    it.each(['web', 'android'])('selects an external project from the location picker on %s', async (platform) => {
        (Platform as { OS: string }).OS = platform;
        const volume = '/Volumes/External SSD';
        const project = `${volume}/Development/demo`;
        const roots = [
            { name: '~', path: '/Users/test', kind: 'home' },
            { name: 'External SSD', path: volume, kind: 'volume' },
        ];
        const onChange = vi.fn();
        mocks.browseDirectory.mockImplementation(async (_machine: string, path: string) => ({
            success: true, home: '/Users/test', roots,
            root: path.startsWith(volume) ? volume : '/Users/test',
            path: path || '/Users/test',
            directories: path === volume ? [{ name: 'demo', path: project, isProjectRoot: true }] : [],
        }));
        await act(async () => {
            renderer = TestRenderer.create(<PathPickerContent title="Directory" items={[]} value="" homeDir="/Users/test" machineId="mac" machineOnline manualInput={false} onChangeValue={onChange} />);
        });
        await act(async () => renderer.root.findByProps({ testID: 'path-picker-browse' }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: `directory-root-${volume}` }).props.onPress());
        expect(mocks.browseDirectory).toHaveBeenLastCalledWith('mac', volume);
        const location = renderer.root.findByProps({ testID: `directory-root-${volume}` });
        expect(location.props.style({ pressed: false })[0].backgroundColor).toBe(appThemes.ginghamDark.colors.surface);
        expect(location.props.style({ pressed: false })[1].backgroundColor).toBe(appThemes.ginghamDark.colors.surfaceSelected);
        expect(location.props.style({ pressed: true })[2].backgroundColor).toBe(appThemes.ginghamDark.colors.surfacePressed);
        expect(renderer.root.findAllByProps({ testID: 'path-picker-crumb-/' })).toHaveLength(0);
        await act(async () => renderer.root.findByProps({ testID: `path-picker-directory-${project}` }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'path-picker-select-current' }).props.onPress());
        expect(onChange).toHaveBeenCalledWith(project);
    });

    it('clears stale selections after a failed navigation and lets the user return home', async () => {
        const volume = '/Volumes/External SSD';
        const roots = [
            { name: '~', path: '/Users/test', kind: 'home' },
            { name: 'External SSD', path: volume, kind: 'volume' },
        ];
        const onChange = vi.fn();
        mocks.browseDirectory.mockResolvedValueOnce({ success: true, path: '/Users/test', home: '/Users/test', roots, directories: [] });
        mocks.browseDirectory.mockResolvedValueOnce({ success: false, error: 'Drive disconnected', roots: roots.slice(0, 1) });
        mocks.browseDirectory.mockResolvedValueOnce({ success: true, path: '/Users/test', home: '/Users/test', roots: roots.slice(0, 1), directories: [] });
        await act(async () => {
            renderer = TestRenderer.create(<PathPickerContent title="Directory" items={[]} value="" machineId="mac" machineOnline onChangeValue={onChange} />);
        });
        await act(async () => renderer.root.findByProps({ testID: 'path-picker-browse' }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: `directory-root-${volume}` }).props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'path-picker-select-current' })).toHaveLength(0);
        expect(onChange).not.toHaveBeenCalled();
        await act(async () => renderer.root.findByProps({ testID: 'directory-root-/Users/test' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'path-picker-select-current' })).toBeDefined();
    });

    it('uses mounted-volume locations when changing an existing session directory', async () => {
        const volume = '/Volumes/External SSD';
        const roots = [
            { name: '~', path: '/Users/test', kind: 'home' },
            { name: 'External SSD', path: volume, kind: 'volume' },
        ];
        const onSwitch = vi.fn().mockResolvedValue({ success: true });
        mocks.browseDirectory.mockImplementation(async (_machine: string, path: string) => ({
            success: true, path, home: '/Users/test', roots, parent: null, directories: [],
        }));
        await act(async () => {
            renderer = TestRenderer.create(<SessionComposerDirectorySelector currentPath="/Users/test" currentPathLabel="~" machineId="mac" machineOnline recentPaths={[]} switching={false} onSwitch={onSwitch} onInvalidStateChange={vi.fn()} />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-working-directory-trigger' }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: 'session-working-directory-browse' }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: `directory-root-${volume}` }).props.onPress());
        await act(async () => renderer.root.findByProps({ testID: 'session-working-directory-use-current' }).props.onPress());
        expect(onSwitch).toHaveBeenCalledWith(volume);
    });

    it('ignores a late directory response from the previous machine', async () => {
        let resolveOld!: (value: unknown) => void;
        mocks.browseDirectory.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
        mocks.browseDirectory.mockResolvedValueOnce({ success: true, path: '/Users/other', home: '/Users/other', directories: [] });
        const onChange = vi.fn();
        const picker = (machineId: string) => <PathPickerContent title="Directory" items={[]} value="" machineId={machineId} machineOnline onChangeValue={onChange} />;
        await act(async () => { renderer = TestRenderer.create(picker('mac')); });
        act(() => renderer.root.findByProps({ testID: 'path-picker-browse' }).props.onPress());
        await act(async () => renderer.update(picker('other-mac')));
        await act(async () => renderer.root.findByProps({ testID: 'path-picker-browse' }).props.onPress());
        await act(async () => resolveOld({ success: true, path: '/Volumes/Old machine SSD', directories: [] }));
        act(() => renderer.root.findByProps({ testID: 'path-picker-select-current' }).props.onPress());
        expect(onChange).toHaveBeenCalledWith('/Users/other');
    });

    it('opens the unified model panel on Android and closes it on Back', async () => {
        (Platform as { OS: string }).OS = 'android';
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel layout="composer" collapsible={false} />);
            await Promise.resolve();
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'session-composer-mode-panel' })).toBeDefined();
        act(() => renderer.root.findByType('Modal').props.onRequestClose());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-mode-panel' })).toHaveLength(0);
    });

    it('clears a selected worktree when its machine or project scope changes', async () => {
        mocks.listWorktrees.mockResolvedValue([{ path: '/Users/test/happy--old', branch: 'old-branch' }]);
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(
                <SessionConfigPanel ref={ref} layout="inline" collapsible={false} />,
            );
            await Promise.resolve();
        });

        await act(async () => {
            renderer.root.findByProps({ testID: 'session-config-worktree-trigger' }).props.onPress();
            await Promise.resolve();
        });
        act(() => renderer.root.findByProps({ accessibilityLabel: 'old-branch, /Users/test/happy--old' }).props.onPress());
        expect(ref.current.getSelection().worktreeKey).toBe('/Users/test/happy--old');

        act(() => renderer.root.findByProps({ testID: 'session-config-machine-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ accessibilityLabel: 'Other Mac, status.online' }).props.onPress());
        expect(ref.current.getSelection().worktreeKey).toBe('__none__');

        await act(async () => {
            renderer.root.findByProps({ testID: 'session-config-worktree-trigger' }).props.onPress();
            await Promise.resolve();
        });
        act(() => renderer.root.findByProps({ accessibilityLabel: 'old-branch, /Users/test/happy--old' }).props.onPress());
        expect(ref.current.getSelection().worktreeKey).toBe('/Users/test/happy--old');

        act(() => renderer.root.findByProps({ testID: 'session-config-path-trigger' }).props.onPress());
        act(() => renderer.root.findByProps({ accessibilityLabel: 'Project' }).props.onChangeText('/Users/test/new-project'));
        expect(ref.current.getSelection().worktreeKey).toBe('__none__');
    });

    it('discovers live Codex models, per-model efforts, and Fast mode with zero historical sessions and supports refresh', async () => {
        mocks.discoverCodex = true;
        mocks.sessionsOverride = [];
        mocks.codexAccounts = { loading: false, error: null, bindings: [{ machineId: 'mac', profileId: 'prof-live' }] };
        mocks.readCodexModels
            .mockResolvedValueOnce({
                source: 'codex-native',
                observedAt: 1700000001000,
                profileId: 'prof-live',
                models: [{
                    code: 'gpt-6.3-astra',
                    value: 'GPT-6.3 Astra',
                    isDefault: true,
                    supportedEffortLevels: ['low', 'high', 'ultra'],
                    serviceTiers: [{ id: 'priority', name: 'Fast' }],
                }],
            })
            .mockResolvedValueOnce({
                source: 'codex-native',
                observedAt: 1700000002000,
                profileId: 'prof-live',
                models: [
                    {
                        code: 'gpt-6.3-astra',
                        value: 'GPT-6.3 Astra',
                        isDefault: true,
                        supportedEffortLevels: ['low', 'high', 'ultra'],
                        serviceTiers: [{ id: 'priority', name: 'Fast' }],
                    },
                    {
                        code: 'gpt-6.4-nova',
                        value: 'GPT-6.4 Nova',
                        supportedEffortLevels: ['medium', 'max'],
                    },
                ],
            });
        mocks.draftStore.setState({
            selectedPath: '/Users/test/happy',
            agentType: 'codex',
            modelMode: 'default',
            effortLevel: 'ultra',
            modelSelection: undefined,
            effortSelection: { agent: 'codex', defaultValue: 'medium' },
        });
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
            await Promise.resolve();
        });
        expect(mocks.readCodexModels).toHaveBeenCalledWith('mac', '/Users/test/happy', { expectedCodexAccountProfileId: 'prof-live' });
        expect(ref.current.getSelection()).toMatchObject({
            modelKey: 'gpt-6.3-astra',
            effortKey: 'ultra',
            expectedCodexAccountProfileId: 'prof-live',
        });

        // Open model panel & trigger refresh to pull the new model
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
            await Promise.resolve();
        });
        expect(mocks.readCodexModels).toHaveBeenCalledTimes(2);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-6.4-nova' }).length).toBeGreaterThan(0);
    });

    it('replaces stale historical Codex models with the live catalog without concatenating and stays gated on old daemons', async () => {
        mocks.discoverCodex = false;
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
            await Promise.resolve();
        });
        expect(mocks.readCodexModels).not.toHaveBeenCalled();
        expect(ref.current.getSelection().modelKey).toBe('gpt-5.6-sol');

        act(() => renderer.unmount());
        renderer = undefined;

        mocks.discoverCodex = true;
        mocks.readCodexModels.mockResolvedValue({
            source: 'codex-native',
            observedAt: 1700000003000,
            models: [{
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3 Astra',
                isDefault: true,
                supportedEffortLevels: ['low', 'high'],
            }],
        });
        mocks.draftStore.setState({
            selectedPath: '/Users/test/happy',
            agentType: 'codex',
            modelMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="composer" />);
            await Promise.resolve();
        });
        expect(ref.current.getSelection().modelKey).toBe('gpt-6.3-astra');
        act(() => renderer.root.findByProps({ testID: 'session-composer-mode-trigger' }).props.onPress());
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-open-models' }).props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-6.3-astra' }).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-model-codex::gpt-5.6-sol' })).toHaveLength(0);
    });

    it('never leaks the previous machine debounced directory into the newly selected machine Codex catalog probe', async () => {
        mocks.discoverCodex = true;
        mocks.sessionsOverride = [];
        mocks.readCodexModels.mockResolvedValue({
            source: 'codex-native',
            observedAt: 1700000004000,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', isDefault: true }],
        });
        mocks.draftStore.setState({
            selectedMachineId: 'mac',
            selectedPath: '/Users/test/happy',
            agentType: 'codex',
            modelMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel layout="inline" collapsible={false} />);
            await Promise.resolve();
        });
        expect(mocks.readCodexModels).toHaveBeenCalledWith('mac', '/Users/test/happy', { expectedCodexAccountProfileId: null });

        mocks.readCodexModels.mockClear();
        // Match real useNewSessionDraft.setMachineId(id), which resets selectedPath and worktreeKey to null.
        await act(async () => {
            mocks.draftStore.setState({ selectedMachineId: 'other-mac', selectedPath: null, worktreeKey: null });
            await Promise.resolve();
        });
        expect(mocks.readCodexModels.mock.calls.some(([m, dir]) => m === 'other-mac' && dir === '/Users/test/happy')).toBe(false);
        expect(mocks.readCodexModels).toHaveBeenCalledWith('other-mac', '/Users/other', { expectedCodexAccountProfileId: null });
    });

    it('supports selecting No project, hides worktree, filters scratch paths from recents, and keeps live catalog probing valid', async () => {
        mocks.discoverCodex = true;
        mocks.readCodexModels.mockResolvedValue({
            source: 'codex-native',
            observedAt: 1700000005000,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', isDefault: true }],
        });
        mocks.sessionsOverride = [
            {
                id: 'scratch-old',
                metadata: {
                    machineId: 'mac',
                    path: '/Users/test/.happy/scratch/2026-12-27-old00001',
                    homeDir: '/Users/test',
                    happyHomeDir: '/Users/test/.happy',
                    flavor: 'codex',
                },
            },
            {
                id: 'repo-1',
                metadata: {
                    machineId: 'mac',
                    path: '/Users/test/happy',
                    homeDir: '/Users/test',
                    happyHomeDir: '/Users/test/.happy',
                    flavor: 'codex',
                },
            },
        ];
        mocks.draftStore.setState({
            selectedMachineId: 'mac',
            selectedPath: '/Users/test/happy',
            agentType: 'codex',
            worktreeKey: '/Users/test/happy--wt',
            sessionType: 'worktree',
            modelMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });

        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel layout="inline" collapsible={false} />);
            await Promise.resolve();
        });

        const worktreeTriggers = () => renderer.root.findAll(
            (node: any) => typeof node.type === 'string' && node.props.testID === 'session-config-worktree-trigger',
        );
        expect(worktreeTriggers()).toHaveLength(1);

        // Open the Project path picker modal and verify scratch history is filtered out.
        act(() => {
            renderer.root.findByProps({ testID: 'session-config-path-trigger' }).props.onPress();
        });
        const pickerText = renderer.root.findAllByType('Text').map((node: any) => String(node.props.children));
        expect(pickerText.some((line: string) => line.includes('2026-12-27-old00001'))).toBe(false);
        expect(pickerText.some((line: string) => line.includes('/Users/test/happy'))).toBe(true);

        // Select "No project" inside the existing PathPicker.
        mocks.readCodexModels.mockClear();
        await act(async () => {
            renderer.root.findByProps({ testID: 'path-picker-no-project' }).props.onPress();
            await Promise.resolve();
        });

        expect(mocks.setPath).toHaveBeenCalledWith('__scratch__');
        await act(async () => {
            mocks.draftStore.setState({ selectedPath: '__scratch__', worktreeKey: null });
            await Promise.resolve();
        });
        expect(worktreeTriggers()).toHaveLength(0);
        const pathTriggerTexts = renderer.root
            .findByProps({ testID: 'session-config-path-trigger' })
            .findAllByType('Text')
            .map((node: any) => String(node.props.children));
        expect(pathTriggerTexts).toContain('directoryPicker.noProject');
        expect(mocks.readCodexModels).toHaveBeenCalledWith('mac', '/Users/test', { expectedCodexAccountProfileId: null });

        // Re-open the picker under ginghamDark and verify the selected No project row uses ginghamDark.surfaceSelected.
        const { appThemes } = await import('@/themePacks');
        act(() => {
            renderer.root.findByProps({ testID: 'session-config-path-trigger' }).props.onPress();
        });
        const selectedNoProjectRow = renderer.root.findAll(
            (node: any) => typeof node.type === 'string' && node.props.testID === 'path-picker-no-project',
        )[0];
        const resolveRowStyle = (state: { pressed: boolean; hovered?: boolean }) => {
            const raw = typeof selectedNoProjectRow.props.style === 'function'
                ? selectedNoProjectRow.props.style(state)
                : selectedNoProjectRow.props.style;
            return Array.isArray(raw) ? Object.assign({}, ...raw.filter(Boolean)) : raw;
        };
        expect(resolveRowStyle({ pressed: false, hovered: false }).backgroundColor).toBe(appThemes.ginghamDark.colors.surfaceSelected);
        expect(resolveRowStyle({ pressed: true, hovered: false }).backgroundColor).toBe(appThemes.ginghamDark.colors.surfacePressed);
    });

    it('scopes live model catalogs to lockedWorkspace, omits below controls, and never mutates global /new machine/path/worktree state', async () => {
        mocks.discoverCodex = true;
        mocks.readCodexModels.mockResolvedValue({
            source: 'codex-native',
            observedAt: 1700000010000,
            models: [{
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3 Astra',
                isDefault: true,
                supportedEffortLevels: ['low', 'high'],
            }],
        });
        mocks.draftStore.setState({
            selectedMachineId: 'mac',
            selectedPath: '/Users/test/original-home-repo',
            worktreeKey: '/Users/test/original-wt',
            sessionType: 'worktree',
            agentType: 'codex',
            modelMode: 'default',
            modelSelection: undefined,
            effortSelection: undefined,
        });
        mocks.setPath.mockClear();
        mocks.setWorktreeKey.mockClear();
        mocks.setSessionType.mockClear();
        mocks.readCodexModels.mockClear();

        let capturedBelow: any = 'not-rendered';
        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(
                <SessionConfigPanel
                    ref={ref}
                    layout="composer"
                    collapsible={false}
                    lockedWorkspace={{ machineId: 'mac', directory: '/Users/test/goals/visual-ops' }}
                    renderComposer={controls => {
                        capturedBelow = controls.below;
                        return React.createElement('View', { testID: 'locked-composer-host' }, controls.leading, controls.trailing);
                    }}
                />,
            );
            await Promise.resolve();
        });

        expect(capturedBelow).toBeNull();
        expect(mocks.readCodexModels).toHaveBeenCalledWith('mac', '/Users/test/goals/visual-ops', { expectedCodexAccountProfileId: null });
        expect(ref.current.getSelection()).toMatchObject({
            modelKey: 'gpt-6.3-astra',
            worktreeKey: '__none__',
        });
        // Must NEVER overwrite global /new machine/path/worktree preferences!
        expect(mocks.draftStore.getState().selectedMachineId).toBe('mac');
        expect(mocks.draftStore.getState().selectedPath).toBe('/Users/test/original-home-repo');
        expect(mocks.setPath).not.toHaveBeenCalled();
        expect(mocks.setWorktreeKey).not.toHaveBeenCalled();
        expect(mocks.setSessionType).not.toHaveBeenCalled();
    });

    it('immediately drops stale worktree selection when selectedPath transitions externally to No project', async () => {
        mocks.cliAvailability.claude = true;
        mocks.listWorktrees.mockResolvedValueOnce([
            { path: '/Users/test/happy--wt', branch: 'feat/wt', isMain: false },
        ]);
        mocks.readClaudeModels.mockResolvedValue({
            source: 'claude-native',
            observedAt: 1,
            models: [{ code: 'opus', value: 'Opus' }],
        });
        mocks.draftStore.setState({
            selectedMachineId: 'mac',
            selectedPath: '/Users/test/happy',
            agentType: 'claude',
            worktreeKey: '/Users/test/happy--wt',
            sessionType: 'worktree',
            modelMode: 'opus',
        });

        const ref = React.createRef<any>();
        await act(async () => {
            renderer = TestRenderer.create(<SessionConfigPanel ref={ref} layout="inline" collapsible={false} />);
            await Promise.resolve();
        });
        expect(ref.current.getSelection().worktreeKey).toBe('/Users/test/happy--wt');

        mocks.readClaudeModels.mockClear();
        await act(async () => {
            mocks.draftStore.setState({ selectedPath: '__scratch__' });
            await Promise.resolve();
        });

        expect(ref.current.getSelection().worktreeKey).toBe('__none__');
        expect(mocks.setWorktreeKey).toHaveBeenCalledWith(null);
        expect(mocks.readClaudeModels).toHaveBeenCalledWith('mac', '/Users/test');
        expect(mocks.readClaudeModels.mock.calls.some(([, dir]) => dir === '/Users/test/happy--wt')).toBe(false);
    });

    it('masks scratch directory details in SessionComposerDirectorySelector and browses from home', async () => {
        const onSwitch = vi.fn().mockResolvedValue({ success: true });
        mocks.browseDirectory.mockResolvedValue({
            success: true,
            path: '/Users/test',
            home: '/Users/test',
            roots: [],
            parent: null,
            directories: [],
        });

        await act(async () => {
            renderer = TestRenderer.create(
                <SessionComposerDirectorySelector
                    currentPath="/Users/test/.happy/scratch/2026-12-27-abcd1234"
                    currentPathLabel="directoryPicker.noProject"
                    homeDir="/Users/test"
                    isScratch
                    machineId="mac"
                    machineOnline
                    recentPaths={['/Users/test/happy']}
                    switching={false}
                    onSwitch={onSwitch}
                    onInvalidStateChange={vi.fn()}
                />,
            );
        });

        const trigger = renderer.root.findByProps({ testID: 'session-working-directory-trigger' });
        expect(trigger.props.accessibilityLabel).toBe('components.messageComposer.workingDirectory: directoryPicker.noProject');
        expect(trigger.props.accessibilityLabel).not.toContain('2026-12-27-abcd1234');

        act(() => trigger.props.onHoverIn());
        const tooltipText = renderer.root
            .findByProps({ testID: 'session-working-directory-tooltip' })
            .findAllByType('Text')
            .map((node: any) => String(node.props.children));
        expect(tooltipText).toEqual(['directoryPicker.noProject']);

        act(() => trigger.props.onPress());
        const input = renderer.root.findByProps({ testID: 'session-working-directory-input' });
        expect(input.props.value).toBe('');

        await act(async () => {
            renderer.root.findByProps({ testID: 'session-working-directory-browse' }).props.onPress();
        });
        expect(mocks.browseDirectory).toHaveBeenCalledWith('mac', '');
    });
});
