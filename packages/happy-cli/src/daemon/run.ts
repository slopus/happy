import { createConversationSessionLauncher, assertConversationLaunchIdle, type ConversationNativeCandidate, type ConversationLaunchSnapshot } from './conversationSessionLaunch';
import { createDaemonConversationSubmissionRuntime } from './conversationSubmissionRuntime';
import { ConversationSubmissionFailure } from './conversationSubmissionController';
import { readNativeConversationCoverage } from './nativeConversationCoverage';
import { verifyNativeProcessGroup, awaitNativeProcessGroupExit } from './nativeProcessGroup';
import { cancelPersistedConversationCandidate } from './cancelPersistedConversationCandidate';
import { retireUnsentConversationCandidate } from './unsentConversationCandidateRetirement';
import { captureNativeProcessTree, awaitNativeProcessTreeExit } from './nativeProcessTree';
import { readUntrackedArchive } from '@/continuation/readUntrackedArchive';
import { readNativeToolResult } from '@/continuation/recoverToolResult';
import { PortableContextStore, PORTABLE_CONTEXT_DIRECTORY_NAME } from '@/continuation/portableContextStore';
import { getProjectPath } from '@/claude/utils/path';
import { readClaudeModelCatalog } from '@/claude/modelCatalog';
import { ExecutionBindingSchema, PortableContextDescriptorSchema } from '@slopus/happy-wire';
import { NativeLaunchPolicyStore, NATIVE_POLICY_ENV, type NativeLaunchPolicy } from './appDelegation/nativeLaunchPolicy';
import { createOwnerNativeSessionHooks } from './appDelegation/ownerNativeSessionHooks';
import { nativeSessionReconnectEnvironment } from './appDelegation/nativeSessionReconnect';
import { verifyClaudeIdentity } from './appDelegation/serviceCapabilities';
import fs from 'fs/promises';
import os from 'os';
import axios from 'axios';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { SpawnOptions } from 'node:child_process';

import { ApiClient } from '@/api/api';
import { TrackedSession, SessionEncryptionData } from './types';
import { MachineMetadata, DaemonState, Metadata, AgentState } from '@/api/types';
import { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { logger } from '@/ui/logger';
import { authAndSetupMachineIfNeeded } from '@/ui/auth';
import { configuration } from '@/configuration';
import { startCaffeinate, stopCaffeinate } from '@/utils/caffeinate';
import packageJson from '../../package.json';
import { getEnvironmentInfo } from '@/ui/doctor';
import { spawnHappyCLI, resolveHappyCLIEntrypoint, type HappyCLIEntrypoint } from '@/utils/spawnHappyCLI';
import { writeDaemonState, DaemonLocallyPersistedState, readDaemonState, acquireDaemonLock, releaseDaemonLock, readPersistedSessions, persistSession } from '@/persistence';
import type { PersistedSession } from '@/persistence';

import { cleanupDaemonState, isDaemonRunningCurrentlyInstalledHappyVersion, stopDaemon } from './controlClient';
import { SELECTION_ENV, type SelectionReceipt } from './independentSelection';
import { createIndependentSessionLauncher, independentTaskMessage } from './independentSessions';
import { createProjectGoalRuntime } from './projectGoalRuntime';
import { createGlobalStewardBotService, type GlobalStewardBotService } from './steward/globalBotService';
import { buildFrozenParentArchive, mountFrozenArchiveToChild, type DecryptedSessionRow } from './delegation/portableHistory';
import {
  AUTOMATED_DAEMON_ORIGIN_SET,
  STEWARD_AUTO_ADVANCE_SENT_FROM,
  createStewardAutoAdvanceCoordinator,
  extractTranscriptMessagesFromDecryptedRows,
  formatAutoAdvanceAlertPushTitle,
  type StewardAutoAdvanceCoordinator,
} from './steward/autoAdvance';
import { createStewardService, type StewardService } from './steward/service';
import { STEWARD_BOT_BINDING_ENV, STEWARD_BOT_SCOPE_ENV } from './stewardBotContext';
import {
  BOT_SKILL_ISOLATION_ENV,
  cleanupBotSkillIsolationDir,
  cleanupStaleBotSkillIsolationDirs,
  prepareBotSkillIsolationRuntime,
} from './steward/botSkillIsolation';
import { getRecordedStewardBotScope, isRecordedStewardBotIdentity, recordStewardBotIdentity } from './stewardBotRegistry';
import { readStewardBotConfig } from '@/modules/goalBoard/stewardBotStore';
import { discoverRoots as discoverGoalRoots, readProjects as readGoalProjects } from '@/modules/goalBoard/catalog';
import { createMotionSessionResolver } from './motionSessionAuthority';
import { projectConversationIndexScope } from './projectConversationIndex';
import { startDaemonControlServer } from './controlServer';
import { createMotionContextControlHandler, createMotionActivityControlHandler, type MotionProjectLocalRequest, type MotionProjectActivity } from '@/modules/motionWorkbench/contextTools';
import { createProjectCanvasControlHandler } from './projectCanvasLocal';
import type { ProjectCanvasLocalRequest } from '@/modules/goalBoard/projectCanvasTools';
import { statSync } from 'fs';
import { join } from 'path';
import { projectPath } from '@/projectPath';
import { getTmuxUtilities, isTmuxAvailable, parseTmuxSessionIdentifier, formatTmuxSessionIdentifier } from '@/utils/tmux';
import { expandEnvironmentVariables } from '@/utils/expandEnvVars';
import { initialMachineMetadata } from './machineMetadata';
import { TailscaleDirectManager } from '@/tailscale/tailscaleDirectManager';
import { createDaemonScheduledTaskRunner } from './scheduledTasks/integration';
import { createScheduledTaskMcpControlHandler } from './scheduledTasks/mcpControlHandler';
import { scheduledTaskToolError } from './scheduledTasks/mcpTools';
import {
  SCHEDULED_EPHEMERAL_RUN_ENV,
  SCHEDULED_INITIAL_TITLE_ENV,
  SCHEDULED_PERMISSION_ENV,
  sanitizeScheduledInitialTitle,
} from './scheduledTasks/permissions';
import {
  applySessionStartedWebhook,
  hasUntrustedProcessInjectionEnv,
  SCHEDULED_ATTESTATION_ENV,
  SESSION_CONTROL_SECRET_ENV,
  stripUntrustedProcessInjectionEnv,
  type ScheduledRuntimeIpcPayload,
} from './scheduledTasks/attestation';
import { DELEGATION_REPORTER_ENV } from './delegation/journal';
import { isLiveHappyWorkerProcess, readProcessStartTime, scheduledWorkerPresence } from './scheduledTasks/workerPresence';
import { LAUNCH_ENV_FILE_ENV, writeLaunchEnvFile } from '@/utils/launchEnvFile';
import { unlinkSync } from 'node:fs';
import { createDaemonDelegationRuntime } from './delegationRuntime';
import { createDelegationBatchControlHandler } from './delegation/batchAuth';
import { createDelegationBatchService, type DelegationBatchService } from './delegation/batchService';
import { createIdleSleepManager, parseIdleSleepTimeoutMs } from './sessionMailbox/idleSleep';
import { createSessionMailboxControlHandler } from './sessionMailbox/auth';
import { createDaemonSessionMailboxRuntime, type SessionMailboxService } from './sessionMailbox/service';
import { deliverGuardedMail } from './sessionMailbox/guardedDelivery';
import {
  createSessionAutoResumeCoordinator,
  verifySessionAutoResumeControlProof,
  type SessionAutoResumeCoordinator,
} from './sessionAutoResume';
import {
  createPrWatchControlHandler,
  createPrWatchCoordinator,
  type PrWatchCoordinator,
} from './prWatch';
import {
  createWorkflowControlHandler,
  createWorkflowCoordinator,
  type WorkflowCoordinator,
} from './workflow/workflowService';
import { artifactAccountScope } from '@/modules/artifacts/runtime';
import { buildResumeLaunch } from '@/resume/handleResumeCommand';
import { once as onceEvent } from 'node:events';
import { assertAntigravityBinding, isAntigravityArchive, sessionReconnectEnvironment } from '@/resume/antigravityResume';
import { retiredAgentMessage } from '@/utils/retiredAgent';
import { isUnusedCodexSession } from './emptyCodexSession';
import { stopDetachedCodexWorker } from './stopDetachedCodexWorker';
import { encodeBase64, decodeBase64, decrypt, encrypt } from '@/api/encryption';
import { CODEX_ACCOUNT_UNSET_ENV, withCodexAccountLaunch, type CodexAccountLaunch } from './codexAccountLaunch';
import { refreshCodexAccountQuota } from './codexQuotaProbe';
import { EXPECT_MAGPIE_CONNECTION_ENV, readMagpieModelCatalog } from '@/codex/magpieModelCatalog';
import { createCodexModelCatalogReader, readCodexModelCatalog } from '@/codex/codexModelCatalog';
import { collectCodexUsageSnapshot, codexUsageSignature, mergeRecentCodexUsageSnapshot, type CodexUsageSnapshot } from '@/codex/codexUsage';
import { collectRetainedCodexAccountUsage, copyCodexSourceThread, getCodexSourceAccountProfileId } from '@/codex/codexAccountHistory';
import { collectAgentUsagePatch, mergeAgentUsageBaselines, mergeAgentUsageSnapshots, mergeCodexProbeIntoAgentUsage, type AgentUsagePatch } from '@/usage/collectAgentUsage';
import { buildCodexAccountWindowsFromUsage } from '@/usage/codexAgentUsage';
import type { AgentUsageProviderId, AgentUsageSnapshot } from '@/usage/agentUsageTypes';
import { retryPendingCodexProbeCredentials } from './codexQuotaProbeRecovery';
import { retryPendingCodexSessionCredentials } from './codexSessionCredentialRecovery';
import { AsyncLock } from '@/utils/lock';
import {
  buildSessionWorkerEnvironment,
  createDaemonStartupTraceContext,
  DaemonStartupTraceRegistry,
  logDaemonStartupStage,
  type DaemonStartupTraceContext,
  type StartupTraceWriter,
} from './sessionStartupTrace';

type TracedSpawnSessionOptions = SpawnSessionOptions & { traceId?: string; nativeApplicationPolicy?: NativeLaunchPolicy; nativeReconnectEnvironment?: Record<string, string>; crossAgentRequestId?: string;
  conversationPermissionMode?: string;
  conversationNative?: ConversationNativeCandidate; beforeConversationSpawn?: (launch: CodexAccountLaunch | undefined) => Promise<void> };

/** Shell-escape a string for safe interpolation into tmux commands. */
function shellescape(s: string): string {
    return "'" + s.replace(/'/g, "'\\''") + "'";
}

function applyCodexNetworkEnv<T extends Record<string, string | undefined>>(env: T): T {
  const proxyUrl = env.HAPPY_CODEX_PROXY_URL || env.CODEX_PROXY_URL;
  if (!proxyUrl) {
    return env;
  }

  // Codex 访问 chatgpt.com；当 daemon 为 Claude 注入 ReClaude 代理时，
  // 这里需要把 Codex 子进程切到通用网络代理，避免流式响应被 ReClaude 中断。
  return {
    ...env,
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
  } as T;
}

export class DaemonSessionStartupIntegration {
  private readonly registry: DaemonStartupTraceRegistry;

  constructor(
    private readonly write?: StartupTraceWriter,
    private readonly now: () => number = () => performance.now(),
    private readonly wallNow: () => number = Date.now,
  ) {
    this.registry = new DaemonStartupTraceRegistry(write, now, wallNow);
  }

  get pendingTraceCount(): number {
    return this.registry.size;
  }

  requestReceived(options: { traceId?: unknown; machineId?: unknown }): DaemonStartupTraceContext | undefined {
    const trace = createDaemonStartupTraceContext(options, this.now);
    logDaemonStartupStage(trace, 'daemon.spawn.request_received', { outcome: 'success' }, this.write, this.now, this.wallNow);
    return trace;
  }

  buildWorkerEnvironment(
    mode: 'regular' | 'tmux',
    baseEnv: NodeJS.ProcessEnv,
    callerEnv: Record<string, string | undefined>,
    traceId?: unknown,
  ): NodeJS.ProcessEnv {
    const environment = buildSessionWorkerEnvironment(baseEnv, callerEnv, traceId);
    if (mode === 'regular') return environment;
    return Object.fromEntries(
      Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
  }

  workerEntrypoint(agent: SpawnSessionOptions['agent']): HappyCLIEntrypoint {
    return agent === 'codex' ? 'codex-worker' : 'main';
  }

  spawnWorker(agent: SpawnSessionOptions['agent'], args: string[], options: SpawnOptions) {
    return spawnHappyCLI(args, { ...options, entrypoint: this.workerEntrypoint(agent) });
  }

  childStarted(pid: number, trace: DaemonStartupTraceContext | undefined): void {
    if (trace) this.registry.associate(pid, trace);
    logDaemonStartupStage(trace, 'daemon.spawn.child_started', { outcome: 'success' }, this.write, this.now, this.wallNow);
  }

  processWebhook(pid: number, sessionId: string, onValidWebhook: () => void): boolean {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) return false;
    this.registry.webhookReceived(pid, sessionId);
    onValidWebhook();
    return true;
  }

  webhookTimeout(pid: number): void {
    this.registry.delete(pid);
  }

  childExited(pid: number): void {
    this.registry.delete(pid);
  }

  sessionStopped(pid: number): void {
    this.registry.delete(pid);
  }

  staleProcessPruned(pid: number): void {
    this.registry.delete(pid);
  }
}

export { initialMachineMetadata } from './machineMetadata';

export async function startDaemon(): Promise<void> {
  // We don't have cleanup function at the time of server construction
  // Control flow is:
  // 1. Create promise that will resolve when shutdown is requested
  // 2. Setup signal handlers to resolve this promise with the source of the shutdown
  // 3. Once our setup is complete - if all goes well - we await this promise
  // 4. When it resolves we can cleanup and exit
  //
  // In case the setup malfunctions - our signal handlers will not properly
  // shut down. We will force exit the process with code 1.
  let requestShutdown: (source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string) => void;
  let startupShutdownFallback: NodeJS.Timeout | undefined;
  let properCleanupStarted = false;
  let resolvesWhenShutdownRequested = new Promise<({ source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string })>((resolve) => {
    requestShutdown = (source, errorMessage) => {
      logger.debug(`[DAEMON RUN] Requesting shutdown (source: ${source}, errorMessage: ${errorMessage})`);

      // Fallback - in case startup malfunctions - we will force exit the process with code 1
      if (!properCleanupStarted && !startupShutdownFallback) startupShutdownFallback = setTimeout(async () => {
        logger.debug('[DAEMON RUN] Startup malfunctioned, forcing exit with code 1');

        // Give time for logs to be flushed
        await new Promise(resolve => setTimeout(resolve, 100))

        if (!properCleanupStarted) process.exit(1);
      }, 1_000);

      // Start graceful shutdown
      resolve({ source, errorMessage });
    };
  });

  // Setup signal handlers
  process.on('SIGINT', () => {
    logger.debug('[DAEMON RUN] Received SIGINT');
    requestShutdown('os-signal');
  });

  process.on('SIGTERM', () => {
    logger.debug('[DAEMON RUN] Received SIGTERM');
    requestShutdown('os-signal');
  });

  process.on('uncaughtException', (error) => {
    logger.debug('[DAEMON RUN] FATAL: Uncaught exception', error);
    logger.debug(`[DAEMON RUN] Stack trace: ${error.stack}`);
    requestShutdown('exception', error.message);
  });

  process.on('unhandledRejection', (reason, promise) => {
    logger.debug('[DAEMON RUN] FATAL: Unhandled promise rejection', reason);
    logger.debug(`[DAEMON RUN] Rejected promise:`, promise);
    const error = reason instanceof Error ? reason : new Error(`Unhandled promise rejection: ${reason}`);
    logger.debug(`[DAEMON RUN] Stack trace: ${error.stack}`);
    requestShutdown('exception', error.message);
  });

  process.on('exit', (code) => {
    logger.debug(`[DAEMON RUN] Process exiting with code: ${code}`);
  });

  process.on('beforeExit', (code) => {
    logger.debug(`[DAEMON RUN] Process about to exit with code: ${code}`);
  });

  logger.debug('[DAEMON RUN] Starting daemon process...');
  logger.debugLargeJson('[DAEMON RUN] Environment', getEnvironmentInfo());

  // Check if already running
  // Check if running daemon version matches current CLI version
  const runningDaemonVersionMatches = await isDaemonRunningCurrentlyInstalledHappyVersion();
  if (!runningDaemonVersionMatches) {
    // TODO: This hand-rolled self-restart path is awkward to reason about and awkward to test.
    // We should probably migrate this daemon to native system service management
    // (launchd/systemd, similar to OpenClaw's model), so startup/start-at-login and upgrades
    // are owned by the OS instead of by the daemon trying to replace itself in-process.
    logger.debug('[DAEMON RUN] Daemon version mismatch detected, restarting daemon with current CLI version');
    await stopDaemon();
  } else {
    logger.debug('[DAEMON RUN] Daemon version matches, keeping existing daemon');
    console.log('Daemon already running with matching version');
    process.exit(0);
  }

  // Acquire exclusive lock (proves daemon is running)
  const daemonLockHandle = await acquireDaemonLock(5, 200);
  if (!daemonLockHandle) {
    logger.debug('[DAEMON RUN] Daemon lock file already held, another daemon is running');
    process.exit(0);
  }

  // At this point we should be safe to startup the daemon:
  // 1. Not have a stale daemon state
  // 2. Should not have another daemon process running

  try {
    // Start caffeinate
    const caffeinateStarted = startCaffeinate();
    if (caffeinateStarted) {
      logger.debug('[DAEMON RUN] Sleep prevention enabled');
    }

    // Ensure auth and machine registration BEFORE anything else
    const { credentials, machineId } = await authAndSetupMachineIfNeeded();
    const api = await ApiClient.create(credentials);
    const nativePolicyStore = new NativeLaunchPolicyStore(join(configuration.happyHomeDir, 'native-application-policies'));
    logger.debug('[DAEMON RUN] Auth and machine setup complete');

    // Setup state - key by PID
    const pidToTrackedSession = new Map<number, TrackedSession>();
    const codexLaunches = new Map<number, CodexAccountLaunch>();
    const botSkillIsolationDirs = new Map<number, string>();
    // Exited children leave the live map immediately, but their asynchronous
    // final credential sync/history retention/home removal still blocks exit.
    const codexFinalizers = new Set<Promise<void>>();
    const drainCodexFinalizers = async () => {
      while (codexFinalizers.size) await Promise.allSettled([...codexFinalizers]);
    };

    // Retain session data after process exits so resume can still find it.
    // Pre-populate from disk so sessions survive daemon restarts.
    const sessionIdToFinishedSession = new Map<string, TrackedSession>();
    type DaemonResumeResult = SpawnSessionResult & { superseded?: boolean };
    const resumeSessionInFlight = new Map<string, Promise<DaemonResumeResult>>();
    const recoveredFailedTurns = new Map<string, { key: string; worker: TrackedSession }>();
    const failedTurnKey = (turn: { turnId?: string; updatedAt: number }) => `${turn.turnId ?? ''}:${turn.updatedAt}`;
    const persisted = readPersistedSessions();
    for (const [id, s] of Object.entries(persisted)) {
      sessionIdToFinishedSession.set(id, {
        startedBy: 'persisted',
        happySessionId: id,
        happySessionMetadataFromLocalWebhook: s.metadata,
        encryption: {
          encryptionKey: decodeBase64(s.encryptionKey),
          encryptionVariant: s.encryptionVariant,
          seq: s.seq,
          metadataVersion: s.metadataVersion,
          agentStateVersion: s.agentStateVersion,
        },
        pid: 0,
      });
    }
    if (Object.keys(persisted).length > 0) {
      logger.debug(`[DAEMON RUN] Loaded ${Object.keys(persisted).length} persisted sessions from disk`);
    }

    // Session spawning awaiter system
    const pidToAwaiter = new Map<number, (session?: TrackedSession, errorMessage?: string) => void>();
    const reportedStartupFailurePids = new Map<number, { ts: number; instanceId: string }>();
    const startupIntegration = new DaemonSessionStartupIntegration();

    // Helper functions
    const getCurrentChildren = () => Array.from(pidToTrackedSession.values());

    // Handle webhook from happy session reporting itself
    const onHappySessionWebhook = (
      sessionId: string,
      sessionMetadata: Metadata,
      encryption?: SessionEncryptionData,
      scheduledRuntime?: ScheduledRuntimeIpcPayload,
      independentSelection?: SelectionReceipt,
    ): boolean => {
      const pid = sessionMetadata.hostPid;
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
        logger.debug(`[DAEMON RUN] Session webhook missing valid hostPid for sessionId: ${sessionId}`);
        return false;
      }

      // Idempotent HTTP 200 on retry after an already-processed authenticated daemon startup failure
      // (keyed by both PID and worker instanceId so rapid PID reuse never collides).
      if (scheduledRuntime?.startupError) {
        const now = Date.now();
        for (const [recordedPid, entry] of reportedStartupFailurePids.entries()) {
          if (now - entry.ts > 60_000) reportedStartupFailurePids.delete(recordedPid);
        }
        const recorded = reportedStartupFailurePids.get(pid);
        if (recorded && recorded.instanceId === scheduledRuntime.instanceId) {
          return true;
        }
      }

      logger.debug(`[DAEMON RUN] Session webhook: ${sessionId}, PID: ${pid}, started by: ${sessionMetadata.startedBy || 'unknown'}, hasEncryption: ${!!encryption}`);
      logger.debug(`[DAEMON RUN] Current tracked sessions before webhook: ${Array.from(pidToTrackedSession.keys()).join(', ')}`);

      // Never allow another PID to evict or duplicate any live tracked session owner (dataKey or legacy).
      for (const [trackedPid, tracked] of pidToTrackedSession.entries()) {
        if (trackedPid !== pid && tracked.happySessionId === sessionId) {
          let ownerAlive = true;
          try {
            process.kill(trackedPid, 0);
          } catch (err) {
            ownerAlive = (err as NodeJS.ErrnoException)?.code === 'EPERM';
          }
          if (ownerAlive) {
            logger.debug(`[DAEMON RUN] Rejected cross-PID /session-started for live session ${sessionId} owned by PID ${trackedPid}`);
            return false;
          }
        }
      }

      // Apply verified state transition BEFORE startup trace consumption, persistence, or awaiter resolution
      // so spoofed/invalid /session-started requests can neither burn pending tokens nor clobber live sessions.
      const applied = applySessionStartedWebhook({
        pidToTrackedSession,
        persistedSessions: sessionIdToFinishedSession,
        sessionId,
        sessionMetadata,
        encryption,
        scheduledRuntime,
        daemonToken: credentials.token,
      });
      if (!applied.accepted || !applied.trackedSession) {
        logger.debug(`[DAEMON RUN] Rejected unauthenticated or conflicting /session-started for PID ${pid}`);
        return false;
      }

      // Direct authenticated startup-failure notification (works identically for both regular and tmux workers,
      // eliminating the 60s tmux heartbeat / 90s webhook timeout wait on startup failure).
      if (applied.isDaemonSpawned && scheduledRuntime?.startupError) {
        reportedStartupFailurePids.set(pid, { ts: Date.now(), instanceId: scheduledRuntime.instanceId });
        pidToTrackedSession.delete(pid);
        startupIntegration.webhookTimeout(pid);
        const awaiter = pidToAwaiter.get(pid);
        if (awaiter) {
          pidToAwaiter.delete(pid);
          awaiter(undefined, scheduledRuntime.startupError);
        }
        return true;
      }

      // Defense-in-depth: delegated children must never retain a daemon controlSecret.
      // Non-delegated daemon workers receive their RAM-only controlSecret directly via child env at spawn time
      // (never minted or echoed over localhost /session-started HTTP).
      if (sessionMetadata.delegatedTask) {
        applied.trackedSession.controlSecret = undefined;
      }

      startupIntegration.processWebhook(pid, sessionId, () => {
        // Persist encryption data to disk so it survives daemon restarts
        if (encryption) {
          persistSession(sessionId, {
            encryptionKey: encodeBase64(encryption.encryptionKey),
            encryptionVariant: encryption.encryptionVariant,
            seq: encryption.seq,
            metadataVersion: encryption.metadataVersion,
            agentStateVersion: encryption.agentStateVersion,
            metadata: sessionMetadata,
            savedAt: Date.now(),
          });
        }

        if (applied.isDaemonSpawned) {
          logger.debug(`[DAEMON RUN] Updated daemon-spawned session ${sessionId} with metadata`);
          const awaiter = pidToAwaiter.get(pid);
          if (awaiter) {
            pidToAwaiter.delete(pid);
            if (independentSelection) applied.trackedSession!.independentSelection = independentSelection;
            awaiter(applied.trackedSession!);
            logger.debug(`[DAEMON RUN] Resolved session awaiter for PID ${pid}`);
          }
        } else {
          logger.debug(`[DAEMON RUN] Registered externally-started session ${sessionId}`);
        }
        conversationSubmissions?.recover();
        if (workflowRuntime?.getRun(sessionId)) {
          void workflowRuntime.republishSession(sessionId).catch(error => {
            logger.debug('[WORKFLOW] Failed republishing workflow state after worker start:', error);
          });
        }
      });
      return true;
    };

    // Spawn a new session (sessionId reserved for future --resume functionality)
    const spawnSession = async (options: TracedSpawnSessionOptions): Promise<SpawnSessionResult> => {
      const retired = retiredAgentMessage(options.agent);
      if (retired) return { type: 'error', errorMessage: retired };
      if (hasUntrustedProcessInjectionEnv(options.environmentVariables)) {
        return { type: 'error', errorMessage: 'Process-injection environment variables are not allowed' };
      }
      const trace = startupIntegration.requestReceived(options);

      const { directory, sessionId, approvedNewDirectoryCreation = true } = options;
      if ((options.model !== undefined || options.effort !== undefined) && options.agent !== 'codex') {
        return { type: 'error', errorMessage: 'Model and effort are supported only for Codex sessions' };
      }
      let directoryCreated = false;
      const botSkillIsolationRoot = join(configuration.happyHomeDir, 'bot-skill-isolation');
      const preparedBotSkillIsolationRef: { dir: string | null } = { dir: null };

      try {
        await fs.access(directory);
        logger.debug('[DAEMON RUN] Spawn directory exists');
      } catch (error) {
        logger.debug('[DAEMON RUN] Spawn directory does not exist');

        // Check if directory creation is approved
        if (!approvedNewDirectoryCreation) {
          logger.debug('[DAEMON RUN] Spawn directory creation not approved');
          return {
            type: 'requestToApproveDirectoryCreation',
            directory
          };
        }

        try {
          await fs.mkdir(directory, { recursive: true });
          logger.debug('[DAEMON RUN] Spawn directory created');
          directoryCreated = true;
        } catch (mkdirError: any) {
          let errorMessage = `Unable to create directory at '${directory}'. `;

          // Provide more helpful error messages based on the error code
          if (mkdirError.code === 'EACCES') {
            errorMessage += `Permission denied. You don't have write access to create a folder at this location. Try using a different path or check your permissions.`;
          } else if (mkdirError.code === 'ENOTDIR') {
            errorMessage += `A file already exists at this path or in the parent path. Cannot create a directory here. Please choose a different location.`;
          } else if (mkdirError.code === 'ENOSPC') {
            errorMessage += `No space left on device. Your disk is full. Please free up some space and try again.`;
          } else if (mkdirError.code === 'EROFS') {
            errorMessage += `The file system is read-only. Cannot create directories here. Please choose a writable location.`;
          } else {
            errorMessage += `System error: ${mkdirError.message || mkdirError}. Please verify the path is valid and you have the necessary permissions.`;
          }

          logger.debug('[DAEMON RUN] Spawn directory creation failed', { errorCode: 'directory-create-failed' });
          return {
            type: 'error',
            errorMessage
          };
        }
      }

      if (options.magpieModel) {
        const catalog = await readMagpieModelCatalog(directory).catch(() => null);
        if (!catalog?.models.some(model => model.code === options.magpieModel)) {
          return { type: 'error', errorMessage: 'The selected Magpie model is no longer available. Refresh the model list and choose again.' };
        }
        options = { ...options, model: options.magpieModel };
      }

      // Prevent bypassing native fork restrictions via raw spawn-happy-session + resumeCodexThreadId/resumeClaudeSessionId on a Steward Bot.
      if ((options.resumeCodexThreadId || options.resumeClaudeSessionId) && !options.conversationNative) {
        const parentMeta = options.parentSessionId
          ? findTrackedSessionById(options.parentSessionId)?.happySessionMetadataFromLocalWebhook
          : undefined;
        const parentIsStewardMeta = Boolean(
          parentMeta?.goalBoard?.stewardBot === true || parentMeta?.stewardBot,
        );
        let recordedSteward = false;
        try {
          recordedSteward = await isRecordedStewardBotIdentity({
            sessionId: options.parentSessionId,
            codexThreadId: options.resumeCodexThreadId,
            claudeSessionId: options.resumeClaudeSessionId,
          });
        } catch {
          return { type: 'error', errorMessage: 'Unable to verify Steward Bot session isolation; refusing raw thread resume.' };
        }
        if (parentIsStewardMeta || recordedSteward) {
          return { type: 'error', errorMessage: 'Steward Bot sessions cannot be forked or resumed into an ordinary session.' };
        }
      }

      let continuationWorkerDispatched = false;
      const launchResult = await withCodexAccountLaunch(options, api, machineId, async (codexLaunch) => {
      try {
        await options.beforeConversationSpawn?.(codexLaunch);

        // Build environment variables for session spawning
        // Authentication tokens are resolved here

        // Resolve authentication token if provided
        const authEnv: Record<string, string> = {};
        if (options.token) {
          if (options.agent !== 'codex') { // Preserve Claude's token path.
            authEnv.CLAUDE_CODE_OAUTH_TOKEN = options.token;
          }
        }

        const targetAgent = options.agent ?? 'opencode';
        const allowScheduledAttestation = !hasUntrustedProcessInjectionEnv(options.environmentVariables)
          && (targetAgent === 'claude' || targetAgent === 'codex' || targetAgent === 'antigravity');
        let extraEnv: Record<string, string> = {
          ...authEnv,
          ...(options.environmentVariables ?? {}),
        };
        stripUntrustedProcessInjectionEnv(extraEnv);
        for (const key of Object.keys(extraEnv)) {
          if (/^HAPPY_RECONNECT_/i.test(key)) {
            delete extraEnv[key];
          }
        }
        delete extraEnv.HAPPY_SESSION_STARTUP_TRACE_ID;
        delete extraEnv[NATIVE_POLICY_ENV];
        delete extraEnv[EXPECT_MAGPIE_CONNECTION_ENV];
        if (options.magpieModel) extraEnv[EXPECT_MAGPIE_CONNECTION_ENV] = '1';
        if (options.crossAgentRequestId) extraEnv.HAPPY_CROSS_AGENT_REQUEST_ID = options.crossAgentRequestId;
        delete extraEnv.HAPPY_CONVERSATION_NATIVE_RESUME;
        if (options.conversationNative) extraEnv.HAPPY_CONVERSATION_NATIVE_RESUME = '1';
        delete extraEnv[SELECTION_ENV];
        if (options.linkedChildSession && options.independentSelection) {
          extraEnv[SELECTION_ENV] = Buffer.from(JSON.stringify(options.independentSelection)).toString('base64url');
        }
        delete extraEnv.HAPPY_LINKED_CHILD_SESSION;
        if (options.linkedChildSession) extraEnv.HAPPY_LINKED_CHILD_SESSION = '1';
        // Never allow untrusted callers or ${VAR} expansion to inject or alter the Steward Bot scope path, binding, or skill isolation.
        delete extraEnv[STEWARD_BOT_SCOPE_ENV];
        delete extraEnv[STEWARD_BOT_BINDING_ENV];
        delete extraEnv[BOT_SKILL_ISOLATION_ENV];
        delete extraEnv.HAPPY_BOT_INITIAL_MODEL;
        delete extraEnv.HAPPY_BOT_INITIAL_EFFORT;
        delete extraEnv.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY;
        delete extraEnv[SCHEDULED_INITIAL_TITLE_ENV];
        const trustedScheduledInitialTitle =
          !options.linkedChildSession
          && !options.parentSessionId
          && !options.resumeClaudeSessionId
          && !options.resumeCodexThreadId
          && !options.conversationNative
            ? sanitizeScheduledInitialTitle(options.scheduledInitialTitle)
            : undefined;
        const allowDelegatedBotScope = options.allowDelegatedStewardBot === true && options.stewardBotBinding?.delegatedBot === true;
        const trustedStewardBotScopePath =
          options.stewardBotScopePath && ((!options.linkedChildSession && !options.parentSessionId) || allowDelegatedBotScope)
            ? options.stewardBotScopePath
            : undefined;
        const trustedStewardBotBindingJson =
          trustedStewardBotScopePath && options.stewardBotBinding
            ? JSON.stringify(options.stewardBotBinding)
            : undefined;
        const trustedBotSkillScope = trustedStewardBotScopePath ? options.botSkillScope : undefined;
        const botAgentForIsolation = options.agent === 'antigravity' || options.agent === 'codex' || options.agent === 'claude'
          ? options.agent
          : undefined;
        let preparedBotSkillIsolation: Awaited<ReturnType<typeof prepareBotSkillIsolationRuntime>> = null;
        if (trustedBotSkillScope && trustedBotSkillScope.mode !== 'inherit' && botAgentForIsolation) {
          const managedCodexHome = botAgentForIsolation === 'codex' && codexLaunch
            ? codexLaunch.environment({} as Record<string, string>).CODEX_HOME
            : undefined;
          preparedBotSkillIsolation = await prepareBotSkillIsolationRuntime({
            agent: botAgentForIsolation,
            skillScope: trustedBotSkillScope,
            runtimeRootDir: botSkillIsolationRoot,
            ...(managedCodexHome ? { existingCodexHome: managedCodexHome } : {}),
          });
          preparedBotSkillIsolationRef.dir = preparedBotSkillIsolation?.isolationDir ?? null;
        }
        const trustedBotSkillIsolationJson = preparedBotSkillIsolation ? JSON.stringify(preparedBotSkillIsolation) : undefined;
        const supportsInitialBotModelEnv = options.agent === 'antigravity' || options.agent === 'claude';
        const trustedBotInitialModel = supportsInitialBotModelEnv && trustedStewardBotScopePath && options.botModel?.trim()
          ? options.botModel.trim()
          : undefined;
        const trustedBotInitialEffort = supportsInitialBotModelEnv && trustedStewardBotScopePath && options.botEffort?.trim()
          ? options.botEffort.trim()
          : undefined;
        const inheritedSourceAgent = options.conversationNative?.source.metadata.crossAgentSourceAgent
          ?? (!options.beforeConversationSpawn && options.parentSessionId ? findTrackedSessionById(options.parentSessionId)?.happySessionMetadataFromLocalWebhook?.crossAgentSourceAgent : undefined);
        if (inheritedSourceAgent) extraEnv.HAPPY_CROSS_AGENT_SOURCE_AGENT = inheritedSourceAgent;
        if (options.parentSessionId) {
          extraEnv.HAPPY_FORKED_FROM_SESSION_ID = options.parentSessionId;
        }
        if (options.forkedFromMessageId) {
          extraEnv.HAPPY_FORKED_FROM_MESSAGE_ID = options.forkedFromMessageId;
        }
        // For fork: spawned Happy CLI needs to know which Claude JSONL to
        // backfill into the fresh Happy session row. Without this, the
        // SDK reads the JSONL silently as context but never re-emits the
        // historical messages, so the app shows an empty chat.
        if (options.resumeClaudeSessionId && !options.conversationNative) {
          extraEnv.HAPPY_FORK_CLAUDE_SESSION_ID = options.resumeClaudeSessionId;
        }
        if (options.resumeCodexThreadId && !options.conversationNative) {
          extraEnv.HAPPY_FORK_CODEX_THREAD_ID = options.resumeCodexThreadId;
        }
        // Expand ${VAR} references from daemon's process.env
        // This ensures variable substitution works in both tmux and non-tmux modes
        // Example: ANTHROPIC_AUTH_TOKEN="${Z_AI_AUTH_TOKEN}" → ANTHROPIC_AUTH_TOKEN="sk-real-key"
        extraEnv = expandEnvironmentVariables(extraEnv, process.env);

        // Fail fast if any passed-through environment variable still contains an
        // unresolved ${VAR} reference after expansion.
        const unresolvedEnvEntries = Object.entries(extraEnv).flatMap(([key, value]) => {
          if (typeof value !== 'string' || !value.includes('${')) {
            return [];
          }

          const unresolvedMatch = value.match(/\$\{([^}]+)\}/);
          if (!unresolvedMatch) {
            return [];
          }

          const expression = unresolvedMatch[1];
          const defaultSeparatorIndex = expression.indexOf(':-');
          const missingVar = defaultSeparatorIndex === -1
            ? expression
            : expression.slice(0, defaultSeparatorIndex);

          return [`${key} references \${${missingVar}} which is not defined`];
        });

        if (unresolvedEnvEntries.length > 0) {
          const errorMessage = `Session environment is invalid - environment variables not found in daemon: ${unresolvedEnvEntries.join('; ')}. ` +
            `Ensure these variables are set in the daemon's environment before starting sessions.`;
          logger.warn('[DAEMON RUN] Session environment is invalid', { errorCode: 'unresolved-environment-variable' });
          return {
            type: 'error',
            errorMessage
          };
        }

        if (options.nativeApplicationPolicy) {
          Object.assign(extraEnv, options.nativeReconnectEnvironment);
          extraEnv[NATIVE_POLICY_ENV] = JSON.stringify(options.nativeApplicationPolicy);
        }

        // Check if tmux is available and should be used
        const tmuxAvailable = await isTmuxAvailable();
        let useTmux = tmuxAvailable;

        // Get tmux session name from environment variables (now set by profile system)
        // Empty string means "use current/most recent session" (tmux default behavior)
        let tmuxSessionName: string | undefined = extraEnv.TMUX_SESSION_NAME;

        // If tmux is not available or session name is explicitly undefined, fall back to regular spawning
        // Note: Empty string is valid (means use current/most recent tmux session)
        if (!tmuxAvailable || tmuxSessionName === undefined) {
          useTmux = false;
          if (tmuxSessionName !== undefined) {
            logger.debug(`[DAEMON RUN] tmux session name specified but tmux not available, falling back to regular spawning`);
          }
        }

        if (useTmux && tmuxSessionName !== undefined) {
          // Try to spawn in tmux session
          logger.debug('[DAEMON RUN] Attempting to spawn session in tmux');

          const tmux = getTmuxUtilities(tmuxSessionName);

          // Construct command for the CLI
          const agent = options.agent ?? 'opencode';
          const cliPath = resolveHappyCLIEntrypoint(startupIntegration.workerEntrypoint(agent));
          if (!['claude', 'codex', 'gemini', 'opencode', 'antigravity', 'openclaw'].includes(agent)) {
            return {
              type: 'error',
              errorMessage: `Unsupported agent type: '${options.agent}'. Please update your CLI to the latest version.`
            };
          }
          const resumeId = agent === 'claude'
            ? options.resumeClaudeSessionId
            : (agent === 'codex' ? options.resumeCodexThreadId : undefined);
          const directArgv: string[] = [
            process.execPath,
            '--no-warnings',
            '--no-deprecation',
            cliPath,
            ...(agent === 'opencode' || agent === 'antigravity' ? ['acp', agent] : [agent]),
            '--happy-starting-mode', 'remote',
            '--started-by', 'daemon',
            ...(resumeId ? ['--resume', resumeId] : []),
            ...(agent === 'codex' && options.model ? ['--model', options.model] : []),
            ...(agent === 'codex' && options.effort ? ['--effort', options.effort] : []),
            ...(agent === 'codex' && options.conversationPermissionMode ? ['--permission-mode', options.conversationPermissionMode] : []),
          ];

          // Spawn in tmux with environment variables
          // IMPORTANT: Pass complete environment (process.env + extraEnv) because:
          // 1. tmux sessions need daemon's expanded auth variables (e.g., ANTHROPIC_AUTH_TOKEN)
          // 2. Regular spawn uses env: { ...process.env, ...extraEnv }
          // 3. tmux needs explicit environment via -e flags to ensure all variables are available
          const windowName = `happy-${Date.now()}-${agent}`;
          const tmuxAttestationToken = allowScheduledAttestation ? randomBytes(32).toString('hex') : undefined;
          const tmuxEnv = startupIntegration.buildWorkerEnvironment(
            'tmux', process.env, extraEnv, trace?.traceId,
          ) as Record<string, string>;
          const isDelegatedTmuxChild = Boolean(tmuxEnv[DELEGATION_REPORTER_ENV]);
          const tmuxControlSecret = !isDelegatedTmuxChild && !hasUntrustedProcessInjectionEnv(options.environmentVariables)
            ? randomBytes(32).toString('hex')
            : undefined;
          const sessionEnv = (codexLaunch ? codexLaunch.environment(applyCodexNetworkEnv(tmuxEnv)) : tmuxEnv) as Record<string, string>;
          if (codexLaunch) {
            for (const key of CODEX_ACCOUNT_UNSET_ENV) {
              delete sessionEnv[key];
            }
          }
          // Sanitize the final merged environment (preserving only the daemon's own trusted NODE_EXTRA_CA_CERTS)
          // BEFORE injecting the one-time token and RAM-only control secret into the private 0600 launch env file.
          stripUntrustedProcessInjectionEnv(sessionEnv, process.env);
          delete sessionEnv[STEWARD_BOT_SCOPE_ENV];
          delete sessionEnv[STEWARD_BOT_BINDING_ENV];
          delete sessionEnv[BOT_SKILL_ISOLATION_ENV];
          delete sessionEnv.HAPPY_BOT_INITIAL_MODEL;
          delete sessionEnv.HAPPY_BOT_INITIAL_EFFORT;
          delete sessionEnv.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY;
          delete sessionEnv[SCHEDULED_INITIAL_TITLE_ENV];
          if (trustedStewardBotScopePath && (!isDelegatedTmuxChild || allowDelegatedBotScope)) {
            sessionEnv[STEWARD_BOT_SCOPE_ENV] = trustedStewardBotScopePath;
            if (trustedStewardBotBindingJson) {
              sessionEnv[STEWARD_BOT_BINDING_ENV] = trustedStewardBotBindingJson;
            }
            if (trustedBotSkillIsolationJson) {
              sessionEnv[BOT_SKILL_ISOLATION_ENV] = trustedBotSkillIsolationJson;
            }
            if (trustedBotInitialModel) {
              sessionEnv.HAPPY_BOT_INITIAL_MODEL = trustedBotInitialModel;
            }
            if (trustedBotInitialEffort) {
              sessionEnv.HAPPY_BOT_INITIAL_EFFORT = trustedBotInitialEffort;
            }
          }
          if (trustedScheduledInitialTitle) {
            sessionEnv[SCHEDULED_INITIAL_TITLE_ENV] = trustedScheduledInitialTitle;
          }
          if (tmuxAttestationToken) {
            sessionEnv[SCHEDULED_ATTESTATION_ENV] = tmuxAttestationToken;
          }
          if (tmuxControlSecret) {
            sessionEnv[SESSION_CONTROL_SECRET_ENV] = tmuxControlSecret;
          }
          if (agent === 'codex' && sessionEnv.HTTP_PROXY) {
            logger.debug(`[DAEMON RUN] Applied Codex network proxy from HAPPY_CODEX_PROXY_URL/CODEX_PROXY_URL`);
          }

          continuationWorkerDispatched = true;
          const launchEnvFile = writeLaunchEnvFile(join(configuration.happyHomeDir, 'runtime-env'), sessionEnv);
          const cleanupLaunchEnvFile = () => {
            try { unlinkSync(launchEnvFile); } catch { /* already consumed */ }
          };
          let tmuxResult: Awaited<ReturnType<typeof tmux.spawnInTmux>>;
          try {
            tmuxResult = await tmux.spawnInTmux(directArgv, {
              sessionName: tmuxSessionName,
              windowName: windowName,
              directExec: true,
              cleanEnvironment: true,
              directEnv: {
                [LAUNCH_ENV_FILE_ENV]: launchEnvFile,
                ...(sessionEnv.NODE_EXTRA_CA_CERTS ? { NODE_EXTRA_CA_CERTS: sessionEnv.NODE_EXTRA_CA_CERTS } : {}),
              },
              cwd: directory,
            });
          } catch (error) {
            cleanupLaunchEnvFile();
            throw error;
          }

          if (!tmuxResult.success) {
            cleanupLaunchEnvFile();
          }

          if (tmuxResult.success) {
            logger.debug('[DAEMON RUN] Successfully spawned in tmux');

            // Validate we got a PID from tmux
            if (!tmuxResult.pid) {
              cleanupLaunchEnvFile();
              throw new Error('Tmux window created but no PID returned');
            }
            const fallbackCleanupTimer = setTimeout(cleanupLaunchEnvFile, 90_000);
            fallbackCleanupTimer.unref?.();

            // Create a tracked session for tmux windows - now we have the real PID!
            const authorizedExpectedSessionId = options.nativeApplicationPolicy
              ? options.nativeReconnectEnvironment?.HAPPY_RECONNECT_SESSION_ID
              : undefined;
            const suppressAutoResume = options.environmentVariables?.[SCHEDULED_EPHEMERAL_RUN_ENV] === '1'
              || (options.agent === 'antigravity' && Boolean(options.environmentVariables?.[SCHEDULED_PERMISSION_ENV]));
            const trackedSession: TrackedSession = {
              startedBy: 'daemon',
              pid: tmuxResult.pid, // Real PID from tmux -P flag
              tmuxSessionId: tmuxResult.sessionId,
              ...(tmuxAttestationToken ? { expectedAttestationToken: tmuxAttestationToken } : {}),
              ...(tmuxControlSecret ? { controlSecret: tmuxControlSecret } : {}),
              ...(authorizedExpectedSessionId ? { expectedSessionId: authorizedExpectedSessionId } : {}),
              ...(suppressAutoResume ? { suppressAutoResume: true } : {}),
              directoryCreated,
              message: directoryCreated
                ? `The path '${directory}' did not exist. We created a new folder and spawned a new session in tmux session '${tmuxSessionName}'. Use 'tmux attach -t ${tmuxSessionName}' to view the session.`
                : `Spawned new session in tmux session '${tmuxSessionName}'. Use 'tmux attach -t ${tmuxSessionName}' to view the session.`
            };

            // Add to tracking map so webhook can find it later
            pidToTrackedSession.set(tmuxResult.pid, trackedSession);
            if (codexLaunch) {
              codexLaunch.trackProcess(tmuxResult.pid);
              codexLaunches.set(tmuxResult.pid, codexLaunch);
            }
            if (preparedBotSkillIsolationRef.dir) {
              botSkillIsolationDirs.set(tmuxResult.pid, preparedBotSkillIsolationRef.dir);
              preparedBotSkillIsolationRef.dir = null;
            }
            startupIntegration.childStarted(tmuxResult.pid, trace);

            // Wait for webhook to populate session with happySessionId (exact same as regular flow)
            logger.debug(`[DAEMON RUN] Waiting for session webhook for PID ${tmuxResult.pid} (tmux)`);

            return new Promise((resolve) => {
              // Set timeout for webhook (same as regular flow)
              const timeout = setTimeout(() => {
                pidToAwaiter.delete(tmuxResult.pid!);
                startupIntegration.webhookTimeout(tmuxResult.pid!);
                logger.debug(`[DAEMON RUN] Session webhook timeout for PID ${tmuxResult.pid} (tmux)`);
                resolve({
                  type: 'error',
                  errorMessage: `Session webhook timeout for PID ${tmuxResult.pid} (tmux)`
                });
              }, 90_000); // Same timeout as regular sessions

              // Register awaiter for tmux session (exact same as regular flow)
              pidToAwaiter.set(tmuxResult.pid!, (completedSession, errorMessage) => {
                clearTimeout(timeout);
                if (!completedSession) {
                  resolve({ type: 'error', errorMessage: errorMessage || 'Session process exited before startup completed' });
                  return;
                }
                logger.debug(`[DAEMON RUN] Session ${completedSession.happySessionId} fully spawned with webhook (tmux)`);
                resolve({
                  type: 'success',
                  sessionId: completedSession.happySessionId!
                });
              });
            });
          } else {
            logger.debug('[DAEMON RUN] Failed to spawn in tmux; using regular spawning');
            useTmux = false;
          }
        }

        // Regular process spawning (fallback or if tmux not available)
        if (!useTmux) {
          logger.debug(`[DAEMON RUN] Using regular process spawning`);

          // Construct arguments for the CLI.
          let agentCommand: string;
          let args: string[];
          switch (options.agent) {
            case 'claude':
              agentCommand = 'claude';
              args = [agentCommand];
              break;
            case 'codex':
              agentCommand = 'codex';
              args = [agentCommand];
              break;
            case 'gemini':
              agentCommand = 'gemini';
              args = [agentCommand];
              break;
            case 'opencode':
            case undefined:
              agentCommand = 'opencode';
              args = ['acp', 'opencode'];
              break;
            case 'antigravity':
              agentCommand = 'antigravity';
              args = ['acp', 'antigravity'];
              break;
            case 'openclaw':
              agentCommand = 'openclaw';
              args = [agentCommand];
              break;
            default:
              return {
                type: 'error',
                errorMessage: `Unsupported agent type: '${options.agent}'. Please update your CLI to the latest version.`
              };
          }
          args.push('--happy-starting-mode', 'remote', '--started-by', 'daemon');

          if (agentCommand === 'codex' && options.model) {
            args.push('--model', options.model);
          }
          if (agentCommand === 'codex' && options.effort) {
            args.push('--effort', options.effort);
          }
          if (agentCommand === 'codex' && options.conversationPermissionMode) args.push('--permission-mode', options.conversationPermissionMode);

          // Resume ids attach the new Happy session to a pre-existing provider
          // conversation created by the fork / duplicate RPC.
          if (options.resumeClaudeSessionId && agentCommand === 'claude') {
            args.push('--resume', options.resumeClaudeSessionId);
          }
          if (options.resumeCodexThreadId && agentCommand === 'codex') {
            args.push('--resume', options.resumeCodexThreadId);
          }

          // TODO: In future, sessionId could be used with --resume to continue existing sessions
          // For now, we ignore it - each spawn creates a new session
          continuationWorkerDispatched = true;
          return spawnTrackedHappyProcess({
            agent: options.agent,
            args,
            cwd: directory,
            env: (() => {
              const workerEnv = startupIntegration.buildWorkerEnvironment(
                'regular', process.env, extraEnv, trace?.traceId,
              );
              for (const key of Object.keys(workerEnv)) if (key.startsWith('HAPPY_RECONNECT_')) delete workerEnv[key];
              delete workerEnv[STEWARD_BOT_SCOPE_ENV];
              delete workerEnv[STEWARD_BOT_BINDING_ENV];
              delete workerEnv[BOT_SKILL_ISOLATION_ENV];
              delete workerEnv.HAPPY_BOT_INITIAL_MODEL;
              delete workerEnv.HAPPY_BOT_INITIAL_EFFORT;
              delete workerEnv.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY;
              delete workerEnv[SCHEDULED_INITIAL_TITLE_ENV];
              if (trustedStewardBotScopePath && (!workerEnv[DELEGATION_REPORTER_ENV] || allowDelegatedBotScope)) {
                workerEnv[STEWARD_BOT_SCOPE_ENV] = trustedStewardBotScopePath;
                if (trustedStewardBotBindingJson) {
                  workerEnv[STEWARD_BOT_BINDING_ENV] = trustedStewardBotBindingJson;
                }
                if (trustedBotSkillIsolationJson) {
                  workerEnv[BOT_SKILL_ISOLATION_ENV] = trustedBotSkillIsolationJson;
                }
                if (trustedBotInitialModel) {
                  workerEnv.HAPPY_BOT_INITIAL_MODEL = trustedBotInitialModel;
                }
                if (trustedBotInitialEffort) {
                  workerEnv.HAPPY_BOT_INITIAL_EFFORT = trustedBotInitialEffort;
                }
              }
              return codexLaunch ? codexLaunch.environment(applyCodexNetworkEnv(workerEnv)) : workerEnv;
            })(),
            directoryCreated,
            message: directoryCreated ? `The path '${directory}' did not exist. We created a new folder and spawned a new session there.` : undefined,
            trace,
            codexLaunch,
            botSkillIsolationDir: preparedBotSkillIsolationRef.dir ?? undefined,
            onBotSkillIsolationTracked: () => { preparedBotSkillIsolationRef.dir = null; },
            allowScheduledAttestation,
            ...(trustedScheduledInitialTitle ? { scheduledInitialTitle: trustedScheduledInitialTitle } : {}),
            expectedSessionId: options.nativeApplicationPolicy
              ? options.nativeReconnectEnvironment?.HAPPY_RECONNECT_SESSION_ID
              : undefined,
          });
        }

        // This should never be reached, but TypeScript requires a return statement
        return {
          type: 'error',
          errorMessage: 'Unexpected error in session spawning'
        };
      } catch (error) {
        if (preparedBotSkillIsolationRef.dir) {
          await cleanupBotSkillIsolationDir(preparedBotSkillIsolationRef.dir, botSkillIsolationRoot).catch(() => undefined);
          preparedBotSkillIsolationRef.dir = null;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.debug('[DAEMON RUN] Failed to spawn session', { errorCode: 'child-spawn-failed' });
        logDaemonStartupStage(trace, 'daemon.spawn.child_started', {
          outcome: 'error',
          errorCode: 'child-spawn-failed',
        });
        return {
          type: 'error',
          errorMessage: `Failed to spawn session: ${errorMessage}`
        };
      }
      }, {
        sourceSessionId: options.conversationNative?.source.id ?? (options.resumeCodexThreadId ? options.parentSessionId : undefined), sourceThreadId: options.resumeCodexThreadId,
        inheritConfiguration: !options.nativeApplicationPolicy,
        sourceProfileId: options.nativeApplicationPolicy?.binding.engine === 'codex' ? options.nativeApplicationPolicy.binding.accountRef.id : options.expectedCodexAccountProfileId,
        // Only a new session created from a native fork may use the selected
        // account. Resuming an existing session retains its original identity.
        allowCrossAccountFork: !options.conversationNative && !!(options.parentSessionId && options.resumeCodexThreadId),
        skipHistory: !!options.conversationNative,
      });
      if (launchResult.type !== 'success' && preparedBotSkillIsolationRef.dir) {
        await cleanupBotSkillIsolationDir(preparedBotSkillIsolationRef.dir, botSkillIsolationRoot).catch(() => undefined);
        preparedBotSkillIsolationRef.dir = null;
      }
      if (
        options.stewardBotScopePath
        && !options.linkedChildSession
        && !options.parentSessionId
        && launchResult.type === 'success'
        && launchResult.sessionId
      ) {
        const canonicalScope = await fs.realpath(options.stewardBotScopePath).catch(() => options.stewardBotScopePath);
        await recordStewardBotIdentity({
          sessionId: launchResult.sessionId,
          scopePath: canonicalScope,
        }).catch(() => undefined);
      }
      return options.beforeConversationSpawn && launchResult.type === 'error' && !continuationWorkerDispatched
        ? { ...launchResult, notDispatched: true } : launchResult;
    };

    const spawnTrackedHappyProcess = ({
      agent,
      args,
      cwd,
      env,
      directoryCreated = false,
      message,
      trace,
      codexLaunch,
      botSkillIsolationDir,
      onBotSkillIsolationTracked,
      allowScheduledAttestation = true,
      allowSessionControlSecret = true,
      scheduledInitialTitle,
      expectedSessionId,
    }: {
      agent: SpawnSessionOptions['agent'];
      args: string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
      directoryCreated?: boolean;
      message?: string;
      trace?: DaemonStartupTraceContext;
      codexLaunch?: CodexAccountLaunch;
      botSkillIsolationDir?: string;
      onBotSkillIsolationTracked?: () => void;
      allowScheduledAttestation?: boolean;
      allowSessionControlSecret?: boolean;
      scheduledInitialTitle?: string;
      expectedSessionId?: string;
    }): Promise<SpawnSessionResult> => {
      const canAttestAgent = agent === 'claude' || agent === 'codex' || agent === 'antigravity';
      const expectedAttestationToken = (allowScheduledAttestation && canAttestAgent) ? randomBytes(32).toString('hex') : undefined;
      const finalEnv: NodeJS.ProcessEnv = startupIntegration.buildWorkerEnvironment('regular', {}, env, trace?.traceId);
      const isDelegatedChild = Boolean(finalEnv[DELEGATION_REPORTER_ENV]);
      const sessionControlSecret = (allowSessionControlSecret && !isDelegatedChild)
        ? randomBytes(32).toString('hex')
        : undefined;
      // Sanitize the final merged worker environment (preserving only the daemon's own trusted NODE_EXTRA_CA_CERTS)
      // BEFORE injecting the one-time attestation token, RAM-only per-child control secret, and trusted scheduled title.
      stripUntrustedProcessInjectionEnv(finalEnv, process.env);
      if (scheduledInitialTitle) {
        finalEnv[SCHEDULED_INITIAL_TITLE_ENV] = scheduledInitialTitle;
      }
      if (expectedAttestationToken) {
        finalEnv[SCHEDULED_ATTESTATION_ENV] = expectedAttestationToken;
      }
      if (sessionControlSecret) {
        finalEnv[SESSION_CONTROL_SECRET_ENV] = sessionControlSecret;
      }
      const happyProcess = startupIntegration.spawnWorker(agent, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        env: finalEnv,
      });

      if (!happyProcess.pid) {
        if (botSkillIsolationDir) {
          void cleanupBotSkillIsolationDir(botSkillIsolationDir, join(configuration.happyHomeDir, 'bot-skill-isolation')).catch(() => undefined);
        }
        logger.debug('[DAEMON RUN] Failed to spawn process - no PID returned');
        logDaemonStartupStage(trace, 'daemon.spawn.child_started', {
          outcome: 'error',
          errorCode: 'child-pid-missing',
        });
        return Promise.resolve({
          type: 'error',
          errorMessage: 'Failed to spawn Happy process - no PID returned'
        });
      }

      logger.debug(`[DAEMON RUN] Spawned process with PID ${happyProcess.pid}`);

      const suppressAutoResume = finalEnv[SCHEDULED_EPHEMERAL_RUN_ENV] === '1'
        || (agent === 'antigravity' && Boolean(finalEnv[SCHEDULED_PERMISSION_ENV]));
      const trackedSession: TrackedSession = {
        startedBy: 'daemon',
        pid: happyProcess.pid,
        childProcess: happyProcess,
        ...(expectedAttestationToken ? { expectedAttestationToken } : {}),
        ...(sessionControlSecret ? { controlSecret: sessionControlSecret } : {}),
        ...(expectedSessionId ? { expectedSessionId } : {}),
        ...(suppressAutoResume ? { suppressAutoResume: true } : {}),
        directoryCreated,
        message,
      };

      pidToTrackedSession.set(happyProcess.pid, trackedSession);
      if (codexLaunch) {
        codexLaunch.trackProcess(happyProcess.pid);
        codexLaunches.set(happyProcess.pid, codexLaunch);
      }
      if (botSkillIsolationDir) {
        botSkillIsolationDirs.set(happyProcess.pid, botSkillIsolationDir);
        onBotSkillIsolationTracked?.();
      }
      startupIntegration.childStarted(happyProcess.pid, trace);

      happyProcess.on('exit', (code, signal) => {
        logger.debug(`[DAEMON RUN] Child PID ${happyProcess.pid} exited with code ${code}, signal ${signal}`);
        if (happyProcess.pid) {
          onChildExited(happyProcess.pid);
        }
      });

      happyProcess.on('error', () => {
        logger.debug('[DAEMON RUN] Child process error', { errorCode: 'child-process-error' });
        if (happyProcess.pid) {
          onChildExited(happyProcess.pid);
        }
      });

      logger.debug(`[DAEMON RUN] Waiting for session webhook for PID ${happyProcess.pid}`);

      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          pidToAwaiter.delete(happyProcess.pid!);
          startupIntegration.webhookTimeout(happyProcess.pid!);
          logger.debug(`[DAEMON RUN] Session webhook timeout for PID ${happyProcess.pid}`);
          resolve({
            type: 'error',
            errorMessage: `Session webhook timeout for PID ${happyProcess.pid}`
          });
        }, 90_000); // Cold-start Codex/Claude workers can take >60s to report the session webhook

        pidToAwaiter.set(happyProcess.pid!, (completedSession, errorMessage) => {
          clearTimeout(timeout);
          if (!completedSession) {
            resolve({ type: 'error', errorMessage: errorMessage || 'Session process exited before startup completed' });
            return;
          }
          logger.debug(`[DAEMON RUN] Session ${completedSession.happySessionId} fully spawned with webhook`);
          resolve({
            type: 'success',
            sessionId: completedSession.happySessionId!
          });
        });
      });
    };

    const findTrackedSessionById = (happySessionId: string): TrackedSession | undefined => {
      for (const session of pidToTrackedSession.values()) {
        if (session.happySessionId === happySessionId) return session;
      }
      return sessionIdToFinishedSession.get(happySessionId);
    };

    const fetchServerSessionSnapshot = async (
      sessionId: string,
      encryptionKey: Uint8Array,
      encryptionVariant: 'legacy' | 'dataKey',
      single = false,
    ): Promise<{ metadata: Metadata; seq: number; metadataVersion: number; active: boolean; agentState: AgentState | null; agentStateVersion?: number } | null> => {
      try {
        const response = await axios.get(single ? `${configuration.serverUrl}/v2/sessions/${encodeURIComponent(sessionId)}` : `${configuration.serverUrl}/v1/sessions`, {
          headers: { Authorization: `Bearer ${credentials.token}` },
          timeout: 10_000,
        });
        const sessions = (response.data as { sessions: Array<{
          id: string;
          active: boolean;
          metadata: string;
          seq: number;
          metadataVersion: number;
          agentStateVersion?: number;
          agentState?: string | null;
        }> }).sessions;
        const matched = single ? response.data.session : sessions.find(s => s.id === sessionId);
        if (!matched || matched.id !== sessionId) return null;
        const decrypted = decrypt(encryptionKey, encryptionVariant, decodeBase64(matched.metadata));
        if (!decrypted) return null;
        return {
          metadata: decrypted as Metadata,
          active: matched.active,
          agentStateVersion: matched.agentStateVersion,
          agentState: matched.agentState ? decrypt(encryptionKey, encryptionVariant, decodeBase64(matched.agentState)) as AgentState | null : null,
          seq: matched.seq,
          metadataVersion: matched.metadataVersion,
        };
      } catch (error) {
        logger.debug(`[DAEMON RUN] Failed to fetch session snapshot from server: ${error instanceof Error ? error.message : error}`);
        return null;
      }
    };

    const resumeSessionUnlocked = async (happySessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; scheduledPermissionMode?: string; preventLiveRestart?: boolean; expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number; restoreMetadataVersion?: number }): Promise<DaemonResumeResult> => {
      try {
        const tracked = findTrackedSessionById(happySessionId);
        if (!tracked) {
          // Fallback for "imported" mirror sessions: sessions pushed directly to the
          // relay by push-to-happy.mjs are not tracked in this daemon's memory. We
          // resume them by spawning a fresh Happy session that runs
          // `claude --resume <claudeSessionId>` in the recorded working directory.
          // The mapping (happySessionId -> claudeSessionId + directory) is stored in
          // plaintext at ~/.happy/imported-sessions.json (no E2E key needed here).
          try {
            const importedPath = join(os.homedir(), '.happy', 'imported-sessions.json');
            const imported = JSON.parse(await fs.readFile(importedPath, 'utf8')) as Record<string, { claudeSessionId?: string; directory?: string }>;
            const entry = imported[happySessionId];
            if (entry?.claudeSessionId && entry?.directory) {
              logger.debug(`[DAEMON RUN] Resuming imported mirror session ${happySessionId} -> claude --resume ${entry.claudeSessionId} @ ${entry.directory}`);
              return spawnSession({
                directory: entry.directory,
                resumeClaudeSessionId: entry.claudeSessionId,
                agent: 'claude',
              });
            }
          } catch (e) {
            logger.debug(`[DAEMON RUN] imported-sessions lookup failed: ${e instanceof Error ? e.message : e}`);
          }
          return { type: 'error', errorMessage: `Session ${happySessionId} is not tracked by this daemon. It may have been started before the daemon or on another machine.` };
        }
        const trackedRetired = retiredAgentMessage(tracked.happySessionMetadataFromLocalWebhook?.flavor);
        if (trackedRetired) return { type: 'error', errorMessage: trackedRetired };
        const recovered = recoveredFailedTurns.get(happySessionId);
        if (options?.expectedFailedTurn && recovered?.key === failedTurnKey(options.expectedFailedTurn)
            && recovered.worker === tracked && pidToTrackedSession.get(tracked.pid) === tracked) {
          return { type: 'success', sessionId: happySessionId, superseded: true };
        }
        if (!tracked.happySessionMetadataFromLocalWebhook) {
          return { type: 'error', errorMessage: `Session ${happySessionId} has no metadata. Cannot resume.` };
        }
        if (!tracked.encryption) {
          return { type: 'error', errorMessage: `Session ${happySessionId} has no stored encryption data. It was likely started before this feature was available. Restart the daemon and start a new session to enable resume.` };
        }

        // Webhook metadata and versions are startup snapshots. Always refresh
        // before resume so Codex history replay starts with the persisted sync
        // cursor instead of racing a later websocket update-session event.
        let metadata = tracked.happySessionMetadataFromLocalWebhook;
        const serverSnapshot = await fetchServerSessionSnapshot(
          happySessionId,
          tracked.encryption.encryptionKey,
          tracked.encryption.encryptionVariant,
          metadata.flavor === 'antigravity',
        );
        const serverRetired = retiredAgentMessage(serverSnapshot?.metadata.flavor);
        if (serverRetired) return { type: 'error', errorMessage: serverRetired };
        if (metadata.flavor === 'antigravity' || serverSnapshot?.metadata.flavor === 'antigravity') {
          if (!serverSnapshot) throw new Error('Could not verify Antigravity session metadata.');
          const restoring = options?.restoreMetadataVersion !== undefined;
          if (options?.restoreMetadataVersion !== undefined && (options.restoreMetadataVersion !== serverSnapshot.metadataVersion
            || !isAntigravityArchive(serverSnapshot.metadata) || options.expectedWorkerPid || options.preventLiveRestart)) {
            throw new Error('Antigravity archive changed before restore.');
          }
          assertAntigravityBinding(metadata, serverSnapshot.metadata, machineId, restoring);
          const current = serverSnapshot.metadata;
          // session-end can precede the OS exit by a few milliseconds. Wait
          // for the exact one-shot child, never deliver into its closing queue.
          if (current.antigravityEphemeral && tracked.pid === current.hostPid
            && tracked.childProcess && pidToTrackedSession.get(tracked.pid) === tracked) {
            const child = tracked.childProcess;
            if (child.exitCode === null && child.signalCode === null) {
              await onceEvent(child, 'exit', { signal: AbortSignal.timeout(10_000) });
            }
          }
          const presence = scheduledWorkerPresence(current.hostPid);
          // A second device may already have woken this session. Never replace
          // its live worker, even when the caller still sees an offline row.
          if (!current.antigravityEphemeral && presence === 'running' && pidToTrackedSession.get(tracked.pid) === tracked
            && tracked.pid === current.hostPid && serverSnapshot.active) {
            return { type: 'success', sessionId: happySessionId, superseded: true };
          }
          if (presence !== 'stopped' || (options?.expectedWorkerPid && (serverSnapshot.agentState?.turnStatus?.status === 'running'
            || current.hostPid !== options.expectedWorkerPid))) {
            throw new Error('Cannot verify the stopped Antigravity worker.');
          }
        }
        if (options?.expectedWorkerPid && serverSnapshot
            && (serverSnapshot.metadata.hostPid !== options.expectedWorkerPid
              || serverSnapshot.agentState?.turnStatus?.status === 'running'
              || (serverSnapshot.active && serverSnapshot.metadata.capabilities?.codexCredentialRecovery === true))) {
          return { type: 'success', sessionId: happySessionId, superseded: true };
        }
        if (options?.expectedFailedTurn || options?.expectedWorkerPid) {
          if (!serverSnapshot) throw new Error('Cannot verify the current worker before recovery.');
        }
        if (options?.expectedFailedTurn) {
          if (!serverSnapshot) throw new Error('Cannot verify the current failed turn before recovery.');
          const currentTurn = serverSnapshot.agentState?.turnStatus;
          // 其他设备可能已恢复或开始新回合，不能再次重启正在工作的执行进程。
          if (currentTurn?.status === 'running' || (serverSnapshot.active && (currentTurn?.status !== 'failed'
              || currentTurn.turnId !== options.expectedFailedTurn.turnId
              || currentTurn.updatedAt !== options.expectedFailedTurn.updatedAt))) {
            return { type: 'success', sessionId: happySessionId, superseded: true };
          }
        }
        if (serverSnapshot) {
          metadata = serverSnapshot.metadata;
          tracked.happySessionMetadataFromLocalWebhook = serverSnapshot.metadata;
          tracked.encryption.seq = serverSnapshot.seq;
          tracked.encryption.metadataVersion = serverSnapshot.metadataVersion;
          if (metadata.flavor === 'antigravity' && serverSnapshot.agentStateVersion !== undefined) {
            tracked.encryption.agentStateVersion = serverSnapshot.agentStateVersion;
          }
        }

        const applicationPolicy = await nativePolicyStore.forSession(happySessionId, metadata);
        if (applicationPolicy) {
          if (applicationPolicy.binding.machineId !== machineId || metadata.path !== applicationPolicy.directory) throw new Error('Application session binding changed');
          // UI overrides never replace the exact bound policy or source account.
          options = { ...options, model: undefined, effort: undefined, permissionMode: undefined,
            codexSessionGrant: applicationPolicy.binding.engine === 'codex'
              ? (await api.createCodexSessionGrant({ machineId, sourceSessionId: happySessionId })).grant : undefined };
          if (applicationPolicy.binding.engine === 'claude') await verifyClaudeIdentity(applicationPolicy.binding, 'claude', process.env, applicationPolicy.directory, AbortSignal.timeout(5000));
        }

        // Codex does not persist a rollout until the first turn. A ready-only
        // session therefore has an ID but nothing native to resume. Prove it
        // unused from the relay, never from a missing local file or stale cache.
        let restartUnusedCodexThread = false;
        if (serverSnapshot?.active === false && metadata.flavor === 'codex'
            && serverSnapshot.seq <= 150
            && !Array.from(pidToTrackedSession.values()).includes(tracked)) {
          try {
            const response = await axios.get(`${configuration.serverUrl}/v1/sessions/${encodeURIComponent(happySessionId)}/messages`, {
              headers: { Authorization: `Bearer ${credentials.token}` }, timeout: 10_000,
            });
            const messages = response.data.messages.map((message: { seq: number; content: { t: string; c: string } }) => ({
              seq: message.seq,
              content: message.content?.t === 'encrypted'
                ? decrypt(tracked.encryption!.encryptionKey, tracked.encryption!.encryptionVariant, decodeBase64(message.content.c))
                : null,
            }));
            restartUnusedCodexThread = isUnusedCodexSession(metadata, serverSnapshot.seq, messages);
          } catch { /* Missing evidence must keep the original resume path. */ }
        }
        if (restartUnusedCodexThread) {
          metadata = { ...metadata };
          delete metadata.codexThreadId;
        }
        const launch = buildResumeLaunch(
          { id: happySessionId, active: true, metadata },
          { startedBy: 'daemon', claudeStartingMode: 'remote', restartUnusedCodexThread },
        );

        const agent = metadata.flavor === 'antigravity' ? 'antigravity'
          : metadata.flavor === 'codex' || metadata.codexThreadId ? 'codex' : 'claude';
        // agy acp receives model and effort via ACP configuration, never CLI flags.
        if (agent !== 'antigravity' && options?.model) {
          launch.args.push('--model', options.model);
        }
        if (agent !== 'antigravity' && options?.permissionMode) {
          launch.args.push('--permission-mode', options.permissionMode);
        }
        if (agent !== 'antigravity' && options?.effort) {
          launch.args.push('--effort', options.effort);
        }

        await fs.access(launch.cwd);

        const isMagpie = agent === 'codex' && !metadata.codexAccountProfileId && metadata.codexMagpieConnection === true;
        if (isMagpie) {
          const catalog = await readMagpieModelCatalog(launch.cwd).catch(() => null);
          const selectedModel = options?.model ?? metadata.currentModelCode;
          if (!catalog || (selectedModel && !catalog.models.some(model => model.code === selectedModel))) {
            return { type: 'error', errorMessage: 'The original Magpie connection or model is unavailable.' };
          }
        }
        let recoverySuperseded = false;
        const resumed = await withCodexAccountLaunch({ agent, codexSessionGrant: isMagpie ? undefined : options?.codexSessionGrant }, api, machineId, async (codexLaunch) => {
        if (options?.expectedFailedTurn || options?.expectedWorkerPid) {
          const latest = await fetchServerSessionSnapshot(happySessionId, tracked.encryption!.encryptionKey, tracked.encryption!.encryptionVariant, agent === 'antigravity');
          if (!latest) return { type: 'error', errorMessage: 'Cannot verify the failed turn before stopping its worker.' };
          if (agent === 'antigravity') assertAntigravityBinding(metadata, latest.metadata, machineId);
          const turn = latest.agentState?.turnStatus;
          if (options?.expectedFailedTurn
            ? turn?.status === 'running' || (latest.active && (turn?.status !== 'failed' || failedTurnKey(turn) !== failedTurnKey(options.expectedFailedTurn)))
            : latest.metadata.hostPid !== options.expectedWorkerPid || turn?.status === 'running'
              || (latest.active && latest.metadata.capabilities?.codexCredentialRecovery === true)) {
            recoverySuperseded = agent !== 'antigravity';
            // 返回错误使未使用的新凭证目录被清理，不把它关联到正在工作的原会话。
            return { type: 'error', errorMessage: 'Recovery was superseded by a newer turn.' };
          }
        }
        // Validate Steward Bot scope and registry BEFORE stopping any existing live worker
        // so a scope/registry error never kills the old worker without a replacement.
        const isLinkedChild = Boolean(sessionMailboxRuntime?.isLinkedChild(happySessionId));
        const isRecordedStewardBot = await isRecordedStewardBotIdentity({
          sessionId: happySessionId,
          codexThreadId: metadata.codexThreadId,
          claudeSessionId: metadata.claudeSessionId,
        });
        const expectsStewardBot = isRecordedStewardBot || metadata.goalBoard?.stewardBot === true || Boolean(metadata.stewardBot);
        let resumedStewardScope: string | undefined;
        let resumedStewardBindingJson: string | undefined;
        let resumedBotSkillScope: import('@slopus/happy-wire').StewardBotSkillScope | undefined;
        if (
          !metadata.delegatedTask
          && !metadata.parentSessionId
          && !isLinkedChild
          && expectsStewardBot
        ) {
          if (metadata.stewardBot?.scope === 'global' && metadata.stewardBot.botId) {
            const authorized = await globalStewardBotService?.authorizeBotScope(metadata.stewardBot.botId).catch(() => null);
            if (authorized) {
              resumedStewardScope = authorized.scopePath;
              resumedBotSkillScope = authorized.skillScope;
              resumedStewardBindingJson = JSON.stringify({
                botId: metadata.stewardBot.botId,
                scope: 'global',
                name: authorized.name,
                avatar: authorized.avatar,
                ...(authorized.mascot ? { mascot: authorized.mascot } : {}),
                scopePath: authorized.scopePath,
                ...(authorized.skillScope ? { skillScope: authorized.skillScope } : {}),
                ...(authorized.memoryEnabled !== undefined ? { memoryEnabled: authorized.memoryEnabled } : {}),
                ...(authorized.onboarding ? { onboarding: authorized.onboarding } : {}),
              });
            }
          } else if (typeof metadata.goalBoard?.featurePath === 'string' && metadata.goalBoard.featurePath.trim()) {
            try {
              const candidate = await fs.realpath(metadata.goalBoard.featurePath.trim());
              const roots = await discoverGoalRoots(process.cwd(), os.homedir());
              const projects = await readGoalProjects(roots);
              const rawAllowed = projects.flatMap(project => [
                project.projectPath,
                ...(project.direct ? [project.direct.featurePath] : []),
                ...project.features.map(feature => feature.featurePath),
              ]);
              const allowed = new Set(await Promise.all(rawAllowed.map(entry => fs.realpath(entry).catch(() => entry))));
              if (allowed.has(candidate)) {
                resumedStewardScope = candidate;
                const projCfg = await readStewardBotConfig(candidate, { projectTitle: 'Steward' }).catch(() => null);
                if (projCfg?.initialized && projCfg.profile.skillScope) {
                  resumedBotSkillScope = projCfg.profile.skillScope;
                }
              }
            } catch {
              // Handled by fail-closed gate below.
            }
          }
        }
        if (expectsStewardBot && !resumedStewardScope) {
          return {
            type: 'error',
            errorMessage: 'Cannot resume Steward Bot session because its authorized archive scope is unavailable or unverified.',
          };
        }
        if (resumedStewardScope) {
          await recordStewardBotIdentity({
            sessionId: happySessionId,
            codexThreadId: metadata.codexThreadId,
            claudeSessionId: metadata.claudeSessionId,
            scopePath: resumedStewardScope,
          });
        }
        // Do this only after metadata, cwd, Steward Bot authority, and (for a bound Codex account) the
        // fresh launch credential/history have been validated. Never allow the
        // old and replacement wrappers to own one Happy session concurrently.
        const liveEntry = Array.from(pidToTrackedSession.entries())
          .find(([, candidate]) => candidate === tracked);
        if (agent === 'antigravity' || options?.scheduledPermissionMode || options?.preventLiveRestart) {
          if (liveEntry) return { type: 'error', errorMessage: 'A scheduled task cannot restart an existing worker.' };
          const previousPid = metadata.hostPid;
          if (previousPid) {
            try { process.kill(previousPid, 0); return { type: 'error', errorMessage: 'Task conversation worker is still present.' }; }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return { type: 'error', errorMessage: 'Cannot verify the previous task worker.' }; }
          }
        }
        if (liveEntry) {
          const [, liveSession] = liveEntry;
          if (!liveSession.childProcess) {
            return { type: 'error', errorMessage: 'This live session was not started by the Paws daemon, so it cannot be safely restarted remotely.' };
          }
          const exited = await new Promise<boolean>((resolve) => {
            const timeout = setTimeout(() => resolve(false), 5_000);
            liveSession.childProcess!.once('exit', () => { clearTimeout(timeout); resolve(true); });
            try { liveSession.childProcess!.kill('SIGTERM'); } catch { clearTimeout(timeout); resolve(false); }
          });
          if (!exited) {
            return { type: 'error', errorMessage: 'The failed session did not stop cleanly, so Paws did not start a replacement.' };
          }
        }
        if (!liveEntry && agent === 'codex' && !options?.scheduledPermissionMode && !options?.preventLiveRestart) {
          await stopDetachedCodexWorker({ pid: metadata.hostPid, sessionId: happySessionId, machineId,
            profileId: metadata.codexAccountProfileId, homesRoot: join(configuration.happyHomeDir, 'codex-session-homes') });
        }
        const env: Record<string, string | undefined> = {
            ...process.env,
            ...(options?.scheduledPermissionMode ? { HAPPY_SCHEDULED_PERMISSION_MODE: options.scheduledPermissionMode } : {}),
            ...(applicationPolicy ? { [NATIVE_POLICY_ENV]: JSON.stringify(applicationPolicy) } : {}),
            ...(isMagpie ? { [EXPECT_MAGPIE_CONNECTION_ENV]: '1' } : {}),
            ...sessionReconnectEnvironment(happySessionId, metadata, tracked.encryption!),
        };
        if (agent === 'antigravity' && options?.restoreMetadataVersion !== undefined) {
          env.HAPPY_RECONNECT_RESTORE_VERSION = String(options.restoreMetadataVersion);
        }
        if (agent === 'antigravity' && options?.permissionMode === 'default') {
          env.HAPPY_RECONNECT_REQUIRE_DEFAULT = '1';
        }
        delete env.HAPPY_LINKED_CHILD_SESSION;
        if (isLinkedChild) {
          env.HAPPY_LINKED_CHILD_SESSION = '1';
        }
        delete env[STEWARD_BOT_SCOPE_ENV];
        delete env[STEWARD_BOT_BINDING_ENV];
        delete env[BOT_SKILL_ISOLATION_ENV];
        delete env.HAPPY_BOT_INITIAL_MODEL;
        delete env.HAPPY_BOT_INITIAL_EFFORT;
        delete env.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY;
        delete env[SCHEDULED_INITIAL_TITLE_ENV];
        const resumeIsoRoot = join(configuration.happyHomeDir, 'bot-skill-isolation');
        const resumeIsoDirRef: { dir: string | null } = { dir: null };
        try {
          if (resumedStewardScope) {
            env[STEWARD_BOT_SCOPE_ENV] = resumedStewardScope;
            if (resumedStewardBindingJson) {
              env[STEWARD_BOT_BINDING_ENV] = resumedStewardBindingJson;
            }
            if (resumedBotSkillScope && resumedBotSkillScope.mode !== 'inherit') {
              const resumeManagedCodexHome = agent === 'codex' && codexLaunch
                ? codexLaunch.environment({} as Record<string, string>).CODEX_HOME
                : undefined;
              const resumeIso = await prepareBotSkillIsolationRuntime({
                agent,
                skillScope: resumedBotSkillScope,
                runtimeRootDir: resumeIsoRoot,
                ...(resumeManagedCodexHome ? { existingCodexHome: resumeManagedCodexHome } : {}),
              });
              if (resumeIso) {
                resumeIsoDirRef.dir = resumeIso.isolationDir;
                env[BOT_SKILL_ISOLATION_ENV] = JSON.stringify(resumeIso);
              }
            }
          }
          const resumeResult = await spawnTrackedHappyProcess({
            agent,
            args: launch.args,
            cwd: launch.cwd,
            env: codexLaunch ? codexLaunch.environment(applyCodexNetworkEnv(env)) : env,
            codexLaunch,
            botSkillIsolationDir: resumeIsoDirRef.dir ?? undefined,
            onBotSkillIsolationTracked: () => { resumeIsoDirRef.dir = null; },
            allowSessionControlSecret: !metadata.delegatedTask,
            expectedSessionId: happySessionId,
          });
          if (resumeResult.type !== 'success' && resumeIsoDirRef.dir) {
            await cleanupBotSkillIsolationDir(resumeIsoDirRef.dir, resumeIsoRoot).catch(() => undefined);
            resumeIsoDirRef.dir = null;
          }
          return resumeResult;
        } catch (resumeSpawnError) {
          if (resumeIsoDirRef.dir) {
            await cleanupBotSkillIsolationDir(resumeIsoDirRef.dir, resumeIsoRoot).catch(() => undefined);
            resumeIsoDirRef.dir = null;
          }
          throw resumeSpawnError;
        }
        }, {
          sourceSessionId: happySessionId,
          resumeExistingSession: true,
          inheritConfiguration: !applicationPolicy,
          sourceThreadId: metadata.codexThreadId,
          sourceProfileId: metadata.codexAccountProfileId,
        });
        return recoverySuperseded ? { type: 'success', sessionId: happySessionId, superseded: true } : resumed;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : (error && typeof error === 'object' ? JSON.stringify(error) : String(error));
        logger.debug(`[DAEMON RUN] Failed to resume session: ${errorMessage}`, error instanceof Error ? error.stack : undefined);
        return {
          type: 'error',
          errorMessage: `Failed to resume session: ${errorMessage}`,
        };
      }
    };

    const resumeSessionInternal = (happySessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; scheduledPermissionMode?: string; preventLiveRestart?: boolean; expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number; restoreMetadataVersion?: number }): Promise<DaemonResumeResult> => {
      const existing = resumeSessionInFlight.get(happySessionId);
      if (existing) return existing;
      const pending = resumeSessionUnlocked(happySessionId, options);
      resumeSessionInFlight.set(happySessionId, pending);
      void pending.then(
        result => {
          resumeSessionInFlight.delete(happySessionId);
          const worker = findTrackedSessionById(happySessionId);
          if (result.type === 'success' && options?.expectedFailedTurn && worker && pidToTrackedSession.get(worker.pid) === worker) {
            recoveredFailedTurns.set(happySessionId, { key: failedTurnKey(options.expectedFailedTurn), worker });
          }
        },
        () => resumeSessionInFlight.delete(happySessionId),
      );
      return pending;
    };

    const resumeSession = async (happySessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; scheduledPermissionMode?: string; preventLiveRestart?: boolean; expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number; restoreMetadataVersion?: number }): Promise<SpawnSessionResult> => {
      const result = await resumeSessionInternal(happySessionId, options);
      return result.type === 'success'
        ? { type: 'success', sessionId: result.sessionId }
        : result;
    };

    // Stop a session by sessionId or PID fallback
    const stopSession = (sessionId: string): boolean => {
      logger.debug(`[DAEMON RUN] Attempting to stop session ${sessionId}`);

      if (!sessionId.startsWith('PID-')) {
        sessionAutoResumeRuntime?.markExplicitStop({ sessionId });
        prWatchRuntime?.onSessionUserStop(sessionId);
        stewardAutoAdvanceRuntime?.onSessionUserStop(sessionId);
      }

      // Try to find by sessionId first
      for (const [pid, session] of pidToTrackedSession.entries()) {
        if (session.happySessionId === sessionId ||
          (sessionId.startsWith('PID-') && pid === parseInt(sessionId.replace('PID-', '')))) {

          sessionAutoResumeRuntime?.markExplicitStop({
            sessionId: session.happySessionId ?? sessionId,
            pid,
          });
          if (session.happySessionId) {
            prWatchRuntime?.onSessionUserStop(session.happySessionId);
            stewardAutoAdvanceRuntime?.onSessionUserStop(session.happySessionId);
          }

          if (session.startedBy === 'daemon' && session.childProcess) {
            try {
              session.childProcess.kill('SIGTERM');
              logger.debug(`[DAEMON RUN] Sent SIGTERM to daemon-spawned session ${sessionId}`);
            } catch (error) {
              logger.debug(`[DAEMON RUN] Failed to kill session ${sessionId}:`, error);
            }
          } else {
            // For externally started sessions, try to kill by PID
            try {
              process.kill(pid, 'SIGTERM');
              logger.debug(`[DAEMON RUN] Sent SIGTERM to external session PID ${pid}`);
            } catch (error) {
              logger.debug(`[DAEMON RUN] Failed to kill external session PID ${pid}:`, error);
            }
          }

          // Keep delegated worker identity until its actual exit callback (or
          // the existing liveness check) confirms death and reconciles its task.
          // Sending SIGTERM alone is not a completed or interrupted receipt.
          if (!session.happySessionMetadataFromLocalWebhook?.delegatedTask) pidToTrackedSession.delete(pid);
          startupIntegration.sessionStopped(pid);
          logger.debug(`[DAEMON RUN] Removed session ${sessionId} from tracking`);
          return true;
        }
      }

      logger.debug(`[DAEMON RUN] Session ${sessionId} not found`);
      return false;
    };

    const childIdleSleep = createIdleSleepManager({
      defaultTimeoutMs: parseIdleSleepTimeoutMs(process.env.HAPPY_CHILD_IDLE_SLEEP_MS),
    });
    let sessionMailboxRuntime: SessionMailboxService | undefined;
    let sessionAutoResumeRuntime: SessionAutoResumeCoordinator | undefined;
    let prWatchRuntime: PrWatchCoordinator | undefined;
    let workflowRuntime: WorkflowCoordinator | undefined;
    let delegationRuntime: Awaited<ReturnType<typeof createDaemonDelegationRuntime>> | undefined;
    let delegationBatchRuntime: DelegationBatchService | undefined;
    let stewardService: StewardService | undefined;
    let stewardAutoAdvanceRuntime: StewardAutoAdvanceCoordinator | undefined;
    let globalStewardBotService: GlobalStewardBotService | undefined;
    let conversationSubmissions: Awaited<ReturnType<typeof createDaemonConversationSubmissionRuntime>> | undefined;
    let scheduledTasksMcpHandler: ReturnType<typeof createScheduledTaskMcpControlHandler> | undefined;

    // Handle child process exit — preserve session data for resume
    const onChildExited = (pid: number) => {
      const isoDir = botSkillIsolationDirs.get(pid);
      botSkillIsolationDirs.delete(pid);
      if (isoDir) {
        void cleanupBotSkillIsolationDir(isoDir, join(configuration.happyHomeDir, 'bot-skill-isolation')).catch(() => undefined);
      }
      const codexLaunch = codexLaunches.get(pid);
      codexLaunches.delete(pid);
      if (codexLaunch) {
        const finalizer = codexLaunch.finish()
          .catch(() => logger.debug('[DAEMON RUN] Codex account home cleanup incomplete', { errorCode: 'codex-home-cleanup-failed' }))
          .finally(() => { codexFinalizers.delete(finalizer); });
        codexFinalizers.add(finalizer);
      }
      const session = pidToTrackedSession.get(pid);
      if (session) {
        session.scheduledRuntime = undefined;
        session.expectedAttestationToken = undefined;
      }
      if (session?.happySessionId && session.encryption) {
        sessionIdToFinishedSession.set(session.happySessionId, session);
        logger.debug(`[DAEMON RUN] Process PID ${pid} exited, preserved session ${session.happySessionId} for resume`);
      } else {
        logger.debug(`[DAEMON RUN] Removing exited process PID ${pid} from tracking`);
      }
      pidToTrackedSession.delete(pid);
      if (session?.happySessionId && ![...pidToTrackedSession.values()].some(row => row.happySessionId === session.happySessionId)) {
        void forwardMotionProjectActivity({ sessionId: session.happySessionId, busy: false, workerPid: pid }).catch(() => {});
      }
      if (session?.happySessionId) {
        sessionMailboxRuntime?.sessionExited(session.happySessionId);
        if (!session.suppressAutoResume) {
          void sessionAutoResumeRuntime?.onWorkerExited({ sessionId: session.happySessionId, pid })
            .catch(error => logger.debug('[AUTO RESUME] Failed handling worker exit:', error));
        }
        void prWatchRuntime?.onWorkerExited(session.happySessionId)
          .catch(error => logger.debug('[PR WATCH] Failed handling worker exit:', error));
        stewardAutoAdvanceRuntime?.onWorkerExited(session.happySessionId);
        void delegationRuntime?.workerExited(session.happySessionId)
          .then(() => delegationBatchRuntime?.onWorkerExited(session.happySessionId!))
          .catch(() => logger.debug('[DELEGATION] Worker exit receipt could not be reconciled'));
      }
      const awaiter = pidToAwaiter.get(pid);
      pidToAwaiter.delete(pid);
      awaiter?.();
      startupIntegration.childExited(pid);
    };

    // Start control server
    const { port: controlPort, stop: stopControlServer } = await startDaemonControlServer({
      projectCanvas: createProjectCanvasControlHandler(credentials.token, request => forwardProjectCanvas(request)),
      motionProjectContext: createMotionContextControlHandler(credentials.token, request => forwardMotionProjectContext(request)),
      motionProjectActivity: createMotionActivityControlHandler(credentials.token, request => forwardMotionProjectActivity(request)),
      scheduledTasksMcp: async (authorization, body) => scheduledTasksMcpHandler
        ? scheduledTasksMcpHandler(authorization, body)
        : { status: 200, result: scheduledTaskToolError('Scheduled task runner is still starting') },
      sessionAutoResume: {
        authorize: authorization => verifySessionAutoResumeControlProof(credentials.token, authorization),
        resumeAntigravity: async (sessionId, expectedWorkerPid) => {
          const saved = findTrackedSessionById(sessionId)?.happySessionMetadataFromLocalWebhook;
          if (saved?.flavor !== 'antigravity' || saved.hostPid !== expectedWorkerPid) {
            return { type: 'error', errorMessage: 'Antigravity binding changed' };
          }
          return resumeSession(sessionId, { expectedWorkerPid });
        },
        recordFailureHint: payload => {
          if (pidToTrackedSession.get(payload.workerPid)?.suppressAutoResume) return;
          sessionAutoResumeRuntime?.recordFailureHint(payload);
        },
        onTurnFailed: payload => {
          if (pidToTrackedSession.get(payload.workerPid)?.suppressAutoResume) return;
          return sessionAutoResumeRuntime?.onTurnFailed(payload);
        },
        onTurnCompleted: async payload => {
          if (!pidToTrackedSession.get(payload.workerPid)?.suppressAutoResume) {
            await sessionAutoResumeRuntime?.onTurnCompleted(payload);
          }
          await prWatchRuntime?.onSessionTurnCompleted(payload.sessionId, payload.workerPid);
          await stewardAutoAdvanceRuntime?.onTurnCompleted(payload);
        },
      },
      prWatch: createPrWatchControlHandler({
        token: credentials.token,
        resolveSessionAuth: id => {
          const live = Array.from(pidToTrackedSession.values()).find(row => row.happySessionId === id);
          if (!live?.encryption || live.pid <= 0) return null;
          const meta = live.happySessionMetadataFromLocalWebhook;
          const ineligible = Boolean(
            meta?.delegatedTask
            || meta?.linkedChildSession
            || meta?.stewardBot
            || meta?.application
            || meta?.sandbox?.enabled
            || live.scheduledRuntime?.sandboxEnabled
            || sessionMailboxRuntime?.isLinkedChild(id),
          );
          return {
            encryptionKey: live.encryption.encryptionKey,
            encryptionVariant: live.encryption.encryptionVariant,
            ...(live.controlSecret ? { controlSecret: live.controlSecret } : {}),
            ineligible,
          };
        },
        handle: async request => prWatchRuntime
          ? prWatchRuntime.handleMcp(request)
          : { success: false, error: 'PR Watch runtime is still starting' },
      }),
      workflow: createWorkflowControlHandler({
        token: credentials.token,
        resolveSessionAuth: id => {
          const live = Array.from(pidToTrackedSession.values()).find(row => row.happySessionId === id);
          if (!live?.encryption || live.pid <= 0) return null;
          const meta = live.happySessionMetadataFromLocalWebhook;
          const ineligible = Boolean(
            meta?.delegatedTask
            || meta?.linkedChildSession
            || meta?.stewardBot
            || meta?.goalBoard?.stewardBot === true
            || meta?.application
            || meta?.sandbox?.enabled
            || live.scheduledRuntime?.sandboxEnabled
            || sessionMailboxRuntime?.isLinkedChild(id),
          );
          return {
            encryptionKey: live.encryption.encryptionKey,
            encryptionVariant: live.encryption.encryptionVariant,
            ...(live.controlSecret ? { controlSecret: live.controlSecret } : {}),
            ineligible,
          };
        },
        handle: async request => workflowRuntime
          ? workflowRuntime.handleMcp(request)
          : { success: false, error: 'Workflow runtime is still starting' },
      }),
      delegation: (request, context) => {
        if (!delegationRuntime) throw new Error('The delegation coordinator is still starting');
        return delegationRuntime.handle(request, context, { authority: 'agent-mcp' });
      },
      delegationBatch: createDelegationBatchControlHandler({
        token: credentials.token,
        resolveSessionAuth: id => {
          const tracked = findTrackedSessionById(id);
          if (!tracked?.encryption) return null;
          return {
            encryptionKey: tracked.encryption.encryptionKey,
            encryptionVariant: tracked.encryption.encryptionVariant,
            ...(tracked.controlSecret ? { controlSecret: tracked.controlSecret } : {}),
            delegated: Boolean(tracked.happySessionMetadataFromLocalWebhook?.delegatedTask),
          };
        },
        handle: async request => {
          if (!delegationBatchRuntime) {
            return { success: false, error: 'The delegation batch coordinator is still starting' };
          }
          return delegationBatchRuntime.handle(request);
        },
      }),
      sessionMailbox: createSessionMailboxControlHandler(credentials.token, {
        listLinkedSessions: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.listLinkedSessions(request)
          : { success: false, sessionId: request.sessionId, error: 'The session mailbox is still starting' },
        sendMessage: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.sendMessage(request)
          : { success: false, delivered: false, toSessionId: request.toSessionId, reason: 'delivery_failed', error: 'The session mailbox is still starting' },
        reportTaskDone: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.reportTaskDone(request)
          : { success: false, delivered: false, reason: 'delivery_failed', error: 'The session mailbox is still starting' },
        reportMilestone: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.reportMilestone(request)
          : { success: false, delivered: false, reason: 'delivery_failed', error: 'The session mailbox is still starting' },
        setKeepOpen: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.setKeepOpen(request)
          : { success: false, sessionId: request.sessionId, error: 'The session mailbox is still starting' },
        recordActivity: async request => sessionMailboxRuntime
          ? sessionMailboxRuntime.recordActivity(request)
          : { success: false },
      }),
      launchIndependentSession: (() => {
        const launcher = createIndependentSessionLauncher({
          findSession: findTrackedSessionById,
          readMetadata: async parent => {
            const encryption = parent.encryption;
            if (!encryption || !parent.happySessionId) return null;
            return (await fetchServerSessionSnapshot(parent.happySessionId, encryption.encryptionKey, encryption.encryptionVariant))?.metadata ?? null;
          },
          // Source-session grants are resume-only: the relay pins their launch to
          // that same session ID. A fresh child needs a new machine grant;
          // withCodexAccountLaunch checks the parent's account audit before spawn.
          grant: async () => (await api.createCodexSessionGrant({ machineId })).grant,
          spawn: spawnSession,
          isLinkedChild: id => Boolean(sessionMailboxRuntime?.isLinkedChild(id)),
          onChildLinked: link => {
            sessionMailboxRuntime?.registerLink({ ...link, source: 'independent' });
          },
          send: async (child, prompt, localId, permissionMode, appendSystemPrompt, options) => {
            const encryption = child.encryption!;
            const content = encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, independentTaskMessage(prompt, permissionMode, appendSystemPrompt, options)));
            await axios.post(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(child.happySessionId!)}/messages`,
              { messages: [{ localId, content }] }, { headers: { Authorization: `Bearer ${credentials.token}` }, timeout: 15000 });
          },
        });
        return async (parentSessionId, task, context) => {
          if (!sessionMailboxRuntime) {
            return { success: false, title: task.title, error: 'The daemon session mailbox is still starting' };
          }
          return launcher(parentSessionId, task, context);
        };
      })(),
      getChildren: getCurrentChildren,
      stopSession,
      spawnSession,
      requestShutdown: () => requestShutdown('happy-cli'),
      onHappySessionWebhook
    });

    void cleanupStaleBotSkillIsolationDirs(join(configuration.happyHomeDir, 'bot-skill-isolation')).catch(() => undefined);
    // Write initial daemon state (no lock needed for state file)
    const fileState: DaemonLocallyPersistedState = {
      pid: process.pid,
      httpPort: controlPort,
      startTime: new Date().toLocaleString(),
      startedWithCliVersion: packageJson.version,
      daemonLogPath: logger.logFilePath
    };
    writeDaemonState(fileState);
    logger.debug('[DAEMON RUN] Daemon state written');

    // Capture the bundled CLI's mtime at startup so the heartbeat can detect
    // when npm replaces `dist/index.mjs` on disk (= the user ran `npm i -g happy`).
    // We previously compared disk `package.json.version` to our bundled version,
    // but that produced infinite restart loops (#1107) when the manifest version
    // diverged from the bundled version (e.g. `happy-coder@0.13.1` deprecation
    // stub bumped package.json without rebuilding dist). File mtime is a more
    // reliable signal: it only changes when the bundle is actually replaced.
    const bundlePath = join(projectPath(), 'dist', 'index.mjs');
    let initialBundleMtimeMs = 0;
    try {
      initialBundleMtimeMs = statSync(bundlePath).mtimeMs;
    } catch {
      // dist/index.mjs not present (e.g. dev mode via tsx) — skip upgrade detection.
      logger.debug(`[DAEMON RUN] Bundle at ${bundlePath} not found; self-restart on upgrade disabled`);
    }

    // Prepare initial daemon state
    const initialDaemonState: DaemonState = {
      status: 'offline',
      pid: process.pid,
      httpPort: controlPort,
      startedAt: Date.now()
    };

    // Get or create machine
    const machine = await api.getOrCreateMachine({
      machineId,
      metadata: initialMachineMetadata,
      daemonState: initialDaemonState
    });
    logger.debug(`[DAEMON RUN] Machine registered: ${machine.id}`);

    // Create realtime machine session
    const apiMachine = api.machineSyncClient(machine);
    void apiMachine.prewarmAntigravityModelCatalog().catch(error => {
      logger.debug('[DAEMON RUN] Antigravity catalog prewarm unavailable:', error);
    });
    function forwardMotionProjectActivity(request: MotionProjectActivity) { return apiMachine.invokeMotionProjectActivity(request); }
    function forwardMotionProjectContext(request: MotionProjectLocalRequest) { return apiMachine.invokeMotionProjectContext(request); }
    function forwardProjectCanvas(request: ProjectCanvasLocalRequest) {
      const metadata = 'sessionId' in request ? findTrackedSessionById(request.sessionId)?.happySessionMetadataFromLocalWebhook : undefined;
      return apiMachine.invokeProjectCanvas(request, metadata);
    }
    const daemonAccountScope = artifactAccountScope(machine.encryptionKey, configuration.serverUrl, machineId);
    sessionMailboxRuntime = createDaemonSessionMailboxRuntime({
      directory: join(configuration.happyHomeDir, 'session-mailbox', daemonAccountScope),
      machineId,
      serverUrl: configuration.serverUrl,
      token: credentials.token,
      idleSleep: childIdleSleep,
      findSession: findTrackedSessionById,
      fetchSnapshot: (id, tracked) => tracked.encryption
        ? fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true)
        : Promise.resolve(null),
      resolveChildTask: childSessionId => delegationRuntime?.findLatestTaskByChildSessionId(childSessionId),
      listDelegationLinks: () => delegationRuntime?.listTaskLinks() ?? [],
      resolveBlindBatchMembership: childSessionId => delegationRuntime?.findBlindBatchMembership(childSessionId),
    });
    const AUTOMATED_DAEMON_SENT_FROM = AUTOMATED_DAEMON_ORIGIN_SET;
    const fetchDecryptedSessionTranscript = async (id: string, tracked: TrackedSession, afterSeq = 0) => {
      if (!tracked.encryption) return { messages: [], truncated: false };
      const decryptedRows: DecryptedSessionRow[] = [];
      let cursor = Math.max(0, Math.floor(afterSeq));
      let truncated = false;
      for (let page = 0; page < 100; page += 1) {
        const response = await axios.get<{
          messages?: Array<{ seq?: number; content?: { t?: string; c?: string } }>;
          hasMore?: boolean;
        }>(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(id)}/messages`, {
          params: { after_seq: cursor, limit: 100 },
          headers: { Authorization: `Bearer ${credentials.token}` },
          timeout: 15_000,
        });
        const rows = Array.isArray(response.data?.messages) ? response.data.messages : [];
        if (rows.length === 0) break;
        for (const row of rows) {
          if (typeof row.seq === 'number' && row.seq > cursor) cursor = row.seq;
          if (typeof row.seq !== 'number' || !Number.isSafeInteger(row.seq) || row.seq <= 0) continue;
          if (row.content?.t !== 'encrypted' || typeof row.content.c !== 'string') continue;
          const decrypted = decrypt(
            tracked.encryption.encryptionKey,
            tracked.encryption.encryptionVariant,
            decodeBase64(row.content.c),
          );
          if (decrypted && typeof decrypted === 'object' && !Array.isArray(decrypted)) {
            decryptedRows.push({ seq: row.seq, content: decrypted });
          }
        }
        if (!response.data?.hasMore) {
          truncated = false;
          break;
        }
        truncated = true;
      }
      return {
        messages: extractTranscriptMessagesFromDecryptedRows(id, decryptedRows),
        truncated,
      };
    };
    const hasNewHumanMessageAfterSeq = async (id: string, tracked: TrackedSession, afterSeq: number): Promise<boolean> => {
      if (!tracked.encryption) return true;
      let cursor = afterSeq;
      for (let page = 0; page < 40; page += 1) {
        const response = await axios.get<{
          messages?: Array<{ seq?: number; content?: { t?: string; c?: string } }>;
          hasMore?: boolean;
        }>(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(id)}/messages`, {
          params: { after_seq: cursor, limit: 50 },
          headers: { Authorization: `Bearer ${credentials.token}` },
          timeout: 10_000,
        });
        const rows = Array.isArray(response.data?.messages) ? response.data.messages : [];
        for (const row of rows) {
          if (typeof row.seq === 'number' && row.seq > cursor) cursor = row.seq;
          if (row.content?.t !== 'encrypted' || typeof row.content.c !== 'string') return true;
          const decrypted = decrypt(
            tracked.encryption.encryptionKey,
            tracked.encryption.encryptionVariant,
            decodeBase64(row.content.c),
          ) as { role?: unknown; meta?: { sentFrom?: unknown } } | null;
          if (!decrypted) return true;
          if (decrypted.role === 'user') {
            const sentFrom = typeof decrypted.meta?.sentFrom === 'string' ? decrypted.meta.sentFrom : '';
            if (!AUTOMATED_DAEMON_SENT_FROM.has(sentFrom)) {
              return true;
            }
          }
        }
        if (!response.data?.hasMore || rows.length === 0) return false;
      }
      return true;
    };

    const resumeManagedSession = async (
      sessionId: string,
      opts?: { expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number },
    ) => {
      const trackedMeta = findTrackedSessionById(sessionId)?.happySessionMetadataFromLocalWebhook;
      const isCodex = trackedMeta?.flavor === 'codex' || Boolean(trackedMeta?.codexThreadId);
      const isMagpie = isCodex && !trackedMeta?.codexAccountProfileId && trackedMeta?.codexMagpieConnection === true;
      let codexSessionGrant: string | undefined;
      if (isCodex && !isMagpie) {
        codexSessionGrant = await api.createCodexSessionGrant({ machineId, sourceSessionId: sessionId })
          .then(result => result.grant)
          .catch(() => undefined);
      }
      return resumeSessionInternal(sessionId, {
        ...opts,
        ...(codexSessionGrant ? { codexSessionGrant } : {}),
      });
    };

    const deliverManagedSessionPrompt = async (input: {
      sessionId: string;
      localId: string;
      text: string;
      displayText: string;
      sentFrom: string;
    }) => {
      const liveEntry = Array.from(pidToTrackedSession.entries()).find(([, row]) => row.happySessionId === input.sessionId);
      if (!liveEntry) {
        throw new Error('Target session worker is not live');
      }
      const [pid, tracked] = liveEntry;
      if (!tracked.encryption) {
        throw new Error('Target session encryption is unavailable');
      }
      const encryption = {
        ...tracked.encryption,
        encryptionKey: new Uint8Array(tracked.encryption.encryptionKey),
      };
      const content = encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, {
        role: 'user',
        content: { type: 'text', text: input.text },
        meta: {
          sentFrom: input.sentFrom,
          displayText: input.displayText,
        },
      }));
      await deliverGuardedMail(
        {
          machineId,
          serverUrl: configuration.serverUrl,
          token: credentials.token,
          findSession: findTrackedSessionById,
          fetchSnapshot: (id, row) => row.encryption
            ? fetchServerSessionSnapshot(id, row.encryption.encryptionKey, row.encryption.encryptionVariant, true)
            : Promise.resolve(null),
        },
        input.sessionId,
        pid,
        tracked,
        { localId: input.localId, content },
        () => {
          const current = pidToTrackedSession.get(pid);
          if (
            !current?.encryption
            || current.happySessionId !== input.sessionId
            || current.encryption.encryptionVariant !== encryption.encryptionVariant
            || !Buffer.from(current.encryption.encryptionKey).equals(Buffer.from(encryption.encryptionKey))
          ) {
            throw new Error('Target session worker changed during delivery');
          }
        },
      );
    };

    sessionAutoResumeRuntime = createSessionAutoResumeCoordinator({
      stateFilePath: join(configuration.happyHomeDir, 'session-auto-resume', daemonAccountScope, 'state.json'),
      machineId,
      findSession: findTrackedSessionById,
      isLinkedChild: id => Boolean(sessionMailboxRuntime?.isLinkedChild(id)),
      isWorkerAlive: sessionId => Array.from(pidToTrackedSession.values()).some(row => row.happySessionId === sessionId),
      fetchSnapshot: (id, tracked) => tracked.encryption
        ? fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true)
        : Promise.resolve(null),
      hasNewHumanMessageAfterSeq,
      resumeSession: (sessionId, opts) => resumeManagedSession(sessionId, opts),
      deliverContinueMessage: ({ sessionId, localId, text, displayText }) => deliverManagedSessionPrompt({
        sessionId,
        localId,
        text,
        displayText,
        sentFrom: 'paws-session-auto-resume',
      }),
      onStatusMapChange: async statuses => {
        await apiMachine.updateDaemonState((current: DaemonState | null) => ({
          ...current,
          status: current?.status ?? 'running',
          sessionAutoResume: Object.keys(statuses).length > 0 ? statuses : undefined,
        }), { timeoutMs: 8_000 }).catch(error => {
          logger.debug('[AUTO RESUME] Failed syncing daemonState.sessionAutoResume:', error);
        });
      },
      onAlertPush: ({ sessionId, metadata, state, attempt, maxAttempts, errorCode, reason }) => {
        const sessionLabel = metadata.summary?.text?.trim()
          || metadata.path?.split(/[\\/]/).filter(Boolean).at(-1)
          || 'Session';
        const title = state === 'exhausted'
          ? `自动续跑已熔断 · ${sessionLabel}`
          : `会话中断需人工处理 · ${sessionLabel}`;
        const alternateEngine = metadata.flavor === 'codex' ? 'Claude' : 'Codex';
        const body = state === 'exhausted'
          ? `已自动续跑 ${attempt}/${maxAttempts} 次仍失败${reason ? `：${reason.slice(0, 120)}` : ''}。点开查看现场或切 ${alternateEngine} 继续。`
          : `检测到不可自动重试的错误（${errorCode ?? 'error'}）${reason ? `：${reason.slice(0, 120)}` : ''}`;
        try {
          api.push().sendToAllDevices(title, body, {
            sessionId,
            type: 'auto-resume-alert',
            url: `/session/${encodeURIComponent(sessionId)}`,
          });
        } catch (error) {
          logger.debug('[AUTO RESUME] Failed sending alert push notification:', error);
        }
      },
    });
    await sessionAutoResumeRuntime.load();

    prWatchRuntime = createPrWatchCoordinator({
      stateFilePath: join(configuration.happyHomeDir, 'pr-watch', daemonAccountScope, 'state.json'),
      machineId,
      findSession: findTrackedSessionById,
      isLinkedChild: id => Boolean(sessionMailboxRuntime?.isLinkedChild(id)),
      isWorkerAlive: sessionId => Array.from(pidToTrackedSession.values()).some(row => row.happySessionId === sessionId),
      fetchSnapshot: (id, tracked) => tracked.encryption
        ? fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true)
        : Promise.resolve(null),
      hasNewHumanMessageAfterSeq,
      resumeSession: sessionId => resumeManagedSession(sessionId),
      deliverSessionMessage: ({ sessionId, localId, text, displayText }) => deliverManagedSessionPrompt({
        sessionId,
        localId,
        text,
        displayText,
        sentFrom: 'paws-pr-watch',
      }),
      onStatusMapChange: async watches => {
        await apiMachine.updateDaemonState((current: DaemonState | null) => ({
          ...current,
          status: current?.status ?? 'running',
          prWatches: Object.keys(watches).length > 0 ? watches : undefined,
        }), { timeoutMs: 8_000 }).catch(error => {
          logger.debug('[PR WATCH] Failed syncing daemonState.prWatches:', error);
        });
        for (const [sid, snap] of Object.entries(watches)) {
          void stewardAutoAdvanceRuntime?.onPrWatchStateChanged(sid, snap).catch(error => {
            logger.debug('[STEWARD AUTO-ADVANCE] Failed handling PR Watch transition:', error);
          });
        }
      },
      onAlertPush: ({ sessionId, snapshot, kind }) => {
        const prTag = `PR #${snapshot.prNumber}`;
        let title: string;
        let body: string;
        if (kind === 'ready_to_merge') {
          title = `${prTag} CI 全绿，可合并`;
          body = `${snapshot.checks.passed}/${snapshot.checks.total} 项检查全部通过${snapshot.title ? ` · ${snapshot.title.slice(0, 80)}` : ''}。点开右侧面板确认 Squash 合并。`;
        } else if (kind === 'conflict') {
          title = `${prTag} 存在合并冲突`;
          body = snapshot.lastErrorSummary?.slice(0, 140) || `与 ${snapshot.baseRef} 存在冲突，点开查看详情。`;
        } else if (kind === 'ci_failed_watch_only') {
          title = `${prTag} CI 检查失败`;
          body = snapshot.lastErrorSummary?.slice(0, 140) || `${snapshot.checks.failed} 项检查失败（当前仅提醒模式）。`;
        } else {
          title = `${prTag} 自动修复已停机`;
          body = snapshot.lastErrorSummary?.slice(0, 140) || `已达自动修复上限（${snapshot.fixRound}/${snapshot.maxFixRounds}），需人工处理。`;
        }
        try {
          api.push().sendToAllDevices(title, body, {
            sessionId,
            type: 'pr-watch-alert',
            prUrl: snapshot.prUrl,
            url: `/session/${encodeURIComponent(sessionId)}`,
          });
        } catch (error) {
          logger.debug('[PR WATCH] Failed sending alert push notification:', error);
        }
      },
    });
    await prWatchRuntime.load();
    const initializedWorkflowRuntime = createWorkflowCoordinator({
      stateFilePath: join(configuration.happyHomeDir, 'workflows', daemonAccountScope, 'state.json'),
      resolveSessionFlavor: id => findTrackedSessionById(id)?.happySessionMetadataFromLocalWebhook?.flavor,
      resolveSessionDirectory: id => findTrackedSessionById(id)?.happySessionMetadataFromLocalWebhook?.path,
      isWorkerAlive: sessionId => Array.from(pidToTrackedSession.values()).some(row => row.happySessionId === sessionId),
      resumeSession: async sessionId => (await resumeManagedSession(sessionId)).type === 'success',
      readTaskView: (parentSessionId, taskId) => delegationRuntime?.getTaskView(parentSessionId, taskId),
      readBatchView: (parentSessionId, batchId) => delegationBatchRuntime?.getBatchView(parentSessionId, batchId),
      publishWorkflowRun: async (sessionId, run) => {
        const tracked = findTrackedSessionById(sessionId);
        if (!tracked?.encryption) return;
        const live = Array.from(pidToTrackedSession.values()).find(row => row.happySessionId === sessionId && row.pid > 0);
        if (live?.encryption && apiMachine.isConnected()) {
          try {
            await apiMachine.callSessionRpc(sessionId, live.encryption, 'workflow-run-publish', { run });
            return;
          } catch (error) {
            logger.debug('[WORKFLOW] Falling back to metadata CAS after session RPC failure:', error);
          }
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          const snapshot = await fetchServerSessionSnapshot(
            sessionId,
            tracked.encryption.encryptionKey,
            tracked.encryption.encryptionVariant,
            true,
          );
          if (!snapshot || !Number.isSafeInteger(snapshot.metadataVersion) || snapshot.metadataVersion! < 0) return;
          try {
            await apiMachine.compareAndSetSessionMetadata(sessionId, tracked.encryption, snapshot.metadataVersion!, {
              ...snapshot.metadata,
              workflowRunV1: run,
            });
            return;
          } catch (error) {
            if (attempt === 2) throw error;
          }
        }
      },
      deliverSessionMessage: async ({ sessionId, localId, text, displayText }) => {
        await deliverManagedSessionPrompt({
          sessionId,
          localId,
          text,
          displayText,
          sentFrom: 'paws-workflow',
        });
        return true;
      },
      onGateWaitingPush: ({ sessionId, run, node }) => {
        try {
          api.push().sendToAllDevices(
            `等待你拍板 · ${run.title.slice(0, 50)}`,
            `${node.title}：${(node.gate?.prompt ?? node.summary ?? '请确认下一步操作').slice(0, 120)}`,
            {
              sessionId,
              type: 'workflow-gate-waiting',
              url: `/session/${encodeURIComponent(sessionId)}`,
            },
          );
        } catch (error) {
          logger.debug('[WORKFLOW] Failed sending gate push notification:', error);
        }
      },
    });
    await initializedWorkflowRuntime.load();
    workflowRuntime = initializedWorkflowRuntime;
    delegationRuntime = await createDaemonDelegationRuntime({
      directory: join(configuration.happyHomeDir, 'delegation', daemonAccountScope),
      happyHomeDir: configuration.happyHomeDir,
      machineId, serverUrl: configuration.serverUrl, token: credentials.token, api, machineClient: apiMachine,
      idleSleep: childIdleSleep,
      isLinkedChild: id => Boolean(sessionMailboxRuntime?.isLinkedChild(id)),
      hooks: {
        onChildBound: info => {
          sessionMailboxRuntime?.registerLink({
            childSessionId: info.childSessionId,
            parentSessionId: info.parentSessionId,
            source: 'delegation',
            taskId: info.taskId,
            title: info.title,
            agent: info.agent,
          });
        },
        onTaskStatusChanged: info => {
          if (info.batchId) {
            delegationBatchRuntime?.onTaskEvent(info);
          }
          if (!info.batchId && !info.suppressParentMail) {
            void workflowRuntime?.onDelegatedTaskEvent(info).catch(error => {
              logger.debug('[WORKFLOW] Failed handling delegated task status change:', error);
            });
          }
        },
        onTaskSettled: info => {
          if (info.batchId || info.suppressParentMail) {
            delegationBatchRuntime?.onTaskEvent(info);
            return;
          }
          void workflowRuntime?.onDelegatedTaskEvent(info).catch(error => {
            logger.debug('[WORKFLOW] Failed handling delegated task settlement:', error);
          });
          void sessionMailboxRuntime?.handleTaskSettled(info).catch(error => {
            logger.warn('[SESSION MAILBOX] Auto-fallback task completion delivery failed', {
              taskId: info.task.id,
              version: info.version,
              error: error instanceof Error ? error.message : String(error),
            });
          });
        },
        onChildBusy: childSessionId => {
          childIdleSleep.cancel(childSessionId);
        },
      },
      findSession: findTrackedSessionById,
      retainRecoveredSession: recovered => {
        const id = recovered.happySessionId;
        if (!id || !Number.isSafeInteger(recovered.pid) || recovered.pid <= 0 || !recovered.encryption) throw new Error('Invalid recovered worker identity');
        const sameKey = (other: TrackedSession) => other.encryption?.encryptionVariant === recovered.encryption!.encryptionVariant
          && Buffer.from(other.encryption.encryptionKey).equals(Buffer.from(recovered.encryption!.encryptionKey));
        const active = pidToTrackedSession.get(recovered.pid);
        if (active) {
          if (active.happySessionId === id && sameKey(active)) return;
          throw new Error('Recovered PID is owned by another tracked session');
        }
        const retained = sessionIdToFinishedSession.get(id);
        if (!retained || retained.startedBy !== 'persisted' || retained.pid !== 0
          || retained.happySessionMetadataFromLocalWebhook?.hostPid !== recovered.pid || !sameKey(retained)) {
          throw new Error('Retained worker changed before recovery was confirmed');
        }
        // The runtime has just confirmed the fresh snapshot and encrypted
        // worker identity. Reuse existing process liveness/exit reconciliation
        // and protect this verified owner from unauthenticated /session-started clobber/eviction.
        pidToTrackedSession.set(recovered.pid, {
          ...retained,
          pid: recovered.pid,
          verifiedOwner: { processStartTime: readProcessStartTime(recovered.pid) },
        });
        sessionIdToFinishedSession.delete(id);
      },
      fetchSnapshot: (id, tracked) => tracked.encryption
        ? fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true)
        : Promise.resolve(null),
      spawn: spawnSession,
      resolveBot: botId => globalStewardBotService ? globalStewardBotService.resolveDelegatableBot(botId) : Promise.resolve(null),
      listDelegatableBots: () => globalStewardBotService ? globalStewardBotService.listDelegatableBots() : Promise.resolve([]),
    });
    delegationBatchRuntime = await createDelegationBatchService({
      directory: join(configuration.happyHomeDir, 'delegation', daemonAccountScope),
      deferStartupDispatch: true,
      deps: {
        resolveParent: (id, options) => delegationRuntime!.resolveParentForBatch(id, options),
        getRole: roleId => delegationRuntime!.getRole(roleId),
        startBatchTask: input => delegationRuntime!.startBatchTask(input),
        findTaskByRequestId: (parentId, requestId, expectedBatch) => delegationRuntime!.findTaskByRequestId(parentId, requestId, expectedBatch),
        isTaskWorkspaceSafeToReclaim: (parentId, taskId) => delegationRuntime!.isTaskWorkspaceSafeToReclaim(parentId, taskId),
        hasUnreadableTasks: () => delegationRuntime!.hasUnreadableTasks(),
        readBatchTask: (parentId, taskId) => delegationRuntime!.readBatchTask(parentId, taskId),
        cancelBatchTask: (parentId, taskId) => delegationRuntime!.cancelBatchTask(parentId, taskId),
        isChildProcessAlive: childId => delegationRuntime!.isChildProcessAlive(childId),
        publishBatches: async (parentId, batches) => {
          const boundBatchIds = workflowRuntime?.getBoundBatchIds(parentId) ?? [];
          for (const batchId of boundBatchIds) {
            const view = delegationBatchRuntime?.getBatchView(parentId, batchId);
            if (view) {
              void workflowRuntime?.onDelegationBatchUpdated(view).catch(error => {
                logger.debug('[WORKFLOW] Failed syncing delegation batch to workflow:', error);
              });
            }
          }
          await delegationRuntime!.publishBatches(parentId, batches);
        },
        deliverBatchSummary: input => sessionMailboxRuntime!.deliverBatchSummary(input),
      },
    });
    delegationRuntime.setBatchReadGuard((batchId, taskId) => Boolean(delegationBatchRuntime?.canReadBatchTaskResult(batchId, taskId)));
    stewardService = createStewardService({
      baseDir: join(configuration.happyHomeDir, 'steward', daemonAccountScope),
      hasStewardAssignment: (sessionId, logId) => delegationRuntime!.hasStewardAssignment(sessionId, logId),
      getSessionReviewContext: (sessionId) => delegationRuntime!.getSessionReviewContext(sessionId),
    });
    const recoverLivePersistedWorker = async (
      sessionId: string,
      preFetchedSnapshot?: { metadata: Metadata; active: boolean } | null,
    ): Promise<boolean> => {
      if (Array.from(pidToTrackedSession.values()).some(row => row.happySessionId === sessionId)) {
        return true;
      }
      const retained = sessionIdToFinishedSession.get(sessionId);
      if (!retained || retained.startedBy !== 'persisted' || retained.pid !== 0 || !retained.encryption) {
        return false;
      }
      const retainedMeta = retained.happySessionMetadataFromLocalWebhook;
      const hostPid = retainedMeta?.hostPid;
      if (!retainedMeta || retainedMeta.machineId !== machineId || !Number.isSafeInteger(hostPid) || !hostPid || hostPid <= 0) {
        return false;
      }
      if (!isLiveHappyWorkerProcess(hostPid)) {
        return false;
      }
      const sameKey = (other: TrackedSession) => Boolean(
        other.encryption
        && other.encryption.encryptionVariant === retained.encryption!.encryptionVariant
        && Buffer.from(other.encryption.encryptionKey).equals(Buffer.from(retained.encryption!.encryptionKey)),
      );
      const existingAtPid = pidToTrackedSession.get(hostPid);
      if (existingAtPid) {
        return existingAtPid.happySessionId === sessionId && sameKey(existingAtPid);
      }
      const snapshot = preFetchedSnapshot ?? await fetchServerSessionSnapshot(
        sessionId,
        retained.encryption.encryptionKey,
        retained.encryption.encryptionVariant,
        true,
      ).catch(() => null);
      if (
        !snapshot
        || snapshot.active !== true
        || snapshot.metadata.machineId !== machineId
        || snapshot.metadata.hostPid !== hostPid
        || snapshot.metadata.flavor !== retainedMeta.flavor
        || ['archived', 'archiveRequested'].includes(snapshot.metadata.lifecycleState ?? '')
      ) {
        return false;
      }
      // Re-verify post-await so concurrent recovery or PID claim never collides.
      if (sessionIdToFinishedSession.get(sessionId) !== retained || !isLiveHappyWorkerProcess(hostPid)) {
        return false;
      }
      const concurrentAtPid = pidToTrackedSession.get(hostPid);
      if (concurrentAtPid) {
        return concurrentAtPid.happySessionId === sessionId && sameKey(concurrentAtPid);
      }
      pidToTrackedSession.set(hostPid, {
        ...retained,
        happySessionMetadataFromLocalWebhook: snapshot.metadata,
        pid: hostPid,
        verifiedOwner: { processStartTime: readProcessStartTime(hostPid) },
      });
      sessionIdToFinishedSession.delete(sessionId);
      logger.debug(`[STEWARD AUTO-ADVANCE] Recovered live persisted worker for session ${sessionId} (PID ${hostPid})`);
      return true;
    };
    stewardAutoAdvanceRuntime = createStewardAutoAdvanceCoordinator({
      stateFilePath: join(configuration.happyHomeDir, 'steward', daemonAccountScope, 'auto-advance-state.json'),
      machineId,
      getStewardConfig: () => stewardService!.getConfig(),
      executor: stewardService.getExecutor(),
      findSession: findTrackedSessionById,
      isLinkedChild: id => Boolean(sessionMailboxRuntime?.isLinkedChild(id)),
      isWorkerAlive: sessionId => Array.from(pidToTrackedSession.values()).some(row => row.happySessionId === sessionId),
      recoverLiveWorker: recoverLivePersistedWorker,
      getPrWatch: sessionId => prWatchRuntime?.getSnapshot(sessionId) ?? null,
      fetchSnapshot: (id, tracked) => tracked.encryption
        ? fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true)
        : Promise.resolve(null),
      fetchTranscript: fetchDecryptedSessionTranscript,
      hasNewHumanMessageAfterSeq,
      deliverPrompt: ({ sessionId, localId, text, displayText }) => deliverManagedSessionPrompt({
        sessionId,
        localId,
        text,
        displayText,
        sentFrom: STEWARD_AUTO_ADVANCE_SENT_FROM,
      }),
      onStatusMapChange: async statuses => {
        if (!apiMachine.isConnected()) return;
        await apiMachine.updateDaemonState((current: DaemonState | null) => ({
          ...current,
          status: current?.status ?? 'running',
          stewardAutoAdvance: Object.keys(statuses).length > 0 ? statuses : undefined,
        }), { timeoutMs: 8_000 }).catch(error => {
          logger.debug('[STEWARD AUTO-ADVANCE] Failed syncing daemonState.stewardAutoAdvance:', error);
        });
      },
      onAlertPush: ({ sessionId, metadata, reason, summary, stepCount, maxSteps, locale }) => {
        const title = formatAutoAdvanceAlertPushTitle({
          reason,
          metadata,
          stepCount,
          maxSteps,
          locale,
        });
        try {
          api.push().sendToAllDevices(title, summary.slice(0, 160), {
            sessionId,
            type: 'steward-auto-advance-alert',
            reason,
            url: `/session/${encodeURIComponent(sessionId)}`,
          });
        } catch (error) {
          logger.debug('[STEWARD AUTO-ADVANCE] Failed sending alert push notification:', error);
        }
      },
    });
    await stewardAutoAdvanceRuntime.load();
    stewardService.setAutoAdvance(stewardAutoAdvanceRuntime);
    const resolveAuthorizedGoalProjects = async () => {
      const roots = await discoverGoalRoots(process.cwd(), os.homedir());
      return readGoalProjects(roots);
    };
    const canonicalizeExistingDir = async (rawPath?: string): Promise<string | undefined> => {
      const trimmed = rawPath?.trim();
      if (!trimmed) return undefined;
      try {
        const resolved = await fs.realpath(trimmed);
        const info = await fs.lstat(resolved);
        return info.isDirectory() ? resolved : undefined;
      } catch {
        return undefined;
      }
    };
    const authorizeGoalProjectForBot = async (input: { projectPath: string; featurePath?: string }) => {
      const candidateProject = await fs.realpath(input.projectPath.trim()).catch(() => null);
      if (!candidateProject) return null;
      const projects = await resolveAuthorizedGoalProjects().catch(() => []);
      for (const project of projects) {
        const realProject = await fs.realpath(project.projectPath).catch(() => project.projectPath);
        if (realProject !== candidateProject) continue;
        let resolvedFeaturePath: string | undefined;
        let resolvedFeatureTitle: string | undefined;
        if (input.featurePath?.trim()) {
          const candidateFeature = await fs.realpath(input.featurePath.trim()).catch(() => null);
          if (!candidateFeature) return null;
          const allFeatures = [
            ...(project.direct ? [project.direct] : []),
            ...project.features,
          ];
          const matched = await Promise.all(allFeatures.map(async entry => ({
            entry,
            real: await fs.realpath(entry.featurePath).catch(() => entry.featurePath),
          }))).then(rows => rows.find(row => row.real === candidateFeature));
          if (!matched) return null;
          resolvedFeaturePath = matched.real;
          resolvedFeatureTitle = matched.entry.title;
        }
        const canonicalEngineering = await canonicalizeExistingDir(project.engineeringPath);
        return {
          projectPath: realProject,
          title: project.title,
          ...(resolvedFeaturePath ? { featurePath: resolvedFeaturePath } : {}),
          ...(resolvedFeatureTitle ? { featureTitle: resolvedFeatureTitle } : {}),
          ...(canonicalEngineering ? { engineeringPath: canonicalEngineering } : {}),
        };
      }
      return null;
    };
    const authorizeProjectScopeForBot = async (scopePath: string) => {
      const candidate = await fs.realpath(scopePath.trim()).catch(() => null);
      if (!candidate) return null;
      const projects = await resolveAuthorizedGoalProjects().catch(() => []);
      for (const project of projects) {
        const realProject = await fs.realpath(project.projectPath).catch(() => project.projectPath);
        const canonicalEngineering = await canonicalizeExistingDir(project.engineeringPath);
        if (realProject === candidate) {
          return {
            scopePath: realProject,
            defaultGoalProject: {
              projectPath: realProject,
              title: project.title,
              ...(canonicalEngineering ? { engineeringPath: canonicalEngineering } : {}),
            },
          };
        }
        const featureEntries = [
          ...(project.direct ? [project.direct] : []),
          ...project.features,
        ];
        for (const feature of featureEntries) {
          const realFeature = await fs.realpath(feature.featurePath).catch(() => feature.featurePath);
          if (realFeature === candidate) {
            return {
              scopePath: realFeature,
              defaultGoalProject: {
                projectPath: realProject,
                title: project.title,
                featurePath: realFeature,
                featureTitle: feature.title,
                ...(canonicalEngineering ? { engineeringPath: canonicalEngineering } : {}),
              },
            };
          }
        }
      }
      return null;
    };
    const authorizeThreadSessionForBot = async (input: { sessionId: string; botId?: string; scopePath: string }): Promise<boolean> => {
      const tracked = findTrackedSessionById(input.sessionId);
      const trackedMeta = tracked?.happySessionMetadataFromLocalWebhook;
      if (trackedMeta) {
        if (trackedMeta.delegatedTask || trackedMeta.parentSessionId || trackedMeta.application) {
          return false;
        }
        if (input.botId) {
          return trackedMeta.stewardBot?.scope === 'global' && trackedMeta.stewardBot.botId === input.botId;
        }
        if (trackedMeta.goalBoard?.stewardBot !== true || Boolean(trackedMeta.stewardBot)) {
          return false;
        }
        const trackedFeature = trackedMeta.goalBoard.featurePath?.trim();
        if (!trackedFeature) return false;
        const [realTracked, realExpected] = await Promise.all([
          fs.realpath(trackedFeature).catch(() => null),
          fs.realpath(input.scopePath).catch(() => input.scopePath),
        ]);
        return Boolean(realTracked && realTracked === realExpected);
      }
      const recordedScope = await getRecordedStewardBotScope(input.sessionId).catch(() => null);
      if (!recordedScope) return false;
      const [realRecorded, realExpected] = await Promise.all([
        fs.realpath(recordedScope).catch(() => recordedScope),
        fs.realpath(input.scopePath).catch(() => input.scopePath),
      ]);
      return realRecorded === realExpected;
    };
    const verifyHandoffSourceForBot = async (sourceSessionId: string): Promise<{
      allowed: true;
      tracked: TrackedSession & { encryption: SessionEncryptionData };
      snapshot: NonNullable<Awaited<ReturnType<typeof fetchServerSessionSnapshot>>>;
    } | { allowed: false; reason: string }> => {
      const sourceTracked = findTrackedSessionById(sourceSessionId);
      if (!sourceTracked || sourceTracked.happySessionId !== sourceSessionId || !sourceTracked.encryption) {
        return { allowed: false, reason: 'Source session history is not retained in this daemon instance.' };
      }
      const sourceSnapshot = await fetchServerSessionSnapshot(
        sourceSessionId,
        sourceTracked.encryption.encryptionKey,
        sourceTracked.encryption.encryptionVariant,
        true,
      );
      if (!sourceSnapshot) {
        return { allowed: false, reason: 'Unable to read encrypted source session snapshot.' };
      }
      const sm = sourceSnapshot.metadata;
      if (
        sm.machineId !== machineId
        || sm.lifecycleState === 'archived'
        || sm.lifecycleState === 'archiveRequested'
        || sm.application
        || sm.sandbox?.enabled
        || sm.stewardBot
        || sm.goalBoard?.stewardBot
        || sm.delegatedTask
        || sm.parentSessionId
        || sm.linkedChildSession
        || sm.conversationSwitch
        || sm.conversationDeletePlan
      ) {
        return { allowed: false, reason: 'Source session is ineligible for lossless handoff mounting.' };
      }
      const recordedSteward = await isRecordedStewardBotIdentity({
        sessionId: sourceSessionId,
        codexThreadId: sm.codexThreadId,
        claudeSessionId: sm.claudeSessionId,
      }).catch(() => true);
      if (recordedSteward) {
        return { allowed: false, reason: 'Steward Bot sessions cannot be mounted as ordinary handoff sources.' };
      }
      return {
        allowed: true,
        tracked: sourceTracked as TrackedSession & { encryption: SessionEncryptionData },
        snapshot: sourceSnapshot,
      };
    };
    const authorizeHandoffSourceForBot = async (sourceSessionId: string): Promise<{ allowed: boolean; reason?: string }> => {
      const check = await verifyHandoffSourceForBot(sourceSessionId);
      return check.allowed ? { allowed: true } : { allowed: false, reason: check.reason };
    };
    const mountHandoffHistoryForBot = async (input: {
      sourceSessionId: string;
      targetSessionId: string;
    }): Promise<import('@slopus/happy-wire').StewardBotHandoffSnapshot> => {
      const metadataOnly = (reason: string): import('@slopus/happy-wire').StewardBotHandoffSnapshot => ({
        sourceSessionId: input.sourceSessionId,
        status: 'metadata-only',
        reason,
        mountedAt: Date.now(),
      });
      if (input.sourceSessionId === input.targetSessionId) {
        return metadataOnly('Source and target sessions are identical.');
      }
      const sourceCheck = await verifyHandoffSourceForBot(input.sourceSessionId);
      if (!sourceCheck.allowed) {
        return metadataOnly(sourceCheck.reason);
      }

      const targetTracked = findTrackedSessionById(input.targetSessionId);
      if (!targetTracked || targetTracked.happySessionId !== input.targetSessionId || !targetTracked.encryption || !targetTracked.pid) {
        return metadataOnly('Target Steward Bot worker encryption is unavailable.');
      }
      const targetPid = targetTracked.pid;
      let targetSnapshot: Awaited<ReturnType<typeof fetchServerSessionSnapshot>> = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        targetSnapshot = await fetchServerSessionSnapshot(
          input.targetSessionId,
          targetTracked.encryption.encryptionKey,
          targetTracked.encryption.encryptionVariant,
          true,
        );
        if (targetSnapshot?.metadata.portableContextProtocol === 1) break;
        await new Promise(resolveWait => setTimeout(resolveWait, 250));
      }
      if (
        !targetSnapshot
        || targetSnapshot.metadata.portableContextProtocol !== 1
        || targetSnapshot.metadata.machineId !== machineId
        || targetSnapshot.metadata.hostPid !== targetPid
        || targetSnapshot.metadata.lifecycleState === 'archived'
        || targetSnapshot.metadata.lifecycleState === 'archiveRequested'
        || !targetSnapshot.metadata.stewardBot
      ) {
        return metadataOnly('Target Steward Bot worker identity or portableContextProtocol=1 could not be verified.');
      }

      const assertHandoffCurrent = async () => {
        const currentSource = await verifyHandoffSourceForBot(input.sourceSessionId);
        if (!currentSource.allowed) {
          throw new Error(currentSource.reason);
        }
        const currentTarget = findTrackedSessionById(input.targetSessionId);
        if (!currentTarget || currentTarget.happySessionId !== input.targetSessionId || currentTarget.pid !== targetPid || !currentTarget.encryption) {
          throw new Error('Target Steward Bot worker changed during handoff mount.');
        }
        const freshTarget = await fetchServerSessionSnapshot(
          input.targetSessionId,
          currentTarget.encryption.encryptionKey,
          currentTarget.encryption.encryptionVariant,
          true,
        );
        if (
          !freshTarget
          || freshTarget.metadata.machineId !== machineId
          || freshTarget.metadata.hostPid !== targetPid
          || freshTarget.metadata.lifecycleState === 'archived'
          || freshTarget.metadata.lifecycleState === 'archiveRequested'
          || !freshTarget.metadata.stewardBot
        ) {
          throw new Error('Target Steward Bot session identity changed during handoff mount.');
        }
      };

      const prepared = await buildFrozenParentArchive({
        happyHomeDir: configuration.happyHomeDir,
        serverUrl: configuration.serverUrl,
        token: credentials.token,
        parentId: input.sourceSessionId,
        parentMetadata: sourceCheck.snapshot.metadata,
        encryptionKey: sourceCheck.tracked.encryption.encryptionKey,
        encryptionVariant: sourceCheck.tracked.encryption.encryptionVariant,
        previewByteCap: 3600,
        assertCurrent: assertHandoffCurrent,
      });
      const mounted = await mountFrozenArchiveToChild({
        serverUrl: configuration.serverUrl,
        token: credentials.token,
        parentId: input.sourceSessionId,
        childId: input.targetSessionId,
        childPid: targetPid,
        childMetadata: targetSnapshot.metadata,
        childEncryption: targetTracked.encryption,
        archive: prepared.archive,
        sha256: prepared.sha256,
        callSessionRpc: (id, enc, method, body, timeoutMs) =>
          apiMachine.callSessionRpc(id, enc, method, body, timeoutMs),
        assertCurrent: assertHandoffCurrent,
      });
      const trimmedPreview = prepared.previewText.trim();
      return {
        sourceSessionId: input.sourceSessionId,
        status: 'mounted',
        snapshotId: mounted.descriptor.id,
        itemCount: prepared.summary.itemCount,
        attachmentCount: prepared.summary.attachmentCount,
        ...(trimmedPreview ? { previewExcerpt: trimmedPreview.slice(0, 3800) } : {}),
        mountedAt: Date.now(),
      };
    };
    globalStewardBotService = createGlobalStewardBotService({
      botsRoot: join(configuration.happyHomeDir, 'bots', daemonAccountScope),
      defaultWorkingDirectory: os.homedir(),
      spawn: spawnSession,
      authorizeGoalProject: authorizeGoalProjectForBot,
      authorizeProjectScope: authorizeProjectScopeForBot,
      authorizeThreadSession: authorizeThreadSessionForBot,
      authorizeHandoffSource: authorizeHandoffSourceForBot,
      mountHandoffHistory: mountHandoffHistoryForBot,
    });
    const nativeHooks = createOwnerNativeSessionHooks({
      serverUrl: configuration.serverUrl, credentials, machine,
      resolveSessionEncryption: id => findTrackedSessionById(id)?.encryption ?? null,
      start: async input => {
        try {
          if (input.binding.machineId !== machineId) throw new Error('permission-denied');
          if (input.sessionId) {
            const tracked = findTrackedSessionById(input.sessionId);
            if (!tracked?.happySessionMetadataFromLocalWebhook) throw new Error('Native session is not tracked');
            const policy = await nativePolicyStore.forSession(input.sessionId, tracked.happySessionMetadataFromLocalWebhook);
            if (!policy || JSON.stringify(policy.binding) !== JSON.stringify(ExecutionBindingSchema.parse(input.binding)) || policy.systemPrompt !== input.systemPrompt) throw new Error('Application policy changed');
            const resumed = await resumeSession(input.sessionId);
            return resumed.type === 'requestToApproveDirectoryCreation' ? { type: 'error', errorMessage: 'Native session directory unavailable' } : resumed;
          }
          const policy: NativeLaunchPolicy = { binding: input.binding, systemPrompt: input.systemPrompt, directory: input.directory };
          if (input.binding.engine === 'codex' && !input.codexSessionGrant) throw new Error('Exact Codex account grant required');
          if (input.binding.engine === 'claude') await verifyClaudeIdentity(input.binding, 'claude', process.env, input.directory, AbortSignal.timeout(5000));
          await nativePolicyStore.save(policy);
          const environmentVariables = nativeSessionReconnectEnvironment(policy,
            [...sessionIdToFinishedSession.values(), ...pidToTrackedSession.values()],
            pid => { try { process.kill(pid, 0); return true; } catch { return false; } });
          const result = await spawnSession({ directory: input.directory, agent: input.binding.engine, codexSessionGrant: input.codexSessionGrant, nativeApplicationPolicy: policy, nativeReconnectEnvironment: environmentVariables });
          if (result.type === 'success') await nativePolicyStore.save({ ...policy, sessionId: result.sessionId });
          return result.type === 'requestToApproveDirectoryCreation' ? { type: 'error', errorMessage: 'Native session directory unavailable' } : result;
        } catch (error) { return { type: 'error', errorMessage: error instanceof Error ? error.message : 'Native launch failed' }; }
      },
    });
    apiMachine.setNativeSessionHooks(nativeHooks);


    let lastCodexUsageScanAt = 0;
    let lastImmediateCodexUsageScanAt = 0;
    let lastCodexUsageSignature: string | null = null;
    let lastFullCodexUsageDayKey: string | null = null;
    let lastFullCodexUsageProfilesKey: string | null = null;
    let lastFullCodexUsage: CodexUsageSnapshot | null = null;
    let lastFullCodexAccountUsage: Array<{ profileId: string; usage: CodexUsageSnapshot }> | null = null;
    const codexUsageRefreshIntervalMs = parseInt(process.env.HAPPY_CODEX_USAGE_REFRESH_INTERVAL || '300000');
    const codexUsageSyncLock = new AsyncLock();
    const codexAccountHistoryRoot = join(configuration.happyHomeDir, 'codex-session-cache');
    const currentLocalDateKey = (nowMs: number): string => {
      const parts = new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(nowMs));
      let year = '';
      let month = '';
      let day = '';
      for (const part of parts) {
        if (part.type === 'year') year = part.value;
        else if (part.type === 'month') month = part.value;
        else if (part.type === 'day') day = part.value;
      }
      return `${year}-${month}-${day}`;
    };
    let lastAgentUsageScanAt = 0;
    let lastImmediateAgentUsageScanAt = 0;
    let lastAgentUsageSnapshot: AgentUsageSnapshot | null = null;
    const agentUsageRefreshIntervalMs = parseInt(process.env.HAPPY_AGENT_USAGE_REFRESH_INTERVAL || '900000');
    const AGENT_USAGE_STATE_ACK_TIMEOUT_MS = 10_000;
    const inFlightByProviderMode = new Map<string, Promise<AgentUsagePatch>>();
    let codexQuotaProbeQueue: Promise<unknown> = Promise.resolve();

    const updateDaemonStateBounded = async (updater: (state: DaemonState | null) => DaemonState): Promise<boolean> => {
      try {
        await apiMachine.updateDaemonState(updater, { timeoutMs: AGENT_USAGE_STATE_ACK_TIMEOUT_MS });
        return true;
      } catch (error) {
        logger.debug('[DAEMON RUN] Bounded daemonState update ended before ACK', error);
        return false;
      }
    };

    const collectCodexAccountUsage = async (maxDays: number) => {
      await Promise.allSettled([...codexLaunches.values()].map((launch) => launch.retainUsageHistory()));
      return collectRetainedCodexAccountUsage(codexAccountHistoryRoot, { maxDays });
    };
    const syncCodexUsage = async (force: boolean = false): Promise<void> => codexUsageSyncLock.inLock(async () => {
        const now = Date.now();
        if (!force && now - lastCodexUsageScanAt < codexUsageRefreshIntervalMs) {
          return;
        }
        if (!apiMachine.isConnected()) {
          return;
        }

        lastCodexUsageScanAt = now;
        try {
          const todayKey = currentLocalDateKey(now);
          let codexAccountUsage: Array<{ profileId: string; usage: CodexUsageSnapshot }> | null = null;
          let codexUsage: CodexUsageSnapshot | null = null;

          // After today's 365-day baseline is established, routine 5-minute syncs only scan the
          // last 2 local days and merge into the cached baseline, avoiding repeated multi-GB scans.
          if (
            !force
            && lastFullCodexUsage
            && lastFullCodexAccountUsage
            && lastFullCodexUsageDayKey === todayKey
          ) {
            const recentAccountUsage = await collectCodexAccountUsage(2);
            const profilesKey = recentAccountUsage.map((entry) => entry.profileId).join(',');
            if (profilesKey === lastFullCodexUsageProfilesKey) {
              const recentCodexUsage = await collectCodexUsageSnapshot({
                maxDays: 2,
                additionalCodexHomes: recentAccountUsage.map((entry) => entry.usage.codexHome),
              });
              const previousByProfile = new Map(lastFullCodexAccountUsage.map((entry) => [entry.profileId, entry.usage]));
              codexAccountUsage = recentAccountUsage.map((entry) => ({
                profileId: entry.profileId,
                usage: mergeRecentCodexUsageSnapshot(previousByProfile.get(entry.profileId), entry.usage, { mergeDays: 2 }),
              }));
              codexUsage = mergeRecentCodexUsageSnapshot(lastFullCodexUsage, recentCodexUsage, { mergeDays: 2 });
            }
          }

          if (!codexAccountUsage || !codexUsage) {
            codexAccountUsage = await collectCodexAccountUsage(365);
            codexUsage = await collectCodexUsageSnapshot({
              additionalCodexHomes: codexAccountUsage.map((entry) => entry.usage.codexHome),
            });
          }

          lastFullCodexUsage = codexUsage;
          lastFullCodexAccountUsage = codexAccountUsage;
          lastFullCodexUsageDayKey = todayKey;
          lastFullCodexUsageProfilesKey = codexAccountUsage.map((entry) => entry.profileId).join(',');

          const signature = JSON.stringify([
            codexUsageSignature(codexUsage),
            codexAccountUsage.map((entry) => [entry.profileId, codexUsageSignature(entry.usage)]),
          ]);
          if (!force && signature === lastCodexUsageSignature) {
            return;
          }
          const finalCodexUsage = codexUsage;
          const finalCodexAccountUsage = codexAccountUsage;
          const acked = await updateDaemonStateBounded((state: DaemonState | null) => {
            const codexAccountWindows = buildCodexAccountWindowsFromUsage(
              finalCodexAccountUsage,
              undefined,
              machineId,
            );
            const hasAccountWindows = Object.keys(codexAccountWindows).length > 0;
            const baseline = mergeAgentUsageBaselines(state?.agentUsage, lastAgentUsageSnapshot);
            const agentUsage = hasAccountWindows
              ? mergeAgentUsageSnapshots(baseline, {
                scannedAt: Math.max(now, ...Object.values(codexAccountWindows).map((entry) => entry.updatedAt)),
                codexAccountWindows,
              })
              : baseline ?? undefined;
            if (agentUsage) {
              lastAgentUsageSnapshot = agentUsage;
            }
            return {
              ...(state || {}),
              status: state?.status || 'running',
              pid: process.pid,
              httpPort: controlPort,
              startedAt: state?.startedAt || Date.now(),
              codexUsage: finalCodexUsage,
              codexAccountUsage: finalCodexAccountUsage,
              ...(agentUsage ? { agentUsage } : {}),
            };
          });
          if (acked) {
            lastCodexUsageSignature = signature;
          }
        } catch (error) {
          logger.debug('[DAEMON RUN] Failed to sync Codex usage snapshot', error);
        }
    });
    const refreshCodexUsage = async (): Promise<void> => codexUsageSyncLock.inLock(async () => {
      const now = Date.now();
      if (now - lastImmediateCodexUsageScanAt < 5000 || !apiMachine.isConnected()) {
        return;
      }

      const recentCodexAccountUsage = await collectCodexAccountUsage(1);
      const recentCodexUsage = await collectCodexUsageSnapshot({
        maxDays: 1,
        additionalCodexHomes: recentCodexAccountUsage.map((entry) => entry.usage.codexHome),
      });
      let pendingSignature: string | null = null;
      let mergedCodexUsage: CodexUsageSnapshot | null = null;
      let mergedCodexAccountUsage: Array<{ profileId: string; usage: CodexUsageSnapshot }> | null = null;
      const acked = await updateDaemonStateBounded((state: DaemonState | null) => {
        const codexUsage = mergeRecentCodexUsageSnapshot(state?.codexUsage ?? lastFullCodexUsage, recentCodexUsage);
        const previousByProfile = new Map((state?.codexAccountUsage ?? lastFullCodexAccountUsage ?? []).map((entry) => [entry.profileId, entry.usage]));
        const codexAccountUsage = recentCodexAccountUsage.map((entry) => ({
          profileId: entry.profileId,
          usage: mergeRecentCodexUsageSnapshot(previousByProfile.get(entry.profileId), entry.usage),
        }));
        mergedCodexUsage = codexUsage;
        mergedCodexAccountUsage = codexAccountUsage;
        pendingSignature = JSON.stringify([
          codexUsageSignature(codexUsage),
          codexAccountUsage.map((entry) => [entry.profileId, codexUsageSignature(entry.usage)]),
        ]);
        const codexAccountWindows = buildCodexAccountWindowsFromUsage(
          codexAccountUsage,
          undefined,
          machineId,
        );
        const baseline = mergeAgentUsageBaselines(state?.agentUsage, lastAgentUsageSnapshot);
        const agentUsage = Object.keys(codexAccountWindows).length > 0
          ? mergeAgentUsageSnapshots(baseline, {
            scannedAt: Math.max(now, ...Object.values(codexAccountWindows).map((entry) => entry.updatedAt)),
            codexAccountWindows,
          })
          : baseline ?? undefined;
        if (agentUsage) {
          lastAgentUsageSnapshot = agentUsage;
        }
        return {
          ...(state || {}),
          status: state?.status || 'running',
          pid: process.pid,
          httpPort: controlPort,
          startedAt: state?.startedAt || Date.now(),
          codexUsage,
          codexAccountUsage,
          ...(agentUsage ? { agentUsage } : {}),
        };
      });
      if (!acked) {
        throw new Error('Failed to persist Codex usage snapshot');
      }
      lastImmediateCodexUsageScanAt = now;
      lastCodexUsageScanAt = now;
      if (mergedCodexUsage && mergedCodexAccountUsage && lastFullCodexUsageDayKey === currentLocalDateKey(now)) {
        const profilesKey = (mergedCodexAccountUsage as Array<{ profileId: string; usage: CodexUsageSnapshot }>).map((entry) => entry.profileId).join(',');
        if (profilesKey === lastFullCodexUsageProfilesKey) {
          lastFullCodexUsage = mergedCodexUsage;
          lastFullCodexAccountUsage = mergedCodexAccountUsage;
        }
      }
      if (pendingSignature) {
        lastCodexUsageSignature = pendingSignature;
      }
    });

    const syncAgentUsage = async (
      options: {
        force?: boolean;
        providers?: AgentUsageProviderId[];
        probeLocalCodex?: boolean;
        allowClaudeKeychain?: boolean;
        awaitPersist?: boolean;
      } = {},
    ): Promise<AgentUsageSnapshot | null> => {
      const now = Date.now();
      const isTargeted = Boolean(options.providers && options.providers.length > 0);
      if (!options.force && !isTargeted && now - lastAgentUsageScanAt < agentUsageRefreshIntervalMs) {
        return mergeAgentUsageBaselines(machine.daemonState?.agentUsage, lastAgentUsageSnapshot);
      }
      if (!apiMachine.isConnected()) {
        return mergeAgentUsageBaselines(machine.daemonState?.agentUsage, lastAgentUsageSnapshot);
      }
      if (!isTargeted) {
        lastAgentUsageScanAt = now;
      }

      const requestedProviders: AgentUsageProviderId[] = isTargeted
        ? [...new Set(options.providers!)]
        : ['codex', 'antigravity', 'claude'];

      try {
        // Coalesce concurrent requests per (provider, execution mode) so overlapping manual refreshes
        // share one probe, while an interactive manual refresh NEVER coalesces onto a background scan
        // that skips local Codex probing or Claude Keychain reads.
        // Commit each provider's patch into `lastAgentUsageSnapshot` BEFORE deleting its dedup entry
        // so a fast Claude 429 cooldown is immediately visible to concurrent callers even while
        // another slow provider (e.g. cold-start Antigravity) is still running.
        const INTERACTIVE_RPC_WAIT_BUDGET_MS = 24_000;
        const providerPromises = requestedProviders.map((providerId) => {
          const probeLocal = providerId === 'codex' && options.probeLocalCodex === true;
          const allowKeychain = providerId === 'claude' && options.allowClaudeKeychain === true;
          const dedupKey = `${providerId}:${probeLocal ? 'probe' : 'bg'}:${allowKeychain ? 'kc' : 'nokc'}`;
          const existing = inFlightByProviderMode.get(dedupKey);
          if (existing) {
            return { providerId, promise: existing };
          }
          const currentState = machine.daemonState;
          const p = collectAgentUsagePatch({
            previous: mergeAgentUsageBaselines(currentState?.agentUsage, lastAgentUsageSnapshot),
            providers: [providerId],
            codexAccountUsage: providerId === 'codex' ? currentState?.codexAccountUsage : undefined,
            probeLocalCodex: probeLocal,
            allowClaudeKeychain: allowKeychain,
            machineId,
          }).then((patch) => {
            lastAgentUsageSnapshot = mergeAgentUsageSnapshots(
              mergeAgentUsageBaselines(machine.daemonState?.agentUsage, lastAgentUsageSnapshot),
              patch,
            );
            return patch;
          }).finally(() => {
            inFlightByProviderMode.delete(dedupKey);
          });
          inFlightByProviderMode.set(dedupKey, p);
          return { providerId, promise: p };
        });

        let providerPatches: AgentUsagePatch[];
        if (options.awaitPersist === false) {
          // Enforce a hard per-RPC wait budget below the server's 30s RPC relay timeout so one
          // slow provider never blocks returning already-completed providers in Refresh All.
          let budgetTimer: ReturnType<typeof setTimeout> | null = null;
          const budgetExpired = new Promise<'timeout'>((resolve) => {
            budgetTimer = setTimeout(() => resolve('timeout'), INTERACTIVE_RPC_WAIT_BUDGET_MS);
            budgetTimer.unref?.();
          });
          const settledByProvider = new Map<AgentUsageProviderId, AgentUsagePatch>();
          const tracked = providerPromises.map(({ providerId, promise }) => promise.then((patch) => {
            settledByProvider.set(providerId, patch);
          }));
          const raceOutcome = await Promise.race([
            Promise.all(tracked).then(() => 'done' as const),
            budgetExpired,
          ]);
          if (budgetTimer) clearTimeout(budgetTimer);
          const timedOutAt = Date.now();
          providerPatches = requestedProviders.map((providerId) => {
            const done = settledByProvider.get(providerId);
            if (done) return done;
            // Report timeout for still-pending provider in this RPC reply without clobbering
            // `lastAgentUsageSnapshot` (when the slow probe finishes, it persists normally).
            const existingSnap = mergeAgentUsageBaselines(
              machine.daemonState?.agentUsage,
              lastAgentUsageSnapshot,
            )?.providers[providerId];
            if (existingSnap && existingSnap.status === 'ok' && existingSnap.windows.length > 0) {
              return {
                scannedAt: timedOutAt,
                providers: {
                  [providerId]: {
                    ...existingSnap,
                    checkedAt: timedOutAt,
                    stale: true,
                    errorCode: 'timeout' as const,
                  },
                },
              };
            }
            return {
              scannedAt: timedOutAt,
              providers: {
                [providerId]: {
                  provider: providerId,
                  status: 'error' as const,
                  updatedAt: timedOutAt,
                  checkedAt: timedOutAt,
                  windows: [],
                  errorCode: 'timeout' as const,
                },
              },
            };
          });
          if (raceOutcome === 'timeout') {
            // Persist already-completed providers now, and persist again once slow probes settle.
            const persistLatest = () => updateDaemonStateBounded((state: DaemonState | null) => {
              const next = mergeAgentUsageBaselines(state?.agentUsage, lastAgentUsageSnapshot);
              return {
                ...(state || {}),
                status: state?.status || 'running',
                pid: process.pid,
                httpPort: controlPort,
                startedAt: state?.startedAt || Date.now(),
                ...(next ? { agentUsage: next } : {}),
              };
            });
            void persistLatest();
            // Persist each slow provider independently as soon as it finishes so a wedged peer
            // never blocks persisting another provider's late completion.
            for (const { providerId, promise } of providerPromises) {
              if (!settledByProvider.has(providerId)) {
                void promise.then(() => persistLatest(), () => undefined);
              }
            }
            let partialResult: AgentUsageSnapshot | null = mergeAgentUsageBaselines(
              machine.daemonState?.agentUsage,
              lastAgentUsageSnapshot,
            );
            for (const patch of providerPatches) {
              partialResult = mergeAgentUsageSnapshots(partialResult, patch);
            }
            return partialResult;
          }
        } else {
          providerPatches = await Promise.all(providerPromises.map((entry) => entry.promise));
        }

        let localMerged: AgentUsageSnapshot | null = mergeAgentUsageBaselines(
          machine.daemonState?.agentUsage,
          lastAgentUsageSnapshot,
        );
        for (const patch of providerPatches) {
          localMerged = mergeAgentUsageSnapshots(localMerged, patch);
        }
        if (localMerged) {
          lastAgentUsageSnapshot = localMerged;
        }

        let mergedResult: AgentUsageSnapshot | null = localMerged;
        const persistPromise = updateDaemonStateBounded((state: DaemonState | null) => {
          let next: AgentUsageSnapshot | null = mergeAgentUsageBaselines(state?.agentUsage, lastAgentUsageSnapshot);
          for (const patch of providerPatches) {
            next = mergeAgentUsageSnapshots(next, patch);
          }
          if (next) {
            mergedResult = next;
            lastAgentUsageSnapshot = next;
          }
          return {
            ...(state || {}),
            status: state?.status || 'running',
            pid: process.pid,
            httpPort: controlPort,
            startedAt: state?.startedAt || Date.now(),
            ...(next ? { agentUsage: next } : {}),
          };
        });
        // Interactive RPC callers already receive `mergedResult` directly in the RPC payload;
        // persist to `daemonState` asynchronously so a slow/lost ACK never pushes a valid probe
        // past the server's 30s RPC relay timeout.
        if (options.awaitPersist !== false) {
          await persistPromise;
        } else {
          void persistPromise;
        }
        return mergedResult;
      } catch (error) {
        logger.debug('[DAEMON RUN] Failed to sync multi-agent usage snapshot', error);
        throw error;
      }
    };

    const refreshAgentUsage = async (
      params?: { providers?: AgentUsageProviderId[]; force?: boolean },
    ): Promise<{ type: 'success'; agentUsage: AgentUsageSnapshot } | { type: 'error'; error: string }> => {
      const now = Date.now();
      const targeted = Boolean(params?.providers && params.providers.length > 0);
      if (!targeted && now - lastImmediateAgentUsageScanAt < 5000 && (machine.daemonState?.agentUsage || lastAgentUsageSnapshot)) {
        const cached = mergeAgentUsageBaselines(machine.daemonState?.agentUsage, lastAgentUsageSnapshot);
        if (cached) {
          return { type: 'success', agentUsage: cached };
        }
      }
      if (!targeted) {
        lastImmediateAgentUsageScanAt = now;
      }
      try {
        const snapshot = await syncAgentUsage({
          force: true,
          providers: params?.providers,
          probeLocalCodex: !targeted || params?.providers?.includes('codex'),
          allowClaudeKeychain: true,
          awaitPersist: false,
        });
        if (!snapshot) {
          return { type: 'error', error: 'Agent usage refresh returned no snapshot' };
        }
        return { type: 'success', agentUsage: snapshot };
      } catch (error) {
        return {
          type: 'error',
          error: error instanceof Error ? error.message : 'Agent usage refresh failed',
        };
      }
    };

    const CODEX_PROBE_QUEUE_WAIT_BUDGET_MS = 8_000;
    const CODEX_PROBE_END_TO_END_BUDGET_MS = 50_000;
    let codexQuotaProbeInFlight = false;
    let codexQuotaProbeShuttingDown = false;
    const refreshBoundCodexAccountQuota = async (grant: string) => {
      if (codexQuotaProbeShuttingDown) {
        return {
          type: 'error' as const,
          errorMessage: 'Daemon is shutting down; please retry after reconnect.',
        };
      }
      // Serialize managed Codex quota probes on this daemon with a hard queue-wait deadline
      // and a single end-to-end budget (50s) well inside the 55s server relay and 60s grant TTL.
      const rpcDeadlineMs = Date.now() + CODEX_PROBE_END_TO_END_BUDGET_MS;
      const waitDeadline = Date.now() + CODEX_PROBE_QUEUE_WAIT_BUDGET_MS;
      while (codexQuotaProbeInFlight) {
        if (codexQuotaProbeShuttingDown) {
          return {
            type: 'error' as const,
            errorMessage: 'Daemon is shutting down; please retry after reconnect.',
          };
        }
        const remaining = waitDeadline - Date.now();
        if (remaining <= 0) {
          return {
            type: 'error' as const,
            errorMessage: 'Another Codex quota refresh is already in progress on this device. Please try again in a moment.',
          };
        }
        let queueTimer: ReturnType<typeof setTimeout> | null = null;
        await Promise.race([
          codexQuotaProbeQueue.catch(() => undefined),
          new Promise<void>((resolve) => {
            queueTimer = setTimeout(resolve, remaining);
            queueTimer.unref?.();
          }),
        ]);
        if (queueTimer) clearTimeout(queueTimer);
      }
      if (codexQuotaProbeShuttingDown) {
        return {
          type: 'error' as const,
          errorMessage: 'Daemon is shutting down; please retry after reconnect.',
        };
      }
      codexQuotaProbeInFlight = true;
      const run = refreshCodexAccountQuota(
        api,
        machineId,
        grant,
        ({ profileId, limits, observedAt, accepted }) => {
          // Decoupled from probe finalization: publish atomically with a hard ACK timeout.
          lastAgentUsageSnapshot = mergeCodexProbeIntoAgentUsage(
            mergeAgentUsageBaselines(machine.daemonState?.agentUsage, lastAgentUsageSnapshot),
            { profileId, limits, observedAt, accepted, machineId },
          );
          void updateDaemonStateBounded((state: DaemonState | null) => {
            const merged = mergeCodexProbeIntoAgentUsage(
              mergeAgentUsageBaselines(state?.agentUsage, lastAgentUsageSnapshot),
              { profileId, limits, observedAt, accepted, machineId },
            );
            lastAgentUsageSnapshot = merged;
            return {
              ...(state || {}),
              status: state?.status || 'running',
              pid: process.pid,
              httpPort: controlPort,
              startedAt: state?.startedAt || Date.now(),
              agentUsage: merged,
            };
          }).catch((error) => {
            logger.debug('[DAEMON RUN] Failed to publish Codex probe windows to daemonState', error);
          });
        },
        { deadlineMs: rpcDeadlineMs },
      ).finally(() => {
        codexQuotaProbeInFlight = false;
      });
      codexQuotaProbeQueue = run.catch(() => undefined);
      return run;
    };

    const readConversationSnapshot = async (id: string): Promise<ConversationLaunchSnapshot> => {
        const tracked = findTrackedSessionById(id);
        if (!tracked?.encryption) throw new Error('The complete conversation is not retained by this machine.');
        const snapshot = await fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true);
        if (!snapshot) throw new Error('Cannot read the current encrypted conversation state.');
        return { id, ...snapshot };
    };
    const stopConversationWriter = async (owner: ConversationLaunchSnapshot, persistedCancellation?: () => Promise<ConversationLaunchSnapshot>): Promise<void> => {
      const entry = [...pidToTrackedSession.entries()].find(([, candidate]) => candidate.happySessionId === owner.id);
      if (!entry) {
        if (!owner.metadata.hostPid) throw new Error('The previous native worker process cannot be identified.');
        let stillPresent = false;
        for (const pid of [owner.metadata.hostPid, -owner.metadata.hostPid]) {
          try { process.kill(pid, 0); stillPresent = true; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
        }
        if (stillPresent) {
          if (!persistedCancellation) throw new Error('The previous native writer is still present.');
          await cancelPersistedConversationCandidate({ owner, machineId, retained: () => findTrackedSessionById(owner.id),
            verify: persistedCancellation, callSessionRpc: (id, encryption, method, body) => apiMachine.callSessionRpc(id, encryption, method, body),
            verifyProcessGroup: verifyNativeProcessGroup, awaitProcessGroupExit: awaitNativeProcessGroupExit });
        }
        return;
      }
      const [pid, tracked] = entry;
      const child = tracked.childProcess;
      if (!child || tracked.startedBy !== 'daemon' || pid !== owner.metadata.hostPid) throw new Error('Cannot safely stop the previous native writer.');
      const previousLaunch = codexLaunches.get(pid);
      if (!await verifyNativeProcessGroup(pid)) throw new Error('The previous native process group cannot be verified.');
      if (child.exitCode == null && child.signalCode == null) {
        await new Promise<void>((resolve, reject) => {
          const finish = (error?: Error) => { clearTimeout(timer); child.removeListener('exit', exited); error ? reject(error) : resolve(); };
          const exited = () => finish();
          const timer = setTimeout(() => finish(new Error('The previous native writer did not stop cleanly.')), 5000);
          child.once('exit', exited);
          try { if (!child.kill('SIGTERM')) finish(new Error('Cannot stop the previous native writer.')); }
          catch { finish(new Error('Cannot stop the previous native writer.')); }
        });
      }
      await awaitNativeProcessGroupExit(pid);
      await previousLaunch?.finish();
    };
    const assertNoConversationUserDelivery = async (target: ConversationLaunchSnapshot): Promise<void> => {
      const encryption = findTrackedSessionById(target.id)?.encryption;
      if (!encryption) throw new Error('Cannot verify the candidate delivery history.');
      let afterSeq = 0;
      for (;;) {
        const response = await axios.get(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(target.id)}/messages`, {
          params: { after_seq: afterSeq, limit: 100 }, headers: { Authorization: `Bearer ${credentials.token}` }, timeout: 15000,
        });
        if (!Array.isArray(response.data.messages)) throw new Error('Cannot verify the candidate delivery history.');
        let next = afterSeq;
        for (const row of response.data.messages) {
          if (!Number.isSafeInteger(row.seq) || row.seq !== next + 1 || row.content?.t !== 'encrypted') throw new Error('The candidate delivery history is incomplete.');
          next = row.seq;
          const raw = decrypt(encryption.encryptionKey, encryption.encryptionVariant, decodeBase64(row.content.c)) as any;
          if (!raw) throw new Error('The candidate delivery history cannot be decrypted.');
          const envelope = raw.role === 'session' ? raw.content?.type === 'session' ? raw.content.data : raw.content : undefined;
          if (raw.role === 'user' || (envelope?.role === 'user' && envelope.ev?.t === 'file'
              && !String(row.localId ?? '').startsWith('session-envelope:'))) throw new Error('The candidate already received user input; cancellation would lose its delivery.');
        }
        if (!response.data.hasMore) {
          if (next < target.seq) throw new Error('The candidate delivery history has an unverified tail.');
          return;
        }
        if (next <= afterSeq) throw new Error('The candidate delivery history did not advance.');
        afterSeq = next;
      }
    };
    const spawnConversationSession = createConversationSessionLauncher({
      directory: join(configuration.happyHomeDir, 'conversation-session-launches', machineId), machineId,
      read: readConversationSnapshot,
      liveCandidates: source => [...pidToTrackedSession.values()].filter(candidate => {
        const metadata = candidate.happySessionMetadataFromLocalWebhook;
        return metadata?.path === source.metadata.path && metadata.flavor === source.metadata.flavor;
      }).flatMap(candidate => candidate.happySessionId ? [candidate.happySessionId] : []),
      verifyNative: async candidate => {
        const metadata = candidate.metadata;
        // Steward Bot sessions must never reuse raw native rollouts into a new non-Bot segment; fall back to clean portable history.
        if (metadata.goalBoard?.stewardBot === true || Boolean(metadata.stewardBot)) return false;
        const recordedSteward = await isRecordedStewardBotIdentity({
          sessionId: candidate.id,
          codexThreadId: metadata.codexThreadId,
          claudeSessionId: metadata.claudeSessionId,
        }).catch(() => true);
        if (recordedSteward) return false;
        const tracked = findTrackedSessionById(candidate.id);
        const live = [...pidToTrackedSession.values()].find(session => session.happySessionId === candidate.id);
        if (live && (!live.childProcess || live.pid !== metadata.hostPid || live.startedBy !== 'daemon')) return false;
        if (live && !await verifyNativeProcessGroup(live.pid)) return false;
        if (!live && metadata.hostPid) {
          try { process.kill(metadata.hostPid, 0); return false; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false; }
        }
        if (!tracked) return false;
        if (metadata.flavor === 'claude') {
          // An already-dead Claude wrapper cannot prove that an unobserved SDK
          // child has exited. Use a fresh native thread with portable history.
          if (!live) return false;
          if (!metadata.claudeModelConnectionKey) return false;
          const catalog = await readClaudeModelCatalog({ directory: metadata.path }).catch(() => undefined);
          if (catalog?.connectionKey !== metadata.claudeModelConnectionKey) return false;
          const file = await fs.lstat(join(getProjectPath(metadata.path), `${metadata.claudeSessionId}.jsonl`)).catch(() => null);
          return file?.isFile() === true;
        }
        if (!live) {
          // Restarts/crashes do not prove a provider child exited. Only a
          // locally observed clean wrapper exit plus a vanished group does.
          if (!metadata.hostPid || tracked.childProcess?.exitCode !== 0 || tracked.childProcess.signalCode !== null) return false;
          try { process.kill(-metadata.hostPid, 0); return false; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false; }
        }
        // Managed account history has a durable, daemon-created native/session
        // audit. Local and Magpie histories currently lack that account proof,
        // so they retain complete portable history in a fresh native thread.
        return !!metadata.codexAccountProfileId && !metadata.codexMagpieConnection
          && await getCodexSourceAccountProfileId(join(configuration.happyHomeDir, 'codex-session-cache'), candidate.id)
            === metadata.codexAccountProfileId;
      },
      readCoverage: async owner => {
        const encryption = findTrackedSessionById(owner.id)?.encryption;
        if (!encryption) throw new Error('Native input coverage encryption is unavailable.');
        return readNativeConversationCoverage({ sessionId: owner.id, throughSeq: owner.seq,
          afterSeq: owner.metadata.portableContextBoundary?.afterSeq ?? 0,
          readPage: async afterSeq => {
            const response = await axios.get(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(owner.id)}/messages`, {
              params: { after_seq: afterSeq, limit: 100 }, headers: { Authorization: `Bearer ${credentials.token}` }, timeout: 15000,
            });
            if (!Array.isArray(response.data.messages)) throw new Error('Native input coverage history is unavailable.');
            return { hasMore: response.data.hasMore === true, messages: response.data.messages.map((row: any) => {
              if (row.content?.t !== 'encrypted') throw new Error('Native input coverage contains an unreadable record.');
              const content = decrypt(encryption.encryptionKey, encryption.encryptionVariant, decodeBase64(row.content.c));
              if (!content) throw new Error('Native input coverage contains an unreadable record.');
              return { seq: row.seq, localId: row.localId, content };
            }) };
          },
        });
      },
      findCreated: async request => {
        const matches = new Set<string>();
        for (const tracked of [...pidToTrackedSession.values(), ...sessionIdToFinishedSession.values()]) {
          const metadata = tracked.happySessionMetadataFromLocalWebhook;
          if (tracked.happySessionId && metadata?.crossAgentRequestId === request.requestId
            && metadata.parentSessionId === request.sourceSessionId && metadata.flavor === request.targetAgent) matches.add(tracked.happySessionId);
        }
        if (matches.size > 1) throw new Error('The conversation launch registered more than one worker.');
        return [...matches][0];
      },
      cancelTarget: async (request, targetId, assertReservation, readyBinding) => {
        const verify = async () => {
          await assertReservation();
          const root = await readConversationSnapshot(request.rootSessionId);
          const target = await readConversationSnapshot(targetId);
          const m = target.metadata;
          const legacyReady = readyBinding?.phase === 'ready' && readyBinding.rootSessionId === request.rootSessionId
            && readyBinding.sourceSessionId === request.sourceSessionId && readyBinding.requestId === request.requestId
            && readyBinding.targetSessionId === targetId && readyBinding.targetAgent === m.flavor;
          const requestMatches = m.crossAgentRequestId === request.requestId || (legacyReady && m.crossAgentRequestId == null);
          const parentMatches = m.parentSessionId === request.sourceSessionId || (legacyReady && m.parentSessionId == null);
          if (targetId === request.sourceSessionId || targetId === request.rootSessionId || m.machineId !== machineId || m.path !== root.metadata.path
              || (readyBinding && !legacyReady) || !requestMatches || !parentMatches
              || (m.conversationRootSessionId && m.conversationRootSessionId !== request.rootSessionId)
              || (m.continuationOfSessionId && m.continuationOfSessionId !== request.sourceSessionId)) throw new Error('The conversation candidate identity cannot be verified.');
          assertConversationLaunchIdle(target, { allowArchived: true });
          await assertNoConversationUserDelivery(target);
          return target;
        };
        const target = await verify();
        if (target.metadata.flavor === 'codex' || target.metadata.flavor === 'antigravity') {
          if (!readyBinding) throw new Error('The candidate launch receipt is not ready; its outcome remains unknown.');
          await retireUnsentConversationCandidate({ owner: target, binding: readyBinding, machineId,
            directory: join(configuration.happyHomeDir, 'conversation-candidate-retirements', machineId),
            retained: () => findTrackedSessionById(targetId), verify,
            callSessionRpc: (id, encryption, method, body) => apiMachine.callSessionRpc(id, encryption, method, body),
            captureProcessTree: captureNativeProcessTree,
            awaitProcessTreeExit: tree => awaitNativeProcessTreeExit(tree, findTrackedSessionById(targetId)?.childProcess) });
        } else {
          await stopConversationWriter(target, verify);
        }
        // An old client might have delivered while shutdown was in flight.
        // A second immutable history traversal must still prove no user input.
        await verify();
      },
      spawn: async (request, source, native, validate) => spawnSession({
        directory: source.metadata.path, agent: request.targetAgent, approvedNewDirectoryCreation: false,
        parentSessionId: source.id, crossAgentRequestId: request.requestId,
        codexSessionGrant: request.codexSessionGrant,
        expectedCodexAccountProfileId: request.expectedCodexAccountProfileId ?? undefined,
        magpieModel: request.magpieModel, traceId: request.traceId,
        model: request.codexModel, effort: request.codexEffort, conversationPermissionMode: request.codexPermissionMode,
        ...(native ? { conversationNative: native,
          ...(request.targetAgent === 'claude' ? { resumeClaudeSessionId: native.nativeId } : { resumeCodexThreadId: native.nativeId }) } : {}),
        beforeConversationSpawn: async launch => {
          // A fresh account credential is validated before stopping anything.
          // Recheck the reservation, lineage, clear boundary and source queues
          // after that await and immediately before retiring the old writer.
          await validate();
          if (!native) return;
          if ((native.source.metadata.codexAccountProfileId ?? undefined) !== launch?.profileId && request.targetAgent === 'codex') {
            throw new Error('The native thread belongs to a different Codex account.');
          }
          for (const owner of native.owners) await stopConversationWriter(owner);
          await validate.afterRetire();
          if (launch && request.targetAgent === 'codex') {
            await copyCodexSourceThread(join(configuration.happyHomeDir, 'codex-session-cache'), native.source.id,
              native.nativeId, launch.home, launch.profileId);
          }
        },
      }),
    });

    const motionSessionResolver = createMotionSessionResolver({ machineId, serverUrl: configuration.serverUrl,
      retained: findTrackedSessionById, read: readConversationSnapshot });
    try { conversationSubmissions = await createDaemonConversationSubmissionRuntime({
      directory: join(configuration.happyHomeDir, 'conversation-input-dispatch', artifactAccountScope(machine.encryptionKey, configuration.serverUrl, machineId)),
      machineId, serverUrl: configuration.serverUrl, token: credentials.token, encryptionKey: machine.encryptionKey,
      retained: id => findTrackedSessionById(id)?.encryption,
      read: async id => {
        const tracked = findTrackedSessionById(id);
        if (!tracked?.encryption) return null;
        const snapshot = await fetchServerSessionSnapshot(id, tracked.encryption.encryptionKey, tracked.encryption.encryptionVariant, true);
        return snapshot ? { id, ...snapshot } : null;
      },
      verifyArchive: async target => {
        const encryption = findTrackedSessionById(target.id)?.encryption;
        if (!encryption) throw new ConversationSubmissionFailure('unavailable');
        let savedBoundary: Metadata['portableContextBoundary'];
        const store = new PortableContextStore({ directory: join(configuration.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME),
          sessionId: target.id, serverUrl: configuration.serverUrl, token: credentials.token, encryptionKey: encryption.encryptionKey,
          descriptor: () => target.metadata.portableContext, boundary: () => target.metadata.portableContextBoundary ?? savedBoundary });
        try {
          await store.initialize(); savedBoundary = store.getSavedBoundary();
          const expected = PortableContextDescriptorSchema.safeParse(target.metadata.portableContext);
          const published = PortableContextDescriptorSchema.safeParse(store.getPublishedDescriptor());
          if (!expected.success || !published.success || JSON.stringify(expected.data) !== JSON.stringify(published.data)) throw new ConversationSubmissionFailure('changed');
        } finally { await store.dispose(); }
      },
      callSessionRpc: (id, encryption, method, request, timeoutMs) => apiMachine.callSessionRpc(id, encryption, method, request, timeoutMs),
      compareMetadata: (id, encryption, version, metadata, guard) => apiMachine.compareAndSetSessionMetadata(id, encryption, version, metadata, guard),
      publish: states => apiMachine.updateDaemonState(state => ({ ...state, status: state?.status ?? 'running', conversationInputDispatches: states })),
    }); } catch {
      logger.warn('[CONVERSATION INPUT] Durable journal unavailable; queued-input delivery and candidate cancellation remain disabled.');
    }
    const tailscaleDirect = new TailscaleDirectManager({
      machineId,
      happyHomeDir: configuration.happyHomeDir,
      resolveSessionWorkingDirectory: (sessionId) =>
        findTrackedSessionById(sessionId)?.happySessionMetadataFromLocalWebhook?.path,
      getExcludedPorts: () => [controlPort],
      onSnapshotChange: async (tailscaleSnapshot) => {
        try {
          await apiMachine.updateDaemonState((state: DaemonState | null) => ({
            ...state,
            status: state?.status ?? 'running',
            tailscaleDirect: tailscaleSnapshot,
          }));
        } catch (error) {
          logger.debug('[DAEMON RUN] Failed to publish Tailscale direct snapshot', error);
        }
      },
    });

    // Set RPC handlers
    apiMachine.setRPCHandlers({
      tailscaleDirect,
      getTrackedSessionPids: () => Array.from(pidToTrackedSession.keys()),
      resolveMotionSession: motionSessionResolver,
      getMotionSessionAuthority: motionSessionResolver.currentAuthority,
      delegation: async request => {
        const dispatch = () => delegationRuntime!.handle(request, undefined, { authority: 'human-app' });
        return request.action === 'start' && request.steward
          ? stewardService!.dispatchAssignment(request, dispatch)
          : dispatch();
      },
      delegationBatch: request => delegationBatchRuntime!.handle(request),
      delegationRoles: request => delegationRuntime!.handleRoles(request),
      steward: request => stewardService!.handle(request),
      stewardBots: globalStewardBotService,
      sessionAutoResume: sessionAutoResumeRuntime ? {
        readConfig: () => ({ success: true as const, config: sessionAutoResumeRuntime!.getConfig() }),
        writeConfig: async raw => {
          try {
            const config = await sessionAutoResumeRuntime!.updateConfig(raw as any);
            return { success: true as const, config };
          } catch (error) {
            return {
              success: false as const,
              error: error instanceof Error ? error.message : 'Invalid session auto-resume configuration',
            };
          }
        },
      } : undefined,
      prWatch: prWatchRuntime ? {
        bind: input => prWatchRuntime!.bindPr(input),
        unbind: input => prWatchRuntime!.unbindPr(input),
        refresh: input => prWatchRuntime!.refreshPr(input),
        merge: input => prWatchRuntime!.mergePr(input),
      } : undefined,
      workflow: workflowRuntime ? {
        resolveGate: input => workflowRuntime!.resolveGate(input),
        insertNode: input => workflowRuntime!.insertNode(input),
      } : undefined,
      delegationConnected: () => {
        delegationRuntime?.republish();
        delegationBatchRuntime?.onRelayConnected();
        prWatchRuntime?.republishStatusMap();
        stewardAutoAdvanceRuntime?.republishStatusMap();
        void workflowRuntime?.republishAll().catch(error => {
          logger.debug('[WORKFLOW] Failed republishing workflow runs on reconnect:', error);
        });
      },
      queueConversationInput: conversationSubmissions ? request => conversationSubmissions!.handle(request) : undefined,
      conversationInputConnected: () => conversationSubmissions?.recover(),
      spawnConversationSession,
      cancelConversationLaunch: request => conversationSubmissions
        ? conversationSubmissions.protectCandidateCancellation(request, () => spawnConversationSession.cancel(request))
        : Promise.resolve({ success: false as const, error: 'The durable input journal is unavailable; cancellation safety cannot be verified.' }),
      readConversationContext: async request => {
        let store: PortableContextStore | undefined;
        try {
          const tracked = findTrackedSessionById(request.sourceSessionId);
          if (!tracked) {
            return await readUntrackedArchive({
              directory: join(configuration.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME),
              serverUrl: configuration.serverUrl, token: credentials.token,
            }, request);
          }
          if (!tracked.encryption) throw new Error('The frozen conversation archive is not retained by this machine.');
          const allowed = (source: ConversationLaunchSnapshot) => source.metadata.machineId === machineId && !!source.metadata.path
            && !source.metadata.conversationDeletePlan && !source.metadata.application && !retiredAgentMessage(source.metadata.flavor);
          const source = await readConversationSnapshot(request.sourceSessionId);
          if (!allowed(source)) throw new Error('Cannot verify the frozen conversation archive owner.');
          let savedBoundary: Metadata['portableContextBoundary'];
          store = new PortableContextStore({ directory: join(configuration.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME),
            sessionId: source.id, serverUrl: configuration.serverUrl, token: credentials.token,
            encryptionKey: tracked.encryption.encryptionKey, descriptor: () => source.metadata.portableContext,
            boundary: () => source.metadata.portableContextBoundary ?? savedBoundary, allowed: () => allowed(source) });
          await store.initialize(); savedBoundary = store.getSavedBoundary();
          const result = await store.exportPage({
            textOffset: request.textOffset,
            ...(request.acceptEncoding ? { acceptEncoding: request.acceptEncoding } : {}),
          });
          const current = await readConversationSnapshot(request.sourceSessionId);
          const identity = (row: ConversationLaunchSnapshot) => JSON.stringify([row.metadata.machineId, row.metadata.path,
            row.metadata.portableContext, row.metadata.portableContextBoundary ?? savedBoundary]);
          if (!allowed(current) || identity(current) !== identity(source)) throw new Error('The frozen archive changed while being read.');
          return { success: true, ...result };
        } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'The frozen conversation archive is unavailable.' }; }
        finally { await store?.dispose(); }
      },
      readConversationToolResult: async request => {
        try {
          const tracked = findTrackedSessionById(request.sourceSessionId);
          if (!tracked?.encryption) throw new Error('The original tool history is not retained by this machine.');
          const read = async () => {
            const snapshot = await fetchServerSessionSnapshot(request.sourceSessionId, tracked.encryption!.encryptionKey, tracked.encryption!.encryptionVariant, true);
            if (!snapshot || snapshot.metadata.machineId !== machineId || !snapshot.metadata.path) throw new Error('Cannot verify the original tool history owner.');
            assertConversationLaunchIdle({ id: request.sourceSessionId, ...snapshot }, { allowArchived: true });
            return snapshot;
          };
          const source = await read();
          const metadata = source.metadata;
          const agent = metadata.flavor;
          if (agent !== 'claude' && agent !== 'codex') throw new Error('This provider did not retain recoverable original tool results.');
          const nativeId = agent === 'claude' ? metadata.claudeSessionId : metadata.codexThreadId;
          if (!nativeId) throw new Error('The original native tool history is unavailable.');
          const result = await readNativeToolResult({ id: request.sourceSessionId, agent, nativeId, directory: metadata.path,
            accountProfileId: metadata.codexAccountProfileId, revision: source.seq, boundaryId: metadata.portableContextBoundary?.id,
            connectionKey: metadata.claudeModelConnectionKey }, request.toolCallId, request.textOffset);
          const current = await read();
          const fingerprint = (snapshot: typeof source) => JSON.stringify([snapshot.seq, snapshot.metadata.path, snapshot.metadata.machineId,
            snapshot.metadata.claudeSessionId, snapshot.metadata.codexThreadId, snapshot.metadata.codexAccountProfileId,
            snapshot.metadata.codexMagpieConnection, snapshot.metadata.claudeModelConnectionKey, snapshot.metadata.portableContextBoundary]);
          if (fingerprint(source) !== fingerprint(current)) throw new Error('The original native history changed while being read.');
          return { success: true, ...result };
        } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'The original native tool result is unavailable.' }; }
      },
      spawnSession,
      resumeSession,
      stopSession,
      requestShutdown: () => requestShutdown('happy-app'),
      refreshCodexUsage,
      refreshCodexAccountQuota: refreshBoundCodexAccountQuota,
      readCodexModelCatalog: createCodexModelCatalogReader((request) => readCodexModelCatalog(request, { api, machineId })),
      refreshAgentUsage,
      projectGoals: createProjectGoalRuntime({
        serverUrl: configuration.serverUrl, token: credentials.token, machineId,
        legacyKey: credentials.encryption.type === 'legacy' ? credentials.encryption.secret : undefined,
        findSession: findTrackedSessionById,
        indexEncryption: { encryptionKey: machine.encryptionKey, encryptionVariant: machine.encryptionVariant },
        indexPath: join(configuration.happyHomeDir, 'goal-conversation-index',
          projectConversationIndexScope(configuration.serverUrl, machineId, { encryptionKey: machine.encryptionKey, encryptionVariant: machine.encryptionVariant }) + '.enc'),
      }),
    });

    // Connect to server
    const scheduledRunner = createDaemonScheduledTaskRunner({ token: credentials.token, machine, api,
      accountIdentity: credentials.encryption.type === 'legacy' ? credentials.encryption.secret : credentials.encryption.publicKey,
      spawn: spawnSession, resume: resumeSession, find: findTrackedSessionById,
      restore: binding => {
        if (findTrackedSessionById(binding.sessionId)) return;
        const saved = binding.saved;
        sessionIdToFinishedSession.set(binding.sessionId, { startedBy: 'persisted', happySessionId: binding.sessionId,
          happySessionMetadataFromLocalWebhook: saved.metadata, pid: 0,
          encryption: { encryptionKey: decodeBase64(saved.encryptionKey), encryptionVariant: saved.encryptionVariant,
            seq: saved.seq, metadataVersion: saved.metadataVersion, agentStateVersion: saved.agentStateVersion } });
      },
    });
    scheduledTasksMcpHandler = createScheduledTaskMcpControlHandler({
      serverUrl: configuration.serverUrl,
      token: credentials.token,
      machineId,
      encryptConfig: config => encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, config)),
      decryptConfig: ciphertext => decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(ciphertext)),
      findSession: findTrackedSessionById,
      recordBinding: scheduledRunner.recordBinding,
    });
    apiMachine.setScheduledTaskRunner(scheduledRunner);
    apiMachine.connect();
    void prWatchRuntime?.start().catch(error => {
      logger.debug('[PR WATCH] Failed starting persisted watches:', error);
    });
    void tailscaleDirect.initialize().catch((error) => {
      logger.debug('[DAEMON RUN] Tailscale direct initialization failed', error);
    });

    const initialCodexUsageTimer = setTimeout(() => {
      void retryPendingCodexProbeCredentials(api, machineId);
      void retryPendingCodexSessionCredentials(api, machineId);
      syncCodexUsage(true)
        .catch((error) => {
          logger.debug('[DAEMON RUN] Initial Codex usage sync failed', error);
        })
        .finally(() => {
          void syncAgentUsage({ force: true }).catch((error) => {
            logger.debug('[DAEMON RUN] Initial multi-agent usage sync failed', error);
          });
        });
    }, 5000);

    // Every 60 seconds:
    // 1. Prune stale sessions
    // 2. Check if daemon needs update
    // 3. If outdated, restart with latest version
    // 4. Write heartbeat
    const heartbeatIntervalMs = parseInt(process.env.HAPPY_DAEMON_HEARTBEAT_INTERVAL || '60000');
    let heartbeatRunning = false
    const restartOnStaleVersionAndHeartbeat = setInterval(async () => {
      if (heartbeatRunning) {
        return;
      }
      heartbeatRunning = true;
      try {
      void retryPendingCodexProbeCredentials(api, machineId);
      void retryPendingCodexSessionCredentials(api, machineId);

      if (process.env.DEBUG) {
        logger.debug(`[DAEMON RUN] Health check started at ${new Date().toLocaleString()}`);
      }

      // Prune stale sessions
      for (const [pid, _] of pidToTrackedSession.entries()) {
        try {
          // Check if process is still alive (signal 0 doesn't kill, just checks)
          process.kill(pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
            logger.debug(`[DAEMON RUN] Removing stale session with PID ${pid} (process no longer exists)`);
            onChildExited(pid);
          }
        }
      }

      // Check if daemon needs update by detecting whether `dist/index.mjs` was
      // replaced on disk since the daemon started (npm install rewrites the file).
      // Skip if we never captured an initial mtime (dev mode).
      let bundleReplaced = false;
      if (initialBundleMtimeMs > 0) {
        try {
          const currentMtimeMs = statSync(bundlePath).mtimeMs;
          bundleReplaced = currentMtimeMs !== initialBundleMtimeMs;
        } catch {
          // File temporarily missing (e.g. mid-install) — retry on next heartbeat.
        }
      }
      if (bundleReplaced) {
        properCleanupStarted = true;
        clearTimeout(startupShutdownFallback);
        // TODO: We probably do not want to keep this in-process self-restart logic long-term.
        // A native service manager would make startup and upgrades much simpler: the CLI would
        // ask the OS to start the latest daemon instead of hand-rolling respawn/kill behavior here.
        logger.debug('[DAEMON RUN] Daemon bundle replaced on disk, handing off to new daemon');

        clearInterval(restartOnStaleVersionAndHeartbeat);

        // Release ownership BEFORE spawning the new daemon. Otherwise the spawned
        // `happy daemon start` reads our still-present daemon.state.json, sees
        // isDaemonRunningCurrentlyInstalledHappyVersion() === true, and exits —
        // leaving nothing running once we also exit.
        await Promise.allSettled(Array.from(codexLaunches.values(), launch => launch.sync()));
        await drainCodexFinalizers();
        await nativeHooks.dispose();
        await conversationSubmissions?.dispose();
        delegationBatchRuntime?.dispose();
        workflowRuntime?.dispose();
        await stewardService?.dispose();
        delegationRuntime?.dispose();
        prWatchRuntime?.dispose();
        sessionAutoResumeRuntime?.dispose();
        sessionMailboxRuntime?.dispose();
        childIdleSleep.dispose();
        await tailscaleDirect.dispose();
        apiMachine.shutdown();
        await stopControlServer();
        await cleanupDaemonState();
        await releaseDaemonLock(daemonLockHandle);
        await stopCaffeinate();
        await drainCodexFinalizers();

        try {
          spawnHappyCLI(['daemon', 'start'], {
            detached: true,
            stdio: 'ignore'
          });
        } catch (error) {
          logger.debug('[DAEMON RUN] Failed to spawn new daemon, this is quite likely to happen during integration tests as we are cleaning out dist/ directory', error);
        }

        process.exit(0);
      }

      // Before wrecklessly overriting the daemon state file, we should check if we are the ones who own it
      // Race condition is possible, but thats okay for the time being :D
      const daemonState = await readDaemonState();
      if (daemonState && daemonState.pid !== process.pid) {
        logger.debug('[DAEMON RUN] Somehow a different daemon was started without killing us. We should kill ourselves.')
        requestShutdown('exception', 'A different daemon was started without killing us. We should kill ourselves.')
      }

      // Heartbeat
      try {
        const updatedState: DaemonLocallyPersistedState = {
          pid: process.pid,
          httpPort: controlPort,
          startTime: fileState.startTime,
          startedWithCliVersion: packageJson.version,
          lastHeartbeat: new Date().toLocaleString(),
          daemonLogPath: fileState.daemonLogPath
        };
        writeDaemonState(updatedState);
        if (process.env.DEBUG) {
          logger.debug(`[DAEMON RUN] Health check completed at ${updatedState.lastHeartbeat}`);
        }
      } catch (error) {
        logger.debug('[DAEMON RUN] Failed to write heartbeat', error);
      }

      await syncCodexUsage(false);
      void syncAgentUsage({ force: false }).catch((error) => {
        logger.debug('[DAEMON RUN] Background multi-agent usage heartbeat failed', error);
      });

      // Stopped tmux sessions may already be absent from the regular tracking map.
      for (const pid of codexLaunches.keys()) {
        try { process.kill(pid, 0); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') onChildExited(pid); }
      }
      } finally {
        heartbeatRunning = false;
      }
    }, heartbeatIntervalMs); // Every 60 seconds in production

    // Setup signal handlers
    const cleanupAndShutdown = async (source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string) => {
      properCleanupStarted = true;
      clearTimeout(startupShutdownFallback);
      logger.debug(`[DAEMON RUN] Starting proper cleanup (source: ${source}, errorMessage: ${errorMessage})...`);

      // Clear health check interval
      if (restartOnStaleVersionAndHeartbeat) {
        clearInterval(restartOnStaleVersionAndHeartbeat);
        logger.debug('[DAEMON RUN] Health check interval cleared');
      }
      clearTimeout(initialCodexUsageTimer);
      codexQuotaProbeShuttingDown = true;
      await Promise.allSettled(Array.from(codexLaunches.values(), launch => launch.sync()));
      const probeDrainDeadline = Date.now() + 5_000;
      while (codexQuotaProbeInFlight) {
        const remaining = probeDrainDeadline - Date.now();
        if (remaining <= 0) break;
        let drainTimer: ReturnType<typeof setTimeout> | null = null;
        await Promise.race([
          codexQuotaProbeQueue.catch(() => undefined),
          new Promise<void>((resolve) => {
            drainTimer = setTimeout(resolve, remaining);
            drainTimer.unref?.();
          }),
        ]);
        if (drainTimer) clearTimeout(drainTimer);
      }
      await drainCodexFinalizers();

      // Update daemon state before shutting down (bounded so lost/rejected ACK never blocks exit).
      await apiMachine.updateDaemonState(
        (state: DaemonState | null) => ({
          ...state,
          status: 'shutting-down',
          shutdownRequestedAt: Date.now(),
          shutdownSource: source,
        }),
        { timeoutMs: 3_000 },
      ).catch((error) => {
        logger.debug('[DAEMON RUN] Shutdown daemonState update did not complete before exit', error);
      });

      // Give time for metadata update to send
      await new Promise(resolve => setTimeout(resolve, 100));

      await nativeHooks.dispose();
      await conversationSubmissions?.dispose();
      delegationBatchRuntime?.dispose();
      workflowRuntime?.dispose();
      await stewardService?.dispose();
      delegationRuntime?.dispose();
      prWatchRuntime?.dispose();
      sessionAutoResumeRuntime?.dispose();
      sessionMailboxRuntime?.dispose();
      childIdleSleep.dispose();
      await tailscaleDirect.dispose();
      apiMachine.shutdown();
      await stopControlServer();
      await cleanupDaemonState();
      await stopCaffeinate();
      await releaseDaemonLock(daemonLockHandle);
      await drainCodexFinalizers();

      logger.debug('[DAEMON RUN] Cleanup completed, exiting process');
      process.exit(0);
    };

    logger.debug('[DAEMON RUN] Daemon started successfully, waiting for shutdown request');

    // Wait for shutdown request
    const shutdownRequest = await resolvesWhenShutdownRequested;
    await cleanupAndShutdown(shutdownRequest.source, shutdownRequest.errorMessage);
  } catch (error) {
    logger.debug('[DAEMON RUN][FATAL] Failed somewhere unexpectedly - exiting with code 1', error);
    process.exit(1);
  }
}
