import axios from 'axios';
import os from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import type { ApiClient } from '@/api/api';
import type { ApiMachineClient } from '@/api/apiMachine';
import type { AgentState, Metadata } from '@/api/types';
import { encodeBase64, encrypt } from '@/api/encryption';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import type { TrackedSession } from './types';
import { createDelegationService, DelegationDeliveryError, type DelegationLifecycleHooks } from './delegation/service';
import type { IdleSleepManager } from './sessionMailbox/idleSleep';
import { DelegationMessageBindingSchema, delegationLocalId, waitForDelegationReady } from './delegation/journal';
import { blindReadOnlyPermissionMode, delegationPermissionMode } from './delegationPermissions';
import { projectDelegationSnapshotV1 } from '@/delegation/compatibility';
import { cleanupUnusedDelegatedWorktree, provisionDelegatedWorkspace, verifyDelegatedWorkspaceBinding } from './delegation/worktree';
import { buildFrozenParentArchive, mountFrozenArchiveToChild, readParentLocalPortableState } from './delegation/portableHistory';
import { collectDelegatedDiffStats } from './delegation/diffStats';
import type { DelegationBatchSummary, DelegatableBotSummary } from '@slopus/happy-wire';
import type { ResolvedDelegatableBot } from '@/daemon/steward/globalBotService';

const runtimeContextSchema = z.object({ agent: z.enum(['codex', 'antigravity']), permissionMode: z.string(),
    appendSystemPrompt: z.string().optional(), hostPid: z.number().int().positive(), lifecycleState: z.string().optional() });
const nativeCode = z.string().trim().min(1).max(256).refine(value => !/[\u0000-\u001f]/.test(value));
const preparedSchema = z.object({ model: nativeCode, effort: nativeCode.optional(), readOnly: z.boolean().optional() });
const grantSchema = z.object({ grant: z.string().min(1).max(8192).refine(value => !/\s/.test(value)) });
const retirementReplySchema = z.object({ retiring: z.literal(true) }).strict();
const retirementTurnSchema = z.string().min(1).max(256).optional();
const archived = (metadata: Metadata) => ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '');
const undelivered = (error: unknown, fallback: string) => error instanceof DelegationDeliveryError ? error
    : new DelegationDeliveryError(error instanceof Error ? error.message : fallback);

export async function createDaemonDelegationRuntime(input: {
    directory: string; machineId: string; serverUrl: string; token: string;
    happyHomeDir?: string;
    verifyWorkspace?: typeof verifyDelegatedWorkspaceBinding;
    api: Pick<ApiClient, 'createCodexSessionGrant'>; machineClient: Pick<ApiMachineClient, 'callSessionRpc' | 'isConnected'>
        & Partial<Pick<ApiMachineClient, 'compareAndSetSessionMetadata'>>;
    findSession(id: string): TrackedSession | undefined;
    fetchSnapshot(id: string, tracked: TrackedSession): Promise<{ metadata: Metadata; agentState: AgentState | null; metadataVersion?: number } | null>;
    spawn(options: SpawnSessionOptions): Promise<SpawnSessionResult>;
    retainRecoveredSession(tracked: TrackedSession): void;
    idleSleep?: IdleSleepManager;
    idleSleepTimeoutMs?: number;
    hooks?: DelegationLifecycleHooks;
    isLinkedChild?(sessionId: string): boolean;
    resolveBot?(botId: string): Promise<ResolvedDelegatableBot | null>;
    listDelegatableBots?(): Promise<DelegatableBotSummary[]>;
}) {
    function sessionRecord(id: string) {
        const tracked = input.findSession(id);
        if (!tracked?.encryption || tracked.happySessionId !== id) throw new Error('The session is not owned by this daemon');
        const metadata = tracked.happySessionMetadataFromLocalWebhook;
        // Do not let in-place tracking updates change an identity captured before an await.
        return { ...tracked, encryption: { ...tracked.encryption, encryptionKey: new Uint8Array(tracked.encryption.encryptionKey) },
            recovered: tracked.startedBy === 'persisted' && tracked.pid === 0,
            retainedIdentity: metadata ? { machineId: metadata.machineId, path: metadata.path, flavor: metadata.flavor,
                hostPid: metadata.hostPid, codexAccountProfileId: metadata.codexAccountProfileId, parentSessionId: metadata.parentSessionId,
                delegatedTask: metadata.delegatedTask ? { ...metadata.delegatedTask } : undefined,
                application: Boolean(metadata.application), sandbox: Boolean(metadata.sandbox?.enabled) } : undefined };
    }
    function ownedSession(id: string) {
        const tracked = sessionRecord(id);
        const pid = tracked.recovered ? tracked.retainedIdentity?.hostPid : tracked.pid;
        if (!Number.isSafeInteger(pid) || !pid || pid <= 0) throw new Error('The session has no retained live worker identity');
        if (tracked.recovered && tracked.retainedIdentity?.machineId !== input.machineId) throw new Error('The retained session belongs to another machine');
        try { process.kill(pid, 0); }
        catch (error) { throw Object.assign(new Error('The session worker is no longer running'), { code: (error as NodeJS.ErrnoException).code }); }
        // This local liveness hint grants no authority; fresh snapshots and encrypted
        // native RPCs below must still confirm a recovered worker before any effect.
        return { ...tracked, pid };
    }
    function checkedSnapshot(tracked: ReturnType<typeof sessionRecord>, snapshot: Awaited<ReturnType<typeof input.fetchSnapshot>>, inspection = false) {
        if (!snapshot || typeof snapshot.metadata.path !== 'string' || !isAbsolute(snapshot.metadata.path)
            || !['codex', 'antigravity'].includes(snapshot.metadata.flavor ?? '') || snapshot.metadata.machineId !== input.machineId
            || (!inspection && (snapshot.metadata.hostPid !== tracked.pid || archived(snapshot.metadata)))) throw new Error('The session is unavailable or changed');
        if (tracked.recovered || inspection) {
            const retained = tracked.retainedIdentity;
            const current = snapshot.metadata;
            if (!retained || retained.machineId !== input.machineId || retained.path !== current.path || retained.flavor !== current.flavor
                || retained.codexAccountProfileId !== current.codexAccountProfileId || retained.parentSessionId !== current.parentSessionId
                || retained.delegatedTask?.taskId !== current.delegatedTask?.taskId
                || retained.delegatedTask?.parentSessionId !== current.delegatedTask?.parentSessionId) {
                throw new Error('The retained session identity or account changed');
            }
        }
        return snapshot.metadata;
    }
    async function nativeContext(id: string, tracked: ReturnType<typeof ownedSession>, snapshot: Awaited<ReturnType<typeof input.fetchSnapshot>>) {
        const metadata = checkedSnapshot(tracked, snapshot);
        if (!input.machineClient.isConnected()) throw new Error('Machine relay is disconnected');
        const runtime = runtimeContextSchema.parse(await input.machineClient.callSessionRpc(id, tracked.encryption, 'delegation-context', {}));
        if (runtime.hostPid !== tracked.pid || runtime.agent !== metadata.flavor
            || ['archived', 'archiveRequested'].includes(runtime.lifecycleState ?? '')) throw new Error('The worker identity changed');
        if (tracked.recovered) {
            assertSameWorker(id, tracked);
            const { recovered: _recovered, retainedIdentity: _identity, ...retained } = tracked;
            input.retainRecoveredSession({ ...retained, happySessionMetadataFromLocalWebhook: metadata });
        }
        return runtime;
    }
    function assertSameWorker(id: string, expected: ReturnType<typeof ownedSession>): void {
        const current = ownedSession(id);
        if (current.pid !== expected.pid || current.encryption.encryptionVariant !== expected.encryption.encryptionVariant
            || !Buffer.from(current.encryption.encryptionKey).equals(Buffer.from(expected.encryption.encryptionKey))) {
            throw new Error('The delegated worker changed during preparation');
        }
    }
    return createDelegationService({
        directory: input.directory,
        ...(input.idleSleep ? { idleSleep: input.idleSleep } : {}),
        ...(input.idleSleepTimeoutMs !== undefined ? { idleSleepTimeoutMs: input.idleSleepTimeoutMs } : {}),
        ...(input.hooks ? { hooks: input.hooks } : {}),
        deps: {
        async resolveParent(id, options) {
            const tracked = options?.inspection ? sessionRecord(id) : ownedSession(id);
            const snapshot = await input.fetchSnapshot(id, tracked);
            const metadata = checkedSnapshot(tracked, snapshot, options?.inspection);
            const runtime = options?.inspection ? null : await nativeContext(id, tracked, snapshot);
            return { id, agent: metadata.flavor as 'codex' | 'antigravity', directory: metadata.path, permissionMode: runtime?.permissionMode ?? 'read-only',
                appendSystemPrompt: runtime?.appendSystemPrompt, accountProfileId: metadata.codexAccountProfileId,
                application: metadata.application, sandbox: Boolean(metadata.sandbox?.enabled),
                delegated: Boolean(metadata.delegatedTask) || Boolean(input.isLinkedChild?.(id)),
                delegationRoutes: metadata.capabilities?.delegationRoutes === 1,
                ...(options?.inspection ? { inspectionOnly: true } : {}) };
        },
        async prepareWorkspace(parent, taskId, isolation) {
            try {
                const provisioned = await provisionDelegatedWorkspace({
                    taskId,
                    sourceDirectory: parent.directory,
                    isolation,
                });
                return {
                    workspace: provisioned.workspace,
                    created: Boolean(provisioned.createdWorktreeRoot),
                };
            } catch (error) {
                throw undelivered(error, 'Delegated workspace could not be provisioned');
            }
        },
        async cleanupWorkspace(workspace) {
            return cleanupUnusedDelegatedWorktree({ workspace });
        },
        async prepareAttachedHistory(parent, options) {
            try {
                const tracked = ownedSession(parent.id);
                const snapshot = await input.fetchSnapshot(parent.id, tracked);
                const parentMetadata = checkedSnapshot(tracked, snapshot);
                const initialBoundary = JSON.stringify(parentMetadata.portableContextBoundary ?? null);
                const initialDescriptor = JSON.stringify(parentMetadata.portableContext ?? null);
                const initialLocalState = input.happyHomeDir
                    ? await readParentLocalPortableState({
                        happyHomeDir: input.happyHomeDir,
                        parentId: parent.id,
                        serverUrl: input.serverUrl,
                        token: input.token,
                        encryptionKey: tracked.encryption.encryptionKey,
                        metadata: parentMetadata,
                    })
                    : undefined;
                const initialSavedBoundary = JSON.stringify(initialLocalState?.savedBoundary ?? null);
                const initialPublishedDescriptor = JSON.stringify(initialLocalState?.publishedDescriptor ?? null);
                return await buildFrozenParentArchive({
                    happyHomeDir: input.happyHomeDir,
                    serverUrl: input.serverUrl,
                    token: input.token,
                    parentId: parent.id,
                    parentMetadata,
                    encryptionKey: tracked.encryption.encryptionKey,
                    encryptionVariant: tracked.encryption.encryptionVariant,
                    pinnedItemIds: options?.pinnedItemIds,
                    assertCurrent: async () => {
                        await options?.assertCurrent?.();
                        const currentTracked = ownedSession(parent.id);
                        assertSameWorker(parent.id, tracked);
                        const fresh = await input.fetchSnapshot(parent.id, currentTracked);
                        const freshMeta = checkedSnapshot(currentTracked, fresh);
                        if (
                            JSON.stringify(freshMeta.portableContextBoundary ?? null) !== initialBoundary
                            || JSON.stringify(freshMeta.portableContext ?? null) !== initialDescriptor
                        ) {
                            throw new Error('Parent portable history or clear boundary changed while freezing');
                        }
                        if (input.happyHomeDir) {
                            const freshLocal = await readParentLocalPortableState({
                                happyHomeDir: input.happyHomeDir,
                                parentId: parent.id,
                                serverUrl: input.serverUrl,
                                token: input.token,
                                encryptionKey: currentTracked.encryption.encryptionKey,
                                metadata: freshMeta,
                            });
                            if (
                                JSON.stringify(freshLocal.savedBoundary ?? null) !== initialSavedBoundary
                                || JSON.stringify(freshLocal.publishedDescriptor ?? null) !== initialPublishedDescriptor
                            ) {
                                throw new Error('Parent local portable history tombstone or descriptor changed while freezing');
                            }
                        }
                    },
                });
            } catch (error) {
                throw undelivered(error, 'Parent conversation history could not be frozen');
            }
        },
        async spawn(parent, role, environment, spawnOptions) {
            // Validate transfer before creating a process. Model selection occurs
            // after its reported session ID has been durably bound by the service.
            let grant: { grant: string } | undefined;
            const botBinding = spawnOptions?.botBinding;
            let targetDirectory = spawnOptions?.workspace?.directory ?? spawnOptions?.directory ?? parent.directory;
            if (
                botBinding?.skillScope
                && botBinding.skillScope.mode !== 'inherit'
                && !spawnOptions?.workspace
                && !spawnOptions?.directory
                && resolve(targetDirectory) === resolve(os.homedir())
            ) {
                // Hard-isolated delegated Bots must not inherit `~` as cwd, because `$HOME/.agents/skills/`
                // sits directly inside `~` and is discovered as a workspace customization root.
                targetDirectory = botBinding.scopePath;
            }
            try {
                if (spawnOptions?.workspace) {
                    await (input.verifyWorkspace ?? verifyDelegatedWorkspaceBinding)({
                        workspace: spawnOptions.workspace,
                        actualDirectory: targetDirectory,
                        expectBranch: !spawnOptions.workspace.detached,
                    });
                }
                if (spawnOptions?.readOnly) {
                    blindReadOnlyPermissionMode(role.agent);
                } else {
                    delegationPermissionMode(parent, role.agent);
                }
                if (role.agent === 'codex' && spawnOptions?.stewardBinding?.connection !== 'magpie') {
                    try { grant = grantSchema.parse(await input.api.createCodexSessionGrant({ machineId: input.machineId })); }
                    catch (error) {
                        // Only an explicit unbound response permits the machine's local login.
                        // A network/auth failure or an existing parent binding never does.
                        if (parent.accountProfileId || (error as { code?: unknown })?.code !== 'codex-account-unbound') throw error;
                    }
                }
            } catch (error) { throw undelivered(error, 'Delegation launch authorization was not confirmed'); }
            const binding = spawnOptions?.stewardBinding;
            if (binding && role.agent === 'codex' && Boolean(grant) !== Boolean(binding.profileId)) {
                throw undelivered(new Error('Codex account changed'), 'The confirmed Codex account changed');
            }
            const result = await input.spawn({ agent: role.agent, directory: targetDirectory, parentSessionId: parent.id,
                approvedNewDirectoryCreation: false, environmentVariables: environment,
                ...(binding?.connection === 'magpie' ? { magpieModel: role.model } : {}),
                ...(binding?.profileId ? { expectedCodexAccountProfileId: binding.profileId } : {}),
                ...(grant ? { codexSessionGrant: grant.grant } : {}),
                ...(role.agent === 'codex' && parent.agent === 'codex' && parent.accountProfileId ? { expectedCodexAccountProfileId: parent.accountProfileId } : {}),
                ...(botBinding ? {
                    stewardBotScopePath: botBinding.scopePath,
                    stewardBotBinding: {
                        botId: botBinding.botId,
                        scope: 'global' as const,
                        name: botBinding.name,
                        avatar: botBinding.avatar,
                        ...(botBinding.mascot ? { mascot: botBinding.mascot } : {}),
                        scopePath: botBinding.scopePath,
                        delegatedBot: true,
                        ...(botBinding.skillScope ? { skillScope: botBinding.skillScope } : {}),
                        ...(botBinding.memoryEnabled !== undefined ? { memoryEnabled: botBinding.memoryEnabled } : {}),
                    },
                    allowDelegatedStewardBot: true,
                    ...(botBinding.skillScope && botBinding.skillScope.mode !== 'inherit' ? { botSkillScope: botBinding.skillScope } : {}),
                } : {}),
            });
            if (result.type !== 'success') throw new DelegationDeliveryError(result.type === 'error' ? result.errorMessage : 'The delegated working directory must already exist', result.type !== 'error' || result.notDispatched === true);
            return result.sessionId;
        },
        ...(input.resolveBot ? { resolveBot: input.resolveBot } : {}),
        ...(input.listDelegatableBots ? { listDelegatableBots: input.listDelegatableBots } : {}),
        async send(childId, prompt, localId, options) {
            let child: ReturnType<typeof ownedSession>;
            let parent: ReturnType<typeof ownedSession>;
            let childActualDirectory = '';
            let mode: string;
            let prepared: z.infer<typeof preparedSchema>;
            let confirmedAttachedHistory: { snapshotId: string; sha256: string; sourceSessionId: string; itemCount: number; attachmentCount: number } | undefined;
            let assertParentHistoryAuthority: (() => Promise<void>) | undefined;
            try {
                if (localId !== delegationLocalId(options.delegation)) throw new Error('Delegated input identity changed');
                child = ownedSession(childId);
                parent = ownedSession(options.delegation.parentSessionId);
                const snapshot = await input.fetchSnapshot(childId, child);
                const parentSnapshot = await input.fetchSnapshot(options.delegation.parentSessionId, parent);
                if (child.recovered) await nativeContext(childId, child, snapshot);
                if (parent.recovered) await nativeContext(options.delegation.parentSessionId, parent, parentSnapshot);
                const expectedDirectory = options.workspace?.directory ?? options.expectedDirectory ?? parentSnapshot?.metadata.path;
                if (!snapshot || !parentSnapshot || !['codex', 'antigravity'].includes(parentSnapshot.metadata.flavor ?? '')
                    || parentSnapshot.metadata.machineId !== input.machineId || parentSnapshot.metadata.hostPid !== parent.pid || archived(parentSnapshot.metadata)
                    || snapshot.metadata.flavor !== options.agent || snapshot.metadata.machineId !== input.machineId || snapshot.metadata.hostPid !== child.pid
                    || archived(snapshot.metadata) || snapshot.metadata.application || snapshot.metadata.sandbox?.enabled
                    || snapshot.metadata.path !== expectedDirectory
                    || snapshot.metadata.delegatedTask?.taskId !== options.delegation.taskId
                    || snapshot.metadata.delegatedTask?.parentSessionId !== options.delegation.parentSessionId
                    || (options.agent === 'codex' && parentSnapshot.metadata.flavor === 'codex' && parentSnapshot.metadata.codexAccountProfileId
                        && snapshot.metadata.codexAccountProfileId !== parentSnapshot.metadata.codexAccountProfileId)) {
                    throw new Error('The delegated session identity or ownership changed');
                }
                childActualDirectory = snapshot.metadata.path;
                if (options.workspace) {
                    await (input.verifyWorkspace ?? verifyDelegatedWorkspaceBinding)({
                        workspace: options.workspace,
                        actualDirectory: childActualDirectory,
                        expectBranch: !options.workspace.detached,
                    });
                }
                if (options.stewardBinding && options.agent === 'codex'
                    && ((snapshot.metadata.codexAccountProfileId ?? null) !== options.stewardBinding.profileId
                        || (options.stewardBinding.connection === 'magpie') !== Boolean(snapshot.metadata.codexMagpieConnection))) {
                    throw new DelegationDeliveryError('The confirmed Codex connection changed', true);
                }
                const blindPolicy = options.readOnly ? blindReadOnlyPermissionMode(options.agent) : undefined;
                mode = blindPolicy
                    ? blindPolicy.permissionMode
                    : delegationPermissionMode({ agent: parentSnapshot.metadata.flavor as 'codex' | 'antigravity', permissionMode: options.permissionMode }, options.agent);
                await waitForDelegationReady({ descriptor: { directory: join(input.directory, 'journal'), taskId: options.delegation.taskId,
                    parentSessionId: options.delegation.parentSessionId, nonce: options.delegation.nonce }, sessionId: childId, hostPid: child.pid });
                assertSameWorker(childId, child);
                prepared = preparedSchema.parse(await input.machineClient.callSessionRpc(childId, child.encryption, 'delegation-prepare', {
                    model: options.model,
                    ...(options.effort ? { effort: options.effort } : {}),
                    permissionMode: mode,
                    ...(options.readOnly ? { readOnly: true } : {}),
                }, 30_000));
                if (options.stewardBinding && (options.model !== prepared.model || options.effort !== prepared.effort)) {
                    throw new DelegationDeliveryError('The worker did not confirm the selected model and effort', true);
                }
                if (options.readOnly && prepared.readOnly !== true) {
                    throw new DelegationDeliveryError(`${options.agent} worker did not confirm read-only enforcement for blind review`);
                }
                if (options.attachedHistory) {
                    const authority = options.attachedHistory.parentAuthority ?? {
                        parentId: options.delegation.parentSessionId,
                        initialBoundaryJson: JSON.stringify(parentSnapshot.metadata.portableContextBoundary ?? null),
                        initialDescriptorJson: JSON.stringify(parentSnapshot.metadata.portableContext ?? null),
                        initialSavedBoundaryJson: JSON.stringify(null),
                        initialPublishedDescriptorJson: JSON.stringify(null),
                    };
                    const checkLocalStore = Boolean(input.happyHomeDir && options.attachedHistory.parentAuthority);
                    assertParentHistoryAuthority = async () => {
                        const currentParent = ownedSession(options.delegation.parentSessionId);
                        assertSameWorker(options.delegation.parentSessionId, parent);
                        const freshParent = await input.fetchSnapshot(options.delegation.parentSessionId, currentParent);
                        const freshParentMeta = checkedSnapshot(currentParent, freshParent);
                        if (
                            JSON.stringify(freshParentMeta.portableContextBoundary ?? null) !== authority.initialBoundaryJson
                            || JSON.stringify(freshParentMeta.portableContext ?? null) !== authority.initialDescriptorJson
                        ) {
                            throw new Error('Parent portable history or clear boundary changed before delegation delivery');
                        }
                        if (checkLocalStore && input.happyHomeDir) {
                            const localState = await readParentLocalPortableState({
                                happyHomeDir: input.happyHomeDir,
                                parentId: options.delegation.parentSessionId,
                                serverUrl: input.serverUrl,
                                token: input.token,
                                encryptionKey: currentParent.encryption.encryptionKey,
                                metadata: freshParentMeta,
                            });
                            if (
                                JSON.stringify(localState.savedBoundary ?? null) !== authority.initialSavedBoundaryJson
                                || JSON.stringify(localState.publishedDescriptor ?? null) !== authority.initialPublishedDescriptorJson
                            ) {
                                throw new Error('Parent local portable history tombstone or descriptor changed before delegation delivery');
                            }
                        }
                    };
                    await assertParentHistoryAuthority();
                    assertSameWorker(childId, child);
                    let childMetadata = snapshot.metadata;
                    if (childMetadata.portableContextProtocol !== 1) {
                        const refreshed = await input.fetchSnapshot(childId, child);
                        if (refreshed?.metadata) childMetadata = refreshed.metadata;
                    }
                    const mounted = await mountFrozenArchiveToChild({
                        serverUrl: input.serverUrl,
                        token: input.token,
                        parentId: options.delegation.parentSessionId,
                        childId,
                        childPid: child.pid,
                        childMetadata,
                        childEncryption: child.encryption,
                        archive: options.attachedHistory.archive,
                        sha256: options.attachedHistory.sha256,
                        callSessionRpc: (sessionId, encryption, method, body, timeoutMs) =>
                            input.machineClient.callSessionRpc(sessionId, encryption, method, body, timeoutMs),
                        assertCurrent: async () => {
                            assertSameWorker(childId, child);
                            await options.assertCurrent();
                            await assertParentHistoryAuthority?.();
                        },
                    });
                    assertSameWorker(childId, child);
                    await assertParentHistoryAuthority();
                    confirmedAttachedHistory = {
                        snapshotId: mounted.descriptor.id,
                        sha256: mounted.sha256,
                        sourceSessionId: options.delegation.parentSessionId,
                        itemCount: options.attachedHistory.archive.snapshot.items.length,
                        attachmentCount: options.attachedHistory.archive.snapshot.items.reduce((sum, item) => sum + (item.attachments?.length ?? 0), 0),
                    };
                }
            } catch (error) { throw undelivered(error, 'Model configuration was not confirmed'); }
            // The HTTP ACK can be lost even when the worker accepts and completes
            // this input. Retain the native codes before crossing that boundary.
            await options.persistPrepared(prepared);
            if (confirmedAttachedHistory) {
                await options.persistAttachedHistory?.(confirmedAttachedHistory);
            }
            // 1. Run coordinator's async parent ownership/permission RPC FIRST so no async parent query
            //    occurs AFTER final workspace branch and frozen history authority verification.
            await options.assertCurrent();
            // 2. Immediately re-verify mutable worktree branch/binding and parent history authority
            //    (server snapshot + local store) after the async parent query completes.
            try {
                if (options.workspace) {
                    await (input.verifyWorkspace ?? verifyDelegatedWorkspaceBinding)({
                        workspace: options.workspace,
                        actualDirectory: childActualDirectory,
                        expectBranch: !options.workspace.detached,
                    });
                }
                await assertParentHistoryAuthority?.();
            } catch (error) { throw undelivered(error, 'Delegated pre-delivery verification failed'); }
            // 3. Final SYNCHRONOUS cancellation/exit/worker check immediately before synchronous encrypt + POST.
            //    Preserves DelegationCancelledBeforeDeliveryError with zero async gap before axios.post.
            options.assertActive?.();
            let content: string;
            try {
                assertSameWorker(childId, child);
                content = encodeBase64(encrypt(child.encryption.encryptionKey, child.encryption.encryptionVariant, {
                    role: 'user', content: { type: 'text', text: prompt }, meta: {
                        sentFrom: 'paws-delegation', permissionMode: mode, permissionModeExplicit: true,
                        model: prepared.model, ...(prepared.effort ? { effort: prepared.effort } : {}),
                        ...(!options.stripParentSystemPrompt && options.appendSystemPrompt ? { appendSystemPrompt: options.appendSystemPrompt } : {}),
                        ...(confirmedAttachedHistory ? { expectedPortableContext: { snapshotId: confirmedAttachedHistory.snapshotId, sha256: confirmedAttachedHistory.sha256 } } : {}),
                        delegation: options.delegation,
                    },
                }));
            } catch (error) { throw undelivered(error, 'Delegated input could not be encrypted'); }
            // One delivery with a stable relay localId. An uncertain response is
            // persisted by the coordinator; never retry it with a new identity.
            await axios.post(`${input.serverUrl}/v3/sessions/${encodeURIComponent(childId)}/messages`,
                { messages: [{ localId, content }] }, { headers: { Authorization: `Bearer ${input.token}` }, timeout: 15_000, maxRedirects: 0 });
            return prepared;
        },
        async cancel(childId, expectedTurnId, binding) {
            if (!binding) throw new Error('Cancellation requires the original delegated input identity');
            const child = ownedSession(childId);
            if (child.recovered) await nativeContext(childId, child, await input.fetchSnapshot(childId, child));
            return input.machineClient.callSessionRpc<{ queuedCancelled?: boolean }>(childId, child.encryption, 'delegation-abort',
                { localId: delegationLocalId(binding), ...(expectedTurnId ? { expectedTurnId } : {}) });
        },
        async retire(childId, rawBinding, expectedTurnId) {
            const binding = DelegationMessageBindingSchema.parse(rawBinding);
            const turnId = retirementTurnSchema.parse(expectedTurnId);
            if (childId === binding.parentSessionId) throw new Error('A delegation parent cannot retire itself');
            const child = sessionRecord(childId);
            const retained = child.retainedIdentity;
            const pid = child.recovered ? retained?.hostPid : child.pid;
            const assertNotRoot = () => {
                const parent = input.findSession(binding.parentSessionId);
                const parentPid = parent?.startedBy === 'persisted' && parent.pid === 0
                    ? parent.happySessionMetadataFromLocalWebhook?.hostPid : parent?.pid;
                if (pid === process.pid || pid === parentPid) throw new Error('A root worker cannot be a delegation retirement target');
            };
            if (!Number.isSafeInteger(pid) || !pid || pid <= 0 || !retained || retained.hostPid !== pid
                || retained.machineId !== input.machineId || retained.parentSessionId !== binding.parentSessionId
                || retained.delegatedTask?.taskId !== binding.taskId || retained.delegatedTask.parentSessionId !== binding.parentSessionId
                || retained.application || retained.sandbox) throw new Error('The retained delegated retirement identity is unavailable or changed');
            assertNotRoot();
            // Retirement permits archived metadata: an archive flag alone does
            // not prove that this exact worker actually shut down.
            const snapshot = await input.fetchSnapshot(childId, child);
            const metadata = checkedSnapshot(child, snapshot, true);
            if (metadata.hostPid !== pid || metadata.application || metadata.sandbox?.enabled
                || metadata.parentSessionId !== binding.parentSessionId || metadata.delegatedTask?.taskId !== binding.taskId
                || metadata.delegatedTask.parentSessionId !== binding.parentSessionId) throw new Error('The delegated retirement ownership changed');
            const assertCurrent = () => {
                const current = sessionRecord(childId);
                const currentPid = current.recovered ? current.retainedIdentity?.hostPid : current.pid;
                if (currentPid !== pid || JSON.stringify(current.retainedIdentity) !== JSON.stringify(retained)
                    || current.encryption.encryptionVariant !== child.encryption.encryptionVariant
                    || !Buffer.from(current.encryption.encryptionKey).equals(Buffer.from(child.encryption.encryptionKey))) {
                    throw new Error('The delegated worker changed during retirement');
                }
                assertNotRoot();
            };
            assertCurrent();
            try { process.kill(pid, 0); }
            catch (error) {
                assertCurrent();
                // Only confirmed OS absence plus fresh, owned archived metadata
                // is a completed cleanup. Permission errors remain uncertain.
                if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
                    if (metadata.lifecycleState === 'archived') return { archived: true };
                    if (!snapshot || !Number.isSafeInteger(snapshot.metadataVersion) || snapshot.metadataVersion! < 0
                        || !input.machineClient.compareAndSetSessionMetadata) throw new Error('Cannot confirm the stopped delegated worker archive version');
                    // The worker may have released its executor during an outage
                    // before persisting archived metadata. Repair only this owned,
                    // OS-confirmed dead identity with one versioned encrypted CAS.
                    assertCurrent();
                    await input.machineClient.compareAndSetSessionMetadata(childId, child.encryption, snapshot.metadataVersion!, {
                        ...metadata, lifecycleState: 'archived', lifecycleStateSince: Date.now(),
                        archivedBy: 'cli', archiveReason: 'Delegated task finished',
                    });
                    return { archived: true };
                }
                throw error;
            }
            if (!input.machineClient.isConnected()) throw new Error('Machine relay is disconnected');
            assertCurrent();
            retirementReplySchema.parse(await input.machineClient.callSessionRpc(childId, child.encryption, 'delegation-retire', {
                hostPid: pid, localId: delegationLocalId(binding), ...(turnId ? { expectedTurnId: turnId } : {}),
            }));
            return undefined;
        },
        async isChildAlive(id) {
            try {
                const tracked = ownedSession(id);
                if (tracked.recovered && input.machineClient.isConnected()) {
                    await nativeContext(id, tracked, await input.fetchSnapshot(id, tracked));
                }
                return true;
            } catch (error) {
                // Only OS-confirmed disappearance means dead. A relay/identity
                // failure is unknown and cannot authorize promotion or a stop.
                return (error as NodeJS.ErrnoException).code === 'ESRCH' ? false : null;
            }
        },
        async collectDiffStats(query) {
            const directory = query.directory ?? input.findSession(query.parentSessionId)?.happySessionMetadataFromLocalWebhook?.path;
            if (!directory || !isAbsolute(directory)) return undefined;
            return collectDelegatedDiffStats({
                directory,
                baseCommit: query.baseCommit,
                previousInsertions: query.previousInsertions,
            });
        },
        async publish(parentId, tasks, roles) {
            const parent = ownedSession(parentId);
            const snapshot = await input.fetchSnapshot(parentId, parent);
            const metadata = checkedSnapshot(parent, snapshot);
            if (parent.recovered) await nativeContext(parentId, parent, snapshot);
            const payload = metadata.capabilities?.delegationRoutes === 1 ? { tasks, roles } : projectDelegationSnapshotV1(roles, tasks);
            await input.machineClient.callSessionRpc(parentId, parent.encryption, 'delegation-publish', payload);
        },
        async publishGovernance(parentId, tasks, roles, governance) {
            const parent = ownedSession(parentId);
            const snapshot = await input.fetchSnapshot(parentId, parent);
            const metadata = checkedSnapshot(parent, snapshot);
            if (parent.recovered) await nativeContext(parentId, parent, snapshot);
            const payload = metadata.capabilities?.delegationGovernance === 1
                ? { tasks, roles, governance }
                : metadata.capabilities?.delegationRoutes === 1
                    ? { tasks, roles }
                    : projectDelegationSnapshotV1(roles, tasks);
            await input.machineClient.callSessionRpc(parentId, parent.encryption, 'delegation-publish', payload);
        },
        async publishBatches(parentId: string, batches: DelegationBatchSummary[]) {
            const parent = ownedSession(parentId);
            const snapshot = await input.fetchSnapshot(parentId, parent);
            checkedSnapshot(parent, snapshot);
            if (parent.recovered) await nativeContext(parentId, parent, snapshot);
            await input.machineClient.callSessionRpc(parentId, parent.encryption, 'delegation-batch-publish', { batches });
        },
    } });
}
