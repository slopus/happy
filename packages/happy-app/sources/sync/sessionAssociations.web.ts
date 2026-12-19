/** Goal First's machine journal is authoritative; encrypted session metadata is a recoverable projection. */
import { z } from 'zod';
import { GoalAssociationCatalogResponseSchema, GoalAssociationReadResponseSchema, GoalAssociationChangeResponseSchema, type GoalAssociationState } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import { sessionUpdateMetadata } from './ops';
import { AsyncLock } from '@/utils/lock';
import { loadMotionLinks } from '@/components/motionWorkbench/motionArtifactLinks.web';
import { replaceFilmAssociation, sameGoalAssociation } from '@/components/associations/model';
import { motionWorkbenchRequest } from './motionWorkbench.web';
import { validateMachineFilmAssociation } from './motionAssociationCatalog.web';
import type { Metadata } from './storageTypes';
import type { FilmAssociationSelection, GoalAssociationCatalogInput, GoalAssociationSelection, PendingSessionAssociations } from '@/components/associations/types';

const unavailable = () => new Error('当前机器尚未支持关联管理，请更新并连接 Paws 执行服务。');
const identity = (target: GoalAssociationSelection | null) => target ? { kind: target.kind, projectPath: target.projectPath, featurePath: target.featurePath, ...(target.taskId ? { taskId: target.taskId } : {}) } : null;
export function sessionAssociationOwnerKey(machineId: string, path: string, sessionId?: string) {
    assertAccountRuntime();
    return JSON.stringify([getRuntimeAccountSelection(), machineId, path, sessionId]);
}
function machineOwner(machineId: string, capability = true) {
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
function sessionOwner(sessionId: string, machineId: string, path: string, capability = true) {
    const assertMachine = machineOwner(machineId, capability);
    const assertMetadata = (metadata?: Metadata | null) => {
        if (!metadata || metadata.machineId !== machineId || metadata.path !== path || metadata.conversationDeletePlan
            || ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '')) throw new Error('会话所属工作区已变化，请重新打开关联管理。');
    };
    const assertCurrent = () => { assertMachine(); assertMetadata(storage.getState().sessions[sessionId]?.metadata); };
    assertCurrent(); return { assertCurrent, assertMetadata, key: sessionAssociationOwnerKey(machineId, path, sessionId) };
}
async function request<T extends { success: boolean }>(machineId: string, method: string, input: unknown, schema: z.ZodType<T>): Promise<Extract<T, { success: true }>> {
    const assertCurrent = machineOwner(machineId); assertCurrent();
    const response = await apiSocket.machineRPC(machineId, method, input);
    assertCurrent();
    const validated = schema.safeParse(response);
    if (!validated.success) throw new Error('执行机器返回了无效的关联信息，请重试。');
    const parsed = validated.data;
    if (!parsed.success) {
        const error = new Error('error' in parsed ? String(parsed.error) : '关联操作失败。');
        Object.assign(error, { code: 'code' in parsed ? parsed.code : undefined }); throw error;
    }
    return parsed as Extract<T, { success: true }>;
}
export async function loadGoalAssociationCatalog(machineId: string, input: GoalAssociationCatalogInput) {
    return request(machineId, 'goalAssociationCatalog', input, GoalAssociationCatalogResponseSchema);
}
const locks = new Map<string, { lock: AsyncLock; users: number }>();
const inFlightReads = new Map<string, Promise<GoalAssociationState>>();
async function serialized<T>(key: string, action: () => Promise<T>): Promise<T> {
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
async function updateMetadata(sessionId: string, owner: ReturnType<typeof sessionOwner>, update: (metadata: Metadata) => Metadata) {
    owner.assertCurrent();
    const session = storage.getState().sessions[sessionId];
    if (!session?.metadata) throw new Error('会话信息尚未加载。');
    const result = await sessionUpdateMetadata(sessionId, session.metadata, session.metadataVersion, metadata => {
        owner.assertCurrent(); owner.assertMetadata(metadata); return update(metadata);
    }, 3, owner.assertCurrent);
    owner.assertCurrent(); owner.assertMetadata(result.metadata);
    const live = storage.getState().sessions[sessionId];
    if (live && live.metadataVersion <= result.version) storage.getState().applySessions([{ ...live, metadata: result.metadata, metadataVersion: result.version }]);
    return result.metadata;
}
export function projectGoalAssociationMetadata(metadata: Metadata, state: GoalAssociationState): Metadata {
    if ((metadata.goalAssociationRevision ?? -1) > state.revision) return metadata;
    const changed = metadata.goalBoard?.featurePath !== state.metadataBinding?.featurePath || metadata.goalBoard?.taskId !== state.metadataBinding?.taskId;
    const binding = state.metadataBinding ? { ...state.metadataBinding, ...(!changed && metadata.goalBoard?.parentSessionId ? { parentSessionId: metadata.goalBoard.parentSessionId } : {}) } : undefined;
    return { ...metadata, goalBoard: binding, goalAssociationRevision: state.revision, goalAssociationSuppressed: state.suppressAutomatic,
        ...(changed ? { goalBoardSnapshot: undefined } : {}) };
}
export async function readSessionGoalAssociation(sessionId: string, machineId: string, path: string): Promise<GoalAssociationState> {
    const owner = sessionOwner(sessionId, machineId, path);
    const existing = inFlightReads.get(owner.key);
    if (existing) {
        const result = await existing;
        owner.assertCurrent();
        return result;
    }
    const job = serialized(owner.key, async () => {
        owner.assertCurrent();
        const { association } = await request(machineId, 'goalAssociationRead', { sessionId }, GoalAssociationReadResponseSchema);
        owner.assertCurrent();
        if (association.sessionId !== sessionId) throw new Error('关联服务返回了其他会话。');
        const liveMetadata = storage.getState().sessions[sessionId]?.metadata;
        if (!liveMetadata || !sameGoalAssociationProjection(liveMetadata, projectGoalAssociationMetadata(liveMetadata, association))) {
            await updateMetadata(sessionId, owner, metadata => projectGoalAssociationMetadata(metadata, association));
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
export async function changeSessionGoalAssociation(sessionId: string, machineId: string, path: string, target: GoalAssociationSelection | null): Promise<GoalAssociationState> {
    const owner = sessionOwner(sessionId, machineId, path);
    inFlightReads.delete(owner.key);
    return serialized(owner.key, async () => {
        owner.assertCurrent(); const next = identity(target);
        let pending = pendingChanges.get(owner.key);
        if (!pending || JSON.stringify(pending.target) !== JSON.stringify(next)) {
            const { association } = await request(machineId, 'goalAssociationRead', { sessionId }, GoalAssociationReadResponseSchema);
            owner.assertCurrent();
            pending = { requestId: crypto.randomUUID(), expectedRevision: association.revision, target: next }; pendingChanges.set(owner.key, pending);
        }
        let association: GoalAssociationState;
        try { ({ association } = await request(machineId, 'goalAssociationChange', { sessionId, ...pending, mode: 'manual' }, GoalAssociationChangeResponseSchema)); }
        catch (error) {
            if ((error as { code?: string }).code === 'CONFLICT') pendingChanges.delete(owner.key);
            throw error;
        }
        owner.assertCurrent();
        if (association.sessionId !== sessionId) throw new Error('关联服务返回了其他会话。');
        await updateMetadata(sessionId, owner, metadata => projectGoalAssociationMetadata(metadata, association));
        pendingChanges.delete(owner.key);
        if (association.available === false) throw new Error(association.unavailableReason || '原关联已不可用，请改绑或移除后重试。');
        if (!sameGoalAssociation(association.target, target)) throw new Error('关联已被另一处更新，已同步最新结果，请重新选择。');
        return association;
    });
}

/** Grants are created only after the user's final confirmation, without opening an editor. */
export async function changeSessionFilmAssociation(sessionId: string, machineId: string, path: string, selection: FilmAssociationSelection | null, editingProjectId?: string): Promise<FilmAssociationSelection[]> {
    const owner = sessionOwner(sessionId, machineId, path, false);
    return serialized(owner.key, async () => {
        owner.assertCurrent();
        let verified: FilmAssociationSelection | null = null;
        if (selection) {
            verified = await validateMachineFilmAssociation(machineId, path, selection.projectPath); owner.assertCurrent();
            if (verified.projectId !== selection.projectId || verified.projectPath !== selection.projectPath) throw new Error('影片身份已变化，请刷新后重新选择。');
            // Validate replacement/limit before creating a project grant.
            replaceFilmAssociation(loadMotionLinks(storage.getState().sessions[sessionId]?.metadata, path), verified, editingProjectId);
            const registered = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath: verified.projectPath, allowExternal: true });
            owner.assertCurrent();
            if (registered.projectId !== verified.projectId || registered.projectPath !== verified.projectPath) throw new Error('影片身份已变化，请刷新后重新选择。');
        }
        const metadata = await updateMetadata(sessionId, owner, source => {
            if (Array.isArray(source.motionProjectLinks) && source.motionProjectLinks.length > 20) throw new Error('A conversation can reference at most 20 film projects.');
            const all = loadMotionLinks(source), current = loadMotionLinks(source, path);
            const next = verified ? replaceFilmAssociation(current, verified, editingProjectId) : current.filter(link => link.projectId !== editingProjectId);
            const existing = new Map(current.map(link => [link.projectId, link]));
            if (all.length - current.length + next.length > 20) throw new Error('A conversation can reference at most 20 film projects.');
            const rootKey = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
            return { ...source, motionProjectLinks: [...all.filter(link => rootKey(link.workspaceRoot) !== rootKey(path)), ...next.map(film => ({ ...film,
                linkedAt: existing.get(film.projectId)?.linkedAt ?? Date.now(), workspaceRoot: path }))] };
        });
        return loadMotionLinks(metadata, path);
    });
}

export async function applyPendingSessionAssociations(sessionId: string, input: { machineId: string; path: string; associations: PendingSessionAssociations }) {
    const { machineId, path, associations } = input;
    // An empty home draft keeps execution-side automatic Goal First detection.
    if (associations.goal) {
        const current = await readSessionGoalAssociation(sessionId, machineId, path);
        const applied = !sameGoalAssociation(current.target, associations.goal) ? await changeSessionGoalAssociation(sessionId, machineId, path, associations.goal) : current;
        if (applied.available === false) throw new Error(applied.unavailableReason || '原关联已不可用，请改绑或移除后重试。');
    }
    for (const film of associations.films) {
        const current = loadMotionLinks(storage.getState().sessions[sessionId]?.metadata, path);
        if (!current.some(link => link.projectId === film.projectId && link.projectPath === film.projectPath)) await changeSessionFilmAssociation(sessionId, machineId, path, film);
    }
}
