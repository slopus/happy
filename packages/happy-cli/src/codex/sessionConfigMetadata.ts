import type { Metadata } from '@/api/types';

import type { Model, ReasoningEffort } from './codexAppServerTypes';

type MetadataOption = {
    code: string;
    value: string;
    description?: string | null;
    isDefault?: boolean;
    supportedEffortLevels?: string[];
    serviceTiers?: Array<{ id: string; name: string; description?: string | null }>;
};

export type CodexSessionConfigSnapshot = {
    models?: Model[] | null;
    modelsUpdatedAt?: number;
    currentModel: string;
    currentEffort?: ReasoningEffort | null;
};

export function toModelOption(model: Model): MetadataOption {
    return {
        code: model.model,
        ...(model.isDefault ? { isDefault: true } : {}),
        value: model.displayName || model.model,
        description: model.description || null,
        supportedEffortLevels: model.supportedReasoningEfforts.map(effort => effort.reasoningEffort),
        serviceTiers: model.serviceTiers ?? model.service_tiers ?? [],
    };
}

function toEffortOption(effort: { reasoningEffort: ReasoningEffort; description: string }): MetadataOption {
    return {
        code: effort.reasoningEffort,
        value: effort.reasoningEffort,
        description: effort.description || null,
    };
}

export function mergeCodexSessionConfigIntoMetadata(
    metadata: Metadata,
    snapshot: CodexSessionConfigSnapshot,
): Metadata {
    const next: Metadata = { ...metadata };
    const models = snapshot.models ?? null;
    const currentModel = snapshot.currentModel;
    const currentEffort = snapshot.currentEffort;

    let selectedModel: Model | null = null;

    if (models) {
        const visibleModels = models.filter((model) => !model.hidden);
        const currentModelEntry = models.find((model) => model.model === currentModel) ?? null;
        selectedModel = currentModelEntry;

        const modelOptions = visibleModels.map(toModelOption);
        if (currentModelEntry && !modelOptions.some((option) => option.code === currentModelEntry.model)) {
            modelOptions.unshift(toModelOption(currentModelEntry));
        }

        if (modelOptions.length > 0) {
            next.models = modelOptions;
            if (snapshot.modelsUpdatedAt) next.modelsUpdatedAt = snapshot.modelsUpdatedAt;
        } else {
            delete next.models;
            delete next.modelsUpdatedAt;
        }
    }

    next.currentModelCode = currentModel;

    if (selectedModel) {
        next.thoughtLevels = selectedModel.supportedReasoningEfforts.map(toEffortOption);
        next.currentThoughtLevelCode = currentEffort ?? selectedModel.defaultReasoningEffort;
        return next;
    }

    if (currentEffort) {
        next.thoughtLevels = [{ code: currentEffort, value: currentEffort, description: null }];
        next.currentThoughtLevelCode = currentEffort;
        return next;
    }

    delete next.thoughtLevels;
    delete next.currentThoughtLevelCode;
    return next;
}
