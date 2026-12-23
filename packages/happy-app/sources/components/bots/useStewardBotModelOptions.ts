import * as React from 'react';
import type { GoalAuthorAgent } from '@slopus/happy-wire';
import { mapMetadataOptions } from '@/components/modelModeOptions';
import type { SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useCodexModelCatalog } from '@/hooks/useCodexModelCatalog';
import { useAllMachines } from '@/sync/storage';
import type { Metadata } from '@/sync/storageTypes';
import { t } from '@/text';
import { isMachineOnline } from '@/utils/machineUtils';

export interface UseStewardBotModelOptionsArgs {
    agent: GoalAuthorAgent;
    machineId: string | null;
    directory?: string | null;
    selectedModel: string;
    selectedEffort: string;
    enabled?: boolean;
}

export interface StewardBotModelOptionsResult {
    modelOptions: SettingsSelectOption<string>[];
    effortOptions: SettingsSelectOption<string>[];
    modelDisplayLabel?: string;
    effortDisplayLabel?: string;
    loading: boolean;
    error: boolean;
    verified: boolean;
    canRefresh: boolean;
    refresh: () => Promise<void>;
    staleModelSelected: boolean;
    staleEffortSelected: boolean;
}

/**
 * Live model & effort options for Steward Bot creation/editing.
 * Strictly obeys docs/development/agent-and-model-catalog-standard.md:
 * - Zero hardcoded static model lists
 * - Scoped by (machineId, directory, Codex account)
 * - Same-source effort levels from the active live catalog
 * - Single-shot manual refresh only (never a polling timer)
 * - Preserves saved historical selections while loading/offline or when stale
 */
export function useStewardBotModelOptions(args: UseStewardBotModelOptionsArgs): StewardBotModelOptionsResult {
    const {
        agent,
        machineId,
        directory,
        selectedModel,
        selectedEffort,
        enabled = true,
    } = args;

    const machines = useAllMachines();
    const machine = React.useMemo(
        () => machines.find((item) => item.id === machineId) ?? null,
        [machines, machineId],
    );
    const online = Boolean(machine && isMachineOnline(machine));
    const catalogDirectory = React.useMemo(
        () => directory?.trim() || machine?.metadata?.homeDir || null,
        [directory, machine?.metadata?.homeDir],
    );

    const codexAccounts = useCodexAccounts();
    const codexAccountProfileId = codexAccounts.loading || codexAccounts.error
        ? undefined
        : codexAccounts.bindings.find((binding) => binding.machineId === machineId)?.profileId ?? null;

    const codexCatalog = useCodexModelCatalog({
        machineId,
        directory: catalogDirectory,
        accountScopeKey: codexAccountProfileId ?? null,
        expectedCodexAccountProfileId: codexAccountProfileId,
        enabled: enabled
            && agent === 'codex'
            && online
            && !codexAccounts.loading
            && !codexAccounts.error
            && machine?.metadata?.codexModelCatalog === 1
            && Boolean(catalogDirectory),
        cacheEnabled: enabled
            && agent === 'codex'
            && !codexAccounts.loading
            && !codexAccounts.error
            && Boolean(catalogDirectory),
    });

    const antigravityCatalog = useAntigravityModelCatalog({
        machineId,
        directory: catalogDirectory,
        enabled: enabled
            && agent === 'antigravity'
            && online
            && machine?.metadata?.antigravityModelCatalog === 1
            && Boolean(catalogDirectory),
    });

    const claudeCatalog = useClaudeModelCatalog({
        machineId,
        directory: catalogDirectory,
        enabled: enabled
            && agent === 'claude'
            && online
            && Boolean(catalogDirectory),
    });

    const activeState = React.useMemo(() => {
        if (agent === 'codex') {
            const catalog = codexCatalog.catalog;
            const metadata: Metadata | null = catalog ? {
                host: machine?.metadata?.host ?? '',
                path: catalogDirectory ?? '',
                flavor: 'codex',
                models: catalog.models,
                modelsUpdatedAt: catalog.observedAt,
            } as Metadata : null;
            return {
                models: catalog?.models.length ? mapMetadataOptions(catalog.models) : [],
                metadata,
                loading: codexCatalog.loading,
                error: codexCatalog.error,
                verified: Boolean(codexCatalog.fresh && catalog?.models.length),
                canRefresh: Boolean(
                    enabled
                    && online
                    && !codexAccounts.loading
                    && !codexAccounts.error
                    && machine?.metadata?.codexModelCatalog === 1
                    && catalogDirectory,
                ),
                refresh: codexCatalog.refresh,
            };
        }
        if (agent === 'antigravity') {
            const catalog = antigravityCatalog.catalog;
            const metadata: Metadata | null = catalog ? {
                host: machine?.metadata?.host ?? '',
                path: catalogDirectory ?? '',
                flavor: 'antigravity',
                models: catalog.models,
                modelsUpdatedAt: catalog.observedAt,
                currentModelCode: catalog.currentModelCode ?? undefined,
                thoughtLevels: catalog.thoughtLevels,
                currentThoughtLevelCode: catalog.currentThoughtLevelCode ?? undefined,
            } as Metadata : null;
            return {
                models: catalog?.models.length ? mapMetadataOptions(catalog.models) : [],
                metadata,
                loading: antigravityCatalog.loading,
                error: antigravityCatalog.error,
                verified: Boolean(antigravityCatalog.verified && catalog?.models.length),
                canRefresh: Boolean(
                    enabled
                    && online
                    && machine?.metadata?.antigravityModelCatalog === 1
                    && catalogDirectory,
                ),
                refresh: antigravityCatalog.refresh,
            };
        }
        const catalog = claudeCatalog.catalog;
        const metadata: Metadata | null = catalog ? {
            host: machine?.metadata?.host ?? '',
            path: catalogDirectory ?? '',
            flavor: 'claude',
            models: catalog.models,
            modelsUpdatedAt: catalog.observedAt,
        } as Metadata : null;
        return {
            models: catalog?.models.length ? mapMetadataOptions(catalog.models) : [],
            metadata,
            loading: claudeCatalog.loading,
            error: claudeCatalog.error,
            verified: Boolean(!claudeCatalog.loading && !claudeCatalog.error && catalog?.models.length),
            canRefresh: Boolean(enabled && online && catalogDirectory),
            refresh: claudeCatalog.refresh,
        };
    }, [
        agent,
        antigravityCatalog.catalog,
        antigravityCatalog.error,
        antigravityCatalog.loading,
        antigravityCatalog.refresh,
        antigravityCatalog.verified,
        catalogDirectory,
        claudeCatalog.catalog,
        claudeCatalog.error,
        claudeCatalog.loading,
        claudeCatalog.refresh,
        codexAccounts.error,
        codexAccounts.loading,
        codexCatalog.catalog,
        codexCatalog.error,
        codexCatalog.fresh,
        codexCatalog.loading,
        codexCatalog.refresh,
        enabled,
        machine?.metadata?.antigravityModelCatalog,
        machine?.metadata?.codexModelCatalog,
        machine?.metadata?.host,
        online,
    ]);

    const defaultLabel = t('stewardBot.engineDefaultOption');

    const modelOptions = React.useMemo<SettingsSelectOption<string>[]>(() => {
        const list: SettingsSelectOption<string>[] = [
            {
                value: '',
                label: defaultLabel,
                testID: 'steward-bot-model-option-default',
            },
        ];
        for (const item of activeState.models) {
            list.push({
                value: item.key,
                label: item.name,
                description: item.description ?? undefined,
                testID: `steward-bot-model-option-${item.key}`,
            });
        }
        return list;
    }, [activeState.models, defaultLabel]);

    const effortResolution = React.useMemo<{
        options: SettingsSelectOption<string>[];
        explicitForModel: boolean;
    }>(() => {
        const list: SettingsSelectOption<string>[] = [
            {
                value: '',
                label: defaultLabel,
                testID: 'steward-bot-effort-option-default',
            },
        ];
        const metadata = activeState.metadata;
        if (!metadata) return { options: list, explicitForModel: false };

        let rawLevels: Array<{ key: string; name: string; description?: string | null }> = [];
        let explicitForModel = false;

        if (selectedModel) {
            const modelEntry = metadata.models?.find((m) => m.code === selectedModel);
            if (agent === 'antigravity') {
                if (metadata.currentModelCode === selectedModel && metadata.thoughtLevels !== undefined) {
                    rawLevels = mapMetadataOptions(metadata.thoughtLevels);
                    explicitForModel = true;
                } else if (modelEntry?.supportedEffortLevels !== undefined) {
                    rawLevels = modelEntry.supportedEffortLevels.map((key) => ({ key, name: key }));
                    explicitForModel = true;
                } else if (metadata.thoughtLevels?.length) {
                    // Non-current Antigravity model does not advertise its own effort list until activated;
                    // surface live thoughtLevels from the same catalog without marking saved effort stale.
                    rawLevels = mapMetadataOptions(metadata.thoughtLevels);
                    explicitForModel = false;
                }
            } else if (modelEntry?.supportedEffortLevels !== undefined) {
                rawLevels = modelEntry.supportedEffortLevels.map((key) => ({ key, name: key }));
                explicitForModel = true;
            }
        } else if (agent === 'antigravity' && metadata.thoughtLevels?.length) {
            rawLevels = mapMetadataOptions(metadata.thoughtLevels);
            explicitForModel = true;
        } else if (metadata.models?.length) {
            const seen = new Set<string>();
            for (const m of metadata.models) {
                if (m.supportedEffortLevels !== undefined) explicitForModel = true;
                for (const lvl of m.supportedEffortLevels ?? []) {
                    if (lvl && lvl !== 'default' && !seen.has(lvl)) {
                        seen.add(lvl);
                        rawLevels.push({ key: lvl, name: lvl });
                    }
                }
            }
        }

        const emitted = new Set<string>();
        for (const lvl of rawLevels) {
            if (!lvl.key || lvl.key === 'default' || emitted.has(lvl.key)) continue;
            emitted.add(lvl.key);
            list.push({
                value: lvl.key,
                label: lvl.name,
                description: lvl.description ?? undefined,
                testID: `steward-bot-effort-option-${lvl.key}`,
            });
        }
        return { options: list, explicitForModel };
    }, [activeState.metadata, agent, defaultLabel, selectedModel]);

    const effortOptions = effortResolution.options;

    const modelOptionValues = React.useMemo(
        () => new Set(modelOptions.map((opt) => opt.value)),
        [modelOptions],
    );
    const effortOptionValues = React.useMemo(
        () => new Set(effortOptions.map((opt) => opt.value)),
        [effortOptions],
    );

    const staleModelSelected = Boolean(
        activeState.verified
        && selectedModel
        && !modelOptionValues.has(selectedModel),
    );
    const staleEffortSelected = Boolean(
        activeState.verified
        && effortResolution.explicitForModel
        && selectedEffort
        && !effortOptionValues.has(selectedEffort),
    );

    const modelDisplayLabel = React.useMemo(() => {
        if (!selectedModel) return undefined;
        if (modelOptionValues.has(selectedModel)) return undefined;
        if (staleModelSelected) {
            return t('stewardBot.unavailableOptionLabel', { value: selectedModel });
        }
        return selectedModel;
    }, [modelOptionValues, selectedModel, staleModelSelected]);

    const effortDisplayLabel = React.useMemo(() => {
        if (!selectedEffort) return undefined;
        if (effortOptionValues.has(selectedEffort)) return undefined;
        if (staleEffortSelected) {
            return t('stewardBot.unavailableOptionLabel', { value: selectedEffort });
        }
        return selectedEffort;
    }, [effortOptionValues, selectedEffort, staleEffortSelected]);

    const refresh = React.useCallback(async () => {
        if (!activeState.canRefresh) return;
        await activeState.refresh();
    }, [activeState]);

    return {
        modelOptions,
        effortOptions,
        modelDisplayLabel,
        effortDisplayLabel,
        loading: activeState.loading,
        error: activeState.error,
        verified: activeState.verified,
        canRefresh: activeState.canRefresh,
        refresh,
        staleModelSelected,
        staleEffortSelected,
    };
}
