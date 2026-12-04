import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { assertAccountRuntime } from '@/auth/accountRuntime';
import { isMachineOnline } from '@/utils/machineUtils';
import { storage } from './storage';
import { sync } from './sync';
import { machineSpawnNewSession, type ForkOptions, type SpawnSessionResult } from './ops';
import { ensureSessionHydratedWithRetry } from './ensureSessionHydratedWithRetry';
import { attachSessionContinuationContext, prepareSessionContinuationContext } from './sessionContextHandoff';
import { buildPortableContextPreview, truncatePortableForkArchive, type PortableForkBoundary } from './portableContext';

type PortableForkSource = { kind: 'gemini' | 'antigravity'; sessionId: string; machineId: string; directory: string };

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
        const original = storage.getState().sessions[source.sessionId];
        const assertSource = () => {
            assertAccountRuntime();
            const state = storage.getState(), metadata = state.sessions[source.sessionId]?.metadata;
            if (!metadata || metadata.flavor !== source.kind || metadata.machineId !== source.machineId
                || metadata.path !== source.directory) throw new Error('portable-fork-source-changed');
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
        const prepared = await prepareSessionContinuationContext(source.sessionId);
        prepared.assertCurrent();
        if (boundary) {
            prepared.archive = truncatePortableForkArchive(prepared.archive, boundary);
            prepared.context = buildPortableContextPreview(prepared.archive.snapshot);
            prepared.sha256 = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify(prepared.archive));
            prepared.assertCurrent();
        }
        assertSource();
        const spawned = await machineSpawnNewSession({ machineId: source.machineId,
            directory: options.targetDirectory ?? source.directory, agent: source.kind, approvedNewDirectoryCreation: false });
        if (spawned.type !== 'success') return spawned;
        targetId = spawned.sessionId;
        if (!await ensureSessionHydratedWithRetry(targetId)) return { type: 'error', errorCode: 'session-hydration-failed',
            errorMessage: 'session-hydration-failed', sessionId: targetId };
        assertAccountRuntime();
        await attachSessionContinuationContext(targetId, source.sessionId, prepared, { portableFork: {
            ...(options.cutAfterMessageId ? { forkedFromMessageId: options.forkedFromMessageId ?? options.cutAfterMessageId } : {}),
        } });
        prepared.assertCurrent();
        const current = storage.getState();
        current.updateSessionPermissionMode(targetId, original.permissionMode ?? null);
        current.updateSessionModelMode(targetId, original.modelMode ?? null);
        current.updateSessionEffortLevel(targetId, original.effortLevel ?? null);
        current.updateSessionFastMode(targetId, original.fastMode ?? false);
        return { type: 'success', sessionId: targetId };
    } catch (error) {
        return { type: 'error', errorMessage: error instanceof Error ? error.message : String(error), ...(targetId ? { sessionId: targetId } : {}) };
    }
}
