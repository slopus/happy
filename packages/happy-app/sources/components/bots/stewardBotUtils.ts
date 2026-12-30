import type { DelegatedTaskSummary, StewardBotAvatar, StewardBotMascot, StewardBotSummary } from '@slopus/happy-wire';
import type { Machine, Session } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { getDelegatedTaskMetadata } from '@/utils/sessionDelegation';

const stewardBotsChangeListeners = new Set<() => void>();

/** Notify mounted Bot lists (sidebar + hub) after creating or mutating a Steward Bot. */
export function notifyStewardBotsChanged(): void {
    for (const listener of stewardBotsChangeListeners) {
        try {
            listener();
        } catch {
            // Isolate listener errors.
        }
    }
}

export function subscribeStewardBotsChanged(listener: () => void): () => void {
    stewardBotsChangeListeners.add(listener);
    return () => {
        stewardBotsChangeListeners.delete(listener);
    };
}

/** True when an ordinary Paws session can be handed off 1-click to the Global Steward Bot. */
export function canHandoffSessionToStewardBot(
    session: Session | null | undefined,
    machine: Machine | null | undefined,
): boolean {
    if (!session?.metadata) return false;
    if (isStewardBotSession(session)) return false;
    if (session.metadata.delegatedTask || session.metadata.parentSessionId || session.metadata.application) return false;
    if (session.metadata.conversationDeletePlan || session.metadata.conversationSwitch) return false;
    const lifecycle = session.metadata.lifecycleState;
    if (lifecycle === 'archived' || lifecycle === 'archiveRequested') return false;
    if (!machine || !isMachineOnline(machine)) return false;
    if (session.metadata.machineId && machine.id !== session.metadata.machineId) return false;
    return machine.metadata?.stewardBots === 1;
}

export interface StewardBotMatter {
    id: string;
    kind: 'gate' | 'running' | 'done';
    title: string;
    subtitle: string;
    targetSessionId?: string;
    updatedAt: number;
}

export interface StewardBotManagedWorker {
    id: string;
    title: string;
    status: DelegatedTaskSummary['status'];
    agent?: string;
    roleName?: string;
    childSessionId?: string;
    updatedAt: number;
}

export interface ActiveDelegatedBotTask {
    childSessionId: string;
    parentSessionId?: string;
    taskId?: string;
    title: string;
    needsAttention: boolean;
    updatedAt: number;
}

function normalizePath(value?: string | null): string {
    return (value ?? '').trim().replace(/[\\/]+$/, '');
}

export function isStewardBotSession(session: Session | null | undefined): boolean {
    if (!session?.metadata) return false;
    if (session.metadata.delegatedTask || session.metadata.parentSessionId || session.metadata.application) return false;
    return Boolean(session.metadata.stewardBot) || session.metadata.goalBoard?.stewardBot === true;
}

export function isDelegatedStewardBotSession(session: Session | null | undefined): boolean {
    if (!session?.metadata) return false;
    if (session.metadata.application || session.metadata.linkedChildSession === true) return false;
    if (!session.metadata.stewardBot) return false;
    return Boolean(
        session.metadata.delegatedTask
        || session.metadata.stewardBot.delegatedBot === true,
    );
}

export function getStewardBotDisplayName(session: Session | null | undefined, fallbackName: string): string {
    const boundName = session?.metadata?.stewardBot?.name?.trim();
    if (boundName) return boundName;
    const summaryText = session?.metadata?.summary?.text?.trim();
    if (summaryText) return summaryText;
    return fallbackName;
}

export function getStewardBotAvatar(session: Session | null | undefined): StewardBotMascot {
    return session?.metadata?.stewardBot?.mascot ?? session?.metadata?.stewardBot?.avatar ?? 'steward';
}

export function getBotAvatarIonicon(
    avatar?: StewardBotMascot | StewardBotAvatar,
): 'paw-outline' | 'shield-checkmark-outline' | 'color-palette-outline' | 'film-outline' | 'server-outline' | 'compass-outline' | 'book-outline' | 'trash-outline' | 'bug-outline' | 'layers-outline' | 'rocket-outline' {
    switch (avatar) {
        case 'reviewer': return 'shield-checkmark-outline';
        case 'designer': return 'color-palette-outline';
        case 'creator': return 'film-outline';
        case 'ops': return 'server-outline';
        case 'radar': return 'compass-outline';
        case 'secretary': return 'book-outline';
        case 'cleanup': return 'trash-outline';
        case 'bug': return 'bug-outline';
        case 'project': return 'layers-outline';
        case 'release': return 'rocket-outline';
        case 'steward':
        default: return 'paw-outline';
    }
}

export function getStewardBotDriverLabel(flavor?: string | null): string {
    switch (flavor) {
        case 'antigravity': return 'Antigravity (Gemini)';
        case 'codex': return 'Codex';
        case 'claude': return 'Claude';
        case 'gemini': return 'Gemini';
        default: return flavor || 'Antigravity';
    }
}

export function pathBasename(value?: string | null): string {
    const trimmed = normalizePath(value);
    if (!trimmed) return '';
    const parts = trimmed.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? trimmed;
}

export function getBotThreadTitle(
    session: Session | null | undefined,
    fallbackTitle: string,
    overrideTitle?: string | null,
): string {
    const explicit = overrideTitle?.trim() || session?.metadata?.stewardBot?.threadTitle?.trim();
    if (explicit) return explicit;
    const summaryText = session?.metadata?.summary?.text?.trim();
    if (summaryText) return summaryText;
    const boundProjectTitle = session?.metadata?.stewardBot?.goalProject?.title?.trim();
    if (boundProjectTitle) return boundProjectTitle;
    const name = session?.metadata?.name?.trim();
    if (name) return name;
    return fallbackTitle;
}

function stableProjectBotSlug(scopePath: string): string {
    let hash = 2166136261;
    for (let i = 0; i < scopePath.length; i++) {
        hash ^= scopePath.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return `project-${(hash >>> 0).toString(36)}`;
}

export function collectSessionsForBot(
    sessions: Record<string, Session>,
    machineId: string | null | undefined,
    bot: Pick<StewardBotSummary, 'botId' | 'scope' | 'scopePath'>,
    options?: { includeArchiveRequested?: boolean },
): Session[] {
    const candidates = Object.values(sessions).filter(session => {
        if (!isStewardBotSession(session)) return false;
        const lifecycle = session.metadata?.lifecycleState;
        if (lifecycle === 'archived' || (lifecycle === 'archiveRequested' && !options?.includeArchiveRequested)) return false;
        if (machineId && session.metadata?.machineId !== machineId) return false;
        if (bot.scope === 'global') {
            return session.metadata?.stewardBot?.scope === 'global'
                && session.metadata.stewardBot.botId === bot.botId;
        }
        return session.metadata?.goalBoard?.stewardBot === true
            && !session.metadata?.stewardBot
            && normalizePath(session.metadata?.goalBoard?.featurePath) === normalizePath(bot.scopePath);
    });
    candidates.sort((a, b) => {
        const aOnline = a.active ? 1 : 0;
        const bOnline = b.active ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        const delta = (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
        return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });
    return candidates;
}

export function findActiveSessionForBot(
    sessions: Record<string, Session>,
    machineId: string | null | undefined,
    bot: Pick<StewardBotSummary, 'botId' | 'scope' | 'scopePath'>,
): Session | undefined {
    return collectSessionsForBot(sessions, machineId, bot)[0];
}

/**
 * Collect currently active (running / awaiting-decision / waiting-for-input) delegated tasks
 * assigned to a global Steward Bot via `delegate_task(botId=...)`.
 * Keeps completed/idle-sleeping delegated workers out of the Bot's permanent thread list.
 */
export function collectActiveDelegatedTasksForBot(
    sessions: Record<string, Session>,
    machineId: string | null | undefined,
    bot: Pick<StewardBotSummary, 'botId' | 'scope' | 'scopePath'>,
    fallbackTitle?: string,
): ActiveDelegatedBotTask[] {
    if (bot.scope !== 'global') return [];
    const results: ActiveDelegatedBotTask[] = [];

    for (const child of Object.values(sessions)) {
        if (!isDelegatedStewardBotSession(child)) continue;
        const lifecycle = child.metadata?.lifecycleState;
        if (lifecycle === 'archived' || lifecycle === 'archiveRequested') continue;
        if (machineId && child.metadata?.machineId !== machineId) continue;
        const binding = child.metadata?.stewardBot;
        if (!binding || binding.scope !== 'global' || binding.botId !== bot.botId) continue;

        const delegatedTask = getDelegatedTaskMetadata(child.metadata);
        const parentSessionId = delegatedTask?.parentSessionId ?? child.metadata?.parentSessionId;
        const taskId = delegatedTask?.taskId;
        const parent = parentSessionId ? sessions[parentSessionId] : undefined;
        const parentLifecycle = parent?.metadata?.lifecycleState;
        if (parentLifecycle === 'archived' || parentLifecycle === 'archiveRequested') continue;

        const parentTasks = (parent?.metadata?.delegationV2?.tasks ?? parent?.metadata?.delegatedTasks ?? [])
            .filter(item => !parentSessionId || item.parentSessionId === parentSessionId);
        const taskSummary = (taskId ? parentTasks.find(item => item.id === taskId) : undefined)
            ?? parentTasks.find(item => item.childSessionId === child.id);
        const awaitingDecision = Boolean(
            taskSummary
            && parent?.metadata?.delegationGovernanceV1?.tasks?.some(
                gov => (!parentSessionId || gov.parentSessionId === parentSessionId)
                    && gov.taskId === taskSummary.id
                    && gov.awaitingDecision,
            ),
        );
        const isChildOnline = child.active || child.presence === 'online';
        const hasChildRequest = Object.keys(child.agentState?.requests ?? {}).length > 0;

        let isActive = false;
        let needsAttention = false;
        if (taskSummary) {
            const isLiveTask = taskSummary.status === 'starting'
                || taskSummary.status === 'running'
                || taskSummary.status === 'waiting-for-input';
            if (
                taskSummary.status === 'waiting-for-input'
                || awaitingDecision
                || (isLiveTask && isChildOnline && hasChildRequest)
            ) {
                isActive = true;
                needsAttention = true;
            } else if (taskSummary.status === 'starting' || taskSummary.status === 'running') {
                isActive = true;
                needsAttention = false;
            }
        } else if (isChildOnline && hasChildRequest) {
            isActive = true;
            needsAttention = true;
        } else if (isChildOnline && child.thinking) {
            isActive = true;
            needsAttention = false;
        }

        if (!isActive) continue;

        const title = taskSummary?.title?.trim()
            || child.metadata?.summary?.text?.trim()
            || child.metadata?.name?.trim()
            || fallbackTitle
            || child.id.slice(0, 8);
        const updatedAt = Math.max(taskSummary?.updatedAt ?? 0, child.updatedAt ?? child.createdAt ?? 0);

        results.push({
            childSessionId: child.id,
            ...(parentSessionId ? { parentSessionId } : {}),
            ...(taskSummary?.id ?? taskId ? { taskId: taskSummary?.id ?? taskId } : {}),
            title,
            needsAttention,
            updatedAt,
        });
    }

    return results.sort((a, b) => {
        if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
        const delta = b.updatedAt - a.updatedAt;
        return delta !== 0 ? delta : a.childSessionId.localeCompare(b.childSessionId);
    });
}

/** Surface existing project-scoped Steward Bots from /projects directly in the unified Bots sidebar. */
export function collectProjectBotsFromSessions(
    sessions: Record<string, Session>,
    machineId: string | null | undefined,
): StewardBotSummary[] {
    const byScope = new Map<string, { scopePath: string; latest: Session }>();
    for (const session of Object.values(sessions)) {
        if (!isStewardBotSession(session)) continue;
        if (session.metadata?.stewardBot) continue;
        const featurePath = session.metadata?.goalBoard?.featurePath?.trim();
        if (!featurePath || session.metadata?.goalBoard?.stewardBot !== true) continue;
        const lifecycle = session.metadata?.lifecycleState;
        if (lifecycle === 'archived' || lifecycle === 'archiveRequested') continue;
        if (machineId && session.metadata?.machineId !== machineId) continue;
        const key = normalizePath(featurePath);
        if (!key) continue;
        const existing = byScope.get(key);
        const ts = session.updatedAt ?? session.createdAt ?? 0;
        const prevTs = existing ? (existing.latest.updatedAt ?? existing.latest.createdAt ?? 0) : -1;
        if (!existing || ts > prevTs) {
            byScope.set(key, { scopePath: featurePath, latest: session });
        }
    }

    const result: StewardBotSummary[] = [];
    for (const [normPath, { scopePath, latest }] of byScope.entries()) {
        const flavor = latest.metadata?.flavor;
        const defaultAgent = flavor === 'codex' || flavor === 'claude' || flavor === 'antigravity'
            ? flavor
            : 'antigravity';
        result.push({
            botId: stableProjectBotSlug(normPath),
            scope: 'project',
            name: pathBasename(scopePath) || latest.metadata?.name?.trim() || 'Project Bot',
            avatar: 'project',
            templateId: 'multi-model-dev',
            defaultAgent,
            scopePath,
            proactivePush: true,
            initialized: true,
            updatedAt: latest.updatedAt ?? latest.createdAt ?? 0,
        });
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

export function collectAttachableOrdinarySessions(
    sessions: Record<string, Session>,
    excludeSessionId: string,
    machineId?: string | null,
): Session[] {
    return Object.values(sessions)
        .filter(session => {
            if (!session?.metadata || session.id === excludeSessionId) return false;
            if (isStewardBotSession(session)) return false;
            if (session.metadata.delegatedTask || session.metadata.parentSessionId || session.metadata.application) return false;
            const lifecycle = session.metadata.lifecycleState;
            if (lifecycle === 'archived' || lifecycle === 'archiveRequested') return false;
            if (machineId && session.metadata.machineId && session.metadata.machineId !== machineId) return false;
            return true;
        })
        .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
        .slice(0, 40);
}

export function collectBotManagedWorkers(
    botSession: Session | null | undefined,
    sessions: Record<string, Session>,
): StewardBotManagedWorker[] {
    if (!botSession) return [];
    const byKey = new Map<string, StewardBotManagedWorker>();

    const delegated = botSession.metadata?.delegationV2?.tasks ?? botSession.metadata?.delegatedTasks ?? [];
    for (const task of delegated) {
        const key = task.childSessionId || task.id;
        byKey.set(key, {
            id: task.id,
            title: task.title || task.roleName,
            status: task.status,
            agent: task.agent,
            roleName: task.roleName,
            childSessionId: task.childSessionId,
            updatedAt: task.updatedAt,
        });
    }

    for (const candidate of Object.values(sessions)) {
        if (!candidate?.metadata) continue;
        if (candidate.metadata.parentSessionId !== botSession.id) continue;
        if (candidate.metadata.lifecycleState === 'archived' || candidate.metadata.lifecycleState === 'archiveRequested') continue;
        if (byKey.has(candidate.id)) continue;
        const hasPendingRequest = Object.keys(candidate.agentState?.requests ?? {}).length > 0;
        const status: DelegatedTaskSummary['status'] = hasPendingRequest
            ? 'waiting-for-input'
            : candidate.thinking
                ? 'running'
                : candidate.active
                    ? 'running'
                    : 'completed';
        byKey.set(candidate.id, {
            id: candidate.id,
            title: candidate.metadata.summary?.text || candidate.metadata.name || candidate.id.slice(0, 8),
            status,
            agent: candidate.metadata.flavor || undefined,
            childSessionId: candidate.id,
            updatedAt: candidate.updatedAt ?? candidate.createdAt ?? 0,
        });
    }

    const rank = (status: DelegatedTaskSummary['status']): number => {
        if (status === 'waiting-for-input') return 0;
        if (status === 'running' || status === 'starting') return 1;
        if (status === 'failed' || status === 'interrupted') return 2;
        return 3;
    };

    return Array.from(byKey.values()).sort((a, b) => rank(a.status) - rank(b.status) || b.updatedAt - a.updatedAt);
}

export function collectBotMatters(
    botSession: Session | null | undefined,
    sessions: Record<string, Session>,
): {
    matters: StewardBotMatter[];
    pendingCount: number;
    runningCount: number;
} {
    if (!botSession) return { matters: [], pendingCount: 0, runningCount: 0 };

    const matters: StewardBotMatter[] = [];
    const seenIds = new Set<string>();

    // 1. Decision gates awaiting human approval on delegated tasks
    const governanceTasks = botSession.metadata?.delegationGovernanceV1?.tasks ?? [];
    const workers = collectBotManagedWorkers(botSession, sessions);
    const workerByTaskId = new Map(workers.map(w => [w.id, w]));

    for (const gov of governanceTasks) {
        if (!gov.awaitingDecision) continue;
        const worker = workerByTaskId.get(gov.taskId);
        seenIds.add(gov.taskId);
        matters.push({
            id: `gate:${gov.taskId}`,
            kind: 'gate',
            title: worker?.title || gov.gateHeadline || gov.taskId,
            subtitle: gov.gateHeadline || gov.gateReason || 'Decision gate',
            targetSessionId: worker?.childSessionId,
            updatedAt: gov.updatedAt,
        });
    }

    // 2. Pending permission / question requests on the Bot itself
    const botRequests = Object.entries(botSession.agentState?.requests ?? {});
    for (const [reqId, req] of botRequests) {
        matters.push({
            id: `req:${reqId}`,
            kind: 'gate',
            title: req.tool || 'Pending approval',
            subtitle: botSession.metadata?.stewardBot?.name || 'Bot',
            targetSessionId: botSession.id,
            updatedAt: req.createdAt ?? botSession.updatedAt ?? 0,
        });
    }

    // 3. Managed child workers (waiting-for-input -> gate, running/starting -> running, completed -> done)
    for (const worker of workers) {
        if (seenIds.has(worker.id)) continue;
        if (worker.status === 'waiting-for-input') {
            matters.push({
                id: `worker-wait:${worker.id}`,
                kind: 'gate',
                title: worker.title,
                subtitle: [worker.agent, worker.roleName].filter(Boolean).join(' · ') || 'Waiting for input',
                targetSessionId: worker.childSessionId,
                updatedAt: worker.updatedAt,
            });
        } else if (worker.status === 'running' || worker.status === 'starting') {
            matters.push({
                id: `worker-run:${worker.id}`,
                kind: 'running',
                title: worker.title,
                subtitle: [worker.agent, worker.roleName].filter(Boolean).join(' · ') || 'Running',
                targetSessionId: worker.childSessionId,
                updatedAt: worker.updatedAt,
            });
        } else if (worker.status === 'completed') {
            matters.push({
                id: `worker-done:${worker.id}`,
                kind: 'done',
                title: worker.title,
                subtitle: [worker.agent, worker.roleName].filter(Boolean).join(' · ') || 'Completed',
                targetSessionId: worker.childSessionId,
                updatedAt: worker.updatedAt,
            });
        }
    }

    const kindRank = (kind: StewardBotMatter['kind']) => (kind === 'gate' ? 0 : kind === 'running' ? 1 : 2);
    matters.sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || b.updatedAt - a.updatedAt);

    const pendingCount = matters.filter(m => m.kind === 'gate').length;
    const runningCount = matters.filter(m => m.kind === 'running').length;
    return { matters: matters.slice(0, 12), pendingCount, runningCount };
}
