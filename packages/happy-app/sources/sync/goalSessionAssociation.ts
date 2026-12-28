/** Cross-platform Goal First session association runtime (machine journal is authoritative; metadata is a recoverable projection). */
import { z } from 'zod';
import {
    GoalAssociationCatalogResponseSchema,
    GoalAssociationReadResponseSchema,
    GoalAssociationChangeResponseSchema,
    type GoalAssociationState,
} from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import { machineBrowseDirectory, sessionUpdateMetadata } from './ops';
import { AsyncLock } from '@/utils/lock';
import { sameGoalAssociation } from '@/components/associations/model';
import { resolveFirstSubmissionAssociationWorkspace } from './firstSubmissionAssociationWorkspace';
import type { Metadata } from './storageTypes';
import type { GoalAssociationCatalogInput, GoalAssociationSelection } from '@/components/associations/types';

const unavailable = () => new Error('当前机器尚未支持关联管理，请更新并连接 Paws 执行服务。');

const identity = (target: GoalAssociationSelection | null) => target
    ? { kind: target.kind, projectPath: target.projectPath, featurePath: target.featurePath, ...(target.taskId ? { taskId: target.taskId } : {}) }
    : null;

function nextAssociationRequestId(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    return `goal-assoc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function sessionAssociationOwnerKey(machineId: string, path: string, sessionId?: string) {
    assertAccountRuntime();
    return JSON.stringify([getRuntimeAccountSelection(), machineId, path, sessionId]);
}

export function machineAssociationOwner(machineId: string, capability = true) {
    assertAccountRuntime();
    const account = JSON.stringify(getRuntimeAccountSelection());
    const machine = storage.getState().machines[machineId];
    if (!machine?.active || (capability && machine.metadata?.goalAssociations !== 1)) throw unavailable();
    const daemonGeneration = machine.daemonState?.startedAt;
    return () => {
        assertAccountRuntime();
        const now = storage.getState().machines[machineId];
        if (account !== JSON.stringify(getRuntimeAccountSelection()) || !now?.active || (capability && now.metadata?.goalAssociations !== 1)
            || now.daemonState?.startedAt !== daemonGeneration) throw new Error('关联所属账号或机器已变化，请重新打开。');
    };
}

export function sessionAssociationOwner(sessionId: string, machineId: string, path: string, capability = true) {
    const assertMachine = machineAssociationOwner(machineId, capability);
    const assertMetadata = (metadata?: Metadata | null) => {
        if (!metadata || metadata.machineId !== machineId || metadata.path !== path || metadata.conversationDeletePlan
            || ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '')) throw new Error('会话所属工作区已变化，请重新打开关联管理。');
    };
    const assertCurrent = () => { assertMachine(); assertMetadata(storage.getState().sessions[sessionId]?.metadata); };
    assertCurrent();
    return { assertCurrent, assertMetadata, key: sessionAssociationOwnerKey(machineId, path, sessionId) };
}

async function request<T extends { success: boolean }>(machineId: string, method: string, input: unknown, schema: z.ZodType<T>): Promise<Extract<T, { success: true }>> {
    const assertCurrent = machineAssociationOwner(machineId);
    assertCurrent();
    const response = await apiSocket.machineRPC(machineId, method, input);
    assertCurrent();
    const validated = schema.safeParse(response);
    if (!validated.success) throw new Error('执行机器返回了无效的关联信息，请重试。');
    const parsed = validated.data;
    if (!parsed.success) {
        const error = new Error('error' in parsed ? String(parsed.error) : '关联操作失败。');
        Object.assign(error, { code: 'code' in parsed ? parsed.code : undefined });
        throw error;
    }
    return parsed as Extract<T, { success: true }>;
}

export async function loadGoalAssociationCatalog(machineId: string, input: GoalAssociationCatalogInput) {
    return request(machineId, 'goalAssociationCatalog', input, GoalAssociationCatalogResponseSchema);
}

const locks = new Map<string, { lock: AsyncLock; users: number }>();
const inFlightReads = new Map<string, Promise<GoalAssociationState>>();

export async function serializedAssociation<T>(key: string, action: () => Promise<T>): Promise<T> {
    let entry = locks.get(key);
    if (!entry) { entry = { lock: new AsyncLock(), users: 0 }; locks.set(key, entry); }
    entry.users++;
    try { return await entry.lock.inLock(action); }
    finally { entry.users--; if (!entry.users && locks.get(key) === entry) locks.delete(key); }
}

function sameGoalAssociationProjection(current: Metadata, projected: Metadata): boolean {
    return current.goalAssociationRevision === projected.goalAssociationRevision
        && current.goalAssociationSuppressed === projected.goalAssociationSuppressed
        && current.goalBoard?.featurePath === projected.goalBoard?.featurePath
        && current.goalBoard?.taskId === projected.goalBoard?.taskId
        && current.goalBoard?.parentSessionId === projected.goalBoard?.parentSessionId
        && current.goalBoardSnapshot === projected.goalBoardSnapshot;
}

export async function updateSessionAssociationMetadata(
    sessionId: string,
    owner: ReturnType<typeof sessionAssociationOwner>,
    update: (metadata: Metadata) => Metadata,
) {
    owner.assertCurrent();
    const session = storage.getState().sessions[sessionId];
    if (!session?.metadata) throw new Error('会话信息尚未加载。');
    const result = await sessionUpdateMetadata(sessionId, session.metadata, session.metadataVersion, metadata => {
        owner.assertCurrent(); owner.assertMetadata(metadata); return update(metadata);
    }, 3, owner.assertCurrent);
    owner.assertCurrent();
    owner.assertMetadata(result.metadata);
    const live = storage.getState().sessions[sessionId];
    if (live && live.metadataVersion <= result.version) {
        storage.getState().applySessions([{ ...live, metadata: result.metadata, metadataVersion: result.version }]);
    }
    return result.metadata;
}

export function projectGoalAssociationMetadata(metadata: Metadata, state: GoalAssociationState): Metadata {
    if ((metadata.goalAssociationRevision ?? -1) > state.revision) return metadata;
    const changed = metadata.goalBoard?.featurePath !== state.metadataBinding?.featurePath || metadata.goalBoard?.taskId !== state.metadataBinding?.taskId;
    const binding = state.metadataBinding
        ? { ...state.metadataBinding, ...(!changed && metadata.goalBoard?.parentSessionId ? { parentSessionId: metadata.goalBoard.parentSessionId } : {}) }
        : undefined;
    return {
        ...metadata,
        goalBoard: binding,
        goalAssociationRevision: state.revision,
        goalAssociationSuppressed: state.suppressAutomatic,
        ...(changed ? { goalBoardSnapshot: undefined } : {}),
    };
}

export async function readSessionGoalAssociation(sessionId: string, machineId: string, path: string): Promise<GoalAssociationState> {
    const owner = sessionAssociationOwner(sessionId, machineId, path);
    const existing = inFlightReads.get(owner.key);
    if (existing) {
        const result = await existing;
        owner.assertCurrent();
        return result;
    }
    const job = serializedAssociation(owner.key, async () => {
        owner.assertCurrent();
        const { association } = await request(machineId, 'goalAssociationRead', { sessionId }, GoalAssociationReadResponseSchema);
        owner.assertCurrent();
        if (association.sessionId !== sessionId) throw new Error('关联服务返回了其他会话。');
        const liveMetadata = storage.getState().sessions[sessionId]?.metadata;
        if (!liveMetadata || !sameGoalAssociationProjection(liveMetadata, projectGoalAssociationMetadata(liveMetadata, association))) {
            await updateSessionAssociationMetadata(sessionId, owner, metadata => projectGoalAssociationMetadata(metadata, association));
        }
        return association;
    });
    inFlightReads.set(owner.key, job);
    try {
        return await job;
    } finally {
        if (inFlightReads.get(owner.key) === job) inFlightReads.delete(owner.key);
    }
}

type PendingChange = { requestId: string; expectedRevision: number; target: ReturnType<typeof identity> };
const pendingChanges = new Map<string, PendingChange>();

export async function changeSessionGoalAssociation(
    sessionId: string,
    machineId: string,
    path: string,
    target: GoalAssociationSelection | null,
): Promise<GoalAssociationState> {
    const owner = sessionAssociationOwner(sessionId, machineId, path);
    inFlightReads.delete(owner.key);
    return serializedAssociation(owner.key, async () => {
        owner.assertCurrent();
        const next = identity(target);
        let pending = pendingChanges.get(owner.key);
        if (!pending || JSON.stringify(pending.target) !== JSON.stringify(next)) {
            const { association } = await request(machineId, 'goalAssociationRead', { sessionId }, GoalAssociationReadResponseSchema);
            owner.assertCurrent();
            pending = { requestId: nextAssociationRequestId(), expectedRevision: association.revision, target: next };
            pendingChanges.set(owner.key, pending);
        }
        let association: GoalAssociationState;
        try {
            ({ association } = await request(machineId, 'goalAssociationChange', { sessionId, ...pending, mode: 'manual' }, GoalAssociationChangeResponseSchema));
        } catch (error) {
            const code = (error as { code?: string }).code;
            if (code === 'CONFLICT' || code === 'UNAVAILABLE' || code === 'FORBIDDEN' || code === 'REQUEST_REUSED') {
                pendingChanges.delete(owner.key);
            }
            throw error;
        }
        owner.assertCurrent();
        if (association.sessionId !== sessionId) throw new Error('关联服务返回了其他会话。');
        await updateSessionAssociationMetadata(sessionId, owner, metadata => projectGoalAssociationMetadata(metadata, association));
        pendingChanges.delete(owner.key);
        if (association.available === false) throw new Error(association.unavailableReason || '原关联已不可用，请改绑或移除后重试。');
        if (!sameGoalAssociation(association.target, target)) throw new Error('关联已被另一处更新，已同步最新结果，请重新选择。');
        return association;
    });
}

/**
 * Bind a freshly spawned Goal First workspace session to its project/feature/task across both Web and Mobile.
 * Uses the authoritative `goalAssociationChange` RPC when the daemon advertises `goalAssociations === 1`,
 * and falls back gracefully to directory-based matching on older daemons without blocking first-message delivery.
 */
export async function bindGoalSessionAssociation(
    sessionId: string,
    machineId: string,
    path: string,
    target: GoalAssociationSelection,
    isCurrent?: () => boolean,
): Promise<{ bound: boolean; fallback?: 'legacy-daemon' }> {
    assertAccountRuntime();
    const account = JSON.stringify(getRuntimeAccountSelection());
    const current = () => {
        if (isCurrent && !isCurrent()) return false;
        try {
            assertAccountRuntime();
            return account === JSON.stringify(getRuntimeAccountSelection());
        } catch {
            return false;
        }
    };
    const machine = storage.getState().machines[machineId];
    if (!machine?.active) {
        throw new Error('当前机器已离线，请重新连接后重试关联。');
    }
    const session = storage.getState().sessions[sessionId];
    if (machine.metadata?.goalAssociations !== 1) {
        // Older daemon (active but lacking goalAssociations capability bit): directory matching still
        // associates sessions launched in the project/task directory; project metadata best-effort.
        const fallbackPath = session?.metadata?.path || path;
        if (session?.metadata && !session.metadata.goalBoard) {
            try {
                const owner = sessionAssociationOwner(sessionId, machineId, fallbackPath, false);
                await updateSessionAssociationMetadata(sessionId, owner, metadata => ({
                    ...metadata,
                    goalBoard: {
                        featurePath: target.featurePath,
                        ...(target.taskId ? { taskId: target.taskId } : {}),
                    },
                }));
            } catch {
                // Best-effort fallback only; never block first message send.
            }
        }
        return { bound: false, fallback: 'legacy-daemon' };
    }
    const verifiedPath = await resolveFirstSubmissionAssociationWorkspace(
        { machineId, path },
        {
            metadata: () => storage.getState().sessions[sessionId]?.metadata,
            canonicalDirectory: directory => machineBrowseDirectory(machineId, directory),
            current,
        },
    );
    const existing = await readSessionGoalAssociation(sessionId, machineId, verifiedPath);
    const applied = !sameGoalAssociation(existing.target, target)
        ? await changeSessionGoalAssociation(sessionId, machineId, verifiedPath, target)
        : existing;
    if (applied.available === false) {
        throw new Error(applied.unavailableReason || '原关联已不可用，请改绑或移除后重试。');
    }
    return { bound: true };
}
