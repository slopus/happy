import { z } from 'zod';
import { isAbsolute } from 'node:path';
import type { Metadata } from '@/api/types';
import type { TrackedSession } from './types';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { buildChildSessionMailPrompt } from '@/delegation/delegationPrompt';

export const INDEPENDENT_SESSION_AGENTS = ['claude', 'codex', 'gemini', 'opencode', 'antigravity'] as const;
export type IndependentSessionAgent = typeof INDEPENDENT_SESSION_AGENTS[number];

const VALID_PERMISSION_MODES = ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo'] as const;
const ANTIGRAVITY_PERMISSION_MODES = ['default', 'bypassPermissions'] as const;
const GEMINI_PERMISSION_MODES = ['default', 'read-only', 'safe-yolo', 'yolo'] as const;
const CODEX_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export const independentTaskSchema = z.object({
    requestId: z.string().min(1).max(128),
    title: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(100000),
    directory: z.string().min(1).refine(isAbsolute, 'Working directory must be absolute').optional(),
    agent: z.enum(INDEPENDENT_SESSION_AGENTS).optional(),
});
export const delegationContextSchema = z.object({ appendSystemPrompt: z.string().max(100000).optional(), permissionMode: z.enum(VALID_PERMISSION_MODES).optional() });
export type DelegationContext = z.infer<typeof delegationContextSchema>;
export type IndependentTask = z.infer<typeof independentTaskSchema>;
export type IndependentTaskResult = { success: boolean; sessionId?: string; title: string; error?: string };
export type IndependentTaskDeliveryOptions = { model?: string; effort?: string };

function isOneOf<T extends string>(values: readonly T[], candidate: unknown): candidate is T {
    return typeof candidate === 'string' && (values as readonly string[]).includes(candidate);
}

function normalizeInheritedCode(value?: string | null): string | undefined {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed && trimmed !== 'default' ? trimmed : undefined;
}

function resolveParentPermissionMode(parentAgent: IndependentSessionAgent, metadata: Metadata, context?: DelegationContext): string {
    if (parentAgent === 'antigravity') {
        if (isOneOf(ANTIGRAVITY_PERMISSION_MODES, context?.permissionMode)) return context.permissionMode;
        if (isOneOf(ANTIGRAVITY_PERMISSION_MODES, metadata.acpPermissionMode)) return metadata.acpPermissionMode;
        return 'default';
    }
    if (parentAgent === 'gemini') {
        if (isOneOf(GEMINI_PERMISSION_MODES, context?.permissionMode)) return context.permissionMode;
        if (isOneOf(GEMINI_PERMISSION_MODES, metadata.currentOperatingModeCode)) return metadata.currentOperatingModeCode;
        return 'read-only';
    }
    if (parentAgent === 'opencode') {
        if (isOneOf(VALID_PERMISSION_MODES, context?.permissionMode)) return context.permissionMode;
        if (isOneOf(VALID_PERMISSION_MODES, metadata.currentOperatingModeCode)) return metadata.currentOperatingModeCode;
        return 'default';
    }
    return context?.permissionMode ?? (isOneOf(VALID_PERMISSION_MODES, metadata.currentOperatingModeCode) ? metadata.currentOperatingModeCode : 'read-only');
}

function resolveIndependentPermissionMode(
    parentAgent: IndependentSessionAgent,
    targetAgent: IndependentSessionAgent,
    metadata: Metadata,
    context?: DelegationContext,
): string {
    const parentMode = resolveParentPermissionMode(parentAgent, metadata, context);
    if (parentAgent === targetAgent) return parentMode;
    // Never silently widen permissions across agents: full-access maps to the
    // target's equivalent full-access policy; restricted policies map to the
    // target's safest supported mode.
    if (parentMode === 'yolo' || parentMode === 'bypassPermissions') {
        return targetAgent === 'codex' || targetAgent === 'gemini' ? 'yolo' : 'bypassPermissions';
    }
    return targetAgent === 'antigravity' || targetAgent === 'opencode' ? 'default' : 'read-only';
}

export function independentTaskMessage(
    prompt: string,
    permissionMode?: string,
    appendSystemPrompt?: string,
    options?: IndependentTaskDeliveryOptions,
) {
    return {
        role: 'user', content: { type: 'text', text: prompt },
        meta: { sentFrom: 'paws-delegation', permissionMode: permissionMode ?? 'read-only', permissionModeExplicit: true,
            ...(appendSystemPrompt ? { appendSystemPrompt } : {}),
            ...(options?.model ? { model: options.model } : {}),
            ...(options?.effort ? { effort: options.effort } : {}) },
    };
}

/** One promise per parent/request prevents a transport retry from launching duplicate work. */
export function createIndependentSessionLauncher(deps: {
    findSession: (id: string) => TrackedSession | undefined;
    readMetadata: (session: TrackedSession) => Promise<Metadata | null>;
    grant: (sourceSessionId: string) => Promise<string>;
    spawn: (options: SpawnSessionOptions) => Promise<SpawnSessionResult>;
    send: (
        session: TrackedSession,
        prompt: string,
        localId: string,
        permissionMode?: string,
        appendSystemPrompt?: string,
        options?: IndependentTaskDeliveryOptions,
    ) => Promise<void>;
    onChildLinked?: (link: {
        parentSessionId: string;
        childSessionId: string;
        title: string;
        agent: IndependentSessionAgent;
    }) => void | Promise<void>;
    isLinkedChild?: (sessionId: string) => boolean;
}) {
    const requests = new Map<string, { input: string; sessionId?: string; promise?: Promise<IndependentTaskResult>; result?: IndependentTaskResult }>();
    return (parentSessionId: string, task: IndependentTask, context?: DelegationContext): Promise<IndependentTaskResult> => {
        const key = JSON.stringify([parentSessionId, task.requestId]);
        const input = JSON.stringify({ task, context });
        const existing = requests.get(key);
        if (existing && existing.input !== input) return Promise.resolve({ success: false, title: task.title, error: 'requestId was already used for a different task' });
        if (existing?.promise) return existing.promise;
        if (existing?.result?.success) return Promise.resolve(existing.result);
        if (!existing && requests.size >= 1000) return Promise.resolve({ success: false, title: task.title, error: 'Independent task limit reached for this daemon' });
        const record: { input: string; sessionId?: string; promise?: Promise<IndependentTaskResult>; result?: IndependentTaskResult } = existing ?? { input };
        requests.set(key, record);
        const promise = (async (): Promise<IndependentTaskResult> => {
            let sessionId: string | undefined = record.sessionId;
            try {
                const parent = deps.findSession(parentSessionId);
                const metadata = parent ? await deps.readMetadata(parent) : null;
                if (!metadata || !parent?.encryption) throw new Error('Parent session is not tracked by this daemon');
                if (metadata.application || metadata.sandbox?.enabled) throw new Error('Independent sessions are unavailable for application-bound or sandboxed sessions');
                if (metadata.delegatedTask || deps.isLinkedChild?.(parentSessionId)) {
                    throw new Error('Recursive child sessions are disabled for linked child sessions (max depth 1)');
                }
                if (!isOneOf(INDEPENDENT_SESSION_AGENTS, metadata.flavor)) {
                    throw new Error(`Independent sessions are not supported for agent '${metadata.flavor ?? 'unknown'}'`);
                }
                const parentAgent = metadata.flavor;
                const targetAgent = task.agent ?? parentAgent;
                const sameAgent = targetAgent === parentAgent;
                if (!sessionId) {
                    let codexSessionGrant: string | undefined;
                    if (targetAgent === 'codex') {
                        if (sameAgent) {
                            codexSessionGrant = metadata.codexAccountProfileId ? await deps.grant(parentSessionId) : undefined;
                        } else {
                            try {
                                codexSessionGrant = await deps.grant(parentSessionId);
                            } catch (error) {
                                // Only an explicit unbound response permits the machine's local Codex login.
                                if ((error as { code?: unknown })?.code !== 'codex-account-unbound') throw error;
                            }
                        }
                    }
                    const spawnOptions: SpawnSessionOptions = {
                        directory: task.directory ?? metadata.path,
                        agent: targetAgent,
                        ...(targetAgent === 'codex' && sameAgent ? {
                            model: metadata.currentModelCode,
                            effort: isOneOf(CODEX_EFFORT_LEVELS, metadata.currentThoughtLevelCode)
                                ? metadata.currentThoughtLevelCode as SpawnSessionOptions['effort']
                                : undefined,
                        } : {}),
                        parentSessionId,
                        linkedChildSession: true,
                        ...(targetAgent === 'codex' ? {
                            codexSessionGrant,
                            expectedCodexAccountProfileId: sameAgent ? metadata.codexAccountProfileId : undefined,
                        } : {}),
                        approvedNewDirectoryCreation: false,
                    };
                    const result = await deps.spawn(spawnOptions);
                    if (result.type !== 'success') throw new Error(result.type === 'error' ? result.errorMessage : 'Choose an existing working directory');
                    sessionId = result.sessionId;
                    record.sessionId = sessionId;
                }
                await deps.onChildLinked?.({
                    parentSessionId,
                    childSessionId: sessionId,
                    title: task.title,
                    agent: targetAgent,
                });
                const child = deps.findSession(sessionId);
                if (!child?.encryption) throw new Error('Child session encryption is unavailable');
                const permissionMode = resolveIndependentPermissionMode(parentAgent, targetAgent, metadata, context);
                const inheritedModel = sameAgent && targetAgent !== 'codex' ? normalizeInheritedCode(metadata.currentModelCode) : undefined;
                const inheritedEffort = sameAgent && targetAgent === 'antigravity' ? normalizeInheritedCode(metadata.currentThoughtLevelCode) : undefined;
                const deliveryOptions: IndependentTaskDeliveryOptions | undefined = inheritedModel || inheritedEffort
                    ? { ...(inheritedModel ? { model: inheritedModel } : {}), ...(inheritedEffort ? { effort: inheritedEffort } : {}) }
                    : undefined;
                const initialPrompt = `${task.title}\n\n${task.prompt}`;
                const childAppendSystemPrompt = [
                    context?.appendSystemPrompt?.trim(),
                    buildChildSessionMailPrompt({ parentSessionId }),
                ].filter(Boolean).join('\n\n');
                const localId = `independent:${task.requestId}`;
                if (deliveryOptions) {
                    await deps.send(child, initialPrompt, localId, permissionMode, childAppendSystemPrompt, deliveryOptions);
                } else {
                    await deps.send(child, initialPrompt, localId, permissionMode, childAppendSystemPrompt);
                }
                return { success: true, sessionId, title: task.title };
            } catch (error) {
                return { success: false, sessionId, title: task.title, error: error instanceof Error ? error.message : String(error) };
            }
        })();
        record.promise = promise;
        void promise.then(result => { record.result = result; record.promise = undefined; });
        return promise;
    };
}
