import { z } from 'zod';
import {
    goalOutputRecognition,
    GoalArchiveStateResponseSchema,
    GoalAssociationCatalogResponseSchema,
    GoalManageArchiveResponseSchema,
    GoalManageCreateResponseSchema,
    GoalManageEmptyTrashResponseSchema,
    GoalManageMoveResponseSchema,
    GoalManagePurgeResponseSchema,
    GoalManageRenameResponseSchema,
    GoalManageRestoreResponseSchema,
    GoalManageTrashResponseSchema,
    GoalProjectSchema,
    GoalScopeOverviewSchema,
    GoalBoardSnapshotSchema,
    GoalTaskSessionSchema,
    type GoalArchiveStateResponse,
    type GoalManageArchiveRequest,
    type GoalManageCreateRequest,
    type GoalManageMoveRequest,
    type GoalManagePurgeRequest,
    type GoalManageRenameRequest,
    type GoalManageRestoreRequest,
    type GoalManageTrashRequest,
    type GoalTask,
    type GoalBoardSnapshot,
} from '@slopus/happy-wire';
import { projectFileHash } from './projectFileHash';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { isProjectSessionDeleted } from './projectSessionLinks';
import { storage } from './storage';
import { isProjectConversationArchived } from '@/sync/projectConversationLifecycle';
import { apiSocket } from './apiSocket';
import { machineStartGoalTask, machineStartGoalPreviewChat } from './ops';
import type { FileWorkspaceBinding } from '@/components/fileWorkspace/SessionFileWorkspaceProvider';
import { t } from '@/text';
// A conservative client latch only covers stale snapshots after an uncertain
// request. The authoritative once-only decision remains the daemon's journal.
const attempted = new Set<string>();
function attemptKey(machineId: string, task: GoalTask) { return JSON.stringify([owner(), machineId, task.indexPath]); }
export function projectTaskExecutionAttempted(machineId: string, task: GoalTask) { return attempted.has(attemptKey(machineId, task)); }
export function markProjectTaskExecutionAttempt(machineId: string, task: GoalTask) { attempted.add(attemptKey(machineId, task)); }
export function clearUndispatchedProjectTaskAttempt(machineId: string, task: GoalTask) { attempted.delete(attemptKey(machineId, task)); }
export class ProjectGoalLaunchError extends Error {
    constructor(message: string, readonly notDispatched: boolean) { super(message); }
}

function owner() {
    assertAccountRuntime();
    const account = getRuntimeAccountSelection();
    return JSON.stringify([account?.key, account?.generation, account?.serverUrl]);
}
export function isReadOnlyProjectPreview() { return (globalThis as typeof globalThis & { __HAPPY_CONFIG__?: { goalProjectReadOnly?: boolean } }).__HAPPY_CONFIG__?.goalProjectReadOnly === true; }
export function canCreateProjectConversation() {
    return !isReadOnlyProjectPreview() || (globalThis as typeof globalThis & { __HAPPY_CONFIG__?: { goalProjectAllowChat?: boolean } }).__HAPPY_CONFIG__?.goalProjectAllowChat === true;
}
export function canConfirmProjectDeliverable() {
    return !isReadOnlyProjectPreview() || (globalThis as typeof globalThis & { __HAPPY_CONFIG__?: { goalProjectAllowApproval?: boolean } }).__HAPPY_CONFIG__?.goalProjectAllowApproval === true;
}
export function getProjectPreviewMachineId() {
    const config = (globalThis as typeof globalThis & { __HAPPY_CONFIG__?: { goalProjectReadOnly?: boolean; goalProjectMachineId?: string } }).__HAPPY_CONFIG__;
    return config?.goalProjectReadOnly === true ? config.goalProjectMachineId : undefined;
}
async function sendProjectGoalRequest<T>(machineId: string, method: string, input: unknown): Promise<T> {
    const current = owner();
    if (isReadOnlyProjectPreview() && !['goalProjects', 'goalProjectRead', 'goalTaskHistory', 'goalTaskListDirectory', 'goalTaskReadFile', 'goalFeatureListDirectory', 'goalFeatureReadFile'].includes(method)
        && !(method === 'goalTaskApprove' && canConfirmProjectDeliverable())) throw new Error(t('projectGoals.readOnlyArchive'));
    const transportMethod = isReadOnlyProjectPreview() ? `preview${method[0].toUpperCase()}${method.slice(1)}` : method;
    let response: T;
    try { response = await apiSocket.machineRPC<T, unknown>(machineId, transportMethod, input); }
    catch (error) {
        if (/method.*not found|unknown.*method|not.*registered/i.test(error instanceof Error ? error.message : String(error))) throw new Error(t('projectGoals.unsupported'));
        throw error;
    }
    if (owner() !== current) throw new Error('Project request account changed');
    if (response && typeof response === 'object' && 'error' in response) {
        const message = String(response.error);
        throw new Error(/method.*not found|unknown.*method|not.*registered/i.test(message) ? t('projectGoals.unsupported') : message);
    }
    return response;
}
// Identical concurrent reads share one encrypted request; no timer or polling.
const projectReads = new Map<string, Promise<unknown>>();
export function projectGoalRequest<T>(machineId: string, method: string, input: unknown, readVersion?: string): Promise<T> {
    if (!['goalProjects', 'goalArchiveState', 'goalProjectRead', 'goalTaskHistory', 'goalScopeRead', 'goalScopeHistory', 'goalProjectConversations', 'goalProjectConversationCatalog', 'goalResolveWorkspace'].includes(method)) return sendProjectGoalRequest<T>(machineId, method, input);
    const key = JSON.stringify([owner(), isReadOnlyProjectPreview(), machineId, method, input, readVersion]);
    const existing = projectReads.get(key);
    if (existing) return existing as Promise<T>;
    const pending = sendProjectGoalRequest<T>(machineId, method, input).finally(() => { if (projectReads.get(key) === pending) projectReads.delete(key); });
    projectReads.set(key, pending);
    return pending;
}

/** undefined means an older daemon: only then may the caller use the legacy path resolver. */
export async function resolveProjectSessionWorkspace(machineId: string, sessionId: string,
    metadata: { path: string; goalBoard?: { featurePath: string; taskId?: string } }) {
    if (isReadOnlyProjectPreview()) return undefined;
    try {
        const workspace = z.object({ projectPath: z.string(), featurePath: z.string(), taskId: z.string(), directory: z.string() });
        return z.object({ success: z.literal(true), workspace: workspace.nullable() }).parse(
            await projectGoalRequest(machineId, 'goalResolveWorkspace', { sessionId, path: metadata.path, goalBoard: metadata.goalBoard })).workspace;
    } catch (error) {
        if (error instanceof Error && error.message === t('projectGoals.unsupported')) return undefined;
        throw error;
    }
}

/** Accept only a unique legacy alias; current stable IDs always win. */
export function findProjectTask(tasks: GoalTask[], id?: string) {
    if (!id) return undefined;
    const exact = tasks.find(task => task.id === id);
    if (exact) return exact;
    const matches = tasks.filter(task => task.legacyIds?.includes(id));
    return matches.length === 1 ? matches[0] : undefined;
}

/** Explicit Task metadata takes precedence over a coincidentally shared cwd. */
export function projectSessionMatchesTask(metadata: { machineId?: string; path?: string; goalBoard?: { featurePath: string; taskId?: string } } | null | undefined,
    machineId: string, featurePath: string, taskId: string, directory: string) {
    if (!metadata || metadata.machineId !== machineId) return false;
    if (metadata.goalBoard) return metadata.goalBoard.taskId === taskId && (/^GFT-[a-z0-9]{8}$/.test(taskId) || metadata.goalBoard.featurePath === featurePath);
    const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
    return typeof metadata.path === 'string' && normalize(metadata.path) === normalize(directory);
}

export async function loadGoalProjects(machineId: string, readVersion?: string) {
    return z.object({ success: z.literal(true), projects: z.array(GoalProjectSchema).max(1000) }).parse(await projectGoalRequest(machineId, 'goalProjects', {}, readVersion)).projects;
}
export async function loadProjectGoalBoard(machineId: string, featurePath: string, readVersion?: string) {
    const result = z.object({ success: z.literal(true), snapshot: GoalBoardSnapshotSchema, sessions: z.record(z.string(), z.array(GoalTaskSessionSchema).max(1000)) }).parse(await projectGoalRequest(machineId, 'goalProjectRead', { featurePath }, readVersion));
    if (result.snapshot.featurePath !== featurePath) throw new Error('Project returned a different feature');
    return result;
}
export async function launchProjectGoalTask(machineId: string, featurePath: string, task: GoalTask, action: 'chat' | 'execute', requestId: string, agent: 'codex' | 'claude' | 'antigravity') {
    if (isReadOnlyProjectPreview() && (action !== 'chat' || !canCreateProjectConversation())) throw new ProjectGoalLaunchError(t('projectGoals.readOnlyArchive'), true);
    const current = owner();
    const result = isReadOnlyProjectPreview()
        ? await machineStartGoalPreviewChat(machineId, { featurePath, taskId: task.id, requestId, agent })
        : await machineStartGoalTask(machineId, { featurePath, taskId: task.id, action, requestId, agent });
    if (owner() !== current) throw new Error('Project launch account changed');
    if (result.type !== 'success') throw new ProjectGoalLaunchError(result.type === 'error' ? result.errorMessage : 'Task directory is unavailable', result.type === 'error' && 'notDispatched' in result && result.notDispatched === true);
    return result.sessionId;
}
const fileResponse = z.object({ success: z.literal(true), content: z.string().max(90 * 1024), size: z.number().int().nonnegative().max(50 * 1024 * 1024), revision: z.string().max(200), offset: z.number().int().nonnegative() });
const historyCursor = z.object({ sessionId: z.string(), updatedAt: z.number() });
export type ProjectHistoryCursor = z.infer<typeof historyCursor>;
export type ProjectHistoryCandidate = z.infer<typeof GoalTaskSessionSchema> & { featurePath?: string; taskId?: string };
export async function loadProjectTaskHistory(machineId: string, featurePath: string, taskId: string, cursor?: ProjectHistoryCursor, candidates?: ProjectHistoryCandidate[], readVersion?: string) {
    return z.object({ success: z.literal(true), sessions: z.array(GoalTaskSessionSchema).max(25), nextCursor: historyCursor.optional() }).parse(await projectGoalRequest(machineId, 'goalTaskHistory', { featurePath, taskId, cursor, ...(isReadOnlyProjectPreview() ? { candidates: candidates ?? [] } : {}) }, readVersion));
}
export function latestProjectTaskConversation(sessions: z.infer<typeof GoalTaskSessionSchema>[], directory: string) {
    const normalized = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
    return sessions.filter(session => {
        const live = storage.getState().sessions[session.sessionId];
        return !isProjectSessionDeleted(session.sessionId) && !isProjectConversationArchived(session, live) && normalized(session.directory) === normalized(directory);
    })
        .sort((a, b) => b.updatedAt - a.updatedAt || b.sessionId.localeCompare(a.sessionId))[0];
}

/** The main entry resumes a verified Task conversation; only explicit new-chat bypasses history. */
export async function openProjectGoalConversation(machineId: string, featurePath: string, task: GoalTask,
    requestId: string, agent: 'codex' | 'claude' | 'antigravity', knownSessions: z.infer<typeof GoalTaskSessionSchema>[] = [], forceNew = false, historyVersion?: string) {
    const current = owner();
    const directory = task.indexPath.replace(/[\\/][^\\/]+$/, '');
    if (!forceNew) {
        // Known, Task-scoped associations can route immediately. History refresh
        // is independent of navigation; a missing association still fails closed.
        const known = latestProjectTaskConversation(knownSessions, directory);
        if (known) return { session: known, created: false };
        // A failed history read must not silently create a duplicate conversation.
        let cursor: ProjectHistoryCursor | undefined;
        const seen = new Set<string>();
        do {
            const page = await loadProjectTaskHistory(machineId, featurePath, task.id, cursor, undefined, historyVersion);
            if (owner() !== current) throw new Error('Project conversation account changed');
            const latest = latestProjectTaskConversation(page.sessions, directory);
            if (latest) return { session: latest, created: false };
            cursor = page.nextCursor;
            if (cursor) {
                const key = JSON.stringify(cursor);
                if (seen.has(key) || seen.size >= 800) throw new Error('Task history pagination did not advance');
                seen.add(key);
            }
        } while (cursor);
    }
    if (owner() !== current) throw new Error('Project conversation account changed');
    const sessionId = await launchProjectGoalTask(machineId, featurePath, task, 'chat', requestId, agent);
    return { session: { sessionId, directory, title: task.title, updatedAt: Date.now(), executed: false }, created: true };
}
const mediaMime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
export function projectTaskFiles(machineId: string, featurePath: string, task: GoalTask): FileWorkspaceBinding {
    return projectArchiveFiles(machineId, featurePath, task.indexPath.replace(/[\\/][^\\/]+$/, ''), task.id);
}
export function projectScopeFiles(machineId: string, scopePath: string): FileWorkspaceBinding {
    return projectArchiveFiles(machineId, scopePath, scopePath);
}
export function projectFeatureFiles(machineId: string, featurePath: string): FileWorkspaceBinding {
    return projectArchiveFiles(machineId, featurePath, featurePath, undefined, true);
}
export function projectSavedFileBinding(machineId: string, scopePath: string, rootPath: string, taskId?: string): FileWorkspaceBinding {
    return { ...projectArchiveFiles(machineId, scopePath, rootPath, taskId), readOnly: true };
}
function projectArchiveFiles(machineId: string, featurePath: string, root: string, taskId?: string, featureReadOnly = false): FileWorkspaceBinding {
    const input = { featurePath, ...(taskId ? { taskId } : {}) };
    const prefix = featureReadOnly ? 'goalFeature' : taskId ? 'goalTask' : 'goalScope';
    const readBytes = async (path: string, signal?: AbortSignal) => {
        let offset = 0, revision: string | undefined, bytes: Uint8Array | undefined, transferId: string | undefined;
        // React Native's AbortSignal lacks throwIfAborted; use its supported aborted flag.
        // This is a finite file transfer, driven by byte offsets, not a task/status polling loop.
        do {
            if (signal?.aborted) throw signal.reason !== undefined ? signal.reason : new Error('File read aborted');
            const result = fileResponse.extend({ transferId: z.string() }).parse(await projectGoalRequest(machineId, `${prefix}ReadFile`, { ...input, path, offset, revision, transferId }));
            if (signal?.aborted) throw signal.reason !== undefined ? signal.reason : new Error('File read aborted');
            if (result.offset !== offset || (revision && result.revision !== revision)) throw new Error('File changed during transfer');
            if (!bytes) bytes = new Uint8Array(result.size);
            const chunk = Uint8Array.from(atob(result.content), char => char.charCodeAt(0));
            if (offset + chunk.length > bytes.length || (!chunk.length && offset < bytes.length)) throw new Error('Incomplete file transfer');
            bytes.set(chunk, offset); offset += chunk.length; revision = result.revision; transferId = result.transferId;
        } while (offset < bytes.length);
        const hash = await projectFileHash(bytes);
        return { bytes, hash, fileRevision: revision };
    };
    return {
        // The provider already includes account, machine and canonical root in
        // its tuple. Avoid nested JSON here: MMKV rejects escaped backslashes.
        root, machineId, scope: `${isReadOnlyProjectPreview() ? 'goal-preview-readonly' : 'goal-task'}:${featureReadOnly ? 'feature' : taskId ?? 'scope'}`, readOnly: featureReadOnly || isReadOnlyProjectPreview(),
        readBytes: async (path, signal) => (await readBytes(path, signal)).bytes,
        readText: async (path, signal) => {
            const { bytes, hash, fileRevision } = await readBytes(path, signal);
            const mime = mediaMime[path.split('.').pop()?.toLowerCase() ?? ''];
            if (mime) return { content: '', hash, fileRevision, media: { bytes, mime } };
            if (bytes.length > 2 * 1024 * 1024) throw new Error('File is too large for the text editor');
            if (bytes.includes(0)) throw new Error('Binary file cannot be opened as text');
            return { content: new TextDecoder('utf-8', { fatal: true }).decode(bytes), hash, fileRevision };
        },
        writeText: async (path, content, expectedHash) => {
            if (featureReadOnly) throw new Error(t('projectGoals.readOnlyArchive'));
            let binary = ''; for (const byte of new TextEncoder().encode(content)) binary += String.fromCharCode(byte);
            const result = z.object({ success: z.literal(true), hash: z.string(), revision: z.string() }).parse(await projectGoalRequest(machineId, `${prefix}WriteFile`, { ...input, path, content: btoa(binary), expectedHash }));
            return { hash: result.hash, fileRevision: result.revision };
        },
    };
}
export function taskApproval(task: GoalTask): 'accepted' | 'changed' | 'unreviewed' | 'noDeliverables' {
    const outputs = task.artifacts.filter(artifact => artifact.relation === 'output');
    // Only explicit confirmation receipts for actual final outputs count.
    // Task execution and the presence of acceptance criteria are independent.
    if (!outputs.some(artifact => artifact.available)) return 'noDeliverables';
    if (outputs.every(artifact => artifact.available && (artifact.approval?.status === 'accepted' || !!goalOutputRecognition(task, artifact)))) return 'accepted';
    if (outputs.some(artifact => artifact.approval?.status === 'changed')) return 'changed';
    return 'unreviewed';
}
export function taskCanExecute(task: GoalTask) { return task.execution?.state === 'never'; }
export type ProjectBoardData = { snapshot: GoalBoardSnapshot; sessions: Record<string, z.infer<typeof GoalTaskSessionSchema>[]> };

export async function loadProjectScope(machineId: string, scopePath: string, revision?: string) {
    const response = z.object({ success: z.literal(true), overview: GoalScopeOverviewSchema }).parse(await projectGoalRequest(machineId, 'goalScopeRead', { scopePath }, revision));
    if (response.overview.scopePath !== scopePath) throw new Error('Project returned a different scope');
    return response.overview;
}
export async function loadProjectScopeHistory(machineId: string, scopePath: string) {
    const response = z.object({ success: z.literal(true), sessions: z.array(GoalTaskSessionSchema).max(25) }).parse(await projectGoalRequest(machineId, 'goalScopeHistory', { scopePath }));
    return response.sessions.filter(session => {
        const live = storage.getState().sessions[session.sessionId];
        return !isProjectSessionDeleted(session.sessionId) && !isProjectConversationArchived(session, live) && session.directory === scopePath;
    });
}

export async function loadGoalArchiveState(machineId: string, readVersion?: string): Promise<GoalArchiveStateResponse> {
    if (isReadOnlyProjectPreview()) return { success: true, archived: [], trashed: [] };
    try {
        return GoalArchiveStateResponseSchema.parse(await projectGoalRequest(machineId, 'goalArchiveState', {}, readVersion));
    } catch (error) {
        if (error instanceof Error && error.message === t('projectGoals.unsupported')) {
            return { success: true, archived: [], trashed: [] };
        }
        throw error;
    }
}

export async function createGoalItem(machineId: string, input: GoalManageCreateRequest) {
    return GoalManageCreateResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageCreate', input));
}

export async function renameGoalItem(machineId: string, input: GoalManageRenameRequest) {
    return GoalManageRenameResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageRename', input));
}

export async function moveGoalItem(machineId: string, input: GoalManageMoveRequest) {
    return GoalManageMoveResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageMove', input));
}

export async function archiveGoalItem(machineId: string, input: GoalManageArchiveRequest) {
    return GoalManageArchiveResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageArchive', input));
}

export async function trashGoalItem(machineId: string, input: GoalManageTrashRequest) {
    return GoalManageTrashResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageTrash', input));
}

export async function restoreGoalItem(machineId: string, input: GoalManageRestoreRequest) {
    return GoalManageRestoreResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageRestore', input));
}

export async function purgeGoalItem(machineId: string, input: GoalManagePurgeRequest) {
    return GoalManagePurgeResponseSchema.parse(await projectGoalRequest(machineId, 'goalManagePurge', input));
}

export async function emptyGoalTrash(machineId: string) {
    return GoalManageEmptyTrashResponseSchema.parse(await projectGoalRequest(machineId, 'goalManageEmptyTrash', {}));
}

export async function loadGoalAssociationCatalog(
    machineId: string,
    input: { query?: string; projectPath?: string; featurePath?: string; limit?: number; cursor?: string },
) {
    if (isReadOnlyProjectPreview()) {
        return { success: true as const, items: [], revision: '', complete: false, warnings: [] };
    }
    const machine = storage.getState().machines?.[machineId];
    if (!machine?.active || machine.metadata?.goalAssociations !== 1) {
        return { success: true as const, items: [], revision: '', complete: false, warnings: [] };
    }
    const daemonGeneration = machine.daemonState?.startedAt;
    try {
        const response = await projectGoalRequest(machineId, 'goalAssociationCatalog', input);
        const now = storage.getState().machines?.[machineId];
        if (!now?.active || now.metadata?.goalAssociations !== 1 || now.daemonState?.startedAt !== daemonGeneration) {
            return { success: true as const, items: [], revision: '', complete: false, warnings: [] };
        }
        const parsed = GoalAssociationCatalogResponseSchema.parse(response);
        if (!parsed.success) {
            throw new Error(parsed.error);
        }
        return parsed;
    } catch (error) {
        if (error instanceof Error && error.message === t('projectGoals.unsupported')) {
            return { success: true as const, items: [], revision: '', complete: false, warnings: [] };
        }
        throw error;
    }
}
