/** Model selection for a fresh start_session worker, separate from delegated tasks. */
import { z } from 'zod';
import type { Model, ReasoningEffort } from '@/codex/codexAppServerTypes';

const code = z.string().trim().min(1).max(512).refine(value => !/[\x00-\x1f\x7f]/.test(value), 'Invalid control character');
export const selectionSchema = z.object({
    model: code.optional(),
    effort: code.optional(),
});
export type IndependentSelection = z.infer<typeof selectionSchema>;
export const receiptSchema = z.union([
    z.object({ model: code, effort: code.optional() }).strict(),
    z.object({ error: z.string().min(1).max(1024) }).strict(),
]);
export type SelectionReceipt = z.infer<typeof receiptSchema>;
export const SELECTION_ENV = 'HAPPY_INDEPENDENT_SELECTION';

/** Consume before starting any backend subprocess. Never interpolate model IDs in shell commands. */
export function takeIndependentSelection(env: NodeJS.ProcessEnv = process.env): IndependentSelection | undefined {
    const encoded = env[SELECTION_ENV];
    delete env[SELECTION_ENV];
    if (!encoded || env.HAPPY_LINKED_CHILD_SESSION !== '1') return;
    return selectionSchema.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
}

export function selectionError(error: unknown): SelectionReceipt {
    return { error: error instanceof SelectionError ? error.message.slice(0, 1024) : 'Cannot confirm the selected model and effort on this worker. No task was sent.' };
}

export class SelectionError extends Error {}

/** Require a unique native ID, never a partial match or fallback alias. */
export function selectCode<T extends { code: string }>(options: readonly T[], requested: string | undefined, kind: 'model' | 'effort'): T {
    const matches = options.filter(option => option.code === requested);
    if (matches.length !== 1) throw new SelectionError(`Unavailable or ambiguous ${kind}: ${requested ?? '(default)'}. Check the target agent catalog.`);
    return matches[0];
}

export function selectCodexConfiguration(request: IndependentSelection, catalog: readonly Model[] | null, configuredModel?: string): {
    model: string; effort?: ReasoningEffort;
} {
    const models = (catalog ?? []).filter(model => !model.hidden);
    const defaults = models.filter(model => model.isDefault);
    const id = request.model ?? configuredModel ?? (defaults.length === 1 ? defaults[0].model : undefined);
    const { model } = selectCode(models.map(model => ({ code: model.model, model })), id, 'model');
    // Preserve the native type directly from the selected entry, including newly advertised levels.
    const levels = model.supportedReasoningEfforts.map(option => ({ code: option.reasoningEffort }));
    const effort = request.effort ?? (levels.length ? model.defaultReasoningEffort : undefined);
    return { model: model.model, ...(effort ? { effort: selectCode(levels, effort, 'effort').code } : {}) };
}

export function confirmCodexConfiguration(
    requested: IndependentSelection,
    started: { model: string; reasoningEffort?: string | null },
): SelectionReceipt {
    if (started.model !== requested.model || (requested.effort && started.reasoningEffort !== requested.effort)) {
        throw new SelectionError('Codex did not acknowledge the requested model and effort.');
    }
    return { model: started.model, ...(requested.effort ? { effort: requested.effort } : {}) };
}

export function selectClaudeConfiguration(request: IndependentSelection, models: readonly { code: string; supportedEffortLevels?: string[] }[], defaultModel: string): IndependentSelection & { model: string } {
    const model = selectCode(models, request.model ?? defaultModel, 'model');
    if (request.effort) selectCode((model.supportedEffortLevels ?? []).map(code => ({ code })), request.effort, 'effort');
    return { model: model.code, ...(request.effort ? { effort: request.effort } : {}) };
}
