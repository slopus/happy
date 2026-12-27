import { transferMotionReference } from '@/components/motionWorkbench/transferMotionReference';
import { prepareConversationSwitch, reserveConversationSwitch, releaseConversationSwitchReservation, claimConversationSwitch, commitConversationSwitch, releaseConversationSwitch, type ConversationSwitch, type ConversationSwitchReservation } from '@/sync/conversationSwitch';
import * as React from 'react';
import { assertAccountRuntime } from '@/auth/accountRuntime';
import { randomUUID } from 'expo-crypto';
import { portableNativeSourceIdentity } from '@slopus/happy-wire';
import { Modal } from '@/modal';
import { t } from '@/text';
import { formatBringBackDisplayPrefix, formatBringBackLiteralPrefix, type BringBackSnippet } from '@/components/sideChat/bringBackDraft';
import { sync, type LocalMessageQueueReceipt } from '@/sync/sync';
import { storage } from '@/sync/storage';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import { isTaskPermissionModeSelectable, normalizeTaskPermissionMode } from '@/utils/taskPermissionModes';
import { machineSpawnNewSession, machineSpawnConversationSession, machineCancelConversationLaunch, sessionPrepareConversation, sessionSetPermissionMode, type SpawnSessionResult } from '@/sync/ops';
import { resolveAbsolutePath } from '@/utils/pathUtils';
import { createScratchSessionDirectory, isAutoApprovableScratchDirectory, isScratchWorkspaceSelection } from '@/utils/scratchWorkspace';
import { isMachineOnline } from '@/utils/machineUtils';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import type { Machine } from '@/sync/storageTypes';
import type { NewSessionAgentType } from '@/sync/persistence';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import { organizeSession } from '@/sync/sidebarOrganization';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { traceStartup } from '@/sync/sessionStartupTrace';
import { sessionStartupTraceRuntime, type WebStartupTraceHandle } from '@/sync/sessionStartupTraceRuntime';
import { markSessionCriticalPathHydrationRetry } from '@/sync/sessionCriticalPathProbeBridge';
import { attachSessionContinuationContext, prepareSessionContinuationContext, buildPortableContextPreview, assertPortableContextSourceScope, type PreparedSessionContinuationContext } from '@/sync/sessionContextHandoff';
import type { MessageModeMeta } from '@/sync/messageMeta';

type NativeResume = Extract<SpawnSessionResult, { type: 'success' }>['nativeResume'];

export interface SpawnSessionArgs {
    continueInCurrentConversation?: boolean;
    /** Internal immutable reservation; never contains a client-selected native ID. */
    conversationReservation?: ConversationSwitchReservation;
    machineId: string;
    machine: Machine;
    /** Working directory on the machine; null/empty falls back to the home dir (~). */
    path: string | null;
    agent: NewSessionAgentType;
    /** Existing worktree absolute path, or null/'__none__' for no worktree. */
    worktreeKey: string | null;
    /** Per-session mode overrides selected before the first message. */
    permissionMode?: string | null;
    modelMode?: string | null;
    effortLevel?: string | null;
    fastMode?: boolean;
    discussing?: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string;
    /** Initial prompt to send into the freshly spawned session. */
    prompt: string;
    /** Short transcript text when the initial prompt carries hidden instructions. */
    displayText?: string;
    /** Optional structured annotation review attached alongside the initial prompt. */
    annotationReview?: import('@/sync/messageStagingQueue').StagedMessage['annotationReview'];
    /** Literal quoted-annotation prefix prepended strictly after composer reference resolution. */
    literalAnnotationPrefix?: string;
    /** Preserves literal provenance so recovered/edited drafts never resolve raw `<paws-context>` tags (V2R1-P0-1). */
    literalDraft?: boolean;
    /** Explicit structured references selected in the composer alongside a literal draft body. */
    composerReferences?: readonly import('@/sync/composerReferences').ComposerReference[];
    /** Literal side-chat bring-back snippets appended strictly after composer reference resolution. */
    bringBackSnippets?: readonly BringBackSnippet[];
    /** Image attachments to send with the initial message (claude-only). */
    images?: AttachmentPreview[];
    /** Extra environment passed to daemon-spawned agent process. */
    environmentVariables?: Record<string, string>;
    /** Optional sidebar List that should own the newly created session. */
    sidebarListId?: string | null;
    /** Carry complete, retrievable history when explicitly changing Agent/connection. */
    continuationSourceSessionId?: string;
    motionReference?: import('@/components/fileWorkspace/context').FileReference;
    /** Private, account-scoped role-config context; never a target model override. */
    roleConfigurationId?: string;
}

export type SpawnSessionCoreResult =
    | { type: 'success'; sessionId: string; nativeResume?: NativeResume }
    | { type: 'cancelled' }
    | { type: 'error'; message: string; sessionId?: string; notDispatched?: boolean; conversationCancelled?: true };

type PendingHydration = {
    sessionId: string;
    args: SpawnSessionArgs;
    trace: SessionStartupTraceContext;
    retrying: boolean;
    queued: boolean;
    receipt?: LocalMessageQueueReceipt;
    configured: boolean;
    motionTransferred?: boolean;
    handoff?: { sourceId: string; context?: PreparedSessionContinuationContext; coverage?: NonNullable<NativeResume>['coverage']; nativeResume?: NativeResume; attached: boolean };
    onQueued?: () => void | Promise<void>;
    conversation?: ConversationSwitch & { claimed?: boolean; committed?: boolean; sendingStarted?: boolean };
};

type PendingLaunch = {
    args: SpawnSessionArgs; approvedNewDirectoryCreation: boolean; trace: SessionStartupTraceContext;
    conversation?: ConversationSwitchReservation; reserved?: boolean; retrying: boolean; onQueued?: () => void | Promise<void>;
    handoff?: PendingHydration['handoff'];
    everOutcomeUnknown?: boolean;
};

type SessionStartupTraceContext = {
    traceId: string;
    startedAt: number;
    runtimeHandle: WebStartupTraceHandle;
    machineId: string;
    emittedStages: Set<'web.session.hydrated' | 'web.first_message.queued' | 'web.session.navigated'>;
};

function safelyTraceStartup(event: Parameters<typeof traceStartup>[0]): void {
    try {
        traceStartup(event);
    } catch {
        // Startup observability is best-effort and must never affect navigation.
    }
}

function runtimeTimestamp(): number {
    try {
        if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
    } catch {
        // Date.now remains available in restricted web runtimes.
    }
    return Date.now();
}

function traceWebStartupStage(
    trace: SessionStartupTraceContext | undefined,
    stage: 'web.session.hydrated' | 'web.first_message.queued' | 'web.session.navigated',
    sessionId: string,
    outcome: 'success' | 'error' = 'success',
    errorCode?: string,
): void {
    if (!trace) return;
    if (outcome === 'success') {
        if (trace.emittedStages.has(stage)) return;
        trace.emittedStages.add(stage);
    }
    const timestamp = Date.now();
    safelyTraceStartup({
        traceId: trace.traceId,
        stage,
        timestamp,
        duration: timestamp - trace.startedAt,
        outcome,
        sessionId,
        machineId: trace.machineId,
        ...(errorCode ? { errorCode } : {}),
    });
}

export function configureSpawnedSession(sessionId: string, args: Pick<SpawnSessionArgs, 'permissionMode' | 'modelMode' | 'effortLevel' | 'fastMode' | 'sidebarListId'>): void {
    const sessionStorage = storage.getState();
    if (args.permissionMode !== undefined) {
        sessionStorage.updateSessionPermissionMode(sessionId, args.permissionMode);
    }
    if (args.modelMode !== undefined) {
        sessionStorage.updateSessionModelMode(sessionId, args.modelMode);
    }
    if (args.effortLevel !== undefined) {
        sessionStorage.updateSessionEffortLevel(sessionId, args.effortLevel);
    }
    if (args.fastMode !== undefined) {
        sessionStorage.updateSessionFastMode(sessionId, args.fastMode);
    }
    if (args.sidebarListId) {
        sync.applySettings({
            sidebarOrganization: organizeSession(
                sessionStorage.settings.sidebarOrganization,
                sessionId,
                { listId: args.sidebarListId, tagIds: [] },
            ),
        });
    }
}

/** Empty AGY sessions have no first message to apply their launch permission. */
async function configureEmptyAntigravitySession(sessionId: string, args: SpawnSessionArgs, isCurrent: () => boolean): Promise<void> {
    if (args.agent !== 'antigravity' || args.continueInCurrentConversation || args.prompt || args.images?.length || args.literalAnnotationPrefix || args.bringBackSnippets?.length || args.composerReferences?.length) return;
    assertAccountRuntime();
    if (!isCurrent()) throw new Error('Antigravity launch is no longer current');
    const worker = storage.getState().sessions[sessionId]?.metadata;
    if (worker?.flavor !== 'antigravity' || worker.machineId !== args.machineId
        || typeof worker.hostPid !== 'number' || !Number.isSafeInteger(worker.hostPid) || worker.hostPid <= 0) {
        throw new Error('Antigravity launch worker is unavailable');
    }
    const mode = normalizeTaskPermissionMode('antigravity', args.permissionMode
        ?? resolveAgentDefaultConfig(storage.getState().settings?.agentDefaultOverrides, 'antigravity').permissionMode) ?? 'bypassPermissions';
    if (mode !== 'default' && mode !== 'bypassPermissions') throw new Error('Unsupported Antigravity launch permission');
    const identity = [worker.hostPid, worker.machineId, worker.path];
    if (!await sessionSetPermissionMode(sessionId, mode)) throw new Error('Antigravity launch permission was not acknowledged');
    assertAccountRuntime();
    if (!isCurrent()) throw new Error('Antigravity launch is no longer current');
    const currentSession = storage.getState().sessions[sessionId];
    const current = currentSession?.metadata;
    if (!currentSession || !current || current.flavor !== 'antigravity' || current.hostPid !== identity[0]
        || current.machineId !== identity[1] || current.path !== identity[2] || current.conversationDeletePlan
        || ['archived', 'archiveRequested'].includes(current.lifecycleState ?? '')) throw new Error('Antigravity launch worker changed');
    // Mirror only the ACK, as the existing picker does. Native publication can arrive later.
    storage.getState().applySessions([{ ...currentSession, metadata: { ...current, acpPermissionMode: mode } }]);
}

/**
 * Inline session spawn used by the compose-first home. The non-navigating core
 * resolves/spawns/configures a session, while `spawn` preserves the existing
 * send-once then navigate behavior for current callers.
 */
export type SessionSpawnerCheckpoint = { reservation: ConversationSwitchReservation; targetId?: string; nativeResume?: NativeResume };
export type SessionSpawnerOptions = {
    requestId?: string;
    checkpoint?: (checkpoint: SessionSpawnerCheckpoint) => Promise<void>;
    resume?: SessionSpawnerCheckpoint;
    dispatch?: (input: { record: ConversationSwitch; args: SpawnSessionArgs; receipt: LocalMessageQueueReceipt;
        context?: PreparedSessionContinuationContext; isCurrent: () => boolean }) => Promise<void>;
    navigateToSession?: (sessionId: string) => void;
};

/** The operation owner can outlive a React route. Legacy callers dispose it on unmount. */
export function createSessionSpawner(options: SessionSpawnerOptions = {}) {
    const navigateToSession = options.navigateToSession ?? (() => {});
    let snapshot: { sending: boolean; hydrationError: { sessionId: string } | null } = { sending: false, hydrationError: null };
    const listeners = new Set<() => void>();
    const setSending = (sending: boolean) => { if (snapshot.sending === sending) return; snapshot = { ...snapshot, sending }; listeners.forEach(listener => listener()); };
    const setHydrationError = (hydrationError: { sessionId: string } | null) => { snapshot = { ...snapshot, hydrationError }; listeners.forEach(listener => listener()); };
    const pendingHydration: { current: PendingHydration | null } = { current: null };
    const pendingLaunch: { current: PendingLaunch | null } = { current: null };
    const sendingOperations = { current: 0 };
    const spawningRef = { current: false };
    const mountedRef = { current: true };
    let resumeTarget = options.resume?.targetId ? options.resume : undefined;

    const beginSending = () => {
        sendingOperations.current += 1;
        if (mountedRef.current && sendingOperations.current === 1) setSending(true);
    };
    const endSending = () => {
        sendingOperations.current = Math.max(0, sendingOperations.current - 1);
        if (mountedRef.current && sendingOperations.current === 0) setSending(false);
    };

    const spawnSession = async (
        args: SpawnSessionArgs,
        approvedNewDirectoryCreation: boolean = false,
        startupTrace?: SessionStartupTraceContext,
        onRegistered?: (sessionId: string, nativeResume?: NativeResume) => void | Promise<void>,
    ): Promise<SpawnSessionCoreResult> => {
        if (!mountedRef.current) return { type: 'cancelled' };
        if (args.continueInCurrentConversation && !args.conversationReservation) return { type: 'error', message: 'conversation-reservation-required', notDispatched: true };
        const { machineId, machine, path, agent, worktreeKey, environmentVariables } = args;
        if (!isMachineOnline(machine)) {
            const message = t('newSession.machineOffline');
            Modal.alert(t('common.error'), message);
            return { type: 'error', message, notDispatched: true };
        }

        beginSending();
        try {
            const isScratch = isScratchWorkspaceSelection(path);
            const scratchDirectory = isScratch
                ? createScratchSessionDirectory({
                    happyHomeDir: machine.metadata?.happyHomeDir,
                    homeDir: machine.metadata?.homeDir,
                })
                : null;
            if (isScratch && !scratchDirectory) {
                const message = t('directoryPicker.noProjectUnavailable');
                Modal.alert(t('common.error'), message);
                return { type: 'error', message, notDispatched: true };
            }
            const pathToUse = (path ?? '').trim() || '~';
            const absolutePath = scratchDirectory ?? resolveAbsolutePath(pathToUse, machine.metadata?.homeDir);

            // Existing worktree → spawn directly in it. Worktree creation remains
            // owned by /new and is not supported by this straightforward core.
            const spawnDirectory = (!isScratch && worktreeKey && worktreeKey !== '__none__' && worktreeKey !== '__new__')
                ? worktreeKey
                : absolutePath;
            const initialApprovedDirectoryCreation = approvedNewDirectoryCreation
                || isAutoApprovableScratchDirectory(spawnDirectory, {
                    happyHomeDir: machine.metadata?.happyHomeDir,
                    homeDir: machine.metadata?.homeDir,
                });

            const runSpawn = async (approved: boolean): Promise<SpawnSessionCoreResult> => {
                const restored = resumeTarget;
                resumeTarget = undefined;
                const result: SpawnSessionResult = restored?.targetId
                    ? { type: 'success', sessionId: restored.targetId, ...(restored.nativeResume ? { nativeResume: restored.nativeResume } : {}) }
                    : args.continueInCurrentConversation && args.conversationReservation
                    ? await machineSpawnConversationSession({ machineId, rootSessionId: args.conversationReservation.rootId,
                        sourceSessionId: args.conversationReservation.sourceId, requestId: args.conversationReservation.requestId,
                        targetAgent: agent, expectedCodexAccountProfileId: args.expectedCodexAccountProfileId,
                        ...(agent === 'codex' ? {
                            ...(args.modelMode && args.modelMode !== 'default' ? { codexModel: args.modelMode } : {}),
                            ...(args.effortLevel && args.effortLevel !== 'default' ? { codexEffort: args.effortLevel } : {}),
                            codexPermissionMode: args.permissionMode ?? resolveAgentDefaultConfig(storage.getState().settings?.agentDefaultOverrides, agent).permissionMode,
                        } : {}),
                        ...(args.magpieModel ? { magpieModel: args.magpieModel } : {}),
                        ...(startupTrace ? { traceId: startupTrace.traceId } : {}),
                    })
                    : await machineSpawnNewSession({
                    machineId,
                    directory: spawnDirectory,
                    approvedNewDirectoryCreation: approved,
                    agent,
                    environmentVariables,
                    expectedCodexAccountProfileId: args.expectedCodexAccountProfileId,
                    ...(args.magpieModel ? { magpieModel: args.magpieModel } : {}),
                    ...(startupTrace ? { traceId: startupTrace.traceId } : {}),
                });

                switch (result.type) {
                    case 'success': {
                        if (!mountedRef.current) return { type: 'cancelled' };
                        await onRegistered?.(result.sessionId, result.nativeResume);
                        const hydrated = await ensureSessionHydratedWithRetry(result.sessionId);
                        if (!hydrated) {
                            return {
                                type: 'error',
                                message: 'newSession.sessionHydrationFailed',
                                sessionId: result.sessionId,
                            };
                        }
                        traceWebStartupStage(startupTrace, 'web.session.hydrated', result.sessionId);
                        if (!mountedRef.current) return { type: 'cancelled' };
                        configureSpawnedSession(result.sessionId, {
                            ...args,
                            permissionMode: normalizeTaskPermissionMode(args.agent, args.permissionMode),
                        });
                        try { await configureEmptyAntigravitySession(result.sessionId, args, () => mountedRef.current); }
                        catch (error) { return { type: 'error', sessionId: result.sessionId,
                            message: error instanceof Error ? error.message : 'Antigravity launch permission failed' }; }
                        return { type: 'success', sessionId: result.sessionId, nativeResume: result.nativeResume };
                    }
                    case 'requestToApproveDirectoryCreation': {
                        const approved = await Modal.confirm(
                            t('composeHome.createDirectoryTitle'),
                            t('composeHome.createDirectoryMessage', { path: result.directory }),
                            { cancelText: t('common.cancel'), confirmText: t('common.create') },
                        );
                        return approved && mountedRef.current ? runSpawn(true) : { type: 'cancelled' };
                    }
                    case 'error':
                        Modal.alert(t('common.error'), result.errorMessage);
                        return { type: 'error', message: result.errorMessage, ...('notDispatched' in result && result.notDispatched ? { notDispatched: true } : {}),
                            ...('conversationCancelled' in result && result.conversationCancelled ? { conversationCancelled: true } : {}) };
                }
            };

            return await runSpawn(initialApprovedDirectoryCreation);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to start session';
            if (mountedRef.current) Modal.alert(t('common.error'), message);
            return { type: 'error', message };
        } finally {
            endSending();
        }
    };

    const cancelUnsentCandidate = async (pending: PendingHydration): Promise<void> => {
        if (!pending.conversation || pending.queued || pending.conversation.sendingStarted) throw new Error('The candidate delivery outcome must be recovered before cancellation.');
        if (!pending.conversation.claimed) {
            const reservation = storage.getState().sessions?.[pending.conversation.rootId]?.metadata?.conversationSwitch;
            if (reservation?.id === pending.conversation.requestId && reservation.sourceSessionId === pending.conversation.sourceId
                && (reservation.targetSessionId === undefined || reservation.targetSessionId === pending.sessionId)) {
                pending.conversation.claimed = reservation.targetSessionId === pending.sessionId;
            } else await reserveConversationSwitch(pending.conversation);
        }
        const result = await machineCancelConversationLaunch({ machineId: pending.args.machineId,
            rootSessionId: pending.conversation.rootId, sourceSessionId: pending.conversation.sourceId,
            requestId: pending.conversation.requestId });
        if (!result.success || result.cancelled !== true || (result.targetSessionId && result.targetSessionId !== pending.sessionId)) throw new Error('The old candidate could not be cancelled safely.');
        if (pending.conversation.claimed) await releaseConversationSwitch(pending.conversation);
        else await releaseConversationSwitchReservation(pending.conversation);
        if (pendingHydration.current === pending) pendingHydration.current = null;
        pendingLaunch.current = null;
        if (mountedRef.current) setHydrationError(null);
    };

    const finishPending = async (pending: PendingHydration): Promise<boolean> => {
        if (pending.handoff?.context && !pending.queued && !pending.conversation?.sendingStarted) {
            try { pending.handoff.context.assertIdentityCurrent?.(); }
            catch (error) { if (pending.conversation) await cancelUnsentCandidate(pending); throw error; }
            try { pending.handoff.context.assertCurrent?.(); }
            catch {
                // A failed pre-send attempt may rebuild an archive for newly
                // acknowledged history. A native restore keeps its epoch fence.
                pending.handoff.context = undefined;
                pending.handoff.attached = false;
            }
        }
        if (pending.handoff && !pending.handoff.attached) {
            // Native restoration retires the previous wrapper first. Snapshot
            // afterwards so its final acknowledged events belong to this archive.
            if (!pending.handoff.context) {
                const prepared = await prepareSessionContinuationContext(pending.handoff.sourceId);
                const native = pending.handoff.nativeResume;
                if (native) {
                    const sources = native.contextSources;
                    const heads = prepared.archive.snapshot.heads;
                    if (!sources?.length || sources.some(source => {
                        const head = heads.find(head => head.sessionId === source.sessionId);
                        const metadata = storage.getState().sessions?.[source.sessionId]?.metadata;
                        return !head || !metadata || portableNativeSourceIdentity(metadata) !== source.identity;
                    })) {
                        await cancelUnsentCandidate(pending);
                        throw new Error('native-source-scope-changed-requires-fresh-session');
                    }
                }
                if (native && native.contextEpoch !== undefined) {
                    // Frozen prefixes can belong to independent chats whose
                    // live parent has since cleared. Only this restored native's
                    // proven logical chain participates in its epoch check.
                    const logicalIds = new Set(native.contextSources?.map(source => source.sessionId));
                    const resetHead = prepared.archive.snapshot.heads.find(head => logicalIds.has(head.sessionId)
                        && storage.getState().sessions?.[head.sessionId]?.metadata?.portableContextBoundary);
                    const reset = resetHead ? { sessionId: resetHead.sessionId,
                        boundaryId: storage.getState().sessions[resetHead.sessionId].metadata!.portableContextBoundary!.id } : null;
                    if (JSON.stringify(reset) !== JSON.stringify(native.contextEpoch)) {
                        await cancelUnsentCandidate(pending);
                        throw new Error('native-context-reset-requires-fresh-session');
                    }
                }
                pending.handoff.context = pending.handoff.coverage?.length
                    ? { ...prepared, context: buildPortableContextPreview(prepared.archive.snapshot, pending.handoff.coverage) }
                    : prepared;
            }
            await attachSessionContinuationContext(pending.sessionId, pending.handoff.sourceId, pending.handoff.context);
            pending.handoff.attached = true;
        }
        if (!mountedRef.current || pendingHydration.current !== pending) return false;
        if (pending.conversation && !pending.conversation.claimed) {
            await claimConversationSwitch(pending.conversation);
            pending.conversation.claimed = true;
        }
        if (!mountedRef.current || pendingHydration.current !== pending) {
            if (pending.conversation?.claimed && !pending.conversation.sendingStarted) await releaseConversationSwitch(pending.conversation);
            return false;
        }
        if (pending.args.motionReference && pending.args.continuationSourceSessionId && !pending.queued && !pending.motionTransferred) {
            try {
                const transferred = await transferMotionReference(pending.args.continuationSourceSessionId, pending.sessionId,
                    pending.args.motionReference, pending.args.prompt, () => mountedRef.current && pendingHydration.current === pending);
                if (!mountedRef.current || pendingHydration.current !== pending) return false;
                pending.args.prompt = transferred.prompt; pending.args.motionReference = transferred.reference;
                pending.motionTransferred = true;
            } catch (error) {
                if (pending.conversation) await cancelUnsentCandidate(pending);
                throw error;
            }
        }
        if (options.dispatch && pending.conversation) {
            // The daemon owns readiness, exact-byte delivery and pointer commit
            // after its durable ACK. Nothing here may fall back to a direct POST.
            const isCurrent = () => {
                if (!mountedRef.current || pendingHydration.current !== pending) return false;
                try { assertAccountRuntime(); pending.handoff?.context?.assertCurrent?.(); return true; } catch { return false; }
            };
            if (!pending.receipt) {
                await pending.handoff?.context?.verifyCurrent?.();
                if (!isCurrent()) throw new Error('Conversation submission owner changed');
                const modeMeta: MessageModeMeta = {
                    permissionMode: normalizeTaskPermissionMode(pending.args.agent,
                        pending.args.permissionMode ?? resolveAgentDefaultConfig(storage.getState().settings?.agentDefaultOverrides, pending.args.agent).permissionMode) as MessageModeMeta['permissionMode'],
                    permissionModeExplicit: true,
                    model: pending.args.modelMode && pending.args.modelMode !== 'default' ? pending.args.modelMode : null,
                    effort: pending.args.effortLevel && pending.args.effortLevel !== 'default' ? pending.args.effortLevel : null,
                    fast: pending.args.fastMode === true,
                };
                const bringBackPrefix = formatBringBackLiteralPrefix(pending.args.bringBackSnippets, t('sideChat.bringBackPromptIntro'));
                const literalContextPrefix = [bringBackPrefix, pending.args.literalAnnotationPrefix].filter(Boolean).join('\n\n') || undefined;
                const literalDisplayPrefix = formatBringBackDisplayPrefix(pending.args.bringBackSnippets);
                pending.receipt = await sync.sendMessage(pending.sessionId, pending.args.prompt, { source: 'new_session',
                    ...(pending.args.displayText !== undefined ? { displayText: pending.args.displayText } : {}),
                    ...(pending.args.annotationReview ? { annotationReview: pending.args.annotationReview } : {}),
                    ...(pending.args.literalDraft ? { skipComposerReferenceResolution: true } : {}),
                    ...(pending.args.literalDraft && pending.args.composerReferences?.length ? { explicitComposerReferences: pending.args.composerReferences } : {}),
                    ...(literalContextPrefix ? { literalContextPrefix } : {}),
                    ...(literalDisplayPrefix ? { literalDisplayPrefix } : {}),
                    attachments: pending.args.images?.length ? pending.args.images : undefined, modeMeta,
                    deferSending: true, conversationSwitchRequestId: pending.conversation.requestId, isCurrent });
                pending.queued = true;
            }
            await options.dispatch({ record: pending.conversation, args: pending.args, receipt: pending.receipt,
                context: pending.handoff?.context, isCurrent });
            pendingHydration.current = null;
            setHydrationError(null);
            return true;
        }
        let assertPrepared: (() => void) | undefined;
        if (!pending.queued) {
            if (pending.conversation && (pending.args.agent === 'antigravity' || pending.args.agent === 'codex')) {
                assertPrepared = await sessionPrepareConversation(pending.conversation, { agent: pending.args.agent, modelMode: pending.args.modelMode,
                    effortLevel: pending.args.effortLevel, permissionMode: pending.args.permissionMode });
                if (!mountedRef.current || pendingHydration.current !== pending) {
                    if (!pending.conversation.sendingStarted) await releaseConversationSwitch(pending.conversation);
                    return false;
                }
            }
            const attachments = pending.args.images?.length ? pending.args.images : undefined;
            if (pending.args.prompt || attachments || pending.args.literalAnnotationPrefix || pending.args.bringBackSnippets?.length || pending.args.composerReferences?.length) {
                try {
                    if (pending.handoff?.context) await pending.handoff.context.verifyCurrent?.();
                    if (!mountedRef.current || pendingHydration.current !== pending) {
                        if (pending.conversation?.claimed && !pending.conversation.sendingStarted) await releaseConversationSwitch(pending.conversation);
                        return false;
                    }
                    assertPrepared?.();
                    const isCurrent = () => {
                        if (!mountedRef.current || pendingHydration.current !== pending) return false;
                        try { pending.handoff?.context?.assertCurrent?.(); assertPrepared?.(); return true; } catch { return false; }
                    };
                    if (pending.conversation) pending.conversation.sendingStarted = true;
                    let receipt: LocalMessageQueueReceipt;
                    try {
                        const bringBackPrefix = formatBringBackLiteralPrefix(pending.args.bringBackSnippets, t('sideChat.bringBackPromptIntro'));
                        const literalContextPrefix = [bringBackPrefix, pending.args.literalAnnotationPrefix].filter(Boolean).join('\n\n') || undefined;
                        const literalDisplayPrefix = formatBringBackDisplayPrefix(pending.args.bringBackSnippets);
                        receipt = await sync.sendMessage(pending.sessionId, pending.args.prompt, { source: 'new_session', attachments,
                            ...(pending.args.displayText !== undefined ? { displayText: pending.args.displayText } : {}),
                            ...(pending.args.annotationReview ? { annotationReview: pending.args.annotationReview } : {}),
                            ...(pending.args.literalDraft ? { skipComposerReferenceResolution: true } : {}),
                            ...(pending.args.literalDraft && pending.args.composerReferences?.length ? { explicitComposerReferences: pending.args.composerReferences } : {}),
                            ...(literalContextPrefix ? { literalContextPrefix } : {}),
                            ...(literalDisplayPrefix ? { literalDisplayPrefix } : {}),
                            ...(pending.handoff || assertPrepared ? { isCurrent } : {}),
                            ...(pending.conversation ? { conversationSwitchRequestId: pending.conversation.requestId } : {}),
                        });
                    } catch (error) {
                        // sendMessage throws only before its atomic outbox commit.
                        // A rejected upload/encryption must not strand the source.
                        if (pending.conversation) {
                            pending.conversation.claimed = false;
                            pending.conversation.sendingStarted = false;
                            await releaseConversationSwitch(pending.conversation);
                        }
                        throw error;
                    }
                    if (receipt?.type !== 'queued' || receipt.sessionId !== pending.sessionId || !receipt.localIds.length) {
                        throw new Error('local-message-queue-unconfirmed');
                    }
                    pending.queued = true;
                    pending.receipt = receipt;
                    traceWebStartupStage(pending.trace, 'web.first_message.queued', pending.sessionId);
                } catch (error) {
                    traceWebStartupStage(pending.trace, 'web.first_message.queued', pending.sessionId, 'error', 'local-message-queue-failed');
                    throw error;
                }
            } else pending.queued = true;
        }
        if (pending.receipt && !await sync.awaitLocalMessageProjection(pending.sessionId, pending.receipt.localIds, pending.receipt)) {
            throw new Error('local-message-projection-unconfirmed');
        }
        if (pending.conversation) {
            await sync.awaitConversationHandoffDelivery(pending.sessionId, pending.conversation.sourceId);
            // Delivery may finish after the active pointer remounted the source.
            // Record its ACK before a UI lifetime check, once for this receipt.
            const onQueued = pending.onQueued;
            pending.onQueued = undefined;
            try { await onQueued?.(); } catch { /* Draft cleanup cannot undo delivered work. */ }
        }
        if (!mountedRef.current || pendingHydration.current !== pending) return false;
        if (pending.conversation && !pending.conversation.committed) {
            await commitConversationSwitch(pending.conversation);
            pending.conversation.committed = true;
        }
        // The route may synchronously dismiss/unmount the compose component.
        // Transfer or clear its accepted draft before invoking navigation.
        const onQueued = pending.onQueued;
        pending.onQueued = undefined;
        try { await onQueued?.(); } catch { /* Draft cleanup cannot undo queued work. */ }
        if (!pending.conversation) navigateToSession(pending.sessionId);
        traceWebStartupStage(pending.trace, 'web.session.navigated', pending.sessionId);
        pendingHydration.current = null;
        if (mountedRef.current) setHydrationError(null);
        return true;
    };

    const finishLaunch = async (launch: PendingLaunch): Promise<boolean> => {
        if (launch.conversation && !launch.reserved) {
            await reserveConversationSwitch(launch.conversation);
            launch.reserved = true;
            await options.checkpoint?.({ reservation: launch.conversation });
        }
        if (!mountedRef.current) {
            if (launch.conversation && launch.reserved) await releaseConversationSwitchReservation(launch.conversation);
            return false;
        }
        const args = launch.args;
        const result = await spawnSession(args, launch.approvedNewDirectoryCreation, launch.trace, async (sessionId, nativeResume) => {
            sessionStartupTraceRuntime.bindSession(launch.trace.runtimeHandle, sessionId);
            pendingHydration.current = { sessionId, args, trace: launch.trace, retrying: false, queued: false, configured: false,
                ...(args.continuationSourceSessionId ? { handoff: launch.handoff ?? { sourceId: args.continuationSourceSessionId, attached: false,
                    ...(nativeResume ? { coverage: nativeResume.coverage, nativeResume } : {}) } } : {}),
                onQueued: launch.onQueued,
                ...(launch.conversation ? { conversation: { ...launch.conversation, targetId: sessionId } } : {}),
            };
            pendingLaunch.current = null;
            if (launch.conversation) await options.checkpoint?.({ reservation: launch.conversation, targetId: sessionId, nativeResume });
        });
        if (!mountedRef.current) return false;
        if (result.type !== 'success') {
            const pending = pendingHydration.current;
            if (!pending && launch.conversation && result.type === 'error' && !result.notDispatched) launch.everOutcomeUnknown = true;
            if (!pending && result.type === 'error' && result.notDispatched && (!launch.everOutcomeUnknown || result.conversationCancelled)) {
                if (launch.conversation && launch.reserved) await releaseConversationSwitchReservation(launch.conversation);
                pendingLaunch.current = null;
                setHydrationError(null);
            } else if (!pending && !launch.conversation) {
                pendingLaunch.current = null;
            } else setHydrationError({ sessionId: pending?.sessionId ?? launch.conversation!.rootId });
            return false;
        }
        pendingLaunch.current = null;
        const pending = pendingHydration.current!;
        pending.configured = true;
        return finishPending(pending);
    };

    // Returns true when a session was created (so callers can clear their input).
    const spawn = async (
        args: SpawnSessionArgs,
        approvedNewDirectoryCreation: boolean = false,
        onQueued?: () => void | Promise<void>,
    ): Promise<boolean> => {
        if (!mountedRef.current || pendingHydration.current || pendingLaunch.current || spawningRef.current) {
            return false;
        }
        spawningRef.current = true;
        const startedAt = Date.now();
        const traceId = options.requestId ?? randomUUID();
        const startupTrace: SessionStartupTraceContext = {
            traceId,
            startedAt,
            runtimeHandle: sessionStartupTraceRuntime.begin(traceId, runtimeTimestamp()),
            machineId: args.machineId,
            emittedStages: new Set(),
        };
        safelyTraceStartup({
            traceId: startupTrace.traceId,
            stage: 'web.spawn.clicked',
            timestamp: startedAt,
            outcome: 'success',
            machineId: startupTrace.machineId,
        });
        beginSending();
        try {
            const permissionMode = normalizeTaskPermissionMode(args.agent,
                args.permissionMode ?? resolveAgentDefaultConfig(storage.getState().settings?.agentDefaultOverrides, args.agent).permissionMode);
            if (!isTaskPermissionModeSelectable(args.agent, permissionMode)) throw new Error(t('agentInput.taskPermission.chooseSupported'));
            if (args.continueInCurrentConversation && !args.continuationSourceSessionId) throw new Error('conversation-source-required');
            let conversationRootId: string | undefined;
            if (args.continueInCurrentConversation && args.conversationReservation && options.resume) {
                const reservation = args.conversationReservation;
                if (reservation.requestId !== options.requestId || reservation.sourceId !== args.continuationSourceSessionId
                    || !await sync.refreshConversationSession(reservation.rootId)
                    || reservation.sourceId !== reservation.rootId && !await sync.refreshConversationSession(reservation.sourceId)) throw new Error('Conversation recovery authority unavailable');
                assertAccountRuntime();
                const root = storage.getState().sessions[reservation.rootId]?.metadata;
                if (!root || root.conversationDeletePlan || ['archived', 'archiveRequested'].includes(root.lifecycleState ?? '')
                    || (root.conversationActiveSessionId ?? reservation.rootId) !== reservation.sourceId
                    || root.conversationSwitch?.id !== reservation.requestId || root.conversationSwitch.sourceSessionId !== reservation.sourceId
                    || options.resume.targetId && root.conversationSwitch.targetSessionId && root.conversationSwitch.targetSessionId !== options.resume.targetId) throw new Error('Conversation recovery reservation changed');
                conversationRootId = reservation.rootId;
            } else if (args.continueInCurrentConversation) conversationRootId = await prepareConversationSwitch(args.continuationSourceSessionId!);
            if (args.continuationSourceSessionId) assertPortableContextSourceScope(storage.getState().sessions?.[args.continuationSourceSessionId]?.metadata);
            // Independent new sessions retain their existing pre-spawn snapshot
            // behavior. In-chat native restores collect after retiring writers.
            const handoff = !args.continueInCurrentConversation && args.continuationSourceSessionId
                ? { sourceId: args.continuationSourceSessionId, context: await prepareSessionContinuationContext(args.continuationSourceSessionId), attached: false }
                : undefined;
            if (!mountedRef.current) return false;
            const conversation = conversationRootId ? { rootId: conversationRootId, sourceId: args.continuationSourceSessionId!, requestId: traceId } : undefined;
            const launch: PendingLaunch = { args: { ...args, ...(conversation ? { conversationReservation: conversation } : {}) },
                approvedNewDirectoryCreation, trace: startupTrace, retrying: false, onQueued, conversation, handoff,
                ...(options.resume && args.conversationReservation ? { reserved: true } : {}) };
            pendingLaunch.current = launch;
            return await finishLaunch(launch);
        } catch (error) {
            sessionStartupTraceRuntime.cancel(startupTrace.runtimeHandle, 'spawn-failed');
            const message = error instanceof Error ? error.message : 'Failed to start session';
            const pending = pendingHydration.current as PendingHydration | null;
            const launch = pendingLaunch.current;
            if (mountedRef.current && (pending || launch?.conversation)) setHydrationError({ sessionId: pending?.sessionId ?? launch!.conversation!.rootId });
            if (!pending && !launch?.conversation) pendingLaunch.current = null;
            if (mountedRef.current) Modal.alert(t('common.error'), message);
            return false;
        } finally {
            spawningRef.current = false;
            endSending();
        }
    };

    const retryHydration = async (): Promise<boolean> => {
        const launch = pendingLaunch.current;
        if (mountedRef.current && launch && !launch.retrying && !spawningRef.current) {
            launch.retrying = true;
            spawningRef.current = true;
            beginSending();
            try { return await finishLaunch(launch); }
            catch (error) { if (mountedRef.current) Modal.alert(t('common.error'), error instanceof Error ? error.message : String(error)); return false; }
            finally { launch.retrying = false; spawningRef.current = false; endSending(); }
        }
        if (spawningRef.current) return false;
        const pending = pendingHydration.current;
        if (!mountedRef.current || !pending || pending.retrying) {
            return false;
        }

        pending.retrying = true;
        beginSending();
        try {
            markSessionCriticalPathHydrationRetry();
            const hydrated = await ensureSessionHydratedWithRetry(pending.sessionId);
            if (!hydrated) {
                return false;
            }
            if (!mountedRef.current || pendingHydration.current !== pending) return false;

            traceWebStartupStage(pending.trace, 'web.session.hydrated', pending.sessionId);
            if (!pending.configured) {
                configureSpawnedSession(pending.sessionId, pending.args);
                await configureEmptyAntigravitySession(pending.sessionId, pending.args,
                    () => mountedRef.current && pendingHydration.current === pending);
                pending.configured = true;
            }
            if (!mountedRef.current || pendingHydration.current !== pending) return false;

            return await finishPending(pending);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to start session';
            if (mountedRef.current) Modal.alert(t('common.error'), message);
            return false;
        } finally {
            pending.retrying = false;
            endSending();
        }
    };

    return { retryHydration, spawnSession, spawn,
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        activate: () => { mountedRef.current = true; },
        dispose: () => { mountedRef.current = false; pendingHydration.current = null; pendingLaunch.current = null; },
    };
}

export function useSpawnSession() {
    const navigateToSession = useNavigateToSession();
    const navigation = React.useRef(navigateToSession); navigation.current = navigateToSession;
    const owner = React.useRef<ReturnType<typeof createSessionSpawner> | null>(null);
    if (!owner.current) owner.current = createSessionSpawner({ navigateToSession: id => navigation.current(id) });
    const controller = owner.current;
    const snapshot = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
    React.useEffect(() => { controller.activate(); return controller.dispose; }, [controller]);
    return { ...snapshot, retryHydration: controller.retryHydration, spawnSession: controller.spawnSession, spawn: controller.spawn };
}
