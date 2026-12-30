/** Adapts durable scheduling to the daemon's existing encrypted spawn/resume pipeline. */
import axios from 'axios';
import { stat } from 'node:fs/promises';
import {
    scheduledTaskPrompt,
    canResumeAntigravity,
    ScheduledRunClaimSchema,
    ScheduledRunSchema,
    ScheduledTaskAgentSchema,
    type ScheduledRunReport,
    type ScheduledTaskAgent,
    type ScheduledTaskConfig,
} from '@slopus/happy-wire';
import { logger } from '@/ui/logger';
import { configuration } from '@/configuration';
import { ApiClient } from '@/api/api';
import type { Machine, Metadata, AgentState } from '@/api/types';
import { encodeBase64, decodeBase64, encrypt, decrypt } from '@/api/encryption';
import { flushScheduledReceipts } from '@/api/scheduledRun';
import type { TrackedSession } from '@/daemon/types';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { createScheduleJournal, scheduleJournalDirectory, type ScheduledSessionBinding } from './journal';
import { createScheduledTaskRunner, ScheduledBindingUnavailableError, ScheduledPayloadTooLargeError } from './runner';
import { readSettings } from '@/persistence';
import {
    SCHEDULED_EPHEMERAL_RUN_ENV,
    SCHEDULED_PERMISSION_ENV,
    assertScheduledRuntimeSupported,
    sanitizeScheduledInitialTitle,
    scheduledLaunchPermission,
} from './permissions';
import { readProcessStartTime, scheduledWorkerPresence } from './workerPresence';
import { createLocalTaskHandler } from './localHandler';

function inferSessionAgent(metadata: Metadata, fallback: ScheduledTaskAgent, requireExplicitFlavor = false): ScheduledTaskAgent {
    if (metadata.flavor === undefined) {
        if (requireExplicitFlavor) {
            throw new ScheduledBindingUnavailableError('Bound session has unknown agent flavor');
        }
        return fallback;
    }
    const parsed = ScheduledTaskAgentSchema.safeParse(metadata.flavor);
    if (!parsed.success) {
        throw new ScheduledBindingUnavailableError(`Unsupported session agent flavor: ${String(metadata.flavor)}`);
    }
    return parsed.data;
}

export function assertVerifiedLiveWorker(
    tracked: TrackedSession | undefined,
    serverMetadata: Metadata,
    permissionMode: ScheduledTaskConfig['permissionMode'],
    probeStartTime: (pid: number) => string | null = readProcessStartTime,
): string {
    // Trust ONLY cryptographically attested daemon-memory-only runtime claims sent over localhost /session-started IPC
    // (never server-persisted metadata or disk state), and verify process identity to prevent PID-reuse or
    // server metadata version-conflict bypasses by legacy workers.
    if (!tracked || tracked.startedBy === 'persisted' || !tracked.pid || tracked.scheduledRuntime?.perTurnPermissions !== 1 || !tracked.scheduledRuntime.instanceId) {
        throw new ScheduledBindingUnavailableError('Session worker must be restarted to enforce per-turn scheduled permissions');
    }
    if (!serverMetadata.hostPid || serverMetadata.hostPid !== tracked.pid) {
        throw new ScheduledBindingUnavailableError('Session worker process identity could not be verified');
    }
    if (tracked.childProcess) {
        if (tracked.childProcess.exitCode !== null || tracked.childProcess.signalCode !== null || tracked.childProcess.pid !== tracked.pid) {
            throw new ScheduledBindingUnavailableError('Session worker process is no longer live');
        }
    } else {
        const expectedStart = tracked.scheduledRuntime.processStartTime;
        const actualStart = probeStartTime(tracked.pid);
        if (!expectedStart || !actualStart || actualStart !== expectedStart) {
            throw new ScheduledBindingUnavailableError('Session worker process identity changed');
        }
    }
    try {
        assertScheduledRuntimeSupported(tracked.scheduledRuntime.sandboxEnabled || Boolean(serverMetadata.sandbox), permissionMode);
    } catch (error) {
        throw new ScheduledBindingUnavailableError(error instanceof Error ? error.message : 'scheduled-sandbox-unsupported');
    }
    return tracked.scheduledRuntime.instanceId;
}

function assertBindableSessionMetadata(metadata: Metadata, requireExplicitFlavor = false): void {
    if (metadata.application) {
        throw new ScheduledBindingUnavailableError('Application-bound sessions cannot run scheduled tasks');
    }
    if (requireExplicitFlavor && metadata.flavor === undefined) {
        throw new ScheduledBindingUnavailableError('Bound session has unknown agent flavor');
    }
    if (metadata.flavor !== undefined && !ScheduledTaskAgentSchema.safeParse(metadata.flavor).success) {
        throw new ScheduledBindingUnavailableError(`Unsupported session agent flavor: ${String(metadata.flavor)}`);
    }
}

export function createDaemonScheduledTaskRunner(deps: {
    token: string; machine: Machine; api: ApiClient; accountIdentity: Uint8Array;
    spawn: (options: SpawnSessionOptions) => Promise<SpawnSessionResult>;
    resume: (sessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; scheduledPermissionMode?: string; preventLiveRestart?: boolean }) => Promise<SpawnSessionResult>;
    find: (sessionId: string) => TrackedSession | undefined;
    restore: (binding: ScheduledSessionBinding) => void;
}) {
    const headers = { Authorization: `Bearer ${deps.token}` };
    const directory = scheduleJournalDirectory(deps.token, deps.accountIdentity);
    const journal = createScheduleJournal(directory);
    const verifiedWorkerBySession = new Map<string, string>();
    const fetchFreshServerSession = async (sessionId: string, saved: ScheduledSessionBinding['saved']) => {
        let raw: any;
        try {
            const response = await axios.get(`${configuration.serverUrl}/v2/sessions/${encodeURIComponent(sessionId)}`, { headers, timeout: 15000 });
            raw = response.data.session;
        } catch (error) {
            const status = (error as { response?: { status?: number } }).response?.status;
            if (status === 404) throw new ScheduledBindingUnavailableError('Task conversation was deleted');
            throw error;
        }
        if (!raw) throw new ScheduledBindingUnavailableError('Task conversation unavailable');
        const key = decodeBase64(saved.encryptionKey);
        const metadata = decrypt(key, saved.encryptionVariant, decodeBase64(raw.metadata)) as Metadata | null;
        const state = raw.agentState ? decrypt(key, saved.encryptionVariant, decodeBase64(raw.agentState)) as AgentState | null : null;
        if (!metadata || metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested') {
            throw new ScheduledBindingUnavailableError('Task conversation is archived');
        }
        return { raw, metadata, state };
    };
    const sendReport = async (taskId: string, runId: string, report: ScheduledRunReport) => {
        const response = await axios.post(`${configuration.serverUrl}/v1/scheduled-tasks/${taskId}/runs/${runId}/report`, report, { headers, timeout: 15000 });
        return ScheduledRunSchema.parse(response.data.run);
    };
    const bindingFromTracked = (sessionId: string, config: ScheduledTaskConfig): ScheduledSessionBinding => {
        const session = deps.find(sessionId);
        if (!session?.encryption || !session.happySessionMetadataFromLocalWebhook) throw new Error('Scheduled session encryption unavailable');
        const metadata = session.happySessionMetadataFromLocalWebhook;
        assertBindableSessionMetadata(metadata);
        return {
            sessionId,
            agent: inferSessionAgent(metadata, config.agent),
            directory: metadata.path || config.directory,
            profileId: metadata.codexAccountProfileId,
            saved: {
                encryptionKey: encodeBase64(session.encryption.encryptionKey),
                encryptionVariant: session.encryption.encryptionVariant,
                seq: session.encryption.seq,
                metadataVersion: session.encryption.metadataVersion,
                agentStateVersion: session.encryption.agentStateVersion,
                metadata,
                savedAt: Date.now(),
            },
        };
    };
    let serverSupportsGenericWebhookClaim = true;
    const postClaim = async () => {
        const url = `${configuration.serverUrl}/v1/scheduled-tasks/machines/${encodeURIComponent(deps.machine.id)}/claim`;
        const buildBody = (includeGeneric: boolean) => ({
            taskWebhookProtocol: 1 as const,
            localHandlerProtocol: 1 as const,
            ...(includeGeneric ? { genericWebhookProtocol: 1 as const } : {}),
            maxNewClaims: 1,
        });
        try {
            return await axios.post(url, buildBody(serverSupportsGenericWebhookClaim), { headers, timeout: 15000 });
        } catch (error) {
            const status = (error as { response?: { status?: number } }).response?.status;
            // Backward compatibility: older servers use a strict claim schema that rejects genericWebhookProtocol.
            if (status === 400 && serverSupportsGenericWebhookClaim) {
                serverSupportsGenericWebhookClaim = false;
                return await axios.post(url, buildBody(false), { headers, timeout: 15000 });
            }
            throw error;
        }
    };
    const local = createLocalTaskHandler(directory, (run, report) => sendReport(run.taskId, run.id, report),
        (id, reason) => logger.debug('[scheduled local receipt]', { id, reason }));
    const runner = createScheduledTaskRunner({
        journal,
        decrypt: value => decrypt(deps.machine.encryptionKey, deps.machine.encryptionVariant, decodeBase64(value)),
        validate: async config => {
            if (!(await stat(config.directory)).isDirectory()) throw new Error('Working directory unavailable');
            if (config.effort === 'ultra') throw new Error('Unsupported reasoning level');
            assertScheduledRuntimeSupported(Boolean((await readSettings()).sandboxConfig?.enabled), config.permissionMode);
        },
        claim: async () => {
            const collectedById = new Map<string, ReturnType<typeof ScheduledRunClaimSchema.parse>>();
            for (let attempt = 0; attempt < 8; attempt++) {
                const response = await postClaim();
                const rawRuns = Array.isArray(response.data?.runs) ? response.data.runs : [];
                let validNewAuthorized = 0;
                let quarantinedNewAuthorized = 0;
                for (const rawRun of rawRuns) {
                    const parsed = ScheduledRunClaimSchema.safeParse(rawRun);
                    if (parsed.success) {
                        collectedById.set(parsed.data.id, parsed.data);
                        if (parsed.data.deliveryAuthorized) validNewAuthorized++;
                        continue;
                    }
                    // Only quarantine freshly delivery-authorized malformed records; never fail an already-running observation record.
                    logger.debug('[scheduledTasks] Skipping malformed claimed run', { error: parsed.error.message });
                    if (rawRun && typeof rawRun === 'object'
                        && (rawRun as any).deliveryAuthorized === true
                        && typeof (rawRun as any).taskId === 'string'
                        && typeof (rawRun as any).id === 'string'
                        && typeof (rawRun as any).claimId === 'string') {
                        quarantinedNewAuthorized++;
                        const rawSessionId = typeof (rawRun as any).sessionId === 'string' && (rawRun as any).sessionId
                            ? (rawRun as any).sessionId
                            : undefined;
                        await sendReport((rawRun as any).taskId, (rawRun as any).id, {
                            claimId: (rawRun as any).claimId,
                            status: 'failed',
                            reason: 'configuration-invalid',
                            ...(rawSessionId ? { sessionId: rawSessionId } : {}),
                        }).catch(() => {});
                    }
                }
                if (validNewAuthorized > 0 || quarantinedNewAuthorized === 0) {
                    break;
                }
            }
            return [...collectedById.values()];
        },
        drainClaims: true,
        report: async (run, report) => { await sendReport(run.taskId, run.id, report); },
        flushReceipts: async () => { await flushScheduledReceipts(directory, async (...args) => { await sendReport(...args); }); await local.flush(); },
        runLocal: (run, config) => local.execute(run, config),
        resolveExistingBinding: async (sessionId, config) => {
            const tracked = deps.find(sessionId);
            if (tracked?.encryption && tracked.happySessionMetadataFromLocalWebhook) {
                try {
                    assertBindableSessionMetadata(tracked.happySessionMetadataFromLocalWebhook, true);
                    return bindingFromTracked(sessionId, config);
                } catch (error) {
                    if (error instanceof ScheduledBindingUnavailableError) return 'unavailable';
                    throw error;
                }
            }
            return 'unavailable';
        },
        start: async (config, binding, explicitBinding = false, newChatEachRun = false) => {
            if (binding) {
                deps.restore(binding);
                const { raw, metadata, state } = await fetchFreshServerSession(binding.sessionId, binding.saved);
                assertBindableSessionMetadata(metadata, true);
                // Re-verify the live worker's own sandbox metadata (not only current global settings) so stale sandboxed workers cannot bypass permission ceilings.
                try {
                    assertScheduledRuntimeSupported(Boolean(metadata.sandbox), config.permissionMode);
                } catch (error) {
                    throw new ScheduledBindingUnavailableError(error instanceof Error ? error.message : 'scheduled-sandbox-unsupported');
                }
                const resolvedAgent = inferSessionAgent(metadata, binding.agent, true);
                if (!explicitBinding) {
                    // Dedicated bindings must stay strictly aligned with current live directory, explicit flavor, and Codex profile.
                    if (resolvedAgent !== config.agent
                        || !metadata.path
                        || metadata.path !== config.directory
                        || (metadata.codexAccountProfileId ?? undefined) !== (config.codexAccountProfileId ?? undefined)) {
                        throw new ScheduledBindingUnavailableError('Dedicated task conversation metadata drifted');
                    }
                }
                const acquireCodexGrant = async (sourceSessionId?: string): Promise<string> => {
                    try {
                        return (await deps.api.createCodexSessionGrant({
                            machineId: deps.machine.id,
                            ...(sourceSessionId ? { sourceSessionId } : {}),
                        })).grant;
                    } catch (error) {
                        // Grant acquisition runs strictly BEFORE resuming/spawning any worker or calling /deliver,
                        // so any grant rejection (e.g. 409 account unavailable) is cleanly terminal `binding-unavailable`.
                        throw new ScheduledBindingUnavailableError(
                            error instanceof Error ? error.message : 'Codex session grant unavailable',
                        );
                    }
                };
                const buildResumeOptions = async () => ({
                    preventLiveRestart: true,
                    // For explicitly bound user sessions, resume with safe 'default' interactive mode (never task yolo,
                    // and never letting worker default to yolo); the delivered message enforces its own per-turn ceiling.
                    ...(explicitBinding ? {
                        permissionMode: 'default',
                    } : {
                        permissionMode: config.permissionMode,
                        scheduledPermissionMode: config.permissionMode,
                        ...(resolvedAgent === 'codex' && config.model ? { model: config.model } : {}),
                        ...(resolvedAgent === 'codex' && config.effort ? { effort: config.effort } : {}),
                    }),
                    codexSessionGrant: resolvedAgent === 'codex' && (metadata.codexAccountProfileId ?? binding.profileId)
                        ? await acquireCodexGrant(binding.sessionId)
                        : undefined,
                });
                let effectiveMetadata = metadata;
                let effectiveRaw = raw;
                const verifyResumedWorker = async () => {
                    const resumedTracked = deps.find(binding.sessionId);
                    const fresh = await fetchFreshServerSession(binding.sessionId, binding.saved);
                    assertBindableSessionMetadata(fresh.metadata, true);
                    const verifiedInstanceId = assertVerifiedLiveWorker(resumedTracked, fresh.metadata, config.permissionMode);
                    verifiedWorkerBySession.set(binding.sessionId, verifiedInstanceId);
                    effectiveMetadata = fresh.metadata;
                    effectiveRaw = fresh.raw;
                };
                const resumeIfNotAlreadyLive = async () => {
                    if (resolvedAgent === 'antigravity' && !canResumeAntigravity(metadata)) {
                        throw new ScheduledBindingUnavailableError('Antigravity conversation has no resumable native session');
                    }
                    const existingLive = deps.find(binding.sessionId);
                    if (existingLive && existingLive.startedBy !== 'persisted' && existingLive.pid > 0
                        && scheduledWorkerPresence(existingLive.pid) !== 'stopped') {
                        // A live (or unprovably-stopped) worker is already running locally for this session without verified/synced attestation;
                        // fail cleanly as binding-unavailable so queued runs advance instead of wedging in `uncertain`.
                        throw new ScheduledBindingUnavailableError('Task conversation worker is already running without verified scheduled attestation');
                    }
                    const result = await deps.resume(binding.sessionId, await buildResumeOptions());
                    if (result.type !== 'success' || result.sessionId !== binding.sessionId) {
                        // Resume runs strictly BEFORE /deliver (no prompt has been sent), so any explicit resume failure
                        // (preventLiveRestart, preflight unavailable, Magpie startupError, or exit before ready) is cleanly
                        // terminal `binding-unavailable` so queued runs advance instead of wedging in `uncertain`.
                        const msg = result.type === 'error' && result.errorMessage
                            ? result.errorMessage
                            : 'Task conversation resume failed';
                        throw new ScheduledBindingUnavailableError(msg);
                    }
                    await verifyResumedWorker();
                };
                const presence = scheduledWorkerPresence(metadata.hostPid);
                if (presence === 'running' && raw.active) {
                    // Require ALL live workers (both explicitly bound and dedicated) to hold cryptographically attested
                    // daemon-memory-only live IPC runtime claims + verified OS/child process identity before delivering into them.
                    const verifiedInstanceId = assertVerifiedLiveWorker(deps.find(binding.sessionId), metadata, config.permissionMode);
                    verifiedWorkerBySession.set(binding.sessionId, verifiedInstanceId);
                } else if (presence === 'unknown' || (presence === 'running' && !raw.active)) {
                    // Worker PID cannot be verified live; attempt resume if clearly inactive on server.
                    if (!raw.active) {
                        await resumeIfNotAlreadyLive();
                    } else {
                        throw new ScheduledBindingUnavailableError('Task conversation worker cannot be verified');
                    }
                } else if (presence === 'stopped') {
                    await resumeIfNotAlreadyLive();
                }
                // Note: If the bound session is currently running a turn (`state?.turnStatus?.status === 'running'`),
                // we intentionally let `send` deliver into the session queue rather than throwing & deadlocking.
                void state;
                return { ...binding, agent: resolvedAgent, saved: { ...binding.saved, metadata: effectiveMetadata, seq: effectiveRaw.seq, metadataVersion: effectiveRaw.metadataVersion, agentStateVersion: effectiveRaw.agentStateVersion, savedAt: Date.now() } };
            }
            let spawnCodexGrant: string | undefined;
            if (config.agent === 'codex' && config.codexAccountProfileId) {
                try {
                    spawnCodexGrant = (await deps.api.createCodexSessionGrant({ machineId: deps.machine.id })).grant;
                } catch (error) {
                    throw new ScheduledBindingUnavailableError(
                        error instanceof Error ? error.message : 'Codex session grant unavailable',
                    );
                }
            }
            const initialTitle = sanitizeScheduledInitialTitle(config.title);
            const result = await deps.spawn({
                directory: config.directory,
                agent: config.agent,
                approvedNewDirectoryCreation: false,
                ...(initialTitle ? { scheduledInitialTitle: initialTitle } : {}),
                environmentVariables: {
                    [SCHEDULED_PERMISSION_ENV]: config.permissionMode,
                    ...(newChatEachRun && config.agent === 'antigravity' ? { [SCHEDULED_EPHEMERAL_RUN_ENV]: '1' } : {}),
                },
                ...(config.agent === 'codex' ? {
                    ...(config.model ? { model: config.model } : {}),
                    ...(config.effort ? { effort: config.effort as SpawnSessionOptions['effort'] } : {}),
                    expectedCodexAccountProfileId: config.codexAccountProfileId,
                    ...(spawnCodexGrant ? { codexSessionGrant: spawnCodexGrant } : {}),
                } : {}),
            });
            if (result.type !== 'success') throw new Error('Scheduled session launch failed');
            const spawnedBinding = bindingFromTracked(result.sessionId, config);
            const freshSpawned = await fetchFreshServerSession(result.sessionId, spawnedBinding.saved);
            assertBindableSessionMetadata(freshSpawned.metadata, true);
            const verifiedInstanceId = assertVerifiedLiveWorker(deps.find(result.sessionId), freshSpawned.metadata, config.permissionMode);
            verifiedWorkerBySession.set(result.sessionId, verifiedInstanceId);
            return {
                ...spawnedBinding,
                saved: {
                    ...spawnedBinding.saved,
                    metadata: freshSpawned.metadata,
                    seq: freshSpawned.raw.seq,
                    metadataVersion: freshSpawned.raw.metadataVersion,
                    agentStateVersion: freshSpawned.raw.agentStateVersion,
                    savedAt: Date.now(),
                },
            };
        },
        send: async (binding, run, config) => {
            // Re-verify the exact attested live worker instance + fresh server metadata immediately before /deliver
            // (closing any async gap after start() / report()) and bind the delivered prompt to that workerInstanceId.
            const freshServer = await fetchFreshServerSession(binding.sessionId, binding.saved);
            assertBindableSessionMetadata(freshServer.metadata, true);
            const verifiedInstanceId = assertVerifiedLiveWorker(deps.find(binding.sessionId), freshServer.metadata, config.permissionMode);
            const expectedInstanceId = verifiedWorkerBySession.get(binding.sessionId);
            if (!expectedInstanceId || expectedInstanceId !== verifiedInstanceId) {
                throw new ScheduledBindingUnavailableError('Session worker instance changed before delivery');
            }
            let content: string;
            try {
                const promptText = scheduledTaskPrompt(config, run.webhookInput, run.webhookPayload, run.id.slice(0, 8));
                const displayText = config.silentWhenNoop
                    ? scheduledTaskPrompt({ ...config, silentWhenNoop: false }, run.webhookInput, run.webhookPayload, run.id.slice(0, 8))
                    : undefined;
                const effectiveAgent = binding.agent ?? config.agent;
                const launchPerm = scheduledLaunchPermission(effectiveAgent, { [SCHEDULED_PERMISSION_ENV]: config.permissionMode });
                if (!launchPerm) throw new Error('Scheduled permission policy unavailable');
                // Always send the task's explicit permission ceiling on EVERY run (both dedicated and bound sessions)
                // so neither dedicated 2nd+ runs nor bound-session runs can silently inherit a higher interactive mode.
                const message = {
                    role: 'user',
                    content: { type: 'text', text: promptText },
                    meta: {
                        sentFrom: 'paws-scheduled-task',
                        ...(displayText ? { displayText } : {}),
                        permissionMode: launchPerm,
                        permissionModeExplicit: true,
                        ...(config.model ? { model: config.model } : {}),
                        ...(config.effort ? { effort: config.effort } : {}),
                        scheduledRun: {
                            taskId: run.taskId,
                            runId: run.id,
                            claimId: run.claimId!,
                            notificationPolicy: run.notificationPolicy,
                            workerInstanceId: verifiedInstanceId,
                        },
                    },
                };
                content = encodeBase64(encrypt(decodeBase64(binding.saved.encryptionKey), binding.saved.encryptionVariant, message));
            } catch (error) {
                // Any formatting/encryption failure happens strictly BEFORE /deliver, so it is safely terminal (never uncertain).
                throw new ScheduledPayloadTooLargeError(error instanceof Error ? error.message : 'Failed to prepare scheduled prompt');
            }
            if (content.length > 395_000) {
                throw new ScheduledPayloadTooLargeError('Encrypted scheduled prompt exceeds /deliver size limit');
            }
            // Send expectedSessionSeq (from freshServer.raw.seq fetched right before /deliver, matching HEAD) when talking to
            // an older HEAD server or for dedicated/new-chat sessions; omit expectedSessionSeq for explicitly-bound sessions on v2
            // servers so concurrent user messages never deadlock. On v2 servers, ALWAYS fence /deliver atomically on
            // freshServer.raw.metadataVersion so concurrent reconnect/archive/sandbox/hostPid changes abort before DB write.
            // For explicitly-bound active Bot chats, retry a transient 409 metadataVersion bump up to 2 times ONLY after
            // re-verifying the exact live worker identity and non-archived/non-sandboxed state.
            const includeExpectedSeq = !serverSupportsGenericWebhookClaim || !run.explicitConversationBinding;
            const retryDelaysMs = run.explicitConversationBinding && serverSupportsGenericWebhookClaim ? [75, 175] : [];
            let currentServer = freshServer;
            for (let attempt = 0; ; attempt += 1) {
                try {
                    await axios.post(
                        `${configuration.serverUrl}/v1/scheduled-tasks/${run.taskId}/runs/${run.id}/deliver`,
                        {
                            claimId: run.claimId!,
                            content,
                            ...(includeExpectedSeq ? { expectedSessionSeq: currentServer.raw.seq } : {}),
                            ...(serverSupportsGenericWebhookClaim && typeof currentServer.raw.metadataVersion === 'number'
                                ? { expectedMetadataVersion: currentServer.raw.metadataVersion }
                                : {}),
                        },
                        { headers, timeout: 15000 },
                    );
                    break;
                } catch (error) {
                    const resp = (error as { response?: { status?: number; data?: { error?: string } } }).response;
                    if (resp?.status === 409 && resp.data?.error === 'conversation-changed') {
                        const delayMs = retryDelaysMs[attempt];
                        if (delayMs !== undefined) {
                            await new Promise<void>(resolve => setTimeout(resolve, delayMs));
                            const refreshed = await fetchFreshServerSession(binding.sessionId, binding.saved);
                            assertBindableSessionMetadata(refreshed.metadata, true);
                            const refreshedInstanceId = assertVerifiedLiveWorker(deps.find(binding.sessionId), refreshed.metadata, config.permissionMode);
                            if (refreshedInstanceId !== expectedInstanceId) {
                                throw new ScheduledBindingUnavailableError('Session worker instance changed before delivery');
                            }
                            currentServer = refreshed;
                            continue;
                        }
                        // Server Serializable transaction rolled back cleanly before inserting any message.
                        throw new ScheduledBindingUnavailableError('Task conversation changed before delivery');
                    }
                    throw error;
                }
            }
        },
    });
    return {
        wake: runner.wake,
        stop() { local.stop(); runner.stop(); },
        recordBinding(taskId: string, bindingVersion: number, sessionId: string, config: ScheduledTaskConfig) {
            const tracked = deps.find(sessionId);
            if (!tracked?.encryption || !tracked.happySessionMetadataFromLocalWebhook) return false;
            journal.writeBinding(taskId, bindingVersion, bindingFromTracked(sessionId, config));
            return true;
        },
    };
}
