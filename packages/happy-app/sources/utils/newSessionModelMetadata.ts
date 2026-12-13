import type { Metadata, Session } from '@/sync/storageTypes';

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
