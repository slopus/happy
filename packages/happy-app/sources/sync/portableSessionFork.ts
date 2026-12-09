import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { isMachineOnline } from '@/utils/machineUtils';
import { storage } from './storage';
import type { Metadata } from './storageTypes';
import { sync } from './sync';
import { machineSpawnNewSession, type ForkOptions, type SpawnSessionResult } from './ops';
import { ensureSessionHydratedWithRetry } from './ensureSessionHydratedWithRetry';
import { attachSessionContinuationContext, prepareSessionContinuationContext } from './sessionContextHandoff';
import { assertPortableContextSourceScope, type PortableForkBoundary } from './portableContext';
import { buildInstantForkPreviewMessages, registerPendingPortableFork } from './portableForkRuntime';

type PortableForkSource = { kind: 'gemini' | 'antigravity'; sessionId: string; machineId: string; directory: string };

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

/** A new provider session receives a verified immutable prefix, with no writes
 * to the parent or its logical conversation authority and no provider resume. */
export async function forkPortableSession(source: PortableForkSource, options: ForkOptions = {}): Promise<SpawnSessionResult> {
    let targetId: string | undefined;
    try {
        assertAccountRuntime();
        const owner = sync.encryption;
        const account = getRuntimeAccountSelection();
        const original = storage.getState().sessions[source.sessionId];
        const assertSource = () => {
            assertAccountRuntime();
            if (sync.encryption !== owner || getRuntimeAccountSelection() !== account) {
                throw new Error('portable-context-owner-changed');
            }
            const state = storage.getState(), metadata = state.sessions[source.sessionId]?.metadata;
            if (!metadata || metadata.flavor !== source.kind || metadata.machineId !== source.machineId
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
        const applyInheritedModes = (sessionId: string) => {
            const current = storage.getState();
            current.updateSessionPermissionMode(sessionId, original.permissionMode ?? null);
            current.updateSessionModelMode(sessionId, original.modelMode ?? null);
            current.updateSessionEffortLevel(sessionId, original.effortLevel ?? null);
            current.updateSessionFastMode(sessionId, original.fastMode ?? false);
        };
        if (options.instant) {
            const lineage = collectCachedSourceLineage(source.sessionId);
            const loadedMessages = storage.getState().sessionMessages?.[source.sessionId]?.messages ?? [];
            const minAfterSeq = original?.metadata?.portableContextBoundary?.afterSeq ?? 0;
            const previewMessages = buildInstantForkPreviewMessages(
                loadedMessages,
                boundary,
                messageId => sync.getMessageWireSeq(source.sessionId, messageId),
                messageId => sync.getMessageWireBlockKey(source.sessionId, messageId),
                minAfterSeq,
            );
            const preparePromise = prepareSessionContinuationContext(
                source.sessionId,
                boundary ? { boundary } : undefined,
            );
            void preparePromise.catch(() => {});
            const spawned = await machineSpawnNewSession({
                machineId: source.machineId,
                directory: options.targetDirectory ?? source.directory,
                agent: source.kind,
                approvedNewDirectoryCreation: false,
            });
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
                agent: source.kind,
                previewMessages,
                isCurrent: isRuntimeOwned,
                runAttempt: async (isAttemptCurrent, attempt) => {
                    const assertAttemptCurrent = () => {
                        if (!isAttemptCurrent()) throw new Error('portable-context-target-changed');
                    };
                    assertAttemptCurrent();
                    const prepared = attempt === 1
                        ? await preparePromise
                        : await prepareSessionContinuationContext(
                            source.sessionId,
                            boundary ? { boundary } : undefined,
                        );
                    assertAttemptCurrent();
                    prepared.assertCurrent();
                    assertSource();
                    await attachSessionContinuationContext(spawnedTargetId, source.sessionId, prepared, {
                        portableFork: portableForkMeta,
                        assertCurrent: assertAttemptCurrent,
                        seedUiHandoff: true,
                    });
                    assertAttemptCurrent();
                    prepared.assertCurrent();
                },
            });
            return { type: 'success', sessionId: spawnedTargetId };
        }
        const prepared = await prepareSessionContinuationContext(
            source.sessionId,
            boundary ? { boundary } : undefined,
        );
        prepared.assertCurrent();
        assertSource();
        const spawned = await machineSpawnNewSession({ machineId: source.machineId,
            directory: options.targetDirectory ?? source.directory, agent: source.kind, approvedNewDirectoryCreation: false });
        if (spawned.type !== 'success') return spawned;
        targetId = spawned.sessionId;
        if (!await ensureSessionHydratedWithRetry(targetId)) return { type: 'error', errorCode: 'session-hydration-failed',
            errorMessage: 'session-hydration-failed', sessionId: targetId };
        assertAccountRuntime();
        await attachSessionContinuationContext(targetId, source.sessionId, prepared, {
            portableFork: portableForkMeta,
            seedUiHandoff: true,
        });
        prepared.assertCurrent();
        applyInheritedModes(targetId);
        return { type: 'success', sessionId: targetId };
    } catch (error) {
        return { type: 'error', errorMessage: error instanceof Error ? error.message : String(error), ...(targetId ? { sessionId: targetId } : {}) };
    }
}
