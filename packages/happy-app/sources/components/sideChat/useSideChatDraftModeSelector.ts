import * as React from 'react';
import { t } from '@/text';
import { useAllSessions, useMachine, useSetting } from '@/sync/storage';
import type { Metadata, Session } from '@/sync/storageTypes';
import { resolvePortableForkAgent, type PortableForkAgent } from '@/sync/portableForkRuntime';
import { enabledCodingAgents } from '@/utils/codingAgentSelection';
import { buildCodexCatalogMetadata, getLatestSessionModelMetadata } from '@/utils/newSessionModelMetadata';
import { resolveNewSessionModeSelection } from '@/utils/newSessionModeSelection';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import { codexCatalogDefault, getEffortLevelsForModel, getSuggestedModelModes, type ModeOption } from '@/components/modelModeOptions';
import { isMachineOnline } from '@/utils/machineUtils';
import { supportsCodexFast } from '@/utils/codexFast';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useCodexModelCatalog } from '@/hooks/useCodexModelCatalog';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
import { useMagpieModelCatalog } from '@/hooks/useMagpieModelCatalog';
import type { SessionComposerModeSelectorConfig } from '@/components/SessionComposerModeSelector';

export const SIDE_CHAT_AGENT_DISPLAY_LABELS: Record<PortableForkAgent, string> = {
    antigravity: 'Antigravity',
    codex: 'Codex',
    claude: 'Claude Code',
    opencode: 'OpenCode',
    gemini: 'Gemini',
};

const SELECTABLE_SIDE_CHAT_AGENTS: Array<{ key: PortableForkAgent; label: string }> = [
    { key: 'antigravity', label: 'Antigravity' },
    { key: 'codex', label: 'Codex' },
    { key: 'claude', label: 'Claude Code' },
    { key: 'opencode', label: 'OpenCode' },
];

export type SideChatDraftSelectionPatch = {
    agent: PortableForkAgent;
    modelMode: string | null;
    effortLevel: string | null;
    fastMode: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    targetPermissionMode?: string | null;
};

/**
 * Builds Paws's real `SessionComposerModeSelectorConfig` for an unmaterialized
 * side-chat draft so the draft composer reuses the exact same model, effort,
 * fast-mode, Magpie, and coding-agent switcher UI as the main session.
 */
export function useSideChatDraftModeSelector({
    parentSession,
    draftId,
    agent,
    modelMode,
    effortLevel,
    fastMode,
    expectedCodexAccountProfileId,
    magpieModel,
    launchLocked,
    active = true,
    onChange,
}: {
    parentSession: Session;
    draftId: string;
    agent: PortableForkAgent;
    modelMode: string | null;
    effortLevel: string | null;
    fastMode: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    launchLocked: boolean;
    /** False when the right pane is collapsed, unfocused, or showing another tab (V2R1-P2-12). */
    active?: boolean;
    onChange: (patch: SideChatDraftSelectionPatch) => void;
}): {
    modeSelector: SessionComposerModeSelectorConfig;
    liveCodexProfile: string | null | undefined;
    codexProfileUnresolved: boolean;
    codexAccountLoading: boolean;
    codexAccountError: boolean;
    retryCodexAccounts: (() => Promise<boolean | void>) | undefined;
    effectiveModelMode: string | null;
    effectiveEffortLevel: string | null;
    effectiveFastMode: boolean;
    machineOnline: boolean;
} {
    const machineId = parentSession.metadata?.machineId ?? null;
    const directory = parentSession.metadata?.path ?? null;
    const machine = useMachine(machineId ?? '');
    const online = Boolean(machine && isMachineOnline(machine));
    const configured = useSetting('codingAgentMachines');
    const defaults = useSetting('agentDefaultOverrides');
    const sessions = useAllSessions();
    const accounts = useCodexAccounts();
    const accountProfile: string | null | undefined = accounts.loading || accounts.error
        ? undefined
        : accounts.bindings.find(b => b.machineId === machineId)?.profileId ?? null;
    const parentAgent = resolvePortableForkAgent(parentSession.metadata?.flavor) ?? 'claude';
    const useMagpie = agent === 'codex' && Boolean(magpieModel);

    const agentChoices = React.useMemo(() => {
        const selectable = enabledCodingAgents(
            SELECTABLE_SIDE_CHAT_AGENTS,
            machineId,
            configured,
            machine?.metadata?.cliAvailability,
        );
        const byKey = new Map<PortableForkAgent, { key: PortableForkAgent; label: string }>();
        for (const item of selectable) {
            byKey.set(item.key as PortableForkAgent, { key: item.key as PortableForkAgent, label: item.label });
        }
        if (!byKey.has(parentAgent)) {
            byKey.set(parentAgent, { key: parentAgent, label: SIDE_CHAT_AGENT_DISPLAY_LABELS[parentAgent] });
        }
        if (!byKey.has(agent)) {
            byKey.set(agent, { key: agent, label: SIDE_CHAT_AGENT_DISPLAY_LABELS[agent] });
        }
        return [
            ...SELECTABLE_SIDE_CHAT_AGENTS,
            ...(byKey.has('gemini') ? [{ key: 'gemini' as const, label: SIDE_CHAT_AGENT_DISPLAY_LABELS.gemini }] : []),
        ].filter(item => byKey.has(item.key));
    }, [agent, configured, machine?.metadata?.cliAvailability, machineId, parentAgent]);

    const discoverMagpie = agent === 'codex' && online && Boolean(machine?.metadata?.magpieModelCatalog);
    const magpie = useMagpieModelCatalog(machineId, directory, discoverMagpie);
    React.useEffect(() => {
        if (discoverMagpie && active && !magpie.catalog) {
            void magpie.refresh();
        }
    }, [active, discoverMagpie, magpie.catalog, magpie.refresh]);
    const magpieMetadata: Metadata | null = magpie.catalog
        ? { path: directory ?? '', host: '', flavor: 'codex', ...magpie.catalog }
        : (useMagpie && parentSession.metadata?.codexMagpieConnection && parentSession.metadata?.models?.length
            ? parentSession.metadata
            : null);
    const magpieModels = React.useMemo(
        () => (magpieMetadata ? getSuggestedModelModes('codex', magpieMetadata, t) : []),
        [magpieMetadata],
    );

    const claude = useClaudeModelCatalog({ machineId, directory, enabled: agent === 'claude' && online });
    const antigravity = useAntigravityModelCatalog({ machineId, directory, enabled: agent === 'antigravity' && online });
    const canDiscoverCodex = agent === 'codex'
        && online
        && active
        && accountProfile !== undefined
        && machine?.metadata?.codexModelCatalog === 1
        && Boolean(directory);
    const codex = useCodexModelCatalog({
        machineId,
        directory,
        accountScopeKey: accountProfile ?? null,
        expectedCodexAccountProfileId: accountProfile,
        enabled: canDiscoverCodex,
        cacheEnabled: agent === 'codex'
            && accountProfile !== undefined
            && Boolean(directory),
    });

    const latestMetadata = React.useMemo(() => {
        if (agent === parentAgent && parentSession.metadata?.models?.length) {
            // Only reuse parent Codex catalog when connection & profile still match the live machine binding (R1-P1-5).
            if (agent !== 'codex' || (
                !parentSession.metadata?.codexMagpieConnection
                && (parentSession.metadata?.codexAccountProfileId ?? null) === accountProfile
            )) {
                return parentSession.metadata;
            }
        }
        return getLatestSessionModelMetadata({
            sessions,
            selectedMachineId: machineId,
            agent,
            codexAccountProfileId: accountProfile,
        });
    }, [accountProfile, agent, machineId, parentAgent, parentSession.metadata, sessions]);

    const codexMetadata: Metadata | null = React.useMemo(() => {
        if (agent === 'codex' && codex.catalog) {
            return buildCodexCatalogMetadata({
                catalog: codex.catalog,
                fallbackMetadata: latestMetadata,
                host: latestMetadata?.host ?? machine?.metadata?.host ?? '',
                path: directory ?? '',
                machineId,
                codexAccountProfileId: accountProfile,
            });
        }
        return latestMetadata;
    }, [accountProfile, agent, codex.catalog, directory, latestMetadata, machine?.metadata?.host, machineId]);

    const modelMetadata: Metadata | null = React.useMemo(() => {
        if (useMagpie) return magpieMetadata;
        if (agent === 'antigravity' && antigravity.catalog) {
            return {
                host: latestMetadata?.host ?? '',
                path: directory ?? '',
                flavor: 'antigravity',
                ...antigravity.catalog,
                modelsUpdatedAt: antigravity.catalog.observedAt,
            };
        }
        if (agent === 'codex') return codexMetadata;
        if (agent === 'claude' && claude.catalog) {
            return {
                ...latestMetadata,
                host: latestMetadata?.host ?? '',
                path: directory ?? '',
                flavor: 'claude',
                models: claude.catalog.models,
                modelsUpdatedAt: claude.catalog.observedAt,
            };
        }
        return latestMetadata;
    }, [agent, antigravity.catalog, claude.catalog, codexMetadata, directory, latestMetadata, magpieMetadata, useMagpie]);

    const nativeModels = React.useMemo<ModeOption[]>(() => {
        if (agent === 'antigravity' && antigravity.catalog?.models.length === 0) return [];
        if (agent === 'codex' && (accountProfile === undefined || !codexMetadata?.models?.length)) {
            return [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }];
        }
        const suggested = getSuggestedModelModes(agent, useMagpie ? codexMetadata : modelMetadata, t);
        return suggested.length > 0
            ? suggested
            : [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }];
    }, [accountProfile, agent, antigravity.catalog?.models.length, codexMetadata, modelMetadata, useMagpie]);

    const magpieRoutes = React.useMemo<ModeOption[]>(
        () => (agent === 'codex'
            ? magpieModels.map(model => ({ ...model, key: `magpie::${model.key}`, connectionLabel: 'Magpie' }))
            : []),
        [agent, magpieModels],
    );

    const activeModels = useMagpie ? magpieModels : nativeModels;
    const effectiveDefaults = React.useMemo(
        () => resolveAgentDefaultConfig(defaults, agent),
        [agent, defaults],
    );
    const activeModelInput = useMagpie ? magpieModel : modelMode;
    // Pass matching DraftModeSelection metadata for ANY explicit selection (including explicit
    // `'default'` Automatic) so resolveNewSessionModeSelection preserves explicit Automatic
    // instead of silently inheriting concrete agentDefaultOverrides (V2R1-P2-1, V2R3-P2-2).
    const selection = React.useMemo(() => resolveNewSessionModeSelection({
        agent,
        permissionMode: undefined,
        modelMode: activeModelInput,
        effortLevel,
        agentDefaultOverrides: defaults,
        modelSelection: activeModelInput !== null && activeModelInput !== undefined
            ? { agent, defaultValue: effectiveDefaults.modelMode }
            : undefined,
        effortSelection: effortLevel !== null && effortLevel !== undefined
            ? { agent, defaultValue: effectiveDefaults.effortLevel }
            : undefined,
        modelOptions: activeModels,
        effortMetadata: modelMetadata,
    }), [activeModelInput, activeModels, agent, defaults, effectiveDefaults.effortLevel, effectiveDefaults.modelMode, effortLevel, modelMetadata]);

    // Single canonical effective model key shared across displayed label, effort options,
    // fast-mode support, and launch materialization (V2R1-P2-1, V2R3-P2-2).
    const effectiveModelKey = React.useMemo(() => {
        if (useMagpie && magpieModel) return magpieModel;
        if (modelMode === 'default') return 'default';
        if (modelMode) return modelMode;
        return selection.modelMode || 'default';
    }, [magpieModel, modelMode, selection.modelMode, useMagpie]);

    // For fast-mode and effort capability metadata, fall back to same-connection parent metadata
    // when live catalog lookup is still loading, missing the selected model, or parent is archived
    // so ⚡ fast-mode aligns with Main Chat without leaking Magpie-only models into native Codex lists (V2R1-P2-2).
    const capabilityMetadata: Metadata | null = React.useMemo(() => {
        const resolvedCode = effectiveModelKey === 'default' ? modelMetadata?.currentModelCode : effectiveModelKey;
        const hasMatchInModelMetadata = Boolean(
            modelMetadata?.models?.length
            && (!resolvedCode || modelMetadata.models.some(m => m.code === resolvedCode)),
        );
        if (hasMatchInModelMetadata) return modelMetadata;
        if (
            agent === 'codex'
            && parentAgent === 'codex'
            && Boolean(parentSession.metadata?.codexMagpieConnection) === useMagpie
            && parentSession.metadata?.models?.length
        ) {
            return parentSession.metadata;
        }
        return modelMetadata;
    }, [agent, effectiveModelKey, modelMetadata, parentAgent, parentSession.metadata, useMagpie]);

    const effortOptions = React.useMemo(
        () => getEffortLevelsForModel(agent, effectiveModelKey, capabilityMetadata),
        [agent, capabilityMetadata, effectiveModelKey],
    );

    const options = React.useMemo<ModeOption[]>(() => {
        const sourceModels = nativeModels.map(model => ({
            ...model,
            ...(magpieRoutes.length && agent === 'codex'
                ? { connectionLabel: accountProfile ? 'ChatGPT' : 'Codex' }
                : {}),
        }));
        return [...sourceModels, ...magpieRoutes];
    }, [accountProfile, agent, magpieRoutes, nativeModels]);

    const displayedModel: ModeOption | null = React.useMemo(() => {
        if (useMagpie && magpieModel) {
            const matched = magpieModels.find(model => model.key === magpieModel);
            return { key: `magpie::${magpieModel}`, name: matched?.name ?? magpieModel };
        }
        if (effectiveModelKey && effectiveModelKey !== 'default') {
            return nativeModels.find(model => model.key === effectiveModelKey) ?? { key: effectiveModelKey, name: effectiveModelKey };
        }
        if (effectiveModelKey === 'default') {
            return nativeModels.find(model => model.key === 'default')
                ?? { key: 'default', name: t('agentInput.model.cliAutomatic') };
        }
        return nativeModels.find(model => model.key === 'default')
            ?? nativeModels[0]
            ?? { key: 'default', name: t('agentInput.model.cliAutomatic') };
    }, [effectiveModelKey, magpieModel, magpieModels, nativeModels, useMagpie]);

    const displayedEffort = React.useMemo(() => {
        const explicitMatch = effortLevel ? effortOptions.find(option => option.key === effortLevel) : undefined;
        if (explicitMatch) return explicitMatch;
        return effortOptions.find(option => option.key === selection.effortLevel) ?? null;
    }, [effortLevel, effortOptions, selection.effortLevel]);

    // Preserve the explicit `'default'` Automatic sentinel through persistence & materialization
    // distinct from `null` (inherit defaults) so concrete `agentDefaultOverrides` cannot overwrite
    // an explicit Automatic pick while unconfigured drafts still serialize as `null` (V2R3-P2-2).
    const effectiveModelMode = useMagpie
        ? (magpieModel ?? null)
        : modelMode === 'default'
            ? 'default'
            : (effectiveModelKey && effectiveModelKey !== 'default' ? effectiveModelKey : null);
    // Freeze ONLY validated selector output matching the displayed controls (preserving explicit
    // `'default'` Automatic while rejecting unsupported stale effort slugs) (V2R2-P2-2, V2R3-P2-2).
    const effectiveEffortLevel = effortLevel === 'default'
        ? 'default'
        : (displayedEffort ? displayedEffort.key : null);

    const supportsFast = supportsCodexFast(capabilityMetadata, effectiveModelKey);
    const effectiveFastMode = Boolean(fastMode && supportsFast);
    const needsLiveCodexProfile = agent === 'codex'
        && !useMagpie
        && expectedCodexAccountProfileId === undefined;
    const codexAccountLoading = needsLiveCodexProfile && accounts.loading;
    const codexAccountError = needsLiveCodexProfile && !accounts.loading && Boolean(accounts.error);
    const codexProfileUnresolved = codexAccountLoading || codexAccountError;

    const handleSelectAgent = React.useCallback((nextKey: string) => {
        if (!active || launchLocked) return;
        const target = agentChoices.find(choice => choice.key === nextKey);
        if (!target || (target.key === agent && !useMagpie)) return;
        onChange({
            agent: target.key,
            modelMode: null,
            effortLevel: null,
            fastMode: false,
            magpieModel: null,
            targetPermissionMode: undefined,
            expectedCodexAccountProfileId: target.key === 'codex' ? accountProfile : undefined,
        });
    }, [accountProfile, active, agent, agentChoices, launchLocked, onChange, useMagpie]);

    const handleModelChange = React.useCallback((key: string) => {
        if (!active || launchLocked) return;
        if (key.startsWith('magpie::')) {
            const modelId = key.slice('magpie::'.length);
            if (!magpieModels.some(model => model.key === modelId)) return;
            onChange({
                agent: 'codex',
                modelMode: modelId,
                effortLevel: null,
                fastMode: fastMode && supportsCodexFast(magpieMetadata, modelId),
                magpieModel: modelId,
                expectedCodexAccountProfileId: null,
            });
            return;
        }
        // Preserve explicit `'default'` (CLI Automatic) distinct from `null` (inherit defaults) (V2R3-P2-2).
        const nextModelMode = key;
        onChange({
            agent,
            modelMode: nextModelMode,
            effortLevel: null,
            fastMode: false,
            magpieModel: null,
            expectedCodexAccountProfileId: agent === 'codex' ? accountProfile : undefined,
        });
    }, [accountProfile, active, agent, fastMode, launchLocked, magpieMetadata, magpieModels, onChange]);

    const handleEffortChange = React.useCallback((key: string) => {
        if (!active || launchLocked) return;
        onChange({
            agent,
            modelMode,
            effortLevel: key,
            fastMode,
            magpieModel,
            expectedCodexAccountProfileId: agent === 'codex' ? (useMagpie ? null : accountProfile) : undefined,
        });
    }, [accountProfile, active, agent, fastMode, launchLocked, magpieModel, modelMode, onChange, useMagpie]);

    const handleFastModeChange = React.useCallback((enabled: boolean) => {
        if (!active || launchLocked) return;
        onChange({
            agent,
            modelMode,
            effortLevel,
            fastMode: enabled,
            magpieModel,
            expectedCodexAccountProfileId: agent === 'codex' ? (useMagpie ? null : accountProfile) : undefined,
        });
    }, [accountProfile, active, agent, effortLevel, launchLocked, magpieModel, modelMode, onChange, useMagpie]);

    const defaultResetModel = agent === 'codex' && !useMagpie
        ? codexCatalogDefault(nativeModels, effectiveDefaults.modelMode) : undefined;
    const defaultResetEffort = defaultResetModel
        ? getEffortLevelsForModel('codex', defaultResetModel.key, modelMetadata).find(option => option.key === effectiveDefaults.effortLevel)
        : undefined;
    // Atomic single-patch reset so resetting Codex model + effort + fastMode never suffers
    // stale-closure clobbering across separate callbacks (V2R2-P2-8).
    const handleReset = React.useMemo(() => {
        if (agent !== 'codex' || !defaultResetModel) return undefined;
        return () => {
            if (!active || launchLocked) return;
            onChange({
                agent: 'codex',
                modelMode: defaultResetModel.key,
                effortLevel: defaultResetEffort?.key ?? 'default',
                fastMode: false,
                magpieModel: null,
                expectedCodexAccountProfileId: accountProfile,
            });
        };
    }, [accountProfile, active, agent, defaultResetEffort, defaultResetModel, launchLocked, onChange]);

    const refreshCurrent = agent === 'claude'
        ? claude.refresh
        : agent === 'antigravity'
            ? antigravity.refresh
            : canDiscoverCodex
                ? codex.refresh
                : undefined;
    const onRefreshModels = React.useMemo(() => {
        if (!discoverMagpie && !refreshCurrent) return undefined;
        return async () => {
            const results = await Promise.allSettled([
                discoverMagpie ? magpie.refresh() : Promise.resolve(),
                refreshCurrent ? refreshCurrent() : Promise.resolve(),
            ]);
            const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
            if (rejected) throw rejected.reason;
        };
    }, [discoverMagpie, magpie.refresh, refreshCurrent]);

    const modeSelector = React.useMemo<SessionComposerModeSelectorConfig>(() => ({
        ownerScope: `sidechat-draft:${draftId}`,
        refreshScope: `sidechat-draft:${draftId}:${agent}:${agent === 'codex' ? (accountProfile ?? 'unbound') : ''}`,
        online: online && active && !launchLocked,
        unifiedCodex: agent === 'codex',
        preferModelList: options.length > 1,
        model: displayedModel,
        modelOptions: options,
        modelsLoading: (agent === 'antigravity' && antigravity.loading)
            || (canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codex.loading),
        modelsError: (agent === 'antigravity' && antigravity.error)
            || (agent === 'claude' && claude.error)
            || (canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codex.error),
        effort: displayedEffort,
        effortOptions,
        fastMode: effectiveFastMode,
        supportsFast,
        onReset: handleReset,
        onModelChange: handleModelChange,
        onEffortChange: handleEffortChange,
        onFastModeChange: handleFastModeChange,
        onRefreshModels,
        onOpenModels: agent === 'antigravity' ? antigravity.ensureFresh : undefined,
        agentSwitcher: {
            id: agent,
            current: useMagpie ? 'Magpie' : SIDE_CHAT_AGENT_DISPLAY_LABELS[agent],
            options: launchLocked ? [] : agentChoices,
            onSelect: handleSelectAgent,
        },
    }), [
        accountProfile,
        active,
        agent,
        agentChoices,
        antigravity.ensureFresh,
        antigravity.error,
        antigravity.loading,
        canDiscoverCodex,
        claude.error,
        codex.error,
        codex.loading,
        codexMetadata?.models?.length,
        displayedEffort,
        displayedModel,
        draftId,
        effectiveFastMode,
        effortOptions,
        handleEffortChange,
        handleFastModeChange,
        handleModelChange,
        handleReset,
        handleSelectAgent,
        launchLocked,
        onRefreshModels,
        online,
        options,
        supportsFast,
        useMagpie,
    ]);

    return {
        modeSelector,
        liveCodexProfile: accountProfile,
        codexProfileUnresolved,
        codexAccountLoading,
        codexAccountError,
        retryCodexAccounts: accounts.reload,
        effectiveModelMode,
        effectiveEffortLevel,
        effectiveFastMode,
        machineOnline: online,
    };
}
