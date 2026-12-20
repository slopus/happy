import type { DelegatedTaskSummary, StewardBotAvatar, StewardBotSummary } from '@slopus/happy-wire';
import type { Session } from '@/sync/storageTypes';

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

function normalizePath(value?: string | null): string {
    return (value ?? '').trim().replace(/[\\/]+$/, '');
}

export function isStewardBotSession(session: Session | null | undefined): boolean {
    if (!session?.metadata) return false;
    if (session.metadata.delegatedTask || session.metadata.parentSessionId || session.metadata.application) return false;
    return Boolean(session.metadata.stewardBot) || session.metadata.goalBoard?.stewardBot === true;
}

export function getStewardBotDisplayName(session: Session | null | undefined, fallbackName: string): string {
    const boundName = session?.metadata?.stewardBot?.name?.trim();
    if (boundName) return boundName;
    const summaryText = session?.metadata?.summary?.text?.trim();
    if (summaryText) return summaryText;
    return fallbackName;
}

export function getStewardBotAvatar(session: Session | null | undefined): StewardBotAvatar {
    return session?.metadata?.stewardBot?.avatar ?? 'steward';
}

export function getBotAvatarIonicon(avatar?: StewardBotAvatar): 'paw-outline' | 'shield-checkmark-outline' | 'trash-outline' | 'bug-outline' | 'layers-outline' | 'rocket-outline' {
    switch (avatar) {
        case 'reviewer': return 'shield-checkmark-outline';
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

export function findActiveSessionForBot(
    sessions: Record<string, Session>,
    machineId: string | null | undefined,
    bot: Pick<StewardBotSummary, 'botId' | 'scope' | 'scopePath'>,
): Session | undefined {
    const candidates = Object.values(sessions).filter(session => {
        if (!isStewardBotSession(session)) return false;
        const lifecycle = session.metadata?.lifecycleState;
        if (lifecycle === 'archived' || lifecycle === 'archiveRequested') return false;
        if (machineId && session.metadata?.machineId !== machineId) return false;
        if (bot.scope === 'global') {
            return session.metadata?.stewardBot?.scope === 'global'
                && session.metadata.stewardBot.botId === bot.botId;
        }
        return normalizePath(session.metadata?.goalBoard?.featurePath) === normalizePath(bot.scopePath);
    });
    candidates.sort((a, b) => {
        const aOnline = a.active ? 1 : 0;
        const bOnline = b.active ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
    return candidates[0];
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
