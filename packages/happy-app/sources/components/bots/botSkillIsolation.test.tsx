import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import type { StewardBotSkillInfo, StewardBotSkillScope } from '@slopus/happy-wire';
import type { Session } from '@/sync/storageTypes';
import { BotSkillScopeEditor } from './BotSkillScopeEditor';
import { BotTemplateGalleryModal } from './BotTemplateGalleryModal';
import { StewardBotWorkbench } from './StewardBotWorkbench';
import { subscribeStewardBotsChanged } from './stewardBotUtils';
import { useStewardBotModelOptions, type UseStewardBotModelOptionsArgs, type StewardBotModelOptionsResult } from './useStewardBotModelOptions';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
    machines: [] as any[],
    sessions: {} as Record<string, Session>,
    createBot: vi.fn(),
    readConfig: vi.fn(),
    writeConfig: vi.fn(),
    skillCatalog: vi.fn(),
    readThreadContext: vi.fn(),
    writeThreadContext: vi.fn(),
    antigravityHookCalls: [] as any[],
    codexHookCalls: [] as any[],
    claudeHookCalls: [] as any[],
    antigravityState: {
        catalog: null as any,
        verified: false,
        loading: false,
        error: false,
        refresh: vi.fn(async () => {}),
        ensureFresh: vi.fn(async () => {}),
    },
    codexState: {
        catalog: null as any,
        loading: false,
        error: false,
        fresh: false,
        refresh: vi.fn(async () => {}),
    },
    claudeState: {
        catalog: null as any,
        loading: false,
        error: false,
        refresh: vi.fn(async () => {}),
    },
    codexAccounts: {
        profiles: [] as any[],
        bindings: [] as any[],
        migration: 'none',
        loading: false,
        busy: false,
        error: null as any,
    },
}));

vi.mock('react-native', async () => {
    const R = await import('react');
    return {
        Platform: { OS: 'web', select: (values: any) => values.web ?? values.default },
        View: 'View',
        KeyboardAvoidingView: 'KeyboardAvoidingView',
        Image: 'Image',
        ScrollView: 'ScrollView',
        TextInput: 'TextInput',
        ActivityIndicator: 'ActivityIndicator',
        useWindowDimensions: () => ({ width: 1280, height: 800 }),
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
vi.mock('expo-router', () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => '/',
}));
vi.mock('@/sync/projectGoals', () => ({
    loadGoalProjects: vi.fn(async () => []),
}));
vi.mock('@/hooks/useNavigateToSession', () => ({
    useNavigateToSession: () => vi.fn(),
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/components/settings/SettingsSelect', () => ({ SettingsSelect: 'SettingsSelect' }));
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
    storage: (selector: any) => selector({ sessions: mocks.sessions }),
    useAllMachines: () => mocks.machines,
}));
vi.mock('@/sync/ops', () => ({
    machineCreateStewardBot: (...args: any[]) => mocks.createBot(...args),
    machineReadStewardBotConfig: (...args: any[]) => mocks.readConfig(...args),
    machineWriteStewardBotConfig: (...args: any[]) => mocks.writeConfig(...args),
    machineStewardBotSkillCatalog: (...args: any[]) => mocks.skillCatalog(...args),
    machineReadStewardBotThreadContext: (...args: any[]) => mocks.readThreadContext(...args),
    machineWriteStewardBotThreadContext: (...args: any[]) => mocks.writeThreadContext(...args),
    machineReadGoalStewardConfig: vi.fn(),
    machineWriteGoalStewardConfig: vi.fn(),
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: (args: any) => {
        mocks.antigravityHookCalls.push(args);
        return mocks.antigravityState;
    },
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: (args: any) => {
        mocks.codexHookCalls.push(args);
        return mocks.codexState;
    },
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: (args: any) => {
        mocks.claudeHookCalls.push(args);
        return mocks.claudeState;
    },
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => mocks.codexAccounts,
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (m: any) => Boolean(m?.active),
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));

const SAMPLE_SKILLS: StewardBotSkillInfo[] = [
    {
        name: 'ego-browser',
        description: 'Control real browser',
        requires: [],
        governs: [],
        hasGlobalPreRule: false,
    },
    {
        name: 'ego-ops',
        description: 'Governance rules for ego-browser',
        requires: [],
        governs: ['ego-browser'],
        hasGlobalPreRule: true,
        globalPreRulePreview: '必须先确认域名授权后再执行浏览器写操作',
    },
    {
        name: 'essay-polish',
        description: 'Polish Chinese essays',
        requires: [],
        governs: [],
        hasGlobalPreRule: false,
    },
];

function HookHarness(props: UseStewardBotModelOptionsArgs & { onResult: (res: StewardBotModelOptionsResult) => void }) {
    const { onResult, ...rest } = props;
    const res = useStewardBotModelOptions(rest);
    onResult(res);
    return null;
}

function makeBotSession(): Session {
    return {
        id: 'sess-bot-iso',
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
            host: 'mac-mini',
            machineId: 'machine-1',
            flavor: 'antigravity',
            stewardBot: {
                botId: 'writing-bot',
                scope: 'global',
                name: '硬隔离写作助手',
                avatar: 'steward',
                scopePath: '/Users/test/.happy/bots/writing-bot',
            },
        },
    } as unknown as Session;
}

describe('Steward Bot skill isolation, live model catalog & delegation UI', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.antigravityHookCalls.length = 0;
        mocks.codexHookCalls.length = 0;
        mocks.claudeHookCalls.length = 0;
        mocks.machines = [
            {
                id: 'machine-1',
                active: true,
                metadata: {
                    host: 'mac-mini',
                    homeDir: '/Users/test',
                    stewardBots: 1,
                    stewardBotSkillIsolation: 1,
                    antigravityModelCatalog: 1,
                    codexModelCatalog: 1,
                },
            },
        ];
        mocks.sessions = {};
        mocks.antigravityState = {
            catalog: null,
            verified: false,
            loading: false,
            error: false,
            refresh: vi.fn(async () => {}),
            ensureFresh: vi.fn(async () => {}),
        };
        mocks.codexState = {
            catalog: null,
            loading: false,
            error: false,
            fresh: false,
            refresh: vi.fn(async () => {}),
        };
        mocks.claudeState = {
            catalog: null,
            loading: false,
            error: false,
            refresh: vi.fn(async () => {}),
        };
        mocks.codexAccounts = {
            profiles: [],
            bindings: [{ machineId: 'machine-1', profileId: 'codex-prof-1' }],
            migration: 'none',
            loading: false,
            busy: false,
            error: null,
        };
        mocks.readThreadContext.mockResolvedValue({ success: true, context: { sessionId: 'sess-bot-iso', attachedSessions: [], updatedAt: 1 } });
        mocks.skillCatalog.mockResolvedValue({ success: true, totalSkills: SAMPLE_SKILLS.length, skills: SAMPLE_SKILLS });
    });

    it('loads live models and same-source effort from Antigravity/Codex/Claude catalogs with scope isolation and verified-only stale marking', async () => {
        // 1. Antigravity live catalog returns a brand-new model + thoughtLevels.
        mocks.antigravityState = {
            catalog: {
                models: [
                    { code: 'gemini-next-live', value: 'Gemini Next Live', supportedEffortLevels: ['low', 'high'] },
                ],
                currentModelCode: 'gemini-next-live',
                thoughtLevels: [
                    { code: 'low', value: 'Low' },
                    { code: 'high', value: 'High' },
                ],
                observedAt: Date.now(),
            },
            verified: true,
            loading: false,
            error: false,
            refresh: vi.fn(async () => {}),
            ensureFresh: vi.fn(async () => {}),
        };

        let latest!: StewardBotModelOptionsResult;
        await act(async () => {
            TestRenderer.create(
                <HookHarness
                    agent="antigravity"
                    machineId="machine-1"
                    selectedModel="gemini-next-live"
                    selectedEffort="high"
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        expect(latest.modelOptions.map((o) => o.value)).toEqual(['', 'gemini-next-live']);
        expect(latest.effortOptions.map((o) => o.value)).toEqual(['', 'low', 'high']);
        expect(latest.staleModelSelected).toBe(false);
        expect(latest.canRefresh).toBe(true);
        await latest.refresh();
        expect(mocks.antigravityState.refresh).toHaveBeenCalledTimes(1);

        // 2. Codex live catalog uses (machineId, directory, codexAccountProfileId) scope and only marks stale when fresh=true.
        mocks.codexState = {
            catalog: {
                models: [{ code: 'gpt-6-live', value: 'GPT-6 Live', supportedEffortLevels: ['medium', 'xhigh'] }],
                observedAt: Date.now(),
            },
            loading: false,
            error: false,
            fresh: false,
            refresh: vi.fn(async () => {}),
        };
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <HookHarness
                    agent="codex"
                    machineId="machine-1"
                    directory="/code/repo"
                    selectedModel="retired-codex-model"
                    selectedEffort=""
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        const codexCall = mocks.codexHookCalls.at(-1);
        expect(codexCall).toMatchObject({
            machineId: 'machine-1',
            directory: '/code/repo',
            accountScopeKey: 'codex-prof-1',
            expectedCodexAccountProfileId: 'codex-prof-1',
            enabled: true,
        });
        // While fresh=false (cached snapshot), stale cleanup / unavailable marking MUST NOT fire.
        expect(latest.staleModelSelected).toBe(false);
        expect(latest.modelDisplayLabel).toBe('retired-codex-model');

        // Once fresh=true with live models, unavailable label is surfaced without adding invalid item to options.
        mocks.codexState = { ...mocks.codexState, fresh: true };
        await act(async () => {
            tree.update(
                <HookHarness
                    agent="codex"
                    machineId="machine-1"
                    directory="/code/repo"
                    selectedModel="retired-codex-model"
                    selectedEffort=""
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        expect(latest.staleModelSelected).toBe(true);
        expect(latest.modelDisplayLabel).toContain('stewardBot.unavailableOptionLabel');
        expect(latest.modelOptions.map((o) => o.value)).toEqual(['', 'gpt-6-live']);

        // 3. Old daemon lacking codexModelCatalog capability disables live hook gracefully without wiping saved model.
        mocks.machines = [
            { id: 'machine-old', active: true, metadata: { host: 'old', homeDir: '/Users/old', stewardBots: 1 } },
        ];
        mocks.codexState = { catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn(async () => {}) };
        await act(async () => {
            tree.update(
                <HookHarness
                    agent="codex"
                    machineId="machine-old"
                    selectedModel="saved-legacy-model"
                    selectedEffort=""
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        expect(mocks.codexHookCalls.at(-1)?.enabled).toBe(false);
        expect(latest.canRefresh).toBe(false);
        expect(latest.staleModelSelected).toBe(false);
        expect(latest.modelDisplayLabel).toBe('saved-legacy-model');

        // 4. Non-current Antigravity model without explicit per-model effort does NOT falsely mark saved effort unavailable,
        // and Codex live model without supportedEffortLevels never leaks hardcoded static effort options.
        mocks.machines = [
            {
                id: 'machine-1',
                active: true,
                metadata: { host: 'mac-mini', homeDir: '/Users/test', stewardBots: 1, antigravityModelCatalog: 1, codexModelCatalog: 1 },
            },
        ];
        mocks.antigravityState = {
            catalog: {
                models: [
                    { code: 'gemini-a', value: 'Gemini A' },
                    { code: 'gemini-b', value: 'Gemini B' },
                ],
                currentModelCode: 'gemini-a',
                thoughtLevels: [{ code: 'low', value: 'Low' }, { code: 'high', value: 'High' }],
                observedAt: Date.now(),
            },
            verified: true,
            loading: false,
            error: false,
            refresh: vi.fn(async () => {}),
            ensureFresh: vi.fn(async () => {}),
        };
        await act(async () => {
            tree.update(
                <HookHarness
                    agent="antigravity"
                    machineId="machine-1"
                    selectedModel="gemini-b"
                    selectedEffort="custom-saved-effort"
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        expect(latest.staleEffortSelected).toBe(false);
        expect(latest.effortDisplayLabel).toBe('custom-saved-effort');

        mocks.codexState = {
            catalog: {
                models: [{ code: 'gpt-no-effort', value: 'GPT No Effort' }],
                observedAt: Date.now(),
            },
            loading: false,
            error: false,
            fresh: true,
            refresh: vi.fn(async () => {}),
        };
        await act(async () => {
            tree.update(
                <HookHarness
                    agent="codex"
                    machineId="machine-1"
                    selectedModel="gpt-no-effort"
                    selectedEffort=""
                    onResult={(r) => { latest = r; }}
                />,
            );
        });
        expect(latest.effortOptions.map((o) => o.value)).toEqual(['']);
    });

    it('resolves ego-browser -> ego-ops dependency and OPS pre-rule preview in BotSkillScopeEditor and handles old daemon gracefully', async () => {
        let scope: StewardBotSkillScope = { mode: 'only', allow: ['ego-browser'] };
        const onChange = vi.fn((next: StewardBotSkillScope) => { scope = next; });

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <BotSkillScopeEditor
                    machineId="machine-1"
                    supportsSkillIsolation
                    value={scope}
                    onChange={onChange}
                />,
            );
        });
        expect(mocks.skillCatalog).toHaveBeenCalledWith('machine-1', { refresh: false });
        const autoAddedNode = tree.root.findByProps({ testID: 'steward-bot-skill-scope-auto-added' });
        expect(String(autoAddedNode.props.children)).toContain('ego-ops');

        // Expand OPS pre-rule preview.
        const toggleRules = tree.root.findByProps({ testID: 'steward-bot-skill-scope-toggle-rules' });
        await act(async () => { toggleRules.props.onPress(); });
        const rulesList = tree.root.findByProps({ testID: 'steward-bot-skill-scope-rules-list' });
        const ruleTexts = rulesList.findAllByType('Text' as any).map((n: any) => String(n.props.children)).join(' ');
        expect(ruleTexts).toContain('必须先确认域名授权后再执行浏览器写操作');

        // Switching to "none" clears allow list.
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-skill-scope-mode-none' }).props.onPress();
        });
        expect(onChange).toHaveBeenLastCalledWith({ mode: 'none', allow: [] });

        // Old daemon without supportsSkillIsolation shows honest upgrade hint without calling RPC.
        mocks.skillCatalog.mockClear();
        await act(async () => {
            tree.update(
                <BotSkillScopeEditor
                    machineId="machine-old"
                    supportsSkillIsolation={false}
                    value={{ mode: 'only', allow: ['ego-browser'] }}
                    onChange={onChange}
                />,
            );
        });
        expect(mocks.skillCatalog).not.toHaveBeenCalled();
        expect(tree.root.findByProps({ testID: 'steward-bot-skill-scope-legacy-hint' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'steward-bot-skill-scope-missing-ego-browser' })).toBeTruthy();

        // Empty skill catalog on a supported machine still surfaces saved allow items in missingSkills.
        mocks.skillCatalog.mockResolvedValueOnce({ success: true, totalSkills: 0, skills: [] });
        await act(async () => {
            tree.update(
                <BotSkillScopeEditor
                    machineId="machine-empty"
                    supportsSkillIsolation
                    value={{ mode: 'only', allow: ['ego-browser'] }}
                    onChange={onChange}
                />,
            );
        });
        expect(tree.root.findByProps({ testID: 'steward-bot-skill-scope-missing-ego-browser' })).toBeTruthy();
    });

    it('submits skillScope, model, effort, memoryEnabled, and allowDelegation from blank Bot modal and workbench editor', async () => {
        mocks.antigravityState = {
            catalog: {
                models: [{ code: 'gemini-3-pro', value: 'Gemini 3 Pro', supportedEffortLevels: ['medium', 'high'] }],
                currentModelCode: 'gemini-3-pro',
                thoughtLevels: [{ code: 'medium', value: 'Medium' }, { code: 'high', value: 'High' }],
                observedAt: Date.now(),
            },
            verified: true,
            loading: false,
            error: false,
            refresh: vi.fn(async () => {}),
            ensureFresh: vi.fn(async () => {}),
        };
        mocks.createBot.mockResolvedValue({
            success: true,
            created: true,
            bot: {
                botId: 'custom-abcd1234',
                scope: 'global',
                name: '硬隔离写作助手',
                avatar: 'steward',
                mascot: 'creator',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                model: 'gemini-3-pro',
                effort: 'high',
                memoryEnabled: false,
                allowDelegation: true,
                skillScope: { mode: 'only', allow: ['ego-browser'] },
                scopePath: '/Users/test/.happy/bots/custom-abcd1234',
                proactivePush: true,
                initialized: true,
                updatedAt: 1000,
            },
        });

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
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-open-blank' }).props.onPress();
        });
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-blank-name-input' }).props.onChangeText('硬隔离写作助手');
            tree.root.findByProps({ testID: 'steward-bot-blank-model-select' }).props.onChange('gemini-3-pro');
        });
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-blank-effort-select' }).props.onChange('high');
            tree.root.findByProps({ testID: 'steward-bot-blank-skill-scope-mode-only' }).props.onPress();
        });
        await act(async () => {
            tree.root.findByProps({ testID: 'steward-bot-blank-skill-scope-chip-ego-browser' }).props.onPress();
            tree.root.findByProps({ testID: 'steward-bot-blank-memory-switch' }).props.onValueChange(false);
            tree.root.findByProps({ testID: 'steward-bot-blank-delegation-switch' }).props.onValueChange(true);
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'steward-bot-blank-submit' }).props.onPress();
        });
        expect(mocks.createBot).toHaveBeenCalledWith('machine-1', expect.objectContaining({
            name: '硬隔离写作助手',
            defaultAgent: 'antigravity',
            model: 'gemini-3-pro',
            effort: 'high',
            memoryEnabled: false,
            allowDelegation: true,
            skillScope: { mode: 'only', allow: ['ego-browser'] },
        }));

        // Workbench loads existing profile, toggles MEMORY.md OFF, clears model to engine default (null), and saves.
        mocks.readConfig.mockResolvedValue({
            success: true,
            initialized: true,
            scopePath: '/Users/test/.happy/bots/writing-bot',
            soulPath: '/Users/test/.happy/bots/writing-bot/.steward/SOUL.md',
            memoryPath: '/Users/test/.happy/bots/writing-bot/.steward/MEMORY.md',
            profilePath: '/Users/test/.happy/bots/writing-bot/.steward/profile.json',
            profile: {
                version: 1,
                name: '硬隔离写作助手',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                model: 'gemini-3-pro',
                effort: 'high',
                memoryEnabled: true,
                allowDelegation: false,
                skillScope: { mode: 'only', allow: ['ego-browser'] },
                avatar: 'steward',
                mascot: 'creator',
                proactivePush: true,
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
            scopePath: '/Users/test/.happy/bots/writing-bot',
            soulPath: '/Users/test/.happy/bots/writing-bot/.steward/SOUL.md',
            memoryPath: '/Users/test/.happy/bots/writing-bot/.steward/MEMORY.md',
            profilePath: '/Users/test/.happy/bots/writing-bot/.steward/profile.json',
            profile: {
                version: 1,
                ...req.profile,
                model: req.profile.model ?? undefined,
                effort: req.profile.effort ?? undefined,
                createdAt: 1000,
                updatedAt: 2000,
            },
            soul: req.soul,
            memory: req.memory,
            revision: 'rev-2',
        }));

        const onBotsChanged = vi.fn();
        const unsubscribe = subscribeStewardBotsChanged(onBotsChanged);
        try {
            await act(async () => {
                tree = TestRenderer.create(<StewardBotWorkbench session={makeBotSession()} />);
            });
            await act(async () => {
                tree.root.findByProps({ testID: 'steward-bot-tab-memory' }).props.onPress();
            });
            await act(async () => {
                tree.root.findByProps({ testID: 'steward-bot-memory-enabled-switch' }).props.onValueChange(false);
                tree.root.findByProps({ testID: 'steward-bot-allow-delegation-switch' }).props.onValueChange(true);
                tree.root.findByProps({ testID: 'steward-bot-workbench-model-select' }).props.onChange('');
            });
            await act(async () => {
                await tree.root.findByProps({ testID: 'steward-bot-save-btn' }).props.onPress();
            });
            expect(mocks.writeConfig).toHaveBeenCalledWith('machine-1', expect.objectContaining({
                botId: 'writing-bot',
                expectedRevision: 'rev-1',
                profile: expect.objectContaining({
                    model: null,
                    effort: null,
                    memoryEnabled: false,
                    allowDelegation: true,
                    skillScope: { mode: 'only', allow: ['ego-browser'] },
                }),
            }));
            expect(onBotsChanged).toHaveBeenCalledTimes(1);
        } finally {
            unsubscribe();
        }
    });
});
