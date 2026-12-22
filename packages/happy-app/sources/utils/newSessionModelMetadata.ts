import type { CodexModelCatalog } from '@slopus/happy-wire';
import type { Metadata, Session } from '@/sync/storageTypes';

/**
 * Builds session-compatible Codex Metadata strictly from a live catalog without
 * concatenating stale models. When an older `codexModelCatalog: 1` daemon omits
 * `serviceTiers`, preserve per-model `serviceTiers` from the same-account
 * fallback metadata so Fast mode does not regress before daemon upgrade.
 */
export function buildCodexCatalogMetadata(args: {
    catalog: CodexModelCatalog;
    fallbackMetadata?: Metadata | null;
    host: string;
    path: string;
    machineId?: string | null;
    codexAccountProfileId?: string | null;
}): Metadata {
    const fallbackTiers = new Map(
        (args.fallbackMetadata?.flavor === 'codex' ? args.fallbackMetadata.models ?? [] : [])
            .filter((model) => model.serviceTiers !== undefined)
            .map((model) => [model.code, model.serviceTiers!]),
    );
    const defaultModelCode = args.catalog.models.find((model) => model.isDefault)?.code;
    return {
        host: args.host,
        path: args.path,
        flavor: 'codex',
        ...(args.machineId ? { machineId: args.machineId } : {}),
        ...(args.codexAccountProfileId ? { codexAccountProfileId: args.codexAccountProfileId } : {}),
        ...(defaultModelCode ? { currentModelCode: defaultModelCode } : {}),
        models: args.catalog.models.map((model) => {
            if (model.serviceTiers !== undefined) return model;
            const inheritedTiers = fallbackTiers.get(model.code);
            return inheritedTiers !== undefined ? { ...model, serviceTiers: inheritedTiers } : model;
        }),
        modelsUpdatedAt: args.catalog.observedAt,
    };
}

export function getLatestSessionModelMetadata(args: {
    sessions: Array<Session | string> | null | undefined;
    selectedMachineId: string | null | undefined;
    agent: string | null | undefined;
    /** undefined while binding is unknown; null explicitly selects native Codex. */
    codexAccountProfileId?: string | null;
}): Metadata | null {
    const { sessions, selectedMachineId, agent, codexAccountProfileId } = args;
    // A historical Claude process may use another directory, gateway or login.
    // New sessions discover their native launch context directly instead.
    if (agent === 'claude') return null;
    if (agent === 'antigravity' && !selectedMachineId) return null;
    // A machine can run both native gateway and managed ChatGPT sessions.
    // Their catalogs cannot be reused across connections or account profiles.
    if (agent === 'codex' && (!selectedMachineId || codexAccountProfileId === undefined)) return null;
    let latest: Session | null = null;

    for (const entry of sessions ?? []) {
        if (typeof entry === 'string') {
            continue;
        }

        const metadata = entry.metadata;
        if (!metadata?.models?.length) {
            continue;
        }
        if (selectedMachineId && metadata.machineId !== selectedMachineId) {
            continue;
        }
        if (agent && metadata.flavor !== agent) {
            continue;
        }
        if (agent === 'codex' && (metadata.codexMagpieConnection === true || (metadata.codexAccountProfileId ?? null) !== codexAccountProfileId)) {
            continue;
        }

        // Chat activity cannot make an older catalog fresh. Legacy Codex catalogs
        // fall back to the session creation time, which stays stable between turns.
        const observedAt = metadata.modelsUpdatedAt ?? (agent === 'codex' ? entry.createdAt : entry.activeAt);
        const latestObservedAt = latest?.metadata?.modelsUpdatedAt ?? (agent === 'codex' ? latest?.createdAt : latest?.activeAt);
        if (!latest || observedAt > (latestObservedAt ?? 0)) {
            latest = entry;
        }
    }

    return latest?.metadata ?? null;
}
