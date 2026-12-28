/**
 * Scoped instant-draft & lazy first-submission runtime for Goal First workspaces (PC Web + Mobile).
 *
 * Clicking "+ New session in project" / "+ New session" opens a zero-RPC local draft immediately.
 * Only when the user submits their first message does this runtime spawn the chosen agent,
 * hydrate, apply mode settings & cross-platform Goal association, send the first message, and
 * notify listeners to seamlessly enter the live conversation (or update the sidebar if navigated away).
 */
import type { GoalTaskSession } from '@slopus/happy-wire';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import type { NewSessionAgentType } from '@/sync/persistence';
import type { LocalMessageQueueReceipt } from '@/sync/sync';
import { sync } from '@/sync/sync';
import { storage } from '@/sync/storage';
import { machineSpawnNewSession } from '@/sync/ops';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { configureSpawnedSession } from '@/hooks/useSpawnSession';
import { bindGoalSessionAssociation } from '@/sync/goalSessionAssociation';
import { discussionMessage, discussionModeMeta } from '@/sync/discussionMode';
import { resolveMessageModeMeta } from '@/sync/messageMeta';
import { projectCacheKey, projectHistorySchema, readProjectCache, writeProjectCache } from '@/sync/projectWorkspaceCache';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
import { Modal } from '@/modal';
import { t } from '@/text';
import { router } from 'expo-router';
import {
    clearGoalDraftEventListenersForTests,
    emitGoalDraftSessionCreated,
    subscribeGoalDraftScopeReady,
    subscribeGoalDraftSessionCreated,
    type GoalDraftCreatedEvent,
    type GoalDraftTarget,
} from './goalDraftEvents';

function normalizeArchivePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

export { subscribeGoalDraftScopeReady, subscribeGoalDraftSessionCreated };
export type { GoalDraftCreatedEvent, GoalDraftTarget };

export type GoalDraftEditorState = {
    text: string;
    images: AttachmentPreview[];
    discussing: boolean;
    revision: number;
};

export type GoalDraftSubmissionPhase =
    | 'saving'
    | 'spawning'
    | 'hydrating'
    | 'binding'
    | 'sending'
    | 'projecting'
    | 'failed'
    | 'restored';

export type GoalDraftSubmissionFailure =
    | 'spawn'
    | 'cancelled'
    | 'hydrate'
    | 'bind'
    | 'send'
    | 'project'
    | 'interrupted';

export type GoalDraftSubmissionRetry = 'hydrate' | 'bind' | 'send' | 'project';

export type GoalDraftSubmissionSnapshot = {
    scopeKey: string;
    machineId: string;
    target: GoalDraftTarget;
    text: string;
    prompt: string;
    agent: NewSessionAgentType;
    permissionMode?: string | null;
    modelMode?: string | null;
    effortLevel?: string | null;
    fastMode?: boolean;
    discussing?: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string;
    attachments: AttachmentPreview[];
    phase: GoalDraftSubmissionPhase;
    sessionId?: string;
    failure?: GoalDraftSubmissionFailure;
    retry?: GoalDraftSubmissionRetry;
    errorMessage?: string;
};

export type SubmitGoalDraftParams = {
    scopeKey: string;
    machineId: string;
    target: GoalDraftTarget;
    text: string;
    prompt: string;
    agent: NewSessionAgentType;
    permissionMode?: string | null;
    modelMode?: string | null;
    effortLevel?: string | null;
    fastMode?: boolean;
    discussing?: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string;
    images: AttachmentPreview[];
    onReleased?: () => void;
    onAccepted?: () => void;
};

const MAX_DRAFT_SCOPES = 50;
const EMPTY_EDITOR_STATE: GoalDraftEditorState = Object.freeze({
    text: '',
    images: [],
    discussing: false,
    revision: 0,
});

export function currentGoalDraftAccountOwner(): string {
    const account = getRuntimeAccountSelection();
    return JSON.stringify([account?.key ?? null, account?.generation ?? null, account?.serverUrl ?? getServerUrl()]);
}

export function buildGoalDraftScopeKey(machineId: string, target: Pick<GoalDraftTarget, 'featurePath' | 'taskId'>): string {
    return JSON.stringify([
        currentGoalDraftAccountOwner(),
        machineId,
        normalizeArchivePath(target.featurePath),
        target.taskId ?? '',
    ]);
}

type LiveSubmissionRecord = {
    owner: string;
    snapshot: GoalDraftSubmissionSnapshot;
    busy: boolean;
    receipt?: LocalMessageQueueReceipt;
    onAccepted?: () => void;
};

const editorDrafts = new Map<string, GoalDraftEditorState>();
const editorListeners = new Map<string, Set<() => void>>();
const attachmentEpochs = new Map<string, number>();

const submissions = new Map<string, LiveSubmissionRecord>();
const submissionListeners = new Map<string, Set<() => void>>();
let activeAccountOwner: string | null = null;

function ensureAccountOwnerCurrent() {
    const owner = currentGoalDraftAccountOwner();
    if (activeAccountOwner !== null && activeAccountOwner !== owner) {
        editorDrafts.clear();
        attachmentEpochs.clear();
        submissions.clear();
        editorListeners.forEach(listeners => listeners.forEach(l => l()));
        submissionListeners.forEach(listeners => listeners.forEach(l => l()));
    }
    activeAccountOwner = owner;
}

export function getGoalDraftAttachmentEpoch(scopeKey: string): number {
    ensureAccountOwnerCurrent();
    return attachmentEpochs.get(scopeKey) ?? 0;
}

export function invalidateGoalDraftAttachmentEpoch(scopeKey: string): void {
    ensureAccountOwnerCurrent();
    const next = (attachmentEpochs.get(scopeKey) ?? 0) + 1;
    attachmentEpochs.delete(scopeKey);
    attachmentEpochs.set(scopeKey, next);
    pruneMapLru(attachmentEpochs, MAX_DRAFT_SCOPES);
}

function notifySet(map: Map<string, Set<() => void>>, key: string) {
    const listeners = map.get(key);
    if (!listeners) return;
    listeners.forEach(listener => listener());
}

function pruneMapLru<T>(map: Map<string, T>, max: number) {
    while (map.size > max) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
    }
}

export function getGoalDraftEditorState(scopeKey: string): GoalDraftEditorState {
    ensureAccountOwnerCurrent();
    return editorDrafts.get(scopeKey) ?? EMPTY_EDITOR_STATE;
}

export function subscribeGoalDraftEditorState(scopeKey: string, listener: () => void): () => void {
    let set = editorListeners.get(scopeKey);
    if (!set) {
        set = new Set();
        editorListeners.set(scopeKey, set);
    }
    set.add(listener);
    return () => {
        set?.delete(listener);
        if (set && set.size === 0) editorListeners.delete(scopeKey);
    };
}

function updateEditorDraft(scopeKey: string, updater: (prev: GoalDraftEditorState) => GoalDraftEditorState) {
    const prev = editorDrafts.get(scopeKey) ?? EMPTY_EDITOR_STATE;
    const next = updater(prev);
    if (next === prev) return;
    editorDrafts.delete(scopeKey);
    editorDrafts.set(scopeKey, next);
    pruneMapLru(editorDrafts, MAX_DRAFT_SCOPES);
    notifySet(editorListeners, scopeKey);
}

export function setGoalDraftText(scopeKey: string, text: string) {
    updateEditorDraft(scopeKey, prev => (prev.text === text ? prev : { ...prev, text, revision: prev.revision + 1 }));
}

export function setGoalDraftDiscussing(scopeKey: string, discussing: boolean) {
    updateEditorDraft(scopeKey, prev => (prev.discussing === discussing ? prev : { ...prev, discussing }));
}

export function setGoalDraftImages(
    scopeKey: string,
    update: AttachmentPreview[] | ((current: AttachmentPreview[]) => AttachmentPreview[]),
) {
    updateEditorDraft(scopeKey, prev => {
        const nextImages = typeof update === 'function' ? update(prev.images) : update;
        return nextImages === prev.images ? prev : { ...prev, images: nextImages };
    });
}

export function getGoalDraftSubmission(scopeKey: string): GoalDraftSubmissionSnapshot | null {
    ensureAccountOwnerCurrent();
    return submissions.get(scopeKey)?.snapshot ?? null;
}

export function subscribeGoalDraftSubmission(scopeKey: string, listener: () => void): () => void {
    let set = submissionListeners.get(scopeKey);
    if (!set) {
        set = new Set();
        submissionListeners.set(scopeKey, set);
    }
    set.add(listener);
    return () => {
        set?.delete(listener);
        if (set && set.size === 0) submissionListeners.delete(scopeKey);
    };
}

function publishSubmission(scopeKey: string, record: LiveSubmissionRecord | null) {
    if (record) {
        submissions.set(scopeKey, record);
    } else {
        submissions.delete(scopeKey);
    }
    notifySet(submissionListeners, scopeKey);
}

function writeHistoryCacheForTarget(machineId: string, target: GoalDraftTarget, linked: GoalTaskSession) {
    try {
        const cacheKey = target.kind === 'task' && target.taskId
            ? projectCacheKey('history', machineId, target.featurePath, target.taskId)
            : projectCacheKey('history', machineId, target.featurePath);
        const prev = readProjectCache(cacheKey, projectHistorySchema)?.value.sessions ?? [];
        writeProjectCache(cacheKey, {
            sessions: [linked, ...prev.filter(s => s.sessionId !== linked.sessionId)].slice(0, 1000),
        });
    } catch {
        // Cache persistence is best-effort and must never fail session handoff.
    }
}

function buildLinkedGoalSession(sessionId: string, target: GoalDraftTarget, firstText: string): GoalTaskSession {
    const trimmed = firstText.trim().replace(/\s+/g, ' ');
    const fallbackTitle = target.kind === 'task'
        ? (target.taskTitle || target.projectTitle)
        : (target.featureTitle || target.projectTitle);
    return {
        sessionId,
        title: trimmed ? trimmed.slice(0, 120) : fallbackTitle,
        directory: target.directory,
        updatedAt: Date.now(),
        executed: true,
    };
}

function isOwnerCurrent(owner: string): boolean {
    return accountRuntimeCurrent() && currentGoalDraftAccountOwner() === owner;
}

async function runStagesFrom(
    record: LiveSubmissionRecord,
    startStage: GoalDraftSubmissionRetry,
): Promise<boolean> {
    const scopeKey = record.snapshot.scopeKey;
    const { owner } = record;
    const isCurrent = () => isOwnerCurrent(owner) && submissions.get(scopeKey) === record;
    const fail = (failure: GoalDraftSubmissionFailure, retry?: GoalDraftSubmissionRetry, errorMessage?: string) => {
        if (!isCurrent()) return;
        record.snapshot = { ...record.snapshot, phase: 'failed', failure, retry, errorMessage };
        publishSubmission(scopeKey, record);
    };

    const sessionId = record.snapshot.sessionId;
    if (!sessionId) {
        fail('interrupted');
        return false;
    }

    if (startStage === 'hydrate') {
        record.snapshot = { ...record.snapshot, phase: 'hydrating', failure: undefined, retry: undefined, errorMessage: undefined };
        publishSubmission(scopeKey, record);
        const hydrated = await ensureSessionHydratedWithRetry(sessionId, isCurrent).catch(() => false);
        if (!isCurrent()) return false;
        if (!hydrated) {
            fail('hydrate', 'hydrate', t('newSession.sessionHydrationFailed'));
            return false;
        }
    }

    if (startStage === 'hydrate' || startStage === 'bind') {
        record.snapshot = { ...record.snapshot, phase: 'binding', failure: undefined, retry: undefined, errorMessage: undefined };
        publishSubmission(scopeKey, record);
        try {
            configureSpawnedSession(sessionId, {
                permissionMode: record.snapshot.permissionMode,
                modelMode: record.snapshot.modelMode,
                effortLevel: record.snapshot.effortLevel,
                fastMode: record.snapshot.fastMode,
            });
            if (record.snapshot.discussing) {
                const state = storage.getState();
                state.applyLocalSettings({
                    sessionDiscussionModes: { ...state.localSettings.sessionDiscussionModes, [sessionId]: true },
                });
            }
            const { target, machineId } = record.snapshot;
            await bindGoalSessionAssociation(sessionId, machineId, target.directory, {
                kind: target.kind,
                projectPath: target.projectPath,
                featurePath: target.featurePath,
                ...(target.taskId ? { taskId: target.taskId } : {}),
                title: target.kind === 'task'
                    ? (target.taskTitle || target.featureTitle || target.projectTitle)
                    : (target.featureTitle || target.projectTitle),
                projectTitle: target.projectTitle,
                ...(target.featureTitle ? { featureTitle: target.featureTitle } : {}),
            }, isCurrent);
            if (!isCurrent()) return false;
        } catch (err) {
            fail('bind', 'bind', err instanceof Error ? err.message : t('newSession.submissionFailed'));
            return false;
        }
    }

    if (startStage !== 'project') {
        record.snapshot = { ...record.snapshot, phase: 'sending', failure: undefined, retry: undefined, errorMessage: undefined };
        publishSubmission(scopeKey, record);
        try {
            const { snapshot } = record;
            const discussionScope = {
                featurePath: snapshot.target.featurePath,
                ...(snapshot.target.kind === 'task' && snapshot.target.taskId ? { taskId: snapshot.target.taskId } : {}),
            };
            const receipt = await sync.sendMessage(
                sessionId,
                snapshot.discussing ? discussionMessage(snapshot.prompt, discussionScope) : snapshot.prompt,
                {
                    ...(snapshot.discussing ? {
                        displayText: snapshot.text,
                        modeMeta: discussionModeMeta(
                            resolveMessageModeMeta(storage.getState().sessions[sessionId], storage.getState().settings),
                            snapshot.agent,
                        ),
                    } : {}),
                    source: 'new_session',
                    attachments: snapshot.attachments.length ? snapshot.attachments : undefined,
                    isCurrent,
                },
            );
            if (!isCurrent()) return false;
            if (receipt?.type !== 'queued' || receipt.sessionId !== sessionId || !receipt.localIds.length) {
                fail('interrupted');
                return false;
            }
            record.receipt = receipt;
        } catch (err) {
            fail('send', 'send', err instanceof Error ? err.message : t('newSession.submissionFailed'));
            return false;
        }
        try {
            record.onAccepted?.();
        } catch {
            // Cleanup after queue acceptance is best-effort.
        }
    }

    record.snapshot = { ...record.snapshot, phase: 'projecting', failure: undefined, retry: undefined, errorMessage: undefined };
    publishSubmission(scopeKey, record);
    try {
        const projected = await sync.awaitLocalMessageProjection(
            record.receipt!.sessionId,
            record.receipt!.localIds,
            record.receipt!,
        );
        if (!isCurrent()) return false;
        if (!projected) {
            fail('project', 'project');
            return false;
        }
    } catch (err) {
        fail('project', 'project', err instanceof Error ? err.message : t('newSession.submissionFailed'));
        return false;
    }

    if (!isCurrent()) return false;

    const linked = buildLinkedGoalSession(sessionId, record.snapshot.target, record.snapshot.text);
    writeHistoryCacheForTarget(record.snapshot.machineId, record.snapshot.target, linked);

    const event: GoalDraftCreatedEvent = {
        scopeKey,
        machineId: record.snapshot.machineId,
        target: record.snapshot.target,
        session: linked,
    };

    // Clear the completed submission BEFORE firing listeners so re-opening this scope later starts fresh.
    publishSubmission(scopeKey, null);
    emitGoalDraftSessionCreated(event);
    return true;
}

export function canSubmitGoalDraft(snapshot: GoalDraftSubmissionSnapshot | null): boolean {
    if (!snapshot || snapshot.phase === 'restored') return true;
    // Block fresh spawns once a live sessionId already exists on a failed submission
    // (user must Retry, Check session, Restore, or Dismiss to avoid orphaned duplicate sessions).
    return snapshot.phase === 'failed' && !snapshot.sessionId;
}

export async function submitGoalDraft(params: SubmitGoalDraftParams): Promise<boolean> {
    ensureAccountOwnerCurrent();
    const existing = submissions.get(params.scopeKey);
    if (existing && (existing.busy || !canSubmitGoalDraft(existing.snapshot))) {
        return false;
    }
    if (!accountRuntimeCurrent()) return false;
    const owner = currentGoalDraftAccountOwner();

    const record: LiveSubmissionRecord = {
        owner,
        busy: true,
        onAccepted: params.onAccepted,
        snapshot: {
            scopeKey: params.scopeKey,
            machineId: params.machineId,
            target: params.target,
            text: params.text,
            prompt: params.prompt,
            agent: params.agent,
            permissionMode: params.permissionMode,
            modelMode: params.modelMode,
            effortLevel: params.effortLevel,
            fastMode: params.fastMode,
            discussing: params.discussing,
            expectedCodexAccountProfileId: params.expectedCodexAccountProfileId,
            magpieModel: params.magpieModel,
            attachments: params.images.map(image => ({ ...image })),
            phase: 'saving',
        },
    };
    publishSubmission(params.scopeKey, record);

    const isCurrent = () => isOwnerCurrent(owner) && submissions.get(params.scopeKey) === record;

    try {
        params.onReleased?.();
        if (!isCurrent()) return false;

        record.snapshot = { ...record.snapshot, phase: 'spawning' };
        publishSubmission(params.scopeKey, record);

        let approvedNewDirectoryCreation = false;
        let spawnedSessionId: string | undefined;
        for (;;) {
            if (!isCurrent()) return false;
            const result = await machineSpawnNewSession({
                machineId: params.machineId,
                directory: params.target.directory,
                agent: params.agent,
                approvedNewDirectoryCreation,
                expectedCodexAccountProfileId: params.expectedCodexAccountProfileId,
                ...(params.magpieModel ? { magpieModel: params.magpieModel } : {}),
            });
            if (!isCurrent()) return false;

            if (result.type === 'success') {
                spawnedSessionId = result.sessionId;
                break;
            }
            if (result.type === 'error') {
                const code = 'codexAccountErrorCode' in result ? result.codexAccountErrorCode : undefined;
                if (code && ['codex-account-unbound', 'codex-account-unavailable', 'profile-not-found', 'binding-version-conflict'].includes(code)) {
                    const open = await Modal.confirm(
                        t('common.error'),
                        t(code === 'codex-account-unbound' ? 'codexAccounts.launchUnbound' : 'codexAccounts.launchUnavailable'),
                        { cancelText: t('common.cancel'), confirmText: t('codexAccounts.openDeviceEnvironment') },
                    );
                    if (open && isCurrent()) router.push('/settings/device-environment');
                } else {
                    Modal.alert(t('common.error'), result.errorMessage.trim() || t('newSession.submissionFailed'));
                }
                record.snapshot = {
                    ...record.snapshot,
                    phase: 'failed',
                    failure: 'spawn',
                    errorMessage: result.errorMessage.trim() || t('newSession.submissionFailed'),
                };
                publishSubmission(params.scopeKey, record);
                return false;
            }
            if (result.type === 'requestToApproveDirectoryCreation') {
                const approved = await Modal.confirm(
                    t('composeHome.createDirectoryTitle'),
                    t('composeHome.createDirectoryMessage', { path: result.directory }),
                    { cancelText: t('common.cancel'), confirmText: t('common.create') },
                );
                if (!approved || !isCurrent()) {
                    record.snapshot = { ...record.snapshot, phase: 'failed', failure: 'cancelled' };
                    publishSubmission(params.scopeKey, record);
                    return false;
                }
                approvedNewDirectoryCreation = true;
                continue;
            }
            record.snapshot = { ...record.snapshot, phase: 'failed', failure: 'cancelled' };
            publishSubmission(params.scopeKey, record);
            return false;
        }

        record.snapshot = { ...record.snapshot, sessionId: spawnedSessionId };
        publishSubmission(params.scopeKey, record);
        return await runStagesFrom(record, 'hydrate');
    } catch (err) {
        if (isCurrent()) {
            record.snapshot = {
                ...record.snapshot,
                phase: 'failed',
                failure: 'interrupted',
                errorMessage: err instanceof Error ? err.message : t('newSession.submissionFailed'),
            };
            publishSubmission(params.scopeKey, record);
        }
        return false;
    } finally {
        record.busy = false;
    }
}

export async function retryGoalDraftSubmission(scopeKey: string): Promise<boolean> {
    const record = submissions.get(scopeKey);
    if (!record || record.busy || !record.snapshot.retry || !isOwnerCurrent(record.owner)) {
        return false;
    }
    record.busy = true;
    try {
        return await runStagesFrom(record, record.snapshot.retry);
    } finally {
        record.busy = false;
    }
}

export function restoreGoalDraftSubmission(scopeKey: string): string | null {
    const record = submissions.get(scopeKey);
    if (!record || record.busy || !['failed', 'restored'].includes(record.snapshot.phase)) {
        return null;
    }
    const text = record.snapshot.text;
    const currentText = getGoalDraftEditorState(scopeKey).text;
    const restored = currentText && currentText !== text ? `${currentText}\n\n${text}` : text;
    setGoalDraftText(scopeKey, restored);
    setGoalDraftDiscussing(scopeKey, record.snapshot.discussing === true);
    if (record.snapshot.attachments.length > 0) {
        setGoalDraftImages(scopeKey, current => {
            const existingIds = new Set(current.map(img => img.id));
            return [...current, ...record.snapshot.attachments.filter(img => !existingIds.has(img.id))];
        });
    }
    publishSubmission(scopeKey, null);
    return restored;
}

export function dismissGoalDraftSubmission(scopeKey: string): void {
    const record = submissions.get(scopeKey);
    if (!record || record.busy) return;
    publishSubmission(scopeKey, null);
}

/**
 * Mark an already-spawned submission as opened after manual recovery ("查看会话"),
 * updating project history cache and workspace listeners before clearing the draft submission.
 */
export function completeGoalDraftSubmissionManually(
    scopeKey: string,
    expectedSessionId: string,
): GoalDraftCreatedEvent | null {
    const record = submissions.get(scopeKey);
    if (
        !record
        || record.busy
        || record.snapshot.sessionId !== expectedSessionId
        || !isOwnerCurrent(record.owner)
    ) {
        return null;
    }
    const linked = {
        ...buildLinkedGoalSession(expectedSessionId, record.snapshot.target, record.snapshot.text),
        executed: record.snapshot.failure === 'project',
    };
    writeHistoryCacheForTarget(record.snapshot.machineId, record.snapshot.target, linked);
    const event: GoalDraftCreatedEvent = {
        scopeKey,
        machineId: record.snapshot.machineId,
        target: record.snapshot.target,
        session: linked,
    };
    publishSubmission(scopeKey, null);
    emitGoalDraftSessionCreated(event);
    return event;
}

/** Test-only helper to clear in-memory draft and submission state between specs. */
export function resetGoalDraftRuntimeForTests(): void {
    editorDrafts.clear();
    attachmentEpochs.clear();
    submissions.clear();
    editorListeners.clear();
    submissionListeners.clear();
    activeAccountOwner = null;
    clearGoalDraftEventListenersForTests();
}
