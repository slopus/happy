import { z } from 'zod';
import { v4 as uuid } from 'uuid';
import { ConversationSubmissionStateSchema, QueueConversationInputRequestSchema, portableNativeSourceIdentity } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import type { SpawnSessionArgs } from '@/hooks/useSpawnSession';
import { isMachineOnline } from '@/utils/machineUtils';
import { resolveAgentDefaultConfig } from './agentDefaults';
import { normalizeTaskPermissionMode } from '@/utils/taskPermissionModes';
import { beginConversationSwitchActivity } from './conversationSwitchActivity';
import { getConversationSessionChain, resolveConversationRootSessionId } from './conversationSession';
import { createConversationSubmissionQueue, conversationSubmissionPreferences, type ConversationSubmissionJob, type ConversationSubmissionPreferences } from './conversationSubmissionQueue';
import { settleDeliveredConversationSubmission } from './conversationSubmissionSettlement';
import { initializeMessageStagingQueue, messageStagingQueue, preserveConversationSwitchDraft, type ConversationSwitchDraft } from './messageStagingQueueRuntime';
import { loadConversationSubmissionJobs, saveConversationSubmissionJobs } from './messageStagingQueuePersistence';
import type { MessageModeMeta } from './messageMeta';
import { machineQueueConversationInput } from './ops';
import { storage } from './storage';
import { sync } from './sync';

const preferencesSchema = z.object({ permissionMode: z.string().nullable(), modelMode: z.string().nullable(), effortLevel: z.string().nullable(), fastMode: z.boolean() });
const jobSchema = z.object({ version: z.literal(1), id: z.string().uuid(), rootId: z.string().min(1), sourceId: z.string().min(1),
    recoveryId: z.string().min(1), args: z.object({ machineId: z.string().min(1), agent: z.enum(['codex', 'antigravity']),
        prompt: z.string(), displayText: z.string().optional(), path: z.string().nullable(), continuationSourceSessionId: z.string().min(1), continueInCurrentConversation: z.literal(true),
    }).passthrough(), checkpoint: z.object({ reservation: z.object({ rootId: z.string(), sourceId: z.string(), requestId: z.string().uuid() }),
        targetId: z.string().optional(), nativeResume: z.unknown().optional() }).optional(),
    request: QueueConversationInputRequestSchema.optional(), remote: ConversationSubmissionStateSchema.optional(),
    status: z.enum(['local', 'preparing', 'unknown', 'accepted', 'failed', 'completed']),
    desiredPreferences: preferencesSchema.optional(), preferenceHandoff: z.object({ targetId: z.string(), previous: preferencesSchema,
        current: preferencesSchema, applied: z.literal(true).optional() }).optional(),
    followers: z.array(z.object({ recoveryId: z.string(), modeMeta: z.record(z.string(), z.unknown()) })), settled: z.literal(true).optional(),
}).superRefine((job, context) => {
    const recordMatches = (record: { requestId: string; rootId: string; sourceId: string; targetId?: string }) =>
        record.requestId === job.id && record.rootId === job.rootId && record.sourceId === job.sourceId
        && (!job.checkpoint?.targetId || !record.targetId || record.targetId === job.checkpoint.targetId);
    if (job.args.continuationSourceSessionId !== job.sourceId
        || job.checkpoint && !recordMatches(job.checkpoint.reservation)
        || job.request && (!recordMatches(job.request.record) || job.request.configuration.agent !== job.args.agent)
        || job.remote && (!job.request || !recordMatches(job.remote) || job.remote.targetId !== job.request.record.targetId
            || job.remote.localIds.length !== job.request.localIds.length || job.remote.localIds.some((id, index) => id !== job.request!.localIds[index]))) {
        context.addIssue({ code: 'custom', message: 'Conversation submission journal identity changed' });
    }
});
let runtimeGeneration = 0;
let unsubscribeStorage: (() => void) | undefined;
let owner: { account: ReturnType<typeof getRuntimeAccountSelection>; credentials: ReturnType<typeof sync.getCredentials> } | undefined;
const current = () => !!owner && accountRuntimeCurrent() && owner.account === getRuntimeAccountSelection() && owner.credentials === sync.getCredentials();
const activities = new Map<string, () => void>();
const controllers = new Map<string, { dispose(): void }>();
const unverifiedPreferenceScopes = new Set<string>();
const preferenceScopeVerifications = new Map<string, Promise<void>>();
const ensureActivity = (job: ConversationSubmissionJob) => {
    if (!activities.has(job.id)) activities.set(job.id, beginConversationSwitchActivity(job.rootId, job.sourceId, job.args.agent, job.id));
};
const finishActivity = (id: string) => { activities.get(id)?.(); activities.delete(id); };
function assertCurrent() { if (!current()) throw new Error('Conversation submission owner changed'); }

/** Local next-turn preferences have separate authority from the frozen native
 * startup and message envelopes. An applied handoff can never run again. */
function applyPreferenceHandoff(job: ConversationSubmissionJob, rejectChangedScope = true): boolean {
    const handoff = job.preferenceHandoff, record = job.request?.record;
    if (!handoff || handoff.applied || !record || handoff.targetId !== record.targetId || !current() || unverifiedPreferenceScopes.has(job.id)) return false;
    const state = storage.getState(), root = state.sessions[job.rootId]?.metadata;
    const target = state.sessions[handoff.targetId], metadata = target?.metadata;
    if (!root || !metadata) return false;
    const pending = root.conversationSwitch;
    const owns = pending ? pending.id === job.id && pending.sourceSessionId === job.sourceId && pending.targetSessionId === handoff.targetId
        && (root.conversationActiveSessionId ?? job.rootId) === job.sourceId
        : root.conversationActiveSessionId === handoff.targetId;
    if (!owns || root.conversationDeletePlan || metadata.conversationDeletePlan
        || [root.lifecycleState, metadata.lifecycleState].some(value => ['archived', 'archiveRequested'].includes(value ?? ''))
        || root.machineId !== job.args.machineId || metadata.machineId !== job.args.machineId
        || metadata.conversationRootSessionId !== job.rootId || metadata.continuationOfSessionId !== job.sourceId
        || metadata.path !== job.args.path || root.path !== job.args.path
        || metadata.portableContext?.id !== job.request!.contextId || metadata.portableContext.sha256 !== job.request!.contextSha256) {
        if (rejectChangedScope) { handoff.applied = true; return true; }
        return false;
    }
    const same = (left: ConversationSubmissionPreferences, right: ConversationSubmissionPreferences) =>
        left.permissionMode === right.permissionMode && left.modelMode === right.modelMode
        && left.effortLevel === right.effortLevel && left.fastMode === right.fastMode;
    const selected = conversationSubmissionPreferences(target);
    // A newer ordinary target selection revokes this old pending handoff.
    if (same(selected, handoff.previous) || same(selected, handoff.current)) {
        if (!same(selected, handoff.current)) {
            assertCurrent();
            state.updateSessionPermissionMode(handoff.targetId, handoff.current.permissionMode);
            state.updateSessionModelMode(handoff.targetId, handoff.current.modelMode);
            state.updateSessionEffortLevel(handoff.targetId, handoff.current.effortLevel);
            state.updateSessionFastMode(handoff.targetId, handoff.current.fastMode);
        }
    }
    handoff.applied = true; return true;
}

async function saveJobsWithPreferences(jobs: ConversationSubmissionJob[]) {
    const taskOwner = owner, generation = runtimeGeneration;
    const assertSaveCurrent = () => {
        assertCurrent();
        if (owner !== taskOwner || runtimeGeneration !== generation) throw new Error('Conversation submission owner changed');
    };
    assertSaveCurrent(); await saveConversationSubmissionJobs(jobs); assertSaveCurrent();
    if (jobs.map(job => applyPreferenceHandoff(job)).some(Boolean)) {
        await saveConversationSubmissionJobs(jobs); assertSaveCurrent();
    }
}

const queue = createConversationSubmissionQueue({
    current,
    async load() {
        const generation = runtimeGeneration;
        await initializeMessageStagingQueue();
        if (generation !== runtimeGeneration) throw new Error('Conversation submission owner changed');
        owner = { account: getRuntimeAccountSelection(), credentials: sync.getCredentials() };
        if (!owner.credentials || !accountRuntimeCurrent()) throw new Error('Conversation submission unavailable');
        const input = loadConversationSubmissionJobs();
        const parsed = z.array(jobSchema).safeParse(input);
        // An unknown/corrupt accepted journal is recovery evidence. Never
        // overwrite it with a filtered list or silently choose a legacy spawn.
        if (!parsed.success) throw new Error('Conversation submission journal requires recovery');
        const jobs = parsed.data as unknown as ConversationSubmissionJob[];
        const pendingPreferences = jobs.filter(job => job.preferenceHandoff && !job.preferenceHandoff.applied);
        if (pendingPreferences.length) {
            // Warm snapshots can predate both reservation and context attach.
            // Only a fresh scope can permanently reject an unfinished handoff.
            const loadOwner = owner;
            for (const job of pendingPreferences) {
                unverifiedPreferenceScopes.add(job.id);
                const fresh = await (async () => {
                    try { return await sync.refreshConversationSession(job.rootId)
                        && await sync.refreshConversationSession(job.preferenceHandoff!.targetId); }
                    catch { return false; }
                })();
                assertCurrent();
                if (generation !== runtimeGeneration || owner !== loadOwner) throw new Error('Conversation submission owner changed');
                if (fresh) { unverifiedPreferenceScopes.delete(job.id); applyPreferenceHandoff(job, true); }
            }
            await saveJobsWithPreferences(jobs);
        }
        for (const job of jobs) if (!job.settled && job.status !== 'failed') {
            if (generation !== runtimeGeneration) throw new Error('Conversation submission owner changed');
            ensureActivity(job);
            await messageStagingQueue.setOwnedRecoveryStatus(job.recoveryId, 'sending');
            for (const follower of job.followers) await messageStagingQueue.setOwnedRecoveryStatus(follower.recoveryId, 'sending');
        }
        return jobs;
    },
    save: saveJobsWithPreferences,
    async run(job, patch) {
        const taskOwner = owner, generation = runtimeGeneration;
        const assertRunCurrent = () => { assertCurrent(); if (owner !== taskOwner || generation !== runtimeGeneration) throw new Error('Conversation submission owner changed'); };
        assertRunCurrent(); ensureActivity(job);
        const send = async (request: NonNullable<ConversationSubmissionJob['request']>) => {
            assertRunCurrent();
            await queue.preparePreferences(job.id, request.record.targetId);
            await queue.flushPreferences(); assertRunCurrent();
            const response = await machineQueueConversationInput(job.args.machineId, request, () => {
                try { assertRunCurrent(); return true; } catch { return false; }
            });
            assertRunCurrent();
            if (!response.success) throw Object.assign(new Error(response.errorCode), { submissionRejected:
                ['invalid-request', 'changed', 'unsupported', 'configuration-rejected', 'worker-unavailable'].includes(response.errorCode) });
            const state = response.submission;
            if (state.requestId !== request.record.requestId || state.rootId !== request.record.rootId
                || state.sourceId !== request.record.sourceId || state.targetId !== request.record.targetId
                || state.localIds.length !== request.localIds.length || state.localIds.some((id, index) => id !== request.localIds[index])) throw new Error('Conversation submission receipt changed');
            await queue.observe(response.submission);
            // The daemon now owns the only sending path. Detach the deferred
            // local outbox without deleting its optimistic display or draft.
            await sync.transferDeferredConversationOutbox(request.record.targetId, request.transportEnvelope);
        };
        if (job.request) {
            // A single read resumes interrupted daemon work and reconciles a
            // lost enqueue ACK. Only a proven not-found submits the same bytes.
            const response = await machineQueueConversationInput(job.args.machineId, { action: 'read', rootId: job.rootId, requestId: job.id }, () => {
                try { assertRunCurrent(); return true; } catch { return false; }
            });
            assertRunCurrent();
            if (response.success) {
                const state = response.submission, request = job.request;
                if (state.targetId !== request.record.targetId || state.sourceId !== request.record.sourceId
                    || state.rootId !== request.record.rootId || state.requestId !== request.record.requestId
                    || state.localIds.length !== request.localIds.length || state.localIds.some((id, index) => id !== request.localIds[index])) throw new Error('Conversation submission receipt changed');
                await queue.observe(state);
                await sync.transferDeferredConversationOutbox(request.record.targetId, request.transportEnvelope);
            } else if (response.errorCode === 'not-found') await send(job.request);
            else throw new Error(response.errorCode);
            return;
        }
        const state = storage.getState();
        const machine = state.machines[job.args.machineId];
        if (!machine || !isMachineOnline(machine) || machine.metadata?.conversationInputDispatch !== 1
            || !state.sessions[job.sourceId]?.metadata || !state.sessions[job.rootId]?.metadata) {
            throw Object.assign(new Error('Conversation dispatcher not ready'), { submissionWaiting: true });
        }
        const draft = messageStagingQueue.getSnapshot().messages.find(message => message.id === job.recoveryId && message.manualRecovery);
        if (!draft || draft.attachmentsExpired) throw new Error('Conversation submission draft unavailable');
        await messageStagingQueue.setOwnedRecoveryStatus(job.recoveryId, 'sending');
        let checkpoint = job.checkpoint;
        // A crash can occur after the root CAS and before its local checkpoint.
        // Reconcile that exact request; never invent a replacement reservation.
        if (!checkpoint && await sync.refreshConversationSession(job.rootId)) {
            const pending = storage.getState().sessions[job.rootId]?.metadata?.conversationSwitch;
            if (pending?.id === job.id && pending.sourceSessionId === job.sourceId) {
                checkpoint = { reservation: { rootId: job.rootId, sourceId: job.sourceId, requestId: job.id },
                    ...(pending.targetSessionId ? { targetId: pending.targetSessionId } : {}) };
                await patch({ checkpoint });
            }
        }
        assertRunCurrent();
        const { createSessionSpawner } = await import('@/hooks/useSpawnSession');
        let dispatchError: unknown;
        const controller = createSessionSpawner({ requestId: job.id, ...(checkpoint ? { resume: checkpoint } : {}),
            checkpoint: async value => { assertRunCurrent(); await patch({ checkpoint: value, rootId: value.reservation.rootId }); },
            dispatch: async ({ record, args, receipt, context, isCurrent }) => {
                assertRunCurrent();
                if (!isCurrent() || !receipt.transportEnvelope) throw new Error('Conversation sealed transport unavailable');
                const metadata = storage.getState().sessions[record.targetId]?.metadata;
                const chain = getConversationSessionChain(storage.getState().sessions, record.rootId);
                if (!chain || chain[0] !== record.sourceId || !context) throw new Error('Conversation live history proof unavailable');
                const liveIds = new Set<string>();
                for (const id of chain) {
                    liveIds.add(id);
                    if (storage.getState().sessions[id]?.metadata?.portableContextBoundary) break;
                }
                const liveContextSources = context.archive.snapshot.heads.filter(head => liveIds.has(head.sessionId)).map(head => {
                    const source = storage.getState().sessions[head.sessionId]?.metadata;
                    if (!source) throw new Error('Conversation live history source unavailable');
                    return { ...head, identity: portableNativeSourceIdentity(source) };
                });
                if (liveContextSources.length !== liveIds.size) throw new Error('Conversation live history proof incomplete');
                const request = QueueConversationInputRequestSchema.parse({ action: 'enqueue', record: {
                    rootId: record.rootId, sourceId: record.sourceId, targetId: record.targetId, requestId: record.requestId },
                    transportEnvelope: receipt.transportEnvelope, localIds: [...receipt.localIds],
                    configuration: { agent: args.agent,
                        permissionMode: normalizeTaskPermissionMode(args.agent,
                            args.permissionMode ?? resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, args.agent).permissionMode),
                        ...(args.modelMode && args.modelMode !== 'default' ? { model: args.modelMode } : {}),
                        ...(args.effortLevel && args.effortLevel !== 'default' ? { effort: args.effortLevel } : {}),
                    }, expectedWorkerPid: metadata?.hostPid, contextId: metadata?.portableContext?.id,
                    contextSha256: metadata?.portableContext?.sha256, liveContextSources,
                    ...(args.agent === 'codex' ? { expectedCodexAccountProfileId: args.expectedCodexAccountProfileId ?? metadata?.codexAccountProfileId ?? null,
                        expectedCodexMagpieConnection: metadata?.codexMagpieConnection === true } : {}),
                });
                try { await patch({ request, status: 'unknown' }); }
                catch (error) { sync.discardDeferredStagedOutbox(receipt); throw error; }
                assertRunCurrent();
                try { await send(request); }
                catch (error) { dispatchError = error; throw error; }
            },
        });
        controllers.set(job.id, controller);
        try {
            const result = await controller.spawn({ ...job.args, machine, images: draft.attachments,
                ...(checkpoint ? { conversationReservation: checkpoint.reservation } : {}) });
            assertRunCurrent();
            if (!result) throw dispatchError ?? new Error('Conversation submission preparation failed');
        } finally { controller.dispose(); if (controllers.get(job.id) === controller) controllers.delete(job.id); }
    },
    async settle(job) {
        const taskOwner = owner, generation = runtimeGeneration;
        const assertSettleCurrent = () => { assertCurrent(); if (owner !== taskOwner || generation !== runtimeGeneration) throw new Error('Conversation submission owner changed'); };
        assertSettleCurrent();
        await settleDeliveredConversationSubmission(job, {
            acknowledgeFirst: async () => {
                assertSettleCurrent();
                await messageStagingQueue.acknowledgeManualRecovery(job.recoveryId);
                await messageStagingQueue.settleManualRecovery(job.recoveryId, true);
            },
            scope: async () => {
                if (!await sync.refreshConversationSession(job.rootId) || !await sync.refreshConversationSession(job.remote!.targetId)) throw new Error('Conversation commit scope unavailable');
                assertSettleCurrent();
                return { root: storage.getState().sessions[job.rootId]?.metadata ?? null,
                    target: storage.getState().sessions[job.remote!.targetId]?.metadata ?? null };
            },
            promote: async (id, mode) => { assertSettleCurrent(); await messageStagingQueue.promoteOwnedRecovery(id, job.remote!.targetId, mode); },
            fail: async id => { assertSettleCurrent(); await messageStagingQueue.setOwnedRecoveryStatus(id, 'failed'); },
        });
        finishActivity(job.id);
    },
    async failed(job) {
        if (!current()) return;
        const taskOwner = owner, generation = runtimeGeneration;
        const assertFailedCurrent = () => { assertCurrent(); if (owner !== taskOwner || generation !== runtimeGeneration) throw new Error('Conversation submission owner changed'); };
        if (job.remote?.deliveryConfirmed) {
            await messageStagingQueue.acknowledgeManualRecovery(job.recoveryId);
            assertFailedCurrent();
            await messageStagingQueue.settleManualRecovery(job.recoveryId, true);
        } else await messageStagingQueue.setOwnedRecoveryStatus(job.recoveryId, 'failed');
        assertFailedCurrent();
        for (const follower of job.followers) await messageStagingQueue.setOwnedRecoveryStatus(follower.recoveryId, 'failed');
        finishActivity(job.id);
        // Before a sealed command exists, no business POST was authorized. A
        // failed preflight must not leave a purely local lock on an idle source.
        if ((!job.request || job.remote?.status === 'cancelled') && await sync.refreshConversationSession(job.rootId)) {
            assertFailedCurrent();
            const root = storage.getState().sessions[job.rootId]?.metadata;
            if (root && !root.conversationSwitch && (root.conversationActiveSessionId ?? job.rootId) === job.sourceId) {
                if (job.request) await retireCancelledConversationSubmission(job.request.record);
                else await queue.retireCancelled(job.rootId, job.id);
            }
        }
    },
});

/** A foreground/reconnect, changed scope or explicit Retry gets one fresh read.
 * An unavailable read never falls back to warm-cache preference authority. */
function verifyPreferenceScope(id: string): Promise<void> {
    const existing = preferenceScopeVerifications.get(id);
    if (existing) return existing;
    if (!unverifiedPreferenceScopes.has(id) || !current()) return Promise.resolve();
    const taskOwner = owner, generation = runtimeGeneration;
    const verification = Promise.resolve().then(async () => {
        const job = queue.getSnapshot().find(value => value.id === id);
        if (!job?.preferenceHandoff || job.preferenceHandoff.applied) return;
        const fresh = await sync.refreshConversationSession(job.rootId)
            && await sync.refreshConversationSession(job.preferenceHandoff.targetId);
        assertCurrent();
        if (owner !== taskOwner || runtimeGeneration !== generation) throw new Error('Conversation submission owner changed');
        if (!fresh) return;
        unverifiedPreferenceScopes.delete(id);
        await queue.replayPreferences(id);
    }).finally(() => { if (preferenceScopeVerifications.get(id) === verification) preferenceScopeVerifications.delete(id); });
    preferenceScopeVerifications.set(id, verification);
    return verification;
}

let initialization: Promise<void> | undefined;
export function initializeConversationSubmissions() {
    const generation = runtimeGeneration;
    return initialization ??= queue.initialize().then(() => {
        if (generation !== runtimeGeneration || !current()) return;
        let connection = storage.getState().socketStatus;
        const readiness = new Map<string, string>();
        const preferenceScopes = new Map<string, string>();
        const preferenceScopeOf = (job: ConversationSubmissionJob, state: ReturnType<typeof storage.getState>) => {
            const root = state.sessions[job.rootId], target = state.sessions[job.preferenceHandoff?.targetId ?? ''];
            return JSON.stringify([root?.metadataVersion, root?.metadata?.conversationSwitch, root?.metadata?.conversationActiveSessionId,
                target?.metadataVersion, target?.metadata?.portableContext, target?.metadata?.conversationRootSessionId, target?.metadata?.continuationOfSessionId]);
        };
        const readinessOf = (job: ConversationSubmissionJob, state: ReturnType<typeof storage.getState>) => JSON.stringify([
            !!state.machines[job.args.machineId], state.machines[job.args.machineId]?.active, state.machines[job.args.machineId]?.metadata?.conversationInputDispatch,
            !!state.sessions[job.sourceId]?.metadata, !!state.sessions[job.rootId]?.metadata,
            job.checkpoint?.targetId ? state.sessions[job.checkpoint.targetId]?.metadata?.hostPid : null,
        ]);
        for (const job of queue.getSnapshot()) {
            readiness.set(job.id, readinessOf(job, storage.getState()));
            preferenceScopes.set(job.id, preferenceScopeOf(job, storage.getState()));
        }
        unsubscribeStorage = storage.subscribe(state => {
            if (generation !== runtimeGeneration) return;
            if (!current()) { clearConversationSubmissions(); return; }
            for (const job of queue.getSnapshot()) {
                if (job.preferenceHandoff && !job.preferenceHandoff.applied) {
                    const nextScope = preferenceScopeOf(job, state), previousScope = preferenceScopes.get(job.id);
                    preferenceScopes.set(job.id, nextScope);
                    if (unverifiedPreferenceScopes.has(job.id)) {
                        if (previousScope !== nextScope) void verifyPreferenceScope(job.id).catch(() => {});
                    } else void queue.replayPreferences(job.id).catch(() => {});
                }
                if (job.settled) continue;
                const nextReadiness = readinessOf(job, state);
                const previousReadiness = readiness.get(job.id); readiness.set(job.id, nextReadiness);
                if (previousReadiness !== nextReadiness && !['failed', 'completed'].includes(job.status)) void queue.resume(job.id).catch(() => {});
                const states = state.machines[job.args.machineId]?.daemonState?.conversationInputDispatches;
                if (Array.isArray(states)) for (const value of states) {
                    const parsed = ConversationSubmissionStateSchema.safeParse(value);
                    if (parsed.success && parsed.data.requestId === job.id) {
                        if (!['failed', 'cancelled', 'completed'].includes(parsed.data.status)) ensureActivity(job);
                        void queue.observe(parsed.data).catch(() => {});
                    }
                }
            }
            if (state.socketStatus === 'connected' && connection !== 'connected') void resumeConversationSubmissions().catch(() => {});
            connection = state.socketStatus;
        });
    });
}

export const subscribeConversationSubmissions = queue.subscribe;
export const getConversationSubmissions = queue.getSnapshot;
export const resumeConversationSubmissions = async (id?: string) => {
    await initializeConversationSubmissions();
    await Promise.all([...unverifiedPreferenceScopes].filter(value => !id || value === id).map(value => verifyPreferenceScope(value).catch(() => {})));
    await queue.resume(id);
};
export async function updatePendingConversationSubmissionPreferences(sessionId: string, change: Partial<ConversationSubmissionPreferences>) {
    // Match ordinary picker timing once startup configuration is complete.
    // While this exact source reservation is still ours, update the private
    // target synchronously so pointer publication cannot expose its old mode
    // during an asynchronous journal write. The serialized durable merge below
    // remains independent of the immutable first-turn command.
    const visible = getPendingConversationSubmission(sessionId), handoff = visible?.preferenceHandoff;
    const state = storage.getState(), pending = visible && state.sessions[visible.rootId]?.metadata?.conversationSwitch;
    if (visible && !visible.settled && visible.status !== 'failed' && handoff && pending?.id === visible.id
        && pending.sourceSessionId === visible.sourceId && pending.targetSessionId === handoff.targetId) {
        const previous = conversationSubmissionPreferences(state.sessions[handoff.targetId] ?? {});
        applyPreferenceHandoff({ ...visible, preferenceHandoff: { targetId: handoff.targetId,
            previous, current: conversationSubmissionPreferences({ ...previous, ...change }) } });
    }
    await initializeConversationSubmissions(); assertCurrent();
    const job = getPendingConversationSubmission(sessionId);
    if (!job) throw new Error('Conversation submission changed');
    await queue.updatePreferences(job.id, change);
}
export const getPendingConversationSubmission = (sessionId: string) => current() ? queue.findPending(sessionId) : undefined;
export function supportsDurableConversationSubmission(args: Pick<SpawnSessionArgs, 'agent' | 'machine'>): boolean {
    return ['codex', 'antigravity'].includes(args.agent) && args.machine.metadata?.conversationInputDispatch === 1;
}

export async function submitConversationSubmission(args: SpawnSessionArgs, recoveryId: string): Promise<void> {
    await initializeConversationSubmissions(); assertCurrent();
    if (!args.continueInCurrentConversation || !args.continuationSourceSessionId || !supportsDurableConversationSubmission(args)) throw new Error('Conversation submission unsupported');
    const { machine: _machine, images: _images, environmentVariables: _environment, ...inputArgs } = args;
    const defaults = resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, args.agent);
    const storedArgs = { ...inputArgs, permissionMode: normalizeTaskPermissionMode(args.agent, args.permissionMode ?? defaults.permissionMode),
        modelMode: args.modelMode ?? defaults.modelMode, effortLevel: args.effortLevel ?? defaults.effortLevel };
    const sourceId = args.continuationSourceSessionId;
    const rootId = resolveConversationRootSessionId(storage.getState().sessions, sourceId) ?? sourceId;
    await queue.enqueue({ version: 1, id: uuid(), rootId, sourceId, recoveryId, args: storedArgs, status: 'local', followers: [] });
}

/** Returns true only after a following message is durably owned by this job. */
export async function appendPendingConversationSubmission(sessionId: string, submission: ConversationSwitchDraft, modeMeta: MessageModeMeta): Promise<boolean> {
    await initializeConversationSubmissions();
    const job = getPendingConversationSubmission(sessionId);
    if (!job || job.settled) return false;
    if (job.status === 'failed') throw new Error('Conversation submission needs recovery');
    const recovery = await preserveConversationSwitchDraft(job.sourceId, submission);
    try { await queue.append(job.id, { recoveryId: recovery.id, modeMeta }); }
    catch (error) { await recovery.failed(); throw error; }
    if (job.status === 'unknown' || job.status === 'local') void queue.resume(job.id).catch(() => {});
    return true;
}

/** Invoked only after the existing cancellation RPC proved no business input
 * reached this exact candidate and its root CAS released the old reservation. */
export async function retireCancelledConversationSubmission(record: { rootId: string; sourceId: string; requestId: string; targetId?: string }) {
    await initializeConversationSubmissions(); assertCurrent();
    const job = queue.getSnapshot().find(job => job.id === record.requestId && job.rootId === record.rootId && job.sourceId === record.sourceId);
    if (!job || job.settled) return;
    if (job.remote?.deliveryConfirmed || job.request && record.targetId !== job.request.record.targetId
        || job.checkpoint?.targetId && record.targetId !== job.checkpoint.targetId) throw new Error('Conversation cancellation identity changed');
    if (!await sync.refreshConversationSession(record.rootId)) throw new Error('Conversation cancellation authority unavailable');
    assertCurrent();
    const root = storage.getState().sessions[record.rootId]?.metadata;
    if (!root || root.conversationSwitch?.id === record.requestId || (root.conversationActiveSessionId ?? record.rootId) !== record.sourceId) throw new Error('Conversation cancellation reservation changed');
    if (job.request) {
        if (!await sync.ensureSessionHydrated(job.request.record.targetId)) throw new Error('Conversation cancellation target unavailable');
        assertCurrent();
        await sync.discardCancelledConversationOutbox(job.request.record.targetId, job.request.transportEnvelope);
    }
    await messageStagingQueue.setOwnedRecoveryStatus(job.recoveryId, 'failed');
    for (const follower of job.followers) await messageStagingQueue.setOwnedRecoveryStatus(follower.recoveryId, 'failed');
    await queue.retireCancelled(record.rootId, record.requestId);
    finishActivity(job.id);
}

export function clearConversationSubmissions() {
    runtimeGeneration++;
    unsubscribeStorage?.(); unsubscribeStorage = undefined;
    initialization = undefined; owner = undefined;
    for (const controller of controllers.values()) controller.dispose(); controllers.clear();
    unverifiedPreferenceScopes.clear(); preferenceScopeVerifications.clear();
    for (const finish of activities.values()) finish(); activities.clear();
    queue.clear();
}
