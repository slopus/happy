import { v4 as uuid } from 'uuid';
import {
    GLOBAL_STEWARD_BOT_ID,
    type GoalProject,
    type StewardBotGoalProjectRef,
    type StewardBotHandoffSnapshot,
} from '@slopus/happy-wire';
import { machineLaunchStewardBot } from '@/sync/ops';
import type { Machine, Session } from '@/sync/storageTypes';
import { getCurrentLanguage, t } from '@/text';
import { HappyError } from '@/utils/errors';
import { getSessionName } from '@/utils/sessionUtils';
import { canHandoffSessionToStewardBot, notifyStewardBotsChanged } from './stewardBotUtils';

const GOAL_MATCH_TIMEOUT_MS = 2_500;

function normalizeDir(value: string | undefined | null): string {
    return (value ?? '').trim().replace(/[\\/]+$/, '');
}

/**
 * Match an ordinary session's working directory against known Goal First engineering repos.
 * Supports exact repo matches, subdirectories inside the repo, and sibling git worktrees (`<repo>--<topic>`).
 */
export function matchGoalProjectForDirectory(
    projects: readonly GoalProject[],
    sessionPath: string | undefined | null,
): StewardBotGoalProjectRef | null {
    const normalizedSession = normalizeDir(sessionPath);
    if (!normalizedSession) return null;

    let best: { project: GoalProject; score: number } | null = null;
    for (const project of projects) {
        const repo = normalizeDir(project.engineeringPath);
        if (!repo) continue;
        let score = 0;
        if (normalizedSession === repo) {
            score = repo.length + 10_000;
        } else if (
            normalizedSession.startsWith(`${repo}/`)
            || normalizedSession.startsWith(`${repo}\\`)
        ) {
            score = repo.length + 5_000;
        } else if (normalizedSession.startsWith(`${repo}--`)) {
            score = repo.length + 2_000;
        }
        if (score > 0 && (!best || score > best.score)) {
            best = { project, score };
        }
    }
    if (!best) return null;
    return {
        projectPath: best.project.projectPath,
        title: best.project.title,
        ...(best.project.engineeringPath ? { engineeringPath: best.project.engineeringPath } : {}),
    };
}

async function resolveGoalProjectBestEffort(
    machineId: string,
    sessionPath: string | undefined | null,
): Promise<StewardBotGoalProjectRef | null> {
    if (!normalizeDir(sessionPath)) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const { loadGoalProjects } = await import('@/sync/projectGoals');
        const projects = await Promise.race<GoalProject[] | null>([
            loadGoalProjects(machineId).catch(() => null),
            new Promise<null>(resolve => {
                timer = setTimeout(() => resolve(null), GOAL_MATCH_TIMEOUT_MS);
            }),
        ]);
        if (!projects || projects.length === 0) return null;
        return matchGoalProjectForDirectory(projects, sessionPath);
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export interface HandoffToStewardBotResult {
    sessionId: string;
    handoff?: StewardBotHandoffSnapshot;
    matchedProject: StewardBotGoalProjectRef | null;
}

/**
 * One-click lossless handoff of an ordinary Paws session into a fresh Global Steward Bot thread:
 * - Auto-matches the corresponding `goal-first-ops` project when the workspace matches a known repo/worktree.
 * - Mounts the source session onto Layer 2 (`attachedSessions` + `handoffSourceSessionId`) so the daemon
 *   freezes and verifies a lossless `thread_read` archive on the new Bot session whenever retained.
 */
export async function handoffSessionToStewardBot(
    session: Session,
    machine: Machine | null | undefined,
): Promise<HandoffToStewardBotResult> {
    if (!canHandoffSessionToStewardBot(session, machine) || !machine) {
        throw new HappyError(t('stewardBot.handoffUnavailable'), false);
    }

    const language = getCurrentLanguage();
    const sessionTitle = getSessionName(session);
    const threadTitle = t('stewardBot.handoffThreadTitle', { title: sessionTitle }).slice(0, 200);
    const sessionPath = session.metadata?.path?.trim() || undefined;
    const matchedProject = await resolveGoalProjectBestEffort(machine.id, sessionPath);
    const explicitDirectory = matchedProject?.engineeringPath ? undefined : sessionPath;

    const launchInput = {
        botId: GLOBAL_STEWARD_BOT_ID,
        handoffSourceSessionId: session.id,
        attachedSessions: [{ sessionId: session.id, title: sessionTitle.slice(0, 256) }],
        threadTitle,
        language,
        ...(matchedProject ? { goalProject: matchedProject } : {}),
    };

    let res = await machineLaunchStewardBot(machine.id, {
        ...launchInput,
        requestId: uuid(),
        ...(explicitDirectory ? { directory: explicitDirectory } : {}),
    });

    // If the ordinary session ran inside a now-deleted temporary worktree, retry once without explicit directory.
    if (!res.success && explicitDirectory && /working directory/i.test(res.error)) {
        res = await machineLaunchStewardBot(machine.id, {
            ...launchInput,
            requestId: uuid(),
        });
    }

    if (!res.success) {
        throw new HappyError(res.error || t('stewardBot.handoffFailed'), false);
    }

    notifyStewardBotsChanged();
    return {
        sessionId: res.sessionId,
        ...(res.handoff ? { handoff: res.handoff } : {}),
        matchedProject,
    };
}
