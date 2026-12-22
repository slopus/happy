// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';

const mocks = vi.hoisted(() => ({
    sessions: [] as Session[],
    machineActive: true,
    codexProfile: 'codex-prof-1' as string | null,
    codexLoading: false,
    codexError: null as string | null,
    codexReload: vi.fn(async () => true),
    codexModelCatalog: undefined as 1 | undefined,
    codexCatalog: null as any,
    codexCatalogArgs: null as any,
    codexRefresh: vi.fn(async () => {}),
    magpieCatalog: null as any,
    agentDefaults: {} as Record<string, any>,
}));

vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return {
        t: (key: string) => key.split('.').reduce((acc: any, part) => acc[part], zhHans),
    };
});
vi.mock('@/sync/storage', () => ({
    useAllSessions: () => mocks.sessions,
    useMachine: () => ({
        id: 'm-1',
        active: mocks.machineActive,
        metadata: {
            cliAvailability: { claude: true, codex: true, antigravity: true, opencode: true },
            magpieModelCatalog: Boolean(mocks.magpieCatalog),
            codexModelCatalog: mocks.codexModelCatalog,
        },
    }),
    useSetting: (key: string) => key === 'agentDefaultOverrides' ? mocks.agentDefaults : ({ 'm-1': ['claude', 'codex', 'antigravity', 'opencode'] }),
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => ({
        loading: mocks.codexLoading,
        error: mocks.codexError,
        bindings: [{ machineId: 'm-1', profileId: mocks.codexProfile }],
        profiles: [],
        reload: mocks.codexReload,
    }),
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: (args: any) => {
        mocks.codexCatalogArgs = args;
        return {
            catalog: args.enabled ? mocks.codexCatalog : null,
            loading: false,
            error: false,
            fresh: Boolean(mocks.codexCatalog),
            refresh: mocks.codexRefresh,
        };
    },
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn(), ensureFresh: vi.fn() }),
}));
vi.mock('@/hooks/useMagpieModelCatalog', () => ({
    useMagpieModelCatalog: () => ({ catalog: mocks.magpieCatalog, loading: false, refresh: vi.fn() }),
}));

import { useSideChatDraftModeSelector, type SideChatDraftSelectionPatch } from './useSideChatDraftModeSelector';

function makeParentSession(): Session {
    return {
        id: 'parent-1',
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        metadata: {
            path: '/repo',
            host: 'mac',
            machineId: 'm-1',
            flavor: 'codex',
            codexAccountProfileId: 'codex-prof-1',
            models: [
                {
                    code: 'gpt-6.3-astra',
                    value: 'GPT-6.3 Astra',
                    supportedEffortLevels: ['low', 'medium', 'high', 'ultra'],
                },
            ],
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
    };
}

let root: Root;
let mount: HTMLDivElement;

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement('div');
    document.body.append(mount);
    root = createRoot(mount);
    mocks.agentDefaults = {};
    mocks.sessions = [makeParentSession()];
    mocks.machineActive = true;
    mocks.codexProfile = 'codex-prof-1';
    mocks.codexLoading = false;
    mocks.codexError = null;
    mocks.codexReload.mockReset();
    mocks.codexModelCatalog = undefined;
    mocks.codexCatalog = null;
    mocks.codexCatalogArgs = null;
    mocks.codexRefresh.mockReset().mockResolvedValue(undefined);
    mocks.magpieCatalog = null;
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('useSideChatDraftModeSelector', () => {
    it('builds a real SessionComposerModeSelectorConfig with agent switcher, effort levels, Codex profile capture, and launch lock', () => {
        const parent = makeParentSession();
        const onChange = vi.fn<(patch: SideChatDraftSelectionPatch) => void>();
        let latest!: ReturnType<typeof useSideChatDraftModeSelector>;

        function Harness({ launchLocked = false }: { launchLocked?: boolean }) {
            latest = useSideChatDraftModeSelector({
                parentSession: parent,
                draftId: 'draft-1',
                agent: 'codex',
                modelMode: 'gpt-6.3-astra',
                effortLevel: 'ultra',
                fastMode: false,
                expectedCodexAccountProfileId: 'codex-prof-1',
                magpieModel: null,
                launchLocked,
                onChange,
            });
            return null;
        }

        act(() => root.render(<Harness />));
        expect(latest.modeSelector.online).toBe(true);
        expect(latest.modeSelector.unifiedCodex).toBe(true);
        expect(latest.modeSelector.model?.name).toBe('GPT-6.3 Astra');
        expect(latest.modeSelector.effort?.key).toBe('ultra');
        expect(latest.modeSelector.agentSwitcher?.current).toBe('Codex');
        expect(latest.modeSelector.agentSwitcher?.options.map(o => o.key)).toContain('claude');

        act(() => latest.modeSelector.agentSwitcher?.onSelect('claude'));
        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude',
            modelMode: null,
            effortLevel: null,
            magpieModel: null,
            expectedCodexAccountProfileId: undefined,
        }));

        // When launchLocked=true (materializing or partial spawn), modeSelector goes offline and ignores mutations
        onChange.mockReset();
        act(() => root.render(<Harness launchLocked />));
        expect(latest.modeSelector.online).toBe(false);
        expect(latest.modeSelector.agentSwitcher?.options).toEqual([]);
        act(() => latest.modeSelector.onModelChange('gpt-6.3-astra'));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('uses explicit Codex model effort options, closes popover when pane is inactive, and exposes Codex account lookup error retry (V2R1-P2-1, V2R1-P2-12, V2R1-P2-13)', () => {
        const parent = makeParentSession();
        parent.metadata!.models = [
            { code: 'gpt-6.1-sol', value: 'GPT-6.1 Sol', supportedEffortLevels: ['low', 'medium'] },
            { code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', supportedEffortLevels: ['high', 'ultra'] },
        ];
        mocks.sessions = [parent];
        let latest!: ReturnType<typeof useSideChatDraftModeSelector>;

        function Harness({ active = true, expectedProfile }: { active?: boolean; expectedProfile?: string | null }) {
            latest = useSideChatDraftModeSelector({
                parentSession: parent,
                draftId: 'draft-2',
                agent: 'codex',
                modelMode: 'gpt-6.3-astra',
                effortLevel: null,
                fastMode: false,
                expectedCodexAccountProfileId: expectedProfile,
                magpieModel: null,
                launchLocked: false,
                active,
                onChange: vi.fn(),
            });
            return null;
        }

        // Explicit Codex model uses ITS OWN effort levels (high/ultra), not gpt-6.1-sol's (low/medium) (V2R1-P2-1)
        act(() => root.render(<Harness expectedProfile="codex-prof-1" />));
        expect(latest.modeSelector.model?.key).toBe('gpt-6.3-astra');
        expect(latest.modeSelector.effortOptions.map(o => o.key)).toEqual(['default', 'high', 'ultra']);
        expect(latest.effectiveModelMode).toBe('gpt-6.3-astra');

        // Collapsing right pane (active=false) marks modeSelector offline so its portal closes (V2R1-P2-12)
        act(() => root.render(<Harness active={false} expectedProfile="codex-prof-1" />));
        expect(latest.modeSelector.online).toBe(false);

        // Codex account lookup failure exposes codexAccountError + retryCodexAccounts (V2R1-P2-13)
        mocks.codexError = 'codex-account-operation-failed';
        act(() => root.render(<Harness active />));
        expect(latest.codexAccountLoading).toBe(false);
        expect(latest.codexAccountError).toBe(true);
        expect(latest.codexProfileUnresolved).toBe(true);
        expect(latest.retryCodexAccounts).toBe(mocks.codexReload);
    });

    it('preserves explicit default (CLI Automatic) sentinel distinct from inherited defaults (V2R3-P2-2)', () => {
        const parent = makeParentSession();
        parent.metadata!.models = [
            { code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', supportedEffortLevels: ['low', 'high'] },
        ];
        mocks.sessions = [parent];
        mocks.agentDefaults = { codex: { modelMode: 'gpt-6.3-astra', effortLevel: 'high' } };
        const onChange = vi.fn();
        let latest!: ReturnType<typeof useSideChatDraftModeSelector>;

        function Harness({ modelMode, effortLevel }: { modelMode: string | null; effortLevel: string | null }) {
            latest = useSideChatDraftModeSelector({
                parentSession: parent,
                draftId: 'draft-default-sentinel',
                agent: 'codex',
                modelMode,
                effortLevel,
                fastMode: false,
                expectedCodexAccountProfileId: 'codex-prof-1',
                magpieModel: null,
                launchLocked: false,
                active: true,
                onChange,
            });
            return null;
        }

        // Unconfigured draft inherits agentDefaultOverrides (gpt-6.3-astra / high)
        act(() => root.render(<Harness modelMode={null} effortLevel={null} />));
        expect(latest.effectiveModelMode).toBe('gpt-6.3-astra');
        expect(latest.effectiveEffortLevel).toBe('high');

        // Clicking Automatic emits explicit `'default'` instead of null
        act(() => latest.modeSelector.onModelChange('default'));
        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ modelMode: 'default' }));

        // Persisted `'default'` sentinel stays `'default'` and is NOT overwritten by agentDefaultOverrides
        act(() => root.render(<Harness modelMode="default" effortLevel="default" />));
        expect(latest.effectiveModelMode).toBe('default');
        expect(latest.effectiveEffortLevel).toBe('default');
        expect(latest.modeSelector.model?.key).toBe('default');
    });

    it('preserves Codex fast-mode capability (⚡) for Magpie and archived native Codex parents while catalog loads', () => {
        const magpieParent = makeParentSession();
        magpieParent.metadata!.codexMagpieConnection = true;
        magpieParent.metadata!.codexAccountProfileId = undefined;
        magpieParent.metadata!.models = [
            {
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3 Astra',
                supportedEffortLevels: ['low', 'medium', 'high', 'ultra'],
                serviceTiers: [{ id: 'priority', name: 'Fast' }],
            },
        ];
        mocks.sessions = [magpieParent];
        mocks.magpieCatalog = null;
        let latest!: ReturnType<typeof useSideChatDraftModeSelector>;

        function MagpieHarness() {
            latest = useSideChatDraftModeSelector({
                parentSession: magpieParent,
                draftId: 'draft-fast-magpie',
                agent: 'codex',
                modelMode: 'gpt-6.3-astra',
                effortLevel: 'ultra',
                fastMode: true,
                expectedCodexAccountProfileId: null,
                magpieModel: 'gpt-6.3-astra',
                launchLocked: false,
                active: true,
                onChange: vi.fn(),
            });
            return null;
        }

        act(() => root.render(<MagpieHarness />));
        expect(latest.modeSelector.supportsFast).toBe(true);
        expect(latest.effectiveFastMode).toBe(true);

        // Native Codex archived parent on different profile still resolves fast capability from same-connection parent metadata
        const nativeParent = makeParentSession();
        nativeParent.metadata!.codexAccountProfileId = 'old-profile';
        nativeParent.metadata!.models = [
            {
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3 Astra',
                supportedEffortLevels: ['high', 'ultra'],
                serviceTiers: [{ id: 'priority', name: 'Fast' }],
            },
        ];
        mocks.sessions = [nativeParent];
        mocks.codexProfile = 'new-profile';

        function NativeHarness() {
            latest = useSideChatDraftModeSelector({
                parentSession: nativeParent,
                draftId: 'draft-fast-native',
                agent: 'codex',
                modelMode: 'gpt-6.3-astra',
                effortLevel: 'ultra',
                fastMode: false,
                expectedCodexAccountProfileId: 'new-profile',
                magpieModel: null,
                launchLocked: false,
                active: true,
                onChange: vi.fn(),
            });
            return null;
        }

        act(() => root.render(<NativeHarness />));
        expect(latest.modeSelector.supportsFast).toBe(true);
    });

    it('discovers live Codex models, effort levels, Fast support, and refresh without historical Codex sessions while gating on active', async () => {
        const claudeParent = makeParentSession();
        claudeParent.metadata!.flavor = 'claude';
        claudeParent.metadata!.models = undefined;
        mocks.sessions = [];
        mocks.codexModelCatalog = 1;
        mocks.codexCatalog = {
            source: 'codex-native',
            observedAt: Date.now(),
            profileId: 'codex-prof-1',
            models: [{
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3 Astra',
                isDefault: true,
                supportedEffortLevels: ['low', 'high', 'ultra'],
                serviceTiers: [{ id: 'priority', name: 'Fast' }],
            }],
        };
        let latest!: ReturnType<typeof useSideChatDraftModeSelector>;

        function Harness({ active }: { active: boolean }) {
            latest = useSideChatDraftModeSelector({
                parentSession: claudeParent,
                draftId: 'draft-live-codex',
                agent: 'codex',
                modelMode: null,
                effortLevel: null,
                fastMode: false,
                expectedCodexAccountProfileId: 'codex-prof-1',
                magpieModel: null,
                launchLocked: false,
                active,
                onChange: vi.fn(),
            });
            return null;
        }

        act(() => root.render(<Harness active={false} />));
        expect(mocks.codexCatalogArgs).toMatchObject({ enabled: false });
        expect(latest.modeSelector.modelOptions.map(m => m.key)).toEqual(['default']);

        act(() => root.render(<Harness active={true} />));
        expect(mocks.codexCatalogArgs).toMatchObject({
            machineId: 'm-1',
            directory: '/repo',
            accountScopeKey: 'codex-prof-1',
            expectedCodexAccountProfileId: 'codex-prof-1',
            enabled: true,
        });
        expect(latest.modeSelector.modelOptions.map(m => m.key)).toEqual(['gpt-6.3-astra']);
        expect(latest.modeSelector.effortOptions.map(e => e.key)).toContain('ultra');
        expect(latest.modeSelector.supportsFast).toBe(true);
        await act(async () => { await latest.modeSelector.onRefreshModels?.(); });
        expect(mocks.codexRefresh).toHaveBeenCalledOnce();
    });
});
