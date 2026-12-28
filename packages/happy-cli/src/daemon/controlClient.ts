/**
 * HTTP client helpers for daemon communication
 * Used by CLI commands to interact with running daemon
 */

import { randomUUID } from 'node:crypto';
import { logger } from '@/ui/logger';
import { clearDaemonState, readCredentials, readDaemonState } from '@/persistence';
import { Metadata } from '@/api/types';
import { configuration } from '@/configuration';
import type { CodexEffort } from '@/modules/common/registerCommonHandlers';
import {
  DelegationBatchRequestSchema,
  DelegationBatchResponseSchema,
  DelegationRequestSchema,
  DelegationResponseSchema,
  ListLinkedSessionsResponseSchema,
  PrWatchActionResponseSchema,
  PrWatchMcpRequestSchema,
  WorkflowMcpRequestSchema,
  WorkflowMcpResponseSchema,
  SessionMailActivityRequestSchema,
  SessionMailKeepOpenRequestSchema,
  SessionMailKeepOpenResponseSchema,
  SessionMailListRequestSchema,
  SessionMailReportDoneRequestSchema,
  SessionMailReportMilestoneRequestSchema,
  SessionMailSendRequestSchema,
  SessionMailSendResponseSchema,
  SessionTurnCompletedNotificationSchema,
  SessionTurnFailedNotificationSchema,
  type DelegationAction,
  type DelegationBatchRequest,
  type DelegationBatchResponse,
  type DelegationResponse,
  type ListLinkedSessionsResponse,
  type PrWatchActionResponse,
  type PrWatchMcpRequest,
  type WorkflowMcpRequest,
  type WorkflowMcpResponse,
  type SessionMailActivityRequest,
  type SessionMailKeepOpenResponse,
  type SessionMailReportDoneRequest,
  type SessionMailReportMilestoneRequest,
  type SessionMailSendRequest,
  type SessionMailSendResponse,
  type SessionTurnCompletedNotification,
  type SessionTurnFailedNotification,
} from '@slopus/happy-wire';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { motionContextControlProof, motionContextToolError, type MotionProjectLocalRequest, type MotionProjectActivity } from '@/modules/motionWorkbench/contextTools';
import { projectCanvasControlProof } from './projectCanvasLocal';
import { sessionMailControlProof } from './sessionMailbox/auth';
import { sessionAutoResumeControlProof } from './sessionAutoResume';
import { canvasToolError, type ProjectCanvasLocalRequest } from '@/modules/goalBoard/projectCanvasTools';
import { scheduledTaskControlProof } from './scheduledTasks/mcpControlHandler';
import { scheduledTaskToolError, type ScheduledTaskMcpLocalRequest } from './scheduledTasks/mcpTools';
import { SCHEDULED_ATTESTATION_ENV } from './scheduledTasks/attestation';

export type SpawnDaemonSessionOptions = {
  directory: string;
  sessionId?: string;
  agent?: 'claude' | 'codex' | 'gemini' | 'opencode' | 'antigravity' | 'openclaw';
  model?: string;
  effort?: CodexEffort;
  environmentVariables?: Record<string, string>;
  resumeClaudeSessionId?: string;
  resumeCodexThreadId?: string;
};

async function daemonPost(path: string, body?: any, requestTimeout?: number, authorization?: string): Promise<{ error?: string } | any> {
  const state = await readDaemonState();
  if (!state?.httpPort) {
    const errorMessage = 'No daemon running, no state file found';
    logger.debug(`[CONTROL CLIENT] ${errorMessage}`);
    return {
      error: errorMessage
    };
  }

  try {
    process.kill(state.pid, 0);
  } catch (error) {
    const errorMessage = 'Daemon is not running, file is stale';
    logger.debug(`[CONTROL CLIENT] ${errorMessage}`);
    return {
      error: errorMessage
    };
  }

  try {
    const timeout = requestTimeout ?? (process.env.HAPPY_DAEMON_HTTP_TIMEOUT ? parseInt(process.env.HAPPY_DAEMON_HTTP_TIMEOUT) : 10_000);
    const response = await fetch(`http://127.0.0.1:${state.httpPort}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(body || {}),
      // Mostly increased for stress test
      signal: AbortSignal.timeout(timeout)
    });
    
    if (!response.ok) {
      let bodyError: string | undefined;
      try {
        const parsed = await response.json();
        if (parsed && typeof parsed === 'object' && typeof (parsed as { error?: unknown }).error === 'string' && (parsed as { error: string }).error.trim()) {
          bodyError = (parsed as { error: string }).error.trim();
        }
      } catch { /* non-JSON error body */ }
      const errorMessage = bodyError || `Request failed: ${path}, HTTP ${response.status}`;
      logger.debug(`[CONTROL CLIENT] ${errorMessage}`);
      return {
        error: errorMessage
      };
    }
    
    return await response.json();
  } catch (error) {
    const errorMessage = `Request failed: ${path}, ${error instanceof Error ? error.message : 'Unknown error'}`;
    logger.debug(`[CONTROL CLIENT] ${errorMessage}`);
    return {
      error: errorMessage
    }
  }
}

export async function callDaemonProjectCanvas(request: ProjectCanvasLocalRequest) {
  const credentials = await readCredentials();
  if (!credentials) return canvasToolError(new Error('Sign in to the local Paws account first'));
  const result = await daemonPost('/project-canvas', request, 120_000, 'PawsCanvas ' + projectCanvasControlProof(credentials.token));
  const parsed = CallToolResultSchema.safeParse(result);
  return parsed.success ? parsed.data : canvasToolError(new Error(result?.error || 'Project canvas daemon is unavailable'));
}

export async function callDaemonMotionProjectContext(request: MotionProjectLocalRequest) {
  const credentials = await readCredentials();
  if (!credentials) return motionContextToolError(new Error('Sign in to the local Paws account first'));
  const result = await daemonPost('/motion-project-context', request, 90_000, 'PawsMotion ' + motionContextControlProof(credentials.token));
  const parsed = CallToolResultSchema.safeParse(result);
  return parsed.success ? parsed.data : motionContextToolError(new Error(result?.error || 'Update the local Paws daemon to read film context'));
}

export async function notifyDaemonMotionActivity(request: MotionProjectActivity): Promise<void> {
  const credentials = await readCredentials();
  if (!credentials) return;
  const result = await daemonPost('/motion-project-activity', request, 10_000, 'PawsMotion ' + motionContextControlProof(credentials.token));
  if (result?.updated !== true) throw new Error('Film task activity was not acknowledged');
}

export async function callDaemonScheduledTasksMcp(request: ScheduledTaskMcpLocalRequest, sessionControlProof?: string) {
  let proof = sessionControlProof;
  if (!proof) {
    const credentials = await readCredentials();
    if (!credentials) return scheduledTaskToolError(new Error('Sign in to the local Paws account first'));
    proof = scheduledTaskControlProof(credentials.token);
  }
  const result = await daemonPost('/scheduled-tasks-mcp', request, 30_000, 'PawsSchedule ' + proof);
  const parsed = CallToolResultSchema.safeParse(result);
  return parsed.success ? parsed.data : scheduledTaskToolError(new Error(result?.error || 'Scheduled task daemon is unavailable'));
}

const SESSION_STARTED_RETRY_TIMEOUT_MS = 3000;
const SESSION_STARTED_RETRY_INTERVAL_MS = 100;
const WORKER_INSTANCE_ID = randomUUID();
const WORKER_ATTESTATION_TOKEN = process.env[SCHEDULED_ATTESTATION_ENV] || undefined;
delete process.env[SCHEDULED_ATTESTATION_ENV];

export function getWorkerInstanceId(): string {
  return WORKER_INSTANCE_ID;
}

export async function notifyDaemonSessionStarted(
  sessionId: string,
  metadata: Metadata,
  encryption?: {
    encryptionKey: string;
    encryptionVariant: 'legacy' | 'dataKey';
    seq: number;
    metadataVersion: number;
    agentStateVersion: number;
  },
  scheduledRuntime?: {
    perTurnPermissions: 1;
    sandboxEnabled: boolean;
    metadataSynced?: boolean;
    startupError?: string;
    controlProof?: string;
  },
  independentSelection?: import('./independentSelection').SelectionReceipt,
): Promise<{ error?: string } | any> {
  // Retry briefly — ensureDaemonRunning already waits for readiness, but we may
  // race a daemon that is mid-restart (version upgrade, crash recovery). Without
  // this, the session's encryption data never reaches the daemon and the mobile
  // app's resume-happy-session RPC fails with "not tracked by this daemon".
  const payload = {
    sessionId,
    metadata,
    encryption,
    ...(independentSelection ? { independentSelection } : {}),
    ...(scheduledRuntime ? {
      scheduledRuntime: {
        perTurnPermissions: scheduledRuntime.perTurnPermissions,
        instanceId: WORKER_INSTANCE_ID,
        sandboxEnabled: scheduledRuntime.sandboxEnabled,
        ...(scheduledRuntime.metadataSynced !== undefined ? { metadataSynced: scheduledRuntime.metadataSynced } : {}),
        ...(scheduledRuntime.startupError ? { startupError: scheduledRuntime.startupError.slice(0, 500) } : {}),
        ...(WORKER_ATTESTATION_TOKEN ? { attestationToken: WORKER_ATTESTATION_TOKEN } : {}),
        ...(scheduledRuntime.controlProof ? { controlProof: scheduledRuntime.controlProof } : {}),
      },
    } : {}),
  };
  const deadline = Date.now() + SESSION_STARTED_RETRY_TIMEOUT_MS;
  let result: { error?: string } | any;

  while (true) {
    result = await daemonPost('/session-started', payload);
    if (!result?.error) {
      return result;
    }
    if (Date.now() >= deadline) {
      return result;
    }
    await new Promise(resolve => setTimeout(resolve, SESSION_STARTED_RETRY_INTERVAL_MS));
  }
}

/** Single explicit inventory read; older daemons fail closed instead of returning an empty list. */
export async function readArtifactWorkerInventory(): Promise<import('@/modules/artifacts/store').ArtifactWorker[]> {
  const result = await daemonPost('/artifact-worker-inventory');
  if (result?.protocol !== 1 || !Array.isArray(result.workers)) throw new Error('Artifact inventory unavailable');
  return result.workers;
}

export async function listDaemonSessions(): Promise<any[]> {
  const result = await daemonPost('/list');
  return result.children || [];
}

export async function stopDaemonSession(sessionId: string): Promise<boolean> {
  const result = await daemonPost('/stop-session', { sessionId });
  return result.success || false;
}

export async function spawnDaemonSession(
  optionsOrDirectory: SpawnDaemonSessionOptions | string,
  sessionId?: string,
): Promise<any> {
  const body = typeof optionsOrDirectory === 'string'
    ? { directory: optionsOrDirectory, sessionId }
    : optionsOrDirectory;
  const result = await daemonPost('/spawn-session', body);
  return result;
}

export async function stopDaemonHttp(): Promise<void> {
  await daemonPost('/stop');
}

/**
 * The version check is still quite naive.
 * For instance we are not handling the case where we upgraded happy,
 * the daemon is still running, and it recieves a new message to spawn a new session.
 * This is a tough case - we need to somehow figure out to restart ourselves,
 * yet still handle the original request.
 * 
 * Options:
 * 1. Periodically check during the health checks whether our version is the same as CLIs version. If not - restart.
 * 2. Wait for a command from the machine session, or any other signal to
 * check for version & restart.
 *   a. Handle the request first
 *   b. Let the request fail, restart and rely on the client retrying the request
 * 
 * I like option 1 a little better.
 * Maybe we can ... wait for it ... have another daemon to make sure 
 * our daemon is always alive and running the latest version.
 * 
 * That seems like an overkill and yet another process to manage - lets not do this :D
 * 
 * TODO: This function should return a state object with
 * clear state - if it is running / or errored out or something else.
 * Not just a boolean.
 * 
 * We can destructure the response on the caller for richer output.
 * For instance when running `happy daemon status` we can show more information.
 */
export async function checkIfDaemonRunningAndCleanupStaleState(): Promise<boolean> {
  const state = await readDaemonState();
  if (!state) {
    return false;
  }

  // Check if the PID is alive
  try {
    process.kill(state.pid, 0);
  } catch {
    logger.debug('[DAEMON RUN] Daemon PID not running, cleaning up state');
    await cleanupDaemonState();
    return false;
  }

  // PID is alive, but on Windows PIDs get reused after reboot.
  // Verify it's actually our daemon by HTTP pinging its control server.
  if (state.httpPort) {
    try {
      const response = await fetch(`http://127.0.0.1:${state.httpPort}/list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(2000)
      });
      if (response.ok) {
        return true;
      }
    } catch {
      // A timeout only proves that the control server is temporarily unavailable;
      // it does not prove that the live PID belongs to a stale process. Clearing
      // daemon.state.json here also clears the ownership lock, which lets a child
      // session start a competing daemon and report its webhook to the wrong
      // parent. Keep the live daemon authoritative and let normal control calls
      // retry/fail without destroying ownership.
      logger.debug(`[DAEMON RUN] PID ${state.pid} is alive but HTTP health check failed on port ${state.httpPort}; preserving daemon state and ownership`);
      return true;
    }
  }

  return true;
}

/**
 * Check if the running daemon version matches the current CLI version.
 * This should work from both the daemon itself & a new CLI process.
 * Works via the daemon.state.json file.
 * 
 * @returns true if versions match, false if versions differ or no daemon running
 */
export async function isDaemonRunningCurrentlyInstalledHappyVersion(): Promise<boolean> {
  logger.debug('[DAEMON CONTROL] Checking if daemon is running same version');
  const runningDaemon = await checkIfDaemonRunningAndCleanupStaleState();
  if (!runningDaemon) {
    logger.debug('[DAEMON CONTROL] No daemon running, returning false');
    return false;
  }

  const state = await readDaemonState();
  if (!state) {
    logger.debug('[DAEMON CONTROL] No daemon state found, returning false');
    return false;
  }
  
  // Compare the running daemon's recorded version against THIS CLI invocation's
  // bundled version. Both are read from the same source of truth: the `version`
  // field baked into `dist/` at build time via `import packageJson from '../package.json'`.
  //
  // Previously we read `package.json` fresh from disk on every check, but that
  // produced infinite restart loops (#1107) when `package.json.version` diverged
  // from the bundled version — e.g. when `happy-coder@0.13.1` was published as
  // a deprecation stub that bumped the manifest without rebuilding `dist/`.
  // The daemon would write its bundled version (0.13.0), read 0.13.1 from disk,
  // detect a mismatch, self-restart, and the new daemon would repeat the cycle.
  //
  // Using `configuration.currentCliVersion` instead guarantees the writer and
  // reader agree whenever they're executing the same `dist/` bundle, and still
  // correctly detects real npm upgrades (the new bundle has a new baked version).
  const currentCliVersion = configuration.currentCliVersion;
  logger.debug(`[DAEMON CONTROL] Current CLI version: ${currentCliVersion}, Daemon started with version: ${state.startedWithCliVersion}`);
  return currentCliVersion === state.startedWithCliVersion;
}

export async function cleanupDaemonState(): Promise<void> {
  try {
    await clearDaemonState();
    logger.debug('[DAEMON RUN] Daemon state file removed');
  } catch (error) {
    logger.debug('[DAEMON RUN] Error cleaning up daemon metadata', error);
  }
}

export async function stopDaemon() {
  try {
    const state = await readDaemonState();
    if (!state) {
      logger.debug('No daemon state found');
      return;
    }

    logger.debug(`Stopping daemon with PID ${state.pid}`);

    // Try HTTP graceful stop
    try {
      await stopDaemonHttp();

      // Wait for daemon to die
      await waitForProcessDeath(state.pid, 2000);
      logger.debug('Daemon stopped gracefully via HTTP');
      return;
    } catch (error) {
      logger.debug('HTTP stop failed, will force kill', error);
    }

    // Force kill
    try {
      process.kill(state.pid, 'SIGKILL');
      logger.debug('Force killed daemon');
    } catch (error) {
      logger.debug('Daemon already dead');
    }
  } catch (error) {
    logger.debug('Error stopping daemon', error);
  }
}

async function waitForProcessDeath(pid: number, timeout: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      process.kill(pid, 0);
      await new Promise(resolve => setTimeout(resolve, 100));
    } catch {
      return; // Process is dead
    }
  }
  throw new Error('Process did not die within timeout');
}

export async function launchIndependentDaemonSession(parentSessionId: string, task: import('./independentSessions').IndependentTask, context?: import('./independentSessions').IndependentContext) {
  // Older daemons silently strip unknown selectors. Never retry against their unversioned route.
  const result = await daemonPost('/independent-session/v2', { ...task, parentSessionId, context }, 150_000);
  if (result?.error === 'Not Found') {
    return { success: false, title: task.title, error: 'Update the Paws daemon to use model-aware independent sessions. No task was sent.' };
  }
  return result;
}

/** One parent-bound action. Waiting uses the daemon's event waiter, never repeated status reads. */
export async function launchDelegationDaemonSession(
  parentSessionId: string,
  action: DelegationAction,
  context?: import('./independentSessions').DelegationContext,
): Promise<DelegationResponse> {
  const request = DelegationRequestSchema.parse({ ...action, parentSessionId });
  const response = await daemonPost('/delegation', { ...request, ...(context ? { delegationContext: context } : {}) }, 11 * 60_000);
  const parsed = DelegationResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid delegation response from daemon',
    ...('taskId' in request ? { taskId: request.taskId } : {}),
  };
}

export async function callDelegationBatchDaemon(
  parentSessionId: string,
  action: DelegationBatchRequest extends infer R ? (R extends { parentSessionId: string } ? Omit<R, 'parentSessionId'> : never) : never,
  proof?: string,
): Promise<DelegationBatchResponse> {
  const request = DelegationBatchRequestSchema.parse({ ...action, parentSessionId });
  if (!proof) {
    return {
      success: false,
      error: 'Delegation batch session authentication proof is unavailable. Legacy shared-key sessions require a daemon-spawned or reconnected session under the current daemon (or dataKey encryption).',
      ...('batchId' in request ? { batchId: request.batchId } : {}),
    };
  }
  const response = await daemonPost('/delegation-batch', request, 120_000, `PawsBatch ${proof}`);
  const parsed = DelegationBatchResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid delegation batch response from daemon',
    ...('batchId' in request ? { batchId: request.batchId } : {}),
  };
}

async function sessionMailAuthorization(): Promise<string | null> {
  const credentials = await readCredentials();
  return credentials ? 'PawsMail ' + sessionMailControlProof(credentials.token) : null;
}

export async function listLinkedDaemonSessions(sessionId: string): Promise<ListLinkedSessionsResponse> {
  const request = SessionMailListRequestSchema.parse({ sessionId });
  const authorization = await sessionMailAuthorization();
  if (!authorization) {
    return { success: false, sessionId, error: 'Sign in to the local Paws account first' };
  }
  const response = await daemonPost('/session-mail/list', request, 15_000, authorization);
  const parsed = ListLinkedSessionsResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    sessionId,
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid linked sessions response from daemon',
  };
}

export async function sendDaemonSessionMessage(raw: SessionMailSendRequest): Promise<SessionMailSendResponse> {
  const request = SessionMailSendRequestSchema.parse(raw);
  const authorization = await sessionMailAuthorization();
  if (!authorization) {
    return { success: false, delivered: false, toSessionId: request.toSessionId, reason: 'delivery_failed', error: 'Sign in to the local Paws account first' };
  }
  const response = await daemonPost('/session-mail/send', request, 30_000, authorization);
  const parsed = SessionMailSendResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    delivered: false,
    toSessionId: request.toSessionId,
    reason: 'delivery_failed',
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid session mail response from daemon',
  };
}

export async function reportDaemonTaskDone(raw: SessionMailReportDoneRequest): Promise<SessionMailSendResponse> {
  const request = SessionMailReportDoneRequestSchema.parse(raw);
  const authorization = await sessionMailAuthorization();
  if (!authorization) {
    return { success: false, delivered: false, reason: 'delivery_failed', error: 'Sign in to the local Paws account first' };
  }
  const response = await daemonPost('/session-mail/report-done', request, 30_000, authorization);
  const parsed = SessionMailSendResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    delivered: false,
    reason: 'delivery_failed',
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid task completion response from daemon',
  };
}

export async function reportDaemonBotMilestone(raw: SessionMailReportMilestoneRequest): Promise<SessionMailSendResponse> {
  const request = SessionMailReportMilestoneRequestSchema.parse(raw);
  const authorization = await sessionMailAuthorization();
  if (!authorization) {
    return { success: false, delivered: false, reason: 'delivery_failed', error: 'Sign in to the local Paws account first' };
  }
  const response = await daemonPost('/session-mail/report-milestone', request, 30_000, authorization);
  const parsed = SessionMailSendResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    delivered: false,
    reason: 'delivery_failed',
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid bot milestone response from daemon',
  };
}

export async function setDaemonSessionKeepOpen(sessionId: string, keepOpen: boolean): Promise<SessionMailKeepOpenResponse> {
  const request = SessionMailKeepOpenRequestSchema.parse({ sessionId, keepOpen });
  const authorization = await sessionMailAuthorization();
  if (!authorization) {
    return { success: false, sessionId, error: 'Sign in to the local Paws account first' };
  }
  const response = await daemonPost('/session-mail/keep-open', request, 10_000, authorization);
  const parsed = SessionMailKeepOpenResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    sessionId,
    error: typeof response?.error === 'string' ? response.error.slice(0, 4_000) : 'Invalid keepOpen response from daemon',
  };
}

export async function notifyDaemonSessionMailActivity(raw: SessionMailActivityRequest): Promise<void> {
  try {
    const request = SessionMailActivityRequestSchema.parse(raw);
    const authorization = await sessionMailAuthorization();
    if (!authorization) return;
    await daemonPost('/session-mail/activity', request, 3_000, authorization);
  } catch {
    // Best-effort local activity signal; never interrupt user input delivery.
  }
}

export async function resumeAntigravityViaDaemon(sessionId: string, expectedWorkerPid: number): Promise<void> {
  const credentials = await readCredentials();
  if (!credentials) throw new Error('Paws authentication required');
  const result = await daemonPost('/resume-antigravity', { sessionId, expectedWorkerPid }, 120_000,
    `PawsAutoResume ${sessionAutoResumeControlProof(credentials.token)}`);
  if (result?.type !== 'success' || result.sessionId !== sessionId) {
    throw new Error('The daemon could not restore the original Antigravity session.');
  }
}

export async function notifyDaemonSessionTurnFailed(raw: SessionTurnFailedNotification): Promise<void> {
  try {
    const request = SessionTurnFailedNotificationSchema.parse(raw);
    const credentials = await readCredentials();
    if (!credentials) return;
    await daemonPost(
      '/session-turn-failed',
      request,
      3_000,
      `PawsAutoResume ${sessionAutoResumeControlProof(credentials.token)}`,
    );
  } catch {
    // Best-effort local auto-resume notification; never interfere with worker teardown.
  }
}

export async function notifyDaemonSessionTurnCompleted(raw: SessionTurnCompletedNotification): Promise<void> {
  try {
    const request = SessionTurnCompletedNotificationSchema.parse(raw);
    const credentials = await readCredentials();
    if (!credentials) return;
    await daemonPost(
      '/session-turn-completed',
      request,
      3_000,
      `PawsAutoResume ${sessionAutoResumeControlProof(credentials.token)}`,
    );
  } catch {
    // Best-effort local completion signal; never block turn completion.
  }
}

export async function callDaemonPrWatch(raw: PrWatchMcpRequest, proof?: string): Promise<PrWatchActionResponse> {
  const request = PrWatchMcpRequestSchema.parse(raw);
  if (!proof) {
    return {
      success: false,
      error: 'PR Watch session authentication proof is unavailable. Legacy sessions require a daemon-spawned or reconnected session (or dataKey encryption).',
    };
  }
  const response = await daemonPost(
    '/pr-watch',
    request,
    35_000,
    `PawsPrWatch ${proof}`,
  );
  const parsed = PrWatchActionResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    error: typeof response?.error === 'string' ? response.error.slice(0, 400) : 'PR Watch daemon is unavailable',
  };
}

export async function callDaemonWorkflow(raw: WorkflowMcpRequest, proof?: string): Promise<WorkflowMcpResponse> {
  const request = WorkflowMcpRequestSchema.parse(raw);
  if (!proof) {
    return {
      success: false,
      error: 'Workflow session authentication proof is unavailable. Legacy sessions require a daemon-spawned or reconnected session (or dataKey encryption).',
    };
  }
  const response = await daemonPost(
    '/workflow-run',
    request,
    35_000,
    `PawsWorkflow ${proof}`,
  );
  const parsed = WorkflowMcpResponseSchema.safeParse(response);
  if (parsed.success) return parsed.data;
  return {
    success: false,
    error: typeof response?.error === 'string' ? response.error.slice(0, 400) : 'Workflow daemon is unavailable',
  };
}
