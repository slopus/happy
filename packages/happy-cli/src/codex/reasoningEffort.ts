/** Legacy spawn RPCs and independent sessions accept a subset of native turn overrides. */
export const CODEX_SPAWN_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'persistent'] as const;
const reasoningEfforts = ['none', 'minimal', ...CODEX_SPAWN_EFFORTS, 'ultra'] as const;
export type ReasoningEffort = typeof reasoningEfforts[number];

/** Validate remote effort overrides before forwarding them to Codex. */
export function isReasoningEffort(value: unknown): value is ReasoningEffort {
    return typeof value === 'string' && (reasoningEfforts as readonly string[]).includes(value);
}
