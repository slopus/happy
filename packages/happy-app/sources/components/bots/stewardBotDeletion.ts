import { v4 as uuid } from 'uuid';
import type { StewardBotSummary } from '@slopus/happy-wire';
import type { Machine, Session } from '@/sync/storageTypes';
import {
  sessionArchive,
  sessionKill,
  sessionRequestArchiveMetadata,
  machineDeleteStewardBot,
} from '@/sync/ops';
import { getCurrentLanguage } from '@/text';
import {
  collectBotMatters,
  collectSessionsForBot,
  notifyStewardBotsChanged,
} from './stewardBotUtils';

export interface DeleteStewardBotInput {
  machine: Machine;
  bot: StewardBotSummary;
  sessions: Record<string, Session>;
}

export interface DeleteStewardBotResult {
  archivedSessionIds: string[];
}

interface ChildWorkerReference {
  id: string;
  session?: Session;
  shouldAttemptKill: boolean;
}

const RUNNING_WORKER_STATUSES = new Set(['starting', 'running', 'waiting-for-input']);

function collectChildWorkerReferences(
  roots: Session[],
  sessions: Record<string, Session>,
): ChildWorkerReference[] {
  const workers = new Map<string, ChildWorkerReference>();
  for (const root of roots) {
    const tasks = root.metadata?.delegationV2?.tasks ?? root.metadata?.delegatedTasks ?? [];
    for (const task of tasks) {
      const childSessionId = task.childSessionId;
      if (!childSessionId || childSessionId === root.id) continue;
      const child = sessions[childSessionId];
      if (child?.metadata?.lifecycleState === 'archived') continue;
      const shouldAttemptKill = RUNNING_WORKER_STATUSES.has(task.status)
        || Boolean(child?.active || child?.thinking || child?.presence === 'online');
      const previous = workers.get(childSessionId);
      workers.set(childSessionId, {
        id: childSessionId,
        session: child ?? previous?.session,
        shouldAttemptKill: Boolean(previous?.shouldAttemptKill || shouldAttemptKill),
      });
    }
    for (const candidate of Object.values(sessions)) {
      if (candidate.metadata?.parentSessionId !== root.id) continue;
      if (candidate.metadata.lifecycleState === 'archived') continue;
      const shouldAttemptKill = Boolean(candidate.active || candidate.thinking || candidate.presence === 'online');
      const previous = workers.get(candidate.id);
      workers.set(candidate.id, {
        id: candidate.id,
        session: candidate,
        shouldAttemptKill: Boolean(previous?.shouldAttemptKill || shouldAttemptKill),
      });
    }
  }
  return [...workers.values()];
}

async function stopAndArchiveSession(
  sessionId: string,
  session: Session | undefined,
  sessions: Record<string, Session>,
  shouldAttemptKill: boolean,
): Promise<void> {
  if (session?.metadata && session.metadata.lifecycleState !== 'archiveRequested') {
    await sessionRequestArchiveMetadata(session);
  }
  const hasRunningWork = session ? collectBotMatters(session, sessions).runningCount > 0 : false;
  const killResult = shouldAttemptKill || hasRunningWork
    ? await sessionKill(sessionId)
    : { success: false };
  if (!killResult.success) {
    const archiveResult = await sessionArchive(sessionId);
    if (!archiveResult.success) {
      throw new Error(archiveResult.message || 'Failed to archive Steward Bot thread.');
    }
  }
}

/**
 * Archives every visible thread before removing the local Bot configuration.
 * The server-side conversation history is intentionally retained.
 */
export async function deleteStewardBot({
  machine,
  bot,
  sessions,
}: DeleteStewardBotInput): Promise<DeleteStewardBotResult> {
  if (bot.scope !== 'global') {
    throw new Error('Only global Steward Bots can be deleted here.');
  }
  const threads = collectSessionsForBot(sessions, machine.id, bot, { includeArchiveRequested: true });
  const archivedSessionIds: string[] = [];
  const childWorkers = collectChildWorkerReferences(threads, sessions);
  for (const worker of childWorkers) {
    await stopAndArchiveSession(worker.id, worker.session, sessions, worker.shouldAttemptKill);
    archivedSessionIds.push(worker.id);
  }
  for (const thread of threads) {
    await stopAndArchiveSession(
      thread.id,
      thread,
      sessions,
      thread.active || thread.presence === 'online',
    );
    archivedSessionIds.push(thread.id);
  }

  const result = await machineDeleteStewardBot(machine.id, {
    requestId: uuid(),
    botId: bot.botId,
    language: getCurrentLanguage(),
  });
  if (!result.success) {
    throw new Error(result.error);
  }
  notifyStewardBotsChanged();
  return { archivedSessionIds };
}
