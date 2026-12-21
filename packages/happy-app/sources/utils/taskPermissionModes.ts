export type TaskPermissionLevel = 'confirm' | 'automatic' | 'full-access';

export type TaskPermissionAgent = 'claude' | 'codex' | 'gemini' | 'antigravity';

type TaskPermissionMapping = Partial<Record<TaskPermissionLevel, string>>;

const TASK_PERMISSION_MAPPINGS: Record<TaskPermissionAgent, TaskPermissionMapping> = {
    claude: {
        confirm: 'default',
        'full-access': 'bypassPermissions',
    },
    codex: {
        confirm: 'acceptEdits',
        'full-access': 'yolo',
    },
    gemini: {
        confirm: 'default',
        'full-access': 'yolo',
    },
    // Antigravity's ACP worker has no user-facing confirmation policy. Its
    // historical `default` value is normalized to full access below so old
    // sessions cannot reintroduce the removed picker option.
    antigravity: { 'full-access': 'bypassPermissions' },
};

/**
 * Resolves legacy flavor aliases without claiming that every ACP-backed agent
 * supports the same two permission levels. A missing flavor follows the app's
 * existing compatibility convention and means Claude.
 */
export function resolveTaskPermissionAgent(
    flavor: string | null | undefined,
): TaskPermissionAgent | null {
    if (!flavor || flavor === 'claude') {
        return 'claude';
    }
    if (flavor === 'codex' || flavor === 'openai' || flavor === 'gpt') {
        return 'codex';
    }
    if (flavor === 'gemini' || flavor === 'antigravity') {
        return flavor;
    }
    return null;
}
export function getAgentPermissionModeForTaskLevel(
    flavor: string | null | undefined,
    level: TaskPermissionLevel,
): string | null {
    const agent = resolveTaskPermissionAgent(flavor);
    return agent ? TASK_PERMISSION_MAPPINGS[agent][level] ?? null : null;
}

/** Antigravity kept `default` in persisted metadata for older workers. It now
 * means the only supported interactive policy, full access. */
export function normalizeTaskPermissionMode(
    flavor: string | null | undefined,
    mode: string | null | undefined,
): string | undefined {
    if (mode == null) return undefined;
    return resolveTaskPermissionAgent(flavor) === 'antigravity' && (mode === 'default' || mode === 'yolo')
        ? 'bypassPermissions'
        : mode;
}

export function supportsTaskPermissionLevel(flavor: string | null | undefined, level: TaskPermissionLevel): boolean {
    return getAgentPermissionModeForTaskLevel(flavor, level) !== null;
}

/** Keep historical policies readable, but never submit a policy the current native contract removed. */
export function isTaskPermissionModeSelectable(flavor: string | null | undefined, mode: string | null | undefined): boolean {
    const agent = resolveTaskPermissionAgent(flavor);
    if (agent === 'antigravity') return mode === 'bypassPermissions';
    return !(agent === 'codex' && mode === 'safe-yolo');
}

/**
 * Collapses historical provider-specific modes into the two user-facing risk
 * levels. Only bypass-equivalent modes count as full access; every other known
 * mode remains in the confirmation tier instead of overstating its authority.
 */
export function getTaskPermissionLevelForAgentMode(
    flavor: string | null | undefined,
    mode: string | null | undefined,
): TaskPermissionLevel | null {
    const agent = resolveTaskPermissionAgent(flavor);
    const normalizedMode = normalizeTaskPermissionMode(flavor, mode);
    if (!agent || !normalizedMode) {
        return null;
    }

    if (agent === 'codex' && (normalizedMode === 'default' || normalizedMode === 'read-only')) return null;
    if (agent === 'codex' && normalizedMode === 'safe-yolo') return 'automatic';
    return normalizedMode === 'yolo' || normalizedMode === 'bypassPermissions'
        ? 'full-access'
        : 'confirm';
}
