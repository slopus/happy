import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { isMachineOnline } from '@/utils/machineUtils';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import { resolveConversationSessionId } from './conversationSession';
import { storage } from './storage';
import type { Metadata, Session } from './storageTypes';
import { sync } from './sync';
import {
    machineSpawnNewSession,
    sessionSetPermissionMode,
    sessionUpdateMetadata,
    type ForkOptions,
    type SpawnSessionResult,
} from './ops';
import { ensureSessionHydratedWithRetry } from './ensureSessionHydratedWithRetry';
import { attachSessionContinuationContext, prepareSessionContinuationContext } from './sessionContextHandoff';
import { assertPortableContextSourceScope, type PortableForkBoundary } from './portableContext';
import {
    buildInstantForkPreviewMessages,
    isRestrictivePermissionMode,
    isSupportedTargetPermissionMode,
    registerPendingPortableFork,
    resolveEffectiveSourcePermissionMode,
    resolveForkPermissionMode,
    resolvePortableForkAgent,
    type PortableForkAgent,
} from './portableForkRuntime';

export {
    isRestrictivePermissionMode,
    isSupportedTargetPermissionMode,
    resolveEffectiveSourcePermissionMode,
    resolveForkPermissionMode,
};

export type PortableForkSource = { kind: PortableForkAgent; sessionId: string; machineId: string; directory: string };

function collectCachedSourceLineage(sessionId: string): { ids: string[]; incomplete: boolean } {
    const sessions = storage.getState().sessions;
    const ids = new Set<string>([sessionId]);
    const visited = new Set<string>();
    const queue: string[] = [sessionId];
    let incomplete = false;
    while (queue.length) {
        if (visited.size >= 100) {
            incomplete = true;
            break;
        }
        const current = queue.shift()!;
        if (visited.has(current)) continue;
        visited.add(current);
        ids.add(current);
        const metadata: Metadata | null | undefined = sessions[current]?.metadata;
        if (!metadata) {
            incomplete = true;
            continue;
        }
        if (metadata.portableContextBoundary) continue;
        const enqueue = (candidate: string | undefined) => {
            if (!candidate) return;
            ids.add(candidate);
            if (!visited.has(candidate)) queue.push(candidate);
        };
        if (metadata.portableContext) {
            for (const head of metadata.portableContext.heads ?? []) enqueue(head.sessionId);
            enqueue(metadata.portableContext.rootSessionId);
            enqueue(metadata.portableContext.sourceSessionId);
        }
        enqueue(metadata.conversationRootSessionId);
        enqueue(metadata.continuationOfSessionId);
        enqueue(metadata.parentSessionId);
    }
    return { ids: [...ids], incomplete };
}

/** Picker points come from complete persisted history, never the visible UI page. */
export async function listPortableForkPoints(sessionId: string): Promise<{ id: string; text: string; timestamp: number }[]> {
    const prepared = await prepareSessionContinuationContext(sessionId);
    prepared.assertCurrent();
    return prepared.archive.snapshot.items.filter(item => item.sourceSessionId === sessionId && item.role === 'user')
        .map(item => ({ id: `seq:${item.seq}`, text: item.text, timestamp: 0 }));
}

function validateExistingTargetWorker(args: {
    sessions?: Record<string, Session>;
    targetSession: Session | undefined;
    targetAgent: PortableForkAgent;
    machineId: string;
    directory: string;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    sideChat?: ForkOptions['sideChat'];
    /** Require a ready, committed, non-preparing side-chat child with exact parent/request proof (V2R2-P1-9). */
    requireReadySideChat?: boolean;
}): void {
    const target = args.targetSession;
    const meta = target?.metadata;
    if (!target || !meta) throw new Error('portable-fork-target-mismatch');
    if (isSessionArchived(target) || meta.conversationDeletePlan) {
        throw new Error('portable-fork-target-unavailable');
    }
    if (args.sessions && resolveConversationSessionId(args.sessions, target.id) !== target.id) {
        throw new Error('portable-fork-target-retired');
    }
    const actualAgent = resolvePortableForkAgent(meta.flavor);
    if (actualAgent !== args.targetAgent) throw new Error('portable-fork-target-mismatch');
    if (meta.machineId !== args.machineId || meta.path !== args.directory) {
        throw new Error('portable-fork-target-mismatch');
    }
    if (args.targetAgent === 'codex') {
        if (args.magpieModel) {
            if (meta.codexMagpieConnection !== true) throw new Error('portable-fork-target-mismatch');
        } else if (args.expectedCodexAccountProfileId !== undefined) {
            if (meta.codexMagpieConnection === true) throw new Error('portable-fork-target-mismatch');
            const actualProfile = meta.codexAccountProfileId ?? null;
            if (actualProfile !== args.expectedCodexAccountProfileId) {
                throw new Error('portable-fork-target-mismatch');
            }
        }
    }
    if (args.requireReadySideChat) {
        if (!args.sideChat || !meta.sideChat || meta.sideChat.version !== 1) {
            throw new Error('portable-fork-target-mismatch');
        }
        if (meta.sideChat.preparing === true) {
            throw new Error('portable-fork-target-not-ready');
        }
        if (meta.sideChat.parentSessionId !== args.sideChat.parentSessionId) {
            throw new Error('portable-fork-target-mismatch');
        }
        if (!args.sideChat.launchRequestId || meta.sideChat.launchRequestId !== args.sideChat.launchRequestId) {
            throw new Error('portable-fork-target-mismatch');
        }
        if (!meta.continuationOfSessionId && !meta.portableContext) {
            throw new Error('portable-fork-target-not-ready');
        }
        return;
    }
    if (args.sideChat && meta.sideChat) {
        if (meta.sideChat.parentSessionId !== args.sideChat.parentSessionId) {
            throw new Error('portable-fork-target-mismatch');
        }
        if (args.sideChat.launchRequestId && meta.sideChat.launchRequestId
            && meta.sideChat.launchRequestId !== args.sideChat.launchRequestId) {
            throw new Error('portable-fork-target-mismatch');
        }
    }
}

/** A new provider session receives a verified immutable prefix, with no writes
 * to the parent or its logical conversation authority and no provider resume. */
export async function forkPortableSession(source: PortableForkSource, options: ForkOptions = {}): Promise<SpawnSessionResult> {
    let targetId: string | undefined;
    try {
        assertAccountRuntime();
        const owner = sync.encryption;
        const account = getRuntimeAccountSelection();
        const stateSnapshot = storage.getState();
        const original = stateSnapshot.sessions[source.sessionId];
        const targetAgent: PortableForkAgent = options.targetAgent ?? source.kind;
        const sameAgent = targetAgent === source.kind;
        const shouldSeedUiHandoff = options.seedUiHandoff ?? !options.sideChat;
        const targetDirectory = options.targetDirectory ?? source.directory;
        const assertSource = () => {
            assertAccountRuntime();
            if (sync.encryption !== owner || getRuntimeAccountSelection() !== account) {
                throw new Error('portable-context-owner-changed');
            }
            const state = storage.getState(), metadata = state.sessions[source.sessionId]?.metadata;
            const resolvedFlavor = metadata?.flavor ?? 'claude';
            if (!metadata || resolvedFlavor !== source.kind || metadata.machineId !== source.machineId
                || metadata.path !== source.directory) throw new Error('portable-fork-source-changed');
            assertPortableContextSourceScope(metadata);
            if (!state.machines[source.machineId] || !isMachineOnline(state.machines[source.machineId])) throw new Error('portable-fork-machine-offline');
        };
        assertSource();
        if (options.cutAfterUuid || options.cutAfterItemId || options.cutBeforeItemId
            || (options.forkedFromMessageId && !options.cutAfterMessageId)) throw new Error('portable-fork-invalid-boundary');
        let boundary: PortableForkBoundary | undefined;
        if (options.cutAfterMessageId) {
            const selected = options.cutAfterMessageId;
            const picker = /^seq:([1-9]\d*)$/.exec(selected);
            const seq = picker ? Number(picker[1]) : sync.getMessageWireSeq(source.sessionId, selected);
            const blockKey = picker ? null : sync.getMessageWireBlockKey(source.sessionId, selected);
            if (!Number.isSafeInteger(seq) || seq === null || seq <= 0 || (!picker && !blockKey)) throw new Error('portable-fork-message-unavailable');
            boundary = { sessionId: source.sessionId, seq, blockKey, retainSelectedTurn: options.retainSelectedTurn };
        }
        const portableForkMeta = {
            ...(options.cutAfterMessageId ? { forkedFromMessageId: options.forkedFromMessageId ?? options.cutAfterMessageId } : {}),
        };
        const effectiveSourcePermission = resolveEffectiveSourcePermissionMode(
            original,
            stateSnapshot.settings,
            stateSnapshot.localSettings,
        );
        const resolvedPermissionMode = resolveForkPermissionMode({
            sourceAgent: source.kind,
            targetAgent,
            sourcePermissionMode: effectiveSourcePermission,
            explicitTargetPermissionMode: options.targetPermissionMode,
        });
        const confirmTargetPermissionPolicy = async (sessionId: string) => {
            if (targetAgent !== 'antigravity' || (resolvedPermissionMode !== 'default' && resolvedPermissionMode !== 'bypassPermissions')) {
                return;
            }
            const target = storage.getState().sessions[sessionId];
            const currentAcpMode = target?.metadata?.acpPermissionMode;
            // Confirm ACP permission policy with the worker before the first turn whenever
            // the worker's metadata conflicts with the resolved policy (e.g. bypassPermissions
            // when confirm/default is required, or explicit non-default selection).
            if ((currentAcpMode && currentAcpMode !== resolvedPermissionMode)
                || (isRestrictivePermissionMode(effectiveSourcePermission) && currentAcpMode !== resolvedPermissionMode)) {
                if (!await sessionSetPermissionMode(sessionId, resolvedPermissionMode)) {
                    throw new Error('portable-fork-permission-policy-rejected');
                }
                assertAccountRuntime();
                const refreshed = storage.getState().sessions[sessionId];
                if (refreshed?.metadata) {
                    storage.getState().applySessions([{
                        ...refreshed,
                        metadata: { ...refreshed.metadata, acpPermissionMode: resolvedPermissionMode },
                    }]);
                }
            }
        };
        const applyInheritedModes = (sessionId: string) => {
            const current = storage.getState();
            current.updateSessionPermissionMode(sessionId, resolvedPermissionMode);
            if (sameAgent) {
                current.updateSessionModelMode(sessionId, options.targetModelMode !== undefined ? options.targetModelMode : (original?.modelMode ?? null));
                current.updateSessionEffortLevel(sessionId, options.targetEffortLevel !== undefined ? options.targetEffortLevel : (original?.effortLevel ?? null));
                current.updateSessionFastMode(sessionId, options.targetFastMode !== undefined ? options.targetFastMode : (original?.fastMode ?? false));
            } else {
                // Never carry incompatible model/effort slugs across different coding agents.
                current.updateSessionModelMode(sessionId, options.targetModelMode ?? null);
                current.updateSessionEffortLevel(sessionId, options.targetEffortLevel ?? null);
                current.updateSessionFastMode(sessionId, options.targetFastMode ?? false);
            }
        };
        const buildSpawnOptions = () => ({
            machineId: source.machineId,
            directory: targetDirectory,
            agent: targetAgent,
            approvedNewDirectoryCreation: false,
            ...(options.sideChat?.launchRequestId ? { launchRequestId: options.sideChat.launchRequestId } : {}),
            ...(targetAgent === 'codex' && options.magpieModel
                ? { magpieModel: options.magpieModel, expectedCodexAccountProfileId: null as null }
                : targetAgent === 'codex' && options.expectedCodexAccountProfileId !== undefined
                    ? { expectedCodexAccountProfileId: options.expectedCodexAccountProfileId }
                    : {}),
        });
        const stampInitialSideChatMetadata = async (sessionId: string) => {
            if (!options.sideChat) return;
            const live = storage.getState().sessions[sessionId];
            if (!live?.metadata) return;
            // Mark preparing=true so the main sidebar hides the half-initialized worker
            // AND other tabs do NOT list it as an actionable side chat until context & permission
            // commit cleanly in attachSessionContinuationContext (R3-P0-4).
            const updated = await sessionUpdateMetadata(sessionId, live.metadata, live.metadataVersion, metadata => ({
                ...metadata,
                parentSessionId: source.sessionId,
                ...(resolvedPermissionMode ? { forkPermissionMode: resolvedPermissionMode } : {}),
                sideChat: { ...options.sideChat!, preparing: true },
            }));
            assertAccountRuntime();
            const current = storage.getState().sessions[sessionId];
            if (current && current.metadataVersion <= updated.version) {
                storage.getState().applySessions([{ ...current, metadata: updated.metadata, metadataVersion: updated.version }]);
            }
        };
        // Capture the durable parent frontier once, before any async preparation.
        // New messages belong to the parent, not to this independent side chat.
        const sideChat = options.sideChat ? { parentSessionId: options.sideChat.parentSessionId, throughSeq: original.seq } : undefined;
        const prepare = () => prepareSessionContinuationContext(source.sessionId, { boundary, sideChat });
        if (options.instant) {
            const lineage = collectCachedSourceLineage(source.sessionId);
            const loadedMessages = storage.getState().sessionMessages?.[source.sessionId]?.messages ?? [];
            const minAfterSeq = original?.metadata?.portableContextBoundary?.afterSeq ?? 0;
            const previewMessages = shouldSeedUiHandoff
                ? buildInstantForkPreviewMessages(
                    loadedMessages,
                    boundary,
                    messageId => sync.getMessageWireSeq(source.sessionId, messageId),
                    messageId => sync.getMessageWireBlockKey(source.sessionId, messageId),
                    minAfterSeq,
                )
                : [];
            const preparePromise = prepare();
            void preparePromise.catch(() => {});
            const spawned = options.existingTargetSessionId
                ? ({ type: 'success' as const, sessionId: options.existingTargetSessionId })
                : await machineSpawnNewSession(buildSpawnOptions());
            if (spawned.type !== 'success') return spawned;
            targetId = spawned.sessionId;
            if (!await ensureSessionHydratedWithRetry(targetId)) {
                return {
                    type: 'error',
                    errorCode: 'session-hydration-failed',
                    errorMessage: 'session-hydration-failed',
                    sessionId: targetId,
                };
            }
            assertAccountRuntime();
            if (sync.encryption !== owner || getRuntimeAccountSelection() !== account) {
                throw new Error('portable-context-owner-changed');
            }
            if (options.existingTargetSessionId || options.sideChat?.launchRequestId) {
                validateExistingTargetWorker({
                    targetSession: storage.getState().sessions[targetId],
                    targetAgent,
                    machineId: source.machineId,
                    directory: targetDirectory,
                    expectedCodexAccountProfileId: options.expectedCodexAccountProfileId,
                    magpieModel: options.magpieModel,
                    sideChat: options.sideChat,
                });
            }
            await confirmTargetPermissionPolicy(targetId);
            await stampInitialSideChatMetadata(targetId);
            applyInheritedModes(targetId);
            const spawnedTargetId = targetId;
            const isRuntimeOwned = () => {
                try { assertAccountRuntime(); } catch { return false; }
                return sync.encryption === owner && getRuntimeAccountSelection() === account;
            };
            registerPendingPortableFork({
                targetSessionId: spawnedTargetId,
                sourceSessionId: source.sessionId,
                sourceLineageIds: lineage.ids,
                lineageIncomplete: lineage.incomplete,
                agent: targetAgent,
                previewMessages,
                isCurrent: isRuntimeOwned,
                runAttempt: async (isAttemptCurrent, attempt) => {
                    const assertAttemptCurrent = () => {
                        if (!isAttemptCurrent()) throw new Error('portable-context-target-changed');
                    };
                    assertAttemptCurrent();
                    const prepared = attempt === 1
                        ? await preparePromise
                        : await prepare();
                    assertAttemptCurrent();
                    prepared.assertCurrent();
                    assertSource();
                    await attachSessionContinuationContext(spawnedTargetId, source.sessionId, prepared, {
                        portableFork: portableForkMeta,
                        sideChat: options.sideChat,
                        forkPermissionMode: resolvedPermissionMode,
                        assertCurrent: assertAttemptCurrent,
                        seedUiHandoff: shouldSeedUiHandoff,
                    });
                    assertAttemptCurrent();
                    prepared.assertCurrent();
                },
            });
            return { type: 'success', sessionId: spawnedTargetId };
        }
        const prepared = await prepare();
        prepared.assertCurrent();
        assertSource();
        const spawned = options.existingTargetSessionId
            ? ({ type: 'success' as const, sessionId: options.existingTargetSessionId })
            : await machineSpawnNewSession(buildSpawnOptions());
        if (spawned.type !== 'success') return spawned;
        targetId = spawned.sessionId;
        if (!await ensureSessionHydratedWithRetry(targetId)) return { type: 'error', errorCode: 'session-hydration-failed',
            errorMessage: 'session-hydration-failed', sessionId: targetId };
        assertAccountRuntime();
        if (options.existingTargetSessionId || options.sideChat?.launchRequestId) {
            const currentSessions = storage.getState().sessions;
            validateExistingTargetWorker({
                sessions: currentSessions,
                targetSession: currentSessions[targetId],
                targetAgent,
                machineId: source.machineId,
                directory: targetDirectory,
                expectedCodexAccountProfileId: options.expectedCodexAccountProfileId,
                magpieModel: options.magpieModel,
                sideChat: options.sideChat,
            });
        }
        await confirmTargetPermissionPolicy(targetId);
        // Stamp sideChat metadata immediately after hydration so a failed context attach
        // never leaks an unattached child as a top-level sidebar chat.
        await stampInitialSideChatMetadata(targetId);
        await attachSessionContinuationContext(targetId, source.sessionId, prepared, {
            portableFork: portableForkMeta,
            sideChat: options.sideChat,
            forkPermissionMode: resolvedPermissionMode,
            seedUiHandoff: shouldSeedUiHandoff,
        });
        prepared.assertCurrent();
        applyInheritedModes(targetId);
        return { type: 'success', sessionId: targetId };
    } catch (error) {
        return { type: 'error', errorMessage: error instanceof Error ? error.message : String(error), ...(targetId ? { sessionId: targetId } : {}) };
    }
}

/**
 * Revalidates the attached worker identity and reconciles the current effective
 * permission policy BEFORE retrying first-turn staging on an already-attached
 * side-chat target (V2R1-P0-2). Ensures a policy confirmed after partial spawn
 * (e.g., parent entered discussion mode and user chose confirm/`default`) is
 * actually applied and acknowledged on the worker before sending.
 */
export async function reconcileSideChatTargetPermissionPolicy(args: {
    parentRootSessionId: string;
    sourceSessionId: string;
    targetSessionId: string;
    targetAgent: PortableForkAgent;
    targetPermissionMode?: string | null;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    launchRequestId?: string;
    /** Verify worker identity & lifecycle without mutating permissions (for already-accepted turns) (V2R3-P1-9). */
    readOnly?: boolean;
}): Promise<{ ok: true; permissionMode: string | null; targetMetadataVersion: number } | { ok: false; errorMessage: string }> {
    try {
        assertAccountRuntime();
        const state = storage.getState();
        const sourceSession = state.sessions[args.sourceSessionId];
        const sourceMeta = sourceSession?.metadata;
        const sourceAgent = resolvePortableForkAgent(sourceMeta?.flavor);
        if (!sourceSession || !sourceMeta?.machineId || !sourceMeta.path || !sourceAgent) {
            return { ok: false, errorMessage: 'side-chat-source-unavailable' };
        }
        const targetSession = state.sessions[args.targetSessionId];
        validateExistingTargetWorker({
            sessions: state.sessions,
            targetSession,
            targetAgent: args.targetAgent,
            machineId: sourceMeta.machineId,
            directory: sourceMeta.path,
            expectedCodexAccountProfileId: args.expectedCodexAccountProfileId,
            magpieModel: args.magpieModel,
            sideChat: {
                version: 1,
                parentSessionId: args.parentRootSessionId,
                ...(args.launchRequestId ? { launchRequestId: args.launchRequestId } : {}),
            },
            requireReadySideChat: true,
        });
        if (args.readOnly) {
            return {
                ok: true,
                permissionMode: targetSession?.metadata?.acpPermissionMode ?? targetSession?.permissionMode ?? null,
                targetMetadataVersion: targetSession?.metadataVersion ?? 0,
            };
        }
        const effectiveSourcePermission = resolveEffectiveSourcePermissionMode(
            sourceSession,
            state.settings,
            state.localSettings,
        );
        const resolvedPermissionMode = resolveForkPermissionMode({
            sourceAgent,
            targetAgent: args.targetAgent,
            sourcePermissionMode: effectiveSourcePermission,
            explicitTargetPermissionMode: args.targetPermissionMode,
        });
        if (args.targetAgent === 'antigravity'
            && (resolvedPermissionMode === 'default' || resolvedPermissionMode === 'bypassPermissions')) {
            const currentAcpMode = targetSession?.metadata?.acpPermissionMode;
            if ((currentAcpMode && currentAcpMode !== resolvedPermissionMode)
                || (isRestrictivePermissionMode(effectiveSourcePermission) && currentAcpMode !== resolvedPermissionMode)
                || (args.targetPermissionMode === 'default' && currentAcpMode !== 'default')) {
                if (!await sessionSetPermissionMode(args.targetSessionId, resolvedPermissionMode)) {
                    return { ok: false, errorMessage: 'portable-fork-permission-policy-rejected' };
                }
                assertAccountRuntime();
                const refreshed = storage.getState().sessions[args.targetSessionId];
                if (refreshed?.metadata) {
                    storage.getState().applySessions([{
                        ...refreshed,
                        metadata: { ...refreshed.metadata, acpPermissionMode: resolvedPermissionMode },
                    }]);
                }
            }
        }
        const latestTarget = storage.getState().sessions[args.targetSessionId];
        if (latestTarget?.metadata && latestTarget.metadata.forkPermissionMode !== (resolvedPermissionMode ?? undefined)) {
            const updated = await sessionUpdateMetadata(
                args.targetSessionId,
                latestTarget.metadata,
                latestTarget.metadataVersion,
                metadata => ({
                    ...metadata,
                    forkPermissionMode: resolvedPermissionMode ?? undefined,
                }),
            );
            assertAccountRuntime();
            const postUpdate = storage.getState().sessions[args.targetSessionId];
            if (postUpdate && postUpdate.metadataVersion <= updated.version) {
                storage.getState().applySessions([{
                    ...postUpdate,
                    metadata: updated.metadata,
                    metadataVersion: updated.version,
                }]);
            }
        }
        storage.getState().updateSessionPermissionMode(args.targetSessionId, resolvedPermissionMode);
        const finalTarget = storage.getState().sessions[args.targetSessionId];
        return {
            ok: true,
            permissionMode: resolvedPermissionMode,
            targetMetadataVersion: finalTarget?.metadataVersion ?? 0,
        };
    } catch (error) {
        return {
            ok: false,
            errorMessage: error instanceof Error ? error.message : String(error),
        };
    }
}
