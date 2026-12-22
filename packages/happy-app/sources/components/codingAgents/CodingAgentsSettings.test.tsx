import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error test renderer is supplied by the workspace.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    configured: {} as Record<string, string[]>,
    overrides: {} as Record<string, Record<string, string>>,
    inspect: vi.fn(),
    update: vi.fn(),
    reconcile: vi.fn(),
    online: true,
    codexAccounts: { loading: false, error: null, bindings: [] } as any,
    codexCatalog: { catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn() } as any,
    codexCatalogArgs: null as any,
    antigravityCatalog: { catalog: null, loading: false, error: false, verified: false, refresh: vi.fn() } as any,
    antigravityCatalogArgs: null as any,
    claudeCatalog: { catalog: null, loading: false, error: false, refresh: vi.fn() } as any,
    claudeCatalogArgs: null as any,
    machineCapabilities: { codexModelCatalog: 1, antigravityModelCatalog: 1 } as { codexModelCatalog?: 1; antigravityModelCatalog?: 1 },
}));

vi.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    Switch: 'Switch',
    ActivityIndicator: 'ActivityIndicator',
    ScrollView: 'ScrollView',
    Platform: { OS: 'ios', select: (v: Record<string, unknown>) => v.ios ?? v.default },
    useWindowDimensions: () => ({ width: 1024, height: 800 }),
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({ machineId: 'm1' }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({
        theme: {
            colors: {
                surface: '#111',
                surfaceHigh: '#181818',
                surfacePressed: '#222',
                surfaceSelected: '#283544',
                divider: '#333',
                text: '#fff',
                textSecondary: '#aaa',
                textLink: '#6ea8fe',
                accent: '#00ff88',
                groupped: { sectionTitle: '#999' },
                modal: { backdrop: 'rgba(0,0,0,0.4)', border: '#444' },
            },
        },
    }),
    StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn({ colors: {} }) },
}));
vi.mock('@/components/ItemList', () => ({ ItemList: 'ItemList' }));
vi.mock('./CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('./codingAgentOps', () => ({ inspectCodingAgents: mocks.inspect, updateCodingAgent: mocks.update }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => mocks.online }));
vi.mock('@/hooks/useNewSessionDraft', () => ({
    useNewSessionDraft: Object.assign(
        (selector: any) => selector({ selectedMachineId: 'm1' }),
        { getState: () => ({ reconcileCodexDefaults: mocks.reconcile }) },
    ),
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => mocks.codexAccounts,
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: (args: any) => {
        mocks.codexCatalogArgs = args;
        return mocks.codexCatalog;
    },
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: (args: any) => {
        mocks.antigravityCatalogArgs = args;
        return {
            ...mocks.antigravityCatalog,
            catalog: args.enabled ? mocks.antigravityCatalog.catalog : null,
            verified: Boolean(args.enabled && mocks.antigravityCatalog.verified),
        };
    },
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: (args: any) => {
        mocks.claudeCatalogArgs = args;
        return {
            ...mocks.claudeCatalog,
            catalog: args.enabled ? mocks.claudeCatalog.catalog : null,
        };
    },
}));
vi.mock('@/text', () => ({ getCurrentLanguage: () => 'zh-Hans', t: (key: string) => key }));
vi.mock('@/sync/storage', async () => {
    const ReactModule = await import('react');
    return {
        useAllMachines: () => [
            { id: 'm1', metadata: { displayName: 'Mac', host: 'mac', homeDir: '/Users/test', ...mocks.machineCapabilities, cliAvailability: { codex: true, claude: true, antigravity: true } } },
            { id: 'm2', metadata: { displayName: 'Mac Mini', host: 'mac-mini', homeDir: '/Users/test', codexModelCatalog: 1, cliAvailability: { codex: true } } },
        ],
        storage: { getState: () => ({ settings: { codingAgentMachines: mocks.configured } }) },
        useSettingMutable: (key: string) => {
            if (key === 'agentDefaultOverrides') {
                const [value, setValue] = ReactModule.useState(mocks.overrides);
                return [value, (next: Record<string, Record<string, string>>) => {
                    mocks.overrides = next;
                    setValue(next);
                }];
            }
            const [value, setValue] = ReactModule.useState(mocks.configured);
            return [value, (next: Record<string, string[]>) => {
                mocks.configured = next;
                setValue(next);
            }];
        },
    };
});

import CodingAgentsSettings from './CodingAgentsSettings';

const agent = {
    id: 'claude',
    installed: true,
    executable: '/cli/claude',
    version: '1.0.0',
    latestVersion: '1.1.0',
    source: 'npm',
    reason: 'update-available',
    updateToken: '00000000-0000-4000-8000-000000000001',
};

function findHostByTestID(root: any, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.configured = {};
    mocks.overrides = {};
    mocks.online = true;
    mocks.codexAccounts = { loading: false, error: null, bindings: [] };
    mocks.codexCatalog = { catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.codexCatalogArgs = null;
    mocks.antigravityCatalog = { catalog: null, loading: false, error: false, verified: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.antigravityCatalogArgs = null;
    mocks.claudeCatalog = { catalog: null, loading: false, error: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.claudeCatalogArgs = null;
    mocks.machineCapabilities = { codexModelCatalog: 1, antigravityModelCatalog: 1 };
    vi.clearAllMocks();
    mocks.inspect.mockResolvedValue({ agents: [agent], checkedAt: 1 });
});

describe('coding agent settings (unified Master-Detail)', () => {
    it('detects without checking remote versions, uses a scope dropdown for machines, and explicitly saves per-machine enabled agents', async () => {
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        expect(mocks.inspect).toHaveBeenCalledWith('m1', false);
        expect(findHostByTestID(renderer.root, 'coding-agents-machine-select')).toBeDefined();
        const enabled = (id: string) => renderer.root.findByProps({ testID: `coding-agent-enable-${id}` });
        expect(enabled('codex').props.value).toBe(true);
        expect(enabled('claude').props.value).toBe(false);
        expect(enabled('opencode').props.disabled).toBe(true);
        mocks.configured.m2 = ['opencode'];
        act(() => enabled('claude').props.onValueChange(true));
        expect(mocks.configured).toEqual({ m1: ['codex', 'claude'], m2: ['opencode'] });
        act(() => enabled('codex').props.onValueChange(false));
        act(() => enabled('claude').props.onValueChange(false));
        expect(mocks.configured.m1).toEqual([]);
        act(() => renderer.unmount());
    });

    it('hides retired Gemini CLI and OpenClaw and excludes old opt-ins from the enabled count', async () => {
        mocks.configured = { m1: ['gemini', 'openclaw', 'codex'] };
        mocks.inspect.mockResolvedValue({ agents: [agent, { ...agent, id: 'gemini' }, { ...agent, id: 'openclaw' }], checkedAt: 1 });
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        expect(renderer.root.findAllByProps({ testID: 'coding-agent-row-gemini' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'coding-agent-row-openclaw' })).toHaveLength(0);
        expect(renderer.root.findAllByType('Text').some((node: any) => node.props.children === 'codingAgents.enabledCount 1')).toBe(true);
        expect(renderer.root.findAllByProps({ testID: 'coding-agent-row-antigravity' })).toHaveLength(1);
        expect(mocks.configured.m1).toEqual(['gemini', 'openclaw', 'codex']);
        act(() => renderer.unmount());
    });

    it('switches detail pane to Claude, checks on click, performs one update and consumes its token', async () => {
        let renderer: any;
        mocks.update.mockResolvedValue({ success: true, reason: 'updated', agent: { ...agent, version: '1.1.0', updateToken: undefined } });
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-claude').props.onPress());
        await act(async () => findHostByTestID(renderer.root, 'coding-agent-check-claude').props.onPress());
        expect(mocks.inspect).toHaveBeenLastCalledWith('m1', true, 'claude');
        expect(renderer.root.findAllByProps({ testID: 'coding-agents-check' })).toHaveLength(0);
        const button = renderer.root.findByProps({ accessibilityLabel: 'codingAgents.update Claude Code' });
        await act(async () => { button.props.onPress(); button.props.onPress(); });
        expect(mocks.update).toHaveBeenCalledOnce();
        expect(mocks.update).toHaveBeenCalledWith('m1', 'claude', agent.updateToken);
        expect(renderer.root.findAllByProps({ accessibilityLabel: 'codingAgents.update Claude Code' })).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('keeps other agent versions and update actions when a provider is checked', async () => {
        const codex = { ...agent, id: 'codex', version: '2.0.0', latestVersion: '2.1.0' };
        mocks.inspect
            .mockResolvedValueOnce({ agents: [agent, codex] })
            .mockResolvedValueOnce({ agents: [{ ...agent, version: '1.1.0', updateToken: undefined }] });
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-claude').props.onPress());
        await act(async () => findHostByTestID(renderer.root, 'coding-agent-check-claude').props.onPress());
        expect(mocks.inspect).toHaveBeenLastCalledWith('m1', true, 'claude');
        const row = renderer.root.findByProps({ testID: 'coding-agent-row-codex' });
        expect(row.findAllByType('Text').some((node: any) => String(node.props.children).includes('2.0.0'))).toBe(true);
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-codex').props.onPress());
        expect(renderer.root.findAllByProps({ accessibilityLabel: 'codingAgents.update Codex' })).toHaveLength(1);
        act(() => renderer.unmount());
    });

    it('configures default permission/model/effort inside the selected provider detail pane via dropdown and per-field reset', async () => {
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-claude').props.onPress());

        const permTrigger = findHostByTestID(renderer.root, 'agent-default-select-claude-permissionMode');
        act(() => permTrigger.props.onPress());
        act(() => findHostByTestID(renderer.root, 'agent-default-option-claude-permissionMode-plan').props.onPress());

        expect(mocks.overrides).toEqual({ claude: { permissionMode: 'plan' } });
        expect(mocks.reconcile).toHaveBeenCalled();

        // Single-field reset button appears and clears only that field
        const resetButton = findHostByTestID(renderer.root, 'agent-default-reset-claude-permissionMode');
        act(() => resetButton.props.onPress());
        expect(mocks.overrides).toEqual({});

        act(() => renderer.unmount());
    });

    it('uses the selected machine native Codex catalog for model defaults', async () => {
        mocks.codexCatalog.catalog = {
            source: 'codex-native',
            observedAt: 1700000000000,
            models: [{
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3-Astra',
                description: 'Latest native model',
                supportedEffortLevels: ['low', 'ultra'],
            }],
        };
        mocks.codexCatalog.fresh = true;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });

        expect(mocks.codexCatalogArgs).toMatchObject({
            machineId: 'm1',
            directory: '/Users/test',
            accountScopeKey: null,
            expectedCodexAccountProfileId: null,
            enabled: true,
        });

        const modelTrigger = findHostByTestID(renderer.root, 'agent-default-select-codex-modelMode');
        act(() => modelTrigger.props.onPress());
        expect(findHostByTestID(renderer.root, 'agent-default-option-codex-modelMode-gpt-6.3-astra')).toBeDefined();
        expect(renderer.root.findAllByType('Text').some((node: any) => node.props.children === 'GPT-6.3-Astra')).toBe(true);
        act(() => renderer.unmount());
    });

    it('falls back to the code default when a saved Codex model disappears from a fresh catalog', async () => {
        mocks.overrides = { codex: { modelMode: 'removed-model', effortLevel: 'ultra' } };
        mocks.codexCatalog = {
            catalog: {
                source: 'codex-native',
                observedAt: 1700000000000,
                models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra', supportedEffortLevels: ['low'] }],
            },
            loading: false,
            error: false,
            fresh: true,
            refresh: vi.fn(),
        };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });

        const modelTrigger = findHostByTestID(renderer.root, 'agent-default-select-codex-modelMode');
        const effortTrigger = findHostByTestID(renderer.root, 'agent-default-select-codex-effortLevel');
        expect(modelTrigger.props.accessibilityLabel).toContain('agentDefaults.defaultValue');
        expect(effortTrigger.props.accessibilityLabel).toContain('agentDefaults.defaultValue');
        expect(renderer.root.findAllByProps({ testID: 'agent-default-option-codex-modelMode-removed-model' })).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('uses the selected machine live Antigravity catalog for models and thoughtLevels and refreshes on check', async () => {
        mocks.antigravityCatalog = {
            catalog: {
                source: 'antigravity-native',
                observedAt: 1700000000000,
                currentModelCode: 'gemini-4-neon',
                models: [{
                    code: 'gemini-4-neon',
                    value: 'Gemini 4 Neon',
                    description: 'Latest AGY model',
                    isDefault: true,
                }],
                thoughtLevels: [
                    { code: 'low', value: 'Low' },
                    { code: 'high', value: 'High' },
                ],
                currentThoughtLevelCode: 'high',
            },
            loading: false,
            error: false,
            verified: true,
            refresh: vi.fn().mockResolvedValue(undefined),
        };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        expect(mocks.antigravityCatalogArgs.enabled).toBe(false);

        act(() => findHostByTestID(renderer.root, 'coding-agent-select-antigravity').props.onPress());
        expect(mocks.antigravityCatalogArgs).toMatchObject({
            machineId: 'm1',
            directory: '/Users/test',
            enabled: true,
        });

        const modelTrigger = findHostByTestID(renderer.root, 'agent-default-select-antigravity-modelMode');
        act(() => modelTrigger.props.onPress());
        expect(findHostByTestID(renderer.root, 'agent-default-option-antigravity-modelMode-gemini-4-neon')).toBeDefined();

        const effortTrigger = findHostByTestID(renderer.root, 'agent-default-select-antigravity-effortLevel');
        act(() => effortTrigger.props.onPress());
        expect(findHostByTestID(renderer.root, 'agent-default-option-antigravity-effortLevel-high')).toBeDefined();

        await act(async () => findHostByTestID(renderer.root, 'coding-agent-check-antigravity').props.onPress());
        expect(mocks.antigravityCatalog.refresh).toHaveBeenCalledOnce();
        act(() => renderer.unmount());
    });

    it('gates Antigravity live catalog on machine capability and only clears removed overrides once verified', async () => {
        mocks.overrides = { antigravity: { modelMode: 'removed-agy', effortLevel: 'max' } };
        mocks.machineCapabilities = { codexModelCatalog: 1 };
        mocks.antigravityCatalog = {
            catalog: {
                source: 'antigravity-native',
                observedAt: 1700000000000,
                currentModelCode: 'gemini-4-neon',
                models: [{ code: 'gemini-4-neon', value: 'Gemini 4 Neon', isDefault: true }],
                thoughtLevels: [{ code: 'low', value: 'Low' }],
            },
            loading: false,
            error: false,
            verified: false,
            refresh: vi.fn().mockResolvedValue(undefined),
        };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-antigravity').props.onPress());
        expect(mocks.antigravityCatalogArgs.enabled).toBe(false);
        // Without antigravityModelCatalog capability, no live catalog is read and the saved override is untouched.
        expect(renderer.root.findAllByProps({ testID: 'agent-default-select-antigravity-modelMode' })).toHaveLength(0);
        expect(mocks.overrides.antigravity?.modelMode).toBe('removed-agy');

        // Enabled with an unverified cached snapshot still preserves the user's override.
        mocks.machineCapabilities = { codexModelCatalog: 1, antigravityModelCatalog: 1 };
        await act(async () => { renderer.update(<CodingAgentsSettings />); });
        expect(mocks.antigravityCatalogArgs.enabled).toBe(true);
        expect(findHostByTestID(renderer.root, 'agent-default-select-antigravity-modelMode').props.accessibilityLabel).toContain('removed-agy');

        // Once verified, the removed override falls back to the code default.
        mocks.antigravityCatalog = { ...mocks.antigravityCatalog, verified: true };
        await act(async () => { renderer.update(<CodingAgentsSettings />); });
        expect(findHostByTestID(renderer.root, 'agent-default-select-antigravity-modelMode').props.accessibilityLabel).toContain('agentDefaults.defaultValue');
        expect(findHostByTestID(renderer.root, 'agent-default-select-antigravity-effortLevel').props.accessibilityLabel).toContain('agentDefaults.defaultValue');
        act(() => renderer.unmount());
    });

    it('uses the selected machine live Claude catalog without wiping a valid effort override and refreshes on check/update', async () => {
        mocks.overrides = { claude: { effortLevel: 'high' } };
        mocks.claudeCatalog = {
            catalog: {
                source: 'claude-native',
                observedAt: 1700000000000,
                models: [{
                    code: 'claude-opus-4-7',
                    value: 'Claude Opus 4.7',
                    supportedEffortLevels: ['low', 'medium', 'high', 'max'],
                }],
            },
            loading: false,
            error: false,
            refresh: vi.fn().mockResolvedValue(undefined),
        };
        mocks.update.mockResolvedValue({ success: true, reason: 'updated', agent: { ...agent, version: '1.1.0', updateToken: undefined } });
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        act(() => findHostByTestID(renderer.root, 'coding-agent-select-claude').props.onPress());
        expect(mocks.claudeCatalogArgs).toMatchObject({
            machineId: 'm1',
            directory: '/Users/test',
            enabled: true,
        });

        const modelTrigger = findHostByTestID(renderer.root, 'agent-default-select-claude-modelMode');
        act(() => modelTrigger.props.onPress());
        expect(findHostByTestID(renderer.root, 'agent-default-option-claude-modelMode-claude-opus-4-7')).toBeDefined();
        expect(findHostByTestID(renderer.root, 'agent-default-select-claude-effortLevel').props.accessibilityLabel).toContain('high');

        await act(async () => findHostByTestID(renderer.root, 'coding-agent-check-claude').props.onPress());
        expect(mocks.claudeCatalog.refresh).toHaveBeenCalledTimes(1);
        const updateButton = renderer.root.findByProps({ accessibilityLabel: 'codingAgents.update Claude Code' });
        await act(async () => updateButton.props.onPress());
        expect(mocks.claudeCatalog.refresh).toHaveBeenCalledTimes(2);
        act(() => renderer.unmount());
    });

    it('shows an old-daemon error without changing enabled settings', async () => {
        mocks.inspect.mockRejectedValue(new Error('RPC method not available'));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<CodingAgentsSettings />); });
        expect(renderer.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('codingAgents.unavailable');
        expect(mocks.configured).toEqual({});
        act(() => renderer.unmount());
    });
});
